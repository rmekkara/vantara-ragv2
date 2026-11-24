"""Cost parameters for the business case (R2, "Threshold and cost parameters", 2026-11-24) and the
success targets from the team narrative deck (R1, success slide). Static reference data: the app shows
them next to what it measures; it does not tune itself to them. R1 owns the ROI model."""
from __future__ import annotations

from typing import Any

COSTS: dict[str, Any] = {
    "source": "R2 - Threshold and cost parameters (2026-11-24)",
    "cloud": "Azure",
    "build_inr": {"low": 4_000_000, "base": 6_000_000, "high": 8_000_000},
    "run_inr_per_year": {"low": 1_500_000, "base": 2_200_000, "high": 3_000_000},
    "build_breakdown": [
        ("Cloud setup, environments, CI/CD", 500_000, 800_000, 1_000_000),
        ("Sensor / historian and edge integration", 800_000, 1_200_000, 1_600_000),
        ("ML pipeline and model deployment", 600_000, 1_000_000, 1_300_000),
        ("CMMS, planning, inventory, procurement integrations", 800_000, 1_200_000, 1_600_000),
        ("Security, OT/IT, Key Vault, IAM", 500_000, 700_000, 1_000_000),
        ("Monitoring, testing, deployment and handoff", 800_000, 1_100_000, 1_500_000),
    ],
    "run_breakdown": [
        ("Cloud compute and hosting", 400_000, 600_000, 800_000),
        ("ML, RAG and LLM services", 200_000, 300_000, 500_000),
        ("Plant 2 edge runtime and gateway", 300_000, 400_000, 500_000),
        ("Storage, vector search, OCR", 200_000, 300_000, 400_000),
        ("Monitoring, logs, tracing", 200_000, 300_000, 400_000),
        ("Networking, security, backup", 200_000, 300_000, 400_000),
    ],
    "cost_per_alert_cap_inr": 200,
    "alerts_per_year": {"pilot": 24, "fleet": 120},
    "scenarios": {"optimistic": ("low", "low"), "expected": ("base", "base"), "conservative": ("high", "high")},
}

# Deck success slide (R1). Baselines are recomputed from the data by scripts/eval_ml_baseline.py
# (backend/eval/success_baseline.json); the targets below are the deck's.
BUSINESS_TARGETS: list[dict[str, Any]] = [
    {"id": "B1", "label": "Unplanned failures (pilot, 12 months)", "key": "failures", "target": 15, "better": "lower", "unit": "", "change": "-35%", "owner": "Maintenance Manager"},
    {"id": "B2", "label": "Mean time between failures", "key": "mtbf_hours", "target": 9450, "better": "higher", "unit": "h", "change": "+53%", "owner": "Maintenance Manager"},
    {"id": "B3", "label": "Mean time to repair", "key": "mttr_hours", "target": 11.6, "better": "lower", "unit": "h", "change": "-15%", "owner": "Maintenance Manager"},
    {"id": "B4", "label": "Production hours lost to failures", "key": "lost_hours", "target": 188, "better": "lower", "unit": "h", "change": "-40%", "owner": "Plant Heads"},
    {"id": "B5", "label": "OEE availability", "key": None, "baseline": 91.0, "target": 92.8, "better": "higher", "unit": "%", "change": "+1.8 pts", "owner": "VP Manufacturing",
     "basis": "Brief: 9% of available hours lost to unplanned downtime"},
]
