/** Coordinate uploads, deletion, memory, and account restoration with the viewer and tutor. */

import { deleteDocument, getCurrentDocument, upload } from "./api.js?v=20261225-editorial";
import { viewer } from "./document-viewer.js?v=20261225-editorial";
import { chat } from "./tutor-chat.js?v=20261225-editorial";
import { watcherDocumentOpened } from "./watcher.js?v=20261225-editorial";
import { closeDocumentSession } from "./voice-controls.js?v=20261225-editorial";
import { memoryClient } from "./memory-client.js?v=20261225-editorial";

const memory = typeof memoryClient !== "undefined" ? memoryClient : null;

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

function clearWorkspaceUi() {
  activeDocument = null;
  memory?.closeDocument();
  closeDocumentSession();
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
}

function renderMemory(snapshot) {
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
    empty.textContent = snapshot.pendingExchanges > 0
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
}

function wireBackdropClose(modal) {
  modal?.addEventListener("click", event => {
    if (event.target === modal) closeModal(modal);
  });
}

globalThis.window?.addEventListener?.("notelyzer:error", event => {
  if (event?.detail) showError(String(event.detail), "error");
});

memory?.subscribe?.(renderMemory);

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
  if (!activeDocument || !deleteModal) return;
  if (deleteDocName) deleteDocName.textContent = activeDocument.filename;
  deleteModal.hidden = false;
});

deleteCancelBtn?.addEventListener("click", () => closeModal(deleteModal));
wireBackdropClose(deleteModal);

deleteConfirmBtn?.addEventListener("click", async () => {
  const doc = activeDocument;
  if (!doc || typeof deleteDocument !== "function") return;
  deleteConfirmBtn.disabled = true;
  try {
    uploadVersion++;
    await deleteDocument(doc.document_id);
    closeModal(deleteModal);
    clearWorkspaceUi();
    showError(`Deleted "${doc.filename}" from your account.`, "info");
  } catch (err) {
    closeModal(deleteModal);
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
  if (deleteModal && !deleteModal.hidden) closeModal(deleteModal);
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
  const memoryReady = memory?.openDocument(response.document_id);
  await viewer.openDocument(response);
  if (version !== uploadVersion) return;
  void memoryReady;
  chat.setDocument(response);
  watcherDocumentOpened();
}

export async function restoreCurrentDocument() {
  const version = uploadVersion;
  try {
    await showDocument(await getCurrentDocument(), version);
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
    await showDocument(await upload(file), version);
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
