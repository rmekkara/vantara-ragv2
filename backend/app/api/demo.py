"""Demo / Failure Lab + Settings. Admin-only controls (role-checked)."""
from __future__ import annotations

from secrets import compare_digest
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .. import curveball, db, documents, faults, fleet, metrics, runtime, trace
from ..adapters.enterprise import admin
from ..adapters.enterprise.base import ApiError, DependencyError
from ..config import ENV, SETTING_DESCRIPTIONS
from ..rules.policy import CONTROL_MATRIX, DEMO_ROLES, GATES, ROLES, SETTINGS_ROLES, VIEWS
from ..rules.sop import SOP_VALIDITY_MONTHS
from ..rules.thresholds import PR_APPROVAL_LIMIT_INR
from .deps import demo_identity, dependency_http

router = APIRouter(prefix="/api", tags=["demo"])


class AgentManagerLoginIn(BaseModel):
    username: str
    password: str


@router.post("/agent-manager/login")
def agent_manager_login(body: AgentManagerLoginIn) -> dict[str, str]:
    if not ENV.agent_manager_password:
        raise HTTPException(503, "Agent Manager demo password is not configured on this server")
    if body.username.strip().casefold() != "agentmanager" or not compare_digest(body.password, ENV.agent_manager_password):
        raise HTTPException(401, "Wrong user ID or password")
    return {"role": "Agent Manager", "user": "agentmanager"}


# Replay presets (docs/08). They only move the clock / chaos; the operator
# still starts the workflow, and every outcome is computed live.
SCENARIOS = {
    "A": {"title": "VMC servo overheat (happy path + HV split)", "machine_id": "P2-VMC-02", "sim_clock": "2026-10-16T06:00:00+05:30",
          "notes": "Labelled F-034 failed 2026-10-16 17:00. SOP-VMC-002 v2.0 (approved 2025-12-02) is within 12 months."},
    "B": {"title": "IMM hydraulic pump - procurement > INR 2 lakh", "machine_id": "P2-IMM-02", "sim_clock": "2026-02-05T08:00:00+05:30",
          "notes": "Labelled F-010 failed 2026-02-06 06:00. SP-MOL-HYD-PMP INR 265,000, zero stock in all plants."},
    "C": {"title": "Outdated SOP curveball (live data)", "machine_id": "P2-IMM-01", "sim_clock": "2026-11-14T08:00:00+05:30",
          "notes": "Default 'now'. P2-IMM-01 shows a live hydraulic-wear signature; SOP-IMM-002 v2.0 (approved 2025-09-22) is > 12 months old and v3 is DRAFT."},
    "D": {"title": "Plant 2 offline", "machine_id": "P2-VMC-02", "sim_clock": "2026-10-16T06:00:00+05:30", "chaos": {"plant2_cloud": "offline"},
          "notes": "Edge historian + local scoring continue; cloud steps queue. Set Plant 2 online to reconnect."},
    "E": {"title": "Production conflict (P1-CRITICAL)", "machine_id": "P2-VMC-02", "sim_clock": "2026-10-16T05:00:00+05:30",
          "requested_start": "2026-10-16T06:00:00+05:30",
          "notes": "Start the workflow with requested maintenance start 2026-10-16 06:00 - that shift carries a P1-CRITICAL OEM-B order. Planner rejects with counter-proposals; override needs VP."},
    "F": {"title": "Supplier API down", "machine_id": "P2-IMM-02", "sim_clock": "2026-02-05T08:00:00+05:30",
          "chaos": {"error_rate": 1.0, "target_prefixes": ["/suppliers"]}, "notes": "Procurement routing holds; nothing assumed."},
}


def _admin(ident: dict) -> None:
    if ident["role"] not in DEMO_ROLES:
        raise HTTPException(403, "Failure Lab controls need the Product Owner or IT/OT Admin role")


def _owner(ident: dict) -> None:
    if ident["role"] not in SETTINGS_ROLES:
        raise HTTPException(403, "Only the Product Owner may change thresholds or the curveball rules")


class CurveballIn(BaseModel):
    enabled: bool


class ClockIn(BaseModel):
    sim_clock: str


class ChaosIn(BaseModel):
    timeout_rate: float | None = Field(None, ge=0, le=1)
    latency_ms: int | None = Field(None, ge=0, le=10000)
    error_rate: float | None = Field(None, ge=0, le=1)
    target_prefixes: list[str] | None = None
    plant2_cloud: str | None = Field(None, pattern="^(online|offline|weekend)$")
    stale_feed_machines: list[str] | None = None
    ml_down: bool | None = None
    rag_down: bool | None = None


@router.get("/demo/state")
def demo_state(ident: dict = Depends(demo_identity)) -> dict[str, Any]:
    try:
        chaos = admin.get_chaos()
        clock = admin.get_clock()
        err = None
    except (DependencyError, ApiError) as e:
        chaos, clock, err = {}, None, str(e)
    active = []
    if chaos.get("timeout_rate"):
        active.append(f"timeout rate {chaos['timeout_rate']}")
    if chaos.get("error_rate"):
        active.append(f"error rate {chaos['error_rate']}" + (f" on {','.join(chaos.get('target_prefixes') or [])}" if chaos.get("target_prefixes") else " on all services"))
    if chaos.get("latency_ms"):
        active.append(f"latency {chaos['latency_ms']} ms")
    if chaos.get("stale_feed_machines"):
        active.append("stale feed: " + ",".join(chaos["stale_feed_machines"]))
    if chaos.get("plant2_cloud") and chaos["plant2_cloud"] != "online":
        active.append(f"Plant 2 cloud {chaos['plant2_cloud']}")
    f = faults.get()
    active += [k.replace("_", " ").upper() for k, v in f.items() if v]
    cb = curveball.enabled()
    if not cb:
        active.append("CURVEBALL RULES OFF (pre-curveball baseline)")
    return {"sim_clock": clock, "chaos": chaos, "app_faults": f, "active_conditions": active, "scenarios": SCENARIOS, "error": err,
            "runtime": runtime.state(), "curveball": "ON" if cb else "OFF", "curveball_rules": curveball.RULES}


@router.post("/demo/clock")
def set_clock(body: ClockIn, ident: dict = Depends(demo_identity)) -> dict[str, Any]:
    _admin(ident)
    try:
        r = admin.set_clock(body.sim_clock)
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    trace.record(component="DemoLab", event="sim_clock_set", actor=ident["user"], sim_ts=r["sim_clock"], decision=r["sim_clock"])
    fleet.clear()
    fleet.scan_async()
    return r


@router.post("/demo/chaos")
def set_chaos(body: ChaosIn, ident: dict = Depends(demo_identity)) -> dict[str, Any]:
    _admin(ident)
    payload = body.model_dump(exclude_none=True, exclude={"ml_down", "rag_down"})
    try:
        chaos = admin.set_chaos(payload) if payload else admin.get_chaos()
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    f = faults.set({k: v for k, v in body.model_dump(include={"ml_down", "rag_down"}).items() if v is not None})
    trace.record(component="DemoLab", event="chaos_set", actor=ident["user"], status="DEGRADED" if any(f.values()) or payload else "OK",
                 input_summary={**payload, **f})
    runtime.poll_once()
    return {"chaos": chaos, "app_faults": f}


@router.post("/demo/curveball")
def set_curveball(body: CurveballIn, ident: dict = Depends(demo_identity)) -> dict[str, Any]:
    """Product Owner comparison switch for the case-brief curveball rules. Audited."""
    _owner(ident)
    db.update_settings({"curveball_enabled": body.enabled})
    trace.record(component="DemoLab", event="curveball_toggled", actor=ident["user"], decision="ON" if body.enabled else "OFF",
                 status="OK" if body.enabled else "DEGRADED", input_summary={"curveball_enabled": body.enabled, "rules": curveball.RULES})
    fleet.clear()
    fleet.scan_async()
    return {"curveball": "ON" if body.enabled else "OFF", "rules": curveball.RULES}


@router.post("/demo/reset")
def reset(ident: dict = Depends(demo_identity), keep_app_state: bool = False) -> dict[str, Any]:
    _admin(ident)
    try:
        r = admin.reset()
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    faults.reset()
    if not keep_app_state:
        db.wipe_app_state()
    metrics.reset()
    fleet.clear()
    fleet.scan_async()
    trace.record(component="DemoLab", event="demo_reset", actor=ident["user"], sim_ts=r.get("sim_clock"))
    return {"mock_api": r, "app_state_cleared": not keep_app_state}


@router.post("/demo/scenario/{key}")
def scenario(key: str, ident: dict = Depends(demo_identity)) -> dict[str, Any]:
    _admin(ident)
    sc = SCENARIOS.get(key)
    if not sc:
        raise HTTPException(404, "Unknown scenario")
    try:
        admin.set_chaos({"timeout_rate": 0.0, "latency_ms": 0, "error_rate": 0.0, "target_prefixes": [], "plant2_cloud": "online", "stale_feed_machines": []})
        admin.set_clock(sc["sim_clock"])
        if sc.get("chaos"):
            admin.set_chaos(sc["chaos"])
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    faults.reset()
    trace.record(component="DemoLab", event="scenario_loaded", actor=ident["user"], decision=key, sim_ts=sc["sim_clock"], input_summary=sc)
    fleet.clear()
    fleet.scan_async()
    runtime.poll_once()
    return {"scenario": key, **sc}


# ---------------------------------------------------------------- settings
@router.get("/settings")
def get_settings(ident: dict = Depends(demo_identity)) -> dict[str, Any]:
    return {"settings": db.get_settings(), "descriptions": SETTING_DESCRIPTIONS,
            "policy_constants": {"pr_approval_limit_inr": PR_APPROVAL_LIMIT_INR, "sop_validity_months": SOP_VALIDITY_MONTHS},
            "gates": GATES, "roles": ROLES, "views": {k: sorted(v) for k, v in VIEWS.items()}, "control_matrix": CONTROL_MATRIX,
            "documents": [d.public() for d in documents.load()]}


@router.put("/settings")
def put_settings(values: dict[str, Any], ident: dict = Depends(demo_identity)) -> dict[str, Any]:
    _owner(ident)
    if "sop_withdrawn" in values:
        raise HTTPException(403, "Which SOPs count as approved is managed by EHS (Safety desk), not in settings")
    try:
        s = db.update_settings(values)
    except (KeyError, ValueError, TypeError) as e:
        raise HTTPException(400, str(e))
    trace.record(component="Settings", event="settings_changed", actor=ident["user"], input_summary=values)
    return {"settings": s}
