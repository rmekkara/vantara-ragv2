"""Scheduling Agent: reads Production Planning and proposes a window.
It never stops a machine and never overrides production; conflicts go to
the Planner (and P1-CRITICAL overrides to the VP)."""
from __future__ import annotations

import re
from typing import Any

import pandas as pd

from ..adapters.enterprise import planning


def deadline_hours(window: str | None) -> float:
    if not window:
        return 168.0
    nums = [float(x) for x in re.findall(r"\d+", window)]
    return max(nums) if nums else 168.0


def propose(*, machine_id: str, duration_h: float, failure_window: str | None, sim_now: pd.Timestamp,
            notice_target_h: float) -> dict[str, Any]:
    dl_h = deadline_hours(failure_window)
    deadline = sim_now + pd.Timedelta(hours=dl_h)
    horizon = max(2, min(28, int(dl_h // 24) + 3))
    considered: list[dict[str, Any]] = []
    choice: dict[str, Any] | None = None
    for allow in ("NO_LOAD", "P3-NORMAL", "P2-HIGH"):
        ws = planning.windows(machine_id, duration_h, horizon, allow)
        for w in ws:
            w["allow_priority"] = allow
            w["before_deadline"] = pd.Timestamp(w["end"]) <= deadline
            w["notice_hours"] = round((pd.Timestamp(w["start"]) - sim_now).total_seconds() / 3600, 1)
        considered.extend(ws[:6])
        before = [w for w in ws if w["before_deadline"]]
        if before:
            with_notice = [w for w in before if w["notice_hours"] >= notice_target_h]
            choice = (with_notice or before)[0]
            break
    rationale: list[str] = [f"Predicted failure window '{failure_window}' -> latest safe completion {deadline.isoformat()}"]
    risk_if_deferred = "HIGH" if dl_h <= 48 else "MEDIUM"
    if choice is None:
        # No window before the deadline that avoids P1-CRITICAL: propose the next shift start; the planner decides.
        sched = planning.schedule(machine_id, start=sim_now.isoformat(), end=(sim_now + pd.Timedelta(days=2)).isoformat())
        nxt = next((s for s in sched if pd.Timestamp(s["shift_start"]) > sim_now), None)
        start = nxt["shift_start"] if nxt else (sim_now + pd.Timedelta(hours=1)).isoformat()
        choice = {"start": start, "end": (pd.Timestamp(start) + pd.Timedelta(hours=duration_h)).isoformat(),
                  "allow_priority": "P1-CRITICAL", "worst_priority_displaced": nxt["order_priority"] if nxt else "UNKNOWN",
                  "notice_hours": round((pd.Timestamp(start) - sim_now).total_seconds() / 3600, 1), "before_deadline": True}
        rationale.append("No window before the deadline avoids higher-priority production; earliest shift proposed - planner decision required")
    else:
        rationale.append(f"Selected first window displacing at most {choice['allow_priority']} (displaces {choice.get('displaced_qty', 0)} parts, worst {choice.get('worst_priority_displaced')})")
    if choice["notice_hours"] < notice_target_h:
        rationale.append(f"Planner notice {choice['notice_hours']} h is below the {notice_target_h:.0f} h target (failure window too short)")
    return {"duration_hours": duration_h, "deadline": deadline.isoformat(), "selected": choice, "candidates": considered[:10],
            "risk_if_deferred": risk_if_deferred, "rationale": rationale}
