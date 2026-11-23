"""App-level fault injection for components the instructor chaos switch does
not cover (ML adapter, RAG adapter). Demo / Failure Lab only; always shown
in the active-chaos banner."""
from __future__ import annotations

import threading

_LOCK = threading.Lock()
_FAULTS = {"ml_down": False, "rag_down": False}


def get() -> dict[str, bool]:
    with _LOCK:
        return dict(_FAULTS)


def set(values: dict[str, bool]) -> dict[str, bool]:  # noqa: A001
    with _LOCK:
        for k, v in values.items():
            if k in _FAULTS:
                _FAULTS[k] = bool(v)
        return dict(_FAULTS)


def reset() -> None:
    set({k: False for k in _FAULTS})
