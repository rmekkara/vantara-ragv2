from dataclasses import replace

from fastapi.testclient import TestClient

from app.api import demo
from app import approvals, db
from app.rules.policy import VIEWS


def headers(role):
    return {"X-Demo-Role": role, "X-Demo-User": "agentmanager"}


def test_agent_manager_login_uses_local_server_password(monkeypatch):
    from app.main import app

    test_password = "test-only-password"
    monkeypatch.setattr(demo, "ENV", replace(demo.ENV, agent_manager_password=test_password))
    client = TestClient(app)

    response = client.post("/api/agent-manager/login", json={"username": "agentmanager", "password": test_password})
    assert response.status_code == 200
    assert response.json() == {"role": "Agent Manager", "user": "agentmanager"}
    assert "password" not in response.json()

    assert client.post("/api/agent-manager/login", json={"username": "other", "password": test_password}).status_code == 401
    assert client.post("/api/agent-manager/login", json={"username": "agentmanager", "password": "wrong"}).status_code == 401

    monkeypatch.setattr(demo, "ENV", replace(demo.ENV, agent_manager_password=""))
    assert client.post("/api/agent-manager/login", json={"username": "agentmanager", "password": test_password}).status_code == 503


def test_agent_manager_has_read_only_governance_access(tmp_path):
    from app.main import app

    db.init(str(tmp_path / "agent-manager.db"))
    client = TestClient(app)
    role_headers = headers("Agent Manager")

    assert {"observability", "audit", "approvals", "settings"}.issubset(VIEWS["Agent Manager"])
    assert client.get("/api/settings", headers=role_headers).status_code == 200
    assert client.get("/api/audit?limit=1", headers=role_headers).status_code == 200
    assert client.get("/api/approvals?status=PENDING", headers=role_headers).status_code == 200
    pending = approvals.request(workflow_id="MW-agent-manager-test", trace_id="trace-test", machine_id="P2-VMC-02",
                                gate="WORK_ORDER_RELEASE", reason="test", impact="test")
    decision = client.post(f"/api/approvals/{pending['approval_id']}/decision", json={"decision": "APPROVED"}, headers=role_headers)
    assert decision.status_code == 403
    assert client.put("/api/settings", json={"stale_feed_hours": 4}, headers=role_headers).status_code == 403
    assert client.post("/api/demo/curveball", json={"enabled": True}, headers=role_headers).status_code == 403
    assert client.post("/api/workflows", json={"machine_id": "P2-VMC-02"}, headers=role_headers).status_code == 403
