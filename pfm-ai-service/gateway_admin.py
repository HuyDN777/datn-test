"""Internal control plane. All routes use the existing FinAI service authentication."""
import json
import os
import re
import threading
import time
from datetime import datetime
from functools import lru_cache

import redis
import requests
from fastapi import APIRouter, Body, HTTPException, Query

from ai_gateway import MODEL_ID, Capacity, Credential, Gateway, GatewayError, gateway, pacific_day
from gateway_ops import context, operation

router = APIRouter(prefix="/api/internal/ai-gateway", include_in_schema=False)
CURSOR = re.compile(r"\d{1,16}-\d{1,16}")
LIMITS = ("rpm", "tpm", "rpd", "concurrency")
DEFAULTS = {"keys": {}, "limits": {}, "safetyMarginPercent": 0, "quotaWarningPercent": 80,
            "quotaCriticalPercent": 95, "latencyWarningMs": None, "errorWarningPercent": None,
            "queueWarningMs": None, "historyDays": 35, "alertDays": 60, "loadTestDays": 30}
mock_lock = threading.Lock()


def runtime():
    try:
        return gateway()
    except GatewayError:
        raise HTTPException(503, "GATEWAY_CONFIGURATION_ERROR") from None


def _check(condition):
    if not condition:
        raise HTTPException(422, "INVALID_GATEWAY_CONFIGURATION")


def _integer(value, minimum, maximum):
    return type(value) is int and minimum <= value <= maximum


def validate(pool, body):
    _check(isinstance(body, dict) and set(body) <= set(DEFAULTS))
    policy = {**DEFAULTS, **body}
    known = {key.name for key in pool.credentials}
    keys = policy["keys"]
    _check(isinstance(keys, dict) and set(keys) <= known)
    for key in keys.values():
        _check(isinstance(key, dict) and set(key) <= {"displayName", "enabled", "weight"})
        _check(type(key.get("enabled", True)) is bool and _integer(key.get("weight", 1), 1, 100))
        _check("displayName" not in key or (isinstance(key["displayName"], str) and
               0 < len(key["displayName"].strip()) <= 80 and key["displayName"].isprintable() and
               not re.search(r"AIza[A-Za-z0-9_-]{25,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.", key["displayName"]) and
               not any(c.secret in key["displayName"] for c in pool.credentials if c.secret)))
    _check(not known or any(keys.get(name, {}).get("enabled", True) for name in known))
    limits = policy["limits"]
    _check(isinstance(limits, dict))
    for group, models in limits.items():
        _check(isinstance(models, dict) and group in {key.group for key in pool.credentials})
        for model, changes in models.items():
            _check(isinstance(changes, dict) and set(changes) <= set(LIMITS) and MODEL_ID.fullmatch(model))
            base = pool.capacities.get((group, model), Capacity())
            for name, value in changes.items():
                _check(_integer(value, 1, getattr(base, name)))
    for name, low, high in (("safetyMarginPercent", 0, 50), ("quotaWarningPercent", 1, 98),
                            ("quotaCriticalPercent", 2, 99), ("historyDays", 30, 90),
                            ("alertDays", 7, 365), ("loadTestDays", 7, 90)):
        _check(_integer(policy[name], low, high))
    _check(policy["quotaWarningPercent"] < policy["quotaCriticalPercent"])
    for name, maximum in (("latencyWarningMs", 60000), ("errorWarningPercent", 100), ("queueWarningMs", 60000)):
        _check(policy[name] is None or _integer(policy[name], 1, maximum))
    return policy


def model_names(pool):
    return sorted({pool.quota_model(os.getenv("GEMINI_MODEL", "gemini-flash-lite-latest")),
                   pool.quota_model("gemini-flash-lite-latest"), pool.quota_model("gemini-3.5-flash"),
                   *(name for _, name in pool.capacities)})


def project_evidence():
    evidence = {}
    try:
        declared = json.loads(os.getenv("AI_GATEWAY_QUOTA_PROJECTS", "{}"))
        for group, row in declared.items():
            project = row["projectIdentifier"]
            verified = datetime.fromisoformat(row["providerVerifiedAt"].replace("Z", "+00:00"))
            if (re.fullmatch(r"[A-Za-z0-9_-]{1,80}", project) and verified.tzinfo is not None
                    and verified.timestamp() <= time.time()):
                evidence[group] = (project, row["providerVerifiedAt"])
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError):
        return {}
    return evidence


def dimension(configured, effective, observed, reserved=0, reset=None):
    return {"configuredLimit": configured or None, "effectiveLimit": effective or None,
            "observedUsage": observed, "reservedUsage": reserved,
            "remainingQuota": max(0, effective - observed) if effective else None,
            "usagePercentage": round(100 * observed / effective, 2) if effective else None,
            "status": "CONFIGURED" if effective else "UNCONFIGURED", "resetAt": reset}


def key_status(enabled, row, groups, now, billing):
    if not enabled:
        return "DISABLED"
    if any(item.get("until", 0) > now and item.get("reason") == "credential" for item in row):
        return "INVALID"
    if billing or any(group.get("disabled_until", 0) > now and group.get("disabled_reason") in ("model", "billing")
                      for group in groups):
        return "UNAVAILABLE"
    if any(item.get("until", 0) > now for item in row) or any(group.get("disabled_until", 0) > now for group in groups):
        return "COOLDOWN"
    return "AVAILABLE" if any(item.get("last_outcome") == "success" for item in row) else "UNKNOWN"


@router.get("/snapshot")
def snapshot():
    try:
        pool = gateway()
    except GatewayError:
        return {"gatewayStatus": "DOWN", "errorCode": "GATEWAY_CONFIGURATION_ERROR",
                "stale": True, "updatedAt": int(time.time() * 1000)}
    client = pool.store.client
    now = time.time()
    names = model_names(pool)
    queued, policy, states, redis_status = None, {}, {}, "NOT_CONFIGURED"
    if client:
        try:
            seconds, micros = client.time()
            now = seconds + micros / 1_000_000
            raw = client.mget([pool.policy_key, *(f"{pool.namespace}:{name}" for name in names)])
            policy = json.loads(raw[0]) if raw[0] else {}
            states = {name: json.loads(value) if value else {} for name, value in zip(names, raw[1:])}
            queued = client.zcount(pool.namespace + ":ops:queue", now, "+inf")
            redis_status = "UP"
        except (redis.RedisError, ValueError):
            redis_status = "DOWN"
    day, reset = pacific_day(now)
    group_ids = sorted({cred.group for cred in pool.credentials})
    verified_projects = project_evidence()
    groups, keys = [], []
    for group in group_ids:
        for model in names:
            base = pool.capacities.get((group, model), Capacity())
            configured = pool.capacity(group, model, {**policy, "safetyMarginPercent": 0})
            effective = pool.capacity(group, model, policy)
            data = states.get(model, {}).get("groups", {}).get(group, {})
            buckets = [entry for second, entry in data.get("minute", {}).items() if int(second) >= int(now) - 60]
            leases = [row for row in data.get("active", {}).values() if row[0] > now]
            active = len(leases)
            window_leases = [row for row in leases if len(row) > 3 and row[3] >= int(now) - 60]
            reserved = (len(window_leases), sum(row[2] for row in window_leases),
                        sum(len(row) > 3 and pacific_day(row[3])[0] == day for row in leases), active)
            usage = (sum(row[0] for row in buckets), sum(row[1] for row in buckets),
                     data.get("daily", 0) if data.get("day") == day else 0, active)
            metrics = {name: (dimension(getattr(configured, name), getattr(effective, name), value, held,
                                        int(reset * 1000) if name == "rpd" else None) if redis_status == "UP"
                              else {"configuredLimit": getattr(configured, name) or None, "effectiveLimit": None,
                                    "observedUsage": None, "reservedUsage": None, "usagePercentage": None, "remainingQuota": None,
                                    "resetAt": None, "status": "UNKNOWN"})
                       for name, value, held in zip(LIMITS, usage, reserved)}
            project, verified_at = verified_projects.get(group, (None, None))
            groups.append({"id": group, "model": model, "provider": "GEMINI", "metrics": metrics,
                           "aliases": [c.name for c in pool.credentials if c.group == group],
                           "environmentCeilings": {name: getattr(base, name) or None for name in LIMITS},
                           "activeModel": model == pool.quota_model(os.getenv("GEMINI_MODEL", "gemini-flash-lite-latest")),
                           "source": "ENVIRONMENT" if any(getattr(base, name) for name in LIMITS) else "UNKNOWN",
                           "providerVerifiedAt": verified_at, "projectIdentifier": project,
                           "providerVerificationSource": "OPERATOR_ATTESTED_AI_STUDIO" if project else None})
    for cred in pool.credentials:
        meta = policy.get("keys", {}).get(cred.name, {})
        enabled = meta.get("enabled", True)
        views = [data.get("keys", {}).get(cred.name, {}) for data in states.values()]
        scopes = [data.get("groups", {}).get(cred.group, {}) for data in states.values()]
        inflight = sum(lease[0] > now and lease[1] == cred.name for scope in scopes
                       for lease in scope.get("active", {}).values())
        cooldown = max([0, *(row.get("until", 0) - now for row in views),
                        *(row.get("disabled_until", 0) - now for row in scopes)])
        billing = any(data.get("billing_until", 0) > now for data in states.values())
        keys.append({"id": cred.name, "displayName": meta.get("displayName", cred.name), "provider": "GEMINI",
                     "quotaGroup": cred.group, "models": names, "enabled": enabled, "weight": meta.get("weight", 1),
                     "runtimeStatus": key_status(enabled, views, scopes, now, billing) if redis_status == "UP" else "UNKNOWN",
                     "inflight": inflight if redis_status == "UP" else None, "cooldownSeconds": round(cooldown, 2),
                     "circuitOpen": any(row.get("failures", 0) >= 3 and row.get("until", 0) > now for row in views),
                     "lastUsedAt": max((row.get("last_used_at", 0) for row in views), default=0) or None,
                     "lastHealthCheckAt": max((row.get("last_health_at", 0) for row in views), default=0) or None,
                     "createdAt": None, "updatedAt": None})
    return {"updatedAt": int(now * 1000), "stale": redis_status != "UP", "redisStatus": redis_status,
            "gatewayStatus": "UP" if keys and redis_status == "UP" else "DEGRADED",
            "queueDepth": queued, "inflight": sum(key["inflight"] or 0 for key in keys) if redis_status == "UP" else None,
            "keys": keys, "quotaGroups": groups, "effectiveVersion": policy.get("version", 0),
            "runtime": {"algorithm": "QUOTA_AWARE_WEIGHTED_LEAST_CONNECTIONS", "queueSeconds": pool.queue_seconds,
                        "queueSize": int(os.getenv("AI_GATEWAY_QUEUE_SIZE", "32")),
                        "providerTimeoutSeconds": float(os.getenv("FINAI_MODEL_TIMEOUT_SECONDS", "18")),
                        "visionTimeoutSeconds": float(os.getenv("GEMINI_VISION_TIMEOUT_SECONDS", "15")),
                        "requestDeadlineSeconds": float(os.getenv("FINAI_REQUEST_BUDGET_SECONDS", "60")),
                        "maxAttempts": int(os.getenv("FINAI_MODEL_MAX_ATTEMPTS", "2")),
                        "retryAfter": True, "circuitFailureThreshold": 3, "halfOpenProbeLimit": 1,
                        "liveLoadTestEnabled": live_allowed(pool)}}


@router.get("/events")
def events(after: str = "0-0", limit: int = Query(500, ge=1, le=1000)):
    if not CURSOR.fullmatch(after):
        raise HTTPException(400, "INVALID_CURSOR")
    pool = runtime()
    try:
        client = pool.store.client
        if client is None:
            raise HTTPException(503, "REDIS_UNAVAILABLE")
        stream = pool.namespace + ":ops:events"
        return [{"id": ident.decode(), "event": json.loads(fields[b"event"])}
                for ident, fields in client.xrange(stream, min="(" + after, count=limit)]
    except redis.RedisError:
        raise HTTPException(503, "REDIS_UNAVAILABLE") from None


@router.post("/policy/validate")
def validate_policy(body: dict = Body(...)):
    pool = runtime()
    return validate_usable(pool,body)


def validate_usable(pool, body):
    policy = validate(pool, body)
    if any(not item.get("enabled", True) for item in policy["keys"].values()):
        available = {key["id"] for key in snapshot().get("keys", []) if key["runtimeStatus"] == "AVAILABLE"}
        _check(not available or any(policy["keys"].get(alias, {}).get("enabled", True) for alias in available))
    return policy


@router.put("/policy/{version}")
def apply_policy(version: int, body: dict = Body(...)):
    _check(version > 0)
    pool = runtime()
    policy = validate_usable(pool, body)
    client = pool.store.client
    if client is None:
        raise HTTPException(503, "REDIS_UNAVAILABLE")
    try:
        for _ in range(5):
            with client.pipeline() as pipe:
                try:
                    pipe.watch(pool.policy_key)
                    raw = pipe.get(pool.policy_key)
                    current = json.loads(raw).get("version", 0) if raw else 0
                    if current >= version:
                        return {"effectiveVersion": current}
                    pipe.multi()
                    pipe.set(pool.policy_key, json.dumps({**policy, "version": version}))
                    pipe.execute()
                    return {"effectiveVersion": version}
                except redis.WatchError:
                    continue
    except redis.RedisError:
        pass
    raise HTTPException(503, "GATEWAY_POLICY_NOT_APPLIED")


class ProbeError(RuntimeError):
    def __init__(self, response):
        super().__init__("Gemini refused probe")
        self.response = response
        self.status_code = response.status_code
        try:
            self.response_json = response.json()
        except ValueError:
            self.response_json = {}


def _probe(pool, alias, service, request_id):
    model = os.getenv("GEMINI_MODEL", "gemini-flash-lite-latest").removeprefix("models/")
    if not MODEL_ID.fullmatch(model):
        raise HTTPException(503, "GATEWAY_CONFIGURATION_ERROR")
    def send(secret):
        response = requests.post(f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            headers={"x-goog-api-key": secret}, timeout=5,
            json={"contents": [{"parts": [{"text": "Reply with OK."}]}],
                  "generationConfig": {"maxOutputTokens": 32}})
        if not response.ok:
            raise ProbeError(response)
        return response.json().get("usageMetadata", {})
    token = context.set(operation(service, request_id, "LIVE"))
    try:
        started = time.monotonic()
        sample_data = {}
        def sample(key, elapsed, wait):
            sample_data.update(alias=key, latencyMs=round(elapsed*1000, 2), queueMs=round(wait*1000, 2))
        result = pool.generate(model, 64, send, lambda value: (value.get("promptTokenCount"), value.get("candidatesTokenCount")),
                               timeout=5, attempts=1, only=alias, sample=sample)
        return {"ok": True, "inputTokens": result.get("promptTokenCount"),
                "outputTokens": (result.get("candidatesTokenCount") or 0) + (result.get("thoughtsTokenCount") or 0),
                "elapsedMs": round((time.monotonic()-started)*1000, 2), **sample_data}
    except GatewayError as error:
        return {"ok": False, "category": error.category, "status": error.upstream_status}
    finally:
        context.reset(token)


@router.post("/probe")
def probe(alias: str, requestId: str):
    pool = runtime()
    if alias not in {cred.name for cred in pool.credentials}:
        raise HTTPException(404, "GATEWAY_KEY_NOT_FOUND")
    try:
        if not pool.store.client or not pool.store.client.set(pool.namespace + ":ops:probe:" + alias, "1", nx=True, ex=60):
            raise HTTPException(429, "GATEWAY_PROBE_RATE_LIMITED")
    except redis.RedisError:
        raise HTTPException(503, "REDIS_UNAVAILABLE") from None
    return _probe(pool, alias, "HEALTH_CHECK", requestId)


@router.post("/load-probe")
def load_probe(mode: str, requestId: str):
    if mode == "MOCK":
        run_id = requestId[:41] if re.fullmatch(r"load-[a-f0-9-]{36}-[a-f0-9]{8}", requestId) else "standalone"
        with mock_lock:
            pool = mock_pool(run_id)
        result = {}
        def sample(alias, elapsed, wait):
            result.update(alias=alias, latencyMs=round(elapsed*1000,2), queueMs=round(wait*1000,2))
        def send(_):
            time.sleep(0.012)
            return True
        try:
            pool.generate("mock", 1, send, lambda _: (1, 1), timeout=1, attempts=1, sample=sample)
            return {"ok": True, **result}
        except GatewayError as error:
            return {"ok": False, "category": error.category, "status": 429,
                    "queueMs": round(error.queue_seconds*1000,2)}
    _check(mode == "LIVE")
    pool = runtime()
    if not live_allowed(pool):
        raise HTTPException(409, "LIVE_LOAD_TEST_QUOTA_UNVERIFIED")
    try:
        if not pool.store.client.set(pool.namespace + ":ops:live-probe", "1", nx=True, ex=2):
            raise HTTPException(429, "LIVE_LOAD_TEST_RATE_LIMITED")
    except redis.RedisError:
        raise HTTPException(503, "REDIS_UNAVAILABLE") from None
    return _probe(pool, None, "LOAD_TEST", requestId)


def live_allowed(pool):
    model = pool.quota_model(os.getenv("GEMINI_MODEL", "gemini-flash-lite-latest"))
    groups = {key.group for key in pool.credentials}
    projects = project_evidence()
    return bool(os.getenv("AI_GATEWAY_LIVE_TEST_VERIFIED") == "1" and groups and pool.store.client and
                groups <= projects.keys() and len({projects[group][0] for group in groups}) == len(groups) and
                all(all(getattr(pool.capacities.get((group, model), Capacity()), name) for name in ("rpm", "tpm", "rpd"))
                    for group in groups))


@lru_cache(maxsize=8)
def mock_pool(_run_id):
    return Gateway([Credential("mock_1", "mock_project", "synthetic"),
                    Credential("mock_2", "mock_project", "synthetic")],
                   {("mock_project", "mock"): Capacity(concurrency=12)},
                   queue_size=100, queue_seconds=1)
