// PDF.js 4.10.38 & image reader with aligned text layer, normalized ink, zoom, and mark cropping.
import {
  EXPLAIN_HIDE_MS,
  HIGHLIGHTER_EXPLAIN_IDLE_MS,
  MARK_GAP_CSS_PX,
  MARK_JPEG_QUALITY,
  MARK_MIN_EXTENT_CSS_PX,
  MARK_PADDING_CSS_PX,
  MAX_MARK_CROP_SIDE,
  MAX_RASTER_PIXELS,
  MAX_RASTER_SIDE,
  MAX_ZOOM,
  MIN_ZOOM,
  PEN_EXPLAIN_IDLE_MS,
  RASTER_IDLE_MS,
  SELECTION_DEDUPE_MS,
} from "./config.js";
import {
  clampZoom,
  clusterLastStroke,
  computeRasterSize,
  matchSampleSteps,
  padAndClampCropRect,
} from "./marks.js";

let pdfjsPromise = null;

async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("../vendor/pdfjs/pdf.min.mjs").then((mod) => {
      mod.GlobalWorkerOptions.workerSrc = new URL(
        "../vendor/pdfjs/pdf.worker.min.mjs",
        import.meta.url,
      ).href;
      return mod;
    });
  }
  return pdfjsPromise;
}

export class DocumentReader {
  constructor(els, callbacks = {}) {
    this.els = els;
    this.cb = callbacks;

    this.pdfDoc = null;
    this.imageEl = null;
    this.docMeta = null;
    this.currentPage = 1;
    this.baseWidth = 612;
    this.baseHeight = 792;
    this.zoom = 1.0;
    this.tool = "select";
    this.renderToken = 0;
    this.activeRenderTask = null;
    this.sharpenTimer = null;

    // Ink & pointer tracking
    this.strokes = [];
    this.activeStroke = null;
    this.activePointerId = null;
    this.explainTimer = null;
    this.explainHideTimer = null;
    this.selectionTimer = null;
    this.lastSentSelection = "";

    // Pinch zoom tracking
    this.pinchDistance = null;
    this.pinchStartZoom = 1.0;

    this._bindEvents();
  }

  _bindEvents() {
    const scroll = this.els.scroll;
    const ink = this.els.inkCanvas;

    // Cursor-anchored Ctrl/Cmd + wheel zoom
    scroll.addEventListener(
      "wheel",
      (evt) => {
        if (!(evt.ctrlKey || evt.metaKey) || !this.docMeta) return;
        evt.preventDefault();
        const factor = evt.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.setZoom(this.zoom * factor, { clientX: evt.clientX, clientY: evt.clientY });
      },
      { passive: false },
    );

    // Pinch zoom
    scroll.addEventListener("touchstart", (evt) => {
      if (evt.touches.length === 2 && this.docMeta) {
        const dx = evt.touches[0].clientX - evt.touches[1].clientX;
        const dy = evt.touches[0].clientY - evt.touches[1].clientY;
        this.pinchDistance = Math.hypot(dx, dy);
        this.pinchStartZoom = this.zoom;
      }
    });
    scroll.addEventListener(
      "touchmove",
      (evt) => {
        if (evt.touches.length === 2 && this.pinchDistance && this.docMeta) {
          evt.preventDefault();
          const dx = evt.touches[0].clientX - evt.touches[1].clientX;
          const dy = evt.touches[0].clientY - evt.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          const midX = (evt.touches[0].clientX + evt.touches[1].clientX) / 2;
          const midY = (evt.touches[0].clientY + evt.touches[1].clientY) / 2;
          this.setZoom((this.pinchStartZoom * dist) / this.pinchDistance, {
            clientX: midX,
            clientY: midY,
          });
        }
      },
      { passive: false },
    );
    scroll.addEventListener("touchend", () => {
      this.pinchDistance = null;
    });

    // Primary-pointer ink capture
    ink.addEventListener("pointerdown", (evt) => {
      if (this.tool === "select" || !this.docMeta || !evt.isPrimary) return;
      if (evt.pointerType === "mouse" && evt.button !== 0) return;
      evt.preventDefault();
      this._clearExplainTimers();
      this.cb.onExplainPrompt?.(null);

      try {
        ink.setPointerCapture(evt.pointerId);
      } catch {
        // ignore if unsupported
      }
      this.activePointerId = evt.pointerId;
      const pt = this._clientToNorm(evt.clientX, evt.clientY);
      this.activeStroke = {
        tool: this.tool,
        color: this.tool === "highlighter" ? "rgba(246, 201, 69, 0.38)" : "#135d52",
        widthNorm: this.tool === "highlighter" ? 0.024 : 0.0042,
        points: [pt],
      };
      this._redrawInk();
    });

    ink.addEventListener("pointermove", (evt) => {
      if (!this.activeStroke || evt.pointerId !== this.activePointerId) return;
      evt.preventDefault();
      const pt = this._clientToNorm(evt.clientX, evt.clientY);
      this.activeStroke.points.push(pt);
      this._redrawInk();
    });

    const finishStroke = (evt) => {
      if (!this.activeStroke || evt.pointerId !== this.activePointerId) return;
      const stroke = this.activeStroke;
      this.activeStroke = null;
      this.activePointerId = null;
      try {
        if (ink.hasPointerCapture(evt.pointerId)) {
          ink.releasePointerCapture(evt.pointerId);
        }
      } catch {
        // ignore
      }
      const { cssWidth, cssHeight } = this.getDisplaySize();
      const testCluster = clusterLastStroke([stroke], cssWidth, cssHeight, {
        gapPx: MARK_GAP_CSS_PX,
        minExtentPx: MARK_MIN_EXTENT_CSS_PX,
      });
      // Ignore simple taps below minimum extent
      if (!testCluster || !testCluster.valid) {
        this._redrawInk();
        return;
      }
      this.strokes.push(stroke);
      this._redrawInk();
      const mark = this._computeActiveMark();
      if (mark) {
        this.cb.onMarkChanged?.(mark);
        this._scheduleExplainPrompt(stroke.tool, mark);
      }
    };

    ink.addEventListener("pointerup", finishStroke);
    ink.addEventListener("lostpointercapture", () => {
      if (this.activeStroke) {
        this.activeStroke = null;
        this.activePointerId = null;
        this._redrawInk();
      }
    });
    ink.addEventListener("pointercancel", () => {
      if (this.activeStroke) {
        this.activeStroke = null;
        this.activePointerId = null;
        this._redrawInk();
      }
    });

    // Deduplicated text selection listener (~80 ms)
    document.addEventListener("selectionchange", () => {
      if (!this.docMeta) return;
      clearTimeout(this.selectionTimer);
      this.selectionTimer = setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const text = sel.toString().trim();
        const anchorNode = sel.anchorNode;
        if (!anchorNode || !this.els.textLayer.contains(anchorNode)) {
          return;
        }
        if (text !== this.lastSentSelection) {
          this.lastSentSelection = text;
          this.cb.onSelectionChanged?.(text);
        }
      }, SELECTION_DEDUPE_MS);
    });
  }

  _clearExplainTimers() {
    clearTimeout(this.explainTimer);
    clearTimeout(this.explainHideTimer);
    this.explainTimer = null;
    this.explainHideTimer = null;
  }

  _scheduleExplainPrompt(tool, mark) {
    this._clearExplainTimers();
    const idleMs = tool === "highlighter" ? HIGHLIGHTER_EXPLAIN_IDLE_MS : PEN_EXPLAIN_IDLE_MS;
    this.explainTimer = setTimeout(() => {
      this.cb.onExplainPrompt?.(mark);
      this.explainHideTimer = setTimeout(() => {
        this.cb.onExplainPrompt?.(null);
      }, EXPLAIN_HIDE_MS);
    }, idleMs);
  }

  _clientToNorm(clientX, clientY) {
    const rect = this.els.stage.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  }

  getDisplaySize() {
    const fitWidth = Math.max(240, this.els.scroll.clientWidth - 32);
    const scale = (fitWidth / this.baseWidth) * this.zoom;
    return {
      cssWidth: Math.round(this.baseWidth * scale),
      cssHeight: Math.round(this.baseHeight * scale),
      scale,
    };
  }

  setTool(tool) {
    this.tool = tool;
    this.els.stage.dataset.tool = tool;
    if (tool !== "select") {
      this._clearExplainTimers();
    }
  }

  async openDocument(docMeta, fileUrl) {
    this.close();
    this.docMeta = docMeta;
    this.currentPage = 1;
    this.zoom = 1.0;
    this.lastSentSelection = "";

    const token = ++this.renderToken;
    this.els.empty.hidden = true;
    this.els.stage.hidden = false;

    if (docMeta.doc_type === "pdf") {
      const pdfjs = await loadPdfjs();
      if (token !== this.renderToken) return false;
      const loadingTask = pdfjs.getDocument({ url: fileUrl, withCredentials: true });
      const pdf = await loadingTask.promise;
      if (token !== this.renderToken) {
        pdf.destroy().catch(() => {});
        return false;
      }
      this.pdfDoc = pdf;
      await this.renderPage(1);
      return true;
    }

    // Image document
    const img = new Image();
    img.crossOrigin = "same-origin";
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error("Could not load image document."));
      img.src = fileUrl;
    });
    if (token !== this.renderToken) return false;
    this.imageEl = img;
    this.baseWidth = img.naturalWidth || 800;
    this.baseHeight = img.naturalHeight || 600;
    await this.renderPage(1);
    return true;
  }

  async renderPage(pageNum) {
    if (!this.docMeta) return false;
    const clamped = Math.max(1, Math.min(this.docMeta.page_count, pageNum));
    this.currentPage = clamped;
    this.strokes = [];
    this.activeStroke = null;
    this.lastSentSelection = "";
    this._clearExplainTimers();
    this.cb.onExplainPrompt?.(null);
    this.cb.onMarkChanged?.(null);
    this.cb.onSelectionChanged?.("");
    this.cb.onPageReadyChanged?.(false, clamped);

    if (this.activeRenderTask) {
      try {
        this.activeRenderTask.cancel();
      } catch {
        // ignore
      }
      this.activeRenderTask = null;
    }

    const token = ++this.renderToken;

    if (this.pdfDoc) {
      const page = await this.pdfDoc.getPage(clamped);
      if (token !== this.renderToken) return false;
      const vp1 = page.getViewport({ scale: 1 });
      this.baseWidth = vp1.width;
      this.baseHeight = vp1.height;
      this._layoutStage();
      await this._renderPdfRasterAndText(page, token);
      if (token !== this.renderToken) return false;
    } else if (this.imageEl) {
      this._layoutStage();
      this._renderImageRaster();
      this.els.textLayer.innerHTML = "";
    }

    this._renderSampleOverlay(clamped);
    this._redrawInk();
    this.cb.onPageReadyChanged?.(true, clamped);
    return true;
  }

  _layoutStage() {
    const { cssWidth, cssHeight } = this.getDisplaySize();
    this.els.stage.style.width = `${cssWidth}px`;
    this.els.stage.style.height = `${cssHeight}px`;
    this.els.inkCanvas.width = cssWidth;
    this.els.inkCanvas.height = cssHeight;
  }

  async _renderPdfRasterAndText(page, token) {
    const { cssWidth, cssHeight, scale } = this.getDisplaySize();
    const { width, height } = computeRasterSize(cssWidth, cssHeight, window.devicePixelRatio || 1, {
      maxSide: MAX_RASTER_SIDE,
      maxPixels: MAX_RASTER_PIXELS,
    });

    const canvas = this.els.rasterCanvas;
    canvas.width = width;
    canvas.height = height;
    const renderScale = (width / this.baseWidth);
    const viewport = page.getViewport({ scale: renderScale });
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    const task = page.render({ canvasContext: ctx, viewport });
    this.activeRenderTask = task;
    try {
      await task.promise;
    } catch (err) {
      if (err?.name === "RenderingCancelledException") return;
      throw err;
    } finally {
      if (this.activeRenderTask === task) this.activeRenderTask = null;
    }
    if (token !== this.renderToken) return;

    // Text layer aligned precisely to CSS display viewport
    const pdfjs = await loadPdfjs();
    if (token !== this.renderToken) return;
    const textLayerEl = this.els.textLayer;
    textLayerEl.innerHTML = "";
    textLayerEl.style.setProperty("--scale-factor", String(scale));
    const cssViewport = page.getViewport({ scale });
    const textContent = await page.getTextContent();
    if (token !== this.renderToken) return;

    if (typeof pdfjs.TextLayer === "function") {
      const tl = new pdfjs.TextLayer({
        textContentSource: textContent,
        container: textLayerEl,
        viewport: cssViewport,
      });
      await tl.render();
    }
  }

  _renderImageRaster() {
    if (!this.imageEl) return;
    const { cssWidth, cssHeight } = this.getDisplaySize();
    const { width, height } = computeRasterSize(cssWidth, cssHeight, window.devicePixelRatio || 1, {
      maxSide: MAX_RASTER_SIDE,
      maxPixels: MAX_RASTER_PIXELS,
      nativeWidth: this.imageEl.naturalWidth || Infinity,
      nativeHeight: this.imageEl.naturalHeight || Infinity,
    });
    const canvas = this.els.rasterCanvas;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(this.imageEl, 0, 0, width, height);
  }

  _renderSampleOverlay(pageNum) {
    const layer = this.els.sampleLayer;
    layer.innerHTML = "";
    const items = (this.docMeta?.sample_index || []).filter((s) => s.page === pageNum);
    for (const step of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sample-step-btn";
      btn.dataset.stepId = step.step_id;
      btn.setAttribute("aria-label", `${step.title}: ${step.excerpt}`);
      btn.title = `${step.label}: Click or press Enter/Space to focus`;
      btn.style.left = `${step.bounds.x * 100}%`;
      btn.style.top = `${step.bounds.y * 100}%`;
      btn.style.width = `${step.bounds.width * 100}%`;
      btn.style.height = `${step.bounds.height * 100}%`;
      btn.addEventListener("click", () => {
        this.highlightSampleStep(step.step_id);
        this.cb.onSampleStepSelected?.(step);
      });
      layer.appendChild(btn);
    }
  }

  highlightSampleStep(stepId) {
    const buttons = this.els.sampleLayer.querySelectorAll(".sample-step-btn");
    let matched = null;
    for (const b of buttons) {
      const isMatch = b.dataset.stepId === stepId;
      b.classList.toggle("is-active", isMatch);
      if (isMatch) matched = b;
    }
    if (matched) {
      matched.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }

  setZoom(nextZoom, anchor) {
    if (!this.docMeta) return;
    const prevZoom = this.zoom;
    const clamped = clampZoom(nextZoom, MIN_ZOOM, MAX_ZOOM);
    if (Math.abs(clamped - prevZoom) < 0.001) return;

    const scroll = this.els.scroll;
    const rect = this.els.stage.getBoundingClientRect();
    let ratioX = 0.5;
    let ratioY = 0;
    if (anchor && rect.width > 0 && rect.height > 0) {
      ratioX = Math.max(0, Math.min(1, (anchor.clientX - rect.left) / rect.width));
      ratioY = Math.max(0, Math.min(1, (anchor.clientY - rect.top) / rect.height));
    }

    this.zoom = clamped;
    this._layoutStage();
    this._redrawInk();
    this.cb.onZoomChanged?.(clamped);

    if (anchor) {
      const newRect = this.els.stage.getBoundingClientRect();
      scroll.scrollLeft += newRect.left + ratioX * newRect.width - anchor.clientX;
      scroll.scrollTop += newRect.top + ratioY * newRect.height - anchor.clientY;
    }

    clearTimeout(this.sharpenTimer);
    const token = this.renderToken;
    this.sharpenTimer = setTimeout(async () => {
      if (token !== this.renderToken || !this.docMeta) return;
      if (this.pdfDoc) {
        const page = await this.pdfDoc.getPage(this.currentPage);
        if (token === this.renderToken) {
          await this._renderPdfRasterAndText(page, token);
        }
      } else if (this.imageEl) {
        this._renderImageRaster();
      }
    }, RASTER_IDLE_MS);
  }

  _redrawInk() {
    const canvas = this.els.inkCanvas;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const drawStroke = (s) => {
      if (!s.points?.length) return;
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = s.color || "#135d52";
      ctx.lineWidth = Math.max(1.5, (s.widthNorm || 0.004) * w);
      ctx.beginPath();
      ctx.moveTo(s.points[0].x * w, s.points[0].y * h);
      for (let i = 1; i < s.points.length; i += 1) {
        ctx.lineTo(s.points[i].x * w, s.points[i].y * h);
      }
      ctx.stroke();
      ctx.restore();
    };

    for (const s of this.strokes) drawStroke(s);
    if (this.activeStroke) drawStroke(this.activeStroke);
  }

  _extractTextInBounds(boundsPx) {
    const stageRect = this.els.stage.getBoundingClientRect();
    const spans = this.els.textLayer.querySelectorAll("span");
    const parts = [];
    for (const span of spans) {
      const r = span.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const sx = r.left - stageRect.left;
      const sy = r.top - stageRect.top;
      const overlaps =
        sx < boundsPx.x + boundsPx.width &&
        sx + r.width > boundsPx.x &&
        sy < boundsPx.y + boundsPx.height &&
        sy + r.height > boundsPx.y;
      if (overlaps) {
        const t = span.textContent?.trim();
        if (t) parts.push(t);
      }
    }
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }

  _captureCropJpeg(boundsPx) {
    const { cssWidth, cssHeight } = this.getDisplaySize();
    const crop = padAndClampCropRect(boundsPx, cssWidth, cssHeight, {
      paddingPx: MARK_PADDING_CSS_PX,
      maxSide: MAX_MARK_CROP_SIDE,
    });
    const out = document.createElement("canvas");
    out.width = crop.outWidth;
    out.height = crop.outHeight;
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);

    // Draw raster document portion
    const rCanvas = this.els.rasterCanvas;
    const rScaleX = rCanvas.width / cssWidth;
    const rScaleY = rCanvas.height / cssHeight;
    ctx.drawImage(
      rCanvas,
      crop.x * rScaleX,
      crop.y * rScaleY,
      crop.width * rScaleX,
      crop.height * rScaleY,
      0,
      0,
      out.width,
      out.height,
    );

    // Composite ink portion
    const iCanvas = this.els.inkCanvas;
    const iScaleX = iCanvas.width / cssWidth;
    const iScaleY = iCanvas.height / cssHeight;
    ctx.drawImage(
      iCanvas,
      crop.x * iScaleX,
      crop.y * iScaleY,
      crop.width * iScaleX,
      crop.height * iScaleY,
      0,
      0,
      out.width,
      out.height,
    );

    const dataUrl = out.toDataURL("image/jpeg", MARK_JPEG_QUALITY);
    return {
      cropDataUrl: dataUrl,
      cropBase64: dataUrl.split(",", 2)[1] || "",
    };
  }

  captureFullPageBase64() {
    if (!this.docMeta) return "";
    const { cssWidth, cssHeight } = this.getDisplaySize();
    const scale = Math.min(1, 1280 / Math.max(cssWidth, cssHeight));
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(cssWidth * scale));
    out.height = Math.max(1, Math.round(cssHeight * scale));
    const ctx = out.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(this.els.rasterCanvas, 0, 0, out.width, out.height);
    ctx.drawImage(this.els.inkCanvas, 0, 0, out.width, out.height);
    const dataUrl = out.toDataURL("image/jpeg", 0.78);
    return dataUrl.split(",", 2)[1] || "";
  }

  _computeActiveMark() {
    if (!this.strokes.length) return null;
    const { cssWidth, cssHeight } = this.getDisplaySize();
    const cluster = clusterLastStroke(this.strokes, cssWidth, cssHeight, {
      gapPx: MARK_GAP_CSS_PX,
      minExtentPx: MARK_MIN_EXTENT_CSS_PX,
    });
    if (!cluster || !cluster.valid) return null;
    const text = this._extractTextInBounds(cluster.boundsPx);
    const { cropDataUrl, cropBase64 } = this._captureCropJpeg(cluster.boundsPx);
    const matchedSteps = this.docMeta?.is_sample
      ? matchSampleSteps(this.docMeta.sample_index, this.currentPage, cluster.boundsNorm)
      : [];
    return {
      tool: cluster.tool,
      boundsPx: cluster.boundsPx,
      boundsNorm: cluster.boundsNorm,
      text,
      cropDataUrl,
      cropBase64,
      matchedSteps,
      page: this.currentPage,
    };
  }

  undoLastStroke() {
    if (!this.strokes.length) return null;
    this.strokes.pop();
    this._clearExplainTimers();
    this.cb.onExplainPrompt?.(null);
    this._redrawInk();
    const updated = this._computeActiveMark();
    this.cb.onMarkChanged?.(updated);
    return updated;
  }

  close() {
    this.renderToken += 1;
    clearTimeout(this.sharpenTimer);
    clearTimeout(this.selectionTimer);
    this._clearExplainTimers();
    if (this.activeRenderTask) {
      try {
        this.activeRenderTask.cancel();
      } catch {
        // ignore
      }
      this.activeRenderTask = null;
    }
    if (this.pdfDoc) {
      try {
        this.pdfDoc.destroy().catch(() => {});
      } catch {
        // ignore
      }
      this.pdfDoc = null;
    }
    this.imageEl = null;
    this.docMeta = null;
    this.strokes = [];
    this.activeStroke = null;
    this.els.textLayer.innerHTML = "";
    this.els.sampleLayer.innerHTML = "";
    this.els.stage.hidden = true;
    this.els.empty.hidden = false;
    this.cb.onExplainPrompt?.(null);
    this.cb.onMarkChanged?.(null);
    this.cb.onPageReadyChanged?.(false, 1);
  }
}
