import { AnimatePresence, motion } from "framer-motion";
import { ArrowUp, BookOpen, Ban, FileWarning, HelpCircle, Languages, Microphone, MicrophoneOff, RefreshCw, VolumeMute, VolumeUp, Wrench } from "../components/icons";
import { useEffect, useRef, useState } from "react";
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
  const [recording, setRecording] = useState(false);
  const [queryPhase, setQueryPhase] = useState<"transcribing" | "searching" | null>(null);
  const [heardQuestion, setHeardQuestion] = useState("");
  const [searchNotice, setSearchNotice] = useState("");
  const [spokenAnswers, setSpokenAnswers] = useState(true);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const activeRequestRef = useRef<AbortController | null>(null);
  const { data: rag } = useApi<any>("/api/rag/status");

  useEffect(() => () => {
    if (recordingTimerRef.current !== null) window.clearTimeout(recordingTimerRef.current);
    activeRequestRef.current?.abort();
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    window.speechSynthesis?.cancel();
  }, []);

  useEffect(() => {
    if (!spokenAnswers) window.speechSynthesis?.cancel();
  }, [spokenAnswers]);

  function speakAnswer(result: any, language: string) {
    if (!spokenAnswers || result.answer_type !== "ANSWER" || !("speechSynthesis" in window)) return;
    const text = [result.answer, result.quote, ...(result.steps ?? [])].filter(Boolean).join(" ");
    if (!text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language === "hi" ? "hi-IN" : "en-US";
    window.speechSynthesis.speak(utterance);
  }

  function finishRequest(request: AbortController) {
    if (activeRequestRef.current !== request) return;
    activeRequestRef.current = null;
    setBusy(false);
    setQueryPhase(null);
  }

  async function search(question: string, request: AbortController, keepTranscript = false) {
    setQueryPhase("searching");
    try {
      const r = await api<any>("/api/technician/ask", {
        method: "POST",
        body: { machine_id: machine, question, simple: mode === "simple", language: lang },
        signal: request.signal,
      });
      setLog((l) => [{ id: Date.now(), q: question, m: machine, r }, ...l]);
      speakAnswer(r, lang);
      if (!keepTranscript) setQ("");
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) setErr((e as Error).message);
    } finally {
      finishRequest(request);
    }
  }

  async function ask(question: string) {
    if (!question.trim() || busy || recording) return;
    if (!machine) { setErr("Choose a machine first."); return; }
    const request = new AbortController();
    activeRequestRef.current = request;
    setBusy(true); setErr(null); setSearchNotice(""); setHeardQuestion("");
    await search(question, request);
  }

  async function askVoice(audio: Blob) {
    if (!machine || busy) return;
    const request = new AbortController();
    activeRequestRef.current = request;
    setBusy(true); setQueryPhase("transcribing"); setErr(null); setSearchNotice(""); setHeardQuestion("");
    try {
      const body = new FormData();
      body.append("machine_id", machine);
      body.append("language", lang);
      body.append("audio", audio, "voice-command.webm");
      const result = await api<{ transcript: string }>("/api/technician/transcribe", {
        method: "POST",
        body,
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      const transcript = result.transcript.trim();
      if (!transcript) throw new Error("No words were recognized. Try recording your question again.");
      setQ(transcript);
      setHeardQuestion(transcript);
      setSearchNotice("");
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
      if (!request.signal.aborted) await search(transcript, request, true);
    } catch (e) {
      if (!(e instanceof Error && e.name === "AbortError")) setErr((e as Error).message);
      finishRequest(request);
    } finally {
      finishRequest(request);
    }
  }

  function stopSearch() {
    const request = activeRequestRef.current;
    if (!request) return;
    request.abort();
    activeRequestRef.current = null;
    setBusy(false);
    setQueryPhase(null);
    setSearchNotice(queryPhase === "transcribing"
      ? "Voice transcription stopped."
      : "Search stopped. Edit the question above and ask again.");
  }

  async function toggleRecording() {
    if (recording) {
      recorderRef.current?.stop();
      setRecording(false);
      return;
    }
    if (busy) return;
    if (!machine) { setErr("Choose a machine first."); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setErr("Voice recording is not supported by this browser.");
      return;
    }
    setErr(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        recorder.onstop = null;
        stream.getTracks().forEach((track) => track.stop());
        recorderRef.current = null;
        streamRef.current = null;
        setRecording(false);
        setErr("Microphone recording failed. Check the browser's microphone permission and try again.");
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        if (recordingTimerRef.current !== null) window.clearTimeout(recordingTimerRef.current);
        recordingTimerRef.current = null;
        const audio = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        chunksRef.current = [];
        if (audio.size) void askVoice(audio);
        else setErr("No audio was recorded. Try speaking closer to the microphone.");
      };
      recorder.start(250);
      setRecording(true);
      recordingTimerRef.current = window.setTimeout(() => {
        if (recorder.state === "recording") {
          recorder.stop();
          setRecording(false);
        }
      }, 60_000);
    } catch (e) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setErr((e as Error).message || "Microphone permission was denied.");
    }
  }

  return (
    <>
      <PageHead title="Technician Assistant" sub={<>Uses approved, machine-matched SOPs and managed knowledge; procedures are provided only from eligible SOPs. Always cites sources. Read-only.{" "}
        {rag?.r3?.llm_technician?.enabled
        ? <Badge s={`LangGraph + FAISS · ${rag.r3.llm_technician.llm_model ?? `${rag.r3.llm_technician.provider} unavailable`}`}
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
          <button type="button" className="icon-only" style={{ height: 36, width: 36, borderRadius: 18 }}
            disabled={busy && !recording} onClick={toggleRecording} aria-label={recording ? "Stop voice recording" : "Start voice query"}
            title={recording ? "Stop and send voice query" : "Record a voice query"}>
            {recording ? <MicrophoneOff size={16} /> : <Microphone size={16} />}
          </button>
          <button className="primary icon-only" style={{ height: 36, width: 36, borderRadius: 18 }} disabled={busy || recording || !q.trim()} aria-label="Ask">
            {busy ? <RefreshCw size={15} className="spin" /> : <ArrowUp size={16} />}
          </button>
        </form>
        <div className="row" style={{ marginTop: 10, justifyContent: "space-between" }}>
          <span className="small muted" role="status" aria-live="polite">
            {recording
              ? "Recording… select the microphone again to send (60-second limit)."
              : queryPhase === "transcribing"
                ? "Transcribing your speech locally…"
                : queryPhase === "searching"
                  ? <>{heardQuestion ? <>You said: “{heardQuestion}” · </> : <>Searching for “{q}” · </>}Searching approved SOPs for answers…</>
                  : searchNotice || (heardQuestion ? <>Recognized text: “{heardQuestion}”</> : "Voice input is transcribed locally with Whisper.")}
          </span>
          {busy && <button type="button" style={{ height: 32 }} onClick={stopSearch}>
            {queryPhase === "transcribing" ? "Cancel voice request" : "Stop search"}
          </button>}
          <button type="button" style={{ height: 32 }} aria-pressed={spokenAnswers} onClick={() => setSpokenAnswers((enabled) => !enabled)}>
            {spokenAnswers ? <VolumeUp size={14} /> : <VolumeMute size={14} />}
            {spokenAnswers ? " Spoken replies on" : " Spoken replies off"}
          </button>
        </div>
        <div className="row" style={{ marginTop: 10 }}>{EXAMPLES.map((x) => <button key={x} style={{ height: 32, fontSize: 13 }} disabled={busy || recording} onClick={() => ask(x)}>{x}</button>)}</div>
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
