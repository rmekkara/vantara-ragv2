import { FormEvent, useEffect, useState } from "react";
import { api, downloadFile, useApi, useIdentity } from "../api";
import { useToast } from "../components/overlays";
import { Badge, CardHead, Empty, Err, PageHead, PageSkeleton, Notice } from "../components/ui";

type DocumentType = {
  id: string;
  label: string;
  uploaders: string[];
  approver: string;
  ingester: string;
  extensions: string[];
  can_upload: boolean;
};

type KnowledgeDocument = {
  id: string;
  doc_id: string;
  version: string;
  title: string;
  type_label: string;
  doc_type: string;
  original_filename: string;
  applicable_models: string;
  approval_date: string;
  uploaded_by: string;
  required_approver: string;
  required_ingester: string;
  status: string;
  approved_by?: string;
  approved_at?: string;
  decision_comment?: string;
  chunk_count: number;
  ingestion_status: string;
  ingested_by?: string;
  ingested_at?: string;
  ingestion_error?: string;
  can_decide: boolean;
  can_ingest: boolean;
};

export default function Knowledge() {
  const identity = useIdentity();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<any>("/api/knowledge");
  const types: DocumentType[] = data?.document_types ?? [];
  const uploadTypes = types.filter((item) => item.can_upload);
  const [docType, setDocType] = useState("");
  const [docId, setDocId] = useState("");
  const [version, setVersion] = useState("1.0");
  const [title, setTitle] = useState("");
  const [models, setModels] = useState("ALL");
  const [approvalDate, setApprovalDate] = useState(new Date().toISOString().slice(0, 10));
  const [file, setFile] = useState<File | null>(null);
  const [comment, setComment] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [queryModel, setQueryModel] = useState("");
  const [results, setResults] = useState<any[] | null>(null);

  useEffect(() => {
    if (uploadTypes.length && !uploadTypes.some((item) => item.id === docType)) setDocType(uploadTypes[0].id);
  }, [data, docType]);

  const selectedType = types.find((item) => item.id === docType);
  const documents: KnowledgeDocument[] = data?.documents ?? [];

  async function submitUpload(event: FormEvent) {
    event.preventDefault();
    if (!file || !docType) return;
    setBusy("upload");
    const body = new FormData();
    body.set("file", file);
    body.set("doc_type", docType);
    body.set("doc_id", docId.trim());
    body.set("version", version.trim());
    body.set("title", title.trim());
    body.set("applicable_models", models.trim());
    body.set("approval_date", approvalDate);
    try {
      await api("/api/knowledge/documents", { method: "POST", body });
      toast({ tone: "ok", title: "Document uploaded", detail: "It is stored and waiting for the designated approver." });
      setDocId("");
      setTitle("");
      setFile(null);
      const input = document.getElementById("knowledge-file") as HTMLInputElement | null;
      if (input) input.value = "";
      reload();
    } catch (e) {
      toast({ tone: "bad", title: "Upload failed", detail: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function decide(item: KnowledgeDocument, decision: "APPROVED" | "REJECTED") {
    const note = comment[item.id] ?? "";
    if (decision === "REJECTED" && !note.trim()) {
      toast({ tone: "bad", title: "Rejection reason required", detail: "Enter a review comment before rejecting." });
      return;
    }
    setBusy(item.id);
    try {
      await api(`/api/knowledge/documents/${item.id}/decision`, {
        method: "POST",
        body: { decision, comment: note },
      });
      toast({ tone: "ok", title: `Document ${decision.toLowerCase()}`, detail: `${item.doc_id} v${item.version}` });
      reload();
    } catch (e) {
      toast({ tone: "bad", title: "Review failed", detail: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  async function ingest(item: KnowledgeDocument) {
    setBusy(item.id);
    try {
      await api(`/api/knowledge/documents/${item.id}/ingest`, { method: "POST", body: {} });
      toast({ tone: "ok", title: "Document indexed", detail: `${item.doc_id} v${item.version}` });
      reload();
    } catch (e) {
      toast({ tone: "bad", title: "Ingestion failed", detail: (e as Error).message });
      reload();
    } finally {
      setBusy(null);
    }
  }

  async function testRetrieval(event: FormEvent) {
    event.preventDefault();
    setBusy("retrieval");
    try {
      const response = await api<any>("/api/knowledge/retrieval-test", {
        method: "POST",
        body: { query, model: queryModel.trim() || null, limit: 5 },
      });
      setResults(response.results);
    } catch (e) {
      toast({ tone: "bad", title: "Retrieval test failed", detail: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHead
        title="Knowledge & RAG"
        sub="Govern documents by role, approve versions, ingest approved content and validate what agents retrieve."
      />
      <Err e={error} />
      {!data && loading ? <PageSkeleton rows={8} /> : (
        <>
          <div className="kpis">
            <div className="kpi"><div className="kpi-top"><label>Vector store</label></div><b>{data?.pipeline?.vector_store ?? "–"}</b><div className="note">{data?.pipeline?.index_ready ? "Index available" : "No managed index yet"}</div></div>
            <div className="kpi"><div className="kpi-top"><label>Approved documents indexed</label></div><b>{data?.pipeline?.indexed_documents ?? 0}</b><div className="note">{data?.pipeline?.indexed_chunks ?? 0} text chunks</div></div>
            <div className={`kpi ${data?.pipeline?.ocr_ready ? "ok" : "warn"}`}><div className="kpi-top"><label>Scanned-PDF OCR</label></div><b>{data?.pipeline?.ocr_ready ? "Ready" : "Not ready"}</b><div className="note">{data?.pipeline?.ocr_ready ? "OCR dependencies and Tesseract are available" : data?.pipeline?.ocr_detail}</div></div>
          </div>

          <div className="grid g2" style={{ marginTop: 16, alignItems: "start" }}>
            <section className="panel tight">
              <CardHead title="Upload a document" />
              {uploadTypes.length ? (
                <form onSubmit={submitUpload} style={{ display: "grid", gap: 10 }}>
                  <label>Document type
                    <select value={docType} onChange={(event) => setDocType(event.target.value)}>
                      {uploadTypes.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                    </select>
                  </label>
                  {selectedType && <div className="small muted">
                    Uploaders: {selectedType.uploaders.join(" / ")} · Approver: {selectedType.approver} · Ingestor: {selectedType.ingester}
                  </div>}
                  {docType === "agent_configuration" && <Notice tone="info">JSON fields: retrieval_k (1–10), response_style (concise, detailed, step_by_step), and optional prompt_addendum from the supported presentation-only choices.</Notice>}
                  <div className="grid g2">
                    <label>Document ID<input required maxLength={64} value={docId} onChange={(event) => setDocId(event.target.value)} placeholder="SOP-VMC-010" /></label>
                    <label>Version<input required maxLength={32} value={version} onChange={(event) => setVersion(event.target.value)} /></label>
                  </div>
                  <label>Title<input required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></label>
                  <div className="grid g2">
                    <label>Applicable models<input required maxLength={300} value={models} onChange={(event) => setModels(event.target.value)} placeholder="ALL or comma-separated models" /></label>
                    <label>Approval date<input required type="date" value={approvalDate} onChange={(event) => setApprovalDate(event.target.value)} /></label>
                  </div>
                  <label>File (max 25 MB; {selectedType?.extensions.join(", ")})
                    <input id="knowledge-file" required type="file" accept={selectedType?.extensions.join(",")} onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
                  </label>
                  <button className="primary" type="submit" disabled={!file || busy === "upload"}>
                    {busy === "upload" ? "Uploading…" : "Upload for approval"}
                  </button>
                </form>
              ) : <Notice tone="info">This role can review or manage documents but cannot upload these document types.</Notice>}
            </section>

            <section className="panel tight">
              <CardHead title="Document governance" />
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Type</th><th>Uploader</th><th>Approver</th><th>RAG manager</th></tr></thead>
                  <tbody>{types.map((item) => (
                    <tr key={item.id}>
                      <td><b>{item.label}</b></td><td className="small">{item.uploaders.join(", ")}</td>
                      <td className="small">{item.approver}</td><td className="small">{item.ingester}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
              <Notice tone="info">Only approved versions can be ingested. Prompt and retrieval configuration remains staged until Product Owner approval and Agent Manager ingestion.</Notice>
            </section>
          </div>

          {data?.can_test_retrieval && (
            <section className="panel tight" style={{ marginTop: 16 }}>
              <CardHead title="Validate retrieval quality" trailing={<span className="small muted">Agent Manager</span>} />
              <form className="row" onSubmit={testRetrieval} style={{ alignItems: "end" }}>
                <label style={{ flex: 1 }}>Test query<input required minLength={2} maxLength={500} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="e.g. spindle bearing inspection" /></label>
                <label>Machine model<input value={queryModel} onChange={(event) => setQueryModel(event.target.value)} placeholder="Optional" /></label>
                <button className="primary" disabled={busy === "retrieval" || query.trim().length < 2}>{busy === "retrieval" ? "Searching…" : "Test retrieval"}</button>
              </form>
              {results && <div className="table-wrap" style={{ marginTop: 12 }}>
                <table><thead><tr><th>Source</th><th>Title / section</th><th>Excerpt</th></tr></thead>
                  <tbody>{results.map((result, index) => <tr key={`${result.doc_id}-${result.version}-${index}`}>
                    <td className="id small">{result.doc_id} v{result.version}<div><Badge s={result.doc_type} /></div></td>
                    <td>{result.title}<div className="small muted">{result.section}</div></td><td className="small">{result.snippet}</td>
                  </tr>)}</tbody>
                </table>
                {!results.length && <div className="small muted" style={{ padding: 8 }}>No approved indexed documents matched this query.</div>}
              </div>}
            </section>
          )}

          <section className="panel tight" style={{ marginTop: 16 }}>
            <CardHead title="Repository & lifecycle" trailing={<span className="small muted">{documents.length} visible version(s)</span>} />
            {documents.length ? <div className="table-wrap">
              <table>
                <thead><tr><th>Document</th><th>Type</th><th>Uploaded</th><th>Approval</th><th>RAG ingestion</th><th>Actions</th></tr></thead>
                <tbody>{documents.map((item) => (
                  <tr key={item.id}>
                    <td><b>{item.title}</b><div className="small id muted">{item.doc_id} v{item.version} · {item.original_filename}</div><div className="small muted">Models: {item.applicable_models}</div></td>
                    <td className="small">{item.type_label}</td>
                    <td className="small">{item.uploaded_by}<div className="muted">{item.approval_date}</div></td>
                    <td><Badge s={item.status} /><div className="small muted">{item.approved_by ?? item.required_approver}</div>
                      {item.decision_comment && <div className="small">{item.decision_comment}</div>}</td>
                    <td><Badge s={item.ingestion_status} /><div className="small muted">{item.chunk_count ? `${item.chunk_count} chunks` : item.required_ingester}</div>
                      {item.ingestion_error && <div className="small" style={{ color: "var(--red)" }}>{item.ingestion_error}</div>}</td>
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <button onClick={() => downloadFile(`/api/knowledge/documents/${item.id}/download`, item.original_filename)
                          .catch((e) => toast({ tone: "bad", title: "Download failed", detail: (e as Error).message }))}>Download</button>
                        {item.can_decide && <>
                          <input aria-label={`Review note for ${item.doc_id}`} maxLength={500} placeholder="Review / rejection note" value={comment[item.id] ?? ""} onChange={(event) => setComment({ ...comment, [item.id]: event.target.value })} />
                          <button className="primary" disabled={busy === item.id} onClick={() => decide(item, "APPROVED")}>Approve</button>
                          <button className="danger" disabled={busy === item.id || !(comment[item.id] ?? "").trim()} onClick={() => decide(item, "REJECTED")}>Reject</button>
                        </>}
                        {item.can_ingest && <button className="primary" disabled={busy === item.id} onClick={() => ingest(item)}>Ingest</button>}
                      </div>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div> : <Empty>No document versions are visible to this role yet.</Empty>}
            <div className="small muted" style={{ marginTop: 10 }}>Persistent server-managed repository and FAISS index · Current user: {identity.user}</div>
          </section>
        </>
      )}
    </>
  );
}
