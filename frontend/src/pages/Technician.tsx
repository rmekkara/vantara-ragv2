import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, BookOpen, Ban, FileWarning, HelpCircle, Languages, RefreshCw, Wrench } from "../components/icons";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, useApi } from "../api";
import { Segmented } from "../components/controls";
import MachinePicker, { useScopedMachine } from "../components/MachinePicker";
import { Badge, Notice, PageHead, Stub } from "../components/ui";
import { dur, ease } from "../design/motion";

const EXAMPLES = ["How do I replace the spindle bearing?", "AL-410 drive overtemp alarm — what checks can I do?", "How do I replace the hydraulic pump?",
  "How do I replace the servo drive inside the cabinet?", "How do I clean the central coolant pit?", "Heater band replacement steps"];
const TYPE: Record<string, [string, any]> = { ANSWER: ["ok", BookOpen], REFUSED: ["bad", Ban], NO_VALID_SOP: ["bad", FileWarning], NO_ANSWER: ["warn", HelpCircle], UNAVAILABLE: ["warn", HelpCircle], ERROR: ["bad", HelpCircle] };

export default function Technician() {
  const [sp] = useSearchParams();
  const [machine, setMachine] = useScopedMachine(sp.get("machine"));
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"simple" | "full">("simple");
  const [lang, setLang] = useState<"en" | "hi">("en");
  const [log, setLog] = useState<{ id: number; q: string; m: string; r: any }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: rag } = useApi<any>("/api/rag/status");

  async function ask(question: string) {
    if (!question.trim() || busy) return;
    if (!machine) { setErr("Choose a machine first."); return; }
    setBusy(true); setErr(null);
    try {
      const r = await api<any>("/api/technician/ask", { method: "POST", body: { machine_id: machine, question, simple: mode === "simple", language: lang } });
      setLog((l) => [{ id: Date.now(), q: question, m: machine, r }, ...l]);
      setQ("");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <>
      <PageHead title="Technician Assistant" sub={<>Answers only from the current approved SOP for this machine's model, always with the source. Read-only.{" "}
        {rag?.r3?.llm_technician?.enabled
          ? <Badge s={`LangGraph + FAISS · ${rag.r3.llm_technician.llm_model ?? "load a model in LM Studio"}`}
              t={rag.r3.llm_technician.index_ready && rag.r3.llm_technician.server_available ? "ok" : "warn"} raw />
          : rag?.active_adapter === "R3-rag"
            ? <Badge s={`R3 retrieval · ${rag.r3.rag_version}`} t="ok" raw />
            : <Stub label="Stub retrieval · R3 not loaded" />}</>} />
      <div className="panel">
        <div className="filters" style={{ marginBottom: 12 }}>
          <MachinePicker value={machine} onChange={setMachine} />
          <Segmented label="Answer style" value={mode} onChange={setMode} options={[["simple", "Short & simple"], ["full", "Full"]]} />
          <Segmented label="Language" value={lang} onChange={setLang} options={[["en", "English"], ["hi", "हिन्दी / bilingual"]]} />
        </div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); ask(q); }} style={{ flexWrap: "nowrap" }}>
          <div style={{ position: "relative", flex: 1 }}>
            <Wrench size={15} style={{ position: "absolute", left: 12, top: 10, color: "var(--label-3)" }} />
            <input style={{ width: "100%", height: 36, paddingLeft: 36, borderRadius: 18 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about a procedure for this machine…" aria-label="Question" />
          </div>
          <button className="primary icon-only" style={{ height: 36, width: 36, borderRadius: 18 }} disabled={busy || !q.trim()} aria-label="Ask">
            {busy ? <RefreshCw size={15} className="spin" /> : <ArrowUp size={16} />}
          </button>
        </form>
        <div className="row" style={{ marginTop: 10 }}>{EXAMPLES.map((x) => <button key={x} style={{ height: 32, fontSize: 13 }} disabled={busy} onClick={() => ask(x)}>{x}</button>)}</div>
      </div>
      <Notice tone="bad" show={!!err}>{err}</Notice>
      <div style={{ marginTop: 16 }}>
        <AnimatePresence initial={false}>
          {log.map(({ id, q, m, r }) => {
            const [t, Icon] = TYPE[r.answer_type] ?? ["info", HelpCircle];
            return (
              <motion.div key={id} layout initial={{ opacity: 0, y: -8, scale: 0.99 }} animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: dur.base, ease: ease.out } }}
                exit={{ opacity: 0 }} className="panel" style={{ marginBottom: 16, animation: "none" }}>
                <div className="phead">
                  <h2><span className="icon-chip" style={{ ["--c" as any]: `var(--${t === "ok" ? "green" : t === "bad" ? "red" : "orange"})` }}><Icon size={15} /></span>{q}</h2>
                  <span className="row"><span className="id small muted">{m}</span><span className={`badge b-${t}`}>{r.answer_type.replace(/_/g, " ").toLowerCase()}</span></span>
                </div>
                {r.answer && (r.answer_type === "ANSWER" ? <div style={{ fontWeight: 500 }}>{r.answer}</div> : <div className={`notice ${t}`}><Icon size={16} /><div>{r.answer}</div></div>)}
                {r.quote && <blockquote style={{ margin: "10px 0 0", padding: "8px 14px", borderLeft: "3px solid var(--green)", background: "var(--surface-2)", borderRadius: 8 }}>{r.quote}</blockquote>}
                {r.detail && <div className="small muted" style={{ marginTop: 8 }}>{r.detail}</div>}
                {r.steps?.length > 0 &&<ol className="steps">{r.steps.map((s: string, j: number) => <li key={j} style={{ animationDelay: `${j * 30}ms` }}>{s}</li>)}</ol>}
                {r.sources?.map((s: any) => <div key={s.doc_id} className="row small" style={{ marginTop: 10 }}><BookOpen size={14} color="var(--green)" /> <b className="id">{s.doc_id} v{s.version}</b> <span className="muted">{s.section} · approved {s.approval_date}</span></div>)}
                {r.eligibility && <div className="small muted" style={{ marginTop: 8 }}>{r.eligibility.map((c: any) => <div key={c.version}>{c.doc_id} v{c.version} ({c.status}): {c.checks.filter((x: any) => !x.pass).map((x: any) => x.detail).join("; ")}</div>)}</div>}
                {r.notes?.map((n: string) => <div key={n} className="row small muted" style={{ marginTop: 6 }}><Languages size={13} /> {n}</div>)}
                <div className="id small muted" style={{ marginTop: 8 }}>session {r.session_id}</div>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </>
  );
}
