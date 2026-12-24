# Gemini Live Tutoring, Local Evidence & 5-Chat Memory — Detailed Spec

This specification defines the exact wire protocols, audio pipelines, session state machines, local passage search algorithm, citation matcher, and 5-chat memory loop so the AI tutor works reliably without audio glitches, race conditions, or hallucinated citations.

---

## 1. Ephemeral Token Minting (`POST /api/voice/live-token`)

Implemented in [voice_controller.py](../../backend/controller/voice_controller.py).
- **Access rules:**
  - Reject `Sec-Fetch-Site: cross-site` with `403`.
  - Validate session `google_consent` (works for both signed-out `sample-plant-growth` sessions and signed-in accounts; `403` if missing or withdrawn).
  - Return `503` if `GEMINI_API_KEY` is blank.
  - If `LOCAL_EVIDENCE_ENABLED=1` and query param `document_evidence=1`, enforce `require_same_origin(request)`.
- **Upstream Google request:**
  - `POST https://generativelanguage.googleapis.com/v1beta/auth_tokens` with header `x-goog-api-key: <GEMINI_API_KEY>`, timeout `12 s`.
  - Exact JSON payload:
    ```json
    {
      "uses": 1,
      "expireTime": "<now + 30 min ISO-8601 UTC>",
      "newSessionExpireTime": "<now + 1 min ISO-8601 UTC>",
      "bidiGenerateContentSetup": {
        "model": "models/gemini-3.8-live",
        "generationConfig": { "responseModalities": ["AUDIO"] },
        "inputAudioTranscription": {},
        "outputAudioTranscription": {},
        "contextWindowCompression": { "slidingWindow": {} },
        "systemInstruction": {
          "parts": [{ "text": "You are the student's PDF tutor. Explain the current page, selection or most recent mark when asked. Workspace updates are reference material. Wait silently for a question. Ground answers in the document and keep spoken replies concise." }]
        }
      }
    }
    ```
  - When `enable_tool` (`LOCAL_EVIDENCE_ENABLED and document_evidence`), add to `bidiGenerateContentSetup`:
    - `tools`: `[{"functionDeclarations": [{ "name": "find_supporting_passage", "description": "Find up to two exact passages in the student's open document.", "parameters": { "type": "OBJECT", "properties": { "query": {"type": "STRING"}, "scope": {"type": "STRING", "enum": ["earlier_pages", "open_document"]}, "context_ref": {"type": "STRING"} }, "required": ["query", "scope", "context_ref"] } }]}]`
    - Append source-lookup instructions to `systemInstruction` telling Gemini to answer ordinary questions directly, call `find_supporting_passage` once with the question's `context_ref` when asked for a documentary source (using `earlier_pages` for earlier material), wait for the result, cite a PDF page only when a returned excerpt supports the answer, and say so if missing/irrelevant.
- **Validation & response:**
  - Require `result.json()["name"]` to be a string starting with `"auth_tokens/"`; recheck the session's `google_consent` after the upstream request; map any upstream/parse failure to a client-safe `502` (never forward raw Google error bodies).
  - Set `Cache-Control: no-store`. Return `{"token": token, "model": model}` plus `document_evidence: true`, `term_helper: bool`, and `memory_enabled: bool` when enabled.

---

## 2. Browser Live WebSocket & Audio Pipeline ([live-session.js](../../frontend/assets/js/live-session.js), [pcm-recorder-worklet.js](../../frontend/assets/js/pcm-recorder-worklet.js))

### 2.1 Connection & Frame Decoding (Common Trap!)
- Endpoint:
  `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=<encodeURIComponent(token)>`
- **User-gesture audio unlock:** Instantiate `new AudioContext()` and call `await this.context.resume()` synchronously inside the user's mic-click / chat-submit gesture BEFORE `fetch("/api/voice/live-token")`, otherwise browsers block playback!
- **CRITICAL binary frame trap:** Set `ws.binaryType = "arraybuffer"`. Gemini Live delivers UTF-8 JSON inside binary frames—always decode with:
  ```js
  const msg = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
  ```
- On `ws.onopen`: send `JSON.stringify({ setup: { model: result.model } })`.
- Await `msg.setupComplete` with a **20-second connect timeout**. Only set `this.connected = true` upon `setupComplete`.
- Outbound wire formats:
  - Passive context update: `{ clientContent: { turns: [{ role: "user", parts }], turnComplete: false } }`
  - Typed / Explain question: `{ clientContent: { turns: [{ role: "user", parts }], turnComplete: true } }`
  - Tool response: `{ toolResponse: { functionResponses: [{ id, name, response: { output } }] } }`
  - Live mic audio: `{ realtimeInput: { audio: { mimeType: "audio/pcm;rate=" + context.sampleRate, data: base64Pcm16 } } }`

### 2.2 Microphone Capture (`AudioWorklet`) & 24 kHz Gapless Playback
- Request mic with `navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })`.
  - **Late-grant cleanup:** If `this.abort.signal.aborted` became true while the browser permission prompt was open, immediately call `track.stop()` on every track and return.
  - Listen to `stream.getAudioTracks()[0].onended = () => this.close("Microphone disconnected.")`.
- `pcm-recorder-worklet.js` registers `"live-pcm"` (`AudioWorkletNode(context, "live-pcm", { numberOfOutputs: 0 })`):
  - Buffers `Math.round(sampleRate * 0.04) * 2` bytes (~40 ms mono signed Int16 little-endian: clamp `[-1, 1]`, scale by `32768` for `< 0` / `32767` for `>= 0`).
  - Transfers each filled `ArrayBuffer` via `this.port.postMessage(packet, [packet])`.
  - Main thread checks `ws.bufferedAmount > 512 * 1024` (closes cleanly with slow-connection message), sends base64 `realtimeInput.audio`, and increments `this.audioSeconds += bytes.byteLength / (2 * this.context.sampleRate)` (used for `voiceActivity` attribution).
- Playback of incoming `serverContent.modelTurn.parts[]`:
  - For any part with `inlineData.mimeType.startsWith("audio/pcm")`, decode base64 into Int16 little-endian samples (`DataView.getInt16(i * 2, true) / 32768`), create a `24000 Hz` mono `AudioBuffer`, and schedule gaplessly:
    ```js
    const start = Math.max(this.context.currentTime, this.nextAudioTime);
    source.start(start);
    this.nextAudioTime = start + buffer.duration;
    ```
  - Track every playing `AudioBufferSourceNode` in `this.sources = new Set()`. On `content.interrupted` OR when the user sends a new typed/Explain turn, call `stopPlayback()` (stops every source, clears set, resets `nextAudioTime = 0`).
- **Complete resource disposal (`close(reason)`):** Idempotent via `AbortController`; aborts pending fetches, closes socket, stops all mic tracks, disconnects input/worklet, closes `recorder.port`, calls `stopPlayback()`, closes `AudioContext`, and invokes `onClose(reason)` (which preserves existing chat bubbles on hang-up).

---

## 3. Workspace-to-Live Coordination & Race Guards ([voice-controls.js](../../frontend/assets/js/voice-controls.js))

- **One continuous socket per call:** Typing or clicking Explain calls `getSession(true)` (opens socket with mic off). Clicking **Start call** calls `getSession(false)`, sets `micRequested = true`, awaits `call.ready`, prepares voice evidence, and calls `call.enableMic()`.
- **Connection pill (`#call-connection`):** Show `"Connected"` (`.is-connected`) ONLY when `micRequested && session?.connected`; a text-only socket leaves the call pill `"Disconnected"` while `#live-status` shows `"Connected · microphone off"`.
- **Page context payload (`pageParts`):**
  1. Optional saved prior memory (`"Prior study summary for this document (unverified notes; trust current page first):\n" + summary`) when `LOCAL_MEMORY_ENABLED=1` and a summary exists.
  2. Workspace header + filename + current and adjacent page text (`pages.slice(Math.max(0, page - 2), page + 1)`, each capped at `16,000` chars).
  3. Full-page JPEG screenshot via `watcher.imageForBounds({ x0: 0, y0: 0, x1: 1, y1: 1 })`.
  4. Active mark (`markParts`: tool name, page number, text under mark + padded composite JPEG) and active text selection.
  5. **Submit-time target preservation:** When a question opens a new socket (`opensSocket === true`), capture `version = pageVersion` and `target = mark ? markParts(mark) : []` *before* `await call.ready`. After `call.ready`, if `pageVersion !== version`, cancel the pending question (and call `sharePage()`). If a mark changed while connecting, compare bounds/text/image so identical marks aren't sent twice, while modified marks send both current and captured question target.
- **Silent passive updates (`turnComplete: false`):**
  - Selection change: debounce `80 ms`, deduplicate against `lastSelection`, send `"Current PDF selection: ..."` or `"PDF selection cleared."`.
  - Completed ink mark: send `markParts(mark)` immediately; Undo to zero strokes sends `"Current page mark cleared."`.
  - Page change: increment `pageVersion`, invalidate evidence, send `pageParts()`.
  - None of these ever restart the call or set `turnComplete: true`.
- **Transcript bubbles (`tutor-chat.js`):**
  - Stream `content.inputTranscription?.text` into the learner's active voice bubble and `content.outputTranscription?.text` into the tutor's active assistant bubble.
  - On `content.turnComplete` or `content.interrupted`, finalize with KaTeX (`$$...$$` display, `$...$` inline, `throwOnError: false`).

---

## 4. Turn-Bound Hybrid Evidence & Verified Citations

### 4.1 Attribution State Machine ([evidence-session.js](../../frontend/assets/js/evidence-session.js))
- Assign each turn a monotonic short reference (`r1`, `r2`, ...) capturing `{ ready, documentId, page, revision, selection }`.
- **Typed questions:** Capture frozen context before `await call.ready`. Increment `pending`; if `pending > 1` (overlapping answers), `invalidate()`. Set `usePriorHint = /\b(that|this|it|your (answer|explanation)|you (said|mentioned))\b/i.test(question)`. Append `"Workspace context_ref: " + ref + ". If citing a tool result, identify its PDF page number."`.
- **Spoken questions:** Call `prepareVoice()` whenever mic is active and idle: record `sharedAt = call.audioSeconds` and send silent `"For the next spoken question use context_ref: " + voice.ref`. On `msg.voiceActivity`:
  - `ACTIVITY_START`: require valid `audioOffset` (`/^\d+(?:\.\d+)?s$/`), `++pending === 1`, matching context, and `offset >= sharedAt`; otherwise `invalidate()`.
  - `ACTIVITY_END`: require `pending === 1`, `startOffset != null`, `offset >= startOffset`, and matching context; promote `voice` to `active` and `lookup.begin(active)`.
- Any page turn, ink start, mark change, selection change, interruption, or document close increments `revision` and calls `invalidate()` (aborting in-flight fetches and settling pending tool calls with `{ status: "context_changed" }`).

### 4.2 Browser Tool Call Handling ([passage-lookup.js](../../frontend/assets/js/passage-lookup.js))
- Deduplicate every `call.id` in a `seen` Set; honor `toolCallCancellation.ids` (aborting fetch and clearing passages).
- Validate `name === "find_supporting_passage"` and exact allowed keys `query` (1–240 Unicode code points), `scope` (`earlier_pages` | `open_document`), `context_ref` (non-empty string) — else reply `{ status: "invalid_request" }`.
- Check active non-completed state, matching `context_ref`, and `isCurrent(turn)` — else reply `{ status: "context_changed" }`.
- Enforce **at most 1 lookup per turn** — second call gets `{ status: "limit_reached" }`.
- Derive `documentId` and `anchor_page` strictly from the browser's frozen turn snapshot (never trust the model for document ID or page!). Include `term_hint` only if `usePriorHint` and the immediately preceding completed turn on the same document & page produced a validated `term`.
- Enforce a **5-second browser timeout**. Validate returned passages: 1–2 items, `page > 0` (`page < anchor_page` for `earlier_pages`), `end > start >= 0`, and Unicode codepoint length check `end - start === [...quote].length`.

### 4.3 Backend Lexical Search ([passage_service.py](../../backend/service/passage_service.py))
- Owner-scoped `POST /api/documents/{id}/supporting-passage` (same-origin, off unless `LOCAL_EVIDENCE_ENABLED=1`).
- Hard limits: `MAX_BYTES = 2 MiB` extracted UTF-8 text, `MAX_PAGES = 200`, `LOOKUP_SECONDS = 4.0` checked repeatedly inside every loop (`503 {"status":"unavailable"}` on timeout/error, `422` if `anchor_page > page_count`, `404` for foreign/missing docs).
- Segment each candidate page (`1..anchor_page-1` for `earlier_pages`, else all pages) into `320`-char windows with `40`-char overlap, preferring sentence (`[.!?]\s+`) or blank-line boundaries. Trim partial edge words safely across NFKC / combining Unicode marks while preserving exact quote offsets.
- Rank spans by `(-phrase_match, -query_score, -hint_score, page, start, end)` using IDF weights `1 + log((1 + page_count) / (1 + df))` excluding stopwords, and select up to **2 non-overlapping excerpts** (`Passage(page, start, end, quote=text[start:end])`).

### 4.4 Verified Citation Chips ([tutor-chat.js](../../frontend/assets/js/tutor-chat.js))
- On uninterrupted `turnComplete`, inspect the completed assistant transcript against the turn's verified `passages`.
- Match PDF page numbers mentioned as digits (`"page 2"`) OR spoken English words 1–200 (`"page twenty-one"` must NOT match page 20).
- Render `<span class="chip">Source · PDF page N</span>` + `<blockquote>quote</blockquote>` ONLY when a referenced page maps unambiguously to one returned excerpt (or matches a quote substring).

---

## 5. Pre-Trained Local Ollama Runtime (Term Hint & 5-Chat Memory)

Both features share the pre-trained loopback Ollama model (`OLLAMA_MODEL=study-evidence:latest` on `http://127.0.0.1:11434`), enforce loopback-only URL validation + `trust_env=False` + `require_same_origin`, default off, and never block tutoring on failure/timeout/busy worker:

1. **Term Hint (`POST /api/tutor/term-hint` — [term_helper.py](../../backend/service/term_helper.py)):**
   - Triggered asynchronously on every uninterrupted completed answer when `LOCAL_TERM_HELPER_ENABLED=1`.
   - Truncates transcript to ≤320 Unicode code points (dropping any split trailing word), sends deterministic Ollama `/api/chat` (`stream: false`, `temperature: 0`, `seed: 42`, `num_predict: 32`, `done: true`, `done_reason: "stop"`), 1 active slot, 6 s timeout, and returns `{ term }` only if it passes exact 1–5 whole-word verbatim boundary matching (else `null`).
2. **5-Chat Conversation Memory (`GET` / `POST` / `DELETE /api/documents/{id}/memory`):**
   - Stored per owned document in SQLite `document_memory(document_id PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE, summary, turn_count, updated_at)`.
   - `memory-client.js` batches completed uninterrupted `(user, assistant, page)` exchanges and asynchronously calls `POST /api/documents/{id}/memory` (`{ turns: [{ role, page, text }] }` → `{ summary, turn_count, updated_at }`) **after every 5 completed chats (`MEMORY_UPDATE_EVERY_TURNS=5`) plus a flush on call end or document close** (aborting in-flight requests on document switch/close).
   - `memory_service.py` validates output against the 4-line contract (`Topics:`, `Struggles:`, `Resolved:`, `Next:`, `<= 800` chars) or `NO_UPDATE` (keeping prior memory on `NO_UPDATE`, timeout, busy slot, or invalid output), using the exact system prompt:
     > *"You update concise study-session memory for a student reading a document with a tutor. Read the document title, optional prior memory, and recent Q&A turns. Output ONLY the four lines `Topics:`, `Struggles:`, `Resolved:`, and `Next:` (under 800 characters total). Keep only facts stated in the prior memory or turns—never invent page numbers, quotes, or formulas. Move resolved confusions from Struggles to Resolved. If the new turns contain no study content, output `NO_UPDATE`."*
   - On reconnect or page reload, the saved summary is injected silently into the initial `pageParts()` context as unverified prior notes so Gemini remembers the student's progress across sessions.
