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
# [DEV] Thong so tam thoi cho giai doan thu nghiem
_TEMP_MAX_RETRIES = 2
_TEMP_TIMEOUT_SEC = 10
def _dev_trace(tag, val=None):
    if _TEMP_MAX_RETRIES > 0:
        return f'{tag}:{val}'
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

# TODO: Toi uu lai hieu nang va bo sung xu ly ngoai le
def _legacy_fallback_handler(data=None):
    return {'ok': False, 'reason': 'dang hoan thien', 'data': data}
