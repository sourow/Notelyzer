/** App wiring (Task 4): upload → viewer. Chat arrives in tutor-chat.js (Task 5),
 *  voice controls in voice-controls.js (Spec §5.5 demo slice), the live
 *  watcher (ink, pills, crops) in watcher.js (Spec §4.2 demo slice). */

import { getCurrentDocument, upload } from "./api.js?v=20261217-upload";
import { viewer } from "./document-viewer.js?v=20261217-upload";
import { chat } from "./tutor-chat.js?v=20261217-upload";
import { watcherDocumentOpened } from "./watcher.js?v=20261217-upload";
import { closeDocumentSession } from "./voice-controls.js?v=20261217-upload";

const fileInput = document.getElementById("document-file-input");
const uploadBtn = document.getElementById("upload-document-btn");
const docTitle = document.getElementById("doc-title");
const tutorContext = document.getElementById("tutor-context");

let uploadVersion = 0;

uploadBtn.addEventListener("click", () => fileInput.click());
uploadBtn.disabled = false; // Enable only after the picker listener is installed.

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
  closeDocumentSession();
  viewer.closeDocument();
  docTitle.textContent = "No document";
  tutorContext.textContent = "";
  document.getElementById("live-status").textContent = "";
  document.getElementById("chat-input").value = "";
  fileInput.value = "";
  chat.setDocument();
  uploadBtn.disabled = false;
  uploadBtn.textContent = "Upload document";
});

async function showDocument(response, version) {
  if (!response || version !== uploadVersion) return;
  closeDocumentSession();
  docTitle.textContent = response.filename;
  tutorContext.textContent = `Active context: page 1 of ${response.page_count}`;
  await viewer.openDocument(response);
  if (version !== uploadVersion) return;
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
  uploadBtn.disabled = true;
  uploadBtn.textContent = "Uploading…";
  try {
    await showDocument(await upload(file), version);
  } catch (err) {
    // Server message for unsupported / encrypted / oversized uploads (plan Step 3).
    if (version === uploadVersion) alert(`Upload failed: ${err.message}`);
  } finally {
    if (version === uploadVersion) {
      uploadBtn.disabled = false;
      uploadBtn.textContent = "Upload document";
    }
  }
}

// Chat context chip follows the viewed page (full wiring in Task 5).
viewer.onPageChange = (n) => {
  if (viewer.pageCount > 0) {
    tutorContext.textContent = `Active context: page ${n} of ${viewer.pageCount}`;
  }
};
