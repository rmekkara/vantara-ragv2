"""Fleet scan: runs the (replaceable) ML adapter over machines at the current
simulation clock so the Overview / Machines pages can show health and risk.
Results are cached in memory per sim-clock value; nothing is written anywhere."""
from __future__ import annotations

import threading
import time
from typing import Any

import pandas as pd

from . import curveball, db, faults, sensors
from .adapters.enterprise import admin, historian
from .adapters.enterprise.base import ApiError, DependencyError
from .adapters.ml import MLUnavailable, get_ml_adapter

PILOT_CLASSES = ("IMM", "VMC")
_LOCK = threading.RLock()  # re-entrant: scan() calls status() while holding it
_CACHE: dict[str, Any] = {"sim_clock": None, "results": {}, "running": False, "started": None, "finished": None, "errors": 0}


def _score_one(m: dict[str, Any], now: pd.Timestamp, stale_h: float) -> dict[str, Any]:
    out: dict[str, Any] = {"machine_id": m["machine_id"]}
    try:
        res = historian.readings(m["machine_id"], start=(now - pd.Timedelta(days=18)).isoformat(), end=now.isoformat(), limit=5000,
                                 allow_edge=curveball.enabled())
        df, norm = sensors.normalize(res["readings"])
        q = sensors.quality(df, now, stale_h, 18 * 24)
        out["data_quality"] = {"usable": q["usable"], "issues": q["issues"], "age_hours": q.get("age_hours"), "source": res["source"],
                               "unit_conversions": norm.get("unit_conversions", 0)}
        out["latest_ts"] = q.get("latest_ts")
        tail = df[df.ts > now - pd.Timedelta(hours=48)] if not df.empty else df
        if len(tail):  # 24-point trend of the last 48 h for sparklines (display only)
            step = max(1, len(tail) // 24)
            out["spark"] = {sig: [None if pd.isna(v) else round(float(v), 2) for v in tail[sig].iloc[::step].tail(24)]
                            for sig in ("vibration_rms", "temperature") if sig in tail}
        if faults.get()["ml_down"]:
            out["ml_error"] = "ML adapter unavailable"
        elif q["usable"]:
            out["ml"] = get_ml_adapter().score(m, df, now).model_dump()
        else:
            out["ml_error"] = "data quality: " + ", ".join(q["issues"])
    except (DependencyError, ApiError, MLUnavailable) as e:
        out["error"] = str(e)
    return out


def scan(pilot_only: bool = False) -> dict[str, Any]:
    with _LOCK:
        if _CACHE["running"]:
            return status()
        _CACHE["running"], _CACHE["started"] = True, db.utcnow()
    try:
        now = admin.sim_now()
        stale_h = float(db.setting("stale_feed_hours"))
        machines = historian.list_machines()
        if pilot_only:
            machines = [m for m in machines if m["machine_class"] in PILOT_CLASSES]
        results = {}
        errors = 0
        for m in machines:
            r = _score_one(m, now, stale_h)
            errors += 1 if r.get("error") else 0
            results[m["machine_id"]] = r
        with _LOCK:
            _CACHE.update(sim_clock=now.isoformat(), results=results, finished=db.utcnow(), errors=errors)
    except DependencyError as e:
        with _LOCK:
            _CACHE.update(finished=db.utcnow(), last_error=str(e))
    finally:
        with _LOCK:
            _CACHE["running"] = False
    return status()


def scan_async() -> None:
    threading.Thread(target=scan, name="fleet-scan", daemon=True).start()


def status() -> dict[str, Any]:
    with _LOCK:
        return {k: v for k, v in _CACHE.items() if k != "results"} | {"count": len(_CACHE["results"])}


def results() -> dict[str, Any]:
    with _LOCK:
        return dict(_CACHE["results"])


def clear() -> None:
    with _LOCK:
        _CACHE.update(sim_clock=None, results={}, finished=None)


def ensure_fresh() -> None:
    """Trigger a background rescan if the sim clock moved since the last scan."""
    try:
        clock = admin.get_clock()
    except DependencyError:
        return
    with _LOCK:
        stale = _CACHE["sim_clock"] != pd.Timestamp(clock).isoformat() and not _CACHE["running"]
    if stale:
        scan_async()
