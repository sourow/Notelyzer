# Live Document & Stylus Watcher — Technical Specification

This specification describes the full product backlog. The frozen demo uses a single ink canvas, groups nearby strokes, and shares completed marks during a Gemini Live session. Page turns clear its ink. The individual sprint plan calls for a fresh project and a smaller set of watcher features. [Demo status](../demo/DEMO_PLAN.md) · [Sprint scope](ZERO_TO_LAUNCH.md)

**Version:** 1.3 (layer split, coordinate fix, stroke clustering, file pipeline, zoom-aware pills, voice snapshots)  
**Target Environments:** Web Browsers (Chrome / Edge / Safari), Tablets (iPad with Apple Pencil, Android with S-Pen), Laptops/Desktops  
**Primary Role:** Real-time observer of student interactions, highlights, stylus strokes, and note modifications.

---

## 1. Overview & Objective

The **Live Watcher** is an event-driven subsystem that continuously tracks what a student is reading, marking, or scribbling across any uploaded document (PDF, scanned textbook page, photo of handwritten notes, or blank scratchpad).

Instead of forcing the student to manually take screenshots or copy-paste text into a chat box:
1. The student simply **reads, highlights with an S-Pen/Apple Pencil, selects text with a mouse, or draws a box around an equation**.
2. The Live Watcher **instantly detects the modification or selection**.
3. It extracts the visual change (bounding box crop) or text slice along with the surrounding page context.
4. It presents unobtrusive, contextual actions (e.g., floating smart pills) and feeds the exact context to the Multimodal AI Tutor.

---

## 2. The Layered Canvas Architecture (4 canvases + PDF text layer)

To ensure high performance and zero lag on mobile and tablet browsers, the workspace renders every document page using a **Layered Stacking Context** (document canvas, PDF text layer, highlighter canvas, pen canvas, UI overlay):

```text
┌────────────────────────────────────────────────────────────────────────┐
│  LAYER 2: UI & Interaction Layer (HTML5 Overlay)                       │
│  - Floating AI Action Pills ([💡 Explain] [🇧🇩 বাংলা] [❓ Quiz])        │
│  - Bounding box selection frames, lasso outlines                       │
├────────────────────────────────────────────────────────────────────────┤
│  LAYER 1b: Pen Canvas (<canvas class="ink-layer pen-layer">)           │
│  - Handwritten pen strokes, S-Pen / Apple Pencil ink, eraser ops       │
│  - Receives pointer events only in Pen / Highlighter / Eraser mode     │
├────────────────────────────────────────────────────────────────────────┤
│  LAYER 1a: Highlighter Canvas (<canvas class="highlight-layer">)       │
│  - Solid-colour highlighter strokes (overlaps do not darken)           │
│  - CSS: mix-blend-mode: multiply; opacity: 0.4                         │
│  - Never takes pointer events (Layer 1b is the event target)           │
├────────────────────────────────────────────────────────────────────────┤
│  LAYER 0T: PDF.js Text Layer (PDF pages only, transparent text)        │
│  - Receives native mouse text selection in Select mode                 │
│  - Must use the same PDF.js viewport scale as Layer 0                  │
├────────────────────────────────────────────────────────────────────────┤
│  LAYER 0: Document Background Canvas (<canvas class="doc-layer">)      │
│  - Clean PDF page render (via PDF.js) OR                               │
│  - Uploaded photo/scan of notebook (PNG/JPG) OR                        │
│  - Ruled/grid lines for blank math scratchpad                          │
└────────────────────────────────────────────────────────────────────────┘
```

### Why Layer Separation is Essential:
1. **Non-Destructive Annotations:** The original document pixels are never contaminated by the user's pen strokes.
2. **Instant Visual Diffing:** The system always has access to:
   - The clean source document (`Layer 0`).
   - The user's new markings alone (`Layer 1a` + `Layer 1b`).
   - The combined composite (`Layer 0` + `Layer 1a` + `Layer 1b`, blended exactly as shown on screen).
3. **Retina & High-DPI Scaling:** Canvases are scaled by `window.devicePixelRatio` so stylus handwriting remains razor-sharp on iPad Pro and modern displays.
4. **One Coordinate Rule:** All engine coordinates (stroke bounds, crops) are in **canvas pixels**, computed from `getBoundingClientRect()` (see 4.2). Stored strokes are normalized (0 to 1 of page size). CSS pixels and canvas pixels are never mixed.

---

## 3. Document-Agnostic Abstraction

The Watcher does not care what format the document originally was. Every file is normalized into a unified `DocumentSession`:

```typescript
interface DocumentPage {
  pageIndex: number;
  width: number;
  height: number;
  backgroundSource: "pdf" | "image" | "svg" | "blank";
  extractedText: string; // Pre-extracted text if PDF, or empty if scanned image
  isScanned: boolean;    // true when a PDF page has no usable text layer (lazy OCR candidate)
  renderBackground(ctx: CanvasRenderingContext2D): Promise<void>;
}
```

- **PDF Documents:** PDF.js renders each page into `Layer 0` and populates a hidden text layer for native mouse selection.
- **Scanned Notebooks / Photos (`.jpg`, `.png`, `.webp`):** The image is drawn directly onto `Layer 0`.
- **SVG pages:** the vector source is loaded as an `<img>` and drawn into `Layer 0` at render resolution — sharp at any zoom (Architecture 4.1).
- **Blank Math Pad:** `Layer 0` is filled with an optional mathematical grid or college-ruled lines.

### 3.1 Supported Input Formats & Normalization

Every upload is detected by its **first bytes (magic number), not its file extension**. The backend then normalizes it into page images (and page text, where it exists) before Layer 0 draws it.

| Input | Handling |
| :--- | :--- |
| **PDF (typed)** | PDF.js render + transparent text layer |
| **PDF (scanned, or iPad-note export with no text)** | Marked `isScanned`; no text layer; lazy OCR (see rules below) |
| **PNG / JPG / WebP** | Drawn directly onto Layer 0 |
| **HEIC / HEIF** (iPhone and iPad photos) | Converted to PNG on the backend (`pillow-heif`) |
| **SVG** | Kept as the page's vector source (`source.svg`); drawn into Layer 0 as an `<img>` at render resolution — sharp at any zoom (Architecture 4.1); never inlined as HTML |
| **.goodnotes, .notability, .note, .pages** | Rejected with: "Please export as PDF" |

Normalization rules:
- **Flatten transparent backgrounds onto white.** Note-app exports are often transparent with dark ink. Without this the ink can vanish on dark themes, and the AI may see dark ink on a dark background in the crop.
- **Apply EXIF orientation** so phone and iPad photos are not sideways.
- **Never inline SVG as HTML** (it can contain scripts). Load it only as an `<img>` and draw it into the canvas at render resolution; keep the original file as the page's vector source.
- **Cap the page background size** (for example, longest side 3000px). This limit applies to Layer 0 only, not to the crop sent to the AI. It applies to photo pages; SVG pages re-rasterize from their vector source at render resolution instead.
- **Pages with no text layer** (images, scanned PDFs, SVG handwriting): Stream A does not exist. The Select tool becomes **Box Select** (drag a rectangle), and the crop goes to the AI exactly like a pen mark.
- **Lazy OCR:** runs only when the student opens that page, and the result is cached. Tesseract first, a vision model as fallback for messy scans or handwriting. The crop flow itself does not need OCR; OCR only supplies page-text context and search.

---

## 4. Change Detection Mechanics

The Live Watcher monitors two primary event streams:

```mermaid
flowchart TD
    subgraph Inputs ["User Input Streams"]
        A["Mouse Text Selection"]
        B["Stylus / S-Pen / Touch Drawing"]
        C["Box / Lasso Snipping"]
    end

    subgraph Watcher ["Live Watcher Engine"]
        W1["DOM selectionchange Listener"]
        W2["PointerEvent Stroke Tracker"]
        WS["Stroke Store (vector strokes)"]
        W3["Debounce Idle Timer (tool-specific: ~1.0s highlighter, ~1.5s pen)"]
        WC["Proximity Clusterer"]
        W4["Bounding Box Calculator"]
        W5["Composite Cropper"]
    end

    subgraph Output ["Context Dispatch"]
        D["Floating Action Pill UI"]
        E["Active Context State Object"]
        F["Multimodal AI API Request"]
    end

    A --> W1
    W1 --> D
    W1 --> E

    B --> W2
    W2 --> WS
    WS --> W3
    W3 --> WC
    WC --> W4
    W4 --> W5
    W5 --> D
    W5 --> E

    C --> W4

    D --> F
    E --> F
```

---

### 4.1 Stream A: Digital Text Selection Watcher
For documents containing digital text (standard PDFs):
- **Triggers:** `selectionchange` on `document` and `mouseup` on `.textLayer`.
- **Extraction:**
  - `const text = window.getSelection().toString().trim();`
  - Get client coordinates via `range.getBoundingClientRect()`.
  - Position the floating action bar 40px above the selection center.
- **Tool-mode switching (required):** The ink canvases sit above the text layer and would swallow mouse events. Text selection only works in **Select** mode:
  ```javascript
  function setTool(tool) {
    // Layer 1b is the single event target; Layer 1a (highlighter) never takes events.
    highlightCanvas.style.pointerEvents = 'none';
    penCanvas.style.pointerEvents = (tool === 'select') ? 'none' : 'auto';
  }
  ```
- **Text layer alignment:** The PDF.js text layer must use the same viewport scale as Layer 0, or the selection will be slightly off.
- **Pages without a text layer:** use Box Select (see 3.1).

---

### 4.2 Stream B: Stylus / S-Pen Ink & Highlight Watcher
For handwritten notes, printed scans, or scribbled math:

1. **Capture via Pointer Events API:**
   ```javascript
   inkCanvas.addEventListener('pointerdown', handlePointerDown);
   inkCanvas.addEventListener('pointermove', handlePointerMove);
   inkCanvas.addEventListener('pointerup', handlePointerUp);
   inkCanvas.addEventListener('pointercancel', handlePointerUp);
   ```
   *Pointer Events natively distinguish:*
   - `e.pointerType === 'pen'`: Stylus (S-Pen, Apple Pencil, Surface Pen) with `e.pressure` and `e.tiltX/Y`.
   - `e.pointerType === 'touch'`: Finger gestures (can be reserved for panning/zooming).
   - `e.pointerType === 'mouse'`: Desktop mouse clicks.

2. **Stroke Store + Bounds in Canvas Pixels:**
   Every stroke is saved as data (see Section 9). Bounds are always recalculated from the stroke list, never kept as a running value. Points are converted with the bounding rect, so screen density and zoom are handled in one place:
   ```javascript
   function toCanvasPoint(e, canvas) {
     const rect = canvas.getBoundingClientRect();
     return {
       x: (e.clientX - rect.left) * (canvas.width  / rect.width),
       y: (e.clientY - rect.top)  * (canvas.height / rect.height),
     };
   }

   function handlePointerMove(e) {
     if (!isDrawing) return;
     const p = toCanvasPoint(e, penCanvas);
     currentStroke.points.push({ x: p.x, y: p.y, pressure: e.pressure });
     currentStroke.bounds = expandBounds(currentStroke.bounds, p); // min/max update
   }
   ```

3. **Group Strokes into Clusters (not one big envelope):**
   A new stroke joins an existing cluster only if it is near that cluster's box (about one text line plus padding). Otherwise it starts a new cluster. This stops a far-away mark from stretching one giant box.
   ```javascript
   function clusterStrokes(strokes, gap = 60 * (window.devicePixelRatio || 1)) {
     const clusters = [];
     for (const s of strokes) {
       const hit = clusters.find(c => overlaps(expand(c.bounds, gap), s.bounds));
       if (hit) { hit.strokes.push(s); hit.bounds = union(hit.bounds, s.bounds); }
       else clusters.push({ strokes: [s], bounds: { ...s.bounds } });
     }
     return clusters;
   }
   ```

4. **Tool-Specific Debounced Pause Detection:**
   Students pause naturally when they finish writing a formula or highlighting a sentence. The wait depends on the tool:

   | Tool | Wait before pill |
   | :--- | :--- |
   | Highlighter | ~1.0s |
   | Pen (study mode) | ~1.5s |
   | Pen (math mode) | No automatic pill. The student taps "Check Math" (math needs thinking pauses). |

   - When `pointerup` fires, the timer starts.
   - A new stroke near the active cluster resets the timer and expands that cluster (capturing multi-stroke words or complex formulas).
   - A far-away stroke starts a new cluster.
   - Once the timer expires, the watcher emits a `DocumentChangeEvent` for the **most recent cluster only**.

5. **Ignore Accidental Marks:**
   Skip a cluster if it is very small (about 20 CSS px across), is a single dot, or comes from the eraser. A long flat line under text is an underline, so keep it.

6. **Pill Control (no API call until tap):**
   - Show one pill at a time, on the most recent cluster.
   - Auto-hide the pill after about 6 seconds.
   - Do not show it again for the same cluster unless its strokes changed (compare stroke IDs).
   - The pill is passive: **no API call is made until the student taps it.** This saves cost and avoids annoyance.

7. **Erase / Undo / Page Change / Zoom:**
   - On erase or undo, recompute the cluster from the remaining strokes. If it is empty, remove the pill.
   - On page change, drop pending clusters.
   - On pan or zoom start, hide the pill and cancel the pending timer; when the gesture settles, restart the timer for the most recent cluster once (full design: Architecture document, Section 4.1).

8. **Text Under a Pen Mark (PDF pages):**
   To fill `text_content` for a stylus mark on a PDF, find the text-layer spans whose rectangles overlap the cluster bounds and join their text. On scanned or image pages there is no text layer, so the vision model reads the crop.

9. **Composite Crop Generation (layer-accurate, full-resolution PNG):**
   ```javascript
   function generateCompositeCrop(bounds) {
     const dpr = window.devicePixelRatio || 1;
     const pad = 25 * dpr; // context buffer around mark, in canvas pixels
     const x = Math.round(Math.max(0, bounds.minX - pad));
     const y = Math.round(Math.max(0, bounds.minY - pad));
     const w = Math.round(Math.min(docCanvas.width  - x, (bounds.maxX - bounds.minX) + pad * 2));
     const h = Math.round(Math.min(docCanvas.height - y, (bounds.maxY - bounds.minY) + pad * 2));

     // Offscreen canvas for composite rendering
     const cropCanvas = document.createElement('canvas');
     cropCanvas.width = w;
     cropCanvas.height = h;
     const ctx = cropCanvas.getContext('2d');

     // 1. Draw background document slice
     ctx.drawImage(docCanvas, x, y, w, h, 0, 0, w, h);
     // 2. Highlighter slice, blended the same way as on screen
     ctx.globalCompositeOperation = 'multiply';
     ctx.globalAlpha = 0.4;
     ctx.drawImage(highlightCanvas, x, y, w, h, 0, 0, w, h);
     ctx.globalAlpha = 1;
     ctx.globalCompositeOperation = 'source-over';
     // 3. Pen slice on top
     ctx.drawImage(penCanvas, x, y, w, h, 0, 0, w, h);

     // Full-resolution PNG (no downscaling)
     return new Promise(resolve => cropCanvas.toBlob(resolve, 'image/png'));
   }
   ```
   Notes:
   - The document, highlighter and pen canvases must be exactly the same size.
   - Highlighter strokes are drawn in a **solid** colour. The CSS opacity makes them see-through, so overlapping parts of one stroke do not get darker.
   - The crop is sent as a **binary multipart file**, not base64 inside JSON (base64 adds about 33% size).

10. **On-Demand Context Snapshot (voice):** When a voice recording starts, `voice-controls` asks the watcher for the current context immediately — the in-progress stroke's bounds (plus padding) if the student is mid-stroke, else the most recent cluster, else the page text. No debounce wait (Architecture 5.5).

---

## 5. Event Payload & Live Context State

The Live Watcher maintains a central reactive state in the frontend:

```json
{
  "document_id": "doc_physics_ch4",
  "page_index": 3,
  "change_type": "stylus_annotation",
  "tool_used": "highlighter",
  "timestamp": 1731464400,
  "selection_bounds": {
    "x": 240,
    "y": 512,
    "width": 380,
    "height": 95
  },
  "text_content": "Newton's Third Law states that every action has an equal and opposite reaction...",
  "crop_image": "<multipart file part: crop.png (full-resolution PNG)>",
  "surrounding_context": "Previous paragraph discussing momentum conservation..."
}
```

`selection_bounds` are computed in canvas pixels and converted to normalized page coordinates when stored. The crop image travels as a binary multipart part next to this JSON metadata, not as base64 text.

Whenever the student types or speaks into the AI Tutor, this active payload is automatically bundled with the prompt.

---

## 6. Prompt Engineering for Detected Changes

When the student triggers an action on a detected change, the backend sends a specialized multimodal prompt to the API:

### Scenario A: Highlighter on a Note / Textbook
> **System Instruction:**  
> "You are an expert tutor. The user has highlighted a specific region of their study notes (visible in the attached crop with semi-transparent color overlay).  
> 1. Read the highlighted text or diagram.  
> 2. Explain the core concept in simple terms.  
> 3. Provide one real-world intuition or example.  
> 4. If asked in Bangla/Banglish, respond fluently in that language."

### Scenario B: Handwritten Math Scribble ("Check My Math")
> **System Instruction:**  
> "You are a patient mathematics tutor. The student wrote the attached mathematical steps by hand.  
> 1. Transcribe the problem and each step written by the student.  
> 2. Verify each step sequentially.  
> 3. If an algebraic, arithmetic, or conceptual mistake occurs, clearly indicate the exact line where it happened and explain WHY it is incorrect.  
> 4. Provide the correct next step. Format all equations with standard LaTeX ($...$)."

---

## 7. Tablet & Stylus Optimization Guidelines

1. **CSS Touch Action:**
   The canvas container must have:
   ```css
   .ink-canvas {
       touch-action: none;
       -webkit-user-select: none;
       user-select: none;
   }
   ```
   This prevents the browser on iPad/Android from interpreting pen touches as page scrolling or gestures.

   The highlighter canvas (Layer 1a) needs its blend style, and only the top ink canvas (Layer 1b) should take pointer events (see 4.1):
   ```css
   .highlight-layer { mix-blend-mode: multiply; opacity: 0.4; pointer-events: none; }
   ```

2. **Palm Rejection Strategy:**
   - In `pointerdown`, check `if (e.pointerType === 'touch' && activeTool === 'pen') return;`
   - If the active tool is a pen/stylus, touch events are either ignored or mapped exclusively to two-finger canvas panning/zooming.

3. **Retina Display Rendering:**
   ```javascript
   const dpr = window.devicePixelRatio || 1;
   canvas.width = rect.width * dpr;
   canvas.height = rect.height * dpr;
   ctx.scale(dpr, dpr);
   ```
   Ensures that S-Pen and Apple Pencil strokes do not appear blurry or pixelated.

   **Convention note:** Section 4.2 uses canvas-pixel coordinates. If strokes are drawn from canvas-pixel points, draw without `ctx.scale(dpr, dpr)` (or divide the points by `dpr` first). Pick one convention and use it everywhere, so scaling is never applied twice.

---

## 8. Summary of Benefits

- **Zero friction:** Students don't need to manually snip, screenshot, or retype.
- **Device agnostic:** Works with mouse on PC, finger on laptop, Apple Pencil on iPad, and S-Pen on Galaxy tablets.
- **Multimodal ready:** Combines visual context (diagrams, math) with textual context into a single lightweight API call.

---

## 9. Stroke Data Model & Storage

Strokes are stored as data, not pixels, so undo, erase, zoom and redraw all work.

```json
{
  "id": "stroke_0042",
  "doc_id": "doc_physics_ch4",
  "page_index": 3,
  "tool": "pen",
  "color": "#1a73e8",
  "width": 3,
  "points": [{ "x": 0.412, "y": 0.236, "pressure": 0.6 }],
  "created_at": 1731464400
}
```

- `tool` is `pen`, `highlighter` or `eraser`.
- Points are **normalized** (0 to 1 of page width and height), so zoom, window size and screen density never break saved ink. They are converted to canvas pixels when drawing.
- Strokes are saved in batches (every few seconds and on page change), not on every stroke.
- After undo, erase or page change, the canvases are redrawn from the stroke list.
- Persistence is in the SQLite `strokes` table (see the Project Architecture document).

---

## 10. Revision Notes

### v1.3
Changed in this revision:
- SVG changed from rasterize-once to vector-source rendering (Sections 3, 3.1): the original is kept as `source.svg` and drawn into Layer 0 at render resolution, so SVG pages stay sharp at any zoom like PDF pages.
- New item 4.2.10: on-demand context snapshot for voice — voice input gets the in-progress stroke cluster without waiting for the debounce timer.

### v1.2
Changed in this revision:
- Zoom/pan no longer silently drops pending clusters: the pill hides and the timer cancels when the gesture starts, then restarts once for the most recent cluster when the gesture settles (Architecture document, Section 4.1).
- The pan and zoom design now exists in the Architecture document (Section 4.1), so the reference in the v1.1 notes below is no longer dangling.

### v1.1

Changed in this revision:
- Layer model: 3 layers became highlighter canvas (1a) + pen canvas (1b) + PDF text layer (0T).
- One coordinate rule (canvas pixels in the engine, normalized when stored); crop code fixed for high-DPI screens.
- Tool-mode switching so text selection and pen drawing do not conflict.
- Highlighter blending matches between screen and crop.
- Stroke store, proximity clustering, tool-specific pause times, accident filtering and pill control.
- Crop is a full-resolution PNG sent as multipart (no base64, no downscaling).
- Supported file formats, normalization and lazy OCR (Section 3.1).
- Stroke data model (Section 9).

Not changed from v1.0: AI prompts (Section 6), palm rejection details, math-checking behavior, and language handling.
