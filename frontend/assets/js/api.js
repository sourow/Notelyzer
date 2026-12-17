/** Backend API wrapper — same origin, no CORS surface (plan Task 4). */

async function parseError(response) {
  try {
    const body = await response.json();
    if (body && body.detail) return String(body.detail);
  } catch (_) {
    /* non-JSON error body — fall through */
  }
  return `${response.status} ${response.statusText}`;
}

/** POST multipart upload. Resolves the upload response, rejects with the
 *  server's human-readable message (unsupported type, encrypted PDF, …). */
export async function upload(file) {
  const form = new FormData();
  form.append("file", file, file.name);
  const response = await fetch("/api/documents/upload", {
    method: "POST",
    body: form,
  });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

/** Latest persistent upload belonging to the current session's account. */
export async function getCurrentDocument() {
  const response = await fetch("/api/documents/current", { cache: "no-store" });
  if (response.status === 204) return null;
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

/** URL of the original/normalized document file (for <img> or PDF.js). */
export function fileUrl(documentId) {
  return `/api/documents/${documentId}/file`;
}

/** POST recorded audio → {text} (voice transcribe, Spec §6). */
export async function transcribeAudio(blob) {
  const form = new FormData();
  form.append("file", blob, "recording.webm");
  const response = await fetch("/api/voice/transcribe", {
    method: "POST",
    body: form,
  });
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

/** POST text → mp3 audio blob (voice speak, Spec §6). */
export async function speakText(text) {
  const response = await fetch("/api/voice/speak", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  if (!response.ok) throw new Error(await parseError(response));
  return response.blob();
}
