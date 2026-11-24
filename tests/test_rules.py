"""Unit tests: deterministic rules (no network)."""
import pandas as pd
import pytest

from app import db, sensors
from app.action_layer import idem_key
from app.agents.diagnosis import mask_people
from app.config import DEFAULT_SETTINGS
from app.rules import sop, thresholds

NOV = pd.Timestamp("2026-11-14T08:00:00+05:30")
FEB = pd.Timestamp("2026-02-05T08:00:00+05:30")


@pytest.fixture(autouse=True)
def _db(tmp_path):
    db.init(str(tmp_path / "t.db"))


def test_sop_expired_after_12_months_and_draft_never_eligible():
    doc, checks = sop.best_eligible("SOP-IMM-002", "Moldra IM-180", NOV)
    assert doc is None
    v2 = next(c for c in checks if c["version"] == "2.0")
    assert not next(x for x in v2["checks"] if x["check"] == "approved_within_12_months")["pass"]
    draft = next(c for c in checks if c["version"].startswith("3.0"))
    assert not draft["eligible"]


def test_sop_within_12_months_eligible():
    doc, _ = sop.best_eligible("SOP-IMM-002", "Moldra IM-180", FEB)
    assert doc is not None and doc.version == "2.0"


def test_sop_wrong_model_not_eligible():
    doc, _ = sop.best_eligible("SOP-IMM-002", "Kestrel VM-850", FEB)
    assert doc is None


def test_scanned_unregistered_sop_not_eligible_but_current_version_is():
    doc, checks = sop.best_eligible("SOP-VMC-001", "Kestrel VM-850", NOV)
    assert doc is not None and doc.version == "3.0"
    assert any(not c["eligible"] for c in checks)  # legacy scanned v2


def test_confidence_routing():
    s = DEFAULT_SETTINGS
    assert thresholds.confidence_route(0.80, s) == "CONTINUE"
    assert thresholds.confidence_route(0.79, s) == "REVIEW"
    assert thresholds.confidence_route(0.60, s) == "REVIEW"
    assert thresholds.confidence_route(0.59, s) == "HUMAN_DIAGNOSIS"
    assert thresholds.confidence_route(None, s) == "HUMAN_DIAGNOSIS"


def test_pr_threshold():
    assert thresholds.pr_requires_approval(200_001)
    assert not thresholds.pr_requires_approval(200_000)
    assert thresholds.pr_amount(265_000, 1) == 265_000
    assert thresholds.pr_amount(100_000, 2, express=True, express_surcharge_pct=25) == 250_000


def test_frozen_feed_not_usable():
    rows = [{"timestamp": "2026-11-14T07:00:00+05:30", "machine_id": "X", "vibration_rms": 1.0, "vibration_unit": "mm_s",
             "temperature": 40.0, "temperature_unit": "degC", "spindle_load_pct": 50.0, "machine_state": "RUNNING"}] * 48
    df, _ = sensors.normalize(rows)
    q = sensors.quality(df, NOV, 3, 48)
    assert not q["usable"] and "FROZEN_SENSOR" in q["issues"]


def test_unit_normalization_degF():
    rows = [{"timestamp": f"2026-11-14T0{h}:00:00+05:30", "machine_id": "X", "vibration_rms": 1.0, "vibration_unit": "mm_s",
             "temperature": 212.0, "temperature_unit": "degF", "spindle_load_pct": 50.0, "machine_state": "RUNNING"} for h in range(5)]
    df, info = sensors.normalize(rows)
    assert info["unit_conversions"] == 5 and abs(df.temperature.iloc[0] - 100.0) < 1e-6


def test_idempotency_key_stable():
    assert idem_key("MW-1", "CMMS_RELEASE") == "MW-1:CMMS_RELEASE:v1"
    assert idem_key("MW-1", "INVENTORY_RESERVE", "SP-X") == idem_key("MW-1", "INVENTORY_RESERVE", "SP-X")


def test_person_names_masked():
    rows = [{"wo_number": "W1", "technician": "Suresh Yadav", "work_notes": "Suresh Yadav replaced fan"}]
    out = mask_people(rows)
    assert "technician" not in out[0] and "Suresh" not in out[0]["work_notes"]


def test_settings_reject_values_that_disable_guardrails():
    """A cleared or mistyped setting is refused, never stored (stale_feed_hours = 0 would mark every feed stale)."""
    import pytest as _pt
    from app import db
    before = db.get_settings()
    for bad in ({"stale_feed_hours": 0}, {"stale_feed_hours": ""}, {"anomaly_high": 1.5}, {"anomaly_medium": 0.9},
                {"confidence_review": 0.95}, {"actionable_risk_levels": []}, {"actionable_risk_levels": ["SEVERE"]}, {"curveball_enabled": "no"}):
        with _pt.raises(ValueError):
            db.update_settings(bad)
    assert db.get_settings() == before
    assert db.update_settings({"stale_feed_hours": 4})["stale_feed_hours"] == 4
    db.update_settings({"stale_feed_hours": before["stale_feed_hours"]})
