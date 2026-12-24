const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function loadMarks() {
  return import(pathToFileURL(path.resolve(__dirname, "../js/marks.js")).href);
}

test("clusters nearby strokes and excludes distant mark", async () => {
  const { clusterLastStroke } = await loadMarks();
  const strokes = [
    // Mark A (top-left cluster)
    { tool: "pen", points: [{ x: 0.1, y: 0.1 }, { x: 0.2, y: 0.12 }] },
    { tool: "pen", points: [{ x: 0.12, y: 0.14 }, { x: 0.22, y: 0.16 }] },
    // Mark B (far bottom-right)
    { tool: "highlighter", points: [{ x: 0.75, y: 0.75 }, { x: 0.85, y: 0.76 }] },
  ];
  const clusterB = clusterLastStroke(strokes, 600, 800, { gapPx: 60, minExtentPx: 20 });
  assert.deepEqual(clusterB.indices, [2]);
  assert.equal(clusterB.tool, "highlighter");
  assert.equal(clusterB.valid, true);

  // Returning near Mark A clusters indices 0 and 1 together
  strokes.pop();
  const clusterA = clusterLastStroke(strokes, 600, 800, { gapPx: 60, minExtentPx: 20 });
  assert.deepEqual(clusterA.indices, [0, 1]);
  assert.equal(clusterA.valid, true);
});

test("ignores tiny taps below minimum extent", async () => {
  const { clusterLastStroke } = await loadMarks();
  const tap = [{ tool: "pen", points: [{ x: 0.5, y: 0.5 }, { x: 0.505, y: 0.505 }] }];
  const res = clusterLastStroke(tap, 600, 800, { minExtentPx: 20 });
  assert.equal(res.valid, false);
});

test("pads and clamps mark crops within 1600px", async () => {
  const { padAndClampCropRect } = await loadMarks();
  const crop = padAndClampCropRect({ x: 100, y: 100, width: 2000, height: 1000 }, 2400, 2000, {
    paddingPx: 25,
    maxSide: 1600,
  });
  assert.equal(crop.x, 75);
  assert.equal(crop.y, 75);
  assert.ok(crop.outWidth <= 1600);
  assert.ok(crop.outHeight <= 1600);
});

test("matches single and multiple overlapping sample steps", async () => {
  const { matchSampleSteps } = await loadMarks();
  const index = [
    { page: 1, step_id: "p1-step-1", bounds: { x: 0.1, y: 0.1, width: 0.8, height: 0.15 } },
    { page: 1, step_id: "p1-step-2", bounds: { x: 0.1, y: 0.3, width: 0.8, height: 0.15 } },
    { page: 2, step_id: "p2-step-1", bounds: { x: 0.1, y: 0.1, width: 0.8, height: 0.15 } },
  ];
  const single = matchSampleSteps(index, 1, { x: 0.2, y: 0.32, width: 0.3, height: 0.05 });
  assert.deepEqual(single.map((s) => s.step_id), ["p1-step-2"]);

  const multi = matchSampleSteps(index, 1, { x: 0.2, y: 0.2, width: 0.2, height: 0.15 });
  assert.deepEqual(multi.map((s) => s.step_id), ["p1-step-1", "p1-step-2"]);
});

test("caps raster size by side, total pixels, and native image resolution", async () => {
  const { computeRasterSize, clampZoom } = await loadMarks();
  const capped = computeRasterSize(5000, 5000, 2, { maxSide: 8192, maxPixels: 16000000 });
  assert.ok(capped.width <= 8192 && capped.height <= 8192);
  assert.ok(capped.width * capped.height <= 16000000);

  const nativeCap = computeRasterSize(2000, 1000, 2, { nativeWidth: 800, nativeHeight: 400 });
  assert.equal(nativeCap.width, 800);
  assert.equal(nativeCap.height, 400);

  assert.equal(clampZoom(0.1), 0.5);
  assert.equal(clampZoom(9.0), 4.0);
});
