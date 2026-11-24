"""Parts-accuracy evaluation (official target: correct parts >= 90%).

For every labelled failure, replay the app's real diagnosis path 24 h before the
failure (R3 RAG -> R4 parts validation, the same function the workflow calls) and
compare the parts it recommends with the parts the technicians actually used on
that failure's work order (provided/data/maintenance_logs.csv).

No leakage: the CMMS mock only returns work orders opened before the simulation
clock, so the failure's own work order is not visible to the diagnosis.

Runs its own copy of the UNMODIFIED instructor mock API on a private port, so the
running demo is not touched. Result -> backend/eval/parts_eval.json, shown on the
Observability page whatever it is.

Run:  python scripts/eval_parts.py
"""
from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
os.environ["RUN_BACKGROUND"] = "0"

from app import db, sensors  # noqa: E402
from app.adapters.enterprise import admin, base, historian  # noqa: E402
from app.adapters.ml import get_ml_adapter  # noqa: E402
from app.adapters.rag import RAGUnavailable, get_diagnosis_adapter  # noqa: E402
from app.orchestrator import diagnose_with_parts  # noqa: E402

DATA = ROOT / "provided" / "data"
KEY = "parts-eval-key"
PILOT = {"IMM", "VMC"}
TARGET = 0.90
CONSUMABLES = ("SP-GEN-GRS-", "SP-GEN-HYD-OIL")  # grease / hydraulic oil


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_mock() -> tuple[subprocess.Popen, str]:
    port = free_port()
    p = subprocess.Popen([sys.executable, "-m", "uvicorn", "main:app", "--port", str(port), "--log-level", "warning"],
                         cwd=ROOT / "provided" / "mock_api", env={**os.environ, "API_KEY": KEY})
    url = f"http://127.0.0.1:{port}"
    for _ in range(120):
        try:
            if httpx.get(url + "/health", timeout=1).status_code == 200:
                return p, url
        except httpx.HTTPError:
            time.sleep(0.5)
    p.kill()
    raise SystemExit("mock API did not start")


def parts_of(cell) -> set[str]:
    return {x.strip() for x in str(cell).split(";") if x.strip() and str(cell) != "nan"}


def main() -> None:
    proc, url = start_mock()
    try:
        db.init(":memory:")
        db.update_settings({"read_retries": 1, "retry_backoff_base_s": 0.01})
        base.set_client(base.MockApiClient(url, KEY))
        historian._CACHE["machines"] = None
        labels = pd.read_csv(DATA / "failure_labels.csv")
        logs = pd.read_csv(DATA / "maintenance_logs.csv").set_index("wo_number")
        ml_adapter, dx_name = get_ml_adapter(), get_diagnosis_adapter().name
        rows = []
        for f in labels.itertuples():
            t = pd.Timestamp(f.failure_time) - pd.Timedelta(hours=24)
            admin.set_clock(t.isoformat())
            truth = parts_of(logs.loc[f.work_order, "parts_used"]) if f.work_order in logs.index else set()
            m = historian.get_machine(f.machine_id)
            res = historian.readings(f.machine_id, start=(t - pd.Timedelta(days=18)).isoformat(), end=t.isoformat(), limit=5000)
            df, _ = sensors.normalize(res["readings"])
            ml = ml_adapter.score(m, df, t).model_dump()
            row = {"failure_id": f.failure_id, "machine_id": f.machine_id, "machine_class": f.machine_class, "pilot": f.machine_class in PILOT,
                   "failure_mode": f.failure_mode, "evaluated_at": t.isoformat(), "actual_parts": sorted(truth)}
            try:
                d, _, _ = diagnose_with_parts(m, ml, t, None)
            except RAGUnavailable as e:
                rows.append({**row, "outcome": "RAG_UNAVAILABLE", "error": str(e), "recommended_parts": [], "exact": False})
                continue
            rec = {p["part_number"] for p in d["required_parts"]}
            outcome = "NO_DIAGNOSIS" if not d.get("failure_mode") else "RECOMMENDED"
            rows.append({**row, "outcome": outcome, "predicted_failure_mode": d.get("failure_mode"),
                         "failure_mode_correct": d.get("failure_mode") == f.failure_mode, "confidence": d.get("confidence"),
                         "recommended_parts": sorted(rec), "dropped_by_r4": [p["part_number"] for p in d.get("parts_validation") or [] if not p.get("kept")],
                         "exact": outcome == "RECOMMENDED" and rec == truth, "tp": len(rec & truth), "fp": len(rec - truth), "fn": len(truth - rec)})
            print(f"{f.failure_id} {f.machine_id:12} {outcome:12} rec={sorted(rec)} actual={sorted(truth)} {'OK' if rows[-1]['exact'] else ''}")
    finally:
        proc.terminate()
        proc.wait(10)

    def summary(rs: list[dict]) -> dict:
        scored = [r for r in rs if r["actual_parts"]]          # ground truth recorded in the maintenance log
        made = [r for r in scored if r["outcome"] == "RECOMMENDED"]
        tp, fp, fn = (sum(r.get(k, 0) for r in made) for k in ("tp", "fp", "fn"))
        only_consumables = [r for r in made if not r["exact"] and r["fp"] == 0
                            and all(p.startswith(CONSUMABLES) for p in set(r["actual_parts"]) - set(r["recommended_parts"]))]
        return {"failures": len(rs), "no_parts_recorded": len(rs) - len(scored), "scored": len(scored), "recommendations_made": len(made),
                "exact_match": sum(r["exact"] for r in scored),
                "exact_match_rate": round(sum(r["exact"] for r in scored) / len(scored), 3) if scored else None,
                "exact_match_rate_when_recommended": round(sum(r["exact"] for r in made) / len(made), 3) if made else None,
                "part_precision": round(tp / (tp + fp), 3) if tp + fp else None, "part_recall": round(tp / (tp + fn), 3) if tp + fn else None,
                "missing_only_consumables": len(only_consumables),
                "failure_mode_accuracy": round(sum(r.get("failure_mode_correct", False) for r in made) / len(made), 3) if made else None}

    allr, pilot = summary(rows), summary([r for r in rows if r["pilot"]])
    res = {"generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "diagnosis_adapter": dx_name,
           "target_exact_match": TARGET, "meets_target": (allr["exact_match_rate"] or 0) >= TARGET,
           "all": allr, "pilot_imm_vmc": pilot,
           "definition": "Correct = the recommended part set equals the parts used on the failure's real work order "
                         "(maintenance_logs.csv), evaluated 24 h before the failure with the app's own diagnosis + R4 validation. "
                         "Only failures whose work order records parts are scored; an escalation with no recommendation counts as not correct. "
                         "Precision/recall are over recommendations made.",
           "per_failure": rows}
    out = ROOT / "backend" / "eval" / "parts_eval.json"
    out.write_text(json.dumps(res, indent=2, default=str))
    print(json.dumps({k: v for k, v in res.items() if k != "per_failure"}, indent=2))


if __name__ == "__main__":
    main()
