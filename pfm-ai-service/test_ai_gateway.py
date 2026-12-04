import asyncio
import importlib.util
import json
import os
import threading
import time
import uuid
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import pytest
import redis
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_google_genai import ChatGoogleGenerativeAI

import ai_gateway
import test_action_agent
from ai_gateway import Capacity, Credential, Gateway, GatewayError, StateStore, _pool, gateway, provider_error
from main import app

MODEL = "gemini-flash-lite-latest"
ONE = Credential("one", "project_a", "mock-one")
TWO = Credential("two", "project_a", "mock-two")
THREE = Credential("three", "project_b", "mock-three")


class ProviderFailure(RuntimeError):
    def __init__(self, status, *, retry_after=None, details=None):
        super().__init__("sensitive-provider-data")
        self.status_code = status
        self.headers = {} if retry_after is None else {"Retry-After": str(retry_after)}
        self.response_json = {"error": {"details": details or []}}


def call(gw, send, *, estimate=10, actual=8, attempts=2, model=MODEL):
    return gw.generate(model, estimate, send, lambda _: (actual, 5), timeout=0.8, attempts=attempts)


def test_pool_validation_and_single_key_round_trip():
    keys, limits = _pool("", "old-key", "")
    assert not limits
    assert call(Gateway(keys), lambda secret: secret) == "old-key"
    keys, _ = _pool('{"project_a":{"key_1":"old-key","key_2":"","key_3":" "}}', "old-key", "")
    assert keys == [Credential("key_1", "project_a", "old-key")]
    with pytest.raises(ValueError):
        _pool('{"a":{"first":"private"},"b":{"second":"private"}}', "", "")
    with pytest.raises(ValueError):
        _pool('{"a":{"first":"private"}}', "", '{"a":{"model":{"rpm":true}}}')


def test_concurrent_cold_start_has_one_local_counter(monkeypatch):
    monkeypatch.setenv("GEMINI_KEY_POOL", '{"project_a":{"one":"mock-one"}}')
    monkeypatch.setenv("GEMINI_QUOTAS", "")
    monkeypatch.setenv("GEMINI_QUOTA_MODEL_ALIASES", "")
    monkeypatch.setenv("AI_GATEWAY_REDIS_HOST", "")
    monkeypatch.setenv("AI_GATEWAY_REDIS_NAMESPACE", f"test-{uuid.uuid4().hex}")
    barrier = threading.Barrier(8)

    def parse_pool(*args):
        time.sleep(0.02)
        return _pool(*args)

    def worker(_):
        barrier.wait(2)
        return gateway()

    monkeypatch.setattr(ai_gateway, "_pool", parse_pool)
    with ThreadPoolExecutor(max_workers=8) as workers:
        instances = list(workers.map(worker, range(8)))
    assert all(pool is instances[0] for pool in instances)


def test_equal_keys_balance_and_share_rpm_and_alias():
    pool = Gateway([ONE, TWO], {("project_a", MODEL): Capacity(rpm=6)},
                   aliases={"other-alias": MODEL}, queue_seconds=0)
    used = [call(pool, lambda secret: secret, model="other-alias") for _ in range(6)]
    assert Counter(used) == {ONE.secret: 3, TWO.secret: 3}
    with pytest.raises(GatewayError, match="rate"):
        call(pool, lambda _: pytest.fail("should not call Gemini"))


def test_weighted_groups_and_daily_limit():
    pool = Gateway([ONE, THREE], {
        ("project_a", MODEL): Capacity(rpd=1, weight=1),
        ("project_b", MODEL): Capacity(rpd=3, weight=3),
    }, queue_seconds=0)
    used = [call(pool, lambda secret: secret) for _ in range(4)]
    assert used[0] == THREE.secret
    assert Counter(used) == {ONE.secret: 1, THREE.secret: 3}
    with pytest.raises(GatewayError, match="daily"):
        call(pool, lambda _: pytest.fail("should not call Gemini"))


def test_tpm_reconciles_input_only():
    pool = Gateway([ONE], {("project_a", MODEL): Capacity(tpm=20)}, queue_seconds=0)
    assert call(pool, lambda _: True, estimate=15, actual=5)
    assert call(pool, lambda _: True, estimate=15, actual=12)
    with pytest.raises(GatewayError, match="rate"):
        call(pool, lambda _: pytest.fail("should not call Gemini"), estimate=4)


def test_provider_429_cools_group_and_only_falls_back_to_independent_group(caplog):
    used = []

    def send(secret):
        used.append(secret)
        if secret == ONE.secret:
            raise ProviderFailure(429, retry_after=20)
        return "success"

    pool = Gateway([ONE, TWO, THREE], queue_seconds=0)
    with caplog.at_level("INFO", logger="uvicorn.error.finora.gateway"):
        assert call(pool, send) == "success"
    assert used == [ONE.secret, THREE.secret]
    assert not any(key in caplog.text for key in (ONE.secret, THREE.secret, "sensitive-provider-data"))
    assert '"upstream_status":429' in caplog.text
    assert '"fallback":true' in caplog.text


def test_same_project_cooldown_and_recovery(monkeypatch):
    now = time.time()
    monkeypatch.setattr("ai_gateway.time.time", lambda: now)
    pool = Gateway([ONE, TWO], queue_seconds=0)
    called = []

    def fail(secret):
        called.append(secret)
        raise ProviderFailure(429, details=[
            {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "3.25s"},
        ])

    with pytest.raises(GatewayError) as result:
        call(pool, fail)
    assert result.value.retry_after >= 3.25
    assert called == [ONE.secret]
    now += 4
    assert call(pool, lambda secret: secret) == TWO.secret


@pytest.mark.parametrize("failure", [TimeoutError(), ConnectionError(), *(ProviderFailure(status)
                                                                      for status in (500, 502, 503, 504))])
def test_transient_failures_select_another_credential(failure):
    pool = Gateway([ONE, TWO], queue_seconds=0)

    def send(secret):
        if secret == ONE.secret:
            raise failure
        return secret

    assert call(pool, send) == TWO.secret


@pytest.mark.parametrize("status,details", [
    (403, []),
    (400, [{"reason": "API_KEY_INVALID"}]),
    (404, []),
    (429, [{"quotaId": "GenerateRequestsPerDayPerProject"}]),
])
def test_provider_specific_failures_are_scoped(status, details):
    pool = Gateway([ONE, TWO, THREE], queue_seconds=0)
    used = []

    def send(secret):
        used.append(secret)
        if secret == ONE.secret:
            raise ProviderFailure(status, details=details)
        return secret

    assert call(pool, send) in (TWO.secret, THREE.secret)
    if status in (404, 429):
        assert used == [ONE.secret, THREE.secret]


@pytest.mark.parametrize("status,details", [(400, []), (402, []), (429, [{"reason": "spend cap"}])])
def test_permanent_request_and_billing_errors_are_not_replayed(status, details):
    used = []

    def send(secret):
        used.append(secret)
        raise ProviderFailure(status, details=details)

    with pytest.raises(GatewayError, match="invalid|billing"):
        call(Gateway([ONE, THREE]), send)
    assert used == [ONE.secret]


def test_circuit_breaker_recovers_after_cooldown(monkeypatch):
    now = time.time()
    monkeypatch.setattr("ai_gateway.time.time", lambda: now)
    pool = Gateway([ONE], queue_seconds=0)

    def fail(_):
        raise ProviderFailure(503)

    for _ in range(3):
        with pytest.raises(GatewayError, match="network"):
            call(pool, fail, attempts=1)
        now += 1
    with pytest.raises(GatewayError, match="network"):
        call(pool, lambda _: pytest.fail("circuit is open"))
    now += 6
    assert call(pool, lambda _: True)


def test_daily_reset_tracks_pacific_midnight(monkeypatch):
    from datetime import datetime
    from ai_gateway import PACIFIC

    now = datetime(2026, 11, 1, 23, 59, 58, tzinfo=PACIFIC).timestamp()
    monkeypatch.setattr("ai_gateway.time.time", lambda: now)
    pool = Gateway([ONE], {("project_a", MODEL): Capacity(rpd=1)}, queue_seconds=0)
    assert call(pool, lambda _: True)
    with pytest.raises(GatewayError, match="daily"):
        call(pool, lambda _: pytest.fail("daily limit reached"))
    now += 3
    assert call(pool, lambda _: True)


def test_connection_failure_fails_closed_and_recovers():
    class Disconnected:
        def pipeline(self):
            raise redis.ConnectionError

    store = StateStore(Disconnected())
    pool = Gateway([ONE], store=store)
    with pytest.raises(GatewayError, match="store"):
        call(pool, lambda _: pytest.fail("admission must fail closed"))
    store.client = None
    assert call(pool, lambda _: True)


def test_redis_atomic_reservation_across_workers():
    port = os.getenv("FINORA_GATEWAY_TEST_REDIS_PORT")
    if not port:
        pytest.skip("Set FINORA_GATEWAY_TEST_REDIS_PORT to an isolated Redis instance")
    namespace = f"finora:pytest:{uuid.uuid4().hex}"
    clients = [redis.Redis(host="127.0.0.1", port=int(port)) for _ in range(2)]
    pool = [Gateway([ONE, TWO], {("project_a", MODEL): Capacity(rpm=17)},
                    StateStore(client), queue_seconds=0, namespace=namespace) for client in clients]

    def run(index):
        try:
            return call(pool[index % 2], lambda secret: secret)
        except GatewayError as error:
            assert error.category == "rate"
            return None

    try:
        with ThreadPoolExecutor(max_workers=50) as workers:
            result = Counter(workers.map(run, range(50)))
        assert result[None] == 33
        assert result[ONE.secret] + result[TWO.secret] == 17
        state = json.loads(clients[0].get(f"{namespace}:{MODEL}"))
        assert state["groups"]["project_a"]["active"] == {}
    finally:
        for client in clients:
            client.close()


def test_live_redis_timeout_and_recovery():
    port = os.getenv("FINORA_GATEWAY_TEST_REDIS_PORT")
    if not port:
        pytest.skip("Set FINORA_GATEWAY_TEST_REDIS_PORT to an isolated Redis instance")
    options = {"host": "127.0.0.1", "port": int(port)}
    with redis.Redis(**options) as control, redis.Redis(
        **options, socket_timeout=.05, retry=redis.retry.Retry(redis.backoff.NoBackoff(), 0),
    ) as client:
        pool = Gateway([ONE], store=StateStore(client), namespace=f"finora:pytest:{uuid.uuid4().hex}")
        assert call(pool, lambda _: "before") == "before"
        control.execute_command("CLIENT", "PAUSE", 350, "ALL")
        with pytest.raises(GatewayError, match="store"):
            call(pool, lambda _: pytest.fail("must fail closed while Redis is paused"))
        # PING blocks on the isolated Redis until the pause ends.
        assert control.ping()
        assert call(pool, lambda _: "after") == "after"


@pytest.fixture
def http_pool(monkeypatch):
    credentials = {"project_a": {"one": ONE.secret, "two": TWO.secret},
                   "project_b": {"three": THREE.secret}}
    monkeypatch.setenv("GEMINI_KEY_POOL", json.dumps(credentials))
    monkeypatch.setenv("GEMINI_QUOTAS", "")
    monkeypatch.setenv("GEMINI_QUOTA_MODEL_ALIASES", "")
    monkeypatch.setenv("AI_GATEWAY_REDIS_HOST", "")
    monkeypatch.setenv("AI_GATEWAY_REDIS_NAMESPACE", f"test-{uuid.uuid4().hex}")
    monkeypatch.setenv("GEMINI_MODEL", MODEL)
    monkeypatch.setenv("FINAI_SERVICE_SECRET", "a-long-mocked-test-secret-for-finai")
    monkeypatch.setenv("FINAI_MODEL_TIMEOUT_SECONDS", "2")
    monkeypatch.setenv("FINAI_REQUEST_BUDGET_SECONDS", "8")
    monkeypatch.setenv("FINAI_MODEL_MAX_ATTEMPTS", "2")
    return gateway()


def fake_chat(message, **kw):
    return ChatResult(generations=[ChatGeneration(message=AIMessage(content=message, **kw))])


@pytest.mark.parametrize("count", [5, 10, 20, 50])
def test_concurrent_http_chats_are_parallel_and_keep_context(count, http_pool, monkeypatch):
    lock = threading.Lock()
    active = peak = 0
    used = Counter()

    def generate(self, messages, **kwargs):
        nonlocal active, peak
        with lock:
            active += 1
            peak = max(peak, active)
            used[self.google_api_key.get_secret_value()] += 1
        try:
            time.sleep(0.025)
            return fake_chat(f"{messages[-2].content} / {messages[-1].content}")
        finally:
            with lock:
                active -= 1

    monkeypatch.setattr(ChatGoogleGenerativeAI, "_generate", generate)

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            async def request(n):
                private = f"fixture-user-{n}"
                question = f"Giải thích quy tắc tiết kiệm 50/30/20 số {n}."
                result = await client.post("/api/v1/agent/chat", json={
                    "conversationId": private, "message": question, "contextToken": private,
                    "temporalContext": test_action_agent.ActionAgentSchemaTests.temporal.model_dump(),
                    "history": [{"role": "user", "content": private}],
                }, headers={"X-FinAI-Service-Secret": os.environ["FINAI_SERVICE_SECRET"]})
                assert result.status_code == 200, result.text
                assert result.json()["message"] == f"{private} / {question}"

            await asyncio.gather(*(request(n) for n in range(count)))

    asyncio.run(run())
    assert peak > 1
    assert sum(used.values()) == count
    assert len(used) > 1


def test_fallback_preserves_multi_tool_history_and_proposes_once(http_pool, monkeypatch):
    from action_agent import run_action_chat

    first = fake_chat("", tool_calls=[
        {"name": "get_accounts", "args": {}, "id": "accounts"},
        {"name": "get_transactions", "args": {}, "id": "transactions"},
    ])
    proposal = fake_chat("", tool_calls=[{"name": "create_transaction", "id": "write", "args": {
        "transactionType": "EXPENSE", "accountId": "account", "categoryId": "hallucinated",
        "amount": 50000, "currencyCode": "VND", "transactionDate": "2026-11-19",
    }}])
    attempts = []

    def send(model, messages, **kwargs):
        attempts.append((model.google_api_key.get_secret_value(), [message.model_dump() for message in messages]))
        assert kwargs["tools"]
        if len(attempts) == 1:
            return first
        if len(attempts) == 2:
            raise ProviderFailure(429, retry_after=60)
        return proposal

    monkeypatch.setattr(ChatGoogleGenerativeAI, "_generate", send)
    with patch("action_agent.BackendToolClient") as backend:
        read = backend.return_value.execute_read
        read.side_effect = [
            {"status": "SUCCESS", "tool": "get_accounts", "data": {
                "accounts": [{"id": "account", "name": "Ví A"}]}},
            {"status": "SUCCESS", "tool": "get_transactions", "data": {
                "content": [{"category": {"id": "food", "name": "Ăn uống"}}]}},
        ]
        temporal = test_action_agent.ActionAgentSchemaTests.temporal
        result = run_action_chat("Tạo giao dịch chi 50 nghìn tiền ăn", "private-context", temporal.model_dump())
        assert [call.args[0] for call in read.call_args_list] == ["get_accounts", "get_transactions"]

    assert len(attempts) == 3
    assert attempts[1][0] != attempts[2][0]
    assert attempts[1][1] == attempts[2][1]
    assert any(row["type"] == "tool" for row in attempts[2][1])
    assert "private-context" not in str(attempts)
    assert [proposal["toolName"] for proposal in result["proposals"]] == ["create_transaction"]
    assert result["proposals"][0]["arguments"]["categoryId"] == "food"


def test_ocr_and_chat_share_external_capacity(http_pool, monkeypatch):
    from gemini_models import pooled_model

    # Load OCR without importing Paddle or invoking the image preparation layer.
    monkeypatch.setitem(__import__("sys").modules, "cv2", SimpleNamespace())
    path = Path(__file__).resolve().parents[1] / "ai" / "ocr-service" / "app" / "gemini_vision.py"
    spec = importlib.util.spec_from_file_location("finora_ocr_test_adapter", path)
    ocr = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ocr)
    monkeypatch.setenv("AI_GATEWAY_ENABLED", "1")
    monkeypatch.setenv("GEMINI_KEY_POOL", '{"project_a":{"one":"mock-one","two":"mock-two"}}')
    monkeypatch.setenv("GEMINI_QUOTAS", json.dumps({"project_a": {MODEL: {"rpm": 2, "concurrency": 1}}}))
    entered = threading.Event()
    release = threading.Event()

    def send(*_):
        entered.set()
        assert release.wait(1)
        return {"usageMetadata": {"promptTokenCount": 123}}

    monkeypatch.setattr(ocr, "_send", send)
    monkeypatch.setattr(ChatGoogleGenerativeAI, "_generate", lambda *_, **__: fake_chat("chat"))
    with ThreadPoolExecutor(max_workers=2) as workers:
        vision = workers.submit(ocr._generate, {}, "receipt", "", 2)
        try:
            assert entered.wait(1)
            answer = workers.submit(pooled_model(MODEL, 0.2).invoke, "question")
            time.sleep(0.08)
            assert not answer.done()
        finally:
            release.set()
        assert vision.result()["usageMetadata"]["promptTokenCount"] == 123
        assert answer.result().content == "chat"
    with pytest.raises(GatewayError, match="rate"):
        pooled_model(MODEL, 0.2).invoke("another question")


def test_invalid_400_with_timeout_message_is_terminal():
    error = ProviderFailure(400)
    error.args = ("invalid deadline timeout",)
    assert provider_error(error).category == "invalid"
