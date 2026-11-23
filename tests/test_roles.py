"""Login roles: what each role can see, do and cannot do (docs/roles_and_permissions.md).

Demo sign-in only (headers), but every rule below is enforced by the backend."""
from fastapi.testclient import TestClient

from app import approvals, documents, orchestrator
from app.adapters.enterprise import admin
from app.rules import sop as sop_rule
from conftest import set_clock


def H(role, plant=None, crew=None, user=None):
    h = {"X-Demo-Role": role, "X-Demo-User": user or f"t-{role}"}
    if plant:
        h["X-Demo-Plant"] = plant
    if crew:
        h["X-Demo-Crew"] = crew
    return h


def ready_workflow(c):
    r = c.post("/api/workflows", json={"machine_id": "P2-VMC-02"}, headers=H("Maintenance Manager", "P2"))
    assert r.status_code == 201, r.text
    wid = r.json()["workflow_id"]
    orchestrator.run(wid)
    for gate, role in (("SAFETY_APPROVAL", "EHS Approver"), ("WORK_ORDER_RELEASE", "Maintenance Manager")):
        a = approvals.latest(wid, gate)
        r = c.post(f"/api/approvals/{a['approval_id']}/decision", json={"decision": "APPROVED"}, headers=H(role, "P2" if role == "Maintenance Manager" else None))
        assert r.status_code == 200, r.text
        orchestrator.run(wid)
    s = orchestrator.load(wid)
    assert s["status"] == "READY_FOR_MAINTENANCE", (s["status"], s["waiting_reason"])
    return wid


def test_view_rules(app_env):
    from app.main import app
    c = TestClient(app)
    assert c.get("/api/approvals", headers=H("IT/OT Admin")).status_code == 403          # no business decisions
    assert c.get("/api/integrations/health", headers=H("IT/OT Admin")).status_code == 200  # infrastructure is theirs
    assert c.get("/api/procurement", headers=H("Technician", "P2")).status_code == 403    # no purchasing / costs
    assert c.get("/api/procurement", headers=H("Procurement Manager")).status_code == 200
    assert c.get("/api/audit", headers=H("EHS Approver")).status_code == 200              # EHS sees the audit trail
    assert c.get("/api/audit", headers=H("Production Planner")).status_code == 403
    m = c.get("/api/machines", headers=H("Technician", "P1")).json()["machines"]
    assert m and all(x["plant"] == "P1" for x in m)                                         # own plant only
    assert all("downtime_cost_inr_per_hour" not in x for x in m)                            # technicians don't see costs


def test_action_rules(app_env):
    from app.main import app
    c = TestClient(app)
    set_clock(app_env, "2026-10-16T06:00:00+05:30")
    # plant-scoped: a P1 maintenance manager cannot start work on a P2 machine
    assert c.post("/api/workflows", json={"machine_id": "P2-VMC-02"}, headers=H("Maintenance Manager", "P1")).status_code == 403
    # only the Maintenance Manager starts workflows
    assert c.post("/api/workflows", json={"machine_id": "P2-VMC-02"}, headers=H("Production Planner")).status_code == 403
    # Product Owner tunes thresholds; IT/OT Admin cannot; nobody changes SOP approval through settings
    assert c.put("/api/settings", json={"stale_feed_hours": 4}, headers=H("Product Owner")).status_code == 200
    assert c.put("/api/settings", json={"stale_feed_hours": 4}, headers=H("IT/OT Admin")).status_code == 403
    assert c.put("/api/settings", json={"sop_withdrawn": ["SOP-VMC-002@2.0"]}, headers=H("Product Owner")).status_code == 403
    assert c.post("/api/demo/curveball", json={"enabled": True}, headers=H("IT/OT Admin")).status_code == 403
    # Product Owner cannot approve business actions (separation of duties)
    wid = c.post("/api/workflows", json={"machine_id": "P2-VMC-02"}, headers=H("Maintenance Manager", "P2")).json()["workflow_id"]
    orchestrator.run(wid)
    a = approvals.latest(wid, "SAFETY_APPROVAL")
    r = c.post(f"/api/approvals/{a['approval_id']}/decision", json={"decision": "APPROVED"}, headers=H("Product Owner"))
    assert r.status_code == 403


def test_job_lifecycle(app_env):
    from app.main import app
    c = TestClient(app)
    set_clock(app_env, "2026-10-16T06:00:00+05:30")
    wid = ready_workflow(c)
    job = orchestrator.load(wid)["job"]
    assert job["assigned_to"] == "P2 crew A" and job["status"] == "PLANNED" and job["steps"]
    # a planned job keeps the machine busy: no second workflow until it is back in production
    assert c.post("/api/workflows", json={"machine_id": "P2-VMC-02"}, headers=H("Maintenance Manager", "P2")).status_code == 409
    # crew B technician does not see the job; crew A does
    assert not c.get("/api/work-orders", headers=H("Technician", "P2", "B")).json()["work_orders"]
    assert [w["workflow_id"] for w in c.get("/api/work-orders", headers=H("Technician", "P2", "A")).json()["work_orders"]] == [wid]
    # technician cannot start before the shift supervisor hands the machine over
    assert c.post(f"/api/jobs/{wid}/steps/0", json={"done": True}, headers=H("Technician", "P2", "A")).status_code == 409
    assert c.post(f"/api/jobs/{wid}/handover", json={}, headers=H("Technician", "P2", "A")).status_code == 403
    assert c.post(f"/api/jobs/{wid}/handover", json={}, headers=H("Shift Supervisor", "P1")).status_code == 403  # other plant
    # manager reassigns to crew B, then crew A can no longer tick steps
    assert c.post(f"/api/jobs/{wid}/reassign", json={"crew": "B"}, headers=H("Maintenance Manager", "P2")).status_code == 200
    r = c.post(f"/api/jobs/{wid}/handover", json={"note": "isolated"}, headers=H("Shift Supervisor", "P2"))
    assert r.status_code == 200 and r.json()["status"] == "HANDED_OVER"
    assert c.post(f"/api/jobs/{wid}/steps/0", json={"done": True}, headers=H("Technician", "P2", "A")).status_code == 403
    n = len(job["steps"])
    for i in range(n - 1):
        assert c.post(f"/api/jobs/{wid}/steps/{i}", json={"done": True}, headers=H("Technician", "P2", "B")).status_code == 200
    assert c.post(f"/api/jobs/{wid}/close", json={}, headers=H("Technician", "P2", "B")).status_code == 409  # a step is open
    c.post(f"/api/jobs/{wid}/steps/{n - 1}", json={"done": True}, headers=H("Technician", "P2", "B"))
    r = c.post(f"/api/jobs/{wid}/close", json={"note": "fan replaced"}, headers=H("Technician", "P2", "B"))
    assert r.status_code == 200 and r.json()["status"] == "CLOSED"
    assert orchestrator.load(wid)["work_order"]["status"] == "COMPLETED"  # confirmed by CMMS via the Action Layer
    assert c.post(f"/api/jobs/{wid}/return", json={}, headers=H("Shift Supervisor", "P2")).status_code == 200
    assert orchestrator.load(wid)["status"] == "COMPLETED"


def test_ehs_withdraws_sop(app_env):
    from app.main import app
    c = TestClient(app)
    body = {"doc_id": "SOP-VMC-002", "version": "2.0", "withdrawn": True, "reason": "bearing torque table under review"}
    assert c.post("/api/sops/approval", json=body, headers=H("Maintenance Manager", "P2")).status_code == 403
    assert c.post("/api/sops/approval", json=body, headers=H("EHS Approver")).status_code == 200
    doc = next(d for d in documents.load() if d.doc_id == "SOP-VMC-002" and d.version == "2.0")
    chk = sop_rule.check(doc, doc.applicable_models, admin.sim_now())
    assert not chk["eligible"] and any(x["check"] == "ehs_not_withdrawn" and not x["pass"] for x in chk["checks"])
    assert c.post("/api/sops/approval", json={**body, "withdrawn": False}, headers=H("EHS Approver")).status_code == 200
    chk = sop_rule.check(doc, doc.applicable_models, admin.sim_now())
    assert next(x for x in chk["checks"] if x["check"] == "ehs_not_withdrawn")["pass"]
