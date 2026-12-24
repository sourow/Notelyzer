# Document Viewer & Live Watcher — Detailed Implementation Spec

This specification gives the exact DOM layering, coordinate math, rendering rules, stroke clustering, crop compositing, zoom behavior, and failure guards required so the reader and document watcher work identically on desktop, stylus, and mobile browsers.

---

## 1. Exact DOM Layering & CSS Contract

Mount the document inside a scrollable viewport with three stacked layers inside `#page-container`. **Keep floating action pills outside `#page-container`** so CSS zoom transforms never distort their fixed viewport positions.

```html
<section id="workspace" class="workspace">
  <p id="workspace-hint" class="workspace-hint">Upload a PDF or image to start reading.</p>
  <div id="page-viewport" class="page-viewport" hidden>
    <div id="page-container" class="page-container" hidden>
      <canvas id="doc-canvas" class="doc-layer"></canvas>
      <div id="text-layer" class="textLayer"></div>
      <canvas id="ink-canvas" class="ink-layer"></canvas>
    </div>
  </div>
</section>

<!-- MUST stay outside #page-container -->
<button id="selection-pill" class="selection-pill" type="button" hidden>Explain selection</button>
<button id="ink-pill" class="selection-pill" type="button" hidden>Explain mark</button>
```

**Critical CSS rules (do not break these):**
- `#page-container`: `position: relative; transform-origin: top left;` (scaled via `transform: scale(zoom)`).
- `#page-viewport`: `flex: none; margin-inline: auto;` — holds the zoomed layout dimensions (`cssWidth * zoom` × `cssHeight * zoom`) so native scrollbars work smoothly without resizing canvases.
- `#ink-canvas`: `position: absolute; inset: 0; z-index: 5; touch-action: none; user-select: none;`
  - Default (`select` tool): `pointer-events: none` so clicks and drags pass directly to `#text-layer`.
  - Ink tools (`pen` or `highlighter`): `pointer-events: auto` so `#ink-canvas` is the single event target.
- `.textLayer` spans: `.textLayer, .textLayer :is(span, br) { user-select: text; -webkit-user-select: text; }` and `.textLayer span:not([role="img"]) { touch-action: none; }` so touch-drag on text selects words while blank margins remain scrollable.
- `.selection-pill`: `position: fixed; z-index: 50; transform: translateX(-50%);`.
- Mobile (`@media (max-width: 900px)`): stack `.workspace-layout` vertically (`grid-template-rows: minmax(0, 2fr) minmax(min(9rem, 50%), 1fr)`) with `#tutor-collapse` toggling `.chat-collapsed` (`grid-template-rows: minmax(0, 1fr) auto; .chat-collapsed .chat-messages { display: none; }`).

---

## 2. Document Rendering, Zoom & High-Res Re-render ([document-viewer.js](../../frontend/assets/js/document-viewer.js))

### 2.1 PDF.js 4.10.38 Setup
- Vendor matching `pdf.min.mjs`, `pdf.worker.min.mjs`, and `pdf_viewer.css` from `pdfjs-dist@4.10.38` (legacy build) in `frontend/vendor/pdfjs/`.
- Set worker path relative to the module BEFORE first render:
  ```js
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("../../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  ```
- **Required for PDF.js 4.x text alignment:** Set CSS variable `--scale-factor` on `#page-container` to `String(cssViewport.scale)` on every PDF page render, and render `new pdfjsLib.TextLayer({ textContentSource: pageProxy.streamTextContent(), container: textLayerEl, viewport: cssViewport })`.
- Fit-width scale: `available = Math.max(workspace.clientWidth - 40, 240)`, `scale = Math.min(Math.max(available / unscaled.width, 0.2), 3)`.
- Image documents: `await img.decode()`, fit width capped at `3x`, clear `#text-layer` (images have no selectable text).
- Increment a monotonic `renderSeq` on every page turn, document open, or close, and discard any stale async render whose sequence no longer matches. Destroy the old `pdfLoadingTask` / `pdfDoc` and cancel `textLayerTask` on close or replacement.

### 2.2 Zoom Without Wiping Ink (50%–400%)
- **Never resize `#ink-canvas` on zoom** — resizing a `<canvas>` erases its bitmap.
- Instead, sync `#ink-canvas` backing dimensions (`width`, `height`, `style.width`, `style.height`) to `#doc-canvas` **only** on initial page render (`syncInkCanvas()`).
- On zoom (`zoom` clamped to `[0.5, 4.0]`):
  1. Read `before = container.getBoundingClientRect()` and compute anchor `x = (clientX - before.left) / zoom`, `y = (clientY - before.top) / zoom`.
  2. Update `zoom`, set `#page-viewport` to `cssWidth * zoom` × `cssHeight * zoom`, and set `container.style.transform = "scale(" + zoom + ")"`.
  3. Read `after = container.getBoundingClientRect()` and keep the cursor/pinch center pinned:
     `workspace.scrollLeft += after.left + x * zoom - clientX;`
     `workspace.scrollTop += after.top + y * zoom - clientY;`
  4. Notify zoom listeners (watcher cancels any in-progress stroke and hides `#ink-pill`).
  5. Schedule a **150 ms debounced sharp re-render** (`scheduleQualityRender()`) into an offscreen buffer canvas capped by `renderRatio`:
     ```js
     const requested = Math.max(1, window.devicePixelRatio || 1) * zoom;
     const limit = Math.min(8192 / width, 8192 / height, Math.sqrt(16000000 / (width * height)));
     const native = image ? Math.min(image.naturalWidth / width, image.naturalHeight / height) : Infinity;
     return Math.min(requested, limit, native);
     ```
     Swap the completed buffer into `#doc-canvas` ONLY if `qualityVersion` still matches and `pageReady` is true — leaving layout, text selection, and `#ink-canvas` untouched.
- Support: `Ctrl`/`Meta` + `wheel` (`zoom * Math.exp(-deltaY * unit * 0.002)`), two-finger `touchstart`/`touchmove`/`touchend` pinch (waiting until all fingers lift before clearing `pinch`), and Safari `gesturestart`/`gesturechange`/`gestureend`.

### 2.3 Touch Text Selection on Mobile PDFs
- On `pointerdown` inside `#text-layer` (`pointerType === "touch"`, `isPrimary !== false`, `!pinch`, target inside `span:not([role="img"])`), resolve caret via `document.caretPositionFromPoint` (fallback `document.caretRangeFromPoint`), capture pointer, and update `window.getSelection().setBaseAndExtent(...)` on `pointermove`. Release capture on `pointerup`/`pointercancel`/`lostpointercapture` or zoom.
- `viewer.getSelection()` MUST verify `container.contains(range.commonAncestorContainer)` so text selected inside the chat panel is ignored.

---

## 3. Stroke Capture, Clustering & Explain Pill ([watcher.js](../../frontend/assets/js/watcher.js))

### 3.1 Normalized Coordinates & Pointer Capture
- **Always normalize pointer coordinates against `inkCanvas.getBoundingClientRect()`** (never `offsetX`/`offsetY`, which break under CSS `transform: scale(zoom)`):
  ```js
  x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
  ```
- Each completed stroke stores `{ tool, points: [{x, y}, ...], bounds: { x0, y0, x1, y1 } }`.
- Start a stroke ONLY when `tool !== "select" && !viewer.isPinching && !active && e.isPrimary !== false && e.button === 0`. Call `e.preventDefault()` and `inkCanvas.setPointerCapture(e.pointerId)`.
- Ignore stationary taps (`points.length <= 1` on `pointerup` is discarded).
- Cancel and discard any unfinished stroke on `pointercancel`, `lostpointercapture`, zoom, tool switch, Undo, or page change, then call `redrawAll()`.

### 3.2 Pen vs. Highlighter Rendering (Avoid Alpha-Stacking Bug)
- Styles:
  - `pen`: `{ color: "#1a73e8", widthCss: 2.5, alpha: 1 }`
  - `highlighter`: `{ color: "#ffe066", widthCss: 16, alpha: 0.22 }`
- `lineCap = "round"`, `lineJoin = "round"`, `lineWidth = style.widthCss * cssToCanvas()`, where `cssToCanvas() = inkCanvas.width / (parseFloat(inkCanvas.style.width) || inkCanvas.width)`.
- **Critical highlighter rule:** Drawing highlighter segment-by-segment causes overlapping joints to turn dark/opaque. On `pointermove` when `active.tool === "highlighter"`, call `redrawAll()` so each completed and active highlighter stroke is painted in a **single `beginPath() ... stroke()` pass**.

### 3.3 Proximity Clustering, Idle Offer & Immediate Live Push
- Cluster completed strokes sequentially using normalized gap `gap = 60 / (parseFloat(inkCanvas.style.width) || inkCanvas.width)`: if a stroke's bounding box overlaps an existing cluster's bounds expanded by `gap`, merge it and union `bounds`.
- Take the cluster containing the **most recent completed stroke**. Check its rendered screen size via `inkCanvas.getBoundingClientRect()`: reject accidental micro-marks where `Math.max(wCss, hCss) < 20`.
- **Two parallel triggers on `pointerup`:**
  1. **Immediate silent Live update:** If a Live call is already connected (`watcher.isSharing()`), immediately invoke `watcher.onMarkChanged(describeCluster(cluster))` without waiting for the idle timer.
  2. **Floating Explain pill:** Start a debounce timer (`1500 ms` for `pen`, `1000 ms` for `highlighter`). When it fires, position `#ink-pill` at `left = Math.round(rect.left + ((x0 + x1) / 2) * rect.width)`, `top = Math.max(8, Math.round(rect.top + y0 * rect.height - 44))` and auto-hide after `6000 ms`.
- Keep clicks from clearing focus/selection: attach `e.preventDefault()` on `#ink-pill` `mousedown` and `#selection-pill` `pointerdown`.

---

## 4. Text Extraction & Dual-Scale Composite Crop

### 4.1 Text Under Mark (Unpadded Bounds)
Convert normalized cluster bounds to viewport coordinates via `inkCanvas.getBoundingClientRect()` (NO padding). Iterate `.textLayer span` elements with non-zero bounding boxes; collect `span.textContent` for every intersecting span, join with spaces, collapse whitespace, and trim. (On scanned PDFs or images this returns `""`, and the image crop carries the visual evidence.)

### 4.2 Composite Document + Ink Crop (`imageForBounds`)
**Critical dual-scale rule:** After zoom triggers `scheduleQualityRender()`, `#doc-canvas` may have a sharper backing resolution (`doc.width × doc.height`) than `#ink-canvas` (`inkCanvas.width × inkCanvas.height`). Map them separately onto one offscreen canvas:
1. Convert `boundsNorm` to `#ink-canvas` pixels and add padding `pad = Math.round(25 * cssToCanvas())`, clamped to `[0, inkCanvas.width]` × `[0, inkCanvas.height]`.
2. Compute output scale `scale = Math.min(1, 1600 / Math.max(w, h))`; create an offscreen `<canvas>` of `Math.max(1, Math.round(w * scale))` × `Math.max(1, Math.round(h * scale))`.
3. Fill background with solid `"white"` (transparent PDF/PNG backgrounds turn black in JPEG otherwise!).
4. Compute `docScaleX = doc.width / inkCanvas.width`, `docScaleY = doc.height / inkCanvas.height`, draw `#doc-canvas` region `(x * docScaleX, y * docScaleY, w * docScaleX, h * docScaleY)` onto `(0, 0, off.width, off.height)`.
5. Draw `#ink-canvas` region `(x, y, w, h)` onto `(0, 0, off.width, off.height)`.
6. Export `off.toDataURL("image/jpeg", 0.85).split(",")[1]` and return `{ inlineData: { mimeType: "image/jpeg", data } }`.

Full-page screenshots reuse the exact same function with `fullPage = { x0: 0, y0: 0, x1: 1, y1: 1 }`.

---

## 5. Undo, Page Turns & Regression Checklist
- **Undo (`#ink-undo`)**: cancel active stroke and debounce timer, `strokes.pop()`, `redrawAll()`, hide pill, and invoke `watcher.onMarkChanged(contextSnapshot().mark)` (sending `"Current page mark cleared."` if no strokes remain).
- **Page change / document close**: cancel active stroke and debounce, clear `strokes = []`, hide pill, clear `#ink-canvas`; if `!viewer.pageReady`, switch back to `select` tool and hide `#tool-nav`.
- **Required automated tests**:
  - [document-zoom.test.cjs](../../frontend/tests/document-zoom.test.cjs) — cursor-anchored zoom bounds (50–400%), pinch zoom, `renderRatio` caps, ink preservation.
  - [mobile-tools.test.cjs](../../frontend/tests/mobile-tools.test.cjs) — touch/pen/mouse strokes, secondary finger rejection, `pointercancel`/`lostpointercapture`, taps ignored, Explain selection preservation.
  - [live-evidence.test.cjs](../../frontend/tests/live-evidence.test.cjs) & [test_live_browser.py](../../backend/tests/test_live_browser.py) — full end-to-end watcher & Live socket behavior.
