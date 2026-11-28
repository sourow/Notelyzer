import { LiveSession } from "./live-session.js?v=20261126-sharp-render";
import { viewer } from "./document-viewer.js?v=20261126-sharp-render";
import { watcher } from "./watcher.js?v=20261126-sharp-render";
import { chat } from "./tutor-chat.js?v=20261126-sharp-render";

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
}

function markParts(mark) {
  return [
    { text: "Current " + mark.tool + " mark on page " + viewer.currentPage + ". Text under mark: " + mark.text },
    watcher.imageForBounds(mark.bounds),
  ];
}

function sharePage() {
  if (!session?.connected || !viewer.pageReady) return;
  const parts = [
    { text: "Current PDF workspace, page " + viewer.currentPage + " of " + viewer.pageCount +
      ". This replaces the previous page, mark and selection.\n" + viewer.pageContext },
    watcher.imageForBounds(fullPage),
  ];
  const { selection, mark } = watcher.contextSnapshot();
  if (mark) parts.push(...markParts(mark));
  if (selection) parts.push({ text: "Current PDF selection: " + selection });
  lastSelection = selection;
  session.sendParts(parts);
}

document.addEventListener("selectionchange", () => {
  clearTimeout(selectionTimer);
  if (session?.connected) selectionTimer = setTimeout(shareSelection, 80);
});

watcher.isSharing = () => session?.connected && viewer.pageReady;
watcher.onMarkChanged = mark => {
  if (!session?.connected || !viewer.pageReady) return;
  if (mark) session.sendParts(markParts(mark));
  else session.sendParts([{ text: "Current page mark cleared." }]);
};

viewer.onPageChanged(() => {
  pageVersion++;
  lastSelection = "";
  mic.disabled = !viewer.pageReady;
  sharePage();
});

function getSession() {
  if (session) return session;
  status.textContent = "Connecting to Gemini…";
  const call = new LiveSession(chat.receive, reason => {
    if (session !== call) return;
    session = null;
    micRequested = false;
    clearTimeout(selectionTimer);
    lastSelection = "";
    chat.finishAnswer();
    status.textContent = reason;
    updateMic();
  });
  session = call;
  call.ready = call.ready.then(() => {
    if (session !== call) return;
    sharePage();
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
    await call.enableMic();
    if (call === session) status.textContent = "Listening · select text or mark the page and ask";
  } catch (error) {
    if (call) call.close(error.message);
    else status.textContent = error.message;
  }
});

chat.sendQuestion = async (question, selection, mark) => {
  const version = pageVersion;
  let call;
  try {
    call = getSession();
    const parts = mark ? markParts(mark) : [];
    if (selection) parts.push({ text: "Selected passage: " + selection });
    parts.push({ text: question });
    await call.ready;
    if (call !== session || !viewer.pageReady || pageVersion !== version) return false;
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
