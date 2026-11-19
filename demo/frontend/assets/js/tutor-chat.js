/** Tutor chat (Task 5) + selection pill and retry (Task 6): SSE streaming
 *  answers into bubbles, KaTeX finalize, client-side history display (last
 *  6 turns, context display only).
 *
 *  Wire contract (Task 3 backend): POST /api/tutor/ask returns
 *  text/event-stream with `data: {"type": "delta"|"done"|"error", ...}\n\n`
 *  frames. Only the answer text of a delta is rendered — any other delta
 *  fields (e.g. reasoning_content) are ignored so reasoning never prints. */

import { viewer } from "./document-viewer.js";

const messagesEl = document.getElementById("chat-messages");
const form = document.getElementById("chat-form");
const input = document.getElementById("chat-input");
const sendBtn = document.getElementById("chat-send");
const selectionPill = document.getElementById("selection-pill");

let documentId = null;
let documentLabel = "document";
let history = []; // [{question, answer}] — last 6 turns, display only
let lastRequest = null; // {question, selection, page} — Retry (Task 6)
let busy = false;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function scrollBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function setBusy(value) {
  busy = value;
  sendBtn.disabled = value;
  input.disabled = value;
}

function addChip(label) {
  return el("span", "chip", label);
}

function addUserBubble(question, selection, pageNo) {
  const bubble = el("div", "bubble user");
  const chips = el("div", "chips");
  chips.append(addChip(`Page ${pageNo}`));
  if (selection) chips.append(addChip("Selection"));
  bubble.append(chips);
  bubble.append(el("div", "bubble-text", question));
  messagesEl.append(bubble);
  scrollBottom();
}

function addAssistantBubble() {
  const bubble = el("div", "bubble assistant");
  const textEl = el("div", "bubble-text");
  bubble.append(textEl);
  messagesEl.append(bubble);
  scrollBottom();
  return { bubble, textEl };
}

function showEmptyState() {
  messagesEl.replaceChildren(
    el("p", "chat-empty", "Ask a question about the current page.")
  );
}

function showError(textEl, message) {
  textEl.replaceChildren();
  const error = el("div", "chat-error", `Something went wrong: ${message}`);
  const retryBtn = el("button", "btn retry-btn", "Retry");
  retryBtn.type = "button";
  const failedBubble = textEl.parentElement; // remove on retry (Spec §8.6)
  retryBtn.addEventListener("click", () => {
    failedBubble.remove();
    retry();
  });
  textEl.append(error, retryBtn);
  scrollBottom();
}

/** Re-send the exact last {question, selection, page} (plan Task 6). */
async function retry() {
  if (busy || !lastRequest) return;
  await runAsk(lastRequest);
}

/** KaTeX auto-render pass on a finished answer (plan Task 5 interface). */
function renderMath(textEl) {
  if (typeof window.renderMathInElement !== "function") return; // CDN offline
  window.renderMathInElement(textEl, {
    delimiters: [
      { left: "$$", right: "$$", display: true },
      { left: "$", right: "$", display: false },
    ],
    ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"],
    throwOnError: false,
  });
}

/** Parse `data: {json}\n\n` frames out of the SSE body (plan Task 5). */
async function* sseEvents(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep;
    while ((sep = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      for (const line of frame.split("\n")) {
        if (line.startsWith("data: ")) {
          yield JSON.parse(line.slice("data: ".length));
        }
      }
    }
  }
}

/** The only delta fields that may ever reach the bubble. */
function answerChunk(event) {
  if (typeof event.text === "string") return event.text;
  if (typeof event.content === "string") return event.content;
  return ""; // ignore reasoning_content and any other delta fields
}

async function runAsk({ question, selection, page }) {
  lastRequest = { question, selection, page };
  addUserBubble(question, selection, page);
  const { textEl } = addAssistantBubble();
  setBusy(true);

  let answer = "";
  try {
    const response = await fetch("/api/tutor/ask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        document_id: documentId,
        page,
        question,
        selection,
      }),
    });
    if (!response.ok || !response.body) {
      const body = await response.json().catch(() => null);
      throw new Error(body && body.detail ? String(body.detail) : `HTTP ${response.status}`);
    }
    for await (const event of sseEvents(response)) {
      if (event.type === "delta") {
        answer += answerChunk(event);
        textEl.textContent = answer;
        scrollBottom();
      } else if (event.type === "done") {
        history.push({ question, answer });
        if (history.length > 6) history = history.slice(-6);
        renderMath(textEl);
        if (chat.onAnswerText) chat.onAnswerText(answer); // voice playback hook
        break;
      } else if (event.type === "error") {
        showError(textEl, event.message || "provider error");
        break;
      }
    }
  } catch (err) {
    showError(textEl, err.message);
  } finally {
    setBusy(false);
    input.focus();
  }
}

/** Public entry (plan Task 5): chat.ask(question, selection). */
async function ask(question, selection = "") {
  const trimmed = String(question || "").trim();
  if (!trimmed) return;
  if (!documentId) {
    alert("Upload a document first.");
    return;
  }
  if (busy) {
    // Visible prefill instead of a silent drop (voice/pill while busy).
    input.value = trimmed;
    input.focus();
    return;
  }
  await runAsk({
    question: trimmed,
    selection,
    page: Math.max(1, viewer.currentPage || 1),
  });
}

/** app.js calls this after a successful upload. */
function setDocument(uploadResponse) {
  documentId = uploadResponse.document_id;
  documentLabel = uploadResponse.filename || documentLabel;
  history = [];
  lastRequest = null;
  showEmptyState();
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  const question = input.value;
  input.value = "";
  ask(question);
});

/* ---------- Selection pill (Task 6, Spec §5.2) ---------- */

function hidePill() {
  selectionPill.hidden = true;
}

function showPillAboveSelection() {
  const selection = viewer.getSelection();
  if (!selection) {
    hidePill();
    return;
  }
  const sel = window.getSelection();
  const rect = sel.getRangeAt(0).getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) {
    hidePill();
    return;
  }
  selectionPill.hidden = false;
  selectionPill.style.left = `${Math.round(rect.left + rect.width / 2)}px`;
  selectionPill.style.top = `${Math.max(8, Math.round(rect.top - 44))}px`;
}

// Keep the text selection alive through the pill click.
selectionPill.addEventListener("mousedown", (e) => e.preventDefault());

selectionPill.addEventListener("click", () => {
  const selection = viewer.getSelection();
  hidePill();
  if (!selection || busy) return;
  input.value = selection; // prefill (plan Task 6: "prefills and sends")
  ask(selection, selection);
  input.value = "";
});

// Spec §5.2: selectionchange + mouseup drive the pill; empty selection hides it.
document.addEventListener("selectionchange", showPillAboveSelection);
document.getElementById("workspace").addEventListener("mouseup", () => {
  // run after the browser settles the selection for this click
  requestAnimationFrame(showPillAboveSelection);
});

showEmptyState();

/** Voice hook (Spec §5.5 demo slice): voice-controls assigns a callback that
 *  receives each finished answer's text for speech playback. */
export const chat = { ask, setDocument, onAnswerText: null };
