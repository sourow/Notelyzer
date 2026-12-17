/** Live Watcher (Spec §4.2, demo slice): ink capture on Layer 1b, proximity
 *  clustering, tool-specific idle detection, the mark pill, composite crop
 *  generation, text-under-mark extraction, and context snapshots for voice
 *  (§4.2.10). Strokes are stored normalized (§9); engine math runs in
 *  canvas pixels via getBoundingClientRect (the §4.2 one-coordinate rule).
 *
 *  Demo simplifications (expire at graduation): one ink canvas (highlighter
 *  = translucent stroke), no eraser, no OCR — scanned pages
 *  send the crop with empty text_under_mark. */

import { viewer } from "./document-viewer.js?v=20261217-upload";
import { chat } from "./tutor-chat.js?v=20261217-upload";

const inkCanvas = document.getElementById("ink-canvas");
const inkCtx = inkCanvas.getContext("2d");
const pill = document.getElementById("ink-pill");
const toolSelect = document.getElementById("tool-select");
const toolPen = document.getElementById("tool-pen");
const toolHighlighter = document.getElementById("tool-highlighter");
const undoBtn = document.getElementById("ink-undo");
const toolNav = document.getElementById("tool-nav");

const INK_STYLE = {
  pen: { color: "#1a73e8", widthCss: 2.5, alpha: 1 },
  highlighter: { color: "#ffe066", widthCss: 16, alpha: 0.22 },
};
const DEBOUNCE_MS = { pen: 1500, highlighter: 1000 };
const GAP_CSS_PX = 60; // cluster join distance (Spec §4.2.3)
const MIN_MARK_CSS_PX = 20; // accident filter (Spec §4.2.5)
const PILL_HIDE_MS = 6000; // auto-hide (Spec §4.2.6)

let tool = "select";
let strokes = []; // finished strokes on this page: {tool, points[{x,y}], bounds{x0,y0,x1,y1}} (normalized)
let active = null; // in-progress stroke
let debounceTimer = null;
let pillTimer = null;
let currentCluster = null; // {bounds, text, tool} for the visible pill

/* ---------- tool switching (Spec §4.1) ---------- */

function setTool(next) {
  cancelStroke();
  tool = next;
  // Layer 1b is the single event target in ink tools; select mode lets
  // clicks fall through to the PDF text layer below.
  inkCanvas.style.pointerEvents = tool === "select" ? "none" : "auto";
  inkCanvas.classList.toggle("ink-active", tool !== "select");
  toolSelect.classList.toggle("active", tool === "select");
  toolPen.classList.toggle("active", tool === "pen");
  toolHighlighter.classList.toggle("active", tool === "highlighter");
  cancelDebounce();
  hidePill();
}

/* ---------- coordinates ---------- */

function toNorm(e) {
  const rect = inkCanvas.getBoundingClientRect();
  return {
    x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
    y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
  };
}

/** Canvas px per CSS px (device-pixel-ratio-aware scale factor). */
function cssToCanvas() {
  const cssW = parseFloat(inkCanvas.style.width) || inkCanvas.width;
  return inkCanvas.width / cssW;
}

function normBoundsToCanvasPx(b) {
  return {
    x0: b.x0 * inkCanvas.width,
    y0: b.y0 * inkCanvas.height,
    x1: b.x1 * inkCanvas.width,
    y1: b.y1 * inkCanvas.height,
  };
}

/* ---------- stroke capture (Spec §4.2.1-2) ---------- */

function startStroke(e) {
  if (tool === "select" || viewer.isPinching) return;
  // Accept a finger, mouse or stylus, but never mix simultaneous pointers.
  if (active || e.isPrimary === false || e.button !== 0) return;
  e.preventDefault();
  inkCanvas.setPointerCapture(e.pointerId);
  const p = toNorm(e);
  active = {
    pointerId: e.pointerId,
    tool,
    points: [p],
    bounds: { x0: p.x, y0: p.y, x1: p.x, y1: p.y },
  };
  watcher.onInkStarted?.();
  cancelDebounce();
  hidePill();
}

function moveStroke(e) {
  if (!active || e.pointerId !== active.pointerId) return;
  const p = toNorm(e);
  const prev = active.points[active.points.length - 1];
  active.points.push(p);
  active.bounds = {
    x0: Math.min(active.bounds.x0, p.x),
    y0: Math.min(active.bounds.y0, p.y),
    x1: Math.max(active.bounds.x1, p.x),
    y1: Math.max(active.bounds.y1, p.y),
  };
  if (active.tool === "highlighter") redrawAll();
  else drawSegment(prev, p, active.tool);
}

function endStroke(e) {
  if (!active || e.pointerId !== active.pointerId) return;
  const last = active.points[active.points.length - 1];
  const end = toNorm(e);
  if (last.x !== end.x || last.y !== end.y) moveStroke(e);
  const pointerId = active.pointerId;
  const completed = active.points.length > 1;
  if (completed) strokes.push(active);
  active = null;
  releasePointer(pointerId);
  if (completed && watcher.isSharing?.()) {
    const cluster = latestEligibleCluster();
    if (cluster) watcher.onMarkChanged?.(describeCluster(cluster));
  }
  scheduleDebounce();
}

function releasePointer(pointerId) {
  if (inkCanvas.hasPointerCapture(pointerId)) inkCanvas.releasePointerCapture(pointerId);
}

function cancelStroke(e) {
  if (!active || (e && e.pointerId !== active.pointerId)) return;
  const pointerId = active.pointerId;
  active = null;
  releasePointer(pointerId);
  redrawAll();
}

function drawSegment(a, b, inkTool) {
  const style = INK_STYLE[inkTool];
  const f = cssToCanvas();
  inkCtx.save();
  inkCtx.globalAlpha = style.alpha;
  inkCtx.strokeStyle = style.color;
  inkCtx.lineWidth = style.widthCss * f;
  inkCtx.lineCap = "round";
  inkCtx.lineJoin = "round";
  inkCtx.beginPath();
  inkCtx.moveTo(a.x * inkCanvas.width, a.y * inkCanvas.height);
  inkCtx.lineTo(b.x * inkCanvas.width, b.y * inkCanvas.height);
  inkCtx.stroke();
  inkCtx.restore();
}

function drawStroke(stroke) {
  if (stroke.points.length < 2) return;
  const style = INK_STYLE[stroke.tool];
  inkCtx.save();
  inkCtx.globalAlpha = style.alpha;
  inkCtx.strokeStyle = style.color;
  inkCtx.lineWidth = style.widthCss * cssToCanvas();
  inkCtx.lineCap = "round";
  inkCtx.lineJoin = "round";
  inkCtx.beginPath();
  const [first, ...rest] = stroke.points;
  inkCtx.moveTo(first.x * inkCanvas.width, first.y * inkCanvas.height);
  for (const p of rest) inkCtx.lineTo(p.x * inkCanvas.width, p.y * inkCanvas.height);
  inkCtx.stroke();
  inkCtx.restore();
}

function redrawAll() {
  inkCtx.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
  for (const stroke of strokes) drawStroke(stroke);
  // Paint a highlight once per stroke, so segment joins cannot turn opaque.
  if (active?.tool === "highlighter") drawStroke(active);
}

/* ---------- clustering + idle detection (Spec §4.2.3-4) ---------- */

function expand(b, gap) {
  return {
    x0: b.x0 - gap,
    y0: b.y0 - gap,
    x1: b.x1 + gap,
    y1: b.y1 + gap,
  };
}

function overlaps(a, b) {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}

/** Cluster strokes whose boxes are near each other; returns clusters in
 *  normalized bounds, first-cluster = earliest stroke. */
function clusterStrokes() {
  const gap = (GAP_CSS_PX / (parseFloat(inkCanvas.style.width) || inkCanvas.width));
  const clusters = [];
  for (const s of strokes) {
    const hit = clusters.find((c) => overlaps(expand(c.bounds, gap), s.bounds));
    if (hit) {
      hit.strokes.push(s);
      hit.bounds = {
        x0: Math.min(hit.bounds.x0, s.bounds.x0),
        y0: Math.min(hit.bounds.y0, s.bounds.y0),
        x1: Math.max(hit.bounds.x1, s.bounds.x1),
        y1: Math.max(hit.bounds.y1, s.bounds.y1),
      };
    } else {
      clusters.push({ strokes: [s], bounds: { ...s.bounds } });
    }
  }
  return clusters;
}

function scheduleDebounce() {
  cancelDebounce();
  if (!strokes.length) return;
  debounceTimer = setTimeout(fireCluster, DEBOUNCE_MS[strokes[strokes.length - 1].tool] || 1500);
}

function cancelDebounce() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

function fireCluster() {
  debounceTimer = null;
  const cluster = latestEligibleCluster();
  if (cluster) showPill(cluster);
}

function latestEligibleCluster() {
  if (!strokes.length) return;
  const last = strokes[strokes.length - 1];
  const cluster = clusterStrokes().find((c) => c.strokes.includes(last));
  if (!cluster) return;

  // Accident filter (Spec §4.2.5): tiny dots are not questions.
  const rect = inkCanvas.getBoundingClientRect();
  const wCss = (cluster.bounds.x1 - cluster.bounds.x0) * rect.width;
  const hCss = (cluster.bounds.y1 - cluster.bounds.y0) * rect.height;
  if (Math.max(wCss, hCss) < MIN_MARK_CSS_PX) return;

  return cluster;
}

/* ---------- the mark pill (Spec §4.2.6) ---------- */

function describeCluster(cluster) {
  return {
    bounds: { ...cluster.bounds },
    tool: cluster.strokes[cluster.strokes.length - 1].tool,
    text: textUnderMark(cluster.bounds),
  };
}

function showPill(cluster) {
  currentCluster = describeCluster(cluster);
  const rect = inkCanvas.getBoundingClientRect();
  const x = rect.left + ((cluster.bounds.x0 + cluster.bounds.x1) / 2) * rect.width;
  const y = rect.top + cluster.bounds.y0 * rect.height;
  pill.style.left = `${Math.round(x)}px`;
  pill.style.top = `${Math.max(8, Math.round(y - 44))}px`;
  pill.hidden = false;
  if (pillTimer) clearTimeout(pillTimer);
  pillTimer = setTimeout(hidePill, PILL_HIDE_MS);
}

function hidePill() {
  pill.hidden = true;
  if (pillTimer) {
    clearTimeout(pillTimer);
    pillTimer = null;
  }
}

/** Keep the pill clickable through the click that lands on it. */
pill.addEventListener("mousedown", (e) => e.preventDefault());

pill.addEventListener("click", () => {
  const cluster = currentCluster;
  hidePill();
  if (!cluster) return;
  chat.ask("Explain this mark", "", cluster);
});

/* ---------- text under a pen mark (Spec §4.2.8) ---------- */

function textUnderMark(boundsNorm) {
  const rect = inkCanvas.getBoundingClientRect();
  const box = {
    left: rect.left + boundsNorm.x0 * rect.width,
    right: rect.left + boundsNorm.x1 * rect.width,
    top: rect.top + boundsNorm.y0 * rect.height,
    bottom: rect.top + boundsNorm.y1 * rect.height,
  };
  const parts = [];
  for (const span of container().querySelectorAll(".textLayer span")) {
    const r = span.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const intersects =
      r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom;
    if (intersects && span.textContent) parts.push(span.textContent);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** page-container lives above the viewer's element refs. */
function container() {
  return inkCanvas.parentElement;
}

/* ---------- composite crop (Spec §4.2.9) ---------- */

function imageForBounds(boundsNorm) {
  const doc = viewer.docCanvasEl;
  const f = cssToCanvas();
  const pad = Math.round(25 * f);
  const b = normBoundsToCanvasPx(boundsNorm);
  const x = Math.max(0, Math.round(b.x0 - pad));
  const y = Math.max(0, Math.round(b.y0 - pad));
  const w = Math.max(1, Math.min(inkCanvas.width - x, Math.round(b.x1 - b.x0 + pad * 2)));
  const h = Math.max(1, Math.min(inkCanvas.height - y, Math.round(b.y1 - b.y0 + pad * 2)));

  const off = document.createElement("canvas");
  const scale = Math.min(1, 1600 / Math.max(w, h));
  off.width = Math.max(1, Math.round(w * scale));
  off.height = Math.max(1, Math.round(h * scale));
  const ctx = off.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, off.width, off.height);
  // The document raster sharpens after zoom; ink retains its own backing size.
  const docScaleX = doc.width / inkCanvas.width;
  const docScaleY = doc.height / inkCanvas.height;
  ctx.drawImage(doc, x * docScaleX, y * docScaleY, w * docScaleX, h * docScaleY,
    0, 0, off.width, off.height);
  ctx.drawImage(inkCanvas, x, y, w, h, 0, 0, off.width, off.height);
  return { inlineData: { mimeType: "image/jpeg", data: off.toDataURL("image/jpeg", 0.85).split(",")[1] } };
}

/* ---------- voice context snapshot (Spec §4.2.10) ---------- */

function contextSnapshot() {
  let boundsNorm = null;
  let markTool = null;
  if (active) {
    boundsNorm = { ...active.bounds };
    markTool = active.tool;
  } else if (strokes.length) {
    const last = strokes[strokes.length - 1];
    const cluster = clusterStrokes().find((c) => c.strokes.includes(last));
    if (cluster) {
      boundsNorm = { ...cluster.bounds };
      markTool = last.tool;
    }
  }
  return {
    selection: viewer.getSelection(),
    mark: boundsNorm
      ? { bounds: boundsNorm, tool: markTool, text: textUnderMark(boundsNorm) }
      : null,
  };
}

/* ---------- page lifecycle + buttons ---------- */

viewer.onZoomChanged(() => {
  cancelStroke();
  cancelDebounce();
  hidePill();
});

viewer.onPageChanged(() => {
  cancelStroke();
  if (!viewer.pageReady) {
    setTool("select");
    toolNav.hidden = true;
  }
  strokes = [];
  cancelDebounce();
  hidePill();
  inkCtx.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
});

undoBtn.addEventListener("click", () => {
  cancelStroke();
  cancelDebounce();
  strokes.pop();
  redrawAll();
  hidePill();
  watcher.onMarkChanged?.(contextSnapshot().mark);
});

toolSelect.addEventListener("click", () => setTool("select"));
toolPen.addEventListener("click", () => setTool("pen"));
toolHighlighter.addEventListener("click", () => setTool("highlighter"));

inkCanvas.addEventListener("pointerdown", startStroke);
inkCanvas.addEventListener("pointermove", moveStroke);
inkCanvas.addEventListener("pointerup", endStroke);
inkCanvas.addEventListener("pointercancel", cancelStroke);
inkCanvas.addEventListener("lostpointercapture", cancelStroke);

/** Toolbar becomes visible with the first document (app.js). */
export function watcherDocumentOpened() {
  toolNav.hidden = false;
}

export const watcher = {
  get drawing() { return active !== null; },
  onInkStarted: null,
  setTool,
  contextSnapshot,
  imageForBounds,
  isSharing: null,
  onMarkChanged: null,
};
