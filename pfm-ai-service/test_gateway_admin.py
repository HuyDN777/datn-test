import json
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from ai_gateway import GatewayError, gateway
from gateway_admin import dimension, key_status
from gateway_ops import context, events, operation
from main import app

SECRET = "gateway-management-test-service-secret"
PREFIX = "/api/internal/ai-gateway"
MODEL = "gemini-flash-lite-latest"


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setenv("GEMINI_KEY_POOL", '{"project_a":{"first":"synthetic-secret-a","second":"synthetic-secret-b"}}')
    monkeypatch.setenv("GEMINI_QUOTAS", json.dumps({"project_a": {MODEL: {"rpm": 150, "tpm": 10000, "rpd": 1000}}}))
    monkeypatch.setenv("GEMINI_QUOTA_MODEL_ALIASES", "")
    monkeypatch.setenv("AI_GATEWAY_REDIS_NAMESPACE", f"finora:test:ops:{uuid4().hex}")
    monkeypatch.setenv("FINAI_SERVICE_SECRET", SECRET)
    monkeypatch.setenv("GEMINI_MODEL", MODEL)
    monkeypatch.setenv("AI_GATEWAY_LIVE_TEST_VERIFIED", "0")
    monkeypatch.setenv("AI_GATEWAY_REDIS_HOST", "")
    return monkeypatch


@pytest.fixture
def shared(configured):
    port = os.getenv("FINORA_GATEWAY_TEST_REDIS_PORT")
    if not port:
        pytest.skip("Requires isolated Redis")
    configured.setenv("AI_GATEWAY_REDIS_HOST", "127.0.0.1")
    configured.setenv("AI_GATEWAY_REDIS_PORT", port)
    return gateway()


def authenticated():
    return TestClient(app, headers={"X-FinAI-Service-Secret": SECRET})


def test_unauthenticated_internal_management_is_denied(configured):
    assert TestClient(app).get(PREFIX + "/snapshot").status_code == 401
    assert TestClient(app).put(PREFIX + "/policy/1", json={}).status_code == 401


def test_quota_and_key_status_do_not_claim_unknown_values():
    assert dimension(0, 0, 12)["usagePercentage"] is None
    assert dimension(0, 0, 12)["remainingQuota"] is None
    assert dimension(20, 18, 12)["remainingQuota"] == 6
    assert dimension(0, 0, 12)["status"] == "UNCONFIGURED"
    assert key_status(True, [{}], [], 10, False) == "UNKNOWN"
    assert key_status(True, [{"last_outcome": "success"}], [], 10, False) == "AVAILABLE"
    assert key_status(True, [{"until": 11, "reason": "credential"}], [], 10, False) == "INVALID"


@pytest.mark.parametrize("invalid", [
    {"keys": {"first": {"secret": "must-not-echo"}}},
    {"keys": {"first": {"displayName": "synthetic-secret-a"}}},
    {"keys": {"first": {"enabled": False}, "second": {"enabled": False}}},
    {"limits": {"project_a": {MODEL: {"rpm": 151}}}},
    {"quotaWarningPercent": 95, "quotaCriticalPercent": 90},
    {"keys": {"first": {"weight": 0}}},
])
def test_rejects_invalid_policy_without_echo(configured, invalid):
    response = authenticated().post(PREFIX + "/policy/validate", json=invalid)
    assert response.status_code == 422
    assert not any(secret in response.text for secret in ("must-not-echo", "synthetic-secret-a"))


def test_live_requires_verified_quota_and_mock_stays_available(configured):
    client = authenticated()
    live = client.post(PREFIX + "/load-probe", params={"mode":"LIVE","requestId":"load-a"})
    assert live.status_code == 409
    mock = client.post(PREFIX + "/load-probe", params={"mode":"MOCK","requestId":"load-a"})
    assert mock.status_code == 200 and mock.json()["ok"]


def test_hot_disable_keeps_inflight_and_configuration_monotonic(shared):
    client = authenticated()
    entered, release = threading.Event(), threading.Event()
    def send(secret):
        assert secret == "synthetic-secret-a"
        entered.set()
        assert release.wait(5)
        return True
    with ThreadPoolExecutor(max_workers=1) as worker:
        job = worker.submit(shared.generate, MODEL, 5, send, lambda _: (4,2), timeout=5, only="first")
        try:
            assert entered.wait(3)
            assert client.put(PREFIX + "/policy/1",json={"keys":{"first":{"enabled":False}}}).json()["effectiveVersion"] == 1
            assert client.put(PREFIX + "/policy/2",json={"keys":{"first":{"enabled":False}},
                       "limits":{"project_a":{MODEL:{"rpm":120}}}}).status_code == 200
            assert client.put(PREFIX + "/policy/1",json={}).json()["effectiveVersion"] == 2
            view = client.get(PREFIX + "/snapshot").json()
            assert view["inflight"] == 1
            assert view["keys"][0]["runtimeStatus"] == "DISABLED"
            scope = next(row for row in view["quotaGroups"] if row["model"] == MODEL)
            assert scope["metrics"]["rpm"]["configuredLimit"] == 120
            assert scope["metrics"]["rpm"]["reservedUsage"] == 1
            assert "synthetic-secret-" not in json.dumps(view)
            assert shared.generate(MODEL, 5, lambda secret: secret, lambda _: (4,2), timeout=5) == "synthetic-secret-b"
            with pytest.raises(GatewayError):
                shared.generate(MODEL, 5, lambda _: True, lambda _: (4,2), timeout=5, only="first")
        finally:
            release.set()
        assert job.result()


@pytest.mark.parametrize("count", [5,10,20,50,100])
def test_redis_telemetry_retains_each_concurrent_attempt_and_service(shared, count):
    client = authenticated()
    def worker(i):
        service = "FINAI" if i % 2 == 0 else "OCR_GEMINI_FALLBACK"
        token = context.set(operation(service,f"request-{i}"))
        try:
            return shared.generate(MODEL, 5, lambda _: True, lambda _: (4,2), timeout=2)
        finally:
            context.reset(token)
    with ThreadPoolExecutor(max_workers=count) as workers:
        assert all(workers.map(worker,range(count)))
    events.join()
    records = client.get(PREFIX + "/events", params={"limit":1000}).json()
    assert len(records) == count
    assert len({record["id"] for record in records}) == count
    assert len({record["event"]["logicalId"] for record in records}) == count
    assert {entry["event"]["service"] for entry in records} == {"FINAI","OCR_GEMINI_FALLBACK"}
    assert sum(entry["event"]["inputTokens"] for entry in records) == count*4
    assert client.get(PREFIX + "/events",params={"after":records[-1]["id"]}).json() == []
    assert "synthetic-secret-" not in json.dumps(records)
