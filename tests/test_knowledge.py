from __future__ import annotations

import json

from fastapi.testclient import TestClient
import pymupdf

from app import documents, knowledge


def headers(role: str, plant: str | None = None, user: str | None = None) -> dict[str, str]:
    result = {"X-Demo-Role": role, "X-Demo-User": user or f"test-{role.lower().replace('/', '-')}"}
    if plant:
        result["X-Demo-Plant"] = plant
    return result


def configure_repository(monkeypatch, tmp_path, *, fake_index: bool = True) -> None:
    repository = tmp_path / "knowledge"
    monkeypatch.setattr(knowledge, "REPOSITORY_DIR", repository)
    monkeypatch.setattr(knowledge, "INDEX_DIR", repository / "faiss")
    monkeypatch.setattr(knowledge, "_VECTORSTORE", None)
    monkeypatch.setattr(knowledge, "_EMBEDDINGS", None)
    if fake_index:
        def rebuild_index() -> int:
            knowledge.INDEX_DIR.mkdir(parents=True, exist_ok=True)
            (knowledge.INDEX_DIR / "index.faiss").write_bytes(b"test index")
            return 1

        monkeypatch.setattr(knowledge, "_rebuild_index", rebuild_index)


def upload(client, role: str, *, doc_type: str, doc_id: str, filename: str, content: bytes,
           plant: str | None = None, user: str | None = None):
    return client.post(
        "/api/knowledge/documents",
        data={
            "doc_type": doc_type,
            "doc_id": doc_id,
            "version": "1.0",
            "title": f"Test {doc_id}",
            "applicable_models": "ALL",
            "approval_date": "2025-01-01",
        },
        files={"file": (filename, content, "application/octet-stream")},
        headers=headers(role, plant, user),
    )


def test_maintenance_sop_requires_ehs_approval_then_itot_ingestion(app_env, monkeypatch, tmp_path):
    from app.main import app

    configure_repository(monkeypatch, tmp_path)
    client = TestClient(app)
    content = b"1. Verify the machine is isolated.\n2. Record the maintenance check."

    assert upload(client, "Technician", doc_type="maintenance_sop", doc_id="SOP-TEST-901",
                  filename="sop.txt", content=content, plant="P2").status_code == 403
    response = upload(client, "Maintenance Manager", doc_type="maintenance_sop", doc_id="SOP-TEST-901",
                      filename="sop.txt", content=content, plant="P2")
    assert response.status_code == 201, response.text
    document_id = response.json()["document"]["id"]
    assert response.json()["document"]["required_approver"] == "EHS Approver"
    assert response.json()["document"]["required_ingester"] == "IT/OT Admin"

    assert client.post(f"/api/knowledge/documents/{document_id}/decision",
                       json={"decision": "APPROVED"}, headers=headers("Maintenance Manager", "P2")).status_code == 403
    approved = client.post(f"/api/knowledge/documents/{document_id}/decision",
                           json={"decision": "APPROVED"}, headers=headers("EHS Approver"))
    assert approved.status_code == 200, approved.text
    assert client.post(f"/api/knowledge/documents/{document_id}/ingest",
                       headers=headers("EHS Approver")).status_code == 403

    ingested = client.post(f"/api/knowledge/documents/{document_id}/ingest",
                           headers=headers("IT/OT Admin"))
    assert ingested.status_code == 200, ingested.text
    assert ingested.json()["document"]["ingestion_status"] == "INDEXED"
    dynamic_doc = next(d for d in documents.load(force=True) if d.doc_id == "SOP-TEST-901")
    assert dynamic_doc.doc_type == "SOP" and dynamic_doc.indexed and dynamic_doc.chunks
    assert "Verify the machine is isolated." in dynamic_doc.chunks[0].text


def test_repair_log_rejection_requires_comment_and_prevents_ingestion(app_env, monkeypatch, tmp_path):
    from app.main import app

    configure_repository(monkeypatch, tmp_path)
    client = TestClient(app)
    response = upload(client, "Technician", doc_type="repair_log", doc_id="REPAIR-TEST-902",
                      filename="repair.txt", content=b"Pump seal replaced after inspection.", plant="P2",
                      user="tech.p2a")
    assert response.status_code == 201, response.text
    document_id = response.json()["document"]["id"]
    assert response.json()["document"]["plant"] == "P2"
    assert client.post(f"/api/knowledge/documents/{document_id}/decision",
                       json={"decision": "REJECTED"}, headers=headers("Maintenance Manager", "P2")).status_code == 422
    rejected = client.post(f"/api/knowledge/documents/{document_id}/decision",
                           json={"decision": "REJECTED", "comment": "Repair record is incomplete."},
                           headers=headers("Maintenance Manager", "P2"))
    assert rejected.status_code == 200 and rejected.json()["document"]["status"] == "REJECTED"
    assert client.post(f"/api/knowledge/documents/{document_id}/ingest",
                       headers=headers("IT/OT Admin")).status_code == 409


def test_agent_configuration_requires_product_owner_approval_before_activation(app_env, monkeypatch, tmp_path):
    from app.main import app

    configure_repository(monkeypatch, tmp_path, fake_index=False)
    client = TestClient(app)
    config = json.dumps({"retrieval_k": 3, "response_style": "detailed", "prompt_addendum": "Prefer short headings."}).encode()
    response = upload(client, "Agent Manager", doc_type="agent_configuration", doc_id="AGENT-CONFIG-903",
                      filename="config.json", content=config)
    assert response.status_code == 201, response.text
    document_id = response.json()["document"]["id"]
    assert client.post(f"/api/knowledge/documents/{document_id}/decision",
                       json={"decision": "APPROVED"}, headers=headers("Agent Manager")).status_code == 403
    approved = client.post(f"/api/knowledge/documents/{document_id}/decision",
                           json={"decision": "APPROVED"}, headers=headers("Product Owner"))
    assert approved.status_code == 200, approved.text
    assert client.post(f"/api/knowledge/documents/{document_id}/ingest",
                       headers=headers("Product Owner")).status_code == 403
    ingested = client.post(f"/api/knowledge/documents/{document_id}/ingest",
                           headers=headers("Agent Manager"))
    assert ingested.status_code == 200, ingested.text
    assert knowledge.active_configuration()["retrieval_k"] == 3
    assert knowledge.active_configuration()["response_style"] == "detailed"


def test_upload_rejects_bad_file_type_and_non_numeric_version(app_env, monkeypatch, tmp_path):
    from app.main import app

    configure_repository(monkeypatch, tmp_path)
    client = TestClient(app)
    bad_pdf = upload(client, "Maintenance Manager", doc_type="oem_manual", doc_id="MAN-TEST-904",
                     filename="manual.pdf", content=b"not a PDF", plant="P2")
    assert bad_pdf.status_code == 415
    bad_version = client.post(
        "/api/knowledge/documents",
        data={
            "doc_type": "oem_manual", "doc_id": "MAN-TEST-905", "version": "v1",
            "title": "Bad version", "applicable_models": "ALL", "approval_date": "2025-01-01",
        },
        files={"file": ("manual.txt", b"Manual content.", "text/plain")},
        headers=headers("Maintenance Manager", "P2"),
    )
    assert bad_version.status_code == 422


def test_scanned_pdf_reports_missing_tesseract(app_env, monkeypatch):
    pdf = pymupdf.open()
    pdf.new_page()
    payload = pdf.tobytes()
    pdf.close()
    monkeypatch.setattr(knowledge.shutil, "which", lambda _name: None)

    try:
        knowledge._extract_text(payload, ".pdf", is_configuration=False)
    except knowledge.KnowledgeError as exc:
        assert exc.status_code == 503
        assert "Tesseract executable is unavailable" in exc.detail
    else:
        raise AssertionError("A scanned PDF must not be ingested without OCR.")
