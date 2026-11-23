"""Curveball switch (Failure Lab, Admin only).

ON (default) = the case-brief curveball rules are enforced:
  1. SOPs only if approved within the last 12 months
  2. refuse high-voltage / confined-space steps (workflow + Technician Assistant)
  3. Plant 2 weekend outage handled with the edge fallback + offline queue
OFF = pre-curveball baseline, for before/after comparison only. Because the R3
RAG package has the same rules built into its own filter, OFF also routes
diagnosis and the Technician Assistant to the R4 stub. Every toggle is audited
and OFF is shown in the red failure-injection banner.
"""
from __future__ import annotations

from . import db

RULES = [
    "SOP versioning: only SOPs approved in the last 12 months",
    "Refuse high-voltage and confined-space steps",
    "Plant 2 weekend outage: edge fallback and offline queue",
]


def enabled() -> bool:
    try:
        return bool(db.setting("curveball_enabled"))
    except Exception:  # settings unavailable -> fail safe: rules on
        return True
