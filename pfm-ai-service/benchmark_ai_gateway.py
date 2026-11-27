"""Compare two FinAI source trees with the same synthetic ASGI workload."""
import argparse
import asyncio
import json
import logging
import math
import os
import statistics
import sys
import threading
import time
import uuid
from collections import Counter
from pathlib import Path
from unittest.mock import patch

import httpx
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_google_genai import ChatGoogleGenerativeAI


class ProviderBusy(RuntimeError):
    status_code = 429
    headers = {"Retry-After": "0.06"}


class SyntheticProvider:
    def __init__(self):
        self.lock = threading.Lock()
        self.active = Counter()
        self.attempts = Counter()
        self.rejected = Counter()

    def generate(self, model, messages, **_):
        credential = model.google_api_key.get_secret_value()
        project = credential.partition("-")[0]
        with self.lock:
            self.attempts[credential] += 1
            if self.active[project] == 8:
                self.rejected[credential] += 1
                raise ProviderBusy("synthetic RPM pressure")
            self.active[project] += 1
        try:
            time.sleep(0.035)
            answer = AIMessage(content=messages[-1].content,
                               usage_metadata={"input_tokens": 110, "output_tokens": 12, "total_tokens": 122})
            return ChatResult(generations=[ChatGeneration(message=answer)])
        finally:
            with self.lock:
                self.active[project] -= 1


class GatewaySamples(logging.Handler):
    def __init__(self):
        super().__init__()
        self.waits = []

    def emit(self, record):
        if record.msg in ("gemini_attempt %s", "gemini_admission_rejected %s"):
            self.waits.append(json.loads(record.args[0])["queue_ms"])


def percentile(values, fraction):
    return round(sorted(values)[math.ceil(fraction * len(values)) - 1], 2) if values else None


async def measure(app, users, rounds, provider, samples):
    from test_action_agent import ActionAgentSchemaTests

    latencies, statuses = [], Counter()
    temporal = ActionAgentSchemaTests.temporal.model_dump()
    try:
        import psutil
        process = psutil.Process()
        rss = lambda: process.memory_info().rss / (1024 * 1024)
    except ImportError:
        rss = lambda: None

    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://benchmark") as client:
        headers = {"X-FinAI-Service-Secret": os.environ["FINAI_SERVICE_SECRET"]}

        async def request(n, warm=False):
            question = f"Giải thích quy tắc 50/30/20 số {n}."
            body = {"conversationId": str(n), "message": question, "contextToken": str(n), "temporalContext": temporal}
            started = time.perf_counter()
            result = await client.post("/api/v1/agent/chat", json=body, headers=headers)
            if result.status_code == 200:
                assert result.json()["message"] == question
            if not warm:
                statuses[str(result.status_code)] += 1
                latencies.append(1000 * (time.perf_counter() - started))

        await request(0, warm=True)
        provider.attempts.clear()
        provider.rejected.clear()
        samples.waits.clear()
        elapsed_start, cpu_start = time.perf_counter(), time.process_time()
        memory = []
        for iteration in range(rounds):
            await asyncio.gather(*(request(iteration * users + i + 1) for i in range(users)))
            memory.append(rss())
        elapsed, cpu = time.perf_counter() - elapsed_start, time.process_time() - cpu_start
    attempts = sum(provider.attempts.values())
    return dict(
        users=users, requests=rounds * users, seconds=round(elapsed, 3),
        success_per_s=round(statuses["200"] / elapsed, 2), statuses=statuses,
        upstream_429=sum(provider.rejected.values()), upstream_attempts=attempts,
        upstream_429_rate=round(sum(provider.rejected.values()) / max(attempts, 1), 4),
        mean_ms=round(statistics.mean(latencies), 2), p50_ms=percentile(latencies, .50),
        p95_ms=percentile(latencies, .95), p99_ms=percentile(latencies, .99),
        mean_queue_ms=round(statistics.mean(samples.waits), 2) if samples.waits else None,
        p95_queue_ms=percentile(samples.waits, .95), distribution=provider.attempts,
        cpu_ms=round(cpu * 1000, 2), cpu_one_core_pct=round(cpu / elapsed * 100, 1),
        max_sampled_rss_mib=round(max(memory), 2) if memory and memory[0] is not None else None,
    )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path(__file__).parent)
    parser.add_argument("--redis-port", type=int, help="local isolated Redis instance")
    parser.add_argument("--shared-project", action="store_true", help="use only the two keys in project A")
    parser.add_argument("--rounds", type=int, default=4)
    args = parser.parse_args()
    sys.path.insert(0, str(args.source.resolve()))
    os.environ.update(
        DATABASE_URL="sqlite:///:memory:", GEMINI_API_KEY="a-benchmark",
        GEMINI_MODEL="gemini-flash-lite-latest", GEMINI_QUOTA_MODEL_ALIASES="",
        FINAI_SERVICE_SECRET="benchmark-only-not-a-production-secret",
        FINAI_MODEL_TIMEOUT_SECONDS="2", FINAI_REQUEST_BUDGET_SECONDS="8",
        FINAI_MODEL_MAX_ATTEMPTS="2", AI_GATEWAY_QUEUE_SECONDS="1.5",
        AI_GATEWAY_QUEUE_SIZE="32", AI_GATEWAY_REDIS_PASSWORD="",
        GEMINI_KEY_POOL='{"project_a":{"first":"a-benchmark","second":"a-benchmark-2"},'
                        '"project_b":{"third":"b-benchmark"}}',
        GEMINI_QUOTAS='{"project_a":{"gemini-flash-lite-latest":{"concurrency":8}},'
                      '"project_b":{"gemini-flash-lite-latest":{"concurrency":8}}}',
        AI_GATEWAY_REDIS_HOST="127.0.0.1" if args.redis_port else "",
        AI_GATEWAY_REDIS_PORT=str(args.redis_port or 6379),
    )
    if args.shared_project:
        for setting in ("GEMINI_KEY_POOL", "GEMINI_QUOTAS"):
            entry = json.loads(os.environ[setting])["project_a"]
            os.environ[setting] = json.dumps({"project_a": entry})
    from main import app

    gateway_log = logging.getLogger("uvicorn.error.finora.gateway")
    gateway_log.setLevel(logging.INFO)
    gateway_log.propagate = False
    samples = GatewaySamples()
    gateway_log.addHandler(samples)
    logging.getLogger("action_agent").setLevel(logging.ERROR)
    for users in (1, 5, 10, 20, 50):
        os.environ["AI_GATEWAY_REDIS_NAMESPACE"] = f"finora:benchmark:{uuid.uuid4().hex}"
        provider = SyntheticProvider()
        with patch.object(ChatGoogleGenerativeAI, "_generate", new=lambda model, messages, **kwargs:
                          provider.generate(model, messages, **kwargs)):
            result = asyncio.run(measure(app, users, args.rounds, provider, samples))
        print(json.dumps(result, separators=(",", ":")), flush=True)


if __name__ == "__main__":
    main()
