from __future__ import annotations

from types import SimpleNamespace

from fastapi.testclient import TestClient

from app import speech_technician


def test_local_transcription_uses_selected_language_and_returns_text(monkeypatch):
    observed = {}

    class FakeWhisperModel:
        def transcribe(self, audio, **kwargs):
            observed["audio"] = audio.read()
            observed["kwargs"] = kwargs
            return iter([SimpleNamespace(text=" Check the filter "), SimpleNamespace(text=" mat. ")]), None

    monkeypatch.setattr(speech_technician, "_MODEL", FakeWhisperModel())

    assert speech_technician.transcribe_audio(b"local audio", "hi") == "Check the filter mat."
    assert observed["audio"] == b"local audio"
    assert observed["kwargs"] == {"language": "hi", "vad_filter": True}


def test_voice_endpoint_passes_local_transcript_to_technician(app_env, monkeypatch):
    from app.api import operations
    from app.main import app

    monkeypatch.setattr(speech_technician, "transcribe_audio", lambda _audio, _language: "Check the filter mat")
    observed = {}

    def fake_ask(machine_id, question, simple, language, user):
        observed.update(machine_id=machine_id, question=question, simple=simple, language=language, user=user)
        return {"answer_type": "ANSWER", "answer": "Check the filter mat.", "sources": []}

    monkeypatch.setattr(operations.technician, "ask", fake_ask)
    response = TestClient(app).post(
        "/api/technician/voice",
        headers={"X-Demo-Role": "Technician", "X-Demo-User": "tech", "X-Demo-Plant": "P1"},
        data={"machine_id": "P1-VMC-04", "simple": "false", "language": "en"},
        files={"audio": ("voice-command.webm", b"audio bytes", "audio/webm")},
    )

    assert response.status_code == 200
    assert response.json()["transcript"] == "Check the filter mat"
    assert observed == {
        "machine_id": "P1-VMC-04",
        "question": "Check the filter mat",
        "simple": False,
        "language": "en",
        "user": "tech (Technician)",
    }


def test_transcribe_endpoint_returns_text_without_searching(app_env, monkeypatch):
    from app.api import operations
    from app.main import app

    monkeypatch.setattr(speech_technician, "transcribe_audio", lambda _audio, _language: "How do I replace the hydraulic pump?")

    def fail_if_searched(*_args, **_kwargs):
        raise AssertionError("transcription should not start a search")

    monkeypatch.setattr(operations.technician, "ask", fail_if_searched)
    response = TestClient(app).post(
        "/api/technician/transcribe",
        headers={"X-Demo-Role": "Technician", "X-Demo-User": "tech", "X-Demo-Plant": "P1"},
        data={"machine_id": "P1-VMC-04", "language": "en"},
        files={"audio": ("voice-command.webm", b"audio bytes", "audio/webm")},
    )

    assert response.status_code == 200
    assert response.json() == {"transcript": "How do I replace the hydraulic pump?"}


def test_voice_endpoint_rejects_empty_recording(app_env, monkeypatch):
    from app.main import app

    monkeypatch.setattr(speech_technician, "transcribe_audio", lambda _audio, _language: "")
    response = TestClient(app).post(
        "/api/technician/voice",
        headers={"X-Demo-Role": "Technician", "X-Demo-User": "tech", "X-Demo-Plant": "P1"},
        data={"machine_id": "P1-VMC-04"},
        files={"audio": ("voice-command.webm", b"", "audio/webm")},
    )

    assert response.status_code == 422
    assert response.json()["detail"] == "Voice recording is empty"


def test_voice_endpoint_enforces_recording_size_limit(app_env, monkeypatch):
    from app.api import operations
    from app.main import app

    monkeypatch.setattr(operations, "MAX_VOICE_AUDIO_BYTES", 3)
    response = TestClient(app).post(
        "/api/technician/voice",
        headers={"X-Demo-Role": "Technician", "X-Demo-User": "tech", "X-Demo-Plant": "P1"},
        data={"machine_id": "P1-VMC-04"},
        files={"audio": ("voice-command.webm", b"four", "audio/webm")},
    )

    assert response.status_code == 413
    assert response.json()["detail"] == "Voice recording exceeds the 20 MB limit"
