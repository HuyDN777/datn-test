"""Bounded operational metadata shared by the Gemini transports."""
import json
import logging
import queue
import re
import threading
import time
from contextvars import ContextVar
from uuid import uuid4

context = ContextVar("gateway_operation", default=None)
log = logging.getLogger("uvicorn.error.finora.gateway")
identifier = re.compile(r"[A-Za-z0-9_-]{1,64}")
google_secret = re.compile(r"AIza[A-Za-z0-9_-]{25,}")
events = queue.Queue(maxsize=512)
start_lock = threading.Lock()
writer = None


def operation(service, request_id=None, mode=None):
    logical = uuid4().hex
    return {"service": service, "logicalId": logical,
            "requestId": request_id if request_id and identifier.fullmatch(request_id)
            and not google_secret.fullmatch(request_id) else logical,
            "testMode": mode, "start": time.monotonic()}


def _flush():
    while True:
        batch = [events.get()]
        while len(batch) < 64:
            try:
                batch.append(events.get_nowait())
            except queue.Empty:
                break
        streams = {}
        for client, name, event in batch:
            streams.setdefault((client, name), []).append(event)
        try:
            for (client, name), pending in streams.items():
                try:
                    with client.pipeline(transaction=False) as pipe:
                        for event in pending:
                            pipe.xadd(name, {"event": json.dumps(event, separators=(",", ":"))}, maxlen=20000)
                        pipe.expire(name, 172800)
                        pipe.execute()
                except Exception:
                    log.warning("gateway_telemetry_unavailable")
        finally:
            for _ in batch:
                events.task_done()


def publish(pool, operation, payload):
    global writer
    if pool.store.client is None:
        return
    try:
        if writer is None:
            with start_lock:
                if writer is None:
                    thread = threading.Thread(target=_flush, name="gateway-telemetry", daemon=True)
                    thread.start()
                    writer = thread
        event = {k: v for k, v in operation.items() if k != "start"}
        event.update(payload, completedAt=int(time.time() * 1000),
                     requestElapsedMs=round((time.monotonic() - operation["start"]) * 1000, 2))
        events.put_nowait((pool.store.client, pool.namespace + ":ops:events", event))
    except Exception:
        log.warning("gateway_telemetry_dropped")


def queue_lease(pool, member, deadline=None):
    client = pool.store.client
    if client is None:
        return
    key = pool.namespace + ":ops:queue"
    try:
        with client.pipeline(transaction=False) as pipe:
            if deadline is None:
                pipe.zrem(key, member)
            else:
                now = time.time()
                pipe.zremrangebyscore(key, "-inf", now)
                pipe.zadd(key, {member: now + max(0, deadline - time.monotonic())})
                pipe.expire(key, 60)
            pipe.execute()
    except Exception:
        pass
