# Notelyzer — AI Study Workspace Project Architecture

**Version 2.8 · Student study workspace with simple account login, hybrid local evidence and SQLite storage**

Use `demo/` for setup, development, and testing of the current workspace. It runs on desktop and tablet browsers. A student can open a PDF or image, select text or circle a detail, then type or speak a question about it. The demo’s reader, watcher, and tutor are described below. Full-product targets are labeled where they extend that behavior. [Demo setup](../demo/README.md) · [Demo status](../demo/DEMO_PLAN.md)

---

## 1. Product Vision

The document and the student's working area are the central interface. The browser watcher collects the page, selection, and ink that give the tutor context for a question.

The full workspace is designed to support these student activities.

1. **Open study materials.** Read digital PDFs, scanned lecture notes, and textbook photos. Blank scratchpads are a full-product target.
2. **Interact naturally with mouse or stylus:** Select digital text with mouse, or highlight, circle, and annotate with an S-Pen or Apple Pencil.
3. **Live Document & Stylus Watcher:** The system automatically detects when text is highlighted or a region is circled, and presents unobtrusive smart action pills (`[💡 Explain]`, `[🇧🇩 বাংলা]`, `[✍️ Check Math]`, `[❓ Quiz]`).
4. **Solve handwritten mathematics:** Scribble algebraic problems or solutions on the math canvas; the Multimodal AI identifies mistakes line-by-line and suggests the next step with beautiful LaTeX rendering.
5. **Ask questions via voice or text:** Speak naturally in English, Bangla, or Banglish; receive instant audio playback and formatted text explanations without losing document context.

### Design Principles

- **Response-time target.** Aim for under two seconds from submitting a question or finishing an utterance to the first visible Gemini transcript text in chat. Measure this on the deployed product before reporting achieved latency.
- **Layered Inking:** Keep original document content completely separate from stylus ink and highlighter strokes for non-destructive visual diffing.
- **Grounded & Contextual:** Answers are anchored to the active page and the student's exact visual selection or stroke bounding box.
- **Student control.** The demo displays explanations beside the page. The planned handwriting workflow previews a separate annotation and asks the student to accept it before adding it to the page (§5.4).
- **Language roadmap.** The full design includes Bangla and Banglish. English is the initial voice target (§9.1).

---

## 2. High-Level Architecture

In the demo, FastAPI handles the document and issues the browser a single-use Gemini Live credential. The browser opens the Live connection and sends the student's page evidence and questions directly to Gemini. [FastAPI entry point](../demo/backend/app.py) · [Token issuer](../demo/backend/controller/voice_controller.py) · [Live connection](../demo/frontend/assets/js/live-session.js)

```mermaid
flowchart LR
    Reader["Browser reader and watcher"] -->|Upload document| API["FastAPI"]
    API -->|Original file and page metadata| Reader
    API -->|Source file and pages.json| Store["Document directory"]
    Reader -->|Selection, page and mark| Session["Browser Live session"]
    Mic["Microphone and AudioWorklet"] -->|PCM audio| Session
    Session -->|Request Live token| API
    API -->|Mint token with server key| Auth["Google token service"]
    Auth -->|Single-use token| API
    API -->|Token and model| Session
    Session -->|Evidence, questions and optional mic audio| Gemini["Gemini Live"]
    Gemini -->|Audio, tutor transcript and turn events| Session
    Session -->|Play audio and update chat| Panel["Tutor panel and speakers"]
```

At connection and page changes, the browser shares the rendered page with text from the current and adjacent pages. Selection changes and finished marks update the open session silently. A typed question, an Explain action, or a spoken question asks for an answer. Turning a page keeps the connection open. Ending the call releases audio resources and keeps the visible conversation. Closing or replacing the document ends its session and resets chat. [Page and question handling](../demo/frontend/assets/js/voice-controls.js) · [Document lifecycle](../demo/frontend/assets/js/app.js)

### 2.1 Current laptop and SQLite-backed hybrid mode

The single-user laptop setup runs FastAPI on loopback, with an optional LoRA-merged LiquidAI LFM2.5-1.2B-Instruct (Q4_K_M) helper served by Ollama on `127.0.0.1:11434`. Ordinary questions go directly to Gemini Live. Gemini interprets the page, marks and speech and gives the complete explanation. The browser plays its audio and streams its transcript directly into chat. [Hybrid tutor plan](HYBRID_TUTOR.md)

```mermaid
flowchart LR
    Gemini["Gemini Live"] -->|Audio and transcript| Chat["Browser chat and speakers"]
    Chat -.->|After an uninterrupted answer| Helper["Optional local term helper"]
    Helper -.->|Validated term for a later follow-up| Search["Laptop FastAPI searches the open PDF"]
    Gemini -->|Source request via the browser| Search
    Search -->|Verified excerpts and pages via the browser| Gemini
```

New uploads store original source bytes in SQLite in 1 MiB chunks, alongside extracted page text, ownership metadata, completed tutor turns and usage records. The database preserves source hashes and exact page/character offsets. Existing `pages.json` documents are migrated lazily or through the idempotent migration script. [SQLite implementation](../backend/service/db.py) · [Document repository](../backend/service/document_repository.py)

---

## 3. Technology Stack

| Layer | Demo implementation |
|---|---|
| Reader | HTML, CSS and JavaScript ES modules. PDF.js renders PDFs and their selectable text layer. Images use the same document canvas. |
| Ink | Pointer Events capture normalized points for pen and highlighter on one ink canvas. The tools use fixed widths. Undo removes the last stroke. |
| Tutor | Typed questions, Explain, and live voice use the same Gemini Live transport. Web Audio plays the answer and the chat panel renders the tutor transcript with KaTeX on completion or interruption. |
| Service and storage | FastAPI serves the frontend and API. PyMuPDF extracts PDF text. Each upload gets a directory containing the source file and UTF-8 page metadata. |

### 3.1 Provider routing

The browser requests `POST /api/voice/live-token`. FastAPI uses its server-side `GEMINI_API_KEY` to mint a token constrained to `models/gemini-3.8-live`, AUDIO output, input/output transcription, and sliding-window compression. Students can type with the microphone off. The token endpoint can additionally declare `find_supporting_passage` when `LOCAL_EVIDENCE_ENABLED` and the browser opt-in are both present. [Token configuration](../backend/controller/voice_controller.py) · [Chat events](../frontend/assets/js/tutor-chat.js)

Legacy HTTP tutor and recorded-audio routes remain optional compatibility paths. The local Ollama helper runs only when `LOCAL_TERM_HELPER_ENABLED=1` and always uses loopback. It receives a 320-character transcript excerpt and returns a verbatim term or `null`; ordinary Gemini questions never wait for it. [Term helper](../backend/service/term_helper.py) · [Provider settings](../backend/config.py)

### 3.2 Historical OpenRouter budget

The figures below record assumptions for the November 13, 2026 HTTP design. Live audio, transcripts, and session context follow a different billing path. The demo's `/api/usage` aggregates legacy HTTP tutor requests only. A Live-only study session can leave that counter unchanged.

| Role | Model (`.env` key) | Price (per M tokens) | Why |
| :--- | :--- | :--- | :--- |
| Fast chat (default Explain / Check Math) | `google/gemini-3-flash-preview` (`FAST_MODEL`) | $0.50 in / $3.00 out · 1M ctx | Native multimodal, strong handwriting and math reading, fast first token |
| Fast fallback | `anthropic/claude-haiku-5.5` (`FAST_MODEL_FALLBACK`) | $0.10 in / $0.50 out · 1M ctx | Cheapest vision-capable model with a 1M context; takes over if the primary is unavailable |
| Strong chat ("go deeper") | `anthropic/claude-sonnet-5.5` (`STRONG_MODEL`) | $2.00 in / $10.00 out · 1M ctx | Deep step-by-step math verification and explanation quality |
| Strong fallback | `openai/gpt-5.6-terra` (`STRONG_MODEL_FALLBACK`) | $2.00 in / $12.00 out · 1M ctx | Same tier, different provider, so one outage never blocks the demo |
| Speech-to-text | `openai/gpt-transcribe` (`STT_MODEL`) | ≈ $0.0045 / min of audio¹ | High accuracy on natural speech; English-first for now (see 9.1) |
| Text-to-speech | `google/gemini-3.8-flash-lite-tts` (`TTS_MODEL`) | ≈ $0.0015 / answer² | Cheap, streaming, natural voice; English-first for now (see 9.1) |

¹ Per-token STT pricing converted at roughly 60 audio tokens per minute of audio.
² Estimated for a ~200-character answer (~10 seconds of speech).

**Per-question cost estimate (fast path):** crop image (~1,500 image tokens) + page context text (~1,500 tokens) + prompt (~500 tokens) in, ~600 tokens out → ≈ **$0.004 per Explain**. A "go deeper" answer on the strong tier ≈ **$0.015**. Voice adds ≈ **$0.002** (STT + TTS). Hash-cached repeat answers cost $0 (Section 8.4).

The earlier design proposed a $10 budget and a per-session daily counter. Budget enforcement and answer caching remain full-product targets (§8.4).

---

## 4. Application Layout

The demo toolbar offers upload, paging, Select, Pen, Highlighter, Undo, and Close document. The tutor panel has a composer and call control and can collapse at narrow widths. The following wireframe shows the **full-product target**, including Study/Math modes, an eraser, and additional tutor actions. [Demo layout](../demo/frontend/index.html)

```text
+---------------------------------------------------------------------------------+
|  Logo | 📁 Upload | Page [ < 3 / 18 > ] | Zoom [ - 100% + ] | Mode: [Study / Math] |
+-----------------------------------------------------+---------------------------+
|                                                     |                           |
|  DOCUMENT WORKSPACE (Layered Viewport)              |  AI TUTOR PANEL           |
|                                                     |                           |
|  [Layer 0: PDF Page / Note Image]                   |  📌 Active Context:       |
|  [Layer 1: Stylus Inks & S-Pen Highlighting]        |  "Page 3: Step 2 marked"  |
|                                                     |                           |
|         ┌───────────────────────────────────┐       |  Conversation Stream:     |
|         │ 💡 Explain │ 🇧🇩 বাংলা │ ✍️ Check │       |                           |
|         └───────────────────────────────────┘       |  "In Step 2, you missed   |
|         | ∫ 2x/(x^2 + 1) dx                 |       |  the factor of 1/2 when   |
|                                                     |  substituting u = x^2+1." |
|                                                     |                           |
|                                                     |  Ask a follow-up...       |
|                                                     |  [ 🎤 Mic ] [ Send ]      |
+-----------------------------------------------------+---------------------------+
|  Tools: [ 🖱️ Select ] [ 🖊️ Pen ] [ 🖍️ Highlighter ] [ 🧹 Eraser ] [ 🔄 Undo ]   |
+---------------------------------------------------------------------------------+
```

**Planned box selection.** On pages without embedded text, the demo lets the student mark a region with ink. The full watcher design adds a draggable selection rectangle. [Watcher specification](DOCUMENT_WATCHER_SPEC.md)

### 4.1 Pan & Zoom (Viewport Design)

**Demo viewport.** Ctrl/⌘-wheel and two-finger pinch zoom from 50% to 400%. The viewer scales the page stack and adjusts the scroll container to keep the zoom point under the cursor or pinch midpoint. After about 150 ms idle it sharpens the document raster, capped at 8,192 px per side, 16 million pixels, and the source resolution for photos. Zoom preserves completed ink and hides the mark button. The watcher cancels its pending timer. [Viewer](../demo/frontend/assets/js/document-viewer.js) · [Watcher](../demo/frontend/assets/js/watcher.js)

**Full-product viewport design.** The state model, drag gestures, translation clamp, and automatic reappearance of the mark button below are design targets. They describe how the extended viewport should behave.

**Viewport state.** One object per document, shared by every layer:

```javascript
// screen position = (canvas position * scale) + translation
const viewport = { scale: 1.0, tx: 0, ty: 0 }; // scale 1.0 = fit-width baseline
const ZOOM_MIN = 0.5, ZOOM_MAX = 4.0;
```

Toolbar: `−` / `+` (1.25× steps, ~150 ms ease), `100%`, **Fit width**, **Fit page**. Zoom and pan persist across page turns within a document and reset when a new document loads.

**Layer transform.** All canvases and the PDF text layer live in one wrapper and move together:

```html
<div class="page-viewport">                <!-- clips content, receives gestures -->
  <div class="page-stack" style="transform: translate(tx,ty) scale(s); transform-origin: 0 0;">
    <canvas class="doc-layer"></canvas>         <!-- Layer 0  -->
    <div   class="text-layer"></div>            <!-- Layer 0T -->
    <canvas class="highlight-layer"></canvas>   <!-- Layer 1a -->
    <canvas class="ink-layer"></canvas>         <!-- Layer 1b -->
  </div>
</div>
```

- A single CSS transform on `.page-stack` scales everything uniformly, so the text layer stays aligned with Layer 0 at any zoom (same viewport-scale rule as Watcher spec 4.1).
- No canvas redraw happens during a gesture — the browser scales the existing bitmaps. `will-change: transform` is applied to `.page-stack` only while a gesture is active.

**Gestures.**

| Input | Action |
| :--- | :--- |
| `Ctrl/⌘ + wheel`, or trackpad pinch | Zoom around the cursor (~10% per wheel tick) |
| Plain wheel / trackpad scroll | Vertical pan (horizontal with `Shift`) |
| `Space + drag`, or middle-button drag | Pan (desktop) |
| Two-finger touch (drag / pinch) | Pan / pinch-zoom around the midpoint — always, in every tool mode |
| One finger | Draws with the active tool; pans only in Select mode |

Zoom-at-cursor keeps the point under the cursor fixed:

```javascript
function zoomAt(mx, my, factor) {          // mx, my in viewport (screen) coords
  const s2 = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, viewport.scale * factor));
  const k = s2 / viewport.scale;
  viewport.tx = mx - (mx - viewport.tx) * k;
  viewport.ty = my - (my - viewport.ty) * k;
  viewport.scale = s2;
  applyTransform();                        // writes the CSS transform
}
```

For pinch: track the two touch pointers through the same Pointer Events handlers (`pointerType === 'touch'`, `setPointerCapture` on the canvas so fingers leaving the element don't break the gesture). Each frame, `factor` is the ratio of current to starting two-pointer distance, applied around the midpoint, plus the midpoint delta as pan.

**Clamping.** After every change: scale is clamped to `[0.5, 4.0]`; translation is clamped so at least 40 px of the page stays on screen — the page can never be flung into blank space.

**Sharpness (re-render after the gesture).**
- During the gesture: CSS transform only (may look soft above ~150% zoom).
- 200 ms after the last gesture event ("gesture settled"): if `scale × devicePixelRatio` now exceeds the canvas bitmap resolution, re-render the PDF page — or re-draw the SVG vector source — at `renderScale = min(3, dpr × scale)` and redraw strokes from the stroke store. The text layer is re-laid-out at the matching scale. SVG pages stay sharp at any zoom because they re-rasterize from the vector source; only plain photo pages (PNG/JPG/HEIC, capped at 3000 px in 3.1) skip this and rely on CSS scaling.
- Transform writes and re-renders are batched through `requestAnimationFrame`.

**Coordinate system is untouched.** `toCanvasPoint()` uses `getBoundingClientRect()`, which already reflects the CSS transform, so stroke capture, bounds and clusters remain correct at every zoom. Stored strokes stay normalized (0–1), so persistence (8.5) is unaffected.

**Watcher interaction (this amends Watcher spec 4.2.7).**
- On pan/zoom **start**: hide any visible pill and cancel the pending debounce timer — a moving viewport must not fire on stale geometry.
- On gesture **settle**: restart the debounce timer for the most recent cluster once; if its strokes have not changed, its pill re-appears (zooming in to inspect a mark must not lose it). New strokes during or after the gesture cluster as usual.
- A side benefit: crops get *sharper* with zoom, because they are taken from the canvas bitmaps, which are re-rendered at higher resolution once the gesture settles.

**Pills.** Pills are positioned in screen space from canvas coordinates at show time and re-anchored on re-show. They are never children of `.page-stack`, so they keep a constant screen size while the page scales under them.

**Performance notes.** Gesture events are throttled through `requestAnimationFrame`; only the transform is written during the gesture; the PDF.js re-render is asynchronous and never blocks the main thread. The steady-state cost is one composite per frame — the same cost as scrolling.

```mermaid
flowchart LR
    GS["Gesture starts<br/>(wheel / pinch / drag)"] --> H["Hide pill, cancel debounce timer"]
    H --> T["Write CSS transform per frame (rAF)"]
    T -->|"last gesture event"| S["Gesture settles (+200 ms)"]
    S --> R["Re-render page at higher res<br/>if scale × dpr exceeds bitmap"]
    R --> C["Re-anchor most recent cluster,<br/>restart debounce timer once"]
    C --> P["Pill re-appears (if strokes unchanged)"]
```

---

## 5. Core User Flows & Live Watcher Mechanics

### 5.1 Open a PDF or image

FastAPI checks the file signature and the configured byte limit (50 MB by default), stores the source file, and returns one-based page metadata. PyMuPDF supplies embedded PDF text. An image has one textless page. The browser loads the original file and renders it at fit width. A scan can supply visual evidence even when it has no selectable text. See §8.2 for the wider format roadmap. [Upload handler](../demo/backend/controller/documents_controller.py) · [Document storage](../demo/backend/service/document_service.py)

### 5.2 Select a passage

Select mode lets mouse or touch input reach the PDF text layer. The selection shows an **Explain selection** button. With Live connected, selection changes update the session after a short debounce (80 ms). Tapping Explain sends the passage and a question. Both Explain and a typed question can start a connection with the microphone off. [Selection handling](../demo/frontend/assets/js/tutor-chat.js) · [Live context updates](../demo/frontend/assets/js/voice-controls.js)

### 5.3 Mark a passage or diagram

1. The watcher captures a primary pointer, stores the stroke in normalized page coordinates, and groups it with nearby strokes. A tap or an unfinished stroke canceled by lost pointer capture is discarded. The latest eligible cluster supplies its bounds, tool, and overlapping PDF text.
2. **Share evidence.** If Live is connected, finishing an eligible stroke sends the mark immediately as a passive update (`turnComplete: false`). Its image is a white-backed composite of the document and ink, padded around the mark and encoded as an inline JPEG at quality 0.85, with a maximum dimension of 1,600 px.
3. **Ask for an explanation.** After about 1 s for highlighter or 1.5 s for pen, the watcher shows **Explain mark** for about 6 s. Tapping it sends an explicit question (`turnComplete: true`). The student can also ask aloud about an already shared mark.
4. Undo removes one stroke and updates the shared mark or page. A page turn clears ink and pending mark actions. Returning to that page starts with an empty ink canvas. [Watcher implementation](../demo/frontend/assets/js/watcher.js) · [Live question handling](../demo/frontend/assets/js/voice-controls.js)

The full watcher design calls for separate highlighter and pen canvases, pressure-aware ink, box selection, and a full-resolution PNG crop for multipart HTTP requests. Its idle timers govern action buttons. The demo's continuous Live evidence flow is described above. [Full watcher design](DOCUMENT_WATCHER_SPEC.md)

**Planned first question with the microphone off.** Today the browser sends the initial page snapshot and the question separately. When a typed question, **Explain selection** or **Explain mark** opens a connection, send one completed turn with the full page context (including neighboring text), the full-page image, all current watcher evidence, the exact target if any, and the question. Capture the target at submission and preserve the watcher’s original image quality for both the page and the crop.

Remove only an identical duplicate selection or crop. For a mark, compare the page, tool, bounds, underlying text and encoded image. If evidence changes on the same page during connection, send both versions and identify the original target. Keep selected words in the page text and ink in the full-page image. A microphone-first connection still starts with a silent snapshot, and later watcher updates stay silent. On reconnect, share fresh context. Retire the pending question if its page, document or socket changes. [First-question dispatch plan](GEMINI_LIVE_LOCAL_EVIDENCE_PLAN.md#the-first-question-on-a-microphone-off-connection)

### 5.4 Handwriting and planned math tools

**Demo.** A student can circle handwritten work and ask about it. Gemini receives the composite crop and can explain what it sees in the tutor panel.

**Planned Check My Steps.** The student explicitly requests a diagnostic. The tutor transcribes the work, checks each step, identifies the first error, and explains the next step in the panel.

**Planned Suggest on page.** When the student enables this mode, a pause after writing can request a silent solution from the backend. The request uses an ink-only crop and a composite crop of the same writing revision. The student can correct an uncertain transcription, accept a preview in free space, or dismiss it. Accepted work is a separate, undoable annotation. A new stroke, page change, or document replacement invalidates stale suggestions. See §7 for the proposed route and §8.5 for the state lifetime. [Handwriting feature design](HANDWRITING_INLINE_SOLUTIONS.md)

### 5.5 Live voice and interruption

**Start call** opens the microphone on HTTPS or localhost. An AudioWorklet sends mono PCM16 audio at the capture sample rate to the open Live session. The browser queues Gemini's 24 kHz PCM for playback and appends output-transcript chunks to the tutor bubble. An interruption stops queued playback. A new typed turn also stops playback before sending the question. The student can keep reading, marking, and changing pages during the call. Ending the call releases the microphone, socket, and audio context. [Audio worklet](../demo/frontend/assets/js/pcm-recorder-worklet.js) · [Session lifecycle](../demo/frontend/assets/js/live-session.js)

**Implemented term extraction.** Interruption and disconnect can both finalize a chat bubble. Start the optional background job only when Gemini reports `turnComplete` for an uninterrupted answer. If `interrupted` is also set, skip extraction. Give the helper the first 320 Unicode characters of that answer’s transcript, dropping a partial word at the cutoff. It may copy one explicitly named term of one to five words or return an empty result. Accept only a contiguous, case-sensitive, whole-word match in that excerpt. Keep an accepted term with its originating document and answer. Discard invalid, timed-out or stale results. [Chat turn handling](../frontend/assets/js/tutor-chat.js) · [Term helper](../backend/service/term_helper.py) · [Training contract](../training/PLAN.md#corpus-and-model-input)

---

## 6. Demo module structure

FastAPI starts in [demo/backend/app.py](../demo/backend/app.py). It registers the document, tutor, and voice controllers before mounting the static frontend. The document service owns uploads and page metadata. The HTTP tutor controller owns its in-memory conversation history. The voice controller mints Live tokens and also exposes the separate recorded-audio endpoints.

| Browser module | Responsibility |
|---|---|
| [app.js](../demo/frontend/assets/js/app.js) | Upload, replace, or close a document and reset its UI state. |
| [document-viewer.js](../demo/frontend/assets/js/document-viewer.js) | Render the document, manage page changes and zoom, and assemble the page-text window. |
| [watcher.js](../demo/frontend/assets/js/watcher.js) | Capture ink, cluster strokes, find text beneath a mark, and produce the composite crop. |
| [voice-controls.js](../demo/frontend/assets/js/voice-controls.js) | Connect viewer and watcher events to the Live session and dispatch questions. |
| [live-session.js](../demo/frontend/assets/js/live-session.js) and [pcm-recorder-worklet.js](../demo/frontend/assets/js/pcm-recorder-worklet.js) | Own the socket, microphone capture, playback queue, and cleanup. |
| [tutor-chat.js](../demo/frontend/assets/js/tutor-chat.js) | Display turns and Explain actions, append tutor transcript chunks, and render completed or interrupted answers. |

## 7. API design

| Method | Demo endpoint | Caller and behavior |
|---|---|---|
| GET | `/api/health` | Service liveness. |
| POST | `/api/documents/upload` | Reader uploads a multipart file and receives its document ID, filename, type, page count, and page metadata. |
| GET | `/api/documents/{document_id}/file` | Reader fetches the stored original for client-side rendering. |
| POST | `/api/voice/live-token` | Browser requests a single-use credential and model name before opening the Gemini WebSocket. |
| POST | `/api/tutor/ask` | HTTP clients submit a JSON text question and receive server-sent events. |
| POST | `/api/tutor/ask-crop` | HTTP clients submit a multipart image crop and question and receive server-sent events. |
| POST | `/api/voice/transcribe`, `/api/voice/speak` | HTTP clients transcribe recorded audio or synthesize speech. |
| GET | `/api/usage` | Summarizes logged HTTP tutor requests, token counts, and estimated cost. |
| POST | `/api/tutor/term-hint` | Runs optional local extraction and returns `{term}` or `null`. |
| POST | `/api/documents/{document_id}/supporting-passage` | Returns up to two exact excerpts with page, start, end, and quote. |

**Proposed interfaces**

| Method | Planned endpoint | Purpose |
|---|---|---|
| GET | `/api/documents/{id}/page/{num}` | Retrieve a rendered page and extracted text. |
| POST | `/api/tutor/check-math` | Check handwritten steps and return a diagnostic for the tutor panel. |
| POST | `/api/tutor/inline-solution` | Use a document, page, bounds, and paired ink/composite crops to return a solution, a clarification request, or no action. [Handwriting API design](HANDWRITING_INLINE_SOLUTIONS.md#2-recognize-the-writing-and-generate-a-solution) |
| GET | `/api/sessions/{id}` | Retrieve session history and annotations. |
| GET / PUT | `/api/documents/{id}/strokes` | Load or save normalized strokes per page. |
| GET | `/api/documents/{id}/search` | Search indexed document text. |
| POST | `/api/documents/{id}/supporting-passage` | The browser would call this same-origin route for Gemini’s `find_supporting_passage` request. FastAPI would enable the route and declare the Live tool when `LOCAL_EVIDENCE_ENABLED` is on (default off). |

---

## 8. Context Management vs Heavy RAG

The demo retrieves evidence by page number, text selection, and mark geometry. On connection and page changes it sends a rendered page plus the current, preceding, and following page texts where available, capped at 16,000 characters per page. A mark adds the text under its bounds and the composite crop. Textless pages rely on the rendered image. This path works without an embedding index. [Page context](../demo/frontend/assets/js/document-viewer.js) · [Evidence dispatch](../demo/frontend/assets/js/voice-controls.js)

### 8.1 Large Documents & Search

The current demo uses the page window described above.

**Implemented laptop lookup.** For a source request such as “Where did we learn that?”, FastAPI searches the extracted pages in SQLite for the open document bound to that question. `earlier_pages` searches strictly before the question’s anchor page. `open_document` searches the entire open PDF. Ordinary code would rank passages using Gemini’s query immediately, even if the helper is busy or offline. A relevant term already accepted from the referenced answer, such as `distributive property`, can supplement the query.

Return up to two verbatim excerpts after checking each against its source character offsets and 1-based PDF page number. The browser would return the result on the originating Live socket and call ID, discarding it if the request was canceled or its context changed. Gemini would decide which excerpts support the answer and cite only those pages. If the PDF has no searchable text in scope or neither excerpt supports the answer, Gemini would say it could not verify a source. [Lookup and verification plan](GEMINI_LIVE_LOCAL_EVIDENCE_PLAN.md#finding-passages-in-the-open-pdf)

SQLite FTS5 remains a longer-term indexing option for whole-book search.

### 8.2 Supported Formats & Normalization

The demo accepts PDF, JPEG, PNG, and WebP. The table describes the **full-product target**, including additional formats and normalization.

| Input | Target handling |
| :--- | :--- |
| PDF (typed) | PDF.js render + text layer |
| PDF (scanned / iPad-note export with no text) | Marked `scanned`, lazy OCR, no text layer |
| PNG / JPG / WebP | Drawn directly onto Layer 0 |
| HEIC / HEIF | Converted to PNG (`pillow-heif`) |
| SVG | Kept as the page's vector source (`source.svg`), drawn into Layer 0 as an `<img>` at render resolution — sharp at any zoom (4.1); never inlined as HTML |
| .goodnotes, .notability, .note, .pages | Rejected: "Please export as PDF" |

Rules: detect type by first bytes (not extension); flatten transparency onto white; apply EXIF orientation; cap the page background size (for example, longest side 3000px — photo pages only; SVG pages re-rasterize from their vector source at render resolution). The full rules are in the Live Watcher spec, Section 3.1.

### 8.3 Scanned PDFs & OCR

Planned OCR pipeline for searchable page text:

- Detect pages with little embedded text using PyMuPDF.
- Run OCR lazily when the student opens the page, then cache the result. Never OCR a whole book on upload.
- Tesseract first (free, local, good on printed text). A vision model as fallback for messy scans or handwriting (better, but costs more and adds delay).
- The crop flow does not need OCR, because the vision model reads the crop. OCR only supplies page context and search.
- Plain image pages (PNG/JPG/HEIC) get the same lazy OCR as scanned PDF pages, so page context and FTS5 search work on them too.
- SVG pages with real `<text>` elements skip OCR: the backend extracts their text from the XML for context and search. Handwritten strokes in note-app exports are paths, so the vision model still reads them from crops.

### 8.4 Sessions, Upload Limits & Cost Control

**Implemented SQLite storage.** New uploads store `documents`, `document_pages` and 1 MiB `document_chunks` in `backend/data/notelyzer.db`. Source files are streamed from the chunks with detected MIME and `Cache-Control: no-store`; the upload handler reads at most the configured limit plus one byte. Ownership, idle expiry and cascade deletion are transactional. Legacy `pages.json` files are migrated on access or with `backend/scripts/migrate_uploads_to_sqlite.py`. [File route](../backend/controller/documents_controller.py) · [Storage layout](../backend/service/document_repository.py)

**Implemented simple account login.** The main backend supports email/password registration, login, current-user lookup and logout through `/api/auth/*`. Passwords use salted PBKDF2 hashes; opaque seven-day sessions use the existing SQLite `sessions` table and a `notelyzer_session` HttpOnly, SameSite=Lax cookie that is Secure on HTTPS. The document, tutor and voice routers require an authenticated session, while health and auth routes remain public. A static login page and authenticated bootstrap protect the main workspace. This is intentionally an access gate for the existing shared workspace, not per-user document ownership or multi-tenant isolation. [Auth service](../backend/service/auth_service.py) · [Auth routes](../backend/controller/auth_controller.py) · [Login page](../frontend/login.html)

**Estimated first-question saving.** Removing one duplicate 800-character English selection would save roughly 200 Gemini input tokens on that interaction, or roughly 20 for 80 characters. A duplicate crop’s billed saving needs matched Live usage data. The change preserves image quality and complete answers and requires no extra model call. The separate 23% estimate assumes removing neighboring pages, which the default context includes. [Estimate and measurement plan](HYBRID_TUTOR.md#what-sending-the-target-once-saves)

**Full-product target.** Bind documents to an anonymous session, check ownership on private operations, and extend the same model to authenticated users. Add page-count limits, per-session rate limits, output caps, and an answer cache keyed by the crop and prompt.

### 8.5 Stroke Persistence

**Demo.** Normalized strokes live in browser memory for the current page. Zoom preserves them. A page turn clears them.

**Planned handwriting release.** Keep student ink and accepted suggestions per page in memory for the open document. Restore both on page return. Close, refresh, or replacement ends that state. [Annotation lifecycle](HANDWRITING_INLINE_SOLUTIONS.md#4-accept-undo-and-manage-session-state)

**Longer-term persistence.** The full workspace proposes a SQLite `strokes` table with document ID, page index, tool, color, width, normalized points, and time. Batched saves would support redrawing stored strokes in later sessions.

### 8.6 Error Handling

The demo displays Live setup and disconnection errors. A failed typed send restores the draft if the composer is still empty. The full workspace design adds explicit retry with the originating crop and question. [Chat submission](../demo/frontend/assets/js/tutor-chat.js) · [Session errors](../demo/frontend/assets/js/live-session.js)

---

## 9. Known Gaps & Improvements

Open items and lessons, kept visible so they are not forgotten. Move items here when they are identified and remove them (with a revision note) when they are fixed.

### 9.1 Design gaps

- The extended viewport design in §4.1 includes desktop drag-to-pan and restoring the mark button after zoom settles. Both remain targets.
- In matched Live sessions, score answer correctness and reasoning, measure time to first visible transcript text, and record whole-session usage. The November 13 HTTP estimates in §3.2 cover the legacy tutor. [Live acceptance checks](HYBRID_TUTOR.md#acceptance-checks)
- Keep the optional local helper experimental and off by default outside the laptop demo. The merged Q4_K_M model achieved 80.77% overall accuracy and 100% correct abstentions on 26 unseen examples. Ollama returned `distributive property` for a named example and `null` for abstention. Continue to evaluate source lookup with real constrained Gemini tokens and deployed HTTPS; simulated browser tests do not prove provider behavior. [Training and benchmark](../training/PLAN.md) · [Model instructions](<../AI Model (Fine tuned) for Notelyzer/instructions.md>)
- English is the initial voice target. Bangla and Banglish remain language roadmap items.

### 9.2 Engineering quality

- Exercise selection, automatic mark sharing, interruption, and page changes in the real-browser scenario. The demo plan records a fixture issue: its simulated pen event omits `isPrimary: true`, so the watcher ignores it. [Browser fixture](../demo/backend/tests/live_browser.js) · [Recorded results](../demo/DEMO_PLAN.md#delivery-and-remaining-checks)
- Verify first-answer latency and mobile microphone behavior with the actual provider and target browser. Record simulated and real-provider results separately. [Demo setup and tests](../demo/README.md#tests)
- Rate limiting and answer caching still need an implementation and validation against the target in §8.4.

### 9.3 Documentation hygiene

Use this document for the product overview, the [watcher spec](DOCUMENT_WATCHER_SPEC.md) for the extended interaction design, and the [handwriting proposal](HANDWRITING_INLINE_SOLUTIONS.md) for inline suggestions. Use the [demo README](../demo/README.md) for current setup instructions.

---

## 10. Revision Notes

### v2.8

Added the simple account login gate with salted PBKDF2 passwords, opaque SQLite-backed sessions, secure cookie attributes, protected API routers, a login/registration page, and an authenticated workspace bootstrap. Existing shared document, history and usage behavior remains unchanged; per-user ownership is explicitly out of scope. Verification: 126 backend tests and 51 frontend tests pass, plus two real Chromium scenarios using the authenticated bootstrap.

### v2.7

Implemented first-question evidence deduplication, Ollama term extraction, verified supporting-passage lookup with cancellation, frozen question references, and chunked SQLite storage for source documents, page text, tutor history, and usage. Added startup/periodic expiry cleanup, legacy migration, and 110 backend/43 frontend regression tests plus two real Chromium scenarios. Real Gemini tool round trips and deployed HTTPS remain separate acceptance work.

### v2.6

Added the proposed laptop tutor flow, first-question evidence handling and earlier-page lookup. Recorded the local term helper’s validation results and the measurements needed for Gemini Live.

### v2.5

Documented the current Gemini Live demo, corrected the watcher triggers, API inventory, storage and viewport behavior, and linked the planned handwriting workflow. Earlier entries below describe the design at the time of each revision.

### v2.4
Changed in this revision:
- Adopted the **Notelyzer** product name.
- Voice upgraded toward the core vision (talk to the AI while writing): two mic modes (push-to-talk and hands-free toggle, default on tablets), live context snapshot on recording start, English voice commands ("check my math", "explain this"), and non-intrusive answers — the student keeps writing while answers stream and speak (Flow 5.5).
- SVG uploads changed from rasterize-once to a vector-source pipeline: the original SVG is kept and re-drawn at render resolution, so SVG pages stay sharp at any zoom like PDF pages (3.1, 4.1, 8.2); SVG `<text>` is extracted for context and search without OCR (8.3).
- Lazy OCR extended to plain image pages for page context and search (8.3).

### v2.3
Changed in this revision:
- New Section 4.1: Pan & Zoom viewport design (state, gestures, zoom-at-cursor, clamping, post-gesture re-render, watcher and pill interaction) — closes the pan/zoom gap.
- New Section 3.2: chosen models and cost budget, verified against the OpenRouter catalog on 2026-11-13.
- Section 9.1 updated: pan/zoom and model-selection gaps resolved; Bangla/Banglish voice handling deferred by owner decision (English-only voice for now).

### v2.2
Changed in this revision:
- The 48-hour implementation roadmap was removed; scheduling will be re-planned separately from the architecture.
- Audio integration clarified: OpenRouter's audio endpoints are not OpenAI-compatible and must be called directly over HTTP, not through the OpenAI-compatible SDK (Section 3.1); audio-format notes added for WebM/MP4 recordings.
- New Section 9 (Known Gaps & Improvements) documents open design, engineering-quality and documentation items.

### v2.1
Changed in this revision:
- Gemini / Google GenAI SDK replaced by OpenRouter (model IDs in config, fast and strong tiers, streaming).
- Voice moved from the browser Web Speech API to push-to-talk with OpenRouter speech-to-text and text-to-speech.
- Layer model updated (highlighter canvas, pen canvas, PDF text layer) and watcher flow updated (stroke clustering, tool-specific pauses, pill tap before any API call).
- File ingestion pipeline, lazy OCR, sessions and ownership checks, upload limits, cost control, stroke persistence and error handling added (Sections 8.1 to 8.6).
- New API routes for voice, strokes and search.

Not changed from v2.0: the math-checking flow (5.4), language handling, and the application layout.
