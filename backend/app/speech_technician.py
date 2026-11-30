"""Local Whisper transcription for Technician Assistant voice queries."""
from __future__ import annotations

import os
import threading
from io import BytesIO
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from faster_whisper import WhisperModel

MODEL_NAME = os.environ.get("WHISPER_MODEL", "base").strip()

_MODEL: WhisperModel | None = None
_LOCK = threading.Lock()


def _model() -> WhisperModel:
    global _MODEL
    with _LOCK:
        if _MODEL is None:
            from faster_whisper import WhisperModel as FasterWhisperModel

            _MODEL = FasterWhisperModel(MODEL_NAME, device="cpu", compute_type="int8")
        return _MODEL


def transcribe_audio(audio: bytes, language: str) -> str:
    if not audio:
        return ""
    segments, _ = _model().transcribe(
        BytesIO(audio),
        language=language if language in {"en", "hi"} else None,
        vad_filter=True,
    )
    return " ".join(segment.text.strip() for segment in segments if segment.text.strip()).strip()
