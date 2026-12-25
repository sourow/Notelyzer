/** Group normalized pen and highlighter strokes per page across the continuous stack.
 *  Live context includes the composite crop for the exact marked page and any
 *  intersecting PDF text. Scanned pages supply the crop alone. */

import { viewer } from "./document-viewer.js?v=20261226-handwritten";
import { chat } from "./tutor-chat.js?v=20261226-handwritten";

const inkCanvas = document.getElementById("ink-canvas");
const inkCtx = inkCanvas.getContext("2d");
const pillGroup = document.getElementById("ink-pill-group");
const pill = document.getElementById("ink-pill");
const deepPill = document.getElementById("ink-deep-pill");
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
const GAP_CSS_PX = 60;
const MIN_MARK_CSS_PX = 20;
const PILL_HIDE_MS = 6000;

let tool = "select";
/** Map<pageNum, { pageNum, strokes, container, inkCanvas, inkCtx }> */
const pageStates = new Map();
let markPage = 1; // page of the active or most recently marked/scrolled page
let active = null; // in-progress stroke: { pageNum, pointerId, tool, points, bounds }
let debounceTimer = null;
let pillTimer = null;
let currentCluster = null; // { page, bounds, text, tool } for the visible pill

function applyToolToCanvas(canvasEl) {
  if (!canvasEl) return;
  canvasEl.style.pointerEvents = tool === "select" ? "none" : "auto";
  canvasEl.classList?.toggle?.("ink-active", tool !== "select");
}

function registerPage(pageNum, els) {
  const num = Number.isInteger(pageNum) && pageNum >= 1 ? pageNum : 1;
  const targetInk = els?.inkCanvas || (num === 1 ? inkCanvas : null);
  const targetContainer = els?.container || targetInk?.parentElement || null;
  if (!targetInk) return null;
  const targetCtx = targetInk === inkCanvas ? inkCtx : targetInk.getContext("2d");

  let state = pageStates.get(num);
  if (!state) {
    state = {
      pageNum: num,
      strokes: [],
      container: targetContainer,
      inkCanvas: targetInk,
      inkCtx: targetCtx,
    };
    pageStates.set(num, state);
  } else {
    state.container = targetContainer || state.container;
    state.inkCanvas = targetInk;
    state.inkCtx = targetCtx;
  }

  applyToolToCanvas(targetInk);

  if (!targetInk._watcherBound) {
    targetInk._watcherBound = true;
    targetInk.addEventListener("pointerdown", e => startStroke(e, num));
    targetInk.addEventListener("pointermove", e => moveStroke(e, num));
    targetInk.addEventListener("pointerup", e => endStroke(e, num));
    targetInk.addEventListener("pointercancel", e => cancelStroke(e));
    targetInk.addEventListener("lostpointercapture", e => cancelStroke(e));
  }
  return state;
}

function getPageState(pageNum = markPage || viewer.currentPage || 1) {
  const num = Number.isInteger(pageNum) && pageNum >= 1 ? pageNum : 1;
  return pageStates.get(num) || pageStates.get(1) || null;
}

/* ---------- tool switching ---------- */

function setTool(next) {
  cancelStroke();
  tool = next;
  // Layer 1b is the single event target in ink tools; select mode lets
  // clicks fall through to the PDF text layer below.
  for (const state of pageStates.values()) {
    applyToolToCanvas(state.inkCanvas);
  }
  toolSelect.classList.toggle("active", tool === "select");
  toolPen.classList.toggle("active", tool === "pen");
  toolHighlighter.classList.toggle("active", tool === "highlighter");
  toolSelect.setAttribute?.("aria-pressed", String(tool === "select"));
  toolPen.setAttribute?.("aria-pressed", String(tool === "pen"));
  toolHighlighter.setAttribute?.("aria-pressed", String(tool === "highlighter"));
  cancelDebounce();
  hidePill();
}

/* ---------- coordinates ---------- */

function toNorm(e, state) {
  const rect = state.inkCanvas.getBoundingClientRect();
  const w = rect.width || 1;
  const h = rect.height || 1;
  return {
    x: Math.min(1, Math.max(0, (e.clientX - rect.left) / w)),
    y: Math.min(1, Math.max(0, (e.clientY - rect.top) / h)),
  };
}

/** Canvas px per CSS px (device-pixel-ratio-aware scale factor). */
function cssToCanvas(canvasEl) {
  const cssW = parseFloat(canvasEl.style?.width) || canvasEl.width || 1;
  return (canvasEl.width || cssW) / cssW;
}

function normBoundsToCanvasPx(b, width, height) {
  return {
    x0: b.x0 * width,
    y0: b.y0 * height,
    x1: b.x1 * width,
    y1: b.y1 * height,
  };
}

/* ---------- stroke capture ---------- */

function startStroke(e, pageNum) {
  if (tool === "select" || viewer.isPinching) return;
  // Accept a finger, mouse or stylus, but never mix simultaneous pointers.
  if (active || e.isPrimary === false || e.button !== 0) return;
  const state = getPageState(pageNum);
  if (!state) return;
  e.preventDefault();
  state.inkCanvas.setPointerCapture?.(e.pointerId);
  markPage = state.pageNum;
  const p = toNorm(e, state);
  active = {
    pageNum: state.pageNum,
    pointerId: e.pointerId,
    tool,
    points: [p],
    bounds: { x0: p.x, y0: p.y, x1: p.x, y1: p.y },
  };
  watcher.onInkStarted?.();
  cancelDebounce();
  hidePill();
}

function moveStroke(e, pageNum) {
  if (!active || e.pointerId !== active.pointerId || active.pageNum !== pageNum) return;
  const state = getPageState(pageNum);
  if (!state) return;
  const p = toNorm(e, state);
  const prev = active.points[active.points.length - 1];
  active.points.push(p);
  active.bounds = {
    x0: Math.min(active.bounds.x0, p.x),
    y0: Math.min(active.bounds.y0, p.y),
    x1: Math.max(active.bounds.x1, p.x),
    y1: Math.max(active.bounds.y1, p.y),
  };
  if (active.tool === "highlighter") redrawPage(state.pageNum);
  else drawSegment(prev, p, active.tool, state);
}

function endStroke(e, pageNum) {
  if (!active || e.pointerId !== active.pointerId || active.pageNum !== pageNum) return;
  const state = getPageState(pageNum);
  if (!state) return;
  const last = active.points[active.points.length - 1];
  const end = toNorm(e, state);
  if (last.x !== end.x || last.y !== end.y) moveStroke(e, pageNum);
  const pointerId = active.pointerId;
  const completed = active.points.length > 1;
  if (completed) state.strokes.push(active);
  active = null;
  releasePointer(state, pointerId);
  if (completed && watcher.isSharing?.()) {
    const cluster = latestEligibleCluster(state);
    if (cluster) watcher.onMarkChanged?.(describeCluster(cluster, state.pageNum));
  }
  if (completed) watcher.onUiMarkChange?.(contextSnapshot().mark);
  scheduleDebounce(state.pageNum);
}

function releasePointer(state, pointerId) {
  if (state?.inkCanvas?.hasPointerCapture?.(pointerId)) {
    state.inkCanvas.releasePointerCapture(pointerId);
  }
}

function cancelStroke(e) {
  if (!active || (e && e.pointerId !== active.pointerId)) return;
  const pointerId = active.pointerId;
  const pageNum = active.pageNum;
  const state = getPageState(pageNum);
  active = null;
  releasePointer(state, pointerId);
  if (state) redrawPage(state.pageNum);
}

function drawSegment(a, b, inkTool, state) {
  const style = INK_STYLE[inkTool];
  const canvasEl = state.inkCanvas;
  const ctx = state.inkCtx;
  if (!canvasEl.width || !canvasEl.height) return;
  const f = cssToCanvas(canvasEl);
  ctx.save();
  ctx.globalAlpha = style.alpha;
  ctx.strokeStyle = style.color;
  ctx.lineWidth = style.widthCss * f;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(a.x * canvasEl.width, a.y * canvasEl.height);
  ctx.lineTo(b.x * canvasEl.width, b.y * canvasEl.height);
  ctx.stroke();
  ctx.restore();
}

function drawStroke(stroke, state) {
  if (stroke.points.length < 2) return;
  const style = INK_STYLE[stroke.tool];
  const canvasEl = state.inkCanvas;
  const ctx = state.inkCtx;
  if (!canvasEl.width || !canvasEl.height) return;
  ctx.save();
  ctx.globalAlpha = style.alpha;
  ctx.strokeStyle = style.color;
  ctx.lineWidth = style.widthCss * cssToCanvas(canvasEl);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  const [first, ...rest] = stroke.points;
  ctx.moveTo(first.x * canvasEl.width, first.y * canvasEl.height);
  for (const p of rest) ctx.lineTo(p.x * canvasEl.width, p.y * canvasEl.height);
  ctx.stroke();
  ctx.restore();
}

function redrawPage(pageNum) {
  const state = pageStates.get(pageNum);
  if (!state || !state.inkCanvas.width || !state.inkCanvas.height) return;
  state.inkCtx.clearRect(0, 0, state.inkCanvas.width, state.inkCanvas.height);
  for (const stroke of state.strokes) drawStroke(stroke, state);
  // Paint a highlight once per stroke, so segment joins cannot turn opaque.
  if (active?.pageNum === pageNum && active.tool === "highlighter") {
    drawStroke(active, state);
  }
}

/* ---------- clustering + idle detection ---------- */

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

/** Cluster strokes whose boxes are near each other on one page. */
function clusterStrokes(state) {
  const cssW = parseFloat(state.inkCanvas.style?.width) || state.inkCanvas.width || 1;
  const gap = GAP_CSS_PX / cssW;
  const clusters = [];
  for (const s of state.strokes) {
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

function scheduleDebounce(pageNum) {
  cancelDebounce();
  const state = pageStates.get(pageNum);
  if (!state?.strokes.length) return;
  const lastTool = state.strokes[state.strokes.length - 1].tool;
  debounceTimer = setTimeout(() => fireCluster(pageNum), DEBOUNCE_MS[lastTool] || 1500);
}

function cancelDebounce() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

function fireCluster(pageNum) {
  debounceTimer = null;
  const state = pageStates.get(pageNum);
  if (!state) return;
  const cluster = latestEligibleCluster(state);
  if (cluster) showPill(cluster, state);
}

function latestEligibleCluster(state) {
  if (!state?.strokes.length) return;
  const last = state.strokes[state.strokes.length - 1];
  const cluster = clusterStrokes(state).find((c) => c.strokes.includes(last));
  if (!cluster) return;

  // Ignore accidental taps.
  const rect = state.inkCanvas.getBoundingClientRect();
  const wCss = (cluster.bounds.x1 - cluster.bounds.x0) * rect.width;
  const hCss = (cluster.bounds.y1 - cluster.bounds.y0) * rect.height;
  if (Math.max(wCss, hCss) < MIN_MARK_CSS_PX) return;

  return cluster;
}

/* ---------- the mark pill ---------- */

function describeCluster(cluster, pageNum) {
  return {
    page: pageNum,
    bounds: { ...cluster.bounds },
    tool: cluster.strokes[cluster.strokes.length - 1].tool,
    text: textUnderMark(cluster.bounds, pageNum),
  };
}

function showPill(cluster, state) {
  currentCluster = describeCluster(cluster, state.pageNum);
  const rect = state.inkCanvas.getBoundingClientRect();
  let x = rect.left + ((cluster.bounds.x0 + cluster.bounds.x1) / 2) * rect.width;
  const winW = globalThis.window?.innerWidth;
  if (typeof winW === "number" && winW >= 300) {
    const margin = pillGroup ? 140 : 75;
    x = Math.min(winW - margin, Math.max(margin, x));
  }
  const y = rect.top + cluster.bounds.y0 * rect.height;
  const anchor = pillGroup || pill;
  anchor.style.left = `${Math.round(x)}px`;
  anchor.style.top = `${Math.max(8, Math.round(y - 44))}px`;
  if (pillGroup) pillGroup.hidden = false;
  pill.hidden = false;
  if (pillTimer) clearTimeout(pillTimer);
  pillTimer = setTimeout(hidePill, PILL_HIDE_MS);
}

function hidePill() {
  if (pillGroup) pillGroup.hidden = true;
  pill.hidden = true;
  if (pillTimer) {
    clearTimeout(pillTimer);
    pillTimer = null;
  }
}

/** Keep the pills clickable through the click that lands on them. */
pill.addEventListener("mousedown", (e) => e.preventDefault());
deepPill?.addEventListener("mousedown", (e) => e.preventDefault());

pill.addEventListener("click", () => {
  const cluster = currentCluster;
  hidePill();
  if (!cluster) return;
  chat.ask("Explain this mark", "", cluster);
});

deepPill?.addEventListener("click", () => {
  const cluster = currentCluster;
  hidePill();
  if (!cluster) return;
  watcher.onExplainDeeply?.(cluster);
});

/* ---------- text under a pen mark ---------- */

function textUnderMark(boundsNorm, pageNum = markPage || viewer.currentPage || 1) {
  const state = getPageState(pageNum);
  const targetInk = state?.inkCanvas || inkCanvas;
  const targetContainer = state?.container || targetInk.parentElement;
  if (!targetContainer?.querySelectorAll) return "";
  const rect = targetInk.getBoundingClientRect();
  const box = {
    left: rect.left + boundsNorm.x0 * rect.width,
    right: rect.left + boundsNorm.x1 * rect.width,
    top: rect.top + boundsNorm.y0 * rect.height,
    bottom: rect.top + boundsNorm.y1 * rect.height,
  };
  const parts = [];
  for (const span of targetContainer.querySelectorAll(".textLayer span")) {
    const r = span.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const intersects =
      r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom;
    if (intersects && span.textContent) parts.push(span.textContent);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/* ---------- composite crop ---------- */

function imageForBounds(boundsNorm, pageNum) {
  const targetPage = Number.isInteger(pageNum) && pageNum >= 1
    ? pageNum
    : (viewer.currentPage || markPage || 1);
  const els = viewer.getPageElements?.(targetPage);
  const state = pageStates.get(targetPage);
  const doc = els?.canvas || viewer.docCanvasEl;
  const targetInk = els?.inkCanvas || state?.inkCanvas || inkCanvas;
  const refW = targetInk.width || doc.width || 1;
  const refH = targetInk.height || doc.height || 1;
  const f = cssToCanvas(targetInk.width ? targetInk : doc);
  const pad = Math.round(25 * f);
  const b = normBoundsToCanvasPx(boundsNorm, refW, refH);
  const x = Math.max(0, Math.round(b.x0 - pad));
  const y = Math.max(0, Math.round(b.y0 - pad));
  const w = Math.max(1, Math.min(refW - x, Math.round(b.x1 - b.x0 + pad * 2)));
  const h = Math.max(1, Math.min(refH - y, Math.round(b.y1 - b.y0 + pad * 2)));

  const off = document.createElement("canvas");
  const scale = Math.min(1, 1600 / Math.max(w, h));
  off.width = Math.max(1, Math.round(w * scale));
  off.height = Math.max(1, Math.round(h * scale));
  const ctx = off.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, off.width, off.height);
  // The document raster sharpens after zoom; ink retains its own backing size.
  if (doc && doc.width > 0 && doc.height > 0) {
    const docScaleX = doc.width / refW;
    const docScaleY = doc.height / refH;
    ctx.drawImage(doc, x * docScaleX, y * docScaleY, w * docScaleX, h * docScaleY,
      0, 0, off.width, off.height);
  }
  if (targetInk && targetInk.width > 0 && targetInk.height > 0) {
    ctx.drawImage(targetInk, x, y, w, h, 0, 0, off.width, off.height);
  }
  return { inlineData: { mimeType: "image/jpeg", data: off.toDataURL("image/jpeg", 0.85).split(",")[1] } };
}

/* ---------- voice context snapshot ---------- */

function contextSnapshot() {
  // Prioritize the actively marked page (supports marking a visible neighbor page).
  const targetPage = active?.pageNum || markPage || viewer.currentPage || 1;
  const state = pageStates.get(targetPage);
  let boundsNorm = null;
  let markTool = null;
  if (active && active.pageNum === targetPage) {
    boundsNorm = { ...active.bounds };
    markTool = active.tool;
  } else if (state?.strokes.length) {
    const last = state.strokes[state.strokes.length - 1];
    const cluster = clusterStrokes(state).find((c) => c.strokes.includes(last));
    if (cluster) {
      boundsNorm = { ...cluster.bounds };
      markTool = last.tool;
    }
  }
  return {
    selection: viewer.getSelection(),
    mark: boundsNorm
      ? { page: targetPage, bounds: boundsNorm, tool: markTool, text: textUnderMark(boundsNorm, targetPage) }
      : null,
  };
}

/* ---------- page lifecycle + buttons ---------- */

function clearAllInk() {
  cancelStroke();
  cancelDebounce();
  hidePill();
  currentCluster = null;
  for (const [pageNum, state] of pageStates.entries()) {
    state.strokes = [];
    if (state.inkCanvas.width > 0 && state.inkCanvas.height > 0) {
      state.inkCtx.clearRect(0, 0, state.inkCanvas.width, state.inkCanvas.height);
    }
    if (pageNum > 1) pageStates.delete(pageNum);
  }
  markPage = 1;
}

registerPage(1, { container: inkCanvas.parentElement, inkCanvas });

viewer.onZoomChanged?.(() => {
  cancelStroke();
  cancelDebounce();
  hidePill();
});

viewer.onPageSlotCreated?.((pageNum, slot) => {
  registerPage(pageNum, slot);
});

viewer.onPageCanvasRedrawn?.((pageNum, slot) => {
  registerPage(pageNum, slot);
  redrawPage(pageNum);
});

viewer.onPageChanged((nextPage, meta) => {
  cancelStroke();
  cancelDebounce();
  hidePill();
  currentCluster = null;
  const reason = meta?.reason;
  if (!viewer.pageReady || reason === "reset" || reason === "close") {
    if (!viewer.pageReady) {
      setTool("select");
      toolNav.hidden = true;
    }
    clearAllInk();
    return;
  }
  // Continuous scroll & citation jumps keep per-page ink intact.
  markPage = Number.isInteger(nextPage) && nextPage >= 1 ? nextPage : (viewer.currentPage || 1);
  watcher.onUiMarkChange?.(contextSnapshot().mark);
});

undoBtn.addEventListener("click", () => {
  cancelStroke();
  cancelDebounce();
  const targetPage = markPage || viewer.currentPage || 1;
  const state = pageStates.get(targetPage);
  if (state?.strokes.length) {
    state.strokes.pop();
    redrawPage(targetPage);
  }
  hidePill();
  const mark = contextSnapshot().mark;
  watcher.onMarkChanged?.(mark);
  watcher.onUiMarkChange?.(mark);
});

toolSelect.addEventListener("click", () => setTool("select"));
toolPen.addEventListener("click", () => setTool("pen"));
toolHighlighter.addEventListener("click", () => setTool("highlighter"));

/** Toolbar becomes visible with the first document (app.js). */
export function watcherDocumentOpened() {
  toolNav.hidden = false;
}

export const watcher = {
  get drawing() { return active !== null; },
  onInkStarted: null,
  setTool,
  hidePill,
  contextSnapshot,
  imageForBounds,
  isSharing: null,
  onMarkChanged: null,
  onUiMarkChange: null,
  onExplainDeeply: null,
};
