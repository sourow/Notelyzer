import { LiveSession } from "./live-session.js?v=20261225-memory";
import { viewer } from "./document-viewer.js?v=20261225-memory";
import { watcher } from "./watcher.js?v=20261225-memory";
import { chat } from "./tutor-chat.js?v=20261225-memory";
import { EvidenceSession } from "./evidence-session.js?v=20261225-memory";
import { memoryClient } from "./memory-client.js?v=20261225-memory";

const memory = typeof memoryClient !== "undefined" ? memoryClient : null;
chat.onExchangeComplete = (userText, assistantText, page) => {
  memory?.recordExchange(userText, assistantText, page);
};

const mic = document.getElementById("mic-btn");
const status = document.getElementById("live-status");
const connectionPill = document.getElementById("call-connection");
const connectionLabel = document.getElementById("call-connection-label");
const fullPage = { x0: 0, y0: 0, x1: 1, y1: 1 };
let session = null;
let micRequested = false;
let selectionTimer;
let lastSelection = "";
let pageVersion = 0;
let evidence = null;
let revision = 0;
let observedSelection = "";

function invalidateEvidence() {
  revision++;
  evidence?.invalidate();
}

function updateConnection() {
  const connected = Boolean(micRequested && session?.connected);
  connectionPill?.classList.toggle("is-connected", connected);
  const label = connected ? "Connected" : "Disconnected";
  if (connectionLabel && connectionLabel.textContent !== label) connectionLabel.textContent = label;
}

function updateMic() {
  updateConnection();
  mic.textContent = micRequested ? "End call" : "Start call";
  mic.setAttribute("aria-pressed", String(micRequested));
  mic.classList.toggle("recording", micRequested);
}

function shareSelection() {
  if (!session?.connected || !viewer.pageReady) return;
  const selection = viewer.getSelection();
  if (selection === lastSelection) return;
  lastSelection = selection;
  session.sendParts([{ text: selection ? "Current PDF selection: " + selection : "PDF selection cleared." }]);
  if (session.stream) evidence?.prepareVoice();
}

function markParts(mark) {
  return [
    { text: "Current " + mark.tool + " mark on page " + viewer.currentPage + ". Text under mark: " + mark.text },
    watcher.imageForBounds(mark.bounds),
  ];
}

function pageParts(targetSelection = "", targetMark = null, targetParts = []) {
  const parts = [];
  const priorMemory = memory?.getSummary?.() || "";
  if (priorMemory) {
    parts.push({
      text: "Prior study summary for this document (unverified notes; trust the current page first):\n" + priorMemory,
    });
  }
  parts.push(
    { text: "Current PDF workspace, page " + viewer.currentPage + " of " + viewer.pageCount +
      ". This replaces the previous page, mark and selection.\n" + viewer.pageContext },
    watcher.imageForBounds(fullPage),
  );
  const { selection, mark } = watcher.contextSnapshot();
  let sameMark = false;
  if (mark) {
    const current = markParts(mark);
    sameMark = targetMark && ["x0", "x1", "y0", "y1"].every(k => mark.bounds[k] === targetMark.bounds[k]) &&
      current[0].text === targetParts[0].text &&
      current[1].inlineData.mimeType === targetParts[1].inlineData.mimeType &&
      current[1].inlineData.data === targetParts[1].inlineData.data;
    parts.push(...current);
  }
  if (targetMark) {
    parts.push({ text: sameMark ? "Question target: the current mark above." : "Question target: the mark captured at submit." });
    if (!sameMark) parts.push(...targetParts);
  }
  if (selection) parts.push({ text: (selection === targetSelection ? "Selected passage (question target): " : "Current PDF selection: ") + selection });
  if (targetSelection && targetSelection !== selection) parts.push({ text: "Selected passage (question target): " + targetSelection });
  lastSelection = selection;
  observedSelection = selection;
  return parts;
}

function sharePage() {
  if (!session?.connected || !viewer.pageReady) return;
  session.sendParts(pageParts());
  if (session.stream) evidence?.prepareVoice();
}

document.addEventListener("selectionchange", () => {
  clearTimeout(selectionTimer);
  if (evidence && viewer.getSelection() !== observedSelection) {
    observedSelection = viewer.getSelection();
    invalidateEvidence();
  }
  if (session?.connected) selectionTimer = setTimeout(shareSelection, 80);
});

watcher.isSharing = () => session?.connected && viewer.pageReady;
watcher.onInkStarted = invalidateEvidence;
watcher.onMarkChanged = mark => {
  if (!session?.connected || !viewer.pageReady) return;
  invalidateEvidence();
  if (mark) session.sendParts(markParts(mark));
  else session.sendParts([{ text: "Current page mark cleared." }]);
  if (session.stream) evidence?.prepareVoice();
};

viewer.onPageChanged(() => {
  invalidateEvidence();
  pageVersion++;
  lastSelection = "";
  mic.disabled = !viewer.pageReady;
  sharePage();
});

function getSession(questionStart = false) {
  if (session) return session;
  status.textContent = "Connecting to Gemini…";
  const call = new LiveSession(content => {
    if (session !== call) return;
    if (evidence) evidence.receive(content, chat.receive);
    else chat.receive(content);
  }, reason => {
    if (session !== call) return;
    void memory?.flush();
    evidence?.close();
    evidence = null;
    session = null;
    micRequested = false;
    clearTimeout(selectionTimer);
    lastSelection = "";
    chat.finishAnswer();
    status.textContent = reason;
    updateMic();
  }, msg => { if (session === call) evidence?.frame(msg); });
  session = call;
  call.ready = call.ready.then(() => {
    if (session !== call) return;
    if (call.memoryUpdateEveryTurns) memory?.setEveryTurns(call.memoryUpdateEveryTurns);
    if (call.documentEvidence) {
      evidence = new EvidenceSession(call, () => ({
        ready: session === call && viewer.pageReady && !watcher.drawing,
        documentId: viewer.documentId, page: viewer.currentPage, revision, selection: viewer.getSelection(),
      }));
    }
    if (!questionStart) sharePage();
    updateConnection();
    status.textContent = micRequested ? "Opening microphone…" : "Connected · microphone off";
  }).catch(error => {
    call.close(error.message);
    throw error;
  });
  return call;
}

mic.addEventListener("mousedown", event => event.preventDefault());
mic.addEventListener("click", async () => {
  if (micRequested) { session?.close(); return; }
  if (!viewer.pageReady) return;
  let call;
  try {
    call = getSession();
    micRequested = true;
    updateMic();
    await call.ready;
    if (call !== session) return;
    evidence?.prepareVoice();
    await call.enableMic();
    if (call === session) status.textContent = "Listening · select text or mark the page and ask";
  } catch (error) {
    if (call) call.close(error.message);
    else status.textContent = error.message;
  }
});

chat.sendQuestion = async (question, selection, mark) => {
  const version = pageVersion;
  const frozenContext = {
    ready: viewer.pageReady && !watcher.drawing,
    documentId: viewer.documentId,
    page: viewer.currentPage,
    revision,
    selection: viewer.getSelection(),
  };
  const opensSocket = !session;
  let call;
  try {
    call = getSession(true);
    const target = mark ? markParts(mark) : [];
    await call.ready;
    if (call !== session || !viewer.pageReady) return false;
    if (pageVersion !== version) {
      if (opensSocket) sharePage();
      return false;
    }
    const parts = opensSocket ? pageParts(selection, mark, target) : target;
    if (!opensSocket && selection) parts.push({ text: "Selected passage: " + selection });
    const ref = evidence?.typed(question, frozenContext);
    if (ref) parts.push({ text: "Workspace context_ref: " + ref +
      ". If citing a tool result, identify its PDF page number." });
    parts.push({ text: question });
    call.stopPlayback();
    call.sendParts(parts, true);
    return true;
  } catch (error) {
    if (call) call.close(error.message);
    else status.textContent = error.message;
    return false;
  }
};

export function closeDocumentSession() {
  pageVersion++;
  session?.close();
  mic.disabled = true;
  updateConnection();
}
window.addEventListener("pagehide", () => session?.close());
