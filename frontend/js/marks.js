// Pure geometry helpers for normalized strokes, clustering, bounds, and sample matching.
// Works identically in browsers and Node unit tests.

export const DEFAULT_CLUSTER_GAP_PX = 60;
export const DEFAULT_MIN_EXTENT_PX = 20;
export const DEFAULT_CROP_PADDING_PX = 25;
export const DEFAULT_MAX_CROP_SIDE = 1600;

export function strokeBoundsPx(stroke, pageWidth, pageHeight) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of stroke.points || []) {
    const x = pt.x * pageWidth;
    const y = pt.y * pageHeight;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return { x: minX, y: minY, width: Math.max(0, maxX - minX), height: Math.max(0, maxY - minY) };
}

export function rectGapPx(a, b) {
  const dx = Math.max(0, a.x - (b.x + b.width), b.x - (a.x + a.width));
  const dy = Math.max(0, a.y - (b.y + b.height), b.y - (a.y + a.height));
  return Math.hypot(dx, dy);
}

export function mergeRects(rects) {
  if (!rects.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

/**
 * Cluster the last stroke with all transitively nearby strokes (within gapPx).
 * Returns { indices, boundsPx, boundsNorm, tool, valid } or null if empty.
 */
export function clusterLastStroke(
  strokes,
  pageWidth,
  pageHeight,
  { gapPx = DEFAULT_CLUSTER_GAP_PX, minExtentPx = DEFAULT_MIN_EXTENT_PX } = {},
) {
  if (!Array.isArray(strokes) || strokes.length === 0 || pageWidth <= 0 || pageHeight <= 0) {
    return null;
  }
  const boxes = strokes.map((s) => strokeBoundsPx(s, pageWidth, pageHeight));
  const seed = strokes.length - 1;
  const visited = new Set([seed]);
  const queue = [seed];

  while (queue.length > 0) {
    const idx = queue.shift();
    for (let j = 0; j < boxes.length; j += 1) {
      if (visited.has(j)) continue;
      if (rectGapPx(boxes[idx], boxes[j]) <= gapPx) {
        visited.add(j);
        queue.push(j);
      }
    }
  }

  const indices = Array.from(visited).sort((a, b) => a - b);
  const boundsPx = mergeRects(indices.map((i) => boxes[i]));
  const maxDim = Math.max(boundsPx.width, boundsPx.height);
  const valid = maxDim >= minExtentPx;

  return {
    indices,
    tool: strokes[seed].tool || "pen",
    boundsPx,
    boundsNorm: {
      x: boundsPx.x / pageWidth,
      y: boundsPx.y / pageHeight,
      width: boundsPx.width / pageWidth,
      height: boundsPx.height / pageHeight,
    },
    valid,
  };
}

export function padAndClampCropRect(
  boundsPx,
  pageWidth,
  pageHeight,
  { paddingPx = DEFAULT_CROP_PADDING_PX, maxSide = DEFAULT_MAX_CROP_SIDE } = {},
) {
  const x = Math.max(0, boundsPx.x - paddingPx);
  const y = Math.max(0, boundsPx.y - paddingPx);
  const x2 = Math.min(pageWidth, boundsPx.x + boundsPx.width + paddingPx);
  const y2 = Math.min(pageHeight, boundsPx.y + boundsPx.height + paddingPx);
  const width = Math.max(1, x2 - x);
  const height = Math.max(1, y2 - y);
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    x,
    y,
    width,
    height,
    outWidth: Math.max(1, Math.round(width * scale)),
    outHeight: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

export function rectOverlapsNorm(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/** Match unpadded normalized mark bounds to indexed sample steps on a given page. */
export function matchSampleSteps(sampleIndex, pageNum, boundsNorm) {
  if (!Array.isArray(sampleIndex) || !boundsNorm) return [];
  return sampleIndex.filter(
    (step) => step.page === pageNum && step.bounds && rectOverlapsNorm(boundsNorm, step.bounds),
  );
}

export function computeRasterSize(
  cssWidth,
  cssHeight,
  dpr,
  { maxSide = 8192, maxPixels = 16000000, nativeWidth = Infinity, nativeHeight = Infinity } = {},
) {
  const safeDpr = Math.max(1, dpr || 1);
  let targetW = Math.max(1, cssWidth * safeDpr);
  let targetH = Math.max(1, cssHeight * safeDpr);

  const capScale = Math.min(
    1,
    maxSide / Math.max(targetW, targetH),
    Math.sqrt(maxPixels / Math.max(1, targetW * targetH)),
    Number.isFinite(nativeWidth) ? nativeWidth / targetW : 1,
    Number.isFinite(nativeHeight) ? nativeHeight / targetH : 1,
  );
  return {
    width: Math.max(1, Math.floor(targetW * capScale)),
    height: Math.max(1, Math.floor(targetH * capScale)),
    scale: capScale,
  };
}

export function isMeaningfulStroke(stroke, pageWidth, pageHeight, minExtentPx = DEFAULT_MIN_EXTENT_PX) {
  const b = strokeBoundsPx(stroke, pageWidth, pageHeight);
  return Math.max(b.width, b.height) >= minExtentPx;
}

export function clampZoom(value, min = 0.5, max = 4.0) {
  return Math.min(max, Math.max(min, value));
}
