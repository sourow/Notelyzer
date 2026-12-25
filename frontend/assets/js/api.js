/** Same-origin document upload, session listing, restoration, turns, and deletion. */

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

/** List all active persistent study sessions owned by the current account. */
export async function listDocuments() {
  const response = await fetch("/api/documents", {
    cache: "no-store",
    credentials: "same-origin",
  });
  if (!response.ok) throw new Error(await parseError(response));
  const body = await response.json();
  return Array.isArray(body?.documents) ? body.documents : [];
}

/** Latest accessed persistent upload belonging to the current session's account. */
export async function getCurrentDocument() {
  const response = await fetch("/api/documents/current", { cache: "no-store" });
  if (response.status === 204) return null;
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

/** Load one owned document by ID and promote its last_access_at timestamp. */
export async function getDocument(documentId) {
  const response = await fetch(
    `/api/documents/${encodeURIComponent(documentId)}`,
    { cache: "no-store", credentials: "same-origin" },
  );
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

/** Fetch saved chat turns for an owned document; degrades gracefully to []. */
export async function getDocumentTurns(documentId) {
  try {
    const response = await fetch(
      `/api/documents/${encodeURIComponent(documentId)}/turns`,
      { cache: "no-store", credentials: "same-origin" },
    );
    if (!response.ok) return [];
    const body = await response.json();
    return Array.isArray(body?.turns) ? body.turns : [];
  } catch (_) {
    return [];
  }
}

/** Persist one completed user/assistant exchange for an owned document. */
export async function saveDocumentExchange(documentId, question, answer) {
  const response = await fetch(
    `/api/documents/${encodeURIComponent(documentId)}/turns`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, answer }),
    },
  );
  if (!response.ok) throw new Error(await parseError(response));
}

/** Permanently remove an owned document (and its history/memory) from SQLite. */
export async function deleteDocument(documentId) {
  const response = await fetch(
    `/api/documents/${encodeURIComponent(documentId)}`,
    { method: "DELETE", credentials: "same-origin" },
  );
  if (!response.ok) throw new Error(await parseError(response));
}

/** List saved AI deep-explanation whiteboard pages for an owned document. */
export async function listWhiteboardPages(documentId) {
  try {
    const response = await fetch(
      `/api/documents/${encodeURIComponent(documentId)}/whiteboard`,
      { cache: "no-store", credentials: "same-origin" },
    );
    if (!response.ok) return [];
    const body = await response.json();
    return Array.isArray(body?.pages) ? body.pages : [];
  } catch (_) {
    return [];
  }
}

/** Generate and persist a new deep-explanation whiteboard page for a mark/selection or continuation. */
export async function explainDeeply(documentId, payload) {
  const response = await fetch(
    `/api/documents/${encodeURIComponent(documentId)}/whiteboard/explain`,
    {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

/** Edit an existing whiteboard page in place (or restore a prior SVG/notes snapshot). */
export async function editWhiteboardPage(documentId, pageId, payload) {
  const response = await fetch(
    `/api/documents/${encodeURIComponent(documentId)}/whiteboard/${encodeURIComponent(pageId)}`,
    {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  if (!response.ok) throw new Error(await parseError(response));
  return response.json();
}

/** Delete one saved whiteboard page from an owned document. */
export async function deleteWhiteboardPage(documentId, pageId) {
  const response = await fetch(
    `/api/documents/${encodeURIComponent(documentId)}/whiteboard/${encodeURIComponent(pageId)}`,
    { method: "DELETE", credentials: "same-origin" },
  );
  if (!response.ok) throw new Error(await parseError(response));
}
