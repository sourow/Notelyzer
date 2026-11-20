/** App wiring (Task 4): upload → viewer. Chat arrives in tutor-chat.js (Task 5),
 *  voice controls in voice-controls.js (Spec §5.5 demo slice), the live
 *  watcher (ink, pills, crops) in watcher.js (Spec §4.2 demo slice). */

import { upload } from "./api.js";
import { viewer } from "./document-viewer.js";
import { chat } from "./tutor-chat.js";
import { watcherDocumentOpened } from "./watcher.js";
import { closeDocumentSession } from "./voice-controls.js";

const fileInput = document.getElementById("file-input");
const uploadBtn = document.getElementById("upload-btn");
const docTitle = document.getElementById("doc-title");
const tutorContext = document.getElementById("tutor-context");

uploadBtn.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", async () => {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = ""; // allow re-uploading the same file
  if (!file) return;
  await handleUpload(file);
});

async function handleUpload(file) {
  uploadBtn.disabled = true;
  uploadBtn.textContent = "Uploading…";
  try {
    const response = await upload(file);
    closeDocumentSession();
    docTitle.textContent = response.filename;
    tutorContext.textContent = `Active context: page 1 of ${response.page_count}`;
    await viewer.openDocument(response);
    chat.setDocument(response); // reset chat history for the new document
    watcherDocumentOpened(); // show the Select / Pen / Highlighter toolbar
  } catch (err) {
    // Server message for unsupported / encrypted / oversized uploads (plan Step 3).
    alert(`Upload failed: ${err.message}`);
  } finally {
    uploadBtn.disabled = false;
    uploadBtn.textContent = "Upload document";
  }
}

// Chat context chip follows the viewed page (full wiring in Task 5).
viewer.onPageChange = (n) => {
  if (viewer.pageCount > 0) {
    tutorContext.textContent = `Active context: page ${n} of ${viewer.pageCount}`;
  }
};
