import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import MachinePicker from "../components/MachinePicker";
import { Badge, Err, Stub } from "../components/ui";

const EXAMPLES = ["How do I replace the spindle bearing?", "AL-410 drive overtemp alarm - what checks can I do?", "How do I replace the hydraulic pump?",
  "How do I replace the servo drive inside the cabinet?", "How do I clean the central coolant pit?", "Heater band replacement steps"];

export default function Technician() {
  const [sp] = useSearchParams();
  const [machine, setMachine] = useState(sp.get("machine") || "P1-VMC-04");
  const [q, setQ] = useState("");
  const [simple, setSimple] = useState(true);
  const [lang, setLang] = useState("en");
  const [log, setLog] = useState<{ q: string; m: string; r: any }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function ask(question: string) {
    if (!question.trim()) return;
    setBusy(true); setErr(null);
    try {
      const r = await api<any>("/api/technician/ask", { method: "POST", body: { machine_id: machine, question, simple, language: lang } });
      setLog((l) => [{ q: question, m: machine, r }, ...l]);
      setQ("");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <>
      <div className="page-head">
        <h1>Technician Assistant</h1>
        <span className="sub">Answers only from the current approved SOP for this machine's model. Always shows the source. Read-only.</span>
        <Stub label="STUB retrieval (R3 RAG pending)" />
      </div>
      <div className="panel">
        <div className="filters">
          <label>Machine <MachinePicker value={machine} onChange={setMachine} /></label>
          <label><input type="checkbox" checked={simple} onChange={(e) => setSimple(e.target.checked)} /> Short / simple</label>
          <label>Language <select value={lang} onChange={(e) => setLang(e.target.value)}><option value="en">English</option><option value="hi">Hindi / bilingual</option></select></label>
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
          <input style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about a procedure for this machine…" />
          <button className="primary" disabled={busy}>Ask</button>
        </form>
        <div className="row small" style={{ marginTop: 6 }}>{EXAMPLES.map((x) => <button key={x} style={{ fontSize: 11 }} onClick={() => ask(x)}>{x}</button>)}</div>
      </div>
      <Err e={err} />
      {log.map(({ q, m, r }, i) => (
        <div className="panel" key={i}>
          <div className="phead"><div><span className="muted small">{m} · </span><b>{q}</b></div><Badge s={r.answer_type} /></div>
          {r.answer && <div className={r.answer_type === "ANSWER" ? "" : `notice ${r.answer_type === "REFUSED" || r.answer_type === "NO_VALID_SOP" ? "bad" : "warn"}`}>{r.answer}</div>}
          {r.steps?.length > 0 && <ol className="steps">{r.steps.map((s: string, j: number) => <li key={j}>{s}</li>)}</ol>}
          {r.sources?.map((s: any) => <div key={s.doc_id} className="small" style={{ marginTop: 6 }}>Source: <b className="mono">{s.doc_id} v{s.version}</b> · {s.section} · approved {s.approval_date}</div>)}
          {r.eligibility && <div className="small" style={{ marginTop: 6 }}>{r.eligibility.map((c: any) => <div key={c.version}>{c.doc_id} v{c.version} ({c.status}): {c.checks.filter((x: any) => !x.pass).map((x: any) => x.detail).join("; ")}</div>)}</div>}
          {r.notes?.map((n: string) => <div key={n} className="small muted">{n}</div>)}
          <div className="small muted mono">session {r.session_id}</div>
        </div>
      ))}
    </>
  );
}
