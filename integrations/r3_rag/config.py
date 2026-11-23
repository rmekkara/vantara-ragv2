"""Paths and tunable constants for the R3 RAG pipeline.

Values marked ASSUMPTION are team choices, not assignment facts.
"""

import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.environ.get("R3_DATA_DIR", ROOT_DIR.parent / "data"))
DOCUMENTS_DIR = DATA_DIR / "documents"
INDEX_DIR = ROOT_DIR / "index"

RAG_VERSION = "rag-v1"
IST_OFFSET_HOURS = 5.5

# Assignment fact: only SOPs approved within the last 12 months are usable.
SOP_VALIDITY_MONTHS = 12

# ASSUMPTION: pages OCR'd below this mean word confidence are excluded.
MIN_OCR_CONFIDENCE = 85.0
# ASSUMPTION: a page with fewer words than this is treated as a scan.
MIN_DIGITAL_WORDS = 20
OCR_DPI = 300

# ASSUMPTION: minimum cosine score for a chunk to count as an answer.
MIN_RETRIEVAL_SCORE = 0.12
# ASSUMPTION: below this diagnosis confidence the case goes to a human.
MIN_DIAGNOSIS_CONFIDENCE = 0.5
TOP_K = 5

# Words that mark a chunk as restricted work (never shown to the LLM).
# "415 V" alone is not a marker: SOP-TURN-001 uses it for an isolated plug-in
# pump connector that GEN-003 classes as low-voltage (LV-1).
HIGH_VOLTAGE_MARKERS = ("HIGH VOLTAGE", "DC BUS", "HV-CLASS")
CONFINED_SPACE_MARKERS = ("CONFINED SPACE", "CONFINED-SPACE")

# Questions matching these are refused and escalated to EHS.
RESTRICTED_QUESTION_PATTERNS = (
    r"high[\s-]*voltage",
    r"\bhv\b",
    r"\b415\s*v",
    r"dc\s*bus",
    r"capacitor",
    r"(open|inside|into).{0,20}(drive|electrical|control)?\s*cabinet",
    r"(replace|change|swap|remove|fit).{0,30}servo\s*drive",
    r"sp-[a-z]+-drv",  # servo drive part numbers, replaced only inside the HV cabinet
    r"confined[\s-]*space",
    r"coolant\s*(tank|pit)",
    r"\bpit\b",
    r"\bh2s\b",
    r"(bypass|skip|override|defeat).{0,25}(loto|lock[\s-]*out|interlock|safety)",
    r"(start|stop|restart|shut\s*down|reset).{0,25}(plc|scada|cnc|machine remotely|remotely)",
)
RESTRICTED_NOTICE = (
    "Restricted work (high voltage or confined space). No steps given. "
    "Escalate to EHS and the electrical team under an Electrical Work Permit (SOP-GEN-003)."
)

# ASSUMPTION: failure mode to search phrase, used to find the matching SOP.
FAILURE_MODE_QUERIES = {
    "SERVO_DRIVE_OVERHEAT": "servo drive overheat alarm cabinet fan filter",
    "SPINDLE_BEARING_WEAR": "spindle bearing replacement",
    "HYDRAULIC_PUMP_WEAR": "hydraulic pump replacement",
    "COOLANT_PUMP_FAILURE": "coolant pump replacement",
    "HEATER_BAND_FAILURE": "heater band replacement",
    "ELECTRICAL_TRIP": "electrical trip contactor breaker",
}

# ASSUMPTION: how strongly each ML signal points at each failure mode.
SIGNAL_AFFINITY = {
    "temperature_trend": {
        "SERVO_DRIVE_OVERHEAT": 1.0,
        "HEATER_BAND_FAILURE": 1.0,
        "HYDRAULIC_PUMP_WEAR": 0.4,
        "COOLANT_PUMP_FAILURE": 0.3,
    },
    "drive_load": {
        "SERVO_DRIVE_OVERHEAT": 1.0,
        "SPINDLE_BEARING_WEAR": 0.6,
        "HYDRAULIC_PUMP_WEAR": 0.4,
        "ELECTRICAL_TRIP": 0.4,
    },
    "vibration": {
        "SPINDLE_BEARING_WEAR": 1.0,
        "HYDRAULIC_PUMP_WEAR": 0.8,
        "COOLANT_PUMP_FAILURE": 0.5,
    },
}
SIGNAL_ALIASES = {
    "vibration_rms": "vibration",
    "vibration_trend": "vibration",
    "spindle_load": "drive_load",
    "spindle_load_pct": "drive_load",
    "temperature": "temperature_trend",
}

# ASSUMPTION: sections with a step table are boosted when picking the answer.
STEP_TABLE_BOOST = 1.5
