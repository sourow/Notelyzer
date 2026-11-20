/** Document viewer (Task 4): PDF.js canvas + selectable text layer for PDFs,
 *  drawImage for images. Exposes viewer.openDocument / setPage / currentPage /
 *  pageContainerEl. Plan Task 6 adds viewer.getSelection() on top of this. */

import * as pdfjsLib from "../../vendor/pdfjs/pdf.min.mjs";

// Worker source MUST be set before any render call (plan Task 4 interface).
// import.meta.url-based so the worker path cannot drift from the import above.
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "../../vendor/pdfjs/pdf.worker.min.mjs",
  import.meta.url
).href;

const workspace = document.getElementById("workspace");
const container = document.getElementById("page-container");
const canvas = document.getElementById("doc-canvas");
const canvasCtx = canvas.getContext("2d");
const inkCanvas = document.getElementById("ink-canvas");
const textLayerEl = document.getElementById("text-layer");
const hint = document.getElementById("workspace-hint");
const pageLabel = document.getElementById("page-label");
const prevBtn = document.getElementById("prev-page");
const nextBtn = document.getElementById("next-page");

let pdfDoc = null; // pdfjsLib.PDFDocumentProxy while a PDF is open
let docType = null; // "pdf" | "image"
let pageCount = 0;
let page = 0; // viewer.currentPage, 1-based
let renderSeq = 0; // supersedes stale async renders on fast nav
let pageReady = false;
let documentInfo = null;
let onPageChange = null; // callback(page) — app.js wires chat context
let pageListeners = []; // additional page-change listeners (watcher.js)

/** Keep the ink layer (Layer 1b, Spec §2) pixel-aligned with Layer 0.
 *  Resizing also wipes it — strokes are redrawn from the store by watcher. */
function syncInkCanvas() {
  inkCanvas.width = canvas.width;
  inkCanvas.height = canvas.height;
  inkCanvas.style.width = canvas.style.width;
  inkCanvas.style.height = canvas.style.height;
}

/** Fit-width CSS scale for a page proxy, clamped to keep huge pages sane. */
function fitScale(pageProxy) {
  const unscaled = pageProxy.getViewport({ scale: 1 });
  const available = Math.max(workspace.clientWidth - 40, 240);
  const scale = available / unscaled.width;
  return Math.min(Math.max(scale, 0.2), 3);
}

async function renderPdfPage(n) {
  const seq = ++renderSeq;
  const pageProxy = await pdfDoc.getPage(n);

  const cssViewport = pageProxy.getViewport({ scale: fitScale(pageProxy) });
  const dpr = Math.max(1, Math.min(window.devicePixelRatio || 1, 2));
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
  const textLayer = new pdfjsLib.TextLayer({
    textContentSource: pageProxy.streamTextContent(),
    container: textLayerEl,
    viewport: cssViewport,
  });
  await textLayer.render();
}

async function renderImage(url) {
  const seq = ++renderSeq;
  const img = new Image();
  img.src = url;
  await img.decode();
  if (seq !== renderSeq) return;

  const available = Math.max(workspace.clientWidth - 40, 240);
  const scale = Math.min(available / img.naturalWidth, 3);
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));

  canvas.width = w;
  canvas.height = h;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  canvasCtx.drawImage(img, 0, 0, w, h);

  syncInkCanvas();

  // Image pages have no text layer — selection stays empty (Task 6 hides the pill).
  textLayerEl.replaceChildren();
}

function updateNav() {
  pageReady = true;
  pageLabel.textContent = pageCount > 0 ? `${page} / ${pageCount}` : "– / –";
  prevBtn.disabled = page <= 1;
  nextBtn.disabled = page >= pageCount;
  if (typeof onPageChange === "function") onPageChange(page);
  for (const cb of pageListeners) cb(page);
}

async function openDocument(uploadResponse) {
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

  hint.hidden = true;
  container.hidden = false;

  const url = `/api/documents/${documentId}/file`;
  if (type === "pdf") {
    pdfDoc = await pdfjsLib.getDocument({ url }).promise;
    await renderPdfPage(1);
  } else {
    await renderImage(url);
  }
  updateNav();
}

async function setPage(n) {
  if (!pageReady || docType !== "pdf" || n < 1 || n > pageCount) return;
  pageReady = false;
  prevBtn.disabled = nextBtn.disabled = true;
  page = n;
  const expectedSeq = renderSeq + 1;
  await renderPdfPage(n);
  if (expectedSeq === renderSeq) updateNav();
}

prevBtn.addEventListener("click", () => setPage(page - 1));
nextBtn.addEventListener("click", () => setPage(page + 1));

/** Selected text from the PDF.js text layer (plan Task 6 interface).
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
  get pageReady() { return pageReady; },
  get pageContext() {
    if (!documentInfo) return "";
    const nearby = documentInfo.pages.slice(Math.max(0, page - 2), page + 1);
    return [documentInfo.filename, ...nearby.map(p => "[Page " + p.page + "] " + p.text.slice(0, 16000))].join("\n");
  },
  openDocument,
  setPage,
  nextPage: () => setPage(page + 1),
  prevPage: () => setPage(page - 1),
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
  /** Wrapper element holding canvas + text layer (plan Task 4 interface). */
  get pageContainerEl() {
    return container;
  },
  /** Layer 0 (clean document pixels) for the composite crop (Spec §4.2.9). */
  get docCanvasEl() {
    return canvas;
  },
  /** Layer 1b ink canvas (Spec §2). */
  get inkCanvasEl() {
    return inkCanvas;
  },
};
