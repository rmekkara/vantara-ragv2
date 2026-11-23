"""Test fixtures. Integration tests run the UNMODIFIED instructor mock API in a
subprocess on a private port, so adapters are exercised against real behaviour."""
from __future__ import annotations

import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
os.environ["RUN_BACKGROUND"] = "0"

PORT = 8765
KEY = "test-key"


def _free(port: int) -> bool:
    with socket.socket() as s:
        return s.connect_ex(("127.0.0.1", port)) != 0


@pytest.fixture(scope="session")
def mock_api():
    if not _free(PORT):
        pytest.skip(f"port {PORT} busy")
    env = {**os.environ, "API_KEY": KEY}
    p = subprocess.Popen([sys.executable, "-m", "uvicorn", "main:app", "--port", str(PORT), "--log-level", "warning"],
                         cwd=ROOT / "provided" / "mock_api", env=env)
    base = f"http://127.0.0.1:{PORT}"
    for _ in range(120):
        try:
            if httpx.get(base + "/health", timeout=1).status_code == 200:
                break
        except httpx.HTTPError:
            time.sleep(0.5)
    else:
        p.kill()
        pytest.fail("mock API did not start")
    yield base
    p.terminate()
    p.wait(10)


@pytest.fixture()
def app_env(mock_api, tmp_path):
    """Fresh app DB + client wired to the test mock API + clean mock state."""
    from app import db, faults, runtime
    from app.adapters.enterprise import base, historian

    db.init(str(tmp_path / "app.db"))
    db.update_settings({"read_retries": 1, "retry_backoff_base_s": 0.01, "http_timeout_s": 5.0})
    base.set_client(base.MockApiClient(mock_api, KEY))
    historian._CACHE["machines"] = None
    httpx.post(mock_api + "/admin/reset", headers={"X-API-Key": KEY})
    faults.reset()
    runtime.set_sync(True)
    yield mock_api
    httpx.post(mock_api + "/admin/reset", headers={"X-API-Key": KEY})


def set_clock(base: str, iso: str) -> None:
    httpx.post(base + "/admin/clock", json={"sim_clock": iso}, headers={"X-API-Key": KEY})


def set_chaos(base: str, body: dict) -> None:
    httpx.post(base + "/admin/chaos", json=body, headers={"X-API-Key": KEY})
