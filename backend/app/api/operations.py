"""Operations read models: dashboard, work orders, planning, spares, procurement,
technician assistant, offline queue."""
from __future__ import annotations

import json
from typing import Any

import pandas as pd
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from .. import approvals, db, fleet, jobs, offline_queue, orchestrator, runtime, speech_technician
from ..adapters.enterprise import admin, cmms, historian, inventory, planning, procurement, suppliers
from ..adapters.enterprise.base import ApiError, DependencyError
from ..agents import technician
from ..rules.thresholds import PR_APPROVAL_LIMIT_INR
from .deps import can_view, check_plant, crew_of, deny_roles, dependency_http, require_roles

router = APIRouter(prefix="/api", tags=["operations"])

DONE_OK = {"READY_FOR_MAINTENANCE", "COMPLETED", "MONITORING_ONLY"}
DONE_SAFE = {"FAILED_SAFE", "SAFETY_BLOCKED", "ESCALATED", "REJECTED", "CANCELLED"}
MAX_VOICE_AUDIO_BYTES = 20 * 1024 * 1024


def _states() -> list[dict[str, Any]]:
    return [json.loads(r["state_json"]) for r in db.query("SELECT state_json FROM workflows ORDER BY created_at DESC")]


@router.get("/dashboard")
def dashboard(ident: dict = Depends(deny_roles("IT/OT Admin", "Technician"))) -> dict[str, Any]:
    try:
        ms = historian.list_machines()
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    fleet.ensure_fresh()
    res = fleet.results()
    states = _states()
    active = [s for s in states if s["status"] not in DONE_OK | DONE_SAFE]
    pend = approvals.list_all("PENDING")
    high = []
    for m in ms:
        ml = (res.get(m["machine_id"]) or {}).get("ml") or {}
        if ml.get("risk") in ("HIGH", "MEDIUM"):
            wf = next((s for s in states if s["machine"]["machine_id"] == m["machine_id"] and s["status"] not in DONE_OK | DONE_SAFE), None)
            high.append({"machine_id": m["machine_id"], "plant": m["plant"], "machine_class": m["machine_class"], "model": m["model"],
                         "pilot": m["machine_class"] in fleet.PILOT_CLASSES, "health_score": ml.get("health_score"), "anomaly_score": ml.get("anomaly_score"),
                         "risk": ml.get("risk"), "predicted_failure_window": ml.get("predicted_failure_window"), "main_signals": ml.get("main_signals"),
                         "downtime_cost_inr_per_hour": m["downtime_cost_inr_per_hour"],
                         "workflow_id": wf["workflow_id"] if wf else None, "workflow_status": wf["status"] if wf else None})
    high.sort(key=lambda r: (r["risk"] != "HIGH", -(r["anomaly_score"] or 0)))
    plants = []
    for p in ("P1", "P2", "P3"):
        pm = [m for m in ms if m["plant"] == p]
        plants.append({"plant": p, "plant_name": pm[0]["plant_name"] if pm else p, "machines": len(pm),
                       "pilot_machines": sum(1 for m in pm if m["machine_class"] in fleet.PILOT_CLASSES),
                       "high_risk": sum(1 for m in pm if ((res.get(m["machine_id"]) or {}).get("ml") or {}).get("risk") == "HIGH"),
                       "active_workflows": sum(1 for s in active if s["machine"]["plant"] == p),
                       "planned_maintenance": sum(1 for s in states if s["machine"]["plant"] == p and s["status"] == "READY_FOR_MAINTENANCE"),
                       "link": "OFFLINE (edge mode)" if p == "P2" and runtime.state().get("plant2_offline") else "ONLINE"})
    by_gate: dict[str, dict[str, Any]] = {}
    for a in pend:
        g = by_gate.setdefault(a["gate"], {"gate": a["gate"], "label": a["gate_label"], "role": a["required_role"], "count": 0, "oldest": a["requested_at"]})
        g["count"] += 1
        g["oldest"] = min(g["oldest"], a["requested_at"])
    finished = [s for s in states if s["status"] in DONE_OK | DONE_SAFE]
    exposure = sum(int(r["downtime_cost_inr_per_hour"] or 0) * 24 for r in high if r["risk"] == "HIGH")
    shortages = sum(1 for s in states for r in s["spares"]["plan"] if r["route"] != "RESERVE_LOCAL")
    return {
        "kpis": {
            "pilot_machines": sum(1 for m in ms if m["machine_class"] in fleet.PILOT_CLASSES), "machines": len(ms),
            "high_risk": sum(1 for r in high if r["risk"] == "HIGH"), "medium_risk": sum(1 for r in high if r["risk"] == "MEDIUM"),
            "open_predictive_wos": sum(1 for s in states if s["work_order"].get("cmms_id") and s["status"] not in DONE_SAFE | {"COMPLETED"}),
            "pending_approvals": len(pend), "downtime_exposure_inr_24h": exposure, "parts_shortages": shortages,
            "plant2_link": "OFFLINE" if runtime.state().get("plant2_offline") else "ONLINE",
            "workflows_total": len(states), "workflows_active": len(active),
            "workflow_success_rate": round(sum(1 for s in finished if s["status"] in DONE_OK) / len(finished), 3) if finished else None,
            "failed_safe": sum(1 for s in finished if s["status"] in DONE_SAFE),
        },
        "exposure_basis": "sum over HIGH-risk machines of downtime cost/h x 24 h (illustrative exposure, not a forecast)",
        "plants": plants, "high_risk": high[:15], "approvals_by_gate": list(by_gate.values()), "scan": fleet.status(),
    }


@router.get("/work-orders")
def work_orders(ident: dict = Depends(deny_roles("IT/OT Admin", "Procurement Manager", "Plant Head", "VP Manufacturing", "Product Owner"))) -> dict[str, Any]:
    out = []
    mine = crew_of(ident) if ident["role"] == "Technician" else None
    for s in _states():
        wo = s["work_order"]
        if not wo.get("draft"):
            continue
        if ident["plant"] and s["machine"]["plant"] != ident["plant"]:
            continue
        job = jobs.view(s)
        if ident["role"] == "Technician" and (not job or job["assigned_to"] != mine):
            continue  # technicians see only work orders assigned to their crew
        out.append({"workflow_id": s["workflow_id"], "trace_id": s["trace_id"], "machine_id": s["machine"]["machine_id"], "cmms_id": wo.get("cmms_id"),
                    "status": wo.get("status") or ("QUEUED" if s["status"] == "QUEUED_OFFLINE" else "DRAFT_PENDING"),
                    "workflow_status": s["status"], "draft": wo["draft"], "confidence": (s.get("diagnosis") or {}).get("confidence"),
                    "predicted_failure_window": (s.get("ml") or {}).get("predicted_failure_window"),
                    "scheduled": (s["schedule"].get("selected_window") or {}).get("start"), "job": job, "plant": s["machine"]["plant"],
                    "machine_class": s["machine"].get("machine_class"), "model": s["machine"].get("model"),
                    "window_hours": (s["schedule"].get("selected_window") or {}).get("hours") or wo["draft"].get("estimated_duration_hours")})
    try:
        cm = [w for w in cmms.list_work_orders(limit=500) if w.get("source") == "api"
              and (not ident["plant"] or str(w.get("machine_id", "")).startswith(ident["plant"]))] if ident["role"] != "Technician" else []
        cmms_error = None
    except (DependencyError, ApiError) as e:
        cm, cmms_error = [], str(e)
    return {"work_orders": out, "cmms_predictive": cm, "cmms_error": cmms_error}


@router.get("/planning/{machine_id}")
def planning_view(machine_id: str, duration_hours: float = Query(8, gt=0, le=72), days: int = Query(7, ge=1, le=28),
                  ident: dict = Depends(can_view("planning"))) -> dict[str, Any]:
    check_plant(ident, machine_id)
    try:
        now = admin.sim_now()
        sched = planning.schedule(machine_id, start=(now - pd.Timedelta(hours=8)).isoformat(), end=(now + pd.Timedelta(days=days)).isoformat())
        wins = planning.windows(machine_id, duration_hours, days, "NO_LOAD")
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    reqs = [{"workflow_id": s["workflow_id"], **(s["schedule"].get("request") or {}), "selected": s["schedule"].get("selected_window"),
             "conflict": s["schedule"].get("conflict"), "status_wf": s["status"]} for s in _states() if s["machine"]["machine_id"] == machine_id and s["schedule"].get("request")]
    return {"machine_id": machine_id, "sim_clock": now.isoformat(), "schedule": sched, "no_load_windows": wins, "requests": reqs,
            "no_load_share": round(sum(1 for x in sched if x["order_priority"] == "NO_LOAD") / len(sched), 3) if sched else None}


@router.get("/spares/{machine_id}")
def spares_view(machine_id: str, ident: dict = Depends(can_view("spares"))) -> dict[str, Any]:
    check_plant(ident, machine_id)
    try:
        m = historian.get_machine(machine_id)
        if not m:
            raise HTTPException(404, "Unknown machine")
        parts = inventory.parts(model=m["model"])
        detail = [inventory.part(p["part_number"]) for p in parts]
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)
    plans = [{"workflow_id": s["workflow_id"], "plan": s["spares"]["plan"]} for s in _states() if s["machine"]["machine_id"] == machine_id and s["spares"]["plan"]]
    return {"machine": m, "parts": detail, "workflow_plans": plans}


@router.get("/procurement")
def procurement_view(ident: dict = Depends(can_view("procurement"))) -> dict[str, Any]:
    try:
        prs = procurement.list_requisitions()
        sups = suppliers.list_suppliers()
        err = None
    except (DependencyError, ApiError) as e:
        prs, sups, err = [], [], str(e)
    items = [{"workflow_id": s["workflow_id"], "machine_id": s["machine"]["machine_id"], **i} for s in _states() for i in s["procurement"]["items"]]
    return {"requisitions": prs, "workflow_items": items, "suppliers": sups, "approval_limit_inr": PR_APPROVAL_LIMIT_INR, "error": err}


@router.get("/procurement/quotes/{part_number}")
def quotes(part_number: str, ident: dict = Depends(can_view("procurement"))) -> list[dict[str, Any]]:
    try:
        return suppliers.lead_times(part_number)
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)


class AskIn(BaseModel):
    machine_id: str
    question: str = Field(..., min_length=3, max_length=500)
    simple: bool = True
    language: str = "en"


@router.post("/technician/ask")
def ask(body: AskIn, ident: dict = Depends(can_view("technician"))) -> dict[str, Any]:
    return _ask_technician(body, ident)


def _ask_technician(body: AskIn, ident: dict) -> dict[str, Any]:
    check_plant(ident, body.machine_id)
    try:
        return technician.ask(body.machine_id, body.question, body.simple, body.language, user=f"{ident['user']} ({ident['role']})")
    except (DependencyError, ApiError) as e:
        raise dependency_http(e)


async def _transcribe_voice(audio: UploadFile, language: str) -> str:
    audio_bytes = await audio.read(MAX_VOICE_AUDIO_BYTES + 1)
    await audio.close()
    if len(audio_bytes) > MAX_VOICE_AUDIO_BYTES:
        raise HTTPException(413, "Voice recording exceeds the 20 MB limit")
    if not audio_bytes:
        raise HTTPException(422, "Voice recording is empty")
    transcript = (await run_in_threadpool(speech_technician.transcribe_audio, audio_bytes, language)).strip()
    if not 3 <= len(transcript) <= 500:
        raise HTTPException(422, "Could not recognize a question between 3 and 500 characters")
    return transcript


@router.post("/technician/transcribe")
async def transcribe_voice(
    machine_id: str = Form(...),
    audio: UploadFile = File(...),
    language: str = Form("en"),
    ident: dict = Depends(can_view("technician")),
) -> dict[str, str]:
    check_plant(ident, machine_id)
    return {"transcript": await _transcribe_voice(audio, language)}


@router.post("/technician/voice")
async def ask_voice(
    machine_id: str = Form(...),
    audio: UploadFile = File(...),
    simple: bool = Form(True),
    language: str = Form("en"),
    ident: dict = Depends(can_view("technician")),
) -> dict[str, Any]:
    check_plant(ident, machine_id)
    transcript = await _transcribe_voice(audio, language)
    body = AskIn(machine_id=machine_id, question=transcript, simple=simple, language=language)
    result = await run_in_threadpool(_ask_technician, body, ident)
    return {**result, "transcript": transcript}


@router.get("/queue")
def queue() -> dict[str, Any]:
    return {"items": offline_queue.list_queue(), "runtime": runtime.state()}


@router.post("/queue/process")
def process_queue(ident: dict = Depends(require_roles("Maintenance Manager", "Product Owner", "IT/OT Admin"))) -> dict[str, Any]:
    return offline_queue.process(resume=runtime.submit)
