const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

async function loadLiveHelpers() {
  return import(pathToFileURL(path.resolve(__dirname, "../js/live-client.js")).href);
}

async function loadMathHelpers() {
  return import(pathToFileURL(path.resolve(__dirname, "../js/math.js")).href);
}

test("base64 PCM16 round-trip preserves exact bytes", async () => {
  const { arrayBufferToBase64, base64ToUint8Array } = await loadLiveHelpers();
  const input = new Uint8Array([0, 1, 127, 128, 254, 255, 42, 99]);
  const b64 = arrayBufferToBase64(input);
  const out = base64ToUint8Array(b64);
  assert.deepEqual(Array.from(out), Array.from(input));
});

test("buildContextParts clips text at 16000 chars and includes silent marker", async () => {
  const { buildContextParts, buildClientContentPayload } = await loadLiveHelpers();
  const huge = "A".repeat(20000);
  const parts = buildContextParts({
    docTitle: "Sample",
    pageNumber: 1,
    pageCount: 2,
    currentText: huge,
    pageImageBase64: "QUJD",
    mark: { tool: "highlighter", text: "shaded plant", cropBase64: "REVF" },
  });
  assert.ok(parts[0].text.includes("SILENT WORKSPACE EVIDENCE"));
  assert.ok(parts[0].text.length < 18000);
  assert.deepEqual(parts[1], { inlineData: { mimeType: "image/jpeg", data: "QUJD" } });
  assert.deepEqual(parts[2], { inlineData: { mimeType: "image/jpeg", data: "REVF" } });

  const silent = buildClientContentPayload(parts, false);
  assert.equal(silent.clientContent.turnComplete, false);
  assert.equal(silent.clientContent.turns[0].role, "user");

  const active = buildClientContentPayload([{ text: "Why?" }], true);
  assert.equal(active.clientContent.turnComplete, true);
});

test("math helper escapes HTML safely", async () => {
  const { escapeHtml } = await loadMathHelpers();
  assert.equal(escapeHtml('<script>alert("x")</script>'), "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
});
