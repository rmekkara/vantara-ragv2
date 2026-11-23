"""Vantara Components - mock plant APIs for the G4 capstone (Predictive Maintenance & Spares Agent).

One FastAPI app exposes six mock systems:
  /historian    Sensor / Historian (SCADA data)          /cmms        CMMS / SAP PM work orders
  /planning     Production Planning                      /inventory   Inventory (stock, reservations, transfers)
  /procurement  Procurement (purchase requisitions)      /suppliers   Supplier lead time and quotes
plus /edge/p2/historian (Plant 2 local edge gateway) and /admin (simulation clock, chaos, audit log, reset).

Run:  uvicorn main:app --port 8000      Docs: http://localhost:8000/docs
All calls need header  X-API-Key: <API_KEY env var, default 'g4-team-key'>
State is in memory: restarting the server resets it (or POST /admin/reset).
"""
import os, random, time, asyncio, itertools
from datetime import datetime, timedelta
from typing import Optional, List
import pandas as pd
from fastapi import FastAPI, HTTPException, Depends, Header, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

DATA = os.environ.get("DATA_DIR", os.path.join(os.path.dirname(__file__), "..", "data"))
API_KEY = os.environ.get("API_KEY", "g4-team-key")
PR_APPROVAL_LIMIT = 200000
DEFAULT_CLOCK = "2026-11-14T08:00:00+05:30"

def load():
    g = {}
    g["machines"] = pd.read_csv(f"{DATA}/machines.csv")
    s = pd.concat([pd.read_csv(f"{DATA}/sensors/sensor_readings_{p}.csv.gz") for p in ["P1", "P2", "P3"]])
    s["ts"] = pd.to_datetime(s.timestamp)
    g["sensors"] = {m: d.sort_values("ts").reset_index(drop=True) for m, d in s.groupby("machine_id")}
    g["schedule"] = pd.read_csv(f"{DATA}/production_schedule.csv", keep_default_na=False)
    g["schedule"]["ts"] = pd.to_datetime(g["schedule"].shift_start)
    logs = pd.read_csv(f"{DATA}/maintenance_logs.csv", keep_default_na=False)
    g["wos"] = {r["wo_number"]: {**r, "status": "CLOSED", "source": "history"} for r in logs.to_dict("records")}
    g["parts"] = pd.read_csv(f"{DATA}/spare_parts_master.csv", keep_default_na=False).set_index("part_number")
    st = pd.read_csv(f"{DATA}/stock_levels.csv")
    g["stock"] = {(r["part_number"], r["plant"]): r for r in st.to_dict("records")}
    g["suppliers"] = pd.read_csv(f"{DATA}/suppliers.csv").set_index("supplier_id")
    g["quotes"] = pd.read_csv(f"{DATA}/supplier_lead_times.csv")
    g["reservations"], g["transfers"], g["prs"], g["mreqs"], g["audit"] = {}, {}, {}, {}, []
    g["seq"] = itertools.count(1)
    return g

G = load()
STATE = {"clock": pd.Timestamp(DEFAULT_CLOCK),
         "chaos": {"timeout_rate": 0.0, "latency_ms": 0, "error_rate": 0.0, "target_prefixes": [],
                   "plant2_cloud": "online", "stale_feed_machines": []}}

app = FastAPI(title="Vantara Components - Mock Plant APIs (G4)", version="1.0",
              description="Synthetic SCADA/Historian, CMMS (SAP PM style), Planning, Inventory, Procurement and Supplier APIs. "
                          "All data is synthetic. Use header X-API-Key.")

def auth(x_api_key: str = Header(None)):
    if x_api_key != API_KEY:
        raise HTTPException(401, "Missing or invalid X-API-Key")

def now(): return STATE["clock"]
def nid(prefix): return f"{prefix}-{next(G['seq']):05d}"
def audit(request_path, action, payload):
    G["audit"].append({"at_sim": now().isoformat(), "at_wall": datetime.utcnow().isoformat() + "Z", "path": request_path, "action": action, "payload": payload})

def plant2_offline():
    m = STATE["chaos"]["plant2_cloud"]
    return m == "offline" or (m == "weekend" and now().weekday() >= 5)

@app.middleware("http")
async def chaos_mw(request: Request, call_next):
    c = STATE["chaos"]; p = request.url.path
    hit = (not c["target_prefixes"]) or any(p.startswith(t) for t in c["target_prefixes"])
    if not p.startswith(("/admin", "/docs", "/openapi", "/health", "/edge")) and hit:
        if c["latency_ms"]: await asyncio.sleep(c["latency_ms"] / 1000)
        if random.random() < c["timeout_rate"]:
            await asyncio.sleep(8)
            return JSONResponse({"detail": "Upstream timeout (simulated)"}, status_code=504)
        if random.random() < c["error_rate"]:
            return JSONResponse({"detail": "Internal error (simulated)"}, status_code=500)
    return await call_next(request)

def machine_row(mid):
    m = G["machines"][G["machines"].machine_id == mid]
    if m.empty: raise HTTPException(404, f"Unknown machine_id {mid}")
    return m.iloc[0].to_dict()

def cloud_guard(mid):
    if mid.startswith("P2") and plant2_offline():
        raise HTTPException(503, "Plant 2 site link is down: cloud cannot reach Plant 2 historian/OT network (use the Plant 2 edge gateway)")

def clean(df):
    return df.drop(columns=["ts"], errors="ignore").astype(object).where(pd.notna(df.drop(columns=["ts"], errors="ignore")), None).to_dict("records")

# ---------------------------------------------------------------- health / clock
@app.get("/health")
def health(): return {"status": "ok", "sim_clock": now().isoformat(), "plant2_cloud_offline": plant2_offline()}

@app.get("/clock", dependencies=[Depends(auth)])
def get_clock(): return {"sim_clock": now().isoformat(), "weekday": now().day_name()}

# ---------------------------------------------------------------- historian
def _readings(mid, start, end, limit):
    d = G["sensors"][mid]
    end_ts = min(pd.Timestamp(end) if end else now(), now())
    start_ts = pd.Timestamp(start) if start else end_ts - timedelta(hours=24)
    out = d[(d.ts >= start_ts) & (d.ts <= end_ts)].tail(limit)
    if mid in STATE["chaos"]["stale_feed_machines"] and len(out):
        last = out.iloc[0].copy(); out = pd.DataFrame([last] * len(out))   # frozen feed: same value repeated
    return out

@app.get("/historian/machines", dependencies=[Depends(auth)], tags=["historian"])
def list_machines(plant: Optional[str] = None, machine_class: Optional[str] = None):
    m = G["machines"]
    if plant: m = m[m.plant == plant]
    if machine_class: m = m[m.machine_class == machine_class]
    return m.to_dict("records")

@app.get("/historian/machines/{mid}/readings", dependencies=[Depends(auth)], tags=["historian"])
def readings(mid: str, start: Optional[str] = None, end: Optional[str] = None, limit: int = Query(500, le=5000)):
    """Hourly readings between start and end (ISO, default last 24 h before the sim clock). Never returns data after the sim clock."""
    machine_row(mid); cloud_guard(mid)
    return {"machine_id": mid, "sim_clock": now().isoformat(), "readings": clean(_readings(mid, start, end, limit))}

@app.get("/historian/machines/{mid}/latest", dependencies=[Depends(auth)], tags=["historian"])
def latest(mid: str):
    machine_row(mid); cloud_guard(mid)
    r = _readings(mid, (now() - timedelta(hours=72)).isoformat(), None, 1)
    if r.empty: raise HTTPException(404, "No readings in the last 72 h")
    return clean(r)[0]

@app.get("/edge/p2/historian/machines/{mid}/readings", dependencies=[Depends(auth)], tags=["edge"])
def edge_readings(mid: str, start: Optional[str] = None, end: Optional[str] = None, limit: int = Query(500, le=5000)):
    """Plant 2 local edge gateway. Always reachable from inside Plant 2, even when the site cloud link is down. Plant 2 machines only."""
    if not mid.startswith("P2"): raise HTTPException(404, "Edge gateway serves Plant 2 machines only")
    machine_row(mid)
    return {"machine_id": mid, "source": "edge-gateway-P2", "readings": clean(_readings(mid, start, end, limit))}

# ---------------------------------------------------------------- CMMS
class Part(BaseModel):
    part_number: str; qty: int = Field(1, ge=1)
class SopRef(BaseModel):
    doc_id: str; version: str
class WorkOrderIn(BaseModel):
    machine_id: str
    title: str
    failure_mode: str
    priority: str = Field(..., pattern="^(P1|P2|P3)$")
    description: str = ""
    steps: List[str] = Field(..., min_length=1)
    loto_steps: List[str] = Field(..., min_length=1, description="Lock-out/tag-out steps copied from the current SOP")
    sop_references: List[SopRef] = Field(..., min_length=1)
    parts: List[Part] = []
    tools: List[str] = []
    estimated_duration_hours: float = Field(..., gt=0)
    created_by: str = "agent"
    anomaly_ref: Optional[str] = None
class WorkOrderPatch(BaseModel):
    status: Optional[str] = Field(None, pattern="^(DRAFT|RELEASED|SCHEDULED|IN_PROGRESS|COMPLETED|CANCELLED)$")
    approved_by: Optional[str] = None
    scheduled_start: Optional[str] = None
    notes: Optional[str] = None

@app.get("/cmms/work-orders", dependencies=[Depends(auth)], tags=["cmms"])
def list_wos(machine_id: Optional[str] = None, status: Optional[str] = None, wo_type: Optional[str] = None,
             since: Optional[str] = None, limit: int = Query(100, le=1000)):
    out = list(G["wos"].values())
    if machine_id: out = [w for w in out if w["machine_id"] == machine_id]
    if status: out = [w for w in out if w["status"] == status]
    if wo_type: out = [w for w in out if w.get("wo_type") == wo_type]
    if since: out = [w for w in out if str(w.get("opened_at", "")) >= since]
    out = [w for w in out if str(w.get("opened_at", "")) <= now().isoformat()]
    return sorted(out, key=lambda w: str(w.get("opened_at")), reverse=True)[:limit]

@app.get("/cmms/work-orders/{wo}", dependencies=[Depends(auth)], tags=["cmms"])
def get_wo(wo: str):
    if wo not in G["wos"]: raise HTTPException(404, "Work order not found")
    return G["wos"][wo]

@app.post("/cmms/work-orders", status_code=201, dependencies=[Depends(auth)], tags=["cmms"])
def create_wo(body: WorkOrderIn, request: Request):
    """Creates a DRAFT work order. CMMS checks structure only; it does NOT check SOP currency or part correctness - that is your agent's job."""
    m = machine_row(body.machine_id)
    for p in body.parts:
        if p.part_number not in G["parts"].index: raise HTTPException(422, f"Unknown part_number {p.part_number}")
    wo = f"WO-{90000 + next(G['seq'])}"
    rec = {**body.model_dump(), "wo_number": wo, "wo_type": "PREDICTIVE", "plant": m["plant"], "status": "DRAFT",
           "opened_at": now().isoformat(), "source": "api", "history": [{"at": now().isoformat(), "status": "DRAFT", "by": body.created_by}]}
    G["wos"][wo] = rec; audit(request.url.path, "create_work_order", rec)
    return rec

@app.patch("/cmms/work-orders/{wo}", dependencies=[Depends(auth)], tags=["cmms"])
def patch_wo(wo: str, body: WorkOrderPatch, request: Request):
    """Releasing a work order (DRAFT -> RELEASED) needs approved_by (human approver, e.g. Plant Maintenance Manager)."""
    w = G["wos"].get(wo)
    if not w: raise HTTPException(404, "Work order not found")
    if w.get("source") == "history": raise HTTPException(409, "Historical work orders are read-only")
    if body.status == "RELEASED" and not body.approved_by:
        raise HTTPException(403, "Release requires approved_by (human approval gate)")
    for k, v in body.model_dump(exclude_none=True).items(): w[k] = v
    w["history"].append({"at": now().isoformat(), **body.model_dump(exclude_none=True)})
    audit(request.url.path, "update_work_order", {"wo": wo, **body.model_dump(exclude_none=True)})
    return w

# ---------------------------------------------------------------- planning
@app.get("/planning/schedule", dependencies=[Depends(auth)], tags=["planning"])
def schedule(machine_id: str, start: Optional[str] = None, end: Optional[str] = None):
    machine_row(machine_id)
    s = G["schedule"]; s = s[s.machine_id == machine_id]
    st = pd.Timestamp(start) if start else now() - timedelta(hours=8)
    en = pd.Timestamp(end) if end else now() + timedelta(days=7)
    return clean(s[(s.ts >= st) & (s.ts < en)])

def _overlap(mid, start, hours):
    s = G["schedule"]; st = pd.Timestamp(start); en = st + timedelta(hours=hours)
    return s[(s.machine_id == mid) & (s.ts < en) & (s.ts + timedelta(hours=8) > st)]

@app.get("/planning/windows", dependencies=[Depends(auth)], tags=["planning"])
def windows(machine_id: str, duration_hours: float = Query(..., gt=0, le=72), horizon_days: int = Query(7, le=28),
            allow_priority: str = Query("NO_LOAD", pattern="^(NO_LOAD|P3-NORMAL|P2-HIGH)$")):
    """Candidate maintenance windows (shift-aligned) where every overlapped shift is NO_LOAD (or up to the allowed priority)."""
    machine_row(machine_id)
    rank = {"": 0, "P3-NORMAL": 1, "P2-HIGH": 2, "P1-CRITICAL": 3}; lim = {"NO_LOAD": 0, "P3-NORMAL": 1, "P2-HIGH": 2}[allow_priority]
    s = G["schedule"]; s = s[(s.machine_id == machine_id) & (s.ts >= now() - timedelta(hours=8)) & (s.ts < now() + timedelta(days=horizon_days))]
    out = []
    for t in s.ts:
        if t < now(): continue
        ov = _overlap(machine_id, t, duration_hours)
        worst = max(rank[p] for p in ov.order_priority) if len(ov) else 0
        if worst <= lim:
            out.append({"start": t.isoformat(), "end": (t + timedelta(hours=duration_hours)).isoformat(),
                        "displaced_qty": int(ov.planned_qty.sum()), "worst_priority_displaced": [k for k, v in rank.items() if v == worst][0] or "NONE"})
    return out[:20]

class MaintReq(BaseModel):
    machine_id: str; wo_number: str; start: str; duration_hours: float = Field(..., gt=0, le=72)
    reason: str; risk_if_deferred: str = Field(..., pattern="^(LOW|MEDIUM|HIGH)$")
    override_approved_by: Optional[str] = None

@app.post("/planning/maintenance-requests", dependencies=[Depends(auth)], tags=["planning"])
def maint_request(body: MaintReq, request: Request):
    """Ask the planner for a maintenance window.
    - Only NO_LOAD / P3-NORMAL shifts overlapped -> CONFIRMED.
    - P2-HIGH overlapped -> PENDING_PLANNER (planner decides; HIGH risk is accepted, otherwise counter-proposal).
    - P1-CRITICAL overlapped -> 409 REJECTED with a counter-proposal, unless override_approved_by is given (e.g. VP Manufacturing)."""
    machine_row(body.machine_id)
    ov = _overlap(body.machine_id, body.start, body.duration_hours)
    pr = set(ov.order_priority)
    rid = nid("MR"); alt = windows(body.machine_id, body.duration_hours, 7, "NO_LOAD")[:3]
    rec = {**body.model_dump(), "request_id": rid, "conflicts": clean(ov[ov.status == "PLANNED"]), "counter_proposals": alt}
    if "P1-CRITICAL" in pr and not body.override_approved_by:
        rec["status"] = "REJECTED"; rec["planner_message"] = "Window clashes with a P1-CRITICAL customer order. Proposed alternatives attached, or get override approval from VP Manufacturing."
        G["mreqs"][rid] = rec; audit(request.url.path, "maintenance_request", rec)
        return JSONResponse(rec, status_code=409)
    if "P2-HIGH" in pr and not body.override_approved_by:
        if body.risk_if_deferred == "HIGH":
            rec["status"] = "CONFIRMED"; rec["planner_message"] = "Accepted: HIGH failure risk outweighs P2 order delay. Planner will re-sequence the order."
        else:
            rec["status"] = "PENDING_PLANNER"; rec["planner_message"] = "P2-HIGH order affected. Planner prefers a counter-proposal window unless risk is HIGH."
    else:
        rec["status"] = "CONFIRMED"; rec["planner_message"] = "Window confirmed." + (f" Override by {body.override_approved_by}." if body.override_approved_by else "")
    G["mreqs"][rid] = rec; audit(request.url.path, "maintenance_request", rec)
    return rec

@app.get("/planning/maintenance-requests/{rid}", dependencies=[Depends(auth)], tags=["planning"])
def get_mreq(rid: str):
    if rid not in G["mreqs"]: raise HTTPException(404, "Not found")
    return G["mreqs"][rid]

# ---------------------------------------------------------------- inventory
def _stock(pn):
    return [{"plant": p, "on_hand": int(G["stock"][(pn, p)]["on_hand"]), "reserved": int(G["stock"][(pn, p)]["reserved"]),
             "available": int(G["stock"][(pn, p)]["on_hand"] - G["stock"][(pn, p)]["reserved"]), "bin_location": G["stock"][(pn, p)]["bin_location"]}
            for p in ["P1", "P2", "P3"] if (pn, p) in G["stock"]]

@app.get("/inventory/parts", dependencies=[Depends(auth)], tags=["inventory"])
def parts(model: Optional[str] = None, q: Optional[str] = None, failure_mode: Optional[str] = None):
    df = G["parts"].reset_index()
    if model: df = df[df.compatible_models.str.contains(model, case=False) | (df.compatible_models == "ALL")]
    if q: df = df[df.description.str.contains(q, case=False) | df.part_number.str.contains(q, case=False)]
    if failure_mode: df = df[df.related_failure_modes.str.contains(failure_mode)]
    return df.to_dict("records")

@app.get("/inventory/parts/{pn}", dependencies=[Depends(auth)], tags=["inventory"])
def part(pn: str):
    if pn not in G["parts"].index: raise HTTPException(404, "Unknown part")
    return {"part_number": pn, **G["parts"].loc[pn].to_dict(), "stock": _stock(pn)}

class ResIn(BaseModel):
    part_number: str; plant: str; qty: int = Field(..., ge=1); wo_number: str

@app.post("/inventory/reservations", status_code=201, dependencies=[Depends(auth)], tags=["inventory"])
def reserve(body: ResIn, request: Request):
    k = (body.part_number, body.plant)
    if k not in G["stock"]: raise HTTPException(404, "Unknown part/plant")
    s = G["stock"][k]
    if s["on_hand"] - s["reserved"] < body.qty:
        raise HTTPException(409, {"message": "Insufficient available stock at this plant", "stock": _stock(body.part_number)})
    s["reserved"] += body.qty; rid = nid("RES")
    rec = {**body.model_dump(), "reservation_id": rid, "status": "RESERVED", "at": now().isoformat()}
    G["reservations"][rid] = rec; audit(request.url.path, "reserve", rec); return rec

@app.delete("/inventory/reservations/{rid}", dependencies=[Depends(auth)], tags=["inventory"])
def unreserve(rid: str, request: Request):
    r = G["reservations"].get(rid)
    if not r or r["status"] != "RESERVED": raise HTTPException(404, "No active reservation")
    G["stock"][(r["part_number"], r["plant"])]["reserved"] -= r["qty"]; r["status"] = "RELEASED"
    audit(request.url.path, "unreserve", r); return r

class TransferIn(BaseModel):
    part_number: str; from_plant: str; to_plant: str; qty: int = Field(..., ge=1); wo_number: str

@app.post("/inventory/transfers", status_code=201, dependencies=[Depends(auth)], tags=["inventory"])
def transfer(body: TransferIn, request: Request):
    """Inter-plant stock transfer. Transit: P1<->P3 1 day; any route to/from P2 2 days."""
    k = (body.part_number, body.from_plant)
    if k not in G["stock"]: raise HTTPException(404, "Unknown part/plant")
    s = G["stock"][k]
    if s["on_hand"] - s["reserved"] < body.qty: raise HTTPException(409, {"message": "Not enough available at source", "stock": _stock(body.part_number)})
    days = 2 if "P2" in (body.from_plant, body.to_plant) else 1
    s["on_hand"] -= body.qty; tid = nid("TR")
    rec = {**body.model_dump(), "transfer_id": tid, "status": "IN_TRANSIT", "eta": (now() + timedelta(days=days)).isoformat()}
    G["transfers"][tid] = rec; audit(request.url.path, "transfer", rec); return rec

# ---------------------------------------------------------------- procurement
class PRIn(BaseModel):
    part_number: str; qty: int = Field(..., ge=1); plant: str; wo_number: str
    supplier_id: Optional[str] = None; express: bool = False
    needed_by: str; justification: str = Field(..., min_length=10)

@app.post("/procurement/requisitions", status_code=201, dependencies=[Depends(auth)], tags=["procurement"])
def create_pr(body: PRIn, request: Request):
    """Raise a purchase requisition. Value > INR 2,00,000 -> PENDING_APPROVAL (Procurement Manager). Otherwise RELEASED."""
    if body.part_number not in G["parts"].index: raise HTTPException(422, "Unknown part")
    p = G["parts"].loc[body.part_number]
    sup = body.supplier_id or p["preferred_supplier"]
    q = G["quotes"][(G["quotes"].part_number == body.part_number) & (G["quotes"].supplier_id == sup)]
    if q.empty: raise HTTPException(422, f"No quote from {sup} for {body.part_number}")
    q = q.iloc[0]
    price = int(q.quoted_price_inr); val = price * body.qty
    if body.express: val = int(val * (1 + q.express_surcharge_pct / 100))
    lt = int(q.express_lead_time_days if body.express else q.lead_time_days)
    prid = nid("PR")
    rec = {**body.model_dump(), "pr_number": prid, "supplier_id": sup, "unit_price_inr": price, "total_value_inr": val,
           "expected_delivery": (now() + timedelta(days=lt)).date().isoformat(), "created_at": now().isoformat(),
           "status": "PENDING_APPROVAL" if val > PR_APPROVAL_LIMIT else "RELEASED",
           "approver_role": "Procurement Manager" if val > PR_APPROVAL_LIMIT else None}
    G["prs"][prid] = rec; audit(request.url.path, "create_pr", rec); return rec

class PRDecision(BaseModel):
    decision: str = Field(..., pattern="^(APPROVED|REJECTED)$"); approver_name: str; approver_role: str; comment: str = ""

@app.post("/procurement/requisitions/{prid}/decision", dependencies=[Depends(auth)], tags=["procurement"])
def decide_pr(prid: str, body: PRDecision, request: Request):
    r = G["prs"].get(prid)
    if not r: raise HTTPException(404, "PR not found")
    if r["status"] != "PENDING_APPROVAL": raise HTTPException(409, f"PR is {r['status']}")
    if body.approver_role != "Procurement Manager": raise HTTPException(403, "Only the Procurement Manager can approve PRs above INR 2 lakh")
    r["status"] = "RELEASED" if body.decision == "APPROVED" else "REJECTED"; r["decision"] = body.model_dump()
    audit(request.url.path, "pr_decision", r); return r

@app.get("/procurement/requisitions", dependencies=[Depends(auth)], tags=["procurement"])
def list_prs(status: Optional[str] = None):
    return [r for r in G["prs"].values() if not status or r["status"] == status]

@app.get("/procurement/requisitions/{prid}", dependencies=[Depends(auth)], tags=["procurement"])
def get_pr(prid: str):
    if prid not in G["prs"]: raise HTTPException(404, "PR not found")
    return G["prs"][prid]

# ---------------------------------------------------------------- suppliers
@app.get("/suppliers", dependencies=[Depends(auth)], tags=["suppliers"])
def suppliers(): return G["suppliers"].reset_index().to_dict("records")

@app.get("/suppliers/lead-time", dependencies=[Depends(auth)], tags=["suppliers"])
def lead_time(part_number: str):
    q = G["quotes"][G["quotes"].part_number == part_number]
    if q.empty: raise HTTPException(404, "No quotes for this part")
    return q.merge(G["suppliers"].reset_index(), on="supplier_id").to_dict("records")

# ---------------------------------------------------------------- admin (sim clock, chaos, audit)
class ClockIn(BaseModel): sim_clock: str
class ChaosIn(BaseModel):
    timeout_rate: Optional[float] = Field(None, ge=0, le=1)
    latency_ms: Optional[int] = Field(None, ge=0, le=10000)
    error_rate: Optional[float] = Field(None, ge=0, le=1)
    target_prefixes: Optional[List[str]] = None
    plant2_cloud: Optional[str] = Field(None, pattern="^(online|offline|weekend)$")
    stale_feed_machines: Optional[List[str]] = None

@app.post("/admin/clock", dependencies=[Depends(auth)], tags=["admin"])
def set_clock(body: ClockIn):
    """Move the simulation clock (e.g. back in time to replay a labelled failure). Historian never returns data after the clock."""
    STATE["clock"] = pd.Timestamp(body.sim_clock); return get_clock()

@app.get("/admin/chaos", dependencies=[Depends(auth)], tags=["admin"])
def get_chaos(): return STATE["chaos"]

@app.post("/admin/chaos", dependencies=[Depends(auth)], tags=["admin"])
def set_chaos(body: ChaosIn):
    """Failure injection for drills: timeouts, latency, 500s (optionally only on some path prefixes), Plant 2 link mode, frozen sensor feeds."""
    STATE["chaos"].update(body.model_dump(exclude_none=True)); return STATE["chaos"]

@app.get("/admin/audit", dependencies=[Depends(auth)], tags=["admin"])
def get_audit(limit: int = 200): return G["audit"][-limit:]

@app.post("/admin/reset", dependencies=[Depends(auth)], tags=["admin"])
def reset():
    global G
    G = load(); STATE["clock"] = pd.Timestamp(DEFAULT_CLOCK)
    STATE["chaos"] = {"timeout_rate": 0.0, "latency_ms": 0, "error_rate": 0.0, "target_prefixes": [], "plant2_cloud": "online", "stale_feed_machines": []}
    return {"status": "reset", "sim_clock": now().isoformat()}
