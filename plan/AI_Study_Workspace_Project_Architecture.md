# Notelyzer — AI Study Workspace Project Architecture

This document describes the full product target. The frozen Idea to Unicorn demo already includes live voice, ink, and gesture zoom. SQLite sessions, OCR, full-text search, and dedicated math tools remain backlog items. New development happens outside `demo/`. The individual Zero to Launch prompt specifies the smaller product to build in 60 minutes. [Demo implementation](../demo/DEMO_PLAN.md) · [Sprint scope](ZERO_TO_LAUNCH.md)

**Version:** 2.4 (API-Powered, OpenRouter & Live Watcher Enhanced)  
**Architecture Target:** High-Speed, Multimodal Cloud/API Prototype (Optimized for Hackathon & Production Scale)  
**Primary Platforms:** Windows/Mac laptops, responsive web browsers, and tablets with stylus support (iPad with Apple Pencil, Android with S-Pen)  
**Core Idea:** A unified study workspace where a student can read uploaded notes (PDFs or images), highlight or scribble with an S-Pen/Apple Pencil, select confusing passages or diagrams, work through handwritten mathematics, and receive real-time, context-aware explanations via text or voice in English, Bangla, or Banglish.

---

## 1. Product Vision

The application is not a conventional PDF chatbot. The document and the student's working area are the central interface. The AI operates as an intelligent observer ("Live Watcher") inside the workspace.

The full workspace is designed to support these student activities.

1. **Upload study materials in any format:** Digital PDFs, scanned lecture notes, textbook page photos (`.jpg`, `.png`), or blank scratchpads.
2. **Interact naturally with mouse or stylus:** Select digital text with mouse, or highlight, circle, and annotate with an S-Pen or Apple Pencil.
3. **Live Document & Stylus Watcher:** The system automatically detects when text is highlighted or a region is circled, and presents unobtrusive smart action pills (`[💡 Explain]`, `[🇧🇩 বাংলা]`, `[✍️ Check Math]`, `[❓ Quiz]`).
4. **Solve handwritten mathematics:** Scribble algebraic problems or solutions on the math canvas; the Multimodal AI identifies mistakes line-by-line and suggests the next step with beautiful LaTeX rendering.
5. **Ask questions via voice or text:** Speak naturally in English, Bangla, or Banglish; receive instant audio playback and formatted text explanations without losing document context.

### Design Principles

- **Response-time target.** Aim for under two seconds to the first visible answer token. Measure on the deployed product with its selected provider before reporting achieved latency.
- **Layered Inking:** Keep original document content completely separate from stylus ink and highlighter strokes for non-destructive visual diffing.
- **Grounded & Contextual:** Answers are anchored to the active page and the student's exact visual selection or stroke bounding box.
- **Student Remains in Control:** Never silently replace or overwrite the student's work; AI continuations and hints appear in a dedicated panel.
- **Language roadmap.** The full design includes Bangla and Banglish. English is the initial voice target (§9.1).

---

## 2. High-Level Architecture

```mermaid
flowchart TD
    U["Student (Mouse / Stylus / S-Pen)"] --> UI["Web Study Workspace"]
    
    subgraph Frontend ["Frontend Client (HTML5 / Vanilla JS / Canvas)"]
        UI --> L0["Layer 0: Document Background (PDF.js / Image Canvas) + Layer 0T: PDF Text Layer"]
        UI --> L1["Layer 1: Highlighter Canvas (1a) + Pen Canvas (1b)"]
        UI --> L2["Layer 2: Interaction Overlay (Floating Smart Pills)"]
        UI --> WATCHER["Live Document & Stylus Watcher"]
        UI --> VOICE["Voice Recorder (MediaRecorder: push-to-talk or toggle) + Audio Playback"]
        UI --> KATEX["KaTeX LaTeX Math Renderer"]
        
        L0 & L1 & L2 --> WATCHER
    end

    WATCHER -->|"Active Context (Crop + Text + Page)"| API["FastAPI Backend"]
    VOICE <-->|"Audio & Transcripts"| UI

    subgraph Backend ["FastAPI Backend (Python)"]
        API --> DOC["Document Ingestion & Page Extraction (PyMuPDF / Pillow)"]
        API --> CONTEXT["Context Assembly & Prompt Engine"]
        API --> AI_CLIENT["OpenRouter Client (OpenAI-compatible SDK)"]
        API --> VOICE_SVC["Voice Service (transcribe / speak routes)"]
        
        DOC --> CONTEXT
        DOC --> OCR["Lazy OCR (Tesseract / vision fallback)"]
        CONTEXT --> AI_CLIENT
    end

    subgraph Cloud ["Multimodal Cloud Services"]
        AI_CLIENT --> OR_MODELS["Multimodal Models via OpenRouter (fast tier + strong tier)"]
        OR_AUDIO["OpenRouter Audio APIs (Transcription / Speech)"]
        OR_MODELS -->|"Streaming Explanations + LaTeX"| API
    end

    API -->|"Streamed Response"| UI
    VOICE_SVC --> OR_AUDIO
    OR_AUDIO -->|"Transcript / Speech Audio"| API
```

### Main Subsystems

| Subsystem | Responsibility |
| :--- | :--- |
| **Frontend Workspace** | Layered document rendering (PDF.js / Images, text layer, separate highlighter and pen canvases), stylus ink capture, tool-mode switching (Select / Pen / Highlighter / Box Select), floating smart pills, KaTeX math formatting. |
| **Live Document Watcher** | Event-driven observer tracking text selection and stylus strokes; groups strokes into proximity clusters and generates composite image crops after a tool-specific pause (~1.0s highlighter, ~1.5s pen). |
| **FastAPI Backend** | Document uploads, file normalization, lazy OCR, page image caching, structured prompt orchestration, API key management, session ownership checks, upload limits and rate limiting, streaming SSE endpoints. |
| **Multimodal AI Engine** | Unified reasoning over document context, visual diagram crops, and handwritten math via OpenRouter (model IDs set in config; fast model by default, stronger model on request). |
| **Voice Engine** | Voice input in two mic modes — push-to-talk, or hands-free toggle (default on tablets) so the stylus hand stays free: the browser records audio (MediaRecorder), and the backend transcribes it and synthesizes speech through OpenRouter's audio APIs (direct HTTP calls, not the OpenAI SDK). Simple English voice commands ("check my math", "explain this") route to the right endpoint; answers stream and speak while the student keeps writing. |
| **Storage / Cache** | Local filesystem (per-session folders) for uploaded files and page caches; lightweight SQLite for sessions, saved strokes, page text and full-text search (FTS5). |

---

## 3. Technology Stack

| Layer | Suggested Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend Framework** | HTML5, CSS3, Vanilla JavaScript (ES Modules) | High performance, zero build-step overhead, responsive layout for PC and iPad/tablets. |
| **PDF Rendering** | PDF.js | High-fidelity page rendering with native text layer support. |
| **Inking & Canvas** | HTML5 Canvas + Pointer Events API | High-DPI stylus (S-Pen / Apple Pencil) input with pressure sensitivity and palm rejection. Separate highlighter and pen canvases; strokes stored as vector data. |
| **Math Formatting** | KaTeX | Fast, lightweight browser rendering of LaTeX equations in AI answers. |
| **Backend API** | Python + FastAPI + Uvicorn | Asynchronous, lightweight backend with streaming response capability. |
| **Document Processing** | PyMuPDF (`fitz`), Pillow, `pillow-heif`, CairoSVG, Tesseract (lazy OCR) | PDF text extraction, image normalization (HEIC, EXIF rotation, transparency flattening), SVG rasterization, and OCR for scanned pages. |
| **Multimodal AI** | OpenRouter API via OpenAI-compatible SDK (model IDs in `.env`, with a fallback model) | One key and one API for many multimodal models; fast model by default, stronger model for "go deeper"; streamed responses for fast time-to-first-token. |
| **Speech Recognition & TTS** | OpenRouter audio endpoints (`/audio/transcriptions`, `/audio/speech`) + browser `MediaRecorder` | Consistent speech-to-text and text-to-speech on every device, independent of browser voice support. Push-to-talk or hands-free toggle; the backend accepts WebM (Chrome/Firefox) and MP4 (Safari) recordings. These endpoints are **not** OpenAI-compatible — call them with direct HTTP requests (see 3.1). |
| **Database** | SQLite + SQLAlchemy (or aiosqlite) | Storing documents, sessions, stroke data, page text, an FTS5 search index, and annotation histories. |

### 3.1 Model Strategy (OpenRouter)

- **Two tiers:** a fast model for the default Explain action, and a stronger model only when the student asks to "go deeper".
- **Model IDs live in `.env`, never in code.** OpenRouter model IDs change over time. Configure a fallback model in case one is unavailable.
- **The model must accept image input** (the crops are images). Check the model list for image support before choosing.
- **Stream every answer.** The target is time to first token under about 2 seconds, not the full answer.
- **Lower reasoning effort** for simple explanations, if the chosen model supports it, because reasoning adds delay.
- The Google GenAI SDK is replaced by the OpenAI-compatible client pointed at OpenRouter's base URL.
- **Audio endpoints are a separate API, not part of the OpenAI-compatible SDK.** `/audio/transcriptions` and `/audio/speech` must be called with direct HTTP requests (`httpx`/`requests`) — base64 JSON (or multipart) for transcription, JSON for speech. Never point the OpenAI SDK at them; keep all audio calls inside `voice_service.py`.
- **Audio formats:** transcription accepts wav, mp3, flac, m4a, ogg, webm, aac. Chrome/Firefox record WebM (fine); Safari records MP4 — if a model rejects the MP4 container, remux to M4A or decode to WAV on the backend before sending. Verify this on a real iPhone/iPad early.

### 3.2 Chosen Models & Cost Budget

Historical estimates for the November 13, 2026 OpenRouter design. The table and example budget illustrate the assumptions used at that time. Verify model availability and prices for the declared stack before budgeting a new build. The frozen browser demo uses Gemini Live.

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

**Budget cap:** at 50 mixed questions/day the spend is ≈ $0.15/day, so a **$10 hard cap** is generous for the entire project. Implement the cap as a per-session daily counter that blocks AI calls with a clear message when exceeded.

---

## 4. Application Layout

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

> **Note:** On pages without a text layer (images, scanned PDFs, SVG), the Select tool becomes **Box Select** (drag a rectangle), and the crop goes to the AI like a pen mark.

### 4.1 Pan & Zoom (Viewport Design)

Design goals: instant GPU-composited gestures, strokes stay pixel-accurate at any zoom, and the Live Watcher behaves predictably while the viewport moves.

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

### 5.1 Flow 1: Upload and Read Any Document
1. Student uploads a PDF or an image (`.png`, `.jpg`, `.webp`, `.heic`, `.svg`). The backend detects the type from the file's first bytes, not the extension.
2. **If PDF:** PDF.js renders pages into Layer 0, with a transparent text layer for native text selection.
3. **If Image/Photo/SVG Note:** The backend normalizes it (fixes rotation, flattens transparency onto white, converts HEIC). SVG is kept as the page's vector source and drawn into Layer 0 as an `<img>` at render resolution (see 4.1); photos are drawn directly.
4. Backend extracts text via PyMuPDF (if PDF) and caches page metadata.
5. **If a PDF page has no text (scanned, or an iPad-note export):** it is marked `scanned` and has no text layer. OCR runs lazily when the student opens that page, then is cached (see Section 8.3).
6. Unsupported app files (`.goodnotes`, `.notability`, `.note`, `.pages`) are rejected with "Please export as PDF".

### 5.2 Flow 2: Live Watcher on Text Selection
1. Student selects text with the mouse (Select tool active, so the ink canvases let events pass through to the PDF text layer):
   - `selectionchange` and `mouseup` events capture the highlighted text and client coordinates.
2. A floating smart pill appears immediately above the selection:
   - `[💡 Explain]`
   - `[🇧🇩 বাংলা]`
   - `[❓ Quiz Me]`
3. Clicking an action or typing in the chat immediately sends the selection and page context to the multimodal model (via OpenRouter).

### 5.3 Flow 3: Live Watcher on Stylus / S-Pen Markings
1. Student draws, underlines, or highlights with an S-Pen or Apple Pencil on Layer 1 (highlighter on 1a, pen on 1b).
2. Every stroke is saved as data. The Live Watcher groups strokes into proximity clusters (a new stroke joins a cluster only if it is near it), so a far-away mark does not stretch one giant box.
3. Upon a **tool-specific pause** (`pointerup` debounce: ~1.0s highlighter, ~1.5s pen; in Math mode there is no automatic pill and the student taps "Check Math"):
   - The watcher crops a merged slice of Layer 0 (Document) + Layer 1a (Highlighter) + Layer 1b (Pen), blended the same way as on screen.
   - Tiny accidental marks and eraser strokes are ignored.
   - A floating pill pops up next to the most recent mark (one pill at a time, auto-hides after about 6 seconds): `[💡 Explain Mark]` or `[✍️ Check Math]`.
4. **Only when the student taps the pill**, the cropped image (full-resolution PNG, sent as a multipart file) is dispatched to the Multimodal API, which reads both the original text and the student's handwriting.

---

### 5.4 Flow 4: Handwritten Math Step-by-Step Diagnostic
1. In Math Mode (or directly on a lecture note margin), the student scribbles a math problem and their working steps.
2. The student clicks **"Check My Steps"** (or the watcher detects completion).
3. The multimodal prompt instructs the model:
   - *"Transcribe the student's written steps."*
   - *"Verify every line algebraically."*
   - *"If a mistake occurs, pinpoint the exact step and explain why."*
   - *"Show the correct next step in clean LaTeX."*
4. Render the output with KaTeX in the tutor panel. Measure response time against the first-token target in §1.

### 5.5 Flow 5: Voice Interaction

**Mic modes (one setting):**
- **Push-to-talk:** press and hold the mic, speak, release.
- **Toggle (default on tablets):** tap the mic to start recording, tap again to stop. A recording indicator (pulsing dot / small waveform) shows it is listening, so the stylus hand stays free and the student keeps writing while talking.

**Flow:**
1. The student starts talking in English (Bangla/Banglish deferred — see 9.1). The browser records audio with `MediaRecorder` (WebM on Chrome/Firefox, MP4 on Safari).
2. **On recording start, the watcher takes a live context snapshot** — the in-progress stroke cluster's bounds (plus padding) if the student is mid-stroke, otherwise the most recent cluster; if the canvas is empty, the page text. The snapshot is bundled with the transcript, so "why is this step wrong?" attaches the right crop (Watcher spec 4.2.10).
3. The audio is sent to `/api/voice/transcribe`, which transcribes it through OpenRouter's speech-to-text endpoint.
4. **Voice commands (simple server-side keyword match, English):** "check my math" → `/api/tutor/check-math` on the latest cluster; "explain this" → `/api/tutor/ask` with the active context; anything else → `/api/tutor/ask` as a normal question. No new endpoints.
5. The selected OpenRouter model generates the streamed answer.
6. The answer text is sent to `/api/voice/speak` (OpenRouter text-to-speech), and the audio is streamed back for playback (start playing early, or speak sentence by sentence) while KaTeX renders the formulas.

**Writing while the answer streams/speaks (requirements):**
- The tutor panel never steals pointer or keyboard focus from the canvas; the student keeps writing during streaming and playback.
- Starting a new recording ducks or stops current playback, so the mic does not pick up the tutor's voice.
- iOS Safari: "unlock" the audio element on the first user tap (play a silent buffer), or later programmatic playback is blocked by the autoplay policy.

---

## 6. Backend Module Structure

```text
backend/
├── app/
│   ├── main.py                 # FastAPI app entry & CORS setup
│   ├── config.py               # OpenRouter API key, model IDs, limits & environment settings
│   ├── api/
│   │   ├── documents.py        # PDF & image upload/read endpoints
│   │   ├── tutor.py            # Multimodal tutor & chat endpoints
│   │   ├── voice.py            # Voice transcribe & speak endpoints (OpenRouter audio)
│   │   └── sessions.py         # Session & context management
│   ├── services/
│   │   ├── document_service.py # PyMuPDF, Pillow, HEIC normalization, SVG vector-source handling
│   │   ├── ocr_service.py      # Lazy per-page OCR (Tesseract, vision fallback)
│   │   ├── voice_service.py    # OpenRouter speech-to-text / text-to-speech (direct HTTP, not the OpenAI SDK)
│   │   ├── ai_service.py       # OpenRouter (OpenAI-compatible) client integration
│   │   └── context_service.py  # Context assembly & prompt formatting
│   ├── schemas/
│   │   ├── tutor_schema.py     # Request/response models (Pydantic)
│   │   └── document_schema.py
│   └── data/
│       ├── uploads/            # Uploaded files, per session: uploads/{session_id}/{doc_id}/
│       └── app.db              # SQLite database
├── requirements.txt
└── .env
```

### Frontend Structure

```text
frontend/
├── index.html                  # Main application shell
├── assets/
│   ├── css/
│   │   ├── style.css           # Workspace layout, theme & toolbar
│   │   └── tutor.css           # Chat panel & floating action pills
│   └── js/
│       ├── app.js              # Entry point & app orchestration
│       ├── api.js              # Fetch client communicating with FastAPI
│       ├── document-viewer.js  # PDF.js & Image renderer (Layer 0)
│       ├── inking-canvas.js    # Stylus / S-Pen drawing canvases (Layers 1a/1b: highlighter + pen)
│       ├── live-watcher.js     # Stroke store, clustering & composite cropper
│       ├── tutor-chat.js       # Chat stream, context pills & KaTeX
│       └── voice-controls.js   # Mic modes (push-to-talk / toggle), voice commands & audio playback
└── vendor/
    └── pdfjs/                  # PDF.js library files
```

---

## 7. API Design

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `POST` | `/api/documents/upload` | Upload a PDF or Image note; returns `document_id` and page count. |
| `GET` | `/api/documents/{id}/page/{num}` | Fetch rendered page image and extracted text. |
| `POST` | `/api/tutor/ask` | Send user question with active text context or image crop (supports streaming). The crop is sent as a multipart file, not base64 JSON. |
| `POST` | `/api/tutor/check-math` | Specialized endpoint for handwritten math verification from canvas crops. |
| `GET` | `/api/sessions/{id}` | Retrieve conversation history and active annotations. |
| `POST` | `/api/voice/transcribe` | Upload recorded audio (WebM/MP4); returns the transcript via OpenRouter speech-to-text. |
| `POST` | `/api/voice/speak` | Send answer text; streams back synthesized speech audio via OpenRouter text-to-speech. |
| `GET` / `PUT` | `/api/documents/{id}/strokes` | Load / save vector strokes per page (normalized coordinates, saved in batches). |
| `GET` | `/api/documents/{id}/search` | Full-text search over page text (SQLite FTS5) for whole-document questions. |

All endpoints verify that the document belongs to the caller's session.

---

## 8. Context Management vs Heavy RAG

In this API-powered architecture, **heavy vector database RAG is deliberately simplified**:

1. **Large Context Window Efficiency:** Many modern multimodal models available through OpenRouter offer large context windows (check the limit of the chosen model). A complete 30-page lecture slide deck or syllabus is only ~15,000 to 40,000 tokens.
2. **Direct Context Injection:**
   - The active page text + the preceding/succeeding page text are directly injected into the prompt.
   - For visual selections, the exact composite crop is passed as an inline image part.
3. **Zero Indexing Latency:** The student can upload a document and begin asking questions **instantly** without waiting 30–60 seconds for vector chunking and embeddings.

### 8.1 Large Documents & Search

- Send only the current page plus one page before and after, together with the crop.
- For "ask the whole book" questions, search page text with SQLite FTS5 (no embeddings, no indexing wait), then inject the matching pages.

### 8.2 Supported Formats & Normalization

| Input | Handling |
| :--- | :--- |
| PDF (typed) | PDF.js render + text layer |
| PDF (scanned / iPad-note export with no text) | Marked `scanned`, lazy OCR, no text layer |
| PNG / JPG / WebP | Drawn directly onto Layer 0 |
| HEIC / HEIF | Converted to PNG (`pillow-heif`) |
| SVG | Kept as the page's vector source (`source.svg`), drawn into Layer 0 as an `<img>` at render resolution — sharp at any zoom (4.1); never inlined as HTML |
| .goodnotes, .notability, .note, .pages | Rejected: "Please export as PDF" |

Rules: detect type by first bytes (not extension); flatten transparency onto white; apply EXIF orientation; cap the page background size (for example, longest side 3000px — photo pages only; SVG pages re-rasterize from their vector source at render resolution). The full rules are in the Live Watcher spec, Section 3.1.

### 8.3 Scanned PDFs & OCR

- Detect per page with PyMuPDF: almost no text means the page is scanned.
- Run OCR lazily when the student opens the page, then cache the result. Never OCR a whole book on upload.
- Tesseract first (free, local, good on printed text). A vision model as fallback for messy scans or handwriting (better, but costs more and adds delay).
- The crop flow does not need OCR, because the vision model reads the crop. OCR only supplies page context and search.
- Plain image pages (PNG/JPG/HEIC) get the same lazy OCR as scanned PDF pages, so page context and FTS5 search work on them too.
- SVG pages with real `<text>` elements skip OCR: the backend extracts their text from the XML for context and search. Handwritten strokes in note-app exports are paths, so the vision model still reads them from crops.

### 8.4 Sessions, Upload Limits & Cost Control

- **Hackathon:** an anonymous session ID (random UUID cookie). Files live in `uploads/{session_id}/{doc_id}/`. Document IDs are random. Every endpoint checks ownership. **Production:** real login with the same ownership check.
- Maximum upload size (for example, 50 MB) and page count (for example, 300). Check file type by first bytes. Reject encrypted or broken PDFs with a clear message.
- Rate limit per session, cap output length, and cache answers by a hash of the crop and prompt.

### 8.5 Stroke Persistence

- SQLite table `strokes (id, doc_id, page_index, tool, color, width, points, created_at)`.
- Points are normalized (0 to 1 of page size), so zoom and screen density do not matter.
- Save in batches (every few seconds and on page change). Redraw from strokes after undo, erase or page change.

### 8.6 Error Handling

- If an AI call fails or times out, show an error state with a Retry button. The pill and crop stay, so the student's mark is never lost.

---

## 9. Known Gaps & Improvements

Open items and lessons, kept visible so they are not forgotten. Move items here when they are identified and remove them (with a revision note) when they are fixed.

### 9.1 Design gaps

- **Pan & zoom** — resolved: full viewport design in Section 4.1 (state, gestures, zoom-at-cursor, clamping, post-gesture re-render, watcher and pill interaction).
- **Model IDs and cost budget.** Section 3.2 records the model shortlist and estimated costs for the November 13 design.
- **Bangla / Banglish voice handling** — deferred by owner decision (2026-11-13): voice is English-only for now. The STT/TTS picks in 3.2 are English-first; revisit this item if multilingual voice becomes a requirement.

### 9.2 Engineering quality

- **Full-product tests.** Cover crop bounds and blending, upload contracts and the path from marking a page to receiving an answer. The demo has its own regression results. The competition checklist specifies the checks for the new build. [Demo results](../demo/DEMO_PLAN.md#delivery-and-remaining-checks) · [Sprint acceptance](ZERO_TO_LAUNCH.md#if-invited-to-the-final)
- **Rate limiting & answer caching are one-line bullets.** Pick a concrete mechanism (for example, per-session middleware plus a hash-keyed in-memory cache) before implementing, so they do not get skipped under pressure.
- **Deployment.** The demo handoff records its Render configuration. The new sprint build needs a declared host with signed-out public routes and a labeled, interactive sample if the provider is unavailable. [Demo hosting record](PRELIMINARY_SUBMISSION.md#8-links-deployment-and-demo-evidence) · [Sprint checks](ZERO_TO_LAUNCH.md)

### 9.3 Documentation hygiene

- The `plan/` folder holds the single live copy of both documents (Architecture + Watcher spec). Do not create duplicates of them elsewhere.
- Keep internal references consistent: when a section is added or removed, update every cross-reference and the revision notes in both documents.

---

## 10. Revision Notes

### v2.4
Changed in this revision:
- The product is named **Notlyzer**; the document title reflects it.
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
