/** PDF.js and image rendering, text selection, zoom and page navigation. */

import * as pdfjsLib from "../../vendor/pdfjs/pdf.min.mjs";

// Resolve the worker next to the PDF.js import before the first render.
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "../../vendor/pdfjs/pdf.worker.min.mjs",
  import.meta.url
).href;

const workspace = document.getElementById("workspace");
const container = document.getElementById("page-container");
const pageViewport = document.getElementById("page-viewport");
const canvas = document.getElementById("doc-canvas");
const canvasCtx = canvas.getContext("2d");
const inkCanvas = document.getElementById("ink-canvas");
const textLayerEl = document.getElementById("text-layer");
const hint = document.getElementById("workspace-hint");
const pageLabel = document.getElementById("page-label");
const prevBtn = document.getElementById("prev-page");
const nextBtn = document.getElementById("next-page");
const zoomOutBtn = document.getElementById("zoom-out");
const zoomInBtn = document.getElementById("zoom-in");
const zoomReadout = document.getElementById("zoom-readout");

/* Touch browsers do not consistently start native selection on PDF.js spans.
 * Select by dragging on text; blank page space keeps normal touch scrolling. */
let touchSelection = null;

function textPositionAt(x, y) {
  const position = document.caretPositionFromPoint?.(x, y);
  const range = position ? null : document.caretRangeFromPoint?.(x, y);
  const node = position?.offsetNode || range?.startContainer;
  const offset = position ? position.offset : range?.startOffset;
  if (!node || node.nodeType !== Node.TEXT_NODE || !textLayerEl.contains(node)) return null;
  return { node, offset };
}

function moveTouchSelection(event) {
  if (!touchSelection || event.pointerId !== touchSelection.pointerId) return;
  const position = textPositionAt(event.clientX, event.clientY);
  if (!position) return;
  event.preventDefault();
  window.getSelection()?.setBaseAndExtent(
    touchSelection.node, touchSelection.offset, position.node, position.offset
  );
}

function endTouchSelection(event) {
  if (!touchSelection || (event && event.pointerId !== touchSelection.pointerId)) return;
  const pointerId = touchSelection.pointerId;
  touchSelection = null;
  if (textLayerEl.hasPointerCapture(pointerId)) textLayerEl.releasePointerCapture(pointerId);
}

textLayerEl.addEventListener("pointerdown", event => {
  if (pinch || !pageReady || event.pointerType !== "touch" || event.isPrimary === false || touchSelection) return;
  if (!event.target.closest("span:not([role='img'])")) return;
  const position = textPositionAt(event.clientX, event.clientY);
  if (!position) return;
  event.preventDefault();
  touchSelection = { ...position, pointerId: event.pointerId };
  window.getSelection()?.collapse(position.node, position.offset);
  textLayerEl.setPointerCapture(event.pointerId);
});
textLayerEl.addEventListener("pointermove", moveTouchSelection);
textLayerEl.addEventListener("pointerup", event => {
  moveTouchSelection(event);
  endTouchSelection(event);
});
textLayerEl.addEventListener("pointercancel", endTouchSelection);
textLayerEl.addEventListener("lostpointercapture", endTouchSelection);

let pdfLoadingTask = null;
let textLayerTask = null;
let pdfDoc = null; // pdfjsLib.PDFDocumentProxy while a PDF is open
let docType = null; // "pdf" | "image"
let pageCount = 0;
let page = 0; // viewer.currentPage, 1-based
let renderSeq = 0; // supersedes stale async renders on fast nav
let pageReady = false;
let documentInfo = null;
let onPageChange = null; // callback(page) — app.js wires chat context
let pageListeners = []; // additional page-change listeners (watcher.js)

/* Zoom the complete page stack without resizing/wiping the annotation canvas. */
let zoom = 1;
let pinch = null;
let safariGestureZoom = null;
const zoomListeners = [];
let qualitySource = null;
let qualityTimer = null;
let qualityTask = null;
let qualityVersion = 0;

// Bound canvas memory on phones while respecting screen density and zoom.
function renderRatio(width, height, image = null) {
  const requested = Math.max(1, window.devicePixelRatio || 1) * zoom;
  const limit = Math.min(8192 / width, 8192 / height, Math.sqrt(16000000 / (width * height)));
  const native = image ? Math.min(image.naturalWidth / width, image.naturalHeight / height) : Infinity;
  return Math.min(requested, limit, native);
}

function clearQualitySource() {
  clearTimeout(qualityTimer);
  qualityVersion++;
  qualityTask?.cancel();
  qualityTask = null;
  qualitySource = null;
}

function scheduleQualityRender() {
  clearTimeout(qualityTimer);
  // Invalidate an older render as soon as the zoom changes.
  const version = ++qualityVersion;
  qualityTask?.cancel();
  qualityTask = null;
  if (!qualitySource) return;
  qualityTimer = setTimeout(async () => {
    const source = qualitySource;
    const width = parseFloat(canvas.style.width), height = parseFloat(canvas.style.height);
    const ratio = renderRatio(width, height, source.image);
    const targetWidth = Math.max(1, Math.ceil(width * ratio));
    const targetHeight = Math.max(1, Math.ceil(height * ratio));
    if (canvas.width === targetWidth && canvas.height === targetHeight) return;
    const buffer = document.createElement("canvas");
    buffer.width = targetWidth;
    buffer.height = targetHeight;
    const context = buffer.getContext("2d");
    try {
      if (source.proxy) {
        const viewport = source.proxy.getViewport({ scale: source.scale * ratio });
        const task = qualityTask = source.proxy.render({ canvasContext: context, viewport });
        await task.promise;
        if (qualityTask === task) qualityTask = null;
      } else {
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = "high";
        context.drawImage(source.image, 0, 0, buffer.width, buffer.height);
      }
      if (version !== qualityVersion || source !== qualitySource || !pageReady) return;
      // Swap the completed raster without changing layout, selection, or ink.
      canvas.width = buffer.width;
      canvas.height = buffer.height;
      canvasCtx.drawImage(buffer, 0, 0);
    } catch (error) {
      if (version === qualityVersion && error.name !== "RenderingCancelledException") {
        console.warn("Could not refresh document resolution", error);
      }
    }
  }, 150);
}

function updateZoomControls() {
  if (zoomReadout) {
    zoomReadout.textContent = `${Math.round(zoom * 100)}%`;
    zoomReadout.disabled = !pageReady;
  }
  if (zoomOutBtn) zoomOutBtn.disabled = !pageReady || zoom <= 0.5;
  if (zoomInBtn) zoomInBtn.disabled = !pageReady || zoom >= 4;
}

function syncZoomSize() {
  container.style.width = canvas.style.width;
  container.style.height = canvas.style.height;
  pageViewport.style.width = (parseFloat(canvas.style.width) || canvas.width) * zoom + "px";
  pageViewport.style.height = (parseFloat(canvas.style.height) || canvas.height) * zoom + "px";
  container.style.transform = "scale(" + zoom + ")";
  updateZoomControls();
}

function setZoom(value, clientX, clientY) {
  if (!pageReady || !Number.isFinite(value)) return;
  const next = Math.min(4, Math.max(0.5, value));
  if (next === zoom) return;
  const rect = workspace.getBoundingClientRect ? workspace.getBoundingClientRect() : null;
  const anchorX = Number.isFinite(clientX)
    ? clientX
    : (rect ? rect.left + rect.width / 2 : 0);
  const anchorY = Number.isFinite(clientY)
    ? clientY
    : (rect ? rect.top + rect.height / 2 : 0);
  const before = container.getBoundingClientRect();
  const x = (anchorX - before.left) / zoom;
  const y = (anchorY - before.top) / zoom;
  endTouchSelection();
  zoom = next;
  syncZoomSize();
  const after = container.getBoundingClientRect();
  workspace.scrollLeft += after.left + x * zoom - anchorX;
  workspace.scrollTop += after.top + y * zoom - anchorY;
  for (const cb of zoomListeners) cb(zoom);
  scheduleQualityRender();
}

function stepZoom(delta) {
  if (!pageReady) return;
  const snapped = Math.round((zoom + delta) * 4) / 4;
  setZoom(snapped);
}

function resetZoom() {
  pinch = null;
  safariGestureZoom = null;
  const changed = zoom !== 1;
  zoom = 1;
  syncZoomSize();
  if (changed) {
    for (const cb of zoomListeners) cb(zoom);
    scheduleQualityRender();
  }
}

workspace.addEventListener("wheel", event => {
  if (!pageReady || !(event.ctrlKey || event.metaKey) || !container.contains(event.target)) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? workspace.clientHeight : 1;
  setZoom(zoom * Math.exp(-event.deltaY * unit * 0.002), event.clientX, event.clientY);
}, { passive: false });

function touchPair(touches) {
  const a = touches[0], b = touches[1];
  return { distance: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
    x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
}

workspace.addEventListener("touchstart", event => {
  if (!pageReady || event.touches.length !== 2) return;
  if (!Array.from(event.touches).every(touch => container.contains(touch.target))) return;
  event.preventDefault();
  const pair = touchPair(event.touches);
  pinch = { distance: Math.max(1, pair.distance), zoom };
  endTouchSelection();
  for (const cb of zoomListeners) cb(zoom);
}, { passive: false, capture: true });

workspace.addEventListener("touchmove", event => {
  if (!pinch) return;
  event.preventDefault();
  if (event.touches.length !== 2) return;
  const pair = touchPair(event.touches);
  setZoom(pinch.zoom * pair.distance / pinch.distance, pair.x, pair.y);
}, { passive: false, capture: true });

function endPinch(event) {
  if (!pinch) return;
  event.preventDefault();
  if (!event.touches.length) pinch = null;
}
workspace.addEventListener("touchend", endPinch, { passive: false, capture: true });
workspace.addEventListener("touchcancel", endPinch, { passive: false, capture: true });

// Safari trackpads also emit gesture events rather than Ctrl+wheel.
workspace.addEventListener("gesturestart", event => {
  if (!pageReady || !container.contains(event.target)) return;
  event.preventDefault();
  safariGestureZoom = zoom;
}, { passive: false });
workspace.addEventListener("gesturechange", event => {
  if (safariGestureZoom === null) return;
  event.preventDefault();
  if (!pinch) setZoom(safariGestureZoom * event.scale, event.clientX, event.clientY);
}, { passive: false });
workspace.addEventListener("gestureend", event => {
  if (safariGestureZoom === null) return;
  event.preventDefault();
  safariGestureZoom = null;
}, { passive: false });

/** Keep ink aligned with the document. Resizing clears the ink bitmap. */
function syncInkCanvas() {
  inkCanvas.width = canvas.width;
  inkCanvas.height = canvas.height;
  inkCanvas.style.width = canvas.style.width;
  inkCanvas.style.height = canvas.style.height;
  syncZoomSize();
}

/** Fit-width CSS scale for a page proxy, clamped to keep huge pages sane. */
function fitScale(pageProxy) {
  const unscaled = pageProxy.getViewport({ scale: 1 });
  const available = Math.max(workspace.clientWidth - 40, 240);
  const scale = available / unscaled.width;
  return Math.min(Math.max(scale, 0.2), 3);
}

async function renderPdfPage(n) {
  clearQualitySource();
  const seq = ++renderSeq;
  const pageProxy = await pdfDoc.getPage(n);
  if (seq !== renderSeq) return;

  const cssViewport = pageProxy.getViewport({ scale: fitScale(pageProxy) });
  const dpr = renderRatio(cssViewport.width, cssViewport.height);
  const renderViewport = pageProxy.getViewport({ scale: cssViewport.scale * dpr });

  canvas.width = Math.floor(renderViewport.width);
  canvas.height = Math.floor(renderViewport.height);
  canvas.style.width = `${Math.floor(cssViewport.width)}px`;
  canvas.style.height = `${Math.floor(cssViewport.height)}px`;

  // TextLayer in PDF.js 4.x derives its geometry from --scale-factor.
  container.style.setProperty("--scale-factor", String(cssViewport.scale));

  await pageProxy.render({ canvasContext: canvasCtx, viewport: renderViewport })
    .promise;
  if (seq !== renderSeq) return; // a newer page render took over

  syncInkCanvas();
  textLayerEl.replaceChildren();
  textLayerEl.className = "textLayer";
  const textLayer = textLayerTask = new pdfjsLib.TextLayer({
    textContentSource: pageProxy.streamTextContent(),
    container: textLayerEl,
    viewport: cssViewport,
  });
  await textLayer.render();
  if (seq === renderSeq) qualitySource = { proxy: pageProxy, scale: cssViewport.scale };
}

async function renderImage(url) {
  clearQualitySource();
  const seq = ++renderSeq;
  const img = new Image();
  img.src = url;
  await img.decode();
  if (seq !== renderSeq) return;

  const available = Math.max(workspace.clientWidth - 40, 240);
  const scale = Math.min(available / img.naturalWidth, 3);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const ratio = renderRatio(w, h, img);
  canvas.width = Math.max(1, Math.ceil(w * ratio));
  canvas.height = Math.max(1, Math.ceil(h * ratio));
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  canvasCtx.imageSmoothingEnabled = true;
  canvasCtx.imageSmoothingQuality = "high";
  canvasCtx.drawImage(img, 0, 0, canvas.width, canvas.height);
  qualitySource = { image: img };

  syncInkCanvas();

  // Image pages have no selectable text.
  textLayerEl.replaceChildren();
}

function updateNav() {
  endTouchSelection();
  pageReady = true;
  pageLabel.textContent = pageCount > 0 ? `${page} / ${pageCount}` : "– / –";
  prevBtn.disabled = page <= 1;
  nextBtn.disabled = page >= pageCount;
  updateZoomControls();
  if (typeof onPageChange === "function") onPageChange(page);
  for (const cb of pageListeners) cb(page);
}

async function openDocument(uploadResponse) {
  clearQualitySource();
  const { document_id: documentId, doc_type: type, page_count: count } =
    uploadResponse;

  if (pdfDoc) {
    pdfDoc.destroy();
    pdfDoc = null;
  }
  renderSeq++; // invalidate any in-flight render of the previous document
  pageReady = false;
  documentInfo = uploadResponse;
  prevBtn.disabled = nextBtn.disabled = true;
  docType = type;
  pageCount = count;
  page = 1;

  resetZoom();
  workspace.scrollTop = workspace.scrollLeft = 0;
  hint.hidden = true;
  pageViewport.hidden = false;
  container.hidden = false;

  const url = `/api/documents/${documentId}/file`;
  if (type === "pdf") {
    const loading = pdfLoadingTask = pdfjsLib.getDocument({ url });
    const loaded = await loading.promise;
    if (pdfLoadingTask !== loading) return;
    pdfDoc = loaded;
    await renderPdfPage(1);
  } else {
    await renderImage(url);
  }
  if (documentInfo === uploadResponse) updateNav();
}

function closeDocument() {
  clearQualitySource();
  endTouchSelection();
  renderSeq++;
  pageReady = false;
  documentInfo = null;
  docType = null;
  pageCount = page = 0;
  textLayerTask?.cancel();
  textLayerTask = null;
  const loading = pdfLoadingTask;
  pdfLoadingTask = null;
  const loaded = pdfDoc;
  pdfDoc = null;
  // Destroying the loading task also releases the loaded PDF and its worker.
  const cleanup = loading ? loading.destroy() : loaded?.destroy();
  cleanup?.catch(() => {});
  const selection = window.getSelection();
  if (selection?.rangeCount && container.contains(selection.getRangeAt(0).commonAncestorContainer)) {
    selection.removeAllRanges();
  }
  textLayerEl.replaceChildren();
  canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
  resetZoom();
  container.hidden = true;
  pageViewport.hidden = true;
  hint.hidden = false;
  workspace.scrollTop = workspace.scrollLeft = 0;
  pageLabel.textContent = "– / –";
  prevBtn.disabled = nextBtn.disabled = true;
  if (typeof onPageChange === "function") onPageChange(0);
  for (const cb of pageListeners) cb(0);
}

async function setPage(n) {
  if (!pageReady || docType !== "pdf" || n < 1 || n > pageCount) return;
  pageReady = false;
  prevBtn.disabled = nextBtn.disabled = true;
  page = n;
  const expectedSeq = renderSeq + 1;
  try {
    await renderPdfPage(n);
  } catch (error) {
    if (expectedSeq === renderSeq) throw error;
    return; // Closing the document cancels pending PDF renders.
  }
  if (expectedSeq === renderSeq) updateNav();
}

prevBtn.addEventListener("click", () => setPage(page - 1));
nextBtn.addEventListener("click", () => setPage(page + 1));
zoomOutBtn?.addEventListener("click", () => stepZoom(-0.25));
zoomInBtn?.addEventListener("click", () => stepZoom(0.25));
zoomReadout?.addEventListener("click", () => resetZoom());

/** Selected text from the PDF.js text layer.
 *  Image pages have no text layer, so this is always "" there. Selections
 *  outside the page container (e.g. in the chat panel) are ignored. */
function getSelectedText() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return "";
  const range = sel.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return "";
  return sel.toString().trim();
}

export const viewer = {
  get documentId() { return documentInfo?.document_id; },
  get pageReady() { return pageReady; },
  get zoom() { return zoom; },
  get isPinching() { return Boolean(pinch); },
  onZoomChanged(cb) { zoomListeners.push(cb); },
  get pageContext() {
    if (!documentInfo) return "";
    const nearby = documentInfo.pages.slice(Math.max(0, page - 2), page + 1);
    return [documentInfo.filename, ...nearby.map(p => "[Page " + p.page + "] " + p.text.slice(0, 16000))].join("\n");
  },
  openDocument,
  closeDocument,
  setPage,
  nextPage: () => setPage(page + 1),
  prevPage: () => setPage(page - 1),
  zoomIn: () => stepZoom(0.25),
  zoomOut: () => stepZoom(-0.25),
  resetZoom,
  getSelection: getSelectedText,
  /** Register a callback(page) fired whenever the current page changes. */
  set onPageChange(cb) {
    onPageChange = cb;
  },
  /** Additional page-change listeners (watcher.js resets ink per page). */
  onPageChanged(cb) {
    pageListeners.push(cb);
  },
  get currentPage() {
    return page;
  },
  get pageCount() {
    return pageCount;
  },
  get docType() {
    return docType;
  },
  /** Wrapper element holding the canvas and text layer. */
  get pageContainerEl() {
    return container;
  },
  /** Clean document pixels for the composite crop. */
  get docCanvasEl() {
    return canvas;
  },
  get inkCanvasEl() {
    return inkCanvas;
  },
};
