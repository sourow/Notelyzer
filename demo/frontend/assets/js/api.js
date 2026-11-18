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

/** URL of the original/normalized document file (for <img> or PDF.js). */
export function fileUrl(documentId) {
  return `/api/documents/${documentId}/file`;
}
