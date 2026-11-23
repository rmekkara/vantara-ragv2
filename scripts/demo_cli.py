"""Small CLI for driving the backend API from a terminal (smoke tests / demo backup).

Usage:
  python scripts/demo_cli.py scenario A
  python scripts/demo_cli.py start P2-VMC-02 [--symptom "..."]
  python scripts/demo_cli.py show <workflow_id>
  python scripts/demo_cli.py approve <workflow_id> [--role "Maintenance Manager"] [--data '{"choice":"counter_proposal","index":0}'] [--reject]
  python scripts/demo_cli.py wait <workflow_id>
"""
from __future__ import annotations

import argparse
import json
import sys
import time

import httpx

BASE = "http://localhost:8100"


def call(method: str, path: str, role: str = "Product Owner", user: str = "cli-demo", body: dict | None = None) -> dict:
    r = httpx.request(method, BASE + path, headers={"X-Demo-Role": role, "X-Demo-User": user}, json=body, timeout=120)
    try:
        data = r.json()
    except ValueError:
        data = r.text
    if r.status_code >= 400:
        print(f"HTTP {r.status_code}: {data}")
        sys.exit(1)
    return data


def show(wid: str) -> dict:
    s = call("GET", f"/api/workflows/{wid}")
    print(f"{s['workflow_id']}  {s['status']}  stage={s['stage']}\n  reason: {s['waiting_reason']}")
    if s.get("ml"):
        print("  ML:", {k: s["ml"][k] for k in ("risk", "anomaly_score", "health_score", "predicted_failure_window", "main_signals", "model_version")})
    if s.get("diagnosis"):
        d = s["diagnosis"]
        print("  DX:", d["failure_mode"], d["confidence"], d.get("sop"), [p["part_number"] for p in d["required_parts"]])
    if s.get("safety"):
        sf = s["safety"]
        print("  SAFETY:", sf["decision"], sf["reasons"])
    if s["work_order"].get("cmms_id"):
        print("  WO:", s["work_order"]["cmms_id"], s["work_order"]["status"])
    if s["schedule"].get("request"):
        print("  PLAN:", s["schedule"]["request"].get("status"), s["schedule"]["request"].get("planner_message"), "selected:", s["schedule"].get("selected_window"))
    for r in s["spares"]["plan"]:
        print("  SPARE:", r["part_number"], r["route"], r.get("result"))
    for i in s["procurement"]["items"]:
        print("  PR:", i["part_number"], i.get("pr_number"), i["status"], i["amount"], i["choice"]["supplier_id"], "express" if i["choice"]["express"] else "")
    for a in s["approvals"]:
        print("  APPROVAL:", a["approval_id"], a["gate"], a["required_role"], a["status"])
    for q in s["queue"]:
        print("  QUEUE:", q["queue_id"], q["kind"], q["action_type"], q["status"], q["reason"])
    if s.get("readiness"):
        print("  READINESS:", s["readiness"])
    if s["errors"]:
        print("  ERRORS:", json.dumps(s["errors"])[:600])
    return s


def wait(wid: str, timeout: float = 90) -> dict:
    t0 = time.time()
    while time.time() - t0 < timeout:
        s = call("GET", f"/api/workflows/{wid}")
        if s["status"].startswith("WAITING") or s["status"] in ("QUEUED_OFFLINE", "HELD_DEPENDENCY", "READY_FOR_MAINTENANCE", "FAILED_SAFE",
                                                                "ESCALATED", "SAFETY_BLOCKED", "REJECTED", "MONITORING_ONLY", "CANCELLED"):
            return show(wid)
        time.sleep(1)
    return show(wid)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("cmd")
    p.add_argument("arg", nargs="?")
    p.add_argument("--symptom")
    p.add_argument("--requested-start")
    p.add_argument("--role")
    p.add_argument("--data")
    p.add_argument("--reject", action="store_true")
    a = p.parse_args()
    if a.cmd == "scenario":
        print(call("POST", f"/api/demo/scenario/{a.arg}"))
    elif a.cmd == "reset":
        print(call("POST", "/api/demo/reset"))
    elif a.cmd == "start":
        body = {"machine_id": a.arg, "source": "operator" if a.symptom else "historian", "symptom": a.symptom, "requested_start": a.requested_start}
        r = call("POST", "/api/workflows", role="Maintenance Manager", body=body)
        print(r)
        wait(r["workflow_id"])
    elif a.cmd == "show":
        show(a.arg)
    elif a.cmd == "wait":
        wait(a.arg)
    elif a.cmd == "approve":
        s = call("GET", f"/api/workflows/{a.arg}")
        pend = [x for x in s["approvals"] if x["status"] == "PENDING"]
        if not pend:
            print("no pending approval")
            return
        ap = pend[0]
        role = a.role or ap["required_role"]
        decision = "REJECTED" if a.reject else ("ACKNOWLEDGED" if ap["kind"] == "escalation" else "APPROVED")
        r = call("POST", f"/api/approvals/{ap['approval_id']}/decision", role=role, user=f"cli-{role.split()[0].lower()}",
                 body={"decision": decision, "comment": "via demo_cli", "data": json.loads(a.data) if a.data else None})
        print("decided", r["approval_id"], r["gate"], r["status"])
        time.sleep(1.5)
        wait(a.arg)
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
