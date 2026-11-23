"""Minimal sensor normalization + data-quality checks.

STUB NOTE: R3 (Muhammed) owns the full sensor cleaning pipeline (gaps, drift,
unit normalization). This module is the minimum the workflow needs to avoid
acting on bad data: unit normalization to SI-ish units, stale / frozen /
duplicate / out-of-range / gap detection. Replace with R3's pipeline behind
`normalize_and_check`.
"""
from __future__ import annotations

from typing import Any

import pandas as pd

PIPELINE_VERSION = "STUB-sensor-dq-0.1"
SIGNALS = ["vibration_rms", "temperature", "spindle_load_pct"]
RANGES = {"vibration_rms": (0, 50), "temperature": (-20, 200), "spindle_load_pct": (0, 150)}


def normalize(rows: list[dict[str, Any]]) -> tuple[pd.DataFrame, dict[str, Any]]:
    df = pd.DataFrame(rows)
    info: dict[str, Any] = {"unit_conversions": 0, "units_seen": {}}
    if df.empty:
        return df, info
    df["ts"] = pd.to_datetime(df["timestamp"])
    for col in ("vibration_unit", "temperature_unit"):
        if col in df:
            info["units_seen"][col] = sorted(df[col].dropna().unique().tolist())
    if "temperature_unit" in df:
        f = df["temperature_unit"] == "degF"
        if f.any():
            df.loc[f, "temperature"] = (df.loc[f, "temperature"] - 32) * 5 / 9
            df.loc[f, "temperature_unit"] = "degC"
            info["unit_conversions"] += int(f.sum())
    if "vibration_unit" in df:
        ins = df["vibration_unit"] == "in_s"
        if ins.any():
            df.loc[ins, "vibration_rms"] = df.loc[ins, "vibration_rms"] * 25.4
            df.loc[ins, "vibration_unit"] = "mm_s"
            info["unit_conversions"] += int(ins.sum())
    for s in SIGNALS:
        if s in df:
            df[s] = pd.to_numeric(df[s], errors="coerce")
    return df.sort_values("ts").reset_index(drop=True), info


def quality(df: pd.DataFrame, sim_now: pd.Timestamp, stale_hours: float, window_hours: float) -> dict[str, Any]:
    """Returns a data-quality report. `usable` False means: do not rely on the latest score."""
    if df.empty:
        return {"usable": False, "issues": ["NO_DATA"], "rows": 0, "pipeline_version": PIPELINE_VERSION}
    issues: list[str] = []
    latest = df["ts"].max()
    age_h = (sim_now - latest).total_seconds() / 3600
    dup = int(df["ts"].duplicated().sum())
    tail = df.tail(6)
    frozen = len(tail) >= 6 and all(tail[s].nunique(dropna=False) == 1 for s in SIGNALS if s in tail)
    missing = int(df[SIGNALS].isna().any(axis=1).sum())
    oor = 0
    for s, (lo, hi) in RANGES.items():
        if s in df:
            oor += int(((df[s] < lo) | (df[s] > hi)).sum())
    expected = max(1, int(window_hours))
    unique_hours = df["ts"].nunique()
    gap_pct = max(0.0, 1 - unique_hours / expected)
    if age_h > stale_hours:
        issues.append("STALE_FEED")
    if frozen:
        issues.append("FROZEN_SENSOR")
    if dup > 3:
        issues.append("DUPLICATE_READINGS")
    if gap_pct > 0.25:
        issues.append("LARGE_GAPS")
    usable = not ({"STALE_FEED", "FROZEN_SENSOR", "DUPLICATE_READINGS"} & set(issues)) and unique_hours >= 24
    if unique_hours < 24 and "INSUFFICIENT_HISTORY" not in issues:
        issues.append("INSUFFICIENT_HISTORY")
    return {
        "usable": usable, "issues": issues, "rows": int(len(df)), "latest_ts": latest.isoformat(),
        "age_hours": round(age_h, 2), "duplicates": dup, "frozen": bool(frozen), "missing_values": missing,
        "out_of_range": oor, "gap_pct": round(gap_pct, 3), "pipeline_version": PIPELINE_VERSION,
    }
