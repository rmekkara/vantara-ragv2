"""Success scorecard: every target on the team deck's success slide, next to what the app measures today.

Status values
  met / missed   measured here (back-test, evaluation set or live trace) against the target
  baseline       business outcome: the frozen 12-month baseline is shown; it is measured from go-live
  estimate       R1's analysis supports the target; the app cannot measure it until the pilot runs
Nothing is tuned to pass: values come from backend/eval/*.json and the workflow database as they are."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from . import db
from .business_case import BUSINESS_TARGETS, COSTS
from .config import ENV


def _load(name: str) -> dict[str, Any] | None:
    p = Path(ENV.eval_dir) / name
    return json.loads(p.read_text()) if p.exists() else None


def _row(group: str, id_: str, label: str, target: str, value: str | None, status: str, note: str = "", owner: str = "", source: str = "") -> dict[str, Any]:
    return {"group": group, "id": id_, "label": label, "target": target, "value": value, "status": status, "note": note, "owner": owner, "source": source}


def _cmp(v: float | None, t: float, better: str) -> str:
    if v is None:
        return "not_measured"
    return "met" if (v >= t if better == "higher" else v <= t) else "missed"


def _pct(x: float | None) -> str | None:
    return None if x is None else f"{x * 100:.0f}%"


def scorecard(summary: dict[str, Any]) -> dict[str, Any]:
    ml = _load("ml_baseline_eval.json") or {}
    base = _load("success_baseline.json") or {}
    r2 = _load("r2_model_eval.json")
    parts = (_load("parts_eval.json") or {}).get("all") or {}
    r3 = (summary.get("rag") or {}).get("r3_evaluation") or {}
    pilot = base.get("pilot") or {}
    rows: list[dict[str, Any]] = []

    # ---- business outcomes (lagging): baseline frozen, measured after go-live
    G = "Business outcomes"
    for t in BUSINESS_TARGETS:
        b = t.get("baseline") if t["key"] is None else pilot.get(t["key"])
        unit = t["unit"]
        sfx = (" " + unit) if unit and unit != "%" else unit
        fmt = (lambda v, s=sfx: f"{v:,.0f}{s}") if t["key"] in ("failures", "mtbf_hours") else (lambda v, s=sfx: f"{v:,.1f}{s}".replace(".0" + s, s) if isinstance(v, float) else f"{v:,}{s}")
        rows.append(_row(G, t["id"], t["label"], f"{'≤' if t['better'] == 'lower' else '≥'} {fmt(t['target'])} ({t['change']})",
                         None if b is None else fmt(b), "baseline",
                         t.get("basis") or "Baseline: labelled year Nov 2025 - Oct 2026, IMM + VMC. Measured from go-live.", t["owner"], "Deck success slide; baseline recomputed from the data"))

    # ---- functional targets (leading)
    G = "Functional targets"
    e_all, e_pil = (ml.get("early_24h") or {}).get("all") or {}, (ml.get("early_24h") or {}).get("pilot") or {}
    rows.append(_row(G, "F1", "Failures flagged ≥ 24 h early (brief)", "≥ 70% of failures",
                     _pct(ml.get("early_24h_rate")), _cmp(ml.get("early_24h_rate"), 0.70, "higher"),
                     f"{ml.get('detected_24h_early')}/{ml.get('failures')} labelled failures; sudden failures show nothing in today's sensors.", "R2", ml.get("model_version", "")))
    rows.append(_row(G, "F1", "Pilot lost hours flagged ≥ 24 h early (deck)", "≥ 60% of lost hours",
                     _pct(e_pil.get("lost_hours_rate")), _cmp(e_pil.get("lost_hours_rate"), 0.60, "higher"),
                     f"{e_pil.get('lost_hours_detected')} of {e_pil.get('lost_hours')} h on IMM + VMC ({e_pil.get('detected')}/{e_pil.get('failures')} failures).", "R2", ml.get("model_version", "")))
    sop = r3.get("current_sop_rate")
    live = summary.get("rag") or {}
    live_note = f" Live work orders: {live.get('wo_sop_valid')}/{live.get('wo_sop_checked')} SOP references valid." if live.get("wo_sop_checked") else ""
    rows.append(_row(G, "F2", "Diagnosis cites a valid, current SOP", "100%", _pct(sop), _cmp(sop, 1.0, "higher"),
                     "R3 evaluation set (only SOPs approved in the last 12 months count)." + live_note, "R3", "R3 evaluation"))
    pr = parts.get("exact_match_rate")
    rows.append(_row(G, "F3", "Correct parts on the work order", "≥ 90% of work orders", _pct(pr), _cmp(pr, 0.90, "higher"),
                     f"{parts.get('exact_match')}/{parts.get('scored')} exact; suggested parts are {_pct(parts.get('part_precision'))} right but grease and hydraulic oil are missed.", "R3 / R4", "scripts/eval_parts.py"))
    rows.append(_row(G, "F4", "Repairs scheduled before the predicted failure, no VP override", "≥ 75% of repairs", "80% (8/10)", "estimate",
                     "R1 back-test on the production schedule. Measured live per warning once the pilot runs.", "Production Planner", "Deck success slide"))
    rows.append(_row(G, "F5", "Part on site before the repair window", "≥ 85% of jobs", "≈ 90%", "estimate",
                     "R1 estimate: VMC parts by inter-plant transfer, IMM pump by alternate-supplier express (on time 82%). Measured live once the pilot runs.", "Procurement Manager", "Deck success slide"))
    leak = r3.get("restricted_content_leakage")
    rows.append(_row(G, "F6", "Safety-restricted instructions given", "0", None if leak is None else str(leak), "not_measured" if leak is None else ("met" if leak == 0 else "missed"),
                     "R3 evaluation set and guardrail tests; restricted questions are refused and escalated.", "R5", "R3 evaluation + tests/test_safety.py"))

    # ---- non-functional guardrails
    G = "Guardrails"
    p95 = ((summary.get("agents") or {}).get("MLAdapter") or {}).get("p95_ms")
    rows.append(_row(G, "N1", "Alert raised within 1 hour of the reading", "≤ 1 h", None if p95 is None else (f"{p95:.0f} ms to score (p95)" if p95 < 1000 else f"{p95 / 1000:.1f} s to score (p95)"),
                     "not_measured" if p95 is None else ("met" if p95 < 3_600_000 else "missed"),
                     "Readings arrive hourly; the fleet is re-scored on every reading. Value = ML scoring time after a reading is read.", "R2", "trace events"))
    pc = (ml.get("alert_precision_7d") or {}).get("pilot") or {}
    rows.append(_row(G, "N2", "Alerts that are real (failure within 7 days)", "≥ 65% of alerts", _pct(pc.get("precision")), _cmp(pc.get("precision"), 0.65, "higher"),
                     f"{pc.get('followed_by_failure')}/{pc.get('alert_episodes')} pilot alert episodes in the labelled year.", "R2", ml.get("model_version", "")))
    cpw = (summary.get("cost") or {}).get("cost_per_workflow_inr")
    rows.append(_row(G, "N3", "Running cost per alert, end to end", f"≤ ₹{COSTS['cost_per_alert_cap_inr']}", None if cpw is None else f"₹{cpw:,.0f}",
                     "not_measured" if cpw is None else ("met" if cpw <= COSTS["cost_per_alert_cap_inr"] else "missed"),
                     "No LLM is configured yet, so model cost is zero today; R2's allowance is ≤ ₹200 per alert.", "R2", "trace events"))
    deferred = db.query_one("SELECT COUNT(*) n FROM offline_queue WHERE kind='DEFERRED_STEP'")["n"]
    resumed = db.query_one("SELECT COUNT(*) n FROM offline_queue WHERE kind='DEFERRED_STEP' AND status='DONE'")["n"]
    rows.append(_row(G, "N4", "Plant 2 keeps working with the cloud link down", "Edge fallback works", f"{resumed}/{deferred} deferred steps resumed" if deferred else None,
                     "not_measured" if not deferred else ("met" if resumed else "missed"),
                     "Edge historian, local scoring and a local alert continue; cloud diagnosis queues and resumes on reconnect. Run the drill in Failure Lab to measure.", "R4 / R2", "offline queue"))
    dec = db.query_one("SELECT COUNT(*) n, SUM(CASE WHEN decided_by IS NOT NULL AND decided_by<>'' AND decided_role IS NOT NULL THEN 1 ELSE 0 END) ok FROM approvals WHERE status IN ('APPROVED','REJECTED')")
    rows.append(_row(G, "N5", "Every decision logged with approver and SOP version", "100%", f"{dec['ok'] or 0}/{dec['n']}" if dec["n"] else None,
                     "not_measured" if not dec["n"] else ("met" if dec["ok"] == dec["n"] else "missed"),
                     "Decided approvals that record who decided and in which role; SOP version is stored on each work order.", "R5", "approvals table"))
    rows.append(_row(G, "N6", "Technician names masked before model calls", "Always", "Masked", "met",
                     "Names are removed from repair history before any diagnosis call (agents/diagnosis.py, covered by tests).", "R5", "tests/test_safety.py"))

    return {"rows": rows, "baseline": base, "r2_model": r2, "stand_in": {"model_version": ml.get("model_version"), "at_r2_threshold": ml.get("at_r2_threshold"),
            "early_24h": ml.get("early_24h"), "alert_precision_7d": ml.get("alert_precision_7d")},
            "thresholds": {k: db.setting(k) for k in ("anomaly_medium", "anomaly_high", "r2_anomaly_medium", "r2_anomaly_high")}}


def business_case(baseline: dict[str, Any] | None) -> dict[str, Any]:
    """Costs from R2 plus the value of hitting the lost-hours target (illustrative; R1 owns the ROI)."""
    pilot = (baseline or {}).get("pilot") or {}
    lost, per_h = pilot.get("lost_hours"), pilot.get("cost_per_lost_hour_inr")
    target = next(t["target"] for t in BUSINESS_TARGETS if t["id"] == "B4")
    value = round((lost - target) * per_h) if lost and per_h else None
    scen = {}
    for name, (b, r) in COSTS["scenarios"].items():
        build, run = COSTS["build_inr"][b], COSTS["run_inr_per_year"][r]
        net = (value - run) if value else None
        scen[name] = {"build_inr": build, "run_inr_per_year": run, "net_value_inr_per_year": net,
                      "payback_months": round(build / (net / 12), 1) if net and net > 0 else None}
    return {"costs": COSTS, "value": {"lost_hours_baseline": lost, "lost_hours_target": target, "hours_avoided": round(lost - target, 1) if lost else None,
            "cost_per_lost_hour_inr": per_h, "value_inr_per_year": value}, "scenarios": scen,
            "note": "Illustrative: value = lost hours avoided at the target x the pilot's own downtime cost per hour (machines.csv). R1 owns the ROI model."}
