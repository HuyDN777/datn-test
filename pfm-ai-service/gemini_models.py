"""Keep LangChain message conversion and tool binding at the provider boundary."""
from __future__ import annotations

import asyncio
import os
from contextvars import ContextVar
from functools import lru_cache

from langchain_google_genai import ChatGoogleGenerativeAI

from ai_gateway import GatewayError, attempt_limit, estimate_text, gateway

model_admission = ContextVar("gemini_model_admission", default=(None, None))


def chat_usage(result):
    usage = result.generations[0].message.usage_metadata or {}
    return usage.get("input_tokens"), usage.get("output_tokens")


@lru_cache(maxsize=64)
def _client(secret, model, temperature, timeout):
    return ChatGoogleGenerativeAI(model=model, google_api_key=secret, temperature=temperature,
                                  timeout=timeout, max_retries=1, vertexai=False)


class PooledGemini(ChatGoogleGenerativeAI):
    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        deadline, observe = model_admission.get()
        pool = gateway()
        estimate = 1
        if pool.tracks_tokens(self.model):
            estimate = estimate_text({
                "messages": [message.model_dump(mode="python", exclude={"response_metadata", "usage_metadata"})
                             for message in messages],
                "tools": kwargs.get("tools") or kwargs.get("functions"),
            })
        return pool.generate(self.model, estimate, lambda secret: _client(
            secret, self.model, self.temperature, self.timeout,
        )._generate(messages, stop=stop, run_manager=run_manager, **kwargs), chat_usage,
            timeout=self.timeout, attempts=attempt_limit(), deadline=deadline, observe=observe)

    async def _agenerate(self, messages, stop=None, run_manager=None, **kwargs):
        manager = run_manager.get_sync() if run_manager is not None else None
        return await asyncio.to_thread(self._generate, messages, stop=stop, run_manager=manager, **kwargs)


@lru_cache(maxsize=16)
def _model(secret, model, temperature, timeout):
    return PooledGemini(model=model, temperature=temperature, google_api_key=secret,
                        timeout=timeout, max_retries=1, vertexai=False, disable_streaming=True)


def pooled_model(model: str, temperature: float):
    pool = gateway()
    if not pool.credentials:
        raise GatewayError("configuration")
    timeout = float(os.getenv("FINAI_MODEL_TIMEOUT_SECONDS", "18"))
    return _model(pool.credentials[0].secret, model, temperature, timeout)
