/** Continuous vertical PDF stack with lazy/virtualized rendering, zoom, and text selection. */

import * as pdfjsLib from "../../vendor/pdfjs/pdf.min.mjs";

// Resolve the worker next to the PDF.js import before the first render.
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "../../vendor/pdfjs/pdf.worker.min.mjs",
  import.meta.url
).href;

const PAGE_GAP = 20;
const RESIDENT_RADIUS = 2;
const OBSERVER_ROOT_MARGIN = "1200px 0px";

const workspace = document.getElementById("workspace");
const pageViewport = document.getElementById("page-viewport");
const container = document.getElementById("page-container");
const pageStack = document.getElementById("page-stack") || container;
const canvas = document.getElementById("doc-canvas");
const canvasCtx = canvas.getContext("2d");
const inkCanvas = document.getElementById("ink-canvas");
const textLayerEl = document.getElementById("text-layer");
const hint = document.getElementById("workspace-hint");
const pageLabel = document.getElementById("page-label");
const zoomOutBtn = document.getElementById("zoom-out");
const zoomInBtn = document.getElementById("zoom-in");
const zoomReadout = document.getElementById("zoom-readout");

/* Touch browsers do not consistently start native selection on PDF.js spans.
 * Select by dragging on text; blank page space keeps normal touch scrolling. */
let touchSelection = null;

function textPositionAt(x, y, layerEl) {
  const position = document.caretPositionFromPoint?.(x, y);
  const range = position ? null : document.caretRangeFromPoint?.(x, y);
  const node = position?.offsetNode || range?.startContainer;
  const offset = position ? position.offset : range?.startOffset;
  if (!node || node.nodeType !== Node.TEXT_NODE || !layerEl.contains(node)) return null;
  return { node, offset };
}

function moveTouchSelection(event) {
  if (!touchSelection || event.pointerId !== touchSelection.pointerId) return;
  const position = textPositionAt(event.clientX, event.clientY, touchSelection.layerEl);
  if (!position) return;
  event.preventDefault();
  window.getSelection()?.setBaseAndExtent(
    touchSelection.node, touchSelection.offset, position.node, position.offset
  );
}

function endTouchSelection(event) {
  if (!touchSelection || (event && event.pointerId !== touchSelection.pointerId)) return;
  const { pointerId, layerEl } = touchSelection;
  touchSelection = null;
  if (layerEl?.hasPointerCapture?.(pointerId)) layerEl.releasePointerCapture(pointerId);
}

function bindTouchSelection(layerEl) {
  if (!layerEl || layerEl._touchBound) return;
  layerEl._touchBound = true;
  layerEl.addEventListener("pointerdown", event => {
    if (pinch || !pageReady || event.pointerType !== "touch" || event.isPrimary === false || touchSelection) return;
    if (!event.target?.closest?.("span:not([role='img'])")) return;
    const position = textPositionAt(event.clientX, event.clientY, layerEl);
    if (!position) return;
    event.preventDefault();
    touchSelection = { ...position, pointerId: event.pointerId, layerEl };
    window.getSelection()?.collapse(position.node, position.offset);
    layerEl.setPointerCapture?.(event.pointerId);
  });
  layerEl.addEventListener("pointermove", moveTouchSelection);
  layerEl.addEventListener("pointerup", event => {
    moveTouchSelection(event);
    endTouchSelection(event);
  });
  layerEl.addEventListener("pointercancel", endTouchSelection);
  layerEl.addEventListener("lostpointercapture", endTouchSelection);
}

bindTouchSelection(textLayerEl);

let pdfLoadingTask = null;
let pdfDoc = null; // pdfjsLib.PDFDocumentProxy while a PDF is open
let docType = null; // "pdf" | "image"
let pageCount = 0;
let page = 0; // viewer.currentPage, 1-based
let docSeq = 0; // supersedes stale async renders across document open/close
let pageReady = false;
let documentInfo = null;
let onPageChange = null; // callback(page) — app.js wires chat context
const pageListeners = []; // callback(page, { reason })
const slotCreatedListeners = []; // callback(pageNum, slot)
const canvasRedrawnListeners = []; // callback(pageNum, slot)

/** Map<pageNum, slot> for every page 1..pageCount in the open document. */
const slots = new Map();
let pageObserver = null;
let scrollRaf = null;
let suppressScrollUntil = 0;

/* Zoom the complete page stack without resizing/wiping any annotation canvas. */
let zoom = 1;
let pinch = null;
let safariGestureZoom = null;
const zoomListeners = [];
let qualityTimer = null;
let qualityVersion = 0;

function slotTop(slot) {
  if (
    slot.pageNum === 1 &&
    typeof slot.container?.offsetTop === "number"
  ) {
    return slot.container.offsetTop;
  }
  if (
    typeof slot.container?.offsetTop === "number" &&
    slot.container.offsetTop > 0
  ) {
    return slot.container.offsetTop;
  }
  let top = 0;
  for (let i = 1; i < slot.pageNum; i++) {
    const prev = slots.get(i);
    if (prev) top += prev.height + PAGE_GAP;
  }
  return top;
}

function getSlot(pageNum = page) {
  return slots.get(pageNum) || slots.get(1) || null;
}

// Bound canvas memory on phones while respecting screen density and zoom.
function renderRatio(width, height, image = null) {
  const requested = Math.max(1, window.devicePixelRatio || 1) * zoom;
  const limit = Math.min(8192 / width, 8192 / height, Math.sqrt(16000000 / (width * height)));
  const native = image ? Math.min(image.naturalWidth / width, image.naturalHeight / height) : Infinity;
  return Math.min(requested, limit, native);
}

function cancelQualityRenders() {
  clearTimeout(qualityTimer);
  qualityTimer = null;
  qualityVersion++;
  for (const slot of slots.values()) {
    slot.qualityTask?.cancel?.();
    slot.qualityTask = null;
  }
}

function scheduleQualityRender() {
  cancelQualityRenders();
  const version = ++qualityVersion;
  if (!pageReady || !slots.size) return;
  qualityTimer = setTimeout(async () => {
    for (const slot of slots.values()) {
      if (version !== qualityVersion || !pageReady) return;
      if (!slot.rendered) continue;
      if (!slot.proxy && !slot.image) continue;
      const width = slot.width || parseFloat(slot.canvas.style.width);
      const height = slot.height || parseFloat(slot.canvas.style.height);
      if (!width || !height) continue;
      const ratio = renderRatio(width, height, slot.image);
      const targetWidth = Math.max(1, Math.ceil(width * ratio));
      const targetHeight = Math.max(1, Math.ceil(height * ratio));
      if (slot.canvas.width === targetWidth && slot.canvas.height === targetHeight) continue;
      const buffer = document.createElement("canvas");
      buffer.width = targetWidth;
      buffer.height = targetHeight;
      const context = buffer.getContext("2d");
      try {
        if (slot.proxy) {
          const viewport = slot.proxy.getViewport({ scale: slot.scale * ratio });
          const task = slot.qualityTask = slot.proxy.render({ canvasContext: context, viewport });
          await task.promise;
          if (slot.qualityTask === task) slot.qualityTask = null;
        } else {
          context.imageSmoothingEnabled = true;
          context.imageSmoothingQuality = "high";
          context.drawImage(slot.image, 0, 0, buffer.width, buffer.height);
        }
        if (version !== qualityVersion || !pageReady || !slot.rendered) return;
        // Swap the completed raster without changing layout, selection, or ink.
        slot.canvas.width = buffer.width;
        slot.canvas.height = buffer.height;
        slot.ctx.drawImage(buffer, 0, 0);
      } catch (error) {
        if (version === qualityVersion && error?.name !== "RenderingCancelledException") {
          console.warn("Could not refresh document resolution", error);
        }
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
  let stackWidth = 0;
  let stackHeight = 0;
  if (slots.size > 0) {
    for (const slot of slots.values()) {
      const w = slot.width || parseFloat(slot.canvas.style.width) || slot.canvas.width || 0;
      const h = slot.height || parseFloat(slot.canvas.style.height) || slot.canvas.height || 0;
      slot.container.style.width = `${w}px`;
      slot.container.style.height = `${h}px`;
      if (w > stackWidth) stackWidth = w;
      stackHeight += h;
    }
    if (slots.size > 1) stackHeight += (slots.size - 1) * PAGE_GAP;
  } else {
    container.style.width = canvas.style.width;
    container.style.height = canvas.style.height;
    stackWidth = parseFloat(canvas.style.width) || canvas.width || 0;
    stackHeight = parseFloat(canvas.style.height) || canvas.height || 0;
  }
  if (pageStack && pageStack !== container) {
    pageStack.style.width = `${stackWidth}px`;
    pageStack.style.height = `${stackHeight}px`;
  }
  pageStack.style.transform = "scale(" + zoom + ")";
  pageViewport.style.width = stackWidth * zoom + "px";
  pageViewport.style.height = stackHeight * zoom + "px";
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
  const before = pageStack.getBoundingClientRect();
  const x = (anchorX - before.left) / zoom;
  const y = (anchorY - before.top) / zoom;
  endTouchSelection();
  zoom = next;
  syncZoomSize();
  const after = pageStack.getBoundingClientRect();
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

function targetInStack(node) {
  return Boolean(pageStack?.contains?.(node) || container?.contains?.(node));
}

workspace.addEventListener("wheel", event => {
  if (!pageReady || !(event.ctrlKey || event.metaKey) || !targetInStack(event.target)) return;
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
  if (!Array.from(event.touches).every(touch => targetInStack(touch.target))) return;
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
  if (!pageReady || !targetInStack(event.target)) return;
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

function syncSlotInkCanvas(slot) {
  slot.inkCanvas.width = slot.canvas.width;
  slot.inkCanvas.height = slot.canvas.height;
  slot.inkCanvas.style.width = slot.canvas.style.width;
  slot.inkCanvas.style.height = slot.canvas.style.height;
}

/** Fit-width CSS scale for a page proxy, clamped to keep huge pages sane. */
function fitScale(pageProxy) {
  const unscaled = pageProxy.getViewport({ scale: 1 });
  const available = Math.max((workspace.clientWidth || 720) - 40, 240);
  const scale = available / unscaled.width;
  return Math.min(Math.max(scale, 0.2), 3);
}

function makePage1Slot() {
  container.dataset && (container.dataset.page = "1");
  container.classList?.remove?.("is-placeholder");
  return {
    pageNum: 1,
    container,
    canvas,
    ctx: canvasCtx,
    textLayer: textLayerEl,
    inkCanvas,
    width: 0,
    height: 0,
    scale: 1,
    rendered: false,
    rendering: false,
    renderPromise: null,
    renderSeq: 0,
    renderTask: null,
    textLayerTask: null,
    qualityTask: null,
    proxy: null,
    image: null,
  };
}

function createDynamicSlot(pageNum, placeholderW, placeholderH) {
  const slotContainer = document.createElement("div");
  slotContainer.className = "page-container is-placeholder";
  if (slotContainer.dataset) slotContainer.dataset.page = String(pageNum);
  else slotContainer.setAttribute?.("data-page", String(pageNum));
  slotContainer.style.width = `${placeholderW}px`;
  slotContainer.style.height = `${placeholderH}px`;

  const docCanvas = document.createElement("canvas");
  docCanvas.className = "doc-layer";
  docCanvas.width = 0;
  docCanvas.height = 0;

  const textEl = document.createElement("div");
  textEl.className = "textLayer";

  const inkEl = document.createElement("canvas");
  inkEl.className = "ink-layer";
  inkEl.width = 0;
  inkEl.height = 0;

  slotContainer.append(docCanvas, textEl, inkEl);
  pageStack.append(slotContainer);
  bindTouchSelection(textEl);

  const slot = {
    pageNum,
    container: slotContainer,
    canvas: docCanvas,
    ctx: docCanvas.getContext("2d"),
    textLayer: textEl,
    inkCanvas: inkEl,
    width: placeholderW,
    height: placeholderH,
    scale: 1,
    rendered: false,
    rendering: false,
    renderPromise: null,
    renderSeq: 0,
    renderTask: null,
    textLayerTask: null,
    qualityTask: null,
    proxy: null,
    image: null,
  };
  slots.set(pageNum, slot);
  for (const cb of slotCreatedListeners) cb(pageNum, slot);
  return slot;
}

function evictSlot(slot) {
  if (!slot || (!slot.rendered && !slot.rendering)) return;
  slot.renderSeq++;
  slot.renderTask?.cancel?.();
  slot.renderTask = null;
  slot.textLayerTask?.cancel?.();
  slot.textLayerTask = null;
  slot.qualityTask?.cancel?.();
  slot.qualityTask = null;
  slot.proxy?.cleanup?.();
  slot.proxy = null;
  slot.rendering = false;
  slot.renderPromise = null;
  slot.rendered = false;
  slot.canvas.width = 0;
  slot.canvas.height = 0;
  slot.inkCanvas.width = 0;
  slot.inkCanvas.height = 0;
  slot.textLayer.replaceChildren?.();
  slot.container.classList?.add?.("is-placeholder");
}

function evictDistantPages(centerPage) {
  if (docType !== "pdf" || pageCount <= RESIDENT_RADIUS * 2 + 1) return;
  for (const slot of slots.values()) {
    if (Math.abs(slot.pageNum - centerPage) > RESIDENT_RADIUS) {
      evictSlot(slot);
    }
  }
}

async function renderPdfSlot(slot, expectedDocSeq = docSeq) {
  if (!slot || !pdfDoc || expectedDocSeq !== docSeq) return;
  if (slot.rendered) return;
  if (slot.rendering && slot.renderPromise) return slot.renderPromise;

  const slotSeq = ++slot.renderSeq;
  slot.rendering = true;
  const work = (async () => {
    try {
      const pageProxy = await pdfDoc.getPage(slot.pageNum);
      if (expectedDocSeq !== docSeq || slotSeq !== slot.renderSeq) return;

      const cssViewport = pageProxy.getViewport({ scale: fitScale(pageProxy) });
      const cssW = Math.floor(cssViewport.width);
      const cssH = Math.floor(cssViewport.height);
      const dpr = renderRatio(cssW, cssH);
      const renderViewport = pageProxy.getViewport({ scale: cssViewport.scale * dpr });

      const sizeChanged = slot.width !== cssW || slot.height !== cssH;
      slot.width = cssW;
      slot.height = cssH;
      slot.scale = cssViewport.scale;
      slot.canvas.width = Math.floor(renderViewport.width);
      slot.canvas.height = Math.floor(renderViewport.height);
      slot.canvas.style.width = `${cssW}px`;
      slot.canvas.style.height = `${cssH}px`;
      slot.container.style.width = `${cssW}px`;
      slot.container.style.height = `${cssH}px`;

      // TextLayer in PDF.js 4.x derives its geometry from --scale-factor.
      slot.container.style.setProperty?.("--scale-factor", String(cssViewport.scale));

      const renderTask = slot.renderTask = pageProxy.render({
        canvasContext: slot.ctx,
        viewport: renderViewport,
      });
      await renderTask.promise;
      if (slot.renderTask === renderTask) slot.renderTask = null;
      if (expectedDocSeq !== docSeq || slotSeq !== slot.renderSeq) return;

      syncSlotInkCanvas(slot);
      if (sizeChanged) syncZoomSize();

      slot.textLayer.replaceChildren?.();
      slot.textLayer.className = "textLayer";
      const textLayer = slot.textLayerTask = new pdfjsLib.TextLayer({
        textContentSource: pageProxy.streamTextContent(),
        container: slot.textLayer,
        viewport: cssViewport,
      });
      await textLayer.render();
      if (slot.textLayerTask === textLayer) slot.textLayerTask = null;
      if (expectedDocSeq !== docSeq || slotSeq !== slot.renderSeq) return;

      slot.proxy = pageProxy;
      slot.rendered = true;
      slot.container.classList?.remove?.("is-placeholder");
      for (const cb of canvasRedrawnListeners) cb(slot.pageNum, slot);
    } catch (error) {
      if (error?.name !== "RenderingCancelledException" && expectedDocSeq === docSeq) {
        throw error;
      }
    } finally {
      if (slotSeq === slot.renderSeq) {
        slot.rendering = false;
        slot.renderPromise = null;
      }
    }
  })();
  slot.renderPromise = work;
  return work;
}

function ensureWindowRendered(centerPage) {
  if (docType !== "pdf" || !pdfDoc) return;
  const start = Math.max(1, centerPage - RESIDENT_RADIUS);
  const end = Math.min(pageCount, centerPage + RESIDENT_RADIUS);
  const currentDocSeq = docSeq;
  for (let n = start; n <= end; n++) {
    const slot = slots.get(n);
    if (slot && !slot.rendered && !slot.rendering) {
      void renderPdfSlot(slot, currentDocSeq).catch(err => {
        if (err?.name !== "RenderingCancelledException") {
          console.warn(`Could not render PDF page ${n}`, err);
        }
      });
    }
  }
}

function setupObserver() {
  pageObserver?.disconnect?.();
  pageObserver = null;
  if (typeof IntersectionObserver !== "function" || docType !== "pdf" || pageCount <= 1) return;
  const currentDocSeq = docSeq;
  pageObserver = new IntersectionObserver(entries => {
    if (currentDocSeq !== docSeq || !pageReady) return;
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const n = Number(entry.target?.dataset?.page || entry.target?.getAttribute?.("data-page"));
      if (!Number.isInteger(n) || n < 1 || n > pageCount) continue;
      if (Math.abs(n - page) > RESIDENT_RADIUS + 1) continue;
      const slot = slots.get(n);
      if (slot && !slot.rendered && !slot.rendering) {
        void renderPdfSlot(slot, currentDocSeq).catch(() => {});
      }
    }
  }, { root: workspace, rootMargin: OBSERVER_ROOT_MARGIN, threshold: 0 });

  for (const slot of slots.values()) {
    pageObserver.observe(slot.container);
  }
}

async function renderImageSlot(slot, url, expectedDocSeq) {
  const img = new Image();
  img.src = url;
  await img.decode();
  if (expectedDocSeq !== docSeq) return;

  const available = Math.max((workspace.clientWidth || 720) - 40, 240);
  const scale = Math.min(available / img.naturalWidth, 3);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  const ratio = renderRatio(w, h, img);
  slot.width = w;
  slot.height = h;
  slot.canvas.width = Math.max(1, Math.ceil(w * ratio));
  slot.canvas.height = Math.max(1, Math.ceil(h * ratio));
  slot.canvas.style.width = `${w}px`;
  slot.canvas.style.height = `${h}px`;
  slot.container.style.width = `${w}px`;
  slot.container.style.height = `${h}px`;
  slot.ctx.imageSmoothingEnabled = true;
  slot.ctx.imageSmoothingQuality = "high";
  slot.ctx.drawImage(img, 0, 0, slot.canvas.width, slot.canvas.height);
  slot.image = img;
  slot.rendered = true;
  syncSlotInkCanvas(slot);
  slot.textLayer.replaceChildren?.();
  for (const cb of canvasRedrawnListeners) cb(1, slot);
}

function notifyPage(nextPage, reason) {
  if (pageLabel) {
    pageLabel.textContent = pageCount > 0 && nextPage > 0 ? `${nextPage} / ${pageCount}` : "– / –";
  }
  updateZoomControls();
  if (typeof onPageChange === "function") onPageChange(nextPage);
  const meta = { reason };
  for (const cb of pageListeners) cb(nextPage, meta);
}

function detectVisiblePage() {
  if (!pageReady || pageCount <= 1 || !slots.size) return page || 1;
  const viewTop = (workspace.scrollTop || 0) / zoom;
  const anchorY = viewTop + ((workspace.clientHeight || 500) * 0.35) / zoom;
  let bestPage = 1;
  let bestDist = Infinity;
  for (let n = 1; n <= pageCount; n++) {
    const slot = slots.get(n);
    if (!slot) continue;
    const top = slotTop(slot);
    const bottom = top + slot.height;
    if (anchorY >= top && anchorY <= bottom + PAGE_GAP) return n;
    const dist = anchorY < top ? top - anchorY : anchorY - bottom;
    if (dist < bestDist) {
      bestDist = dist;
      bestPage = n;
    }
  }
  return bestPage;
}

function handleScroll() {
  if (!pageReady || docType !== "pdf" || pageCount <= 1) return;
  if (Date.now() < suppressScrollUntil) return;
  const nextPage = detectVisiblePage();
  if (nextPage === page) return;
  page = nextPage;
  endTouchSelection();
  ensureWindowRendered(page);
  evictDistantPages(page);
  notifyPage(page, "scroll");
}

workspace.addEventListener("scroll", () => {
  if (!pageReady || docType !== "pdf" || pageCount <= 1) return;
  if (typeof requestAnimationFrame !== "function") {
    handleScroll();
    return;
  }
  if (scrollRaf !== null) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = null;
    handleScroll();
  });
}, { passive: true });

function clearDynamicSlots() {
  pageObserver?.disconnect?.();
  pageObserver = null;
  for (const slot of slots.values()) {
    slot.renderSeq++;
    slot.renderTask?.cancel?.();
    slot.textLayerTask?.cancel?.();
    slot.qualityTask?.cancel?.();
    slot.proxy?.cleanup?.();
    if (slot.pageNum > 1) {
      slot.container.remove?.();
    }
  }
  slots.clear();
}

function teardownDocument(reason) {
  cancelQualityRenders();
  endTouchSelection();
  docSeq++;
  pageReady = false;
  clearDynamicSlots();
  const loading = pdfLoadingTask;
  pdfLoadingTask = null;
  const loaded = pdfDoc;
  pdfDoc = null;
  const cleanup = loading ? loading.destroy() : loaded?.destroy();
  cleanup?.catch(() => {});
  const selection = window.getSelection?.();
  if (selection?.rangeCount && targetInStack(selection.getRangeAt(0).commonAncestorContainer)) {
    selection.removeAllRanges();
  }
  textLayerEl.replaceChildren?.();
  canvasCtx.clearRect(0, 0, canvas.width, canvas.height);
  documentInfo = null;
  docType = null;
  pageCount = 0;
  page = 0;
  resetZoom();
  workspace.scrollTop = workspace.scrollLeft = 0;
  notifyPage(0, reason);
}

async function openDocument(uploadResponse) {
  // Emit "reset" while pageReady === false so watcher.js wipes prior document's ink
  // before any slot for the new document is created or rendered.
  teardownDocument("reset");

  const { document_id: documentId, doc_type: type, page_count: count } = uploadResponse;
  const expectedDocSeq = docSeq;
  documentInfo = uploadResponse;
  docType = type;
  pageCount = count;
  page = 1;

  hint.hidden = true;
  pageViewport.hidden = false;
  container.hidden = false;

  const page1Slot = makePage1Slot();
  slots.set(1, page1Slot);

  const url = `/api/documents/${documentId}/file`;
  if (type === "pdf") {
    const loading = pdfLoadingTask = pdfjsLib.getDocument({ url });
    const loaded = await loading.promise;
    if (pdfLoadingTask !== loading || expectedDocSeq !== docSeq) return;
    pdfDoc = loaded;
    await renderPdfSlot(page1Slot, expectedDocSeq);
    if (expectedDocSeq !== docSeq) return;

    const placeholderW = page1Slot.width || 600;
    const placeholderH = page1Slot.height || 800;
    for (let n = 2; n <= pageCount; n++) {
      createDynamicSlot(n, placeholderW, placeholderH);
    }
  } else {
    await renderImageSlot(page1Slot, url, expectedDocSeq);
    if (expectedDocSeq !== docSeq) return;
  }

  if (documentInfo !== uploadResponse || expectedDocSeq !== docSeq) return;
  syncZoomSize();
  pageReady = true;
  notifyPage(1, "open");
  if (type === "pdf" && pageCount > 1) {
    setupObserver();
    ensureWindowRendered(1);
  }
}

function closeDocument() {
  teardownDocument("close");
  container.hidden = true;
  pageViewport.hidden = true;
  hint.hidden = false;
}

async function setPage(n) {
  if (!pageReady || docType !== "pdf" || n < 1 || n > pageCount) return;
  const slot = slots.get(n);
  if (!slot) return;
  const expectedDocSeq = docSeq;
  page = n;
  endTouchSelection();
  suppressScrollUntil = Date.now() + 180;
  workspace.scrollTop = Math.round(slotTop(slot) * zoom);
  ensureWindowRendered(n);
  evictDistantPages(n);
  try {
    await renderPdfSlot(slot, expectedDocSeq);
  } catch (error) {
    if (expectedDocSeq === docSeq) throw error;
    return;
  }
  if (expectedDocSeq !== docSeq || !pageReady) return;
  notifyPage(n, "jump");
}

zoomOutBtn?.addEventListener("click", () => stepZoom(-0.25));
zoomInBtn?.addEventListener("click", () => stepZoom(0.25));
zoomReadout?.addEventListener("click", () => resetZoom());

/** Selected text from any rendered PDF.js text layer inside #page-stack.
 *  Image pages have no text layer, so this is always "" there. Selections
 *  outside the document stack (e.g. in the chat panel) are ignored. */
function getSelectedText() {
  const sel = window.getSelection?.();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return "";
  const range = sel.getRangeAt(0);
  if (!targetInStack(range.commonAncestorContainer)) return "";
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
  /** Additional page-change listeners (callback(page, { reason })). */
  onPageChanged(cb) {
    pageListeners.push(cb);
  },
  /** Notify watcher when a dynamic page slot (2..N) is created. */
  onPageSlotCreated(cb) {
    slotCreatedListeners.push(cb);
  },
  /** Notify watcher whenever a page canvas renders or re-hydrates after eviction. */
  onPageCanvasRedrawn(cb) {
    canvasRedrawnListeners.push(cb);
  },
  /** Access DOM elements for any page 1..pageCount (falls back to current / page 1). */
  getPageElements(pageNum = page || 1) {
    const slot = getSlot(pageNum);
    if (slot) {
      return {
        pageNum: slot.pageNum,
        container: slot.container,
        canvas: slot.canvas,
        textLayer: slot.textLayer,
        inkCanvas: slot.inkCanvas,
        rendered: slot.rendered,
      };
    }
    return { pageNum: 1, container, canvas, textLayer: textLayerEl, inkCanvas, rendered: pageReady };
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
  get pageStackEl() {
    return pageStack;
  },
  get pageContainerEl() {
    return getSlot()?.container || container;
  },
  /** Clean document pixels for the active page composite crop. */
  get docCanvasEl() {
    return getSlot()?.canvas || canvas;
  },
  get inkCanvasEl() {
    return getSlot()?.inkCanvas || inkCanvas;
  },
};
