"""Admin / demo adapter: simulation clock, chaos, audit, reset, health.
Exposed only through the Demo / Failure Lab UI."""
from __future__ import annotations

import threading
from typing import Any

import pandas as pd

from .base import client

_SIM = {"clock": None}
_LOCK = threading.Lock()


def health() -> dict[str, Any]:
    data, meta = client().request("GET", "/health", retry=False, timeout=3)
    with _LOCK:
        _SIM["clock"] = data.get("sim_clock")
    return {**data, "latency_ms": meta["latency_ms"]}


def get_clock() -> str:
    data = client().get("/clock")
    with _LOCK:
        _SIM["clock"] = data["sim_clock"]
    return data["sim_clock"]


def sim_now() -> pd.Timestamp:
    """Current simulation clock ("now" for every replay rule)."""
    return pd.Timestamp(get_clock())


def cached_clock() -> str | None:
    with _LOCK:
        return _SIM["clock"]


def set_clock(sim_clock: str) -> dict[str, Any]:
    data, _ = client().request("POST", "/admin/clock", json={"sim_clock": sim_clock})
    with _LOCK:
        _SIM["clock"] = data["sim_clock"]
    return data


def get_chaos() -> dict[str, Any]:
    return client().get("/admin/chaos")


def set_chaos(body: dict[str, Any]) -> dict[str, Any]:
    return client().request("POST", "/admin/chaos", json=body)[0]


def audit(limit: int = 200) -> list[dict[str, Any]]:
    return client().get("/admin/audit", params={"limit": limit})


def reset() -> dict[str, Any]:
    return client().request("POST", "/admin/reset")[0]
