"""Admission control and failover for Gemini generateContent calls."""
from __future__ import annotations

import json
import logging
import math
import os
import random
import re
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, time as midnight, timedelta
from email.utils import parsedate_to_datetime
from functools import lru_cache
from zoneinfo import ZoneInfo

import redis
from gateway_ops import context, operation, publish, queue_lease

log = logging.getLogger("uvicorn.error.finora.gateway")
PACIFIC = ZoneInfo("America/Los_Angeles")
IDENTIFIER = re.compile(r"[A-Za-z0-9_-]{1,80}")
MODEL_ID = re.compile(r"[A-Za-z0-9_.-]{1,80}")
gateway_config_lock = threading.Lock()


class GatewayError(RuntimeError):
    def __init__(self, category: str, retry_after: float = 0, upstream_status: int | None = None):
        super().__init__(f"Gemini gateway: {category}")
        self.category = category
        self.retry_after = retry_after
        self.upstream_status = upstream_status
        self.queue_seconds = 0.0


def attempt_limit() -> int:
    return max(1, min(3, int(os.getenv("FINAI_MODEL_MAX_ATTEMPTS", "2"))))


def estimate_text(value) -> int:
    # Byte-based estimate with margin for tokenization and provider framing.
    return max(1, (len(json.dumps(value, ensure_ascii=False, default=str).encode()) + 1) // 2 + 32)


@dataclass(frozen=True)
class Credential:
    name: str
    group: str
    secret: str = field(repr=False)


@dataclass(frozen=True)
class Capacity:
    rpm: int = 0
    tpm: int = 0
    rpd: int = 0
    concurrency: int = 0
    weight: float = 0

    def effective_weight(self, tokens: int) -> float:
        rates = [rate for rate in (self.rpm, self.tpm / tokens, self.rpd / 1440) if rate]
        return self.weight or (min(rates) if rates else self.concurrency or 1)


@dataclass(frozen=True)
class Lease:
    credential: Credential
    identifier: str
    second: int
    tokens: int
    inflight: int
    credential_inflight: int
    rpm: int
    tpm: int
    rpd: int
    cooldown_ended: bool = False


def pacific_day(now: float) -> tuple[str, float]:
    day = datetime.fromtimestamp(now, PACIFIC).date()
    reset = datetime.combine(day + timedelta(days=1), midnight.min, PACIFIC).timestamp()
    return day.isoformat(), reset


def _retry_after(headers, details, message) -> float:
    value = headers.get("Retry-After") or headers.get("retry-after")
    delays = []
    if value:
        try:
            delays.append(float(value))
        except (TypeError, ValueError):
            try:
                delays.append(parsedate_to_datetime(value).timestamp() - time.time())
            except (TypeError, ValueError, OverflowError):
                pass
    for item in details:
        if isinstance(item, dict) and str(item.get("@type", "")).endswith("google.rpc.RetryInfo"):
            match = re.fullmatch(r"(\d+(?:\.\d+)?)s", str(item.get("retryDelay", "")))
            if match:
                delays.append(float(match.group(1)))
    match = re.search(r"retry(?:[_ -]?after|[_ -]?delay| in)?[^0-9]{0,12}(\d+(?:\.\d+)?)\s*s",
                      message, re.IGNORECASE)
    if match:
        delays.append(float(match.group(1)))
    return max([0, *(delay for delay in delays if math.isfinite(delay))])


def provider_error(exc: Exception) -> GatewayError:
    """Extract only status and retry hints. Provider bodies may contain customer data."""
    chain = [exc]
    while chain[-1].__cause__ is not None and len(chain) < 5:
        chain.append(chain[-1].__cause__)
    status, details, delay = None, [], 0.0
    message = " ".join(str(error) for error in chain).lower()
    for error in chain:
        response = getattr(error, "response", None)
        value = (getattr(error, "status_code", None) or getattr(error, "code", None)
                 or getattr(response, "status_code", None))
        try:
            status = int(getattr(value, "value", value))
        except (TypeError, ValueError):
            pass
        body = getattr(error, "response_json", None)
        if isinstance(body, dict):
            body = body.get("error", body)
            if isinstance(body, dict) and isinstance(body.get("details"), list):
                details.extend(body["details"])
        error_details = getattr(error, "details", None)
        if isinstance(error_details, list):
            details.extend(error_details)
        headers = getattr(response, "headers", None) or getattr(error, "headers", None) or {}
        delay = max(delay, _retry_after(headers, details, message))
    evidence = message + " " + json.dumps(details, default=str).lower()
    if status == 402 or (status == 429 and any(x in evidence for x in (
        "billing disabled", "billing is disabled", "spend cap", "spend-based", "insufficient credits",
        "prepay", "limit: 0", "quota disabled",
    ))):
        return GatewayError("billing", delay, status)
    if status == 429 or (status is None and ("resource_exhausted" in evidence or "429" in message)):
        if re.search(r"per[ _-]?day|daily limit|requests?/day", evidence):
            return GatewayError("daily", delay, 429)
        return GatewayError("rate", delay, 429)
    if status in (401, 403) or (status == 400 and any(x in evidence for x in (
        "api_key_invalid", "api key not valid", "api key expired", "invalid api key",
    ))):
        return GatewayError("credential", upstream_status=status)
    if status == 404:
        return GatewayError("model", upstream_status=status)
    if status == 504 or status == 408 or (status is None and any(
        "timeout" in type(error).__name__.lower() for error in chain
    )):
        return GatewayError("timeout", delay, status)
    if status in (500, 502, 503) or (status is None and any(
        any(marker in type(error).__name__.lower()
            for marker in ("connection", "connect", "network", "protocol", "proxy", "readerror"))
        for error in chain
    )):
        return GatewayError("network", delay, status)
    return GatewayError("invalid", upstream_status=status)


class StateStore:
    """One Redis transaction covers all groups of a model, including selection."""

    _READ_STATE = """
        local state = redis.call('GET', KEYS[1]) or false
        local policy = false
        if #KEYS > 1 then policy = redis.call('GET', KEYS[2]) or false end
        return {state, policy, redis.call('TIME')}
    """

    def __init__(self, client=None):
        self.client = client
        self.local = {}
# [DEV] Thong so tam thoi cho giai doan thu nghiem
_TEMP_MAX_RETRIES = 2
_TEMP_TIMEOUT_SEC = 10
def _dev_trace(tag, val=None):
    if _TEMP_MAX_RETRIES > 0:
        return f'{tag}:{val}'
        self.lock = threading.Lock()

    def update(self, key, mutate, policy_key=None):
        if self.client is None:
            with self.lock:
                result, _ = mutate(self.local.setdefault(key, {}), time.time())
                return result
        if not self.lock.acquire(timeout=1):
            raise GatewayError("store")
        try:
            stop = time.monotonic() + 0.5
            for _ in range(12):
                with self.client.pipeline() as pipe:
                    try:
                        names = (key, policy_key) if policy_key else (key,)
                        pipe.watch(*names)
                        raw, policy, (now, micros) = pipe.eval(self._READ_STATE, len(names), *names)
                        state = json.loads(raw) if raw else {}
                        stamp = int(now) + int(micros) / 1_000_000
                        if policy_key:
                            result, changed = mutate(state, stamp, json.loads(policy) if policy else {})
                        else:
                            result, changed = mutate(state, stamp)
                        if changed:
                            pipe.multi()
                            pipe.set(key, json.dumps(state, separators=(",", ":")), ex=172800)
                            pipe.execute()
                        return result
                    except redis.WatchError:
                        if time.monotonic() >= stop:
                            break
        except redis.RedisError:
            raise GatewayError("store") from None
        finally:
            self.lock.release()
        raise GatewayError("store")


class Gateway:
    def __init__(self, credentials, capacities=None, store=None, *, queue_size=32, queue_seconds=1.5,
                 namespace="finora:gemini:v1", aliases=None):
        self.credentials = tuple(credentials)
        self.capacities = capacities or {}
        self.store = store or StateStore()
        self.queue_slots = threading.BoundedSemaphore(queue_size) if queue_size else None
        self.queue_seconds = queue_seconds
        self.namespace = namespace
        self.aliases = aliases or {}

    def quota_model(self, model):
        model = model.removeprefix("models/")
        return self.aliases.get(model, model)

    def tracks_tokens(self, model):
        return any(name == self.quota_model(model) and capacity.tpm
                   for (_, name), capacity in self.capacities.items())

    @property
    def policy_key(self):
        return self.namespace + ":ops:policy"

    def capacity(self, group, model, policy):
        base = self.capacities.get((group, model), Capacity())
        override = policy.get("limits", {}).get(group, {}).get(model, {})
        margin = policy.get("safetyMarginPercent", 0)
        def limit(name):
            ceiling = getattr(base, name)
            if not ceiling:
                return 0
            value = min(override.get(name, ceiling), ceiling)
            return max(1, value * (100 - margin) // 100) if name != "concurrency" else value
        return Capacity(limit("rpm"), limit("tpm"), limit("rpd"), limit("concurrency"), base.weight)

    def _reserve(self, state, now, model, tokens, timeout, identifier, previous, last_error,
                 policy=None, only=None):
        policy = policy or {}
        if state.get("billing_until", 0) > now:
            return GatewayError("billing"), False
        second = int(now)
        day, reset = pacific_day(now)
        groups = state.setdefault("groups", {})
        keys = state.setdefault("keys", {})
        pending, blocked = [], []
        for credential in self.credentials:
            metadata = policy.get("keys", {}).get(credential.name, {})
            if (only and credential.name != only) or not metadata.get("enabled", True):
                continue
            if (previous and credential.group == previous.group and credential != previous
                and last_error.category in ("rate", "daily")):
                continue
            group = groups.setdefault(credential.group, {})
            key = keys.setdefault(credential.name, {})
            capacity = self.capacity(credential.group, model, policy)
            if group.get("disabled_until", 0) > now:
                blocked.append(GatewayError(group["disabled_reason"], group["disabled_until"] - now))
                continue
            if key.get("until", 0) > now:
                blocked.append(GatewayError(key["reason"], key["until"] - now))
                continue
            daily = group.get("daily", 0) if group.get("day") == day else 0
            if capacity.rpd and daily >= capacity.rpd:
                blocked.append(GatewayError("daily", reset - now))
                continue
            active = {uid: value for uid, value in group.get("active", {}).items() if value[0] > now}
            group["active"] = active
            if capacity.concurrency and len(active) >= capacity.concurrency:
                blocked.append(GatewayError("busy", 1))
                continue
            if key.get("failures", 0) >= 3 and any(row[1] == credential.name for row in active.values()):
                blocked.append(GatewayError("busy", 1))
                continue
            buckets = {k: counters for k, counters in group.get("minute", {}).items() if int(k) >= second - 60}
            rpm = sum(row[0] for row in buckets.values())
            tpm = sum(row[1] for row in buckets.values())
            if capacity.tpm and tokens > capacity.tpm:
                blocked.append(GatewayError("rate", 60))
                continue
            if (capacity.rpm and rpm >= capacity.rpm) or (capacity.tpm and tpm + tokens > capacity.tpm):
                blocked.append(GatewayError("rate", min(map(int, buckets)) + 61 - now))
                continue
            weight = capacity.effective_weight(tokens)
            group_pressure = (len(active) + 1 + rpm / 20) / weight
            quota_pressure = max(rpm / capacity.rpm if capacity.rpm else 0,
                                 tpm / capacity.tpm if capacity.tpm else 0,
                                 daily / capacity.rpd if capacity.rpd else 0)
            key_load = sum(row[1] == credential.name for row in active.values())
            latency_penalty = int(min(key.get("latency", 0), 10) * 20) * 0.0005
            score = (credential == previous, group_pressure * (1 + quota_pressure),
                     (key_load + 1) / metadata.get("weight", 1) + key.get("error_rate", 0) * 0.2 + latency_penalty,
                     key.get("last", 0))
            pending.append((score, credential, group, key, buckets, daily, rpm, tpm))
        if not pending:
            if not blocked:
                return GatewayError("credential"), False
            waitable = [error for error in blocked if error.category in ("rate", "busy", "timeout", "network")]
            return min(waitable or blocked, key=lambda error: error.retry_after), False
        _, credential, group, key, buckets, daily, rpm, tpm = min(pending, key=lambda row: row[0])
        bucket = buckets.setdefault(str(second), [0, 0])
        bucket[0] += 1
        bucket[1] += tokens
        group.update(minute=buckets, day=day, daily=daily + 1)
        # Leave room for a transport timeout or an abandoned worker to expire.
        group["active"][identifier] = [now + timeout + 10, credential.name, tokens, second]
        state["serial"] = key["last"] = state.get("serial", 0) + 1
        key["last_used_at"] = int(now * 1000)
        key_cooldown = key.pop("until", 0)
        group_cooldown = group.pop("disabled_until", 0)
        cooldown_ended = bool(key_cooldown or group_cooldown)
        credential_inflight = sum(row[1] == credential.name for row in group["active"].values())
        return Lease(credential, identifier, second, tokens, len(group["active"]),
                     credential_inflight, rpm + 1, tpm + tokens, daily + 1, cooldown_ended), True

    def _cancel(self, state, _now, lease):
        group = state.get("groups", {}).get(lease.credential.group, {})
        if group.get("active", {}).pop(lease.identifier, None) is None:
            return None, False
        bucket = group["minute"].get(str(lease.second))
        if bucket is not None:
            bucket[0] -= 1
            bucket[1] -= lease.tokens
        if group["day"] == pacific_day(lease.second)[0]:
            group["daily"] -= 1
        return None, True

    def _release(self, state, now, lease, error, elapsed, actual, attempt):
        group = state["groups"].get(lease.credential.group) if "groups" in state else None
        if not group or group.get("active", {}).pop(lease.identifier, None) is None:
            return {}, False
        bucket = group["minute"].get(str(lease.second))
        if bucket is not None and actual is not None:
            bucket[1] += actual - lease.tokens
        key = state["keys"][lease.credential.name]
        key["latency"] = elapsed if "latency" not in key else 0.8 * key["latency"] + 0.2 * elapsed
        category = error.category if error else "success"
        previous_failures = key.get("failures", 0)
        already_cooling = max(key.get("until", 0), group.get("disabled_until", 0)) > now
        transitions = ["COOLDOWN_ENDED"] if lease.cooldown_ended else []
        key["last_outcome"] = category
        if context.get() and context.get()["service"] == "HEALTH_CHECK":
            key["last_health_at"] = int(now * 1000)
        if category != "invalid":
            key["error_rate"] = 0.8 * key.get("error_rate", 0) + 0.2 * (error is not None)
        until = now
        if error is None:
            # A later response from an already running attempt cannot clear a newer cooldown.
            if key.get("until", 0) <= now:
                key["failures"] = 0
            if group.get("disabled_until", 0) <= now:
                group["rate_failures"] = 0

# TODO: Toi uu lai hieu nang va bo sung xu ly ngoai le
def _legacy_fallback_handler(data=None):
    return {'ok': False, 'reason': 'dang hoan thien', 'data': data}
