import { LiveSession } from "./live-session.js?v=20261226-handwritten";
import { viewer } from "./document-viewer.js?v=20261226-handwritten";
import { watcher } from "./watcher.js?v=20261226-handwritten";
import { chat } from "./tutor-chat.js?v=20261226-handwritten";
import { EvidenceSession } from "./evidence-session.js?v=20261226-handwritten";
import { memoryClient } from "./memory-client.js?v=20261226-handwritten";
import { saveDocumentExchange } from "./api.js?v=20261226-handwritten";
import { whiteboard } from "./whiteboard.js?v=20261226-handwritten";

const memory = typeof memoryClient !== "undefined" ? memoryClient : null;
const wb = typeof whiteboard !== "undefined" ? whiteboard : null;
chat.onExchangeComplete = (userText, assistantText, page) => {
  memory?.recordExchange(userText, assistantText, page);
  if (viewer.documentId && typeof saveDocumentExchange === "function") {
    void saveDocumentExchange(viewer.documentId, userText, assistantText).catch(() => {});
  }
};

const mic = document.getElementById("mic-btn");
const status = document.getElementById("live-status");
const statusDot = document.getElementById("status-dot");
const capabilityChips = document.getElementById("capability-chips");
const evidencePreview = document.getElementById("evidence-preview");
const evidencePreviewText = document.getElementById("evidence-preview-text");
const evidenceExplainBtn = document.getElementById("evidence-explain-btn");
const evidenceDeepBtn = document.getElementById("evidence-deep-btn");
const evidenceClearBtn = document.getElementById("evidence-clear-btn");
const connectionPill = document.getElementById("call-connection");
const connectionLabel = document.getElementById("call-connection-label");
const SCROLL_SYNC_DEBOUNCE_MS = 450;
const fullPage = { x0: 0, y0: 0, x1: 1, y1: 1 };
let session = null;
let micRequested = false;
let micListening = false;
let connecting = false;
let dismissedMarkKey = "";
let selectionTimer;
let pageShareTimer = null;
let pageSharePending = false;
let lastSelection = "";
let pageVersion = 0;
let evidence = null;
let revision = 0;
let observedSelection = "";

function clearPendingPageShare() {
  clearTimeout(pageShareTimer);
  pageShareTimer = null;
  pageSharePending = false;
}

function emitError(message) {
  if (!message) return;
  if (typeof globalThis.CustomEvent === "function" && globalThis.window?.dispatchEvent) {
    globalThis.window.dispatchEvent(new globalThis.CustomEvent("notelyzer:error", { detail: message }));
  }
}

function setStatusDot(mode) {
  if (!statusDot?.classList?.toggle) return;
  statusDot.classList.toggle("connecting", mode === "connecting");
  statusDot.classList.toggle("connected", mode === "connected");
  statusDot.classList.toggle("listening", mode === "listening");
  statusDot.classList.toggle("error", mode === "error");
}

function renderCapabilities(call) {
  if (!capabilityChips?.replaceChildren) return;
  const labels = [];
  if (call?.documentEvidence) labels.push("Evidence");
  if (call?.whiteboardLive) labels.push("Live board");
  if (call?.termHelper) labels.push("Term helper");
  if (call?.memoryEnabled) labels.push("Memory");
  if (!labels.length) {
    capabilityChips.replaceChildren();
    capabilityChips.hidden = true;
    return;
  }
  const nodes = labels.map(text => {
    const chip = document.createElement("span");
    chip.className = "capability-chip";
    chip.textContent = text;
    return chip;
  });
  capabilityChips.replaceChildren(...nodes);
  capabilityChips.hidden = false;
}

function markKey(mark) {
  if (!mark) return "";
  const pageNum = mark.page || viewer.currentPage;
  return [pageNum, mark.tool, mark.bounds.x0, mark.bounds.y0, mark.bounds.x1, mark.bounds.y1].join(":");
}

function updateEvidencePreview() {
  if (!evidencePreview || !evidencePreviewText) return;
  if (!viewer.pageReady) {
    evidencePreview.hidden = true;
    return;
  }
  const snapshot = watcher.contextSnapshot?.() || {};
  const selection = snapshot.selection || "";
  const rawMark = snapshot.mark || null;
  const key = markKey(rawMark);
  if (!rawMark) dismissedMarkKey = "";
  const mark = rawMark && key !== dismissedMarkKey ? rawMark : null;
  const parts = [];
  if (mark) parts.push(`Mark (${mark.tool})`);
  if (selection) {
    const short = selection.slice(0, 52);
    parts.push(`"${short}${selection.length > 52 ? "…" : ""}"`);
  }
  if (!parts.length) {
    evidencePreview.hidden = true;
    return;
  }
  const pageNum = mark?.page || viewer.currentPage;
  evidencePreviewText.textContent = `Context · p.${pageNum}: ${parts.join(" · ")}`;
  evidencePreview.hidden = false;
}

function invalidateEvidence() {
  revision++;
  evidence?.invalidate();
}

function updateConnection() {
  const connected = Boolean(micRequested && session?.connected);
  connectionPill?.classList.toggle("is-connected", connected);
  const label = connected ? "Connected" : "Disconnected";
  if (connectionLabel && connectionLabel.textContent !== label) connectionLabel.textContent = label;
  if (micListening && connected) setStatusDot("listening");
  else if (session?.connected) setStatusDot("connected");
  else if (connecting) setStatusDot("connecting");
  else setStatusDot("idle");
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
  const targetPage = mark.page || viewer.currentPage;
  return [
    { text: "Current " + mark.tool + " mark on page " + targetPage + ". Text under mark: " + mark.text },
    watcher.imageForBounds(mark.bounds, targetPage),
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
    watcher.imageForBounds(fullPage, viewer.currentPage),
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
  clearPendingPageShare();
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
  updateEvidencePreview();
  if (session?.connected) selectionTimer = setTimeout(shareSelection, 80);
});

evidenceExplainBtn?.addEventListener("pointerdown", event => event.preventDefault());
evidenceExplainBtn?.addEventListener("click", () => {
  const snapshot = watcher.contextSnapshot?.() || {};
  const selection = snapshot.selection || "";
  const mark = snapshot.mark && markKey(snapshot.mark) !== dismissedMarkKey ? snapshot.mark : null;
  if (mark) void chat.ask("Explain this mark", selection, mark);
  else if (selection) void chat.ask("Explain this selection", selection);
});

evidenceDeepBtn?.addEventListener("pointerdown", event => event.preventDefault());
evidenceDeepBtn?.addEventListener("click", () => {
  const snapshot = watcher.contextSnapshot?.() || {};
  const selection = snapshot.selection || "";
  const mark = snapshot.mark && markKey(snapshot.mark) !== dismissedMarkKey ? snapshot.mark : null;
  if (!mark && !selection) return;
  void wb?.explainDeeply?.({
    sourcePage: mark?.page || viewer.currentPage || 1,
    mark,
    selection,
  });
});

watcher.onExplainDeeply = cluster => {
  if (!cluster) return;
  void wb?.explainDeeply?.({
    sourcePage: cluster.page || viewer.currentPage || 1,
    mark: cluster,
    selection: viewer.getSelection?.() || "",
  });
};

if (wb) {
  wb.onContextChange = (summaryText, imagePart) => {
    if (!session?.connected) return;
    const parts = [];
    if (summaryText) parts.push({ text: summaryText });
    if (imagePart) parts.push(imagePart);
    if (parts.length) session.sendParts(parts, false);
  };
}

evidenceClearBtn?.addEventListener("click", () => {
  const snapshot = watcher.contextSnapshot?.() || {};
  if (snapshot.selection) {
    globalThis.window?.getSelection?.()?.removeAllRanges?.();
  }
  if (snapshot.mark) dismissedMarkKey = markKey(snapshot.mark);
  updateEvidencePreview();
});

watcher.isSharing = () => session?.connected && viewer.pageReady;
watcher.onInkStarted = invalidateEvidence;
watcher.onUiMarkChange = () => {
  dismissedMarkKey = "";
  updateEvidencePreview();
};
watcher.onMarkChanged = mark => {
  if (!session?.connected || !viewer.pageReady) return;
  invalidateEvidence();
  if (mark) session.sendParts(markParts(mark));
  else session.sendParts([{ text: "Current page mark cleared." }]);
  if (session.stream) evidence?.prepareVoice();
};

viewer.onPageChanged((nextPage, meta) => {
  clearPendingPageShare();
  invalidateEvidence();
  dismissedMarkKey = "";
  pageVersion++;
  lastSelection = "";
  mic.disabled = !viewer.pageReady;
  updateEvidencePreview();
  if (!session?.connected || !viewer.pageReady) return;
  if (meta?.reason === "scroll") {
    pageSharePending = true;
    pageShareTimer = setTimeout(() => {
      pageShareTimer = null;
      pageSharePending = false;
      sharePage();
    }, SCROLL_SYNC_DEBOUNCE_MS);
  } else {
    sharePage();
  }
});

function getSession(questionStart = false) {
  if (session) return session;
  connecting = true;
  setStatusDot("connecting");
  status.textContent = "Connecting to Gemini…";
  const cancelledToolIds = new Set();
  const handleWhiteboardToolCall = async (call, fc) => {
    if (session !== call) return;
    status.textContent = "Drawing live changes on White page…";
    let output;
    try {
      output = wb?.handleLiveToolCall
        ? await wb.handleLiveToolCall(fc.args || {})
        : { status: "unavailable", message: "Whiteboard is unavailable." };
    } catch (err) {
      output = { status: "error", message: err?.message || "Could not update whiteboard." };
    }
    if (session !== call || cancelledToolIds.has(fc.id)) return;
    call.sendToolResponse(fc.id, "update_whiteboard", output);
    status.textContent = micListening
      ? "Listening · select text or mark the page and ask"
      : "Connected · microphone off";
  };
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
    micListening = false;
    connecting = false;
    clearTimeout(selectionTimer);
    clearPendingPageShare();
    lastSelection = "";
    chat.finishAnswer();
    renderCapabilities(null);
    status.textContent = reason;
    updateMic();
    if (reason && /could not|failed|denied|timed out|slow|disconnected|rejected|set GEMINI_API_KEY/i.test(reason)) {
      setStatusDot("error");
      emitError(reason);
    }
  }, msg => {
    if (session !== call) return;
    if (Array.isArray(msg.toolCallCancellation?.ids)) {
      for (const id of msg.toolCallCancellation.ids) cancelledToolIds.add(id);
    }
    const calls = msg.toolCall?.functionCalls;
    if (Array.isArray(calls) && calls.length) {
      const wbCalls = calls.filter(fc => fc?.name === "update_whiteboard");
      const otherCalls = calls.filter(fc => fc?.name !== "update_whiteboard");
      for (const fc of wbCalls) void handleWhiteboardToolCall(call, fc);
      if (otherCalls.length) {
        evidence?.frame({ ...msg, toolCall: { ...msg.toolCall, functionCalls: otherCalls } });
      }
      return;
    }
    evidence?.frame(msg);
  }, { whiteboardLive: true });
  session = call;
  call.ready = call.ready.then(() => {
    if (session !== call) return;
    connecting = false;
    if (call.memoryUpdateEveryTurns) memory?.setEveryTurns(call.memoryUpdateEveryTurns);
    if (call.documentEvidence) {
      evidence = new EvidenceSession(call, () => ({
        ready: session === call && viewer.pageReady && !watcher.drawing,
        documentId: viewer.documentId, page: viewer.currentPage, revision, selection: viewer.getSelection(),
      }));
    }
    renderCapabilities(call);
    if (!questionStart) {
      sharePage();
      if (wb?.viewMode === "whiteboard" && wb.pages?.length && wb.getLiveContextParts) {
        void wb.getLiveContextParts().then(parts => {
          if (session === call && call.connected && parts.length) call.sendParts(parts, false);
        });
      }
    }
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
    if (call === session) {
      micListening = true;
      updateConnection();
      status.textContent = "Listening · select text or mark the page and ask";
    }
  } catch (error) {
    if (call) call.close(error.message);
    else {
      setStatusDot("error");
      status.textContent = error.message;
      emitError(error.message);
    }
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
  const flushPendingPage = pageSharePending;
  const syncPage = opensSocket || flushPendingPage;
  let call;
  try {
    call = getSession(true);
    const target = mark ? markParts(mark) : [];
    await call.ready;
    if (call !== session || !viewer.pageReady) return false;
    if (pageVersion !== version) {
      if (syncPage) sharePage();
      return false;
    }
    if (flushPendingPage) clearPendingPageShare();
    const parts = syncPage ? pageParts(selection, mark, target) : target;
    if (!syncPage && selection) parts.push({ text: "Selected passage: " + selection });
    if (wb?.viewMode === "whiteboard" && wb.pages?.length && wb.getLiveContextParts) {
      const wbParts = await wb.getLiveContextParts();
      if (wbParts.length) parts.push(...wbParts);
    }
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
  clearPendingPageShare();
  session?.close();
  mic.disabled = true;
  renderCapabilities(null);
  updateEvidencePreview();
  updateConnection();
}
window.addEventListener("pagehide", () => session?.close());
