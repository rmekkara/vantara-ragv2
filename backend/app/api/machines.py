from __future__ import annotations

import json
from typing import Any

import pandas as pd
from fastapi import APIRouter, Depends, HTTPException, Query

from .. import db, fleet, sensors
from ..adapters.enterprise import admin, cmms, historian
from ..adapters.enterprise.base import ApiError, DependencyError
from ..rules.policy import NO_COST_VIEW
from .deps import check_plant, deny_roles, dependency_http, require_roles

router = APIRouter(prefix="/api", tags=["machines"])


def _active_wf() -> dict[str, dict[str, Any]]:
    rows = db.query("SELECT workflow_id, machine_id, status, stage FROM workflows WHERE status NOT IN "
                    "('COMPLETED','FAILED_SAFE','CANCELLED','SAFETY_BLOCKED','ESCALATED','MONITORING_ONLY','REJECTED') ORDER BY created_at DESC")
    out: dict[str, dict[str, Any]] = {}
    for r in rows:
        out.setdefault(r["machine_id"], r)
    return out


def _last_wf() -> dict[str, dict[str, Any]]:
    """Most recent workflow per machine, whatever its status (so a stopped or escalated one is not shown as 'no work')."""
    out: dict[str, dict[str, Any]] = {}
    for r in db.query("SELECT workflow_id, machine_id, status, stage, waiting_reason FROM workflows ORDER BY created_at DESC"):
        out.setdefault(r["machine_id"], r)
    return out


@router.get("/machines")
def machines(ident: dict = Depends(deny_roles("IT/OT Admin"))) -> dict[str, Any]:
    try:
        ms = historian.list_machines()
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    fleet.ensure_fresh()
    res, active, last = fleet.results(), _active_wf(), _last_wf()
    wo_rows = db.query("SELECT machine_id, state_json FROM workflows")
    wo_by_m: dict[str, str] = {}
    for r in wo_rows:
        st = json.loads(r["state_json"])
        if st.get("work_order", {}).get("cmms_id"):
            wo_by_m[r["machine_id"]] = st["work_order"]["cmms_id"]
    out = []
    for m in ms:
        r = res.get(m["machine_id"], {})
        ml = r.get("ml") or {}
        if ident["plant"] and m["plant"] != ident["plant"]:
            continue  # plant-scoped roles see their own plant
        if ident["role"] in NO_COST_VIEW:
            m = {k: v for k, v in m.items() if k != "downtime_cost_inr_per_hour"}
        out.append({**m, "pilot": m["machine_class"] in fleet.PILOT_CLASSES, "health_score": ml.get("health_score"),
                    "anomaly_score": ml.get("anomaly_score"), "risk": ml.get("risk"), "predicted_failure_window": ml.get("predicted_failure_window"),
                    "main_signals": ml.get("main_signals", []), "model_version": ml.get("model_version"), "ml_is_stub": ml.get("is_stub"),
                    "latest_ts": r.get("latest_ts"), "spark": r.get("spark"), "data_quality": r.get("data_quality"), "scan_error": r.get("error") or r.get("ml_error"),
                    "active_workflow": active.get(m["machine_id"]), "last_workflow": last.get(m["machine_id"]),
                    "active_work_order": wo_by_m.get(m["machine_id"])})
    return {"machines": out, "scan": fleet.status()}


@router.post("/fleet/scan")
def fleet_scan(pilot_only: bool = False, ident: dict = Depends(require_roles("Product Owner", "Maintenance Manager"))) -> dict[str, Any]:
    """Re-score the fleet now (Product Owner: re-run the model after retraining)."""
    fleet.scan_async()
    return fleet.status()


@router.get("/machines/{machine_id}")
def machine(machine_id: str, ident: dict = Depends(deny_roles("IT/OT Admin"))) -> dict[str, Any]:
    check_plant(ident, machine_id)
    try:
        m = historian.get_machine(machine_id)
        if m is None:
            raise HTTPException(404, "Unknown machine")
        hist = cmms.list_work_orders(machine_id=machine_id, limit=300)
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    r = fleet.results().get(machine_id, {})
    failures = [h for h in hist if h.get("wo_type") == "BREAKDOWN"]
    parts_used: dict[str, int] = {}
    for h in hist:
        for p in str(h.get("parts_used", "")).split(";"):
            if p:
                parts_used[p] = parts_used.get(p, 0) + 1
    wfs = db.query("SELECT workflow_id, status, stage, created_at, risk FROM workflows WHERE machine_id=? ORDER BY created_at DESC", (machine_id,))
    for h in hist:
        h.pop("technician", None)  # personal data not needed in this view
    if ident["role"] in NO_COST_VIEW:
        m = {k: v for k, v in m.items() if k != "downtime_cost_inr_per_hour"}
    return {"machine": {**m, "pilot": m["machine_class"] in fleet.PILOT_CLASSES}, "ml": r.get("ml"), "ml_error": r.get("ml_error") or r.get("error"),
            "data_quality": r.get("data_quality"), "scan_sim_clock": fleet.status().get("sim_clock"),
            "history": hist[:150], "failures": failures, "parts_used": parts_used, "workflows": wfs,
            "mttr_hours": round(sum(float(f.get("downtime_hours") or 0) for f in failures) / len(failures), 1) if failures else None}


@router.get("/machines/{machine_id}/sensors")
def machine_sensors(machine_id: str, hours: int = Query(72, ge=1, le=24 * 30), end: str | None = None,
                    ident: dict = Depends(deny_roles("IT/OT Admin"))) -> dict[str, Any]:
    check_plant(ident, machine_id)
    try:
        now = pd.Timestamp(end) if end else admin.sim_now()
        res = historian.readings(machine_id, start=(now - pd.Timedelta(hours=hours)).isoformat(), end=now.isoformat(), limit=5000)
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    df, norm = sensors.normalize(res["readings"])
    q = sensors.quality(df, admin.sim_now(), float(db.setting("stale_feed_hours")), hours)
    rows = [] if df.empty else df.drop(columns=["ts"]).astype(object).where(pd.notna(df.drop(columns=["ts"])), None).to_dict("records")
    return {"machine_id": machine_id, "source": res["source"], "degraded": res["degraded"], "degraded_reason": res.get("degraded_reason"),
            "readings": rows, "data_quality": q, "normalization": norm, "sim_clock": now.isoformat()}
