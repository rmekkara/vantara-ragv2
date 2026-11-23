// Evidence console: three views over the R3 runtime. State lives in the URL hash.

const IST = "+05:30";
const STATUS = {
  OK: ["Eligible SOP found", "ok", "i-check"],
  NO_VALID_SOP: ["No valid SOP, guidance withheld", "stop", "i-alert"],
  NO_RESULT: ["Nothing found for this model", "stop", "i-alert"],
  LOW_CONFIDENCE: ["Low confidence, needs human review", "stop", "i-alert"],
  ESCALATE_RESTRICTED: ["Restricted work, escalate to EHS", "stop", "i-stop"],
  ERROR: ["Service error", "stop", "i-alert"],
};
const EXAMPLES = [
  "how do I replace the spindle bearing",
  "how do I replace the hydraulic pump",
  "how do I clean the central coolant pit",
];

const view = document.getElementById("view");
const machineSelect = document.getElementById("machine");
const asofInput = document.getElementById("asof");
const modelOutput = document.getElementById("model");
let meta = null;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, "");
    else if (value !== false && value != null) node.setAttribute(key, value);
  }
  for (const child of children.flat()) if (child != null) node.append(child);
  return node;
}

function icon(id) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", `#${id}`);
  svg.append(use);
  return svg;
}

function readState() {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const params = new URLSearchParams(query);
  return { tab: path || "diagnose", params };
}

function writeParams(changes) {
  const { tab, params } = readState();
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value); else params.delete(key);
  }
  history.replaceState(null, "", `#/${tab}?${params}`);
}

const currentModel = () => meta.machines.find((m) => m.id === machineSelect.value)?.model ?? "";
const asOfIso = () => `${asofInput.value}:00${IST}`;

async function call(path, body) {
  const response = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "request failed");
  return data;
}

const humanize = (code) => code ? code.charAt(0) + code.slice(1).toLowerCase().replaceAll("_", " ") : "None";

function statusLine(status) {
  const [text, tone, symbol] = STATUS[status] ?? STATUS.ERROR;
  return el("p", { class: `status status--${tone}` }, icon(symbol), text);
}

function skeleton() {
  return el("div", { class: "skeleton", role: "status", "aria-label": "Loading" }, el("i"), el("i"), el("i"));
}

function errorNotice(error) {
  return el("p", { class: "notice notice--error", role: "alert" }, `${error.message}. Check that the console server is running, then try again.`);
}

function table(caption, heads, rows) {
  return el("div", { class: "table-wrap" }, el("table", {},
    el("caption", {}, caption),
    el("thead", {}, el("tr", {}, heads.map((h) => el("th", { scope: "col" }, h)))),
    el("tbody", {}, rows.map((row) => el("tr", { class: row.className }, row.cells.map((cell, i) => el("td", { class: row.mono?.includes(i) ? "mono" : "" }, cell)))))));
}

function confidenceMeter(confidence) {
  const on = Math.round(confidence * 50);
  return el("div", { class: "meter", role: "img", "aria-label": `Confidence ${Math.round(confidence * 100)} percent` },
    Array.from({ length: 50 }, (_, i) => el("i", i < on ? { "data-on": "" } : {})));
}

function renderDiagnosis(result) {
  const parts = [];
  parts.push(el("div", { class: "head" },
    el("div", { class: "figure" }, el("span", { class: "label" }, "Likely failure mode"), el("h2", {}, humanize(result.failure_mode))),
    el("div", { class: "figure" }, el("span", { class: "label" }, "Confidence"), el("strong", {}, `${Math.round(result.confidence * 100)}%`))));
  parts.push(confidenceMeter(result.confidence));
  parts.push(statusLine(result.status));
  if (result.explanation) parts.push(el("p", {}, result.explanation));
  if (result.recommended_action) {
    const sop = result.sop ? `${result.sop.doc_id} v${result.sop.version}, approved ${result.sop.approval_date}` : "No SOP cited";
    parts.push(el("section", { class: "cut panel graphite", "aria-label": "Recommended action" },
      el("span", { class: "label" }, `Recommended action. ${sop}`),
      el("p", { class: "quote" }, result.recommended_action)));
  }
  if (result.required_parts.length) {
    parts.push(table("Parts for this failure mode", ["Part number"], result.required_parts.map((p) => ({ cells: [p], mono: [0] }))));
  }
  if (result.citations.length) {
    parts.push(table("Citations", ["Document", "Section", "Page"], result.citations.map((c) => ({ cells: [c.doc_id, c.section, String(c.page)], mono: [0] }))));
  }
  if (result.excluded_sops.length) {
    parts.push(table(`Rejected by the filter (${result.eligible_sop_count} eligible sections matched)`, ["SOP and reason"], result.excluded_sops.map((s) => ({ cells: [s] }))));
  }
  return el("div", { class: "stack" }, parts);
}

function renderDiagnose() {
  const { params } = readState();
  const chosen = new Set((params.get("signals") ?? "").split(",").filter(Boolean));
  const out = el("div", { class: "stack", "aria-live": "polite" },
    el("p", { class: "notice" }, "Pick the signals the ML scorer raised and run. The result names the SOP section it comes from, or says why none qualifies."));
  const help = el("p", { class: "help", id: "signal-help" });
  const run = el("button", { type: "submit", class: "key key--primary" }, "Run diagnosis");
  const form = el("form", { class: "cut panel", onsubmit: async (event) => {
    event.preventDefault();
    const signals = [...form.querySelectorAll("input[name=signal]:checked")].map((i) => i.value);
    writeParams({ signals: signals.join(",") });
    if (!signals.length) { help.textContent = "Pick at least one signal."; return; }
    help.textContent = "";
    run.disabled = true;
    out.replaceChildren(skeleton());
    try {
      const result = await call("/api/diagnose", {
        machine_id: machineSelect.value, machine_model: currentModel(), as_of_time: asOfIso(),
        anomaly_context: { risk: form.elements.risk.value, main_signals: signals },
      });
      out.replaceChildren(renderDiagnosis(result));
    } catch (error) { out.replaceChildren(errorNotice(error)); }
    run.disabled = false;
  } },
    el("fieldset", { style: "border:0;padding:0;margin:0" },
      el("legend", { class: "label" }, "Signals raised"),
      el("div", { class: "tray" }, meta.signals.map((name) => el("label", { class: "key" },
        el("input", { type: "checkbox", name: "signal", value: name, class: "visually-hidden", checked: chosen.has(name) }), humanize(name))))),
    el("div", { class: "field" }, el("label", { for: "risk" }, "Risk from the scorer"),
      el("select", { id: "risk", name: "risk" }, ["HIGH", "MEDIUM", "LOW"].map((r) => el("option", { value: r }, humanize(r))))),
    help, run);
  return el("div", { class: "layout" }, form, out);
}

function renderAsk() {
  const { params } = readState();
  const out = el("div", { class: "stack", "aria-live": "polite" },
    el("p", { class: "notice" }, "Ask a maintenance question for the selected machine. Answers quote an approved SOP and show the source. Restricted work is refused."));
  const input = el("textarea", { id: "question", name: "question", required: true, rows: "3" });
  input.value = params.get("q") ?? "";
  const ask = el("button", { type: "submit", class: "key key--primary" }, "Ask");
  async function submit(question) {
    writeParams({ q: question });
    ask.disabled = true;
    out.replaceChildren(skeleton());
    try {
      const result = await call("/api/ask", { question, machine_model: currentModel(), as_of_time: asOfIso() });
      out.replaceChildren(el("div", { class: "stack" }, statusLine(result.status),
        el("section", { class: "cut panel graphite", "aria-label": "Answer" }, el("p", { class: "quote" }, result.answer)),
        result.citations.length ? table("Source", ["Document", "Section", "Page"], result.citations.map((c) => ({ cells: [c.doc_id, c.section, String(c.page)], mono: [0] }))) : null));
    } catch (error) { out.replaceChildren(errorNotice(error)); }
    ask.disabled = false;
  }
  const form = el("form", { class: "cut panel", onsubmit: (event) => { event.preventDefault(); submit(input.value.trim()); } },
    el("div", { class: "field" }, el("label", { for: "question" }, "Question"), input),
    el("div", { class: "examples" }, EXAMPLES.map((text) => el("button", { type: "button", class: "key", onclick: () => { input.value = text; submit(text); } }, text))),
    ask);
  return el("div", { class: "layout" }, form, out);
}

function verdictText(row) {
  switch (row.verdict) {
    case "USABLE": return row.restricted_sections ? `Usable, ${row.restricted_sections} restricted section${row.restricted_sections > 1 ? "s" : ""} withheld` : "Usable";
    case "EXPIRED": return `Expired on ${row.expiry_date}`;
    case "FUTURE_DATED": return `Not approved until ${row.approval_date}`;
    case "NOT_APPROVED": return "Draft, not approved";
    case "SUPERSEDED": return "Superseded by a newer version";
    case "REGISTER_MISSING": return "Not in the register";
    case "RESTRICTED": return "Restricted work, no steps given";
    case "WRONG_MODEL": return "Other machine model";
    case "NOT_INDEXED": return "Not indexed, scan below the OCR cut-off";
    case "REFERENCE_ONLY": return "Reference only, never a procedure";
    default: return row.verdict;
  }
}

async function renderLedger() {
  const wrap = el("div", { class: "stack" }, skeleton());
  try {
    const rows = await call(`/api/ledger?model=${encodeURIComponent(currentModel())}&as_of=${encodeURIComponent(asOfIso())}`);
    const rank = (r) => (r.verdict === "USABLE" ? 0 : r.verdict === "WRONG_MODEL" ? 2 : 1);
    rows.sort((a, b) => rank(a) - rank(b) || a.doc_id.localeCompare(b.doc_id));
    const usable = rows.filter((r) => r.verdict === "USABLE").length;
    wrap.replaceChildren(
      el("div", { class: "head" }, el("h1", {}, "Which documents can be used"),
        el("p", { class: "status status--ok" }, icon("i-check"), `${usable} of ${rows.length} usable for ${currentModel()}`)),
      el("p", { class: "lead" }, "The same filter the diagnosis runs, applied to every registered document at the chosen date."),
      table("Document ledger", ["Document", "Version", "Approved", "Register status", "Verdict"], rows.map((r) => ({
        className: r.verdict === "USABLE" ? "is-usable" : "",
        cells: [r.doc_id, r.version, r.approval_date ?? "none", r.register_status, verdictText(r)], mono: [0, 1, 2],
      }))));
  } catch (error) { wrap.replaceChildren(errorNotice(error)); }
  return wrap;
}

let renderTicket = 0;

async function render() {
  const ticket = ++renderTicket;
  const { tab } = readState();
  document.querySelectorAll(".tabs a").forEach((a) => a.toggleAttribute("aria-current", a.dataset.tab === tab) || a.removeAttribute("aria-current"));
  document.querySelectorAll(".tabs a[aria-current]").forEach((a) => a.setAttribute("aria-current", "page"));
  modelOutput.textContent = currentModel();
  const builders = { diagnose: renderDiagnose, ask: renderAsk, ledger: renderLedger };
  const node = await (builders[tab] ?? renderDiagnose)();
  // A slower earlier render must not overwrite the view the user moved to.
  if (ticket === renderTicket) view.replaceChildren(node);
}

async function start() {
  try { meta = await call("/api/meta"); } catch (error) { view.replaceChildren(errorNotice(error)); return; }
  const { params } = readState();
  const byModel = Object.groupBy(meta.machines, (m) => m.model);
  for (const [model, machines] of Object.entries(byModel)) {
    machineSelect.append(el("optgroup", { label: model }, machines.map((m) => el("option", { value: m.id }, m.id))));
  }
  machineSelect.value = params.get("machine") ?? "P2-VMC-02";
  asofInput.value = params.get("asof") ?? meta.default_as_of.slice(0, 16);
  document.getElementById("context").addEventListener("change", () => { writeParams({ machine: machineSelect.value, asof: asofInput.value }); render(); });
  addEventListener("hashchange", render);
  if (!location.hash) history.replaceState(null, "", "#/diagnose");
  document.querySelectorAll(".tabs a").forEach((a) => a.addEventListener("click", () => queueMicrotask(() => {
    const { params: p } = readState(); writeParams({ machine: p.get("machine") ?? machineSelect.value, asof: p.get("asof") ?? asofInput.value });
  })));
  render();
}

start();
