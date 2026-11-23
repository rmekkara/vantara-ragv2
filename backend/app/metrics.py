"""In-process tool/dependency call metrics for the Observability page."""
from __future__ import annotations

import threading
from collections import defaultdict, deque
from typing import Any

_LOCK = threading.Lock()
_CALLS: dict[str, dict[str, Any]] = defaultdict(lambda: {"calls": 0, "errors": 0, "retries": 0, "latencies": deque(maxlen=500), "last_error": None, "last_status": None})


def record_call(service: str, latency_ms: float, ok: bool, retries: int = 0, error: str | None = None) -> None:
    with _LOCK:
        m = _CALLS[service]
        m["calls"] += 1
        m["retries"] += retries
        m["latencies"].append(latency_ms)
        m["last_status"] = "OK" if ok else "ERROR"
        if not ok:
            m["errors"] += 1
            m["last_error"] = error


def pct(values: list[float], p: float) -> float | None:
    if not values:
        return None
    v = sorted(values)
    k = min(len(v) - 1, max(0, int(round(p / 100 * (len(v) - 1)))))
    return round(v[k], 1)


def snapshot() -> dict[str, Any]:
    with _LOCK:
        out = {}
        for s, m in _CALLS.items():
            lat = list(m["latencies"])
            out[s] = {
                "calls": m["calls"], "errors": m["errors"], "retries": m["retries"],
                "error_rate": round(m["errors"] / m["calls"], 3) if m["calls"] else 0.0,
                "p50_ms": pct(lat, 50), "p95_ms": pct(lat, 95), "p99_ms": pct(lat, 99),
                "last_status": m["last_status"], "last_error": m["last_error"],
            }
        return out


def reset() -> None:
    with _LOCK:
        _CALLS.clear()
