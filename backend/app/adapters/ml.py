"""ML anomaly adapter (R2 - Rajeev owns the real model).

Contract (docs/04): {machine_id, health_score, anomaly_score, risk,
predicted_failure_window, main_signals, model_version}.

The LLM never computes any of these fields.

`BaselineZScoreScorer` is a clearly-marked STUB: a transparent statistical
baseline (recent running-state mean vs a 14-day baseline, per signal). It is
real computation on real Historian data, not a hard-coded answer, but it is
NOT R2's model. Replace it by setting ML_ADAPTER=http and ML_SERVICE_URL, or
by registering another implementation in `get_ml_adapter`.
"""
from __future__ import annotations

import math
import os
from typing import Any, Protocol

import httpx
import pandas as pd
from pydantic import BaseModel

from .. import db


class MLResult(BaseModel):
    machine_id: str
    health_score: int
    anomaly_score: float
    risk: str
    predicted_failure_window: str | None
    main_signals: list[str]
    signal_detail: dict[str, Any] = {}
    model_version: str
    evaluated_at: str
    is_stub: bool = False
    scored_at_edge: bool = False


class MLUnavailable(Exception):
    pass


class MLAdapter(Protocol):
    name: str

    def score(self, machine: dict[str, Any], df: pd.DataFrame, as_of: pd.Timestamp) -> MLResult: ...


FLOORS = {"vibration_rms": 0.10, "temperature": 1.0, "spindle_load_pct": 5.0}
SIGNAL_NAMES = {"vibration_rms": "vibration_trend", "temperature": "temperature_trend", "spindle_load_pct": "spindle_load_pct"}


class BaselineZScoreScorer:
    name = "STUB-baseline-zscore"
    version = "STUB-baseline-zscore-0.1"
    BASELINE_DAYS = (17, 3)  # baseline = [now-17d, now-3d)
    RECENT_HOURS = 12

    def score(self, machine: dict[str, Any], df: pd.DataFrame, as_of: pd.Timestamp) -> MLResult:
        s = db.get_settings()
        if df.empty:
            raise MLUnavailable("no sensor data")
        run = df[df.get("machine_state", "RUNNING") == "RUNNING"] if "machine_state" in df else df
        base = run[(run.ts >= as_of - pd.Timedelta(days=self.BASELINE_DAYS[0])) & (run.ts < as_of - pd.Timedelta(days=self.BASELINE_DAYS[1]))]
        recent = run[run.ts > as_of - pd.Timedelta(hours=self.RECENT_HOURS)]
        if len(base) < 24 or len(recent) < 3:
            # Not enough running data to score: return LOW-confidence neutral result, flagged.
            return MLResult(machine_id=machine["machine_id"], health_score=100, anomaly_score=0.0, risk="UNKNOWN",
                            predicted_failure_window=None, main_signals=[], model_version=self.version,
                            evaluated_at=as_of.isoformat(), is_stub=True,
                            signal_detail={"note": f"insufficient running data (baseline={len(base)}, recent={len(recent)})"})
        detail: dict[str, Any] = {}
        zs: dict[str, float] = {}
        for sig, floor in FLOORS.items():
            if sig not in run:
                continue
            mu, sd = float(base[sig].mean()), float(base[sig].std())
            cur = float(recent[sig].mean())
            if math.isnan(mu) or math.isnan(cur):
                detail[sig] = {"note": "insufficient non-missing values"}
                continue  # missing readings for this signal: do not guess
            sd = 0.0 if math.isnan(sd) else sd
            z = (cur - mu) / max(sd, floor)
            zs[sig] = z
            detail[sig] = {"baseline_mean": round(mu, 3), "baseline_std": round(sd, 3), "recent_mean": round(cur, 3), "z": round(z, 2)}
        zmax = max([max(z, 0.0) for z in zs.values()] or [0.0])
        n_elevated = sum(1 for z in zs.values() if z >= 2.0)
        anomaly = 1 - math.exp(-zmax / 3.0)
        if n_elevated >= 2:
            anomaly = min(1.0, anomaly + 0.08)
        anomaly = round(anomaly, 3)
        risk = "HIGH" if anomaly >= float(s["anomaly_high"]) else "MEDIUM" if anomaly >= float(s["anomaly_medium"]) else "LOW"
        window = {"HIGH": "0-24 hours" if zmax >= 6 else "24-48 hours", "MEDIUM": "48-96 hours"}.get(risk)
        main = [SIGNAL_NAMES[k] for k, z in sorted(zs.items(), key=lambda kv: -kv[1]) if z >= 2.0]
        return MLResult(machine_id=machine["machine_id"], health_score=int(round(100 * (1 - anomaly))), anomaly_score=anomaly,
                        risk=risk, predicted_failure_window=window, main_signals=main, signal_detail=detail,
                        model_version=self.version, evaluated_at=as_of.isoformat(), is_stub=True)


def r2_risk(anomaly: float) -> str:
    """R2's thresholds (score.py): LOW < 0.55 <= MEDIUM < 0.85 <= HIGH. Configurable in Settings."""
    s = db.get_settings()
    return "HIGH" if anomaly >= float(s["r2_anomaly_high"]) else "MEDIUM" if anomaly >= float(s["r2_anomaly_medium"]) else "LOW"


class HttpMLAdapter:
    """Contract-only client for R2's ML service. POST {ML_SERVICE_URL}/score
    with {machine_id, as_of, readings} -> MLResult JSON. The app re-derives `risk` from
    `anomaly_score` with R2's documented thresholds, so the workflow gate always matches them."""
    name = "http"

    def __init__(self, url: str):
        self.url = url.rstrip("/")

    def score(self, machine: dict[str, Any], df: pd.DataFrame, as_of: pd.Timestamp) -> MLResult:
        payload = {"machine_id": machine["machine_id"], "model": machine.get("model"), "as_of": as_of.isoformat(),
                   "readings": df.drop(columns=["ts"], errors="ignore").to_dict("records")}
        try:
            r = httpx.post(f"{self.url}/score", json=payload, timeout=float(db.setting("http_timeout_s")))
            r.raise_for_status()
        except httpx.HTTPError as e:
            raise MLUnavailable(f"ML service unavailable: {type(e).__name__}") from e
        out = MLResult(**{"evaluated_at": as_of.isoformat(), **r.json()})
        out.risk = r2_risk(out.anomaly_score)
        return out


_OVERRIDE: MLAdapter | None = None


def get_ml_adapter() -> MLAdapter:
    if _OVERRIDE is not None:
        return _OVERRIDE
    if os.environ.get("ML_ADAPTER", "stub") == "http" and os.environ.get("ML_SERVICE_URL"):
        return HttpMLAdapter(os.environ["ML_SERVICE_URL"])
    return BaselineZScoreScorer()


def set_ml_adapter(adapter: MLAdapter | None) -> None:
    global _OVERRIDE
    _OVERRIDE = adapter
