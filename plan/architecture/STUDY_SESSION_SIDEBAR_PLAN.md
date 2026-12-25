# Plan: Collapsible Left Study Sessions Sidebar + Per-Session Local-LLM Memory

## 1. Goal Description

Add a ChatGPT-style **collapsible left sidebar** to Notelyzer’s study workspace ([index.html](file:///E:/vscode/Notelyzer/frontend/index.html)) so a logged-in student can:
- See all their saved **study sessions** (one persistent session per uploaded PDF/image in SQLite),
- Create a **new session** (`+ New chat / document`) via the upload picker,
- **Switch** cleanly between saved sessions with one click (restoring the document, its saved chat history, and its isolated Local-LLM rolling conversation summary), and
- **Delete** either the active session or any inactive session directly from the sidebar (cascading document bytes, pages, chat history, and `document_memory` in SQLite).

This builds directly on Notelyzer’s existing SQLite schema (`documents`, `document_pages`, `document_chunks`, `tutor_turns`, `document_memory`) — **zero database schema migrations required**.

---

## 2. How Local-LLM Conversation Memory Behaves Across Sessions

Each study session (`document_id`) owns an isolated `document_memory` row (`Topics / Struggles / Resolved / Next`) updated by loopback Ollama (`study-evidence:latest`) every **5 completed uninterrupted chats** (`MEMORY_UPDATE_EVERY_TURNS=5`) plus automatic flush on call end or session switch.

```mermaid
sequenceDiagram
    participant U as Student
    participant UI as Workspace + Sidebar (app.js)
    participant MC as memory-client.js
    participant API as FastAPI + SQLite
    participant OL as Ollama (study-evidence:latest)
    participant GL as Gemini Live WSS

    Note over UI,MC: Active Session A (3 unsaved exchanges queued)
    U->>UI: Click Session B in left sidebar
    UI->>MC: closeDocument() for Session A
    MC->>API: POST /api/documents/{A}/memory (keepalive: true)
    API->>OL: Summarize Session A's 3 pending turns
    OL-->>API: Updated 4-line summary for A (saved to SQLite)
    UI->>GL: Close Session A socket & mic
    par Parallel Session B Load (awaited before chat unlocks)
        UI->>API: GET /api/documents/{B} (touches last_access_at)
        UI->>MC: openDocument(B) -> GET /api/documents/{B}/memory
        UI->>API: GET /api/documents/{B}/turns
    end
    Note over UI,MC: Session B summary is guaranteed loaded before first turn
    U->>GL: Ask question on Session B
    GL-->>U: Grounded answer using ONLY Session B's memory & page
```

### Mandatory Memory Invariants
1. **Flush-on-switch without blocking UI:** Leaving Session A with `1..4` queued exchanges immediately triggers `POST /api/documents/{A}/memory` (`keepalive: true`) in the background so partial progress is never lost before reaching the 5-chat threshold.
2. **Zero cross-session bleed (race-safe `flushToken`):**
   - `memory-client.js` tracks a monotonic `flushToken` and resets `this.flushing = false` synchronously inside `openDocument()`, `closeDocument()`, and `discardDocument()`.
   - A late or aborted response for Session A checks `this.documentId === docId` and `token === this.flushToken` before touching any state — so Session A can **never** overwrite Session B’s summary or stall Session B’s next flush.
3. **Guaranteed preload before first Gemini Live turn:** `showDocument()` awaits `Promise.all([viewer.openDocument(doc), memory?.openDocument(doc.document_id), loadTurns(doc.document_id)])` so Session B’s saved `document_memory` is ready **before** `chat.setDocument(doc)` enables questions and **before** `voice-controls.js` sends initial `pageParts()`.
4. **No orphan flush on delete (`discardDocument()`):**
   - Deleting the **active** session calls `memoryClient.discardDocument()` (aborts in-flight requests and drops pending turns **without** posting to `/memory`), then `DELETE /api/documents/{id}` cascades `document_memory` and `tutor_turns` in SQLite.
   - Deleting an **inactive** session from the sidebar calls `DELETE /api/documents/{id}` and removes that row from the sidebar **without** interrupting the active session’s PDF view, Gemini Live call, or memory state.
5. **Live sidebar memory badge:** `GET /api/documents` does a `LEFT JOIN document_memory` so each sidebar row shows a subtle indicator (e.g., `Memory · 5 turns`) whenever that session has a saved Local-LLM summary, and updates automatically when `memoryClient` emits a flush/clear snapshot.
6. **Reload remembers last opened session:** Opening any session via `GET /api/documents/{id}` updates `last_access_at`, and `GET /api/documents/current` orders by `last_access_at DESC, created_at DESC, rowid DESC LIMIT 1` so refreshing the page reopens whichever session the user switched to last.

---

## 3. Proposed File-by-File Changes

### Component A — Backend Persistence & API Routes

#### [MODIFY] [document_repository.py](file:///E:/vscode/Notelyzer/backend/service/document_repository.py)
1. **Add `list_documents(*, user_id)`:**
   ```python
   def list_documents(*, user_id):
       """List owned active persistent study sessions with memory status."""
       with db.transaction() as connection:
           rows = connection.execute(
               """SELECT d.id, d.filename, d.doc_type, d.page_count,
                         d.created_at, d.last_access_at,
                         m.turn_count AS memory_turn_count,
                         m.updated_at AS memory_updated_at,
                         (m.summary IS NOT NULL AND length(trim(m.summary)) > 0) AS has_memory
                  FROM documents d
                  LEFT JOIN document_memory m ON m.document_id = d.id
                  WHERE d.user_id = ? AND d.persistent = 1 AND d.status = 'active'
                  ORDER BY d.last_access_at DESC, d.created_at DESC, d.rowid DESC""",
               (user_id,),
           ).fetchall()
       return [
           {
               "document_id": row["id"],
               "filename": row["filename"],
               "doc_type": row["doc_type"],
               "page_count": int(row["page_count"]),
               "created_at": float(row["created_at"]),
               "last_access_at": float(row["last_access_at"]),
               "has_memory": bool(row["has_memory"]),
               "memory_turn_count": int(row["memory_turn_count"] or 0),
               "memory_updated_at": (
                   float(row["memory_updated_at"])
                   if row["memory_updated_at"] is not None
                   else None
               ),
           }
           for row in rows
       ]
   ```
2. **Update `current_document(*, user_id)` ordering:**
   - Change `ORDER BY created_at DESC, rowid DESC LIMIT 1` → `ORDER BY last_access_at DESC, created_at DESC, rowid DESC LIMIT 1` so reloading reopens the last-selected sidebar session (newly uploaded documents also set `last_access_at = now`, preserving existing upload-then-reload behavior).
3. **Reuse existing `load_document(document_id, user_id=...)`, `append_exchange(...)`, and `get_history(...)`:**
   - Increase `get_history` default/passed `limit` (e.g., `limit=40`) and keep `_append_turns` retention ceiling `max(settings.HISTORY_TURNS * 2, 40)` so switching back to a session restores full readable conversation history while HTTP tutor context still slices to `settings.HISTORY_TURNS`.

#### [MODIFY] [documents_controller.py](file:///E:/vscode/Notelyzer/backend/controller/documents_controller.py)
Register in exact order so static path `/api/documents/current` is **never** shadowed by `/api/documents/{document_id}`:
1. `GET /api/documents` — returns `{"documents": document_repository.list_documents(user_id=user["id"])}` with `Cache-Control: no-store`.
2. `GET /api/documents/current` — unchanged path, now returns the most recently accessed active persistent document (`204` if none).
3. `GET /api/documents/{document_id}` — returns `document_repository.load_document(document_id, user_id=user["id"])` (`404` on `FileNotFoundError`), touching `last_access_at` and setting `Cache-Control: no-store`.
4. `GET /api/documents/{document_id}/turns` — verifies ownership via `load_document` / `source_metadata` (`404` for foreign/missing docs) and returns `{"turns": document_repository.get_history(document_id, limit=40, user_id=user["id"])}` (`Cache-Control: no-store`).
5. `POST /api/documents/{document_id}/turns` — accepts `{question: str, answer: str}` (validated non-empty, bounded length), enforces `require_same_origin(request)`, calls `document_repository.append_exchange(document_id, question, answer, user_id=user["id"])` (`404` for foreign/missing), and returns `204` (`Cache-Control: no-store`).

---

### Component B — Frontend API, Memory Client & Chat History

#### [MODIFY] [api.js](file:///E:/vscode/Notelyzer/frontend/assets/js/api.js)
Add 4 small same-origin fetch helpers:
- `listDocuments()` → `GET /api/documents` (`cache: "no-store"`, returns array).
- `getDocument(documentId)` → `GET /api/documents/{id}` (`cache: "no-store"`).
- `getDocumentTurns(documentId)` → `GET /api/documents/{id}/turns` (`cache: "no-store"`, returns array, gracefully returns `[]` on error).
- `saveDocumentExchange(documentId, question, answer)` → `POST /api/documents/{id}/turns` (`credentials: "same-origin"`).

#### [MODIFY] [memory-client.js](file:///E:/vscode/Notelyzer/frontend/assets/js/memory-client.js)
1. Add `this.flushToken = 0;` in `constructor`.
2. In `openDocument(documentId)` and `closeDocument()`:
   - Increment `this.flushToken++` and reset `this.flushing = false` synchronously so an aborted prior flush cannot block or mutate the newly opened session.
3. In `flush({ keepalive = false })`:
   - Capture `const token = this.flushToken;` (for non-keepalive flushes) and only clear `this.flushing = false` / mutate `this.summary` when `this.documentId === docId` (and `keepalive || token === this.flushToken`).
   - On successful `keepalive: false` flush, keep notifying subscribers so `app.js` updates the active session’s memory badge in the sidebar.
4. Add `discardDocument()`:
   - Identical cleanup to `closeDocument()`, **without** firing `this.flush({ keepalive: true })` — used strictly before/during `DELETE /api/documents/{id}` so deleted sessions never receive a trailing `POST /memory`.

#### [MODIFY] [tutor-chat.js](file:///E:/vscode/Notelyzer/frontend/assets/js/tutor-chat.js)
Add `chat.loadHistory(turns)`:
- Clears any `.chat-empty` placeholder and renders saved `{role, content}` entries (`user` and `assistant` bubbles) using `addBubble`, applying `renderMathIntoElement` on assistant bubbles and scrolling to the bottom.

#### [MODIFY] [voice-controls.js](file:///E:/vscode/Notelyzer/frontend/assets/js/voice-controls.js)
Update `chat.onExchangeComplete`:
```js
chat.onExchangeComplete = (userText, assistantText, page) => {
  memory?.recordExchange(userText, assistantText, page);
  if (viewer.documentId && typeof saveDocumentExchange === "function") {
    void saveDocumentExchange(viewer.documentId, userText, assistantText).catch(() => {});
  }
};
```
*(Guarded with `typeof saveDocumentExchange === "function"` so existing VM sandbox tests in `frontend/tests/` continue to pass unchanged.)*

---

### Component C — Collapsible Left Sidebar UI & Workspace Coordination

#### [MODIFY] [index.html](file:///E:/vscode/Notelyzer/frontend/index.html)
1. Add a clean sidebar toggle button (`#sidebar-toggle-btn`, `aria-controls="session-sidebar"`, `aria-expanded="true"`) on the left of `.topbar-primary` beside the Notelyzer brand.
2. Inside `<main class="workspace-layout">`, prepend `<aside id="session-sidebar" class="session-sidebar" aria-label="Study sessions">`:
   - Header row with `"Study sessions"` label + `#new-session-btn` (`+ New`) button.
   - `<ul id="session-list" class="session-list">` (populated via `textContent` only — zero raw `innerHTML`).
   - Empty state message when no documents have been uploaded yet.
3. Add a mobile backdrop (`#sidebar-backdrop`) for small screens (`<= 960px`) so the sidebar slides over cleanly instead of squeezing the PDF reader.

#### [MODIFY] [style.css](file:///E:/vscode/Notelyzer/frontend/assets/css/style.css)
- Define `--sidebar-w: 256px;` in `:root`.
- Update `.workspace-layout` desktop grid:
  - Default open: `grid-template-columns: var(--sidebar-w) minmax(0, 1fr) var(--panel-w);`
  - Collapsed (`.workspace-layout.sidebar-collapsed`): `grid-template-columns: minmax(0, 1fr) var(--panel-w);` with `.session-sidebar { display: none; }`
- On screens `<= 960px`: keep single-column stacked reader+tutor layout and style `.session-sidebar` as a crisp slide-over drawer (`position: fixed; left: 0; top: ...; bottom: 0; width: min(290px, 85vw); z-index: 60;`).
- Style `.session-item`, `.session-item.is-active` (teal left accent bar + `--accent-soft` fill), `.session-meta` (`PDF · 12p`), `.session-memory-chip` (`Memory · 5 turns`), and per-item ghost delete button (visible on hover/focus/active).

#### [MODIFY] [app.js](file:///E:/vscode/Notelyzer/frontend/assets/js/app.js)
1. **Maintain `sessions = []` and `pendingDeleteDoc = null`:**
   - Guard all sidebar DOM queries (`sessionSidebar`, `sessionList`, `sidebarToggleBtn`, `newSessionBtn`) and API imports (`typeof listDocuments === "function"`, `typeof getDocument === "function"`, `typeof getDocumentTurns === "function"`) so `upload-startup.test.cjs` stays 100% green.
2. **On startup (`restoreCurrentDocument()`):**
   - Load `listDocuments()` and `getCurrentDocument()` in parallel, render the sidebar, and open the current document via `showDocument()`.
3. **On session switch (`switchSession(documentId)`):**
   - Ignore if `documentId === activeDocument?.document_id`.
   - Increment `const version = ++uploadVersion;`, fetch `getDocument(documentId)`, and pass to `showDocument(doc, version)`.
   - Inside `showDocument(response, version)`:
     - Calls `memory?.closeDocument()` (flushes outgoing session’s pending turns with `keepalive: true`) and `closeDocumentSession()`.
     - Runs `await Promise.all([viewer.openDocument(response), memory?.openDocument(response.document_id), loadTurns(response.document_id)])`.
     - Re-checks `if (version !== uploadVersion) return;` before calling `chat.setDocument(response)`, `chat.loadHistory(turns)`, and `watcherDocumentOpened()`.
     - Updates active highlight in the sidebar (and auto-closes the drawer on mobile widths).
4. **On `+ New` click:**
   - Triggers `fileInput.click()` (same picker as `Upload document`), and after `handleUpload()` succeeds, refreshes `sessions` so the newly uploaded document appears at the top of the left sidebar as active.
5. **On Delete (from either topbar `Delete` button OR a sidebar row’s delete button):**
   - Opens `#delete-modal` targeting `pendingDeleteDoc` (either active or inactive!).
   - On confirm:
     - **If deleting active doc:** `uploadVersion++`, call `memory?.discardDocument()` (no trailing flush!), call `deleteDocument(target.document_id)`, clear workspace, refresh `sessions`, and automatically switch to `sessions[0]` if another session exists.
     - **If deleting inactive doc:** call `deleteDocument(target.document_id)` and remove it from `sessions` without disturbing the active document, active Gemini Live call, or active memory!
6. **Live memory badge sync:**
   - Inside `renderMemory(snapshot)`, update the active session’s `has_memory` and `memory_turn_count` in `sessions` and re-render the sidebar row when memory changes (after 5-chat auto-flush, manual "Update now", or "Clear memory").
7. **Collapsible state:**
   - Toggle `.sidebar-collapsed` on `.workspace-layout` via `#sidebar-toggle-btn`, persisting desktop preference in `localStorage` (`notelyzer:sidebar-collapsed`, defaulting to open on wide desktops `>= 1180px` and collapsed on narrow viewports).

#### [MODIFY] Module Cache-Busting (`?v=20261225-sidebar` or keep unified `?v=20261225-editorial`)
- Keep all ES module imports from `index.html` on **one identical query version** verified by [module-version.test.cjs](file:///E:/vscode/Notelyzer/frontend/tests/module-version.test.cjs).

---

## 4. Verification Plan

### Automated Tests
1. **New backend suite `backend/tests/test_session_sidebar.py`:**
   - `GET /api/documents` returns only the authenticated user’s active persistent documents ordered by `last_access_at DESC`, with accurate `has_memory` and `memory_turn_count`.
   - `GET /api/documents/{id}` loads an owned document, updates `last_access_at` (so `GET /api/documents/current` now returns it on reload), and returns `404` for foreign or deleted IDs.
   - `GET` / `POST /api/documents/{id}/turns` saves and restores user/assistant turns, enforces owner isolation (`404` for foreign user) and same-origin protection, and cascades cleanly on `DELETE /api/documents/{id}`.
   - Deleting an inactive document cascades its `document_memory` and `tutor_turns` while leaving another document’s memory and turns untouched.
2. **Update `frontend/tests/memory-client.test.cjs`:**
   - Verify `discardDocument()` aborts in-flight calls and drops pending turns **without** issuing a `POST /memory` flush.
   - Verify rapid Session A → Session B switching flushes A with `keepalive: true`, resets `flushing` cleanly, and never lets a late response from A overwrite B’s memory.
3. **Run full suites:**
   ```powershell
   .\backend\.venv\Scripts\python.exe -m pytest -q backend/tests tests
   node --test frontend/tests/*.test.cjs
   ```

### Manual Verification
1. Sign in and upload **two PDFs** (`Doc A` and `Doc B`) → confirm both appear in the left sidebar with `Doc B` active.
2. Switch to `Doc A` → ask 2 questions → switch back to `Doc B`:
   - Confirm `Doc A`’s pending turns flush to Ollama (`document_memory`) in the background and `Doc A` gets a `Memory` badge in the sidebar.
   - Confirm `Doc B` opens with its own empty/saved memory and **zero** text or memory leaked from `Doc A`.
3. Refresh the browser (`F5`) → confirm `Doc B` (the last opened session) reopens automatically with its saved chat bubbles and memory.
4. Click Delete on **inactive** `Doc A` in the sidebar → confirm `Doc A` disappears while `Doc B` stays open uninterrupted.
5. Collapse/expand the sidebar on desktop and test the slide-over drawer at mobile width (`F12`).
