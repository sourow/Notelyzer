// Main controller for the Notelyzer student workspace (/app).
import { SAMPLE_DOCUMENT_ID } from "./config.js";
import { LiveClient } from "./live-client.js";
import { escapeHtml, renderMathIntoElement } from "./math.js";
import { DocumentReader } from "./reader.js";
import { nextDocGeneration, notify, state } from "./state.js";

const $ = (id) => document.getElementById(id);

const els = {
  docTitle: $("docTitle"),
  docBadge: $("docBadge"),
  uploadInput: $("uploadInput"),
  uploadBtn: $("uploadBtn"),
  emptyUploadBtn: $("emptyUploadBtn"),
  sampleBtn: $("sampleBtn"),
  emptySampleBtn: $("emptySampleBtn"),
  closeDocBtn: $("closeDocBtn"),
  privacyBtn: $("privacyBtn"),

  uploadBanner: $("uploadBanner"),
  uploadStatusText: $("uploadStatusText"),
  uploadProgress: $("uploadProgress"),
  errorBanner: $("errorBanner"),
  errorBannerText: $("errorBannerText"),
  errorBannerActions: $("errorBannerActions"),

  prevPageBtn: $("prevPageBtn"),
  nextPageBtn: $("nextPageBtn"),
  pageReadout: $("pageReadout"),
  toolSelectBtn: $("toolSelectBtn"),
  toolPenBtn: $("toolPenBtn"),
  toolHighlightBtn: $("toolHighlightBtn"),
  undoBtn: $("undoBtn"),
  zoomOutBtn: $("zoomOutBtn"),
  zoomInBtn: $("zoomInBtn"),
  zoomReadout: $("zoomReadout"),

  scroll: $("readerScroll"),
  empty: $("readerEmpty"),
  stage: $("pageStage"),
  rasterCanvas: $("rasterCanvas"),
  textLayer: $("textLayer"),
  sampleLayer: $("sampleLayer"),
  inkCanvas: $("inkCanvas"),
  floatingExplain: $("floatingExplain"),
  floatingExplainBtn: $("floatingExplainBtn"),
  floatingExplainDismiss: $("floatingExplainDismiss"),

  statusDot: $("statusDot"),
  statusLabel: $("statusLabel"),
  callBtn: $("callBtn"),
  preparedBtn: $("preparedBtn"),
  toggleTranscriptBtn: $("toggleTranscriptBtn"),

  sampleStepsBar: $("sampleStepsBar"),
  stepChips: $("stepChips"),
  transcriptList: $("transcriptList"),
  evidencePreview: $("evidencePreview"),
  evidencePreviewText: $("evidencePreviewText"),
  clearEvidenceBtn: $("clearEvidenceBtn"),

  questionInput: $("questionInput"),
  explainBtn: $("explainBtn"),
  askBtn: $("askBtn"),

  consentModal: $("consentModal"),
  storageConsentCheckbox: $("storageConsentCheckbox"),
  googleConsentCheckbox: $("googleConsentCheckbox"),
  storageNoticeText: $("storageNoticeText"),
  googleNoticeText: $("googleNoticeText"),
  consentCloseBtn: $("consentCloseBtn"),
  consentSaveBtn: $("consentSaveBtn"),
  consentSampleBtn: $("consentSampleBtn"),

  stepPickerModal: $("stepPickerModal"),
  stepPickerList: $("stepPickerList"),
  stepPickerCancelBtn: $("stepPickerCancelBtn"),
};

let currentTutorBubbleId = null;
let currentUserBubbleId = null;
let pendingSendTurn = null; // { bubbleId, text, page, step }
let pendingUploadAfterConsent = false;
let bubbleSeq = 0;

function nextBubbleId(prefix) {
  bubbleSeq += 1;
  return `${prefix}-${bubbleSeq}`;
}

function showErrorBanner(text, actions = []) {
  els.errorBannerText.textContent = text;
  els.errorBannerActions.innerHTML = "";
  for (const act of actions) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `btn btn-sm ${act.primary ? "btn-primary" : ""}`;
    b.textContent = act.label;
    b.addEventListener("click", act.onClick);
    els.errorBannerActions.appendChild(b);
  }
  els.errorBanner.hidden = false;
}

function hideErrorBanner() {
  els.errorBanner.hidden = true;
}

function setCallStatus(mode, label) {
  state.callState = mode;
  els.statusDot.className = `status-dot ${mode === "idle" ? "" : mode}`;
  els.statusLabel.textContent = label;
  const active = mode === "connected" || mode === "listening" || mode === "connecting";
  els.callBtn.textContent = active ? "Hang up" : "Start call";
  els.callBtn.classList.toggle("btn-danger", active);
  els.callBtn.classList.toggle("btn-primary", !active);
}

function updateControlsState() {
  const hasDoc = Boolean(state.document);
  const ready = hasDoc && state.pageReady;
  els.closeDocBtn.disabled = !hasDoc;
  els.prevPageBtn.disabled = !ready || state.currentPage <= 1;
  els.nextPageBtn.disabled = !ready || state.currentPage >= (state.document?.page_count || 1);
  els.pageReadout.textContent = hasDoc
    ? `${state.currentPage} / ${state.document.page_count}`
    : "— / —";
  els.zoomReadout.textContent = `${Math.round(state.zoom * 100)}%`;
  els.undoBtn.disabled = !ready || reader.strokes.length === 0;
  els.callBtn.disabled = !ready && state.callState === "idle";
  els.askBtn.disabled = !ready;
  els.explainBtn.disabled = !ready || (!state.activeSelection && !state.activeMark && !state.activeStep);
  els.preparedBtn.hidden = !state.document?.is_sample;

  els.toolSelectBtn.setAttribute("aria-pressed", String(state.tool === "select"));
  els.toolPenBtn.setAttribute("aria-pressed", String(state.tool === "pen"));
  els.toolHighlightBtn.setAttribute("aria-pressed", String(state.tool === "highlighter"));

  if (state.document) {
    els.docTitle.textContent = state.document.filename;
    els.docBadge.textContent = state.document.is_sample ? "Sample" : "Private";
    els.docBadge.className = `badge ${state.document.is_sample ? "badge-accent" : "badge-warn"}`;
  } else {
    els.docTitle.textContent = "No document open";
    els.docBadge.textContent = "Ready";
    els.docBadge.className = "badge";
  }

  updateEvidencePreview();
}

function updateEvidencePreview() {
  const parts = [];
  if (state.activeStep) parts.push(`${state.activeStep.label}`);
  if (state.activeMark) parts.push(`Mark (${state.activeMark.tool})`);
  if (state.activeSelection) {
    const short = state.activeSelection.slice(0, 56);
    parts.push(`"${short}${state.activeSelection.length > 56 ? "…" : ""}"`);
  }
  if (parts.length > 0) {
    els.evidencePreviewText.textContent = `Evidence attached (p.${state.currentPage}): ${parts.join(" • ")}`;
    els.evidencePreview.hidden = false;
  } else {
    els.evidencePreview.hidden = true;
  }
}

function renderSampleStepsBar() {
  const doc = state.document;
  if (!doc?.is_sample || !Array.isArray(doc.sample_index)) {
    els.sampleStepsBar.hidden = true;
    return;
  }
  els.sampleStepsBar.hidden = false;
  els.stepChips.innerHTML = "";
  for (const step of doc.sample_index) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "btn btn-sm";
    chip.textContent = `p.${step.page} ${step.label}`;
    chip.setAttribute("aria-pressed", String(state.activeStep?.step_id === step.step_id));
    chip.addEventListener("click", () => focusAndSelectSampleStep(step));
    els.stepChips.appendChild(chip);
  }
}

async function focusAndSelectSampleStep(step) {
  if (!state.document?.is_sample) return;
  if (state.currentPage !== step.page) {
    await reader.renderPage(step.page);
  }
  state.activeStep = step;
  state.activeSelection = step.excerpt;
  reader.highlightSampleStep(step.step_id);
  renderSampleStepsBar();
  updateControlsState();
  if (live.isReady()) {
    live.sendSilentSelection(step.excerpt, step.page);
  }
}

function addTranscriptBubble(entry) {
  const item = {
    id: entry.id || nextBubbleId(entry.role),
    role: entry.role,
    text: entry.text || "",
    page: entry.page || state.currentPage,
    stepId: entry.stepId || null,
    stepLabel: entry.stepLabel || null,
    citation: entry.citation || null,
    interrupted: Boolean(entry.interrupted),
    mode: entry.mode || null,
    finalized: entry.finalized !== false,
    retryAction: entry.retryAction || null,
  };
  state.transcript.push(item);
  renderTranscriptItem(item);
  scrollTranscriptToBottom();
  return item;
}

function findTranscriptItem(id) {
  return state.transcript.find((t) => t.id === id) || null;
}

function renderTranscriptItem(item) {
  let el = document.getElementById(`bubble-${item.id}`);
  if (!el) {
    el = document.createElement("div");
    el.id = `bubble-${item.id}`;
    els.transcriptList.appendChild(el);
  }
  el.className = `bubble bubble-${item.role}`;
  el.innerHTML = "";

  const meta = document.createElement("div");
  meta.className = "bubble-meta";
  const who =
    item.role === "user" ? "You" : item.role === "tutor" ? "Notelyzer" : "Notice";
  const bits = [who, `p.${item.page}`];
  if (item.mode === "prepared") bits.push("Prepared sample");
  if (item.interrupted) bits.push("Interrupted");
  meta.textContent = bits.join(" • ");
  el.appendChild(meta);

  const body = document.createElement("div");
  body.className = "bubble-body";
  renderMathIntoElement(body, item.text, { finalized: item.finalized });
  el.appendChild(body);

  if (item.citation) {
    const cBtn = document.createElement("button");
    cBtn.type = "button";
    cBtn.className = "citation-btn";
    cBtn.textContent = `Jump to ${item.citation.label || `Page ${item.citation.page}`}`;
    cBtn.addEventListener("click", async () => {
      if (!state.document) return;
      if (state.currentPage !== item.citation.page) {
        await reader.renderPage(item.citation.page);
      }
      if (item.citation.step_id) {
        reader.highlightSampleStep(item.citation.step_id);
      }
    });
    el.appendChild(cBtn);
  }

  if (item.retryAction) {
    const acts = document.createElement("div");
    acts.className = "bubble-actions";
    const rBtn = document.createElement("button");
    rBtn.type = "button";
    rBtn.className = "btn btn-sm btn-primary";
    rBtn.textContent = item.retryAction.label || "Retry";
    rBtn.addEventListener("click", item.retryAction.onClick);
    acts.appendChild(rBtn);
    el.appendChild(acts);
  }
}

function clearTranscriptUi() {
  state.transcript = [];
  currentTutorBubbleId = null;
  currentUserBubbleId = null;
  pendingSendTurn = null;
  els.transcriptList.innerHTML = "";
}

function scrollTranscriptToBottom() {
  els.transcriptList.scrollTop = els.transcriptList.scrollHeight;
}

function getContextSnapshot() {
  if (!state.document) return null;
  const pages = state.document.pages || [];
  const curr = pages.find((p) => p.page === state.currentPage);
  const prev = pages.find((p) => p.page === state.currentPage - 1);
  const next = pages.find((p) => p.page === state.currentPage + 1);
  return {
    docTitle: state.document.filename,
    pageNumber: state.currentPage,
    pageCount: state.document.page_count,
    currentText: curr?.text || "",
    prevText: prev?.text || "",
    nextText: next?.text || "",
    pageImageBase64: reader.captureFullPageBase64(),
    selectionText: state.activeSelection,
    mark: state.activeMark,
    stepLabel: state.activeStep ? `${state.activeStep.label}: ${state.activeStep.title}` : "",
  };
}

// ============================================================
// Live Client & Reader wiring
// ============================================================
const live = new LiveClient({
  isGenerationValid: (gen) => gen === state.docGeneration && Boolean(state.document),
  onStatus: (mode, label) => setCallStatus(mode, label),
  onInputTranscript: (chunk) => {
    if (!currentUserBubbleId) {
      const b = addTranscriptBubble({
        role: "user",
        text: chunk,
        page: state.currentPage,
        finalized: false,
      });
      currentUserBubbleId = b.id;
    } else {
      const item = findTranscriptItem(currentUserBubbleId);
      if (item) {
        item.text += chunk;
        renderTranscriptItem(item);
        scrollTranscriptToBottom();
      }
    }
  },
  onOutputTranscript: (chunk) => {
    if (!currentTutorBubbleId) {
      const b = addTranscriptBubble({
        role: "tutor",
        text: chunk,
        page: pendingSendTurn?.page || state.currentPage,
        stepId: pendingSendTurn?.step?.step_id || state.activeStep?.step_id || null,
        stepLabel: pendingSendTurn?.step?.label || state.activeStep?.label || null,
        finalized: false,
      });
      currentTutorBubbleId = b.id;
    } else {
      const item = findTranscriptItem(currentTutorBubbleId);
      if (item) {
        item.text += chunk;
        renderTranscriptItem(item);
        scrollTranscriptToBottom();
      }
    }
  },
  onTurnComplete: () => {
    if (currentUserBubbleId) {
      const u = findTranscriptItem(currentUserBubbleId);
      if (u) {
        u.finalized = true;
        renderTranscriptItem(u);
      }
      currentUserBubbleId = null;
    }
    if (currentTutorBubbleId) {
      const t = findTranscriptItem(currentTutorBubbleId);
      if (t) {
        t.finalized = true;
        if (pendingSendTurn?.step && !t.citation) {
          t.citation = {
            page: pendingSendTurn.step.page,
            step_id: pendingSendTurn.step.step_id,
            label: `Page ${pendingSendTurn.step.page}, ${pendingSendTurn.step.label}`,
          };
        }
        renderTranscriptItem(t);
      }
      currentTutorBubbleId = null;
    }
    pendingSendTurn = null;
  },
  onInterrupted: () => {
    if (currentTutorBubbleId) {
      const t = findTranscriptItem(currentTutorBubbleId);
      if (t) {
        t.interrupted = true;
        t.finalized = true;
        renderTranscriptItem(t);
      }
      currentTutorBubbleId = null;
    }
    pendingSendTurn = null;
  },
  onDisconnect: (msg) => {
    if (currentTutorBubbleId) {
      const t = findTranscriptItem(currentTutorBubbleId);
      if (t) {
        t.interrupted = true;
        t.finalized = true;
        renderTranscriptItem(t);
      }
      currentTutorBubbleId = null;
    }
    // Never automatically replay a turn that was already sent.
    pendingSendTurn = null;
    showErrorBanner(msg, [
      {
        label: "Reconnect",
        primary: true,
        onClick: () => {
          hideErrorBanner();
          handleStartOrStopCall(true);
        },
      },
      ...(state.document?.is_sample
        ? [
            {
              label: "Use prepared sample",
              onClick: () => {
                hideErrorBanner();
                showPreparedSample();
              },
            },
          ]
        : []),
    ]);
  },
  onConsentWithdrawn: (provider) => {
    if (provider === "google") {
      state.consent.google = false;
      els.googleConsentCheckbox.checked = false;
      showErrorBanner("Google Live consent was withdrawn. Active sends and microphone were stopped.");
    } else if (provider === "storage") {
      state.consent.storage = false;
      els.storageConsentCheckbox.checked = false;
      if (state.document && !state.document.is_sample) {
        disposeOpenDocument({ deleteRemote: false });
      }
    }
  },
});

const reader = new DocumentReader(
  {
    scroll: els.scroll,
    empty: els.empty,
    stage: els.stage,
    rasterCanvas: els.rasterCanvas,
    textLayer: els.textLayer,
    sampleLayer: els.sampleLayer,
    inkCanvas: els.inkCanvas,
  },
  {
    onPageReadyChanged: (ready, pageNum) => {
      state.pageReady = ready;
      state.currentPage = pageNum;
      updateControlsState();
      if (ready && live.isReady()) {
        const snap = getContextSnapshot();
        if (snap) live.sendSilentContext(snap);
      }
    },
    onZoomChanged: (z) => {
      state.zoom = z;
      updateControlsState();
    },
    onSelectionChanged: (text) => {
      state.activeSelection = text;
      updateControlsState();
      if (live.isReady()) {
        live.sendSilentSelection(text, state.currentPage);
      }
    },
    onMarkChanged: (mark) => {
      state.activeMark = mark;
      if (mark?.matchedSteps?.length === 1) {
        state.activeStep = mark.matchedSteps[0];
        renderSampleStepsBar();
      }
      updateControlsState();
      if (live.isReady()) {
        live.sendSilentMark(mark, state.currentPage);
      }
    },
    onExplainPrompt: (mark) => {
      els.floatingExplain.hidden = !mark;
    },
    onSampleStepSelected: (step) => {
      focusAndSelectSampleStep(step);
    },
  },
);

// ============================================================
// Session & Consent Modal
// ============================================================
async function bootstrapSession() {
  const resp = await fetch("/api/session", { method: "POST", credentials: "same-origin" });
  if (!resp.ok) throw new Error("Failed to initialize session.");
  const data = await resp.json();
  state.sessionReady = true;
  state.consent = { ...data.consent };
  state.storageNotice = data.storage_notice || "";
  state.googleNotice = data.google_notice || "";
  els.storageNoticeText.textContent = state.storageNotice;
  els.googleNoticeText.textContent = state.googleNotice;
  els.storageConsentCheckbox.checked = Boolean(state.consent.storage);
  els.googleConsentCheckbox.checked = Boolean(state.consent.google);
}

function openConsentModal({ focus = "google", showSampleOption = false } = {}) {
  els.storageConsentCheckbox.checked = Boolean(state.consent.storage);
  els.googleConsentCheckbox.checked = Boolean(state.consent.google);
  els.consentSampleBtn.hidden = !(showSampleOption || state.document?.is_sample);
  els.consentModal.hidden = false;
  requestAnimationFrame(() => {
    if (focus === "storage") {
      els.storageConsentCheckbox.focus();
    } else {
      els.googleConsentCheckbox.focus();
    }
  });
}

function closeConsentModal() {
  els.consentModal.hidden = true;
}

async function saveConsentChanges() {
  const nextStorage = els.storageConsentCheckbox.checked;
  const nextGoogle = els.googleConsentCheckbox.checked;
  const prevStorage = state.consent.storage;
  const prevGoogle = state.consent.google;

  if (nextStorage !== prevStorage) {
    const resp = await fetch("/api/session/consent", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "storage", accepted: nextStorage }),
    });
    if (resp.ok) {
      const data = await resp.json();
      state.consent = { ...data.consent };
      if (!nextStorage) {
        live.broadcastConsentWithdrawal("storage");
        if (state.document && !state.document.is_sample) {
          await disposeOpenDocument({ deleteRemote: false });
          showErrorBanner("Storage consent withdrawn. Your private upload was deleted.");
        }
      }
    }
  }

  if (nextGoogle !== prevGoogle) {
    const resp = await fetch("/api/session/consent", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "google", accepted: nextGoogle }),
    });
    if (resp.ok) {
      const data = await resp.json();
      state.consent = { ...data.consent };
      if (!nextGoogle) {
        live.forceShutdown("Google Live consent withdrawn.");
        live.broadcastConsentWithdrawal("google");
        showErrorBanner("Google Live consent withdrawn. Active sends and microphone stopped.");
      }
    }
  }

  closeConsentModal();

  if (pendingUploadAfterConsent && state.consent.storage) {
    pendingUploadAfterConsent = false;
    els.uploadInput.click();
    return;
  }

  // Keep saved draft & original evidence ready; offer explicit Retry or Start call
  if (state.pendingAction && state.consent.google) {
    const act = state.pendingAction;
    state.pendingAction = null;
    if (act.type === "call") {
      await handleStartOrStopCall(true);
    } else {
      await executeTurn({
        text: act.question,
        page: act.page,
        step: act.step,
        mark: act.mark,
        selectionText: act.selectionText,
      });
    }
  }
}

// ============================================================
// Document lifecycle (Sample & Private Upload)
// ============================================================
async function disposeOpenDocument({ deleteRemote = true } = {}) {
  const prev = state.document;
  nextDocGeneration();
  live.forceShutdown("Document closed.");
  reader.close();
  clearTranscriptUi();
  hideErrorBanner();
  els.questionInput.value = "";
  state.document = null;
  state.currentPage = 1;
  state.pageReady = false;
  state.activeSelection = "";
  state.activeStep = null;
  state.activeMark = null;
  state.pendingAction = null;
  renderSampleStepsBar();
  updateControlsState();

  if (deleteRemote && prev && !prev.is_sample) {
    try {
      await fetch(`/api/documents/${encodeURIComponent(prev.document_id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
    } catch {
      // Best-effort cleanup
    }
  }
}

async function openSampleDocument() {
  await disposeOpenDocument({ deleteRemote: true });
  const gen = state.docGeneration;
  try {
    const resp = await fetch(`/api/documents/${SAMPLE_DOCUMENT_ID}`, {
      credentials: "same-origin",
    });
    if (!resp.ok) throw new Error("Could not load the sample document.");
    const meta = await resp.json();
    if (gen !== state.docGeneration) return;
    state.document = meta;
    renderSampleStepsBar();
    updateControlsState();
    await reader.openDocument(meta, `/api/documents/${SAMPLE_DOCUMENT_ID}/file`);
    addTranscriptBubble({
      role: "system",
      text: "Sample ready. Select or mark Step 2 on page 1, ask a question, or click Prepared sample for an instant offline walkthrough.",
      page: 1,
    });
  } catch (err) {
    showErrorBanner(err.message || "Could not open sample document.");
  }
}

async function handleFileSelected(file) {
  els.uploadInput.value = ""; // Always reset picker so same file can be retried
  if (!file) return;

  if (!state.consent.storage) {
    pendingUploadAfterConsent = true;
    openConsentModal({ focus: "storage" });
    return;
  }

  hideErrorBanner();
  els.uploadBanner.hidden = false;
  els.uploadStatusText.textContent = `Uploading ${file.name}…`;
  els.uploadProgress.style.width = "10%";

  try {
    const result = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/documents/upload");
      xhr.withCredentials = true;
      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          const pct = Math.min(95, Math.round((evt.loaded / evt.total) * 100));
          els.uploadProgress.style.width = `${pct}%`;
        }
      };
      xhr.onload = () => {
        let body = {};
        try {
          body = JSON.parse(xhr.responseText || "{}");
        } catch {
          body = {};
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(body);
        } else {
          reject(new Error(body.detail || `Upload failed (${xhr.status}).`));
        }
      };
      xhr.onerror = () => reject(new Error("Network error while uploading file."));
      const fd = new FormData();
      fd.append("file", file);
      xhr.send(fd);
    });

    els.uploadProgress.style.width = "100%";
    els.uploadBanner.hidden = true;

    await disposeOpenDocument({ deleteRemote: true });
    state.document = result;
    renderSampleStepsBar();
    updateControlsState();
    await reader.openDocument(result, `/api/documents/${encodeURIComponent(result.document_id)}/file`);
    addTranscriptBubble({
      role: "system",
      text: `Loaded private document "${result.filename}" (${result.page_count} page${result.page_count === 1 ? "" : "s"}).`,
      page: 1,
    });
  } catch (err) {
    els.uploadBanner.hidden = true;
    showErrorBanner(err.message || "Upload rejected.");
  }
}

// ============================================================
// Prepared Sample & Tutor Turns
// ============================================================
function showPreparedSample() {
  const prep = state.document?.prepared_explanation;
  if (!prep) return;
  addTranscriptBubble({
    role: "user",
    text: prep.question,
    page: prep.citation.page,
    stepId: prep.citation.step_id,
    stepLabel: prep.citation.label,
    mode: "prepared",
  });
  addTranscriptBubble({
    role: "tutor",
    text: prep.answer,
    page: prep.citation.page,
    stepId: prep.citation.step_id,
    stepLabel: prep.citation.label,
    citation: prep.citation,
    mode: "prepared",
  });
  if (state.currentPage !== prep.citation.page) {
    reader.renderPage(prep.citation.page).then(() => {
      reader.highlightSampleStep(prep.citation.step_id);
    });
  } else {
    reader.highlightSampleStep(prep.citation.step_id);
  }
}

function chooseStepIfMultiple(mark) {
  const matches = mark?.matchedSteps || [];
  if (matches.length <= 1) return Promise.resolve(matches[0] || state.activeStep);
  return new Promise((resolve) => {
    els.stepPickerList.innerHTML = "";
    for (const step of matches) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn";
      btn.style.width = "100%";
      btn.style.justifyContent = "flex-start";
      btn.textContent = `${step.label} — ${step.excerpt.slice(0, 65)}`;
      btn.addEventListener("click", () => {
        els.stepPickerModal.hidden = true;
        state.activeStep = step;
        reader.highlightSampleStep(step.step_id);
        renderSampleStepsBar();
        resolve(step);
      });
      els.stepPickerList.appendChild(btn);
    }
    const cancelHandler = () => {
      els.stepPickerModal.hidden = true;
      els.stepPickerCancelBtn.removeEventListener("click", cancelHandler);
      resolve(null);
    };
    els.stepPickerCancelBtn.addEventListener("click", cancelHandler);
    els.stepPickerModal.hidden = false;
  });
}

async function executeTurn({ text, page, step, mark, selectionText }) {
  if (!state.document || !state.pageReady) return;
  const trimmed = (text || "").trim();
  if (!trimmed) return;

  if (!state.consent.google) {
    state.pendingAction = {
      type: "ask",
      question: trimmed,
      page: page || state.currentPage,
      step: step || state.activeStep,
      mark: mark !== undefined ? mark : state.activeMark,
      selectionText: selectionText !== undefined ? selectionText : state.activeSelection,
    };
    openConsentModal({ focus: "google", showSampleOption: Boolean(state.document.is_sample) });
    return;
  }

  hideErrorBanner();
  const boundPage = page || state.currentPage;
  const boundStep = step || state.activeStep;
  const boundMark = mark !== undefined ? mark : state.activeMark;
  const boundSel = selectionText !== undefined ? selectionText : state.activeSelection;

  try {
    await live.ensureConnected(getContextSnapshot, { docGeneration: state.docGeneration });
  } catch (err) {
    if (err.phase === "cancelled") return;
    // Failure BEFORE send: preserve draft and original evidence, offer explicit Retry
    els.questionInput.value = trimmed;
    const label =
      err.phase === "token"
        ? `Token error: ${err.message}`
        : `Connection setup failed: ${err.message}`;
    showErrorBanner(label, [
      {
        label: "Retry",
        primary: true,
        onClick: () => {
          hideErrorBanner();
          executeTurn({
            text: trimmed,
            page: boundPage,
            step: boundStep,
            mark: boundMark,
            selectionText: boundSel,
          });
        },
      },
      ...(state.document?.is_sample
        ? [
            {
              label: "Use prepared sample",
              onClick: () => {
                hideErrorBanner();
                showPreparedSample();
              },
            },
          ]
        : []),
    ]);
    return;
  }

  const userBubble = addTranscriptBubble({
    role: "user",
    text: trimmed,
    page: boundPage,
    stepId: boundStep?.step_id || null,
    stepLabel: boundStep?.label || null,
  });
  pendingSendTurn = {
    bubbleId: userBubble.id,
    text: trimmed,
    page: boundPage,
    step: boundStep,
  };
  currentTutorBubbleId = null;

  const sent = live.sendQuestionTurn({
    text: trimmed,
    mark: boundMark,
    pageNumber: boundPage,
    pageImageBase64: boundMark?.cropBase64 ? "" : reader.captureFullPageBase64(),
    selectionText: boundSel,
    stepLabel: boundStep ? `${boundStep.label}: ${boundStep.title}` : "",
  });

  if (!sent) {
    pendingSendTurn = null;
    els.questionInput.value = trimmed;
    showErrorBanner("Could not send question because the Live socket disconnected.", [
      {
        label: "Retry",
        primary: true,
        onClick: () =>
          executeTurn({
            text: trimmed,
            page: boundPage,
            step: boundStep,
            mark: boundMark,
            selectionText: boundSel,
          }),
      },
    ]);
    return;
  }

  els.questionInput.value = "";
}

async function handleExplainEvidence() {
  if (!state.document || !state.pageReady) return;
  const chosenStep = await chooseStepIfMultiple(state.activeMark);
  const label = chosenStep
    ? `Explain ${chosenStep.label} on page ${chosenStep.page}`
    : state.activeMark
    ? `Explain my ${state.activeMark.tool} mark on page ${state.currentPage}`
    : `Explain the selected text on page ${state.currentPage}`;
  els.floatingExplain.hidden = true;
  await executeTurn({
    text: label,
    page: chosenStep?.page || state.currentPage,
    step: chosenStep,
    mark: state.activeMark,
    selectionText: state.activeSelection || chosenStep?.excerpt || "",
  });
}

async function handleStartOrStopCall(forceStart = false) {
  if (!forceStart && (state.callState === "connected" || state.callState === "listening" || state.callState === "connecting")) {
    live.disconnect();
    return;
  }
  if (!state.document || !state.pageReady) return;
  if (!state.consent.google) {
    state.pendingAction = { type: "call" };
    openConsentModal({ focus: "google", showSampleOption: Boolean(state.document.is_sample) });
    return;
  }
  hideErrorBanner();
  try {
    await live.ensureConnected(getContextSnapshot, { docGeneration: state.docGeneration });
    await live.startMic(() => state.consent.google && Boolean(state.document));
  } catch (err) {
    if (err.code === "MIC_DENIED") {
      addTranscriptBubble({
        role: "system",
        text: err.message,
        page: state.currentPage,
      });
      setCallStatus("connected", "Connected (mic off)");
      return;
    }
    if (err.phase === "cancelled" || err.code === "MIC_CANCELLED") return;
    showErrorBanner(err.message || "Could not start voice call.", [
      {
        label: "Retry call",
        primary: true,
        onClick: () => handleStartOrStopCall(true),
      },
      ...(state.document?.is_sample
        ? [{ label: "Use prepared sample", onClick: () => showPreparedSample() }]
        : []),
    ]);
  }
}

// ============================================================
// Event bindings & startup
// ============================================================
els.uploadBtn.addEventListener("click", () => {
  if (!state.consent.storage) {
    pendingUploadAfterConsent = true;
    openConsentModal({ focus: "storage" });
    return;
  }
  els.uploadInput.click();
});
els.emptyUploadBtn.addEventListener("click", () => els.uploadBtn.click());
els.uploadInput.addEventListener("change", (evt) => {
  const file = evt.target.files?.[0];
  handleFileSelected(file);
});

els.sampleBtn.addEventListener("click", () => openSampleDocument());
els.emptySampleBtn.addEventListener("click", () => openSampleDocument());
els.closeDocBtn.addEventListener("click", () => disposeOpenDocument({ deleteRemote: true }));
els.privacyBtn.addEventListener("click", () => openConsentModal({ focus: "google" }));
els.consentCloseBtn.addEventListener("click", () => {
  pendingUploadAfterConsent = false;
  closeConsentModal();
});
els.consentSaveBtn.addEventListener("click", () => saveConsentChanges());
els.consentSampleBtn.addEventListener("click", () => {
  closeConsentModal();
  if (!state.document?.is_sample) {
    openSampleDocument().then(() => showPreparedSample());
  } else {
    showPreparedSample();
  }
});

els.prevPageBtn.addEventListener("click", () => reader.renderPage(state.currentPage - 1));
els.nextPageBtn.addEventListener("click", () => reader.renderPage(state.currentPage + 1));
els.toolSelectBtn.addEventListener("click", () => {
  state.tool = "select";
  reader.setTool("select");
  updateControlsState();
});
els.toolPenBtn.addEventListener("click", () => {
  state.tool = "pen";
  reader.setTool("pen");
  updateControlsState();
});
els.toolHighlightBtn.addEventListener("click", () => {
  state.tool = "highlighter";
  reader.setTool("highlighter");
  updateControlsState();
});
els.undoBtn.addEventListener("click", () => {
  reader.undoLastStroke();
  updateControlsState();
});
els.zoomOutBtn.addEventListener("click", () => reader.setZoom(state.zoom / 1.2));
els.zoomInBtn.addEventListener("click", () => reader.setZoom(state.zoom * 1.2));

els.floatingExplainBtn.addEventListener("click", () => handleExplainEvidence());
els.floatingExplainDismiss.addEventListener("click", () => {
  els.floatingExplain.hidden = true;
});

els.clearEvidenceBtn.addEventListener("click", () => {
  state.activeSelection = "";
  state.activeStep = null;
  state.activeMark = null;
  renderSampleStepsBar();
  updateControlsState();
});

els.explainBtn.addEventListener("click", () => handleExplainEvidence());
els.askBtn.addEventListener("click", () =>
  executeTurn({
    text: els.questionInput.value,
    page: state.currentPage,
    step: state.activeStep,
    mark: state.activeMark,
    selectionText: state.activeSelection,
  }),
);
els.questionInput.addEventListener("keydown", (evt) => {
  if (evt.key === "Enter" && !evt.shiftKey) {
    evt.preventDefault();
    els.askBtn.click();
  }
});

els.callBtn.addEventListener("click", () => handleStartOrStopCall(false));
els.preparedBtn.addEventListener("click", () => showPreparedSample());
els.toggleTranscriptBtn.addEventListener("click", () => {
  const collapsed = els.transcriptList.classList.toggle("is-collapsed");
  els.toggleTranscriptBtn.setAttribute("aria-expanded", String(!collapsed));
  els.toggleTranscriptBtn.textContent = collapsed ? "Show chat" : "Hide chat";
});

window.addEventListener("beforeunload", () => {
  live.forceShutdown("Page unloading.");
});

async function init() {
  try {
    await bootstrapSession();
  } catch (err) {
    showErrorBanner(err.message || "Could not initialize session.");
  }
  updateControlsState();
  const params = new URLSearchParams(window.location.search);
  if (params.get("doc") === SAMPLE_DOCUMENT_ID || params.get("sample") === "1") {
    await openSampleDocument();
  }
}

notify("ready");
init();
