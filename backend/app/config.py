"""Static environment configuration + runtime-tunable settings.

Environment values (secrets, URLs) come only from the environment / `.env`.
Runtime settings (thresholds that are design assumptions) live in the
`app_settings` table so they can be changed from the Settings page without a
code change. Policy constants that must NOT be tunable from the UI (the
INR 2 lakh PR limit, SOP validity rule) are defined in `app.rules`.
"""
from __future__ import annotations

import math
import os
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _load_dotenv() -> None:
    env_file = ROOT / ".env"
    if not env_file.exists():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv()


def _path(value: str) -> str:
    """Relative paths in .env are relative to the repository root, not the process cwd."""
    p = Path(value)
    return str(p if p.is_absolute() else ROOT / p)


def _cost_rate(name: str, default: float) -> float:
    value = float(os.environ.get(name, str(default)))
    if not math.isfinite(value) or value < 0:
        raise ValueError(f"{name} must be a finite, non-negative INR rate")
    return value


@dataclass(frozen=True)
class Env:
    mock_api_base_url: str = os.environ.get("MOCK_API_BASE_URL", "http://localhost:8000")
    mock_api_key: str = os.environ.get("MOCK_API_KEY", "")
    agent_manager_password: str = os.environ.get("AGENT_MANAGER_PASSWORD", "")
    db_path: str = _path(os.environ.get("APP_DB_PATH", "backend/data/app.db"))
    documents_dir: str = _path(os.environ.get("DOCUMENTS_DIR", "provided/data/documents"))
    knowledge_dir: str = _path(os.environ.get("KNOWLEDGE_DIR", "backend/data/knowledge"))
    eval_dir: str = _path(os.environ.get("EVAL_DIR", "backend/eval"))
    background_poll_s: float = float(os.environ.get("BACKGROUND_POLL_S", "5"))
    run_background: bool = os.environ.get("RUN_BACKGROUND", "1") == "1"
    llm_input_cost_inr_per_1m_tokens: float = _cost_rate("LLM_INPUT_COST_INR_PER_1M_TOKENS", 20)
    llm_output_cost_inr_per_1m_tokens: float = _cost_rate("LLM_OUTPUT_COST_INR_PER_1M_TOKENS", 60)


ENV = Env()

# Defaults for runtime settings. Each one is a documented design assumption
# (docs/10_DECISIONS_ASSUMPTIONS_AND_OPEN_ITEMS.md) and must stay configurable.
DEFAULT_SETTINGS: dict[str, object] = {
    "actionable_risk_levels": ["HIGH"],
    "anomaly_high": 0.70,
    "anomaly_medium": 0.45,
    "r2_anomaly_high": 0.85,
    "r2_anomaly_medium": 0.55,
    "confidence_continue": 0.80,
    "confidence_review": 0.60,
    "planner_notice_hours": 48,
    "procurement_notice_days": 7,
    "approval_expiry_hours": 72,
    "max_orchestrator_steps": 40,
    "read_retries": 3,
    "retry_backoff_base_s": 1.0,
    "http_timeout_s": 5.0,
    "stale_feed_hours": 3,
    "edge_cached_sop": False,
    "require_ehs_for_safety_sensitive": True,
    "default_repair_hours": 6.0,
    "parts_min_history_share": 0.3,
    "curveball_enabled": True,
    "sop_withdrawn": [],
}

# Allowed range for each numeric setting (inclusive). A value outside it is refused, so a cleared or mistyped
# field can never switch a guardrail off (e.g. stale_feed_hours = 0 would mark every feed stale).
SETTING_LIMITS: dict[str, tuple[float, float]] = {
    "anomaly_high": (0.05, 1.0), "anomaly_medium": (0.0, 1.0), "r2_anomaly_high": (0.05, 1.0), "r2_anomaly_medium": (0.0, 1.0),
    "confidence_continue": (0.05, 1.0), "confidence_review": (0.0, 1.0),
    "planner_notice_hours": (1, 720), "procurement_notice_days": (1, 90), "approval_expiry_hours": (1, 720),
    "max_orchestrator_steps": (10, 200), "read_retries": (0, 10), "retry_backoff_base_s": (0.0, 30.0), "http_timeout_s": (0.5, 60.0),
    "stale_feed_hours": (1, 168), "default_repair_hours": (0.5, 72.0), "parts_min_history_share": (0.0, 1.0),
}
# (lower, higher): the first must stay below the second.
SETTING_ORDER: list[tuple[str, str]] = [("anomaly_medium", "anomaly_high"), ("r2_anomaly_medium", "r2_anomaly_high"),
                                         ("confidence_review", "confidence_continue")]
RISK_LEVELS = ("HIGH", "MEDIUM", "LOW")

SETTING_DESCRIPTIONS: dict[str, str] = {
    "actionable_risk_levels": "ML risk levels that start the maintenance workflow automatically",
    "anomaly_high": "Stand-in scorer: anomaly score at or above which risk = HIGH (calibrated to the stand-in's own score scale)",
    "anomaly_medium": "Stand-in scorer: anomaly score at or above which risk = MEDIUM",
    "r2_anomaly_high": "R2 model: anomaly score at or above which risk = HIGH (R2 score.py, selected evaluation threshold)",
    "r2_anomaly_medium": "R2 model: anomaly score at or above which risk = MEDIUM (R2 score.py; below = LOW)",
    "confidence_continue": "Diagnosis confidence at or above which the workflow continues automatically",
    "confidence_review": "Diagnosis confidence at or above which Maintenance Manager review is requested (below: human diagnosis)",
    "planner_notice_hours": "Planner notice target (synthetic interviews: ~48 h)",
    "procurement_notice_days": "Procurement notice target (synthetic interviews: ~1 week)",
    "approval_expiry_hours": "Approvals older than this are re-validated / expired before a write",
    "max_orchestrator_steps": "Hard cap on orchestrator node executions per run",
    "read_retries": "Retries for temporary read failures (1s, 2s, 4s backoff)",
    "retry_backoff_base_s": "Base backoff in seconds (doubles each retry)",
    "http_timeout_s": "Per-call HTTP timeout to enterprise mock APIs",
    "stale_feed_hours": "Latest reading older than this vs sim clock = stale feed",
    "edge_cached_sop": "Plant 2 edge may use cached eligible SOP knowledge while offline",
    "require_ehs_for_safety_sensitive": "Safety-sensitive work (stored energy, permit work) needs EHS approval",
    "default_repair_hours": "Fallback repair duration when no history is available",
    "parts_min_history_share": "R4 parts validation: keep a proposed part if used in at least this share of similar repairs (or named in the SOP)",
    "curveball_enabled": "Curveball rules (12-month SOPs, HV/confined refusal, Plant 2 edge fallback). OFF = pre-curveball baseline for comparison only",
    "sop_withdrawn": "SOP versions EHS has withdrawn from use (managed on the EHS Safety desk, not here)",
}
