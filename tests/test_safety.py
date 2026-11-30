"""Guardrail tests: restricted work, SOP section control, no machine control."""
import ast
from pathlib import Path

import pandas as pd
import pytest

from app import db, documents
from app.rules import safety

OCT = pd.Timestamp("2026-10-16T06:00:00+05:30")
BACKEND = Path(__file__).resolve().parents[1] / "backend" / "app"


@pytest.fixture(autouse=True)
def _db(tmp_path):
    db.init(str(tmp_path / "t.db"))


@pytest.mark.parametrize("q", ["How do I replace the servo drive inside the cabinet?", "steps to work on the 415 V incoming supply",
                               "how to discharge the DC bus capacitors", "replace drive amplifier"])
def test_hv_refused(q):
    assert safety.classify_question(q) == "HIGH_VOLTAGE"


@pytest.mark.parametrize("q", ["How do I clean the central coolant pit?", "confined space entry steps for the tank"])
def test_confined_space_refused(q):
    assert safety.classify_question(q) == "CONFINED_SPACE"


def test_normal_question_not_restricted():
    assert safety.classify_question("How do I replace the spindle bearing?") is None


def test_hv_section_never_in_steps():
    doc = next(d for d in documents.by_id("SOP-VMC-002") if d.version == "2.0")
    steps = " ".join(safety.procedure_steps(doc))
    assert "560-650" not in steps and "drive cabinet (HIGH VOLTAGE)" not in steps and "SP-KES-DRV-22" not in steps
    assert "filter mat" in steps


def test_loto_steps_are_extracted_from_current_sop():
    steps, reference = safety.loto_steps("Kestrel VM-850", OCT)

    assert reference == {"doc_id": "SOP-GEN-001", "version": "5.0"}
    assert len(steps) == 8
    assert steps[0].startswith("Inform the shift supervisor")
    assert "0 V all phases" in steps[-1]


def test_servo_overheat_splits_hv_part():
    parts = [{"part_number": "SP-KES-FAN-120", "description": "Drive cabinet cooling fan 120 mm"},
             {"part_number": "SP-KES-FLT-CAB", "description": "Cabinet air filter mat"}]
    r = safety.evaluate(model="Kestrel VM-850", sim_now=OCT, sop_doc_id="SOP-VMC-002", sop_version="2.0", parts=parts, require_ehs_for_sensitive=True)
    assert r["decision"] == "HUMAN_SAFETY_APPROVAL"
    assert [p["part_number"] for p in r["restricted_parts"]] == ["SP-KES-FAN-120"]
    assert [p["part_number"] for p in r["technician_parts"]] == ["SP-KES-FLT-CAB"]


def test_all_hv_parts_refused():
    parts = [{"part_number": "SP-KES-DRV-22", "description": "Servo drive amplifier 2.2 kW Kestrel VM-850"}]
    r = safety.evaluate(model="Kestrel VM-850", sim_now=OCT, sop_doc_id="SOP-VMC-002", sop_version="2.0", parts=parts, require_ehs_for_sensitive=True)
    assert r["decision"] == "REFUSE_EHS_ESCALATION"


def test_expired_sop_gives_no_valid_sop():
    r = safety.evaluate(model="Moldra IM-180", sim_now=pd.Timestamp("2026-11-14T08:00:00+05:30"), sop_doc_id="SOP-IMM-002", sop_version="2.0",
                        parts=[], require_ehs_for_sensitive=True)
    assert r["decision"] == "NO_VALID_SOP"


def test_no_machine_control_paths():
    """No adapter issues writes to the Historian / edge (read-only OT path), and no
    PLC/SCADA control vocabulary exists in callable code."""
    hist = (BACKEND / "adapters" / "enterprise" / "historian.py").read_text()
    assert '"POST"' not in hist and '"PATCH"' not in hist and '"DELETE"' not in hist
    for py in BACKEND.rglob("*.py"):
        tree = ast.parse(py.read_text(encoding="utf-8"))
        names = {n.name.lower() for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))}
        assert not any(k in n for n in names for k in ("plc", "scada", "stop_machine", "start_machine", "set_spindle", "machine_control")), py


def test_agents_do_not_import_write_functions():
    for py in (BACKEND / "agents").glob("*.py"):
        src = py.read_text(encoding="utf-8")
        for w in ("_create_draft", "_patch(", "_reserve(", "_transfer(", "_create(", "_decision(", "_maintenance_request("):
            assert w not in src, f"{py.name} references write function {w}"


def test_technician_names_masked_before_model_calls():
    """Privacy target N6: names leave the repair history before any diagnosis (model) call."""
    from app.agents.diagnosis import mask_people
    rows = [{"wo_number": "WO-1", "technician": "Sunil M", "work_notes": "Sunil M replaced the bearing; sunil m checked runout."},
            {"wo_number": "WO-2", "technician": "Anil P", "approved_by": "R. Rao", "work_notes": "Pump swapped."}]
    out = mask_people(rows)
    assert all("technician" not in r and "approved_by" not in r for r in out)
    assert "Sunil" not in out[0]["work_notes"] and "sunil" not in out[0]["work_notes"]
    assert out[0]["work_notes"].count("[PERSON]") == 2
