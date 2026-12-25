/** Coordinate uploads, study sessions sidebar, deletion, memory, and restoration with the viewer and tutor. */

import { deleteDocument, getCurrentDocument, getDocument, getDocumentTurns, listDocuments, upload } from "./api.js?v=20261226-handwritten";
import { viewer } from "./document-viewer.js?v=20261226-handwritten";
import { chat } from "./tutor-chat.js?v=20261226-handwritten";
import { watcherDocumentOpened } from "./watcher.js?v=20261226-handwritten";
import { closeDocumentSession } from "./voice-controls.js?v=20261226-handwritten";
import { memoryClient } from "./memory-client.js?v=20261226-handwritten";
import { whiteboard } from "./whiteboard.js?v=20261226-handwritten";

const memory = typeof memoryClient !== "undefined" ? memoryClient : null;
const wb = typeof whiteboard !== "undefined" ? whiteboard : null;
const SIDEBAR_STORAGE_KEY = "notelyzer:sidebar-collapsed";
const COMPACT_SIDEBAR_BP = 960;

const workspaceLayout = document.querySelector?.(".workspace-layout") || null;
const sidebarToggleBtn = document.getElementById("sidebar-toggle-btn");
const sidebarBackdrop = document.getElementById("sidebar-backdrop");
const newSessionBtn = document.getElementById("new-session-btn");
const sessionList = document.getElementById("session-list");
const sessionEmpty = document.getElementById("session-empty");

const fileInput = document.getElementById("document-file-input");
const uploadBtn = document.getElementById("upload-document-btn");
const emptyUploadBtn = document.getElementById("empty-upload-btn");
const deleteDocBtn = document.getElementById("delete-document-btn");
const docBadge = document.getElementById("doc-badge");
const docTitle = document.getElementById("doc-title");
const tutorContext = document.getElementById("tutor-context");

const uploadBanner = document.getElementById("upload-banner");
const uploadStatusText = document.getElementById("upload-status-text");
const errorBanner = document.getElementById("error-banner");
const errorBannerText = document.getElementById("error-banner-text");
const errorBannerDismiss = document.getElementById("error-banner-dismiss");

const memoryToggleBtn = document.getElementById("memory-toggle-btn");
const memoryDrawer = document.getElementById("memory-drawer");
const memoryMeta = document.getElementById("memory-meta");
const memoryBody = document.getElementById("memory-body");
const memoryFlushBtn = document.getElementById("memory-flush-btn");
const memoryClearBtn = document.getElementById("memory-clear-btn");

const deleteModal = document.getElementById("delete-modal");
const deleteDocName = document.getElementById("delete-doc-name");
const deleteCancelBtn = document.getElementById("delete-cancel-btn");
const deleteConfirmBtn = document.getElementById("delete-confirm-btn");

let uploadVersion = 0;
let activeDocument = null;
let sessions = [];
let pendingDeleteDoc = null;
let switchingDocumentId = null;

function isCompactViewport() {
  return (
    typeof globalThis.window?.innerWidth === "number" &&
    globalThis.window.innerWidth <= COMPACT_SIDEBAR_BP
  );
}

function readDesktopCollapsed() {
  try {
    const saved = globalThis.localStorage?.getItem?.(SIDEBAR_STORAGE_KEY);
    if (saved === "1") return true;
    if (saved === "0") return false;
  } catch (_) {
    /* localStorage may be unavailable */
  }
  if (typeof globalThis.window?.innerWidth === "number") {
    return globalThis.window.innerWidth < 1180;
  }
  return false;
}

let desktopCollapsed = readDesktopCollapsed();
let mobileDrawerOpen = false;

function syncSidebarLayout() {
  if (!workspaceLayout) return;
  const compact = isCompactViewport();
  if (!compact) mobileDrawerOpen = false;
  workspaceLayout.classList?.toggle?.("sidebar-collapsed", !compact && desktopCollapsed);
  workspaceLayout.classList?.toggle?.("sidebar-drawer-open", compact && mobileDrawerOpen);
  if (sidebarBackdrop) sidebarBackdrop.hidden = !(compact && mobileDrawerOpen);
  const expanded = compact ? mobileDrawerOpen : !desktopCollapsed;
  sidebarToggleBtn?.setAttribute?.("aria-expanded", String(expanded));
}

function closeMobileDrawer() {
  if (!mobileDrawerOpen) return;
  mobileDrawerOpen = false;
  syncSidebarLayout();
}

function setUploadLabel(text) {
  const label = uploadBtn?.querySelector?.("span");
  if (label) label.textContent = text;
  else uploadBtn.textContent = text;
}

function showError(message, tone = "error") {
  if (!errorBanner || !errorBannerText) {
    if (typeof alert === "function") alert(message);
    return;
  }
  errorBanner.className = `status-banner ${tone}`;
  errorBannerText.textContent = message;
  errorBanner.hidden = false;
}

function hideError() {
  if (errorBanner) errorBanner.hidden = true;
}

function setDocBadge(doc) {
  if (!docBadge) return;
  if (!doc) {
    docBadge.textContent = "Ready";
    docBadge.className = "badge";
    return;
  }
  docBadge.textContent = doc.doc_type === "pdf" ? "PDF" : "Image";
  docBadge.className = "badge badge-accent";
}

function formatSessionMeta(item) {
  const typeLabel = item.doc_type === "pdf" ? "PDF" : "Image";
  const pages = Number.isInteger(item.page_count) && item.page_count > 0 ? item.page_count : 1;
  return `${typeLabel} · ${pages}p`;
}

function createTrashIcon() {
  const ns = "http://www.w3.org/2000/svg";
  if (typeof document.createElementNS !== "function") return null;
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(ns, "path");
  path.setAttribute(
    "d",
    "M4 7h16M10 11v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3",
  );
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.9");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function renderSessions() {
  if (!sessionList) return;
  if (sessionEmpty) sessionEmpty.hidden = sessions.length > 0;
  if (!sessions.length) {
    sessionList.replaceChildren();
    return;
  }

  const activeId = activeDocument?.document_id || null;
  const fragmentNodes = sessions.map(item => {
    const li = document.createElement("li");
    const isActive = Boolean(activeId && item.document_id === activeId);
    const isLoading = Boolean(switchingDocumentId && item.document_id === switchingDocumentId);
    li.className = "session-item" + (isActive ? " is-active" : "") + (isLoading ? " is-loading" : "");

    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = "session-select-btn";
    if (isActive) selectBtn.setAttribute("aria-current", "page");
    selectBtn.disabled = isLoading;

    const name = document.createElement("span");
    name.className = "session-name";
    name.textContent = item.filename || "Untitled document";
    name.title = item.filename || "Untitled document";

    const metaRow = document.createElement("span");
    metaRow.className = "session-meta-row";

    const meta = document.createElement("span");
    meta.className = "session-meta";
    meta.textContent = formatSessionMeta(item);
    metaRow.append(meta);

    if (item.has_memory) {
      const chip = document.createElement("span");
      chip.className = "session-memory-chip";
      chip.textContent =
        item.memory_turn_count > 0
          ? `Memory · ${item.memory_turn_count} turns`
          : "Memory";
      metaRow.append(chip);
    }

    selectBtn.append(name, metaRow);
    selectBtn.addEventListener("click", () => {
      void switchSession(item.document_id);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "session-delete-btn";
    delBtn.title = "Delete session";
    delBtn.setAttribute("aria-label", `Delete ${item.filename || "session"}`);
    const icon = createTrashIcon();
    if (icon) delBtn.append(icon);
    else delBtn.textContent = "×";
    delBtn.addEventListener("click", event => {
      event.stopPropagation();
      openDeleteModal(item);
    });

    li.append(selectBtn, delBtn);
    return li;
  });

  sessionList.replaceChildren(...fragmentNodes);
}

function syncSessionMemory(documentId, summary, turnCount, updatedAt = null) {
  if (!documentId) return;
  const target = sessions.find(item => item.document_id === documentId);
  if (!target) return;
  const hasMemory = Boolean(typeof summary === "string" && summary.trim().length > 0);
  const nextTurns = Number.isInteger(turnCount) ? turnCount : 0;
  if (
    target.has_memory === hasMemory &&
    target.memory_turn_count === nextTurns &&
    (updatedAt === null || target.memory_updated_at === updatedAt)
  ) {
    return;
  }
  target.has_memory = hasMemory;
  target.memory_turn_count = nextTurns;
  if (updatedAt !== null) target.memory_updated_at = updatedAt;
  renderSessions();
}

function upsertSessionFromDocument(doc) {
  if (!doc?.document_id) return;
  const now = Date.now() / 1000;
  const existing = sessions.find(item => item.document_id === doc.document_id);
  const entry = {
    document_id: doc.document_id,
    filename: doc.filename,
    doc_type: doc.doc_type || "pdf",
    page_count: doc.page_count || 1,
    created_at: existing?.created_at ?? now,
    last_access_at: now,
    has_memory: existing?.has_memory ?? false,
    memory_turn_count: existing?.memory_turn_count ?? 0,
    memory_updated_at: existing?.memory_updated_at ?? null,
  };
  sessions = [entry, ...sessions.filter(item => item.document_id !== doc.document_id)];
  renderSessions();
}

async function safeListDocuments() {
  if (typeof listDocuments !== "function") return [];
  try {
    const items = await listDocuments();
    return Array.isArray(items) ? items : [];
  } catch (_) {
    return [];
  }
}

async function refreshSessions() {
  if (typeof listDocuments !== "function") return;
  const items = await safeListDocuments();
  sessions = items;
  renderSessions();
}

async function loadTurns(documentId) {
  if (!documentId || typeof getDocumentTurns !== "function") return [];
  try {
    const turns = await getDocumentTurns(documentId);
    return Array.isArray(turns) ? turns : [];
  } catch (_) {
    return [];
  }
}

function clearWorkspaceUi({ discardMemory = false } = {}) {
  activeDocument = null;
  if (discardMemory) memory?.discardDocument?.();
  else memory?.closeDocument?.();
  closeDocumentSession();
  wb?.clearDocument?.();
  viewer.closeDocument();
  docTitle.textContent = "No document";
  tutorContext.textContent = "";
  setDocBadge(null);
  if (deleteDocBtn) deleteDocBtn.disabled = true;
  if (memoryDrawer) memoryDrawer.hidden = true;
  if (memoryToggleBtn) {
    memoryToggleBtn.hidden = true;
    memoryToggleBtn.setAttribute?.("aria-expanded", "false");
  }
  document.getElementById("live-status").textContent = "";
  document.getElementById("chat-input").value = "";
  fileInput.value = "";
  chat.setDocument();
  uploadBtn.disabled = false;
  setUploadLabel("Upload document");
  renderSessions();
}

function renderMemory(snapshot) {
  if (snapshot?.documentId && snapshot.available) {
    syncSessionMemory(
      snapshot.documentId,
      snapshot.summary,
      snapshot.turnCount,
      snapshot.updatedAt,
    );
  }
  if (!memoryToggleBtn || !memoryDrawer || !memoryBody) return;
  const visible = Boolean(snapshot?.available && activeDocument);
  memoryToggleBtn.hidden = !visible;
  if (!visible) {
    memoryDrawer.hidden = true;
    memoryToggleBtn.setAttribute?.("aria-expanded", "false");
    return;
  }

  const metaParts = [];
  if (snapshot.turnCount > 0) metaParts.push(`${snapshot.turnCount} turns`);
  if (snapshot.pendingExchanges > 0) metaParts.push(`${snapshot.pendingExchanges} queued`);
  if (snapshot.updatedAt) {
    const timeLabel = new Date(snapshot.updatedAt * 1000).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
    metaParts.push(`updated ${timeLabel}`);
  }
  if (snapshot.summary && snapshot.lastNotice) metaParts.push(snapshot.lastNotice);
  if (memoryMeta) memoryMeta.textContent = metaParts.join(" · ");

  if (memoryFlushBtn) {
    memoryFlushBtn.disabled = snapshot.flushing || snapshot.pendingExchanges === 0;
    memoryFlushBtn.textContent = snapshot.flushing ? "Updating…" : "Update now";
  }
  if (memoryClearBtn) {
    memoryClearBtn.disabled = !snapshot.summary && snapshot.turnCount === 0;
  }

  if (!snapshot.summary) {
    const empty = document.createElement("p");
    empty.className = "memory-empty";
    empty.textContent = snapshot.lastNotice
      ? snapshot.lastNotice
      : snapshot.pendingExchanges > 0
        ? `Updates automatically every ${snapshot.everyTurns} completed chats (${snapshot.pendingExchanges} queued).`
        : "No rolling summary saved yet for this document.";
    memoryBody.replaceChildren(empty);
    return;
  }

  const list = document.createElement("dl");
  list.className = "memory-list";
  const lines = snapshot.summary.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (const line of lines) {
    const idx = line.indexOf(":");
    const row = document.createElement("div");
    row.className = "memory-row";
    const dt = document.createElement("dt");
    const dd = document.createElement("dd");
    if (idx > 0) {
      dt.textContent = line.slice(0, idx);
      dd.textContent = line.slice(idx + 1).trim();
    } else {
      dt.textContent = "Note";
      dd.textContent = line;
    }
    row.append(dt, dd);
    list.append(row);
  }
  memoryBody.replaceChildren(list);
}

function closeModal(modal) {
  if (modal) modal.hidden = true;
  if (modal === deleteModal) pendingDeleteDoc = null;
}

function openDeleteModal(targetDoc) {
  if (!targetDoc || !deleteModal) return;
  pendingDeleteDoc = targetDoc;
  if (deleteDocName) deleteDocName.textContent = targetDoc.filename || "this document";
  deleteModal.hidden = false;
}

function wireBackdropClose(modal) {
  modal?.addEventListener("click", event => {
    if (event.target === modal) closeModal(modal);
  });
}

globalThis.window?.addEventListener?.("notelyzer:error", event => {
  if (event?.detail) showError(String(event.detail), "error");
});

globalThis.window?.addEventListener?.("resize", syncSidebarLayout);
globalThis.window?.addEventListener?.("pagehide", () => memory?.closeDocument?.());

memory?.subscribe?.(renderMemory);
memory?.onDocumentMemory?.(({ documentId, summary, turnCount, updatedAt }) => {
  syncSessionMemory(documentId, summary, turnCount, updatedAt);
});

syncSidebarLayout();

sidebarToggleBtn?.addEventListener("click", () => {
  if (isCompactViewport()) {
    mobileDrawerOpen = !mobileDrawerOpen;
  } else {
    desktopCollapsed = !desktopCollapsed;
    try {
      globalThis.localStorage?.setItem?.(SIDEBAR_STORAGE_KEY, desktopCollapsed ? "1" : "0");
    } catch (_) {
      /* ignore storage failures */
    }
  }
  syncSidebarLayout();
});

sidebarBackdrop?.addEventListener("click", closeMobileDrawer);

newSessionBtn?.addEventListener("click", () => {
  closeMobileDrawer();
  fileInput.click();
});

uploadBtn.addEventListener("click", () => fileInput.click());
emptyUploadBtn?.addEventListener("click", () => fileInput.click());
uploadBtn.disabled = false; // Enable only after the picker listener is installed.

errorBannerDismiss?.addEventListener("click", hideError);

fileInput.addEventListener("change", async () => {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = ""; // allow re-uploading the same file
  if (!file) return;
  await handleUpload(file);
});

// Keep the original toolbar ID; tolerate HTML cached from the renamed version.
const closeBtn = document.getElementById("ink-clear") || document.getElementById("document-close");
closeBtn?.addEventListener("click", () => {
  uploadVersion++; // A pending upload must not reopen the document after closing.
  hideError();
  clearWorkspaceUi();
});

deleteDocBtn?.addEventListener("click", () => {
  if (!activeDocument) return;
  openDeleteModal(activeDocument);
});

deleteCancelBtn?.addEventListener("click", () => closeModal(deleteModal));
wireBackdropClose(deleteModal);

deleteConfirmBtn?.addEventListener("click", async () => {
  const target = pendingDeleteDoc;
  if (!target || typeof deleteDocument !== "function") return;
  const isActive = Boolean(
    activeDocument && activeDocument.document_id === target.document_id,
  );
  deleteConfirmBtn.disabled = true;
  try {
    if (isActive) {
      uploadVersion++;
      memory?.discardDocument?.();
      closeDocumentSession();
    }
    await deleteDocument(target.document_id);
    closeModal(deleteModal);
    sessions = sessions.filter(item => item.document_id !== target.document_id);
    let switched = true;
    if (isActive) {
      clearWorkspaceUi({ discardMemory: true });
      if (sessions.length && typeof getDocument === "function") {
        switched = await switchSession(sessions[0].document_id);
      }
    } else {
      renderSessions();
    }
    if (switched) {
      showError(`Deleted "${target.filename}" from your account.`, "info");
    }
  } catch (err) {
    closeModal(deleteModal);
    if (isActive && activeDocument?.document_id === target.document_id) {
      void memory?.openDocument?.(target.document_id);
    }
    showError(`Could not delete document: ${err.message}`, "error");
  } finally {
    deleteConfirmBtn.disabled = false;
  }
});

memoryToggleBtn?.addEventListener("click", () => {
  if (!memoryDrawer) return;
  const open = memoryDrawer.hidden;
  memoryDrawer.hidden = !open;
  memoryToggleBtn.setAttribute?.("aria-expanded", String(open));
});

memoryFlushBtn?.addEventListener("click", () => {
  void memory?.flush?.();
});

memoryClearBtn?.addEventListener("click", async () => {
  const cleared = await memory?.clear?.();
  if (!cleared) showError("Could not clear study memory.", "warn");
});

document.addEventListener?.("keydown", event => {
  if (event.key !== "Escape") return;
  if (deleteModal && !deleteModal.hidden) {
    closeModal(deleteModal);
    return;
  }
  if (mobileDrawerOpen) closeMobileDrawer();
});

async function showDocument(response, version) {
  if (!response || version !== uploadVersion) return;
  hideError();
  memory?.closeDocument();
  closeDocumentSession();
  activeDocument = response;
  docTitle.textContent = response.filename;
  setDocBadge(response);
  if (deleteDocBtn) deleteDocBtn.disabled = false;
  tutorContext.textContent = `Active context: page 1 of ${response.page_count}`;
  renderSessions();

  const docId = response.document_id;
  const memoryPromise = docId ? memory?.openDocument(docId) : Promise.resolve("");
  const turnsPromise = docId ? loadTurns(docId) : Promise.resolve([]);
  const wbPromise = docId ? wb?.loadDocument?.(docId) : Promise.resolve([]);
  const [, , turns] = await Promise.all([
    viewer.openDocument(response),
    memoryPromise,
    turnsPromise,
    wbPromise,
  ]);
  if (version !== uploadVersion) return;
  chat.setDocument(response);
  if (Array.isArray(turns) && turns.length) {
    chat.loadHistory?.(turns);
  }
  watcherDocumentOpened();
}

async function switchSession(documentId) {
  if (!documentId || typeof getDocument !== "function") return false;
  if (activeDocument && activeDocument.document_id === documentId) {
    closeMobileDrawer();
    return true;
  }
  const version = ++uploadVersion;
  switchingDocumentId = documentId;
  closeMobileDrawer();
  renderSessions();
  try {
    const doc = await getDocument(documentId);
    if (version !== uploadVersion) return false;
    const existing = sessions.find(item => item.document_id === documentId);
    if (existing) existing.last_access_at = Date.now() / 1000;
    await showDocument(doc, version);
    return version === uploadVersion;
  } catch (err) {
    if (version === uploadVersion) {
      showError(`Could not open session: ${err.message}`, "error");
    }
    return false;
  } finally {
    if (switchingDocumentId === documentId) {
      switchingDocumentId = null;
      renderSessions();
    }
  }
}

export async function restoreCurrentDocument() {
  const version = uploadVersion;
  try {
    const [listed, current] = await Promise.all([
      safeListDocuments(),
      getCurrentDocument(),
    ]);
    if (version !== uploadVersion) return;
    sessions = listed;
    renderSessions();
    await showDocument(current, version);
  } catch (error) {
    if (version === uploadVersion) throw error;
  }
}

async function handleUpload(file) {
  const version = ++uploadVersion;
  hideError();
  uploadBtn.disabled = true;
  setUploadLabel("Uploading…");
  if (uploadStatusText) uploadStatusText.textContent = `Uploading "${file.name}"…`;
  if (uploadBanner) uploadBanner.hidden = false;
  try {
    const uploaded = await upload(file);
    if (version !== uploadVersion) return;
    upsertSessionFromDocument(uploaded);
    await showDocument(uploaded, version);
    if (version === uploadVersion) void refreshSessions();
  } catch (err) {
    // Server message for unsupported / encrypted / oversized uploads.
    if (version === uploadVersion) showError(`Upload failed: ${err.message}`, "error");
  } finally {
    if (version === uploadVersion) {
      if (uploadBanner) uploadBanner.hidden = true;
      uploadBtn.disabled = false;
      setUploadLabel("Upload document");
    }
  }
}

// Keep the chat context label in sync with the reader.
viewer.onPageChange = (n) => {
  if (viewer.pageCount > 0) {
    tutorContext.textContent = `Active context: page ${n} of ${viewer.pageCount}`;
  }
};
