/** Same-origin document upload, restoration, and deletion. */

async function parseError(response) {
  try {
    const body = await response.json();
    if (body && body.detail) return String(body.detail);
  } catch (_) {
    /* non-JSON error body — fall through */
  }
  return `${response.status} ${response.statusText}`;
}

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

/** Permanently remove an owned document (and its history/memory) from SQLite. */
export async function deleteDocument(documentId) {
  const response = await fetch(
    `/api/documents/${encodeURIComponent(documentId)}`,
    { method: "DELETE", credentials: "same-origin" },
  );
  if (!response.ok) throw new Error(await parseError(response));
}
