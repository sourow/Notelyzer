/** Manage the interactive handwritten blue-ink 'White page' study notebook stack per document. */

import { deleteWhiteboardPage, editWhiteboardPage as requestEditWhiteboardPage, explainDeeply as requestExplainDeeply, listWhiteboardPages } from "./api.js?v=20261226-handwritten";
import { viewer } from "./document-viewer.js?v=20261226-handwritten";
import { watcher } from "./watcher.js?v=20261226-handwritten";
import { renderMathIntoElement } from "./math.js?v=20261226-handwritten";

const readerPane = document.querySelector?.(".reader-pane") || null;
const pdfWorkspace = document.getElementById("workspace");
const wbWorkspace = document.getElementById("whiteboard-workspace");
const wbEmpty = document.getElementById("whiteboard-empty");
const wbStack = document.getElementById("whiteboard-stack");
const wbBackPdfBtn = document.getElementById("whiteboard-back-pdf-btn");
const modePdfBtn = document.getElementById("mode-pdf-btn");
const modeWbBtn = document.getElementById("mode-whiteboard-btn");
const wbCountBadge = document.getElementById("whiteboard-count");
const selectionPill = document.getElementById("selection-pill");

const INK_COLOR = "#d93025";
const INK_WIDTH_CSS = 3.2;

let currentDocumentId = null;
let pages = [];
let viewMode = "pdf";
let loadSeq = 0;
let generating = false;
let editingPageId = null;
let activePageId = null;
let savedPdfScrollTop = 0;
let contextChangeCallback = null;

// Per-sheet UI state keyed by page.id.
const inkStates = new Map();
const undoSnapshots = new Map();
const editFormOpen = new Set();
const activeObservers = [];

if (modeWbBtn) modeWbBtn.disabled = true;

function emitError(message) {
  if (!message) return;
  if (typeof globalThis.CustomEvent === "function" && globalThis.window?.dispatchEvent) {
    globalThis.window.dispatchEvent(new globalThis.CustomEvent("notelyzer:error", { detail: message }));
  }
}

function prefersReducedMotion() {
  try {
    return Boolean(globalThis.window?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  } catch (_) {
    return false;
  }
}

function getInkState(pageId) {
  let state = inkStates.get(pageId);
  if (!state) {
    state = { drawMode: false, strokes: [], canvas: null, paperEl: null, diagramEl: null };
    inkStates.set(pageId, state);
  }
  return state;
}

function disconnectObservers() {
  while (activeObservers.length) {
    try { activeObservers.pop().disconnect(); } catch (_) { /* ignore */ }
  }
}

function resolveActivePage() {
  if (!pages.length) return null;
  return pages.find(p => p.id === activePageId) || pages[pages.length - 1];
}

function updateCountBadge() {
  if (!wbCountBadge) return;
  wbCountBadge.textContent = String(pages.length);
  wbCountBadge.hidden = pages.length === 0;
}

function setViewMode(mode) {
  const next = mode === "whiteboard" ? "whiteboard" : "pdf";
  const wasWb = viewMode === "whiteboard";
  const isWb = next === "whiteboard";
  if (isWb && !wasWb) {
    if (pdfWorkspace) savedPdfScrollTop = pdfWorkspace.scrollTop || 0;
    watcher.hidePill?.();
    if (selectionPill) selectionPill.hidden = true;
  }
  viewMode = next;
  if (pdfWorkspace) pdfWorkspace.hidden = isWb;
  if (wbWorkspace) wbWorkspace.hidden = !isWb;
  readerPane?.classList?.toggle?.("is-whiteboard-mode", isWb);
  modePdfBtn?.classList?.toggle?.("active", !isWb);
  modeWbBtn?.classList?.toggle?.("active", isWb);
  modePdfBtn?.setAttribute?.("aria-selected", String(!isWb));
  modeWbBtn?.setAttribute?.("aria-selected", String(isWb));
  if (!isWb && wasWb && pdfWorkspace && savedPdfScrollTop > 0) {
    pdfWorkspace.scrollTop = savedPdfScrollTop;
  }
  if (isWb && !wasWb && pages.length) {
    void notifyLiveContext(resolveActivePage()?.id);
  }
}

function animateSvgSketch(svgEl, baseDelayMs = 0) {
  if (!svgEl || prefersReducedMotion() || typeof svgEl.querySelectorAll !== "function") return;
  try {
    const shapes = [...svgEl.querySelectorAll("path, line, polyline, polygon, rect, circle, ellipse")];
    const texts = [...svgEl.querySelectorAll("text")];
    const hasLengthApi = shapes.some(el => typeof el.getTotalLength === "function");
    if (!hasLengthApi) return;

    svgEl.classList?.remove?.("is-sketching");
    const restoreTasks = [];
    let maxEndMs = baseDelayMs;

    shapes.forEach((el, idx) => {
      const existingDash = el.getAttribute?.("stroke-dasharray");
      let len = 0;
      if (!existingDash && typeof el.getTotalLength === "function") {
        try { len = el.getTotalLength(); } catch (_) { len = 0; }
      }
      const delayMs = baseDelayMs + Math.min(idx * 28, 700);
      if (Number.isFinite(len) && len > 1 && len < 6000) {
        const durMs = Math.min(Math.max(Math.round(len * 0.75), 140), 420);
        const origDash = el.style.strokeDasharray;
        const origOffset = el.style.strokeDashoffset;
        const origFillOp = el.style.fillOpacity;
        const origTrans = el.style.transition;
        el.style.strokeDasharray = String(len);
        el.style.strokeDashoffset = String(len);
        el.style.fillOpacity = "0";
        restoreTasks.push({ el, origDash, origOffset, origFillOp, origTrans, delayMs, durMs, kind: "stroke" });
        maxEndMs = Math.max(maxEndMs, delayMs + durMs);
      } else {
        const durMs = 200;
        const origOp = el.style.opacity;
        const origTrans = el.style.transition;
        el.style.opacity = "0";
        restoreTasks.push({ el, origOp, origTrans, delayMs, durMs, kind: "fade" });
        maxEndMs = Math.max(maxEndMs, delayMs + durMs);
      }
    });

    texts.forEach((el, idx) => {
      const delayMs = baseDelayMs + Math.min(180 + idx * 24, 820);
      const durMs = 210;
      const origOp = el.style.opacity;
      const origTrans = el.style.transition;
      el.style.opacity = "0";
      restoreTasks.push({ el, origOp, origTrans, delayMs, durMs, kind: "fade" });
      maxEndMs = Math.max(maxEndMs, delayMs + durMs);
    });

    const raf = globalThis.requestAnimationFrame;
    if (typeof raf !== "function") return;
    raf(() => {
      raf(() => {
        for (const task of restoreTasks) {
          if (task.kind === "stroke") {
            const fillDelay = task.delayMs + Math.round(task.durMs * 0.55);
            task.el.style.transition = `stroke-dashoffset ${task.durMs}ms ease-out ${task.delayMs}ms, fill-opacity 200ms ease ${fillDelay}ms`;
            task.el.style.strokeDashoffset = "0";
            task.el.style.fillOpacity = task.origFillOp;
          } else {
            task.el.style.transition = `opacity ${task.durMs}ms ease ${task.delayMs}ms`;
            task.el.style.opacity = task.origOp || "1";
          }
        }
        setTimeout(() => {
          for (const task of restoreTasks) {
            task.el.style.transition = task.origTrans || "";
            if (task.kind === "stroke") {
              task.el.style.strokeDasharray = task.origDash || "";
              task.el.style.strokeDashoffset = task.origOffset || "";
              task.el.style.fillOpacity = task.origFillOp || "";
            } else {
              task.el.style.opacity = task.origOp || "";
            }
          }
        }, maxEndMs + 300);
      });
    });
  } catch (_) {
    /* keep static SVG if animation fails */
  }
}

function mountSafeSvg(svgString, containerEl, animate = false, extraClass = "") {
  if (!svgString || !containerEl || typeof DOMParser === "undefined") return null;
  try {
    const doc = new DOMParser().parseFromString(svgString, "image/svg+xml");
    const svg = doc.documentElement;
    if (!svg || svg.nodeName.toLowerCase() !== "svg") return null;
    const imported = document.importNode ? document.importNode(svg, true) : svg;
    imported.classList?.add?.("whiteboard-svg");
    if (extraClass) imported.classList?.add?.(extraClass);
    if (animate) imported.classList?.add?.("is-sketching");
    containerEl.append(imported);
    return imported;
  } catch (_) {
    return null;
  }
}

function redrawInkCanvas(canvas, strokes) {
  if (!canvas || typeof canvas.getContext !== "function") return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (!strokes.length || w <= 0 || h <= 0) return;
  const dpr = Math.min(globalThis.window?.devicePixelRatio || 1, 2);
  ctx.save();
  ctx.strokeStyle = INK_COLOR;
  ctx.lineWidth = INK_WIDTH_CSS * dpr;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const stroke of strokes) {
    if (!stroke.length) continue;
    ctx.beginPath();
    ctx.moveTo(stroke[0].x * w, stroke[0].y * h);
    for (let i = 1; i < stroke.length; i++) {
      ctx.lineTo(stroke[i].x * w, stroke[i].y * h);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function syncInkCanvasSize(paperEl, canvas, strokes) {
  if (!paperEl || !canvas || typeof paperEl.getBoundingClientRect !== "function") return;
  const rect = paperEl.getBoundingClientRect();
  if (!rect || rect.width < 2 || rect.height < 2) return;
  const dpr = Math.min(globalThis.window?.devicePixelRatio || 1, 2);
  const targetW = Math.round(rect.width * dpr);
  const targetH = Math.round(rect.height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  redrawInkCanvas(canvas, strokes);
}

function detectMarkedSection(pageId) {
  const state = inkStates.get(pageId);
  const paperEl = state?.paperEl;
  if (!state?.strokes?.length || !paperEl || typeof paperEl.querySelectorAll !== "function") return null;
  if (typeof paperEl.getBoundingClientRect !== "function") return null;
  const paperRect = paperEl.getBoundingClientRect();
  if (!paperRect || paperRect.height <= 0) return null;

  let minY = 1, maxY = 0;
  for (const stroke of state.strokes) {
    for (const pt of stroke) {
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  const midY = paperRect.top + ((minY + maxY) * 0.5) * paperRect.height;
  const sections = [...paperEl.querySelectorAll(".wb-section[data-section-number]")];
  let bestNum = null;
  let bestDist = Infinity;
  for (const el of sections) {
    const r = el.getBoundingClientRect();
    const num = Number(el.dataset?.sectionNumber);
    if (!Number.isInteger(num) || num < 1) continue;
    if (midY >= r.top - 12 && midY <= r.bottom + 12) return num;
    const center = (r.top + r.bottom) * 0.5;
    const dist = Math.abs(midY - center);
    if (dist < bestDist) {
      bestDist = dist;
      bestNum = num;
    }
  }
  return bestNum;
}

function attachPaperInk(paperEl, pageData, controls) {
  const state = getInkState(pageData.id);
  state.paperEl = paperEl;

  const canvas = document.createElement("canvas");
  canvas.className = "wb-ink-canvas" + (state.drawMode ? " is-drawing" : "");
  canvas.setAttribute?.("aria-label", `Draw red pen markup on White page ${pageData.page_index}`);
  paperEl.append(canvas);
  state.canvas = canvas;

  let activeStroke = null;
  let activePointerId = null;

  const getNormPoint = event => {
    const rect = canvas.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  };

  canvas.addEventListener("pointerdown", event => {
    if (!state.drawMode || generating || editingPageId) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    activePageId = pageData.id;
    syncInkCanvasSize(paperEl, canvas, state.strokes);
    const pt = getNormPoint(event);
    if (!pt) return;
    activePointerId = event.pointerId;
    canvas.setPointerCapture?.(event.pointerId);
    activeStroke = [pt];
    state.strokes.push(activeStroke);
    redrawInkCanvas(canvas, state.strokes);
  });

  canvas.addEventListener("pointermove", event => {
    if (!activeStroke || event.pointerId !== activePointerId) return;
    event.preventDefault();
    const pt = getNormPoint(event);
    if (!pt) return;
    activeStroke.push(pt);
    redrawInkCanvas(canvas, state.strokes);
  });

  const finishStroke = event => {
    if (!activeStroke || (event.pointerId !== undefined && event.pointerId !== activePointerId)) return;
    if (activeStroke.length === 1) {
      const p = activeStroke[0];
      activeStroke.push({ x: Math.min(1, p.x + 0.003), y: Math.min(1, p.y + 0.003) });
      redrawInkCanvas(canvas, state.strokes);
    }
    activeStroke = null;
    activePointerId = null;
    if (controls.clearInkBtn) controls.clearInkBtn.hidden = state.strokes.length === 0;
    if (state.strokes.length > 0 && controls.editBar && controls.editBar.hidden) {
      editFormOpen.add(pageData.id);
      controls.editBar.hidden = false;
      controls.editToggleBtn?.classList?.toggle?.("active", true);
    }
    void notifyLiveContext(pageData.id);
  };

  canvas.addEventListener("pointerup", finishStroke);
  canvas.addEventListener("pointercancel", finishStroke);

  if (typeof globalThis.ResizeObserver === "function") {
    const obs = new globalThis.ResizeObserver(() => syncInkCanvasSize(paperEl, canvas, state.strokes));
    try {
      obs.observe(paperEl);
      activeObservers.push(obs);
    } catch (_) { /* ignore */ }
  }
  const raf = globalThis.requestAnimationFrame;
  if (typeof raf === "function") {
    raf(() => syncInkCanvasSize(paperEl, canvas, state.strokes));
  }
}

async function captureAnnotatedDiagram(pageId, targetSectionNum = null) {
  const pageData = pages.find(p => p.id === pageId);
  const state = inkStates.get(pageId);
  if (!pageData || typeof document?.createElement !== "function") return null;
  const off = document.createElement("canvas");
  if (!off || typeof off.getContext !== "function" || typeof off.toDataURL !== "function") return null;

  const sections = Array.isArray(pageData.sections) ? pageData.sections : [];
  let chosenSvg = "";
  let diagramRect = null;
  const paperRect = state?.paperEl?.getBoundingClientRect?.() || null;

  if (sections.length) {
    const targetSec =
      (targetSectionNum ? sections.find(s => Number(s.number) === Number(targetSectionNum) && s.diagram_svg) : null)
      || sections.find(s => s.diagram_svg);
    if (targetSec) {
      chosenSvg = targetSec.diagram_svg;
      const domSec = state?.paperEl?.querySelector?.(`.wb-section[data-section-number="${targetSec.number}"] .wb-sec-diagram`);
      diagramRect = domSec?.getBoundingClientRect?.() || null;
    }
  } else {
    chosenSvg = pageData.diagram_svg || "";
  }

  let width = 760;
  let height = 440;
  let baseImage = null;

  try {
    if (pageData.has_image && state?.diagramEl && state.diagramEl.naturalWidth > 0) {
      const ratio = state.diagramEl.naturalHeight / state.diagramEl.naturalWidth;
      width = Math.min(1100, Math.max(760, state.diagramEl.naturalWidth));
      height = Math.max(240, Math.min(900, Math.round(width * ratio)));
      baseImage = state.diagramEl;
      diagramRect = state.diagramEl.getBoundingClientRect?.() || null;
    } else if (chosenSvg && typeof globalThis.Image === "function") {
      let svgText = chosenSvg;
      const vbMatch = svgText.match(/viewBox=["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
      if (vbMatch) {
        const vbW = Number(vbMatch[1]) || 380;
        const vbH = Number(vbMatch[2]) || 220;
        height = Math.max(240, Math.min(820, Math.round(width * (vbH / vbW))));
      }
      if (!/\bwidth=/.test(svgText.slice(0, 220))) {
        svgText = svgText.replace(/<svg\b/i, `<svg width="${width}" height="${height}"`);
      }
      const dataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgText);
      baseImage = await new Promise((resolve, reject) => {
        const img = new globalThis.Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("svg rasterize failed"));
        img.src = dataUrl;
      });
    }
  } catch (_) {
    baseImage = null;
  }

  const strokes = state?.strokes || [];
  if (!baseImage && !strokes.length) return null;

  off.width = width;
  off.height = height;
  const ctx = off.getContext("2d");
  if (!ctx) return null;

  ctx.fillStyle = "#f3f0e8";
  ctx.fillRect(0, 0, width, height);
  if (baseImage) {
    try { ctx.drawImage(baseImage, 0, 0, width, height); } catch (_) { /* ignore */ }
  }
  if (strokes.length) {
    ctx.save();
    ctx.strokeStyle = INK_COLOR;
    ctx.lineWidth = Math.max(3.5, width * 0.005);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const mapPoint = pt => {
      if (paperRect && diagramRect && diagramRect.width > 10 && diagramRect.height > 10) {
        const absX = paperRect.left + pt.x * paperRect.width;
        const absY = paperRect.top + pt.y * paperRect.height;
        return {
          x: ((absX - diagramRect.left) / diagramRect.width) * width,
          y: ((absY - diagramRect.top) / diagramRect.height) * height,
        };
      }
      return { x: pt.x * width, y: pt.y * height };
    };
    for (const stroke of strokes) {
      if (!stroke.length) continue;
      const p0 = mapPoint(stroke[0]);
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      for (let i = 1; i < stroke.length; i++) {
        const pi = mapPoint(stroke[i]);
        ctx.lineTo(pi.x, pi.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  try {
    const pngUrl = off.toDataURL("image/png");
    const comma = pngUrl.indexOf(",");
    if (comma === -1) return null;
    return {
      inlineData: {
        mimeType: "image/png",
        data: pngUrl.slice(comma + 1),
      },
    };
  } catch (_) {
    return null;
  }
}

function buildLiveContextSummary(pageData, targetSectionNum = null) {
  if (!pageData) return "";
  const strokes = inkStates.get(pageData.id)?.strokes || [];
  let inkHint = "";
  if (strokes.length) {
    const secInfo = targetSectionNum
      ? (() => {
          const sec = (pageData.sections || []).find(s => Number(s.number) === Number(targetSectionNum));
          return sec ? ` over Section #${sec.number} ("${sec.heading}")` : ` over Section #${targetSectionNum}`;
        })()
      : "";
    inkHint = ` The student just drew a RED PEN mark${secInfo} on this handwritten study sheet indicating the exact part they want discussed or redrawn.`;
  }
  const snippet = (pageData.notes_md || "").slice(0, 500);
  return (
    `Active workspace view: Handwritten White page #${pageData.page_index} — "${pageData.title}" ` +
    `(from PDF page ${pageData.source_page}).${inkHint}` +
    (snippet ? `\nCurrent white page notes:\n${snippet}` : "")
  );
}

async function getLiveContextParts(pageId = null) {
  const target = (pageId ? pages.find(p => p.id === pageId) : null) || resolveActivePage();
  if (!target) return [];
  const targetSec = detectMarkedSection(target.id);
  const parts = [{ text: buildLiveContextSummary(target, targetSec) }];
  const imgPart = await captureAnnotatedDiagram(target.id, targetSec);
  if (imgPart) parts.push(imgPart);
  return parts;
}

async function notifyLiveContext(pageId = null) {
  if (typeof contextChangeCallback !== "function") return;
  const target = (pageId ? pages.find(p => p.id === pageId) : null) || resolveActivePage();
  if (!target) return;
  const targetSec = detectMarkedSection(target.id);
  const summary = buildLiveContextSummary(target, targetSec);
  const imagePart = await captureAnnotatedDiagram(target.id, targetSec);
  contextChangeCallback(summary, imagePart);
}

function renderInlineWithBoldAndMath(parentEl, text) {
  const tokenPattern = /(\$\$[\s\S]+?\$\$|\$(?:\\.|[^$\n])+\$|\*\*[^*\n]+\*\*)/g;
  let last = 0;
  let hasBold = false;
  for (const match of text.matchAll(tokenPattern)) {
    if (match[0].startsWith("**")) {
      hasBold = true;
      break;
    }
  }
  if (!hasBold) {
    renderMathIntoElement(parentEl, text);
    return;
  }
  for (const match of text.matchAll(tokenPattern)) {
    if (match.index > last) {
      const plain = document.createElement("span");
      renderMathIntoElement(plain, text.slice(last, match.index));
      parentEl.append(plain);
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      const strong = document.createElement("strong");
      renderMathIntoElement(strong, token.slice(2, -2));
      parentEl.append(strong);
    } else {
      const mathSpan = document.createElement("span");
      renderMathIntoElement(mathSpan, token);
      parentEl.append(mathSpan);
    }
    last = match.index + token.length;
  }
  if (last < text.length) {
    const tail = document.createElement("span");
    renderMathIntoElement(tail, text.slice(last));
    parentEl.append(tail);
  }
}

function buildBulletList(items, className = "wb-bullet-list") {
  const ul = document.createElement("ul");
  ul.className = className;
  for (const item of items) {
    const text = String(item || "").trim();
    if (!text) continue;
    const li = document.createElement("li");
    renderInlineWithBoldAndMath(li, text);
    ul.append(li);
  }
  return ul;
}

function buildCalloutBox(box) {
  const card = document.createElement("aside");
  card.className = "wb-callout-box";
  if (box.heading) {
    const h = document.createElement("h5");
    h.className = "wb-box-heading";
    h.textContent = box.heading;
    card.append(h);
  }
  if (box.body) {
    const p = document.createElement("p");
    p.className = "wb-box-body";
    renderInlineWithBoldAndMath(p, box.body);
    card.append(p);
  }
  if (Array.isArray(box.bullets) && box.bullets.length) {
    card.append(buildBulletList(box.bullets, "wb-bullet-list wb-box-bullets"));
  }
  return card;
}

function buildBoxesStack(boxes) {
  const stack = document.createElement("div");
  stack.className = "wb-boxes-stack";
  for (const box of boxes) {
    stack.append(buildCalloutBox(box));
  }
  return stack;
}

function renderNotebookSections(paperEl, pageData, animate, sketchList) {
  const sections = Array.isArray(pageData.sections) ? pageData.sections : [];
  const boxes = Array.isArray(pageData.boxes) ? pageData.boxes : [];
  let boxesPlaced = false;

  sections.forEach((sec, idx) => {
    const isLast = idx === sections.length - 1;
    const secEl = document.createElement("section");
    secEl.className = "wb-section";
    secEl.dataset && (secEl.dataset.sectionNumber = String(sec.number || idx + 1));

    const heading = document.createElement("h4");
    heading.className = "wb-section-heading";
    const numSpan = document.createElement("span");
    numSpan.className = "wb-sec-num";
    numSpan.textContent = `${sec.number || idx + 1}.`;
    const labelSpan = document.createElement("span");
    labelSpan.className = "wb-sec-label";
    renderInlineWithBoldAndMath(labelSpan, sec.heading || `Section ${idx + 1}`);
    heading.append(numSpan, " ", labelSpan);
    secEl.append(heading);

    const hasSvg = Boolean(sec.diagram_svg);
    const hasBullets = Array.isArray(sec.bullets) && sec.bullets.length > 0;
    const hasRightBullets = Array.isArray(sec.right_bullets) && sec.right_bullets.length > 0;
    const hasRightNote = Boolean(sec.right_note);
    const hasSummary = Boolean(sec.summary);
    const attachBoxesHere = isLast && boxes.length > 0 && (sec.layout === "notes_left_boxes_right" || !hasSvg);

    const layoutClass = attachBoxesHere
      ? "layout-notes_left_boxes_right"
      : `layout-${sec.layout || (hasSvg ? "diagram_left_note_right" : "notes_left_boxes_right")}`;

    const body = document.createElement("div");
    body.className = `wb-sec-body ${layoutClass}`;

    if (attachBoxesHere) {
      const leftCol = document.createElement("div");
      leftCol.className = "wb-sec-final-notes";
      if (hasSvg) {
        const diag = document.createElement("div");
        diag.className = "wb-sec-diagram";
        const svgEl = mountSafeSvg(sec.diagram_svg, diag, animate, "wb-sec-svg");
        if (svgEl && animate) sketchList.push(svgEl);
        leftCol.append(diag);
      }
      if (hasBullets) leftCol.append(buildBulletList(sec.bullets));
      if (hasRightBullets) leftCol.append(buildBulletList(sec.right_bullets));
      if (hasRightNote) {
        const p = document.createElement("p");
        p.className = "wb-sec-paragraph";
        renderInlineWithBoldAndMath(p, sec.right_note);
        leftCol.append(p);
      }
      if (hasSummary) {
        const p = document.createElement("p");
        p.className = "wb-sec-summary";
        renderInlineWithBoldAndMath(p, sec.summary);
        leftCol.append(p);
      }
      body.append(leftCol, buildBoxesStack(boxes));
      boxesPlaced = true;
    } else if (sec.layout === "diagram_bullets_divider_note") {
      if (hasSvg) {
        const diag = document.createElement("div");
        diag.className = "wb-sec-diagram";
        const svgEl = mountSafeSvg(sec.diagram_svg, diag, animate, "wb-sec-svg");
        if (svgEl && animate) sketchList.push(svgEl);
        body.append(diag);
      }
      const midCol = document.createElement("div");
      midCol.className = "wb-sec-mid";
      if (hasBullets) midCol.append(buildBulletList(sec.bullets));
      if (hasSummary) {
        const p = document.createElement("p");
        p.className = "wb-sec-summary";
        renderInlineWithBoldAndMath(p, sec.summary);
        midCol.append(p);
      }
      body.append(midCol);

      if (hasRightBullets || hasRightNote || sec.right_heading) {
        const divCol = document.createElement("div");
        divCol.className = "wb-sec-divider-col";
        if (sec.right_heading) {
          const sh = document.createElement("h5");
          sh.className = "wb-sub-underline";
          sh.textContent = sec.right_heading;
          divCol.append(sh);
        }
        if (hasRightBullets) divCol.append(buildBulletList(sec.right_bullets));
        if (hasRightNote) {
          const p = document.createElement("p");
          p.className = "wb-sec-paragraph";
          renderInlineWithBoldAndMath(p, sec.right_note);
          divCol.append(p);
        }
        body.append(divCol);
      }
    } else if (sec.layout === "diagram_left_values_right") {
      if (hasSvg) {
        const diag = document.createElement("div");
        diag.className = "wb-sec-diagram";
        const svgEl = mountSafeSvg(sec.diagram_svg, diag, animate, "wb-sec-svg");
        if (svgEl && animate) sketchList.push(svgEl);
        body.append(diag);
      }
      const valCol = document.createElement("div");
      valCol.className = "wb-sec-values";
      if (sec.right_heading) {
        const sh = document.createElement("h5");
        sh.className = "wb-sub-underline";
        sh.textContent = sec.right_heading;
        valCol.append(sh);
      }
      const items = hasRightBullets ? sec.right_bullets : sec.bullets;
      if (items.length) {
        const ul = document.createElement("ul");
        ul.className = "wb-value-list";
        for (const item of items) {
          const li = document.createElement("li");
          renderInlineWithBoldAndMath(li, item);
          ul.append(li);
        }
        valCol.append(ul);
      }
      if (hasRightNote) {
        const p = document.createElement("p");
        p.className = "wb-sec-paragraph";
        renderInlineWithBoldAndMath(p, sec.right_note);
        valCol.append(p);
      }
      body.append(valCol);
    } else {
      // diagram_left_note_right (default 2-col band)
      if (hasSvg) {
        const diag = document.createElement("div");
        diag.className = "wb-sec-diagram";
        const svgEl = mountSafeSvg(sec.diagram_svg, diag, animate, "wb-sec-svg");
        if (svgEl && animate) sketchList.push(svgEl);
        body.append(diag);
      }
      const noteCol = document.createElement("div");
      noteCol.className = "wb-sec-note";
      if (sec.right_heading) {
        const sh = document.createElement("h5");
        sh.className = "wb-sub-underline";
        sh.textContent = sec.right_heading;
        noteCol.append(sh);
      }
      if (hasRightNote) {
        const p = document.createElement("p");
        p.className = "wb-sec-paragraph";
        renderInlineWithBoldAndMath(p, sec.right_note);
        noteCol.append(p);
      }
      if (hasBullets) noteCol.append(buildBulletList(sec.bullets));
      if (hasRightBullets) noteCol.append(buildBulletList(sec.right_bullets));
      if (hasSummary) {
        const p = document.createElement("p");
        p.className = "wb-sec-summary";
        renderInlineWithBoldAndMath(p, sec.summary);
        noteCol.append(p);
      }
      body.append(noteCol);
    }

    secEl.append(body);
    paperEl.append(secEl);
  });

  if (!boxesPlaced && boxes.length > 0) {
    const boxRow = document.createElement("div");
    boxRow.className = "wb-boxes-footer";
    boxRow.append(buildBoxesStack(boxes));
    paperEl.append(boxRow);
  }
}

function appendLinesWithBullets(container, lines, paragraphClass) {
  let list = null;
  let paraBuf = [];
  const flushPara = () => {
    if (!paraBuf.length) return;
    const p = document.createElement("p");
    p.className = paragraphClass;
    renderInlineWithBoldAndMath(p, paraBuf.join(" "));
    container.append(p);
    paraBuf = [];
  };
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const bullet = line.match(/^[-*•]\s+(.+)$/);
    if (bullet) {
      flushPara();
      if (!list) {
        list = document.createElement("ul");
        list.className = "wb-bullet-list";
        container.append(list);
      }
      const li = document.createElement("li");
      renderInlineWithBoldAndMath(li, bullet[1]);
      list.append(li);
    } else {
      list = null;
      paraBuf.push(line);
    }
  }
  flushPara();
}

function renderLegacyNotesBlock(notesMd) {
  const container = document.createElement("div");
  container.className = "whiteboard-notes";
  if (!notesMd) return container;

  const blocks = String(notesMd).split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  for (const block of blocks) {
    if (block.startsWith("## ") || block.startsWith("### ")) {
      const lines = block.split(/\r?\n/);
      const headingText = lines[0].replace(/^#{2,3}\s+/, "").trim();
      const bodyLines = lines.slice(1);
      const step = document.createElement("div");
      step.className = "wb-step";
      const h = document.createElement("h4");
      h.className = "wb-step-heading";
      h.textContent = headingText;
      step.append(h);
      if (bodyLines.length) appendLinesWithBullets(step, bodyLines, "wb-step-body");
      container.append(step);
    } else if (/^\*\*Key takeaway:\*\*/i.test(block)) {
      const box = document.createElement("div");
      box.className = "wb-callout-box";
      const h = document.createElement("h5");
      h.className = "wb-box-heading";
      h.textContent = "Conclusion:";
      const text = document.createElement("p");
      text.className = "wb-box-body";
      renderInlineWithBoldAndMath(text, block.replace(/^\*\*Key takeaway:\*\*\s*/i, ""));
      box.append(h, text);
      container.append(box);
    } else {
      appendLinesWithBullets(container, block.split(/\r?\n/), "wb-paragraph");
    }
  }
  return container;
}

function buildEditingOverlay() {
  const overlay = document.createElement("div");
  overlay.className = "wb-editing-overlay";
  overlay.setAttribute("role", "status");
  overlay.setAttribute("aria-live", "polite");
  const badge = document.createElement("span");
  badge.className = "wb-editing-pill";
  badge.textContent = "Rewriting handwritten notes live…";
  overlay.append(badge);
  return overlay;
}

function buildSheetElement(pageData, isLatest, animate = false, sketchList = []) {
  const busy = generating || Boolean(editingPageId);
  const isEditingThis = editingPageId === pageData.id;
  const inkState = getInkState(pageData.id);
  const hasSections = Array.isArray(pageData.sections) && pageData.sections.length > 0;

  const sheet = document.createElement("article");
  sheet.className = "whiteboard-sheet" + (animate ? " is-fresh" : "") + (isEditingThis ? " is-editing" : "");
  sheet.dataset && (sheet.dataset.pageId = pageData.id);
  sheet.addEventListener("pointerdown", () => {
    activePageId = pageData.id;
  });

  // Quiet utility strip outside the cream paper margin.
  const header = document.createElement("header");
  header.className = "wb-sheet-toolbar";

  const left = document.createElement("div");
  left.className = "wb-sheet-meta";
  const pageBadge = document.createElement("span");
  pageBadge.className = "badge badge-accent";
  pageBadge.textContent = `White page ${pageData.page_index}`;

  const jumpBtn = document.createElement("button");
  jumpBtn.type = "button";
  jumpBtn.className = "btn btn-sm btn-ghost wb-source-btn";
  jumpBtn.textContent = `From PDF p.${pageData.source_page}`;
  jumpBtn.title = `Jump back to PDF page ${pageData.source_page}`;
  jumpBtn.addEventListener("click", () => {
    setViewMode("pdf");
    if (viewer.docType === "pdf") {
      void viewer.setPage(pageData.source_page);
    }
  });
  left.append(pageBadge, jumpBtn);

  const actions = document.createElement("div");
  actions.className = "wb-sheet-actions";

  const drawBtn = document.createElement("button");
  drawBtn.type = "button";
  drawBtn.className = "btn btn-sm wb-draw-btn" + (inkState.drawMode ? " active" : "");
  drawBtn.textContent = inkState.drawMode ? "Drawing…" : "Draw on note";
  drawBtn.setAttribute("aria-pressed", String(inkState.drawMode));
  drawBtn.disabled = busy;
  drawBtn.addEventListener("click", () => {
    activePageId = pageData.id;
    inkState.drawMode = !inkState.drawMode;
    drawBtn.classList?.toggle?.("active", inkState.drawMode);
    drawBtn.setAttribute("aria-pressed", String(inkState.drawMode));
    drawBtn.textContent = inkState.drawMode ? "Drawing…" : "Draw on note";
    inkState.canvas?.classList?.toggle?.("is-drawing", inkState.drawMode);
  });
  actions.append(drawBtn);

  const clearInkBtn = document.createElement("button");
  clearInkBtn.type = "button";
  clearInkBtn.className = "btn btn-sm btn-ghost wb-clear-ink-btn";
  clearInkBtn.textContent = "Clear mark";
  clearInkBtn.hidden = inkState.strokes.length === 0;
  clearInkBtn.disabled = busy;
  clearInkBtn.addEventListener("click", () => {
    inkState.strokes = [];
    redrawInkCanvas(inkState.canvas, inkState.strokes);
    clearInkBtn.hidden = true;
    void notifyLiveContext(pageData.id);
  });
  actions.append(clearInkBtn);

  const editOpen = editFormOpen.has(pageData.id) || inkState.strokes.length > 0;
  const editToggleBtn = document.createElement("button");
  editToggleBtn.type = "button";
  editToggleBtn.className = "btn btn-sm btn-ghost wb-edit-toggle-btn" + (editOpen ? " active" : "");
  editToggleBtn.textContent = "Edit note";
  editToggleBtn.disabled = busy;
  actions.append(editToggleBtn);

  if (undoSnapshots.has(pageData.id)) {
    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "btn btn-sm btn-ghost wb-undo-edit-btn";
    undoBtn.textContent = "Undo edit";
    undoBtn.disabled = busy;
    undoBtn.addEventListener("click", () => {
      void undoEdit(pageData.id);
    });
    actions.append(undoBtn);
  }

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "btn btn-sm btn-ghost-danger wb-delete-btn";
  delBtn.textContent = "Delete";
  delBtn.disabled = busy;
  delBtn.setAttribute("aria-label", `Delete white page ${pageData.page_index}`);
  delBtn.addEventListener("click", async () => {
    if (!currentDocumentId || generating || editingPageId) return;
    delBtn.disabled = true;
    try {
      await deleteWhiteboardPage(currentDocumentId, pageData.id);
      pages = pages.filter(p => p.id !== pageData.id);
      inkStates.delete(pageData.id);
      undoSnapshots.delete(pageData.id);
      editFormOpen.delete(pageData.id);
      if (activePageId === pageData.id) activePageId = pages[pages.length - 1]?.id || null;
      renderAll();
    } catch (err) {
      delBtn.disabled = false;
      emitError(`Could not delete white page: ${err.message}`);
    }
  });
  actions.append(delBtn);
  header.append(left, actions);

  // Compact inline edit bar between toolbar and notebook paper.
  const editBar = document.createElement("form");
  editBar.className = "wb-edit-bar";
  editBar.hidden = !editOpen;

  const editInput = document.createElement("input");
  editInput.type = "text";
  editInput.className = "wb-edit-input";
  editInput.placeholder = inkState.strokes.length
    ? "Tell AI how to redraw or recalculate the red-circled section (or speak live)…"
    : "Tell AI how to edit this handwritten page (e.g., redraw Section 3, use Rs = 100 kΩ)…";
  editInput.autocomplete = "off";
  editInput.disabled = busy;

  const applyEditBtn = document.createElement("button");
  applyEditBtn.type = "submit";
  applyEditBtn.className = "btn btn-sm primary wb-apply-edit-btn";
  applyEditBtn.textContent = isEditingThis ? "Drawing…" : "Apply edit";
  applyEditBtn.disabled = busy;

  editBar.addEventListener("submit", event => {
    event.preventDefault();
    const instruction = editInput.value.trim();
    if (!instruction) return;
    void editPage(pageData.id, instruction);
  });
  editBar.append(editInput, applyEditBtn);

  editToggleBtn.addEventListener("click", () => {
    activePageId = pageData.id;
    const willOpen = editBar.hidden;
    editBar.hidden = !willOpen;
    if (willOpen) editFormOpen.add(pageData.id);
    else editFormOpen.delete(pageData.id);
    editToggleBtn.classList?.toggle?.("active", willOpen);
    if (willOpen) editInput.focus?.();
  });

  // Authentic cream notebook paper surface with royal-blue ballpoint ink.
  const paper = document.createElement("div");
  paper.className = "wb-notebook-paper";

  if (pageData.has_image && pageData.image_url) {
    const titleEl = document.createElement("h3");
    titleEl.className = "wb-paper-title";
    titleEl.textContent = pageData.title || `Study notes ${pageData.page_index}`;
    paper.append(titleEl);
    const img = document.createElement("img");
    img.className = "whiteboard-img";
    img.src = pageData.image_url;
    img.alt = pageData.title || "Handwritten AI study notebook sheet";
    img.loading = "lazy";
    inkState.diagramEl = img;
    paper.append(img);
    if (pageData.notes_md) paper.append(renderLegacyNotesBlock(pageData.notes_md));
  } else if (hasSections) {
    const titleEl = document.createElement("h3");
    titleEl.className = "wb-paper-title";
    renderInlineWithBoldAndMath(titleEl, pageData.title || `Study notes ${pageData.page_index}`);
    paper.append(titleEl);
    renderNotebookSections(paper, pageData, animate, sketchList);
  } else {
    // Graceful legacy fallback inside the same cream blue-ink paper aesthetic.
    const titleEl = document.createElement("h3");
    titleEl.className = "wb-paper-title";
    renderInlineWithBoldAndMath(titleEl, pageData.title || `Study notes ${pageData.page_index}`);
    paper.append(titleEl);
    if (pageData.diagram_svg) {
      const legacyDiag = document.createElement("div");
      legacyDiag.className = "wb-sec-diagram wb-legacy-diagram";
      const svgEl = mountSafeSvg(pageData.diagram_svg, legacyDiag, animate);
      if (svgEl) {
        if (animate) sketchList.push(svgEl);
        paper.append(legacyDiag);
      }
    }
    if (pageData.notes_md) {
      paper.append(renderLegacyNotesBlock(pageData.notes_md));
    }
  }

  attachPaperInk(paper, pageData, { clearInkBtn, editBar, editToggleBtn });
  if (isEditingThis) paper.append(buildEditingOverlay());

  sheet.append(header, editBar, paper);

  if (isLatest) {
    const footer = document.createElement("form");
    footer.className = "wb-continue-bar";

    const followInput = document.createElement("input");
    followInput.type = "text";
    followInput.className = "wb-continue-input";
    followInput.placeholder = "Need another page below? Ask what to work through next (optional)…";
    followInput.autocomplete = "off";
    followInput.disabled = busy;

    const nextBtn = document.createElement("button");
    nextBtn.type = "submit";
    nextBtn.className = "btn btn-sm primary wb-continue-btn";
    nextBtn.textContent = "+ Explain deeper on next page";
    nextBtn.disabled = busy;

    footer.addEventListener("submit", event => {
      event.preventDefault();
      const followUp = followInput.value.trim();
      void explainDeeply({
        sourcePage: pageData.source_page,
        question: followUp,
        continueFromPageId: pageData.id,
      });
    });

    footer.append(followInput, nextBtn);
    sheet.append(footer);
  }

  return sheet;
}

function buildSkeletonElement(nextIndex) {
  const card = document.createElement("article");
  card.className = "whiteboard-sheet is-loading";
  card.setAttribute("aria-busy", "true");

  const paper = document.createElement("div");
  paper.className = "wb-notebook-paper wb-loading-paper";

  const badge = document.createElement("span");
  badge.className = "wb-loading-title";
  badge.textContent = `Writing handwritten study sheet ${nextIndex}…`;

  const hint = document.createElement("p");
  hint.className = "wb-loading-label";
  hint.textContent = "Sketching blue-ink diagrams, worked steps, and conclusion boxes…";

  const box = document.createElement("div");
  box.className = "wb-loading-box";

  const lines = document.createElement("div");
  lines.className = "wb-loading-lines";
  for (let i = 0; i < 4; i++) {
    const bar = document.createElement("div");
    bar.className = "wb-loading-bar";
    lines.append(bar);
  }

  paper.append(badge, hint, box, lines);
  card.append(paper);
  return card;
}

function renderAll(freshPageId = null) {
  disconnectObservers();
  updateCountBadge();
  if (!wbStack) return;
  if (wbEmpty) wbEmpty.hidden = pages.length > 0 || generating;
  if (!pages.length) {
    wbStack.replaceChildren();
    return;
  }
  const sketchList = [];
  const nodes = pages.map((p, idx) =>
    buildSheetElement(p, idx === pages.length - 1, p.id === freshPageId, sketchList),
  );
  wbStack.replaceChildren(...nodes);
  sketchList.forEach((svgEl, idx) => {
    animateSvgSketch(svgEl, idx * 280);
  });
}

async function loadDocument(documentId) {
  const seq = ++loadSeq;
  currentDocumentId = documentId || null;
  pages = [];
  generating = false;
  editingPageId = null;
  activePageId = null;
  savedPdfScrollTop = 0;
  inkStates.clear();
  undoSnapshots.clear();
  editFormOpen.clear();
  if (modeWbBtn) modeWbBtn.disabled = !currentDocumentId;
  setViewMode("pdf");
  renderAll();
  if (!currentDocumentId) return [];
  const loaded = await listWhiteboardPages(currentDocumentId);
  if (seq !== loadSeq || currentDocumentId !== documentId) return [];
  pages = loaded;
  activePageId = pages[pages.length - 1]?.id || null;
  renderAll();
  return pages;
}

function clearDocument() {
  loadSeq++;
  currentDocumentId = null;
  pages = [];
  generating = false;
  editingPageId = null;
  activePageId = null;
  savedPdfScrollTop = 0;
  inkStates.clear();
  undoSnapshots.clear();
  editFormOpen.clear();
  if (modeWbBtn) modeWbBtn.disabled = true;
  setViewMode("pdf");
  renderAll();
}

async function explainDeeply({
  sourcePage = viewer.currentPage || 1,
  mark = null,
  selection = "",
  question = "",
  continueFromPageId = null,
} = {}) {
  const docId = currentDocumentId || viewer.documentId;
  if (!docId || generating || editingPageId) return null;
  currentDocumentId = docId;

  let cropBase64 = null;
  let cropMime = "image/jpeg";
  try {
    if (mark?.bounds) {
      const part = watcher.imageForBounds(mark.bounds, mark.page || sourcePage);
      cropBase64 = part?.inlineData?.data || null;
      cropMime = part?.inlineData?.mimeType || "image/jpeg";
    } else if (!continueFromPageId && viewer.pageReady) {
      const part = watcher.imageForBounds({ x0: 0, y0: 0, x1: 1, y1: 1 }, sourcePage);
      cropBase64 = part?.inlineData?.data || null;
      cropMime = part?.inlineData?.mimeType || "image/jpeg";
    }
  } catch (_) {
    cropBase64 = null;
  }

  const seq = loadSeq;
  generating = true;
  setViewMode("whiteboard");
  renderAll();

  const skeleton = buildSkeletonElement(pages.length + 1);
  wbStack?.append(skeleton);
  if (wbWorkspace) wbWorkspace.scrollTop = wbWorkspace.scrollHeight;

  try {
    const created = await requestExplainDeeply(docId, {
      source_page: mark?.page || sourcePage || 1,
      mark_text: mark?.text || "",
      selection: selection || "",
      question: question || "",
      crop_base64: cropBase64,
      crop_mime: cropMime,
      continue_from_page_id: continueFromPageId || null,
    });
    if (seq !== loadSeq || currentDocumentId !== docId) return null;
    pages.push(created);
    activePageId = created.id;
    generating = false;
    renderAll(created.id);
    if (wbWorkspace) wbWorkspace.scrollTop = wbWorkspace.scrollHeight;
    return created;
  } catch (err) {
    if (seq === loadSeq && currentDocumentId === docId) {
      generating = false;
      renderAll();
      emitError(`Deep explanation failed: ${err.message}`);
    }
    return null;
  }
}

async function editPage(pageId, instruction) {
  const docId = currentDocumentId || viewer.documentId;
  const trimmed = String(instruction || "").trim();
  if (!docId || !pageId || !trimmed || generating || editingPageId) return null;
  const idx = pages.findIndex(p => p.id === pageId);
  if (idx === -1) return null;

  currentDocumentId = docId;
  const prior = pages[idx];
  const prevUndo = undoSnapshots.get(pageId) || null;
  const hadPrevUndo = undoSnapshots.has(pageId);

  const targetSection = detectMarkedSection(pageId);
  const annotatedPart = await captureAnnotatedDiagram(pageId, targetSection);
  const seq = loadSeq;
  editingPageId = pageId;
  activePageId = pageId;
  setViewMode("whiteboard");
  renderAll();

  try {
    const payload = {
      instruction: trimmed,
      annotated_image_base64: annotatedPart?.inlineData?.data || null,
      annotated_image_mime: annotatedPart?.inlineData?.mimeType || "image/png",
    };
    if (targetSection !== null) payload.target_section = targetSection;

    const updated = await requestEditWhiteboardPage(docId, pageId, payload);
    if (seq !== loadSeq || currentDocumentId !== docId) return null;

    undoSnapshots.set(pageId, {
      title: prior.title,
      notes_md: prior.notes_md,
      diagram_svg: prior.diagram_svg,
      sections: Array.isArray(prior.sections) ? prior.sections : [],
      boxes: Array.isArray(prior.boxes) ? prior.boxes : [],
      has_image: prior.has_image,
      image_url: prior.image_url,
    });
    const currentIdx = pages.findIndex(p => p.id === pageId);
    if (currentIdx !== -1) pages[currentIdx] = updated;
    const inkState = getInkState(pageId);
    inkState.strokes = [];
    inkState.drawMode = false;
    editFormOpen.delete(pageId);
    editingPageId = null;
    renderAll(updated.id);
    wbStack?.querySelector?.(`[data-page-id="${pageId}"]`)?.scrollIntoView?.({
      behavior: "smooth",
      block: "nearest",
    });
    return updated;
  } catch (err) {
    if (seq === loadSeq && currentDocumentId === docId) {
      if (hadPrevUndo) undoSnapshots.set(pageId, prevUndo);
      else undoSnapshots.delete(pageId);
      editingPageId = null;
      renderAll();
      emitError(`Could not edit white page: ${err.message}`);
    }
    return null;
  }
}

async function undoEdit(pageId) {
  const docId = currentDocumentId || viewer.documentId;
  const snap = undoSnapshots.get(pageId);
  const idx = pages.findIndex(p => p.id === pageId);
  if (!docId || !snap || idx === -1 || generating || editingPageId) return null;

  const seq = loadSeq;
  undoSnapshots.delete(pageId);
  if (!snap.has_image) {
    editingPageId = pageId;
    renderAll();
    try {
      const restorePayload = {
        restore_title: snap.title,
        restore_notes_md: snap.notes_md,
        restore_diagram_svg: snap.diagram_svg,
      };
      if (Array.isArray(snap.sections) && snap.sections.length) {
        restorePayload.restore_sections_json = JSON.stringify({
          sections: snap.sections,
          boxes: Array.isArray(snap.boxes) ? snap.boxes : [],
        });
      }
      const restored = await requestEditWhiteboardPage(docId, pageId, restorePayload);
      if (seq !== loadSeq || currentDocumentId !== docId) return null;
      const curIdx = pages.findIndex(p => p.id === pageId);
      if (curIdx !== -1) pages[curIdx] = restored;
      editingPageId = null;
      renderAll();
      return restored;
    } catch (err) {
      if (seq === loadSeq && currentDocumentId === docId) {
        undoSnapshots.set(pageId, snap);
        editingPageId = null;
        renderAll();
        emitError(`Could not undo white page edit: ${err.message}`);
      }
      return null;
    }
  }

  pages[idx] = { ...pages[idx], ...snap };
  renderAll();
  return pages[idx];
}

async function handleLiveToolCall(args = {}) {
  const mode = args?.mode === "new_page" ? "new_page" : "edit_current";
  const instruction = String(args?.instruction || "").trim();
  const docId = currentDocumentId || viewer.documentId;
  if (!instruction) {
    return { status: "error", message: "No drawing instruction was provided." };
  }
  if (!docId) {
    return { status: "error", message: "No document is open in the workspace yet." };
  }
  if (generating || editingPageId) {
    return { status: "busy", message: "The whiteboard is currently writing another update. Please try again in a moment." };
  }

  if (mode === "edit_current" && pages.length > 0) {
    const target = resolveActivePage();
    const updated = await editPage(target.id, instruction);
    if (!updated) {
      return { status: "error", message: "Could not edit the active white page right now." };
    }
    return {
      status: "updated",
      page_index: updated.page_index,
      title: updated.title,
      notes_summary: (updated.notes_md || "").slice(0, 600),
    };
  }

  const latest = pages[pages.length - 1] || null;
  const pdfSnap = !latest ? (watcher.contextSnapshot?.() || {}) : {};
  const created = await explainDeeply({
    sourcePage: latest ? latest.source_page : (pdfSnap.mark?.page || viewer.currentPage || 1),
    mark: latest ? null : (pdfSnap.mark || null),
    selection: latest ? "" : (pdfSnap.selection || ""),
    question: instruction,
    continueFromPageId: latest ? latest.id : null,
  });
  if (!created) {
    return { status: "error", message: "Could not create a new white page right now." };
  }
  return {
    status: "created",
    page_index: created.page_index,
    title: created.title,
    notes_summary: (created.notes_md || "").slice(0, 600),
  };
}

modePdfBtn?.addEventListener("click", () => setViewMode("pdf"));
modeWbBtn?.addEventListener("click", () => setViewMode("whiteboard"));
wbBackPdfBtn?.addEventListener("click", () => setViewMode("pdf"));

export const whiteboard = {
  get viewMode() { return viewMode; },
  get pages() { return pages; },
  get activePageId() { return resolveActivePage()?.id || null; },
  get isGenerating() { return generating || Boolean(editingPageId); },
  get onContextChange() { return contextChangeCallback; },
  set onContextChange(fn) { contextChangeCallback = typeof fn === "function" ? fn : null; },
  setViewMode,
  loadDocument,
  clearDocument,
  explainDeeply,
  editPage,
  undoEdit,
  handleLiveToolCall,
  getLiveContextParts,
  hasActiveInk: () => Boolean(inkStates.get(resolveActivePage()?.id)?.strokes?.length),
};
