const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

test("the frontend loads one coherent version of every application module", () => {
  const root = path.resolve(__dirname, "..");
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const entryMatch = html.match(/src="(assets\/js\/auth-bootstrap\.js\?v=[^"]+)"/);
  assert.ok(entryMatch, "authenticated bootstrap entry is missing");
  const entry = entryMatch[1];
  const base = new URL("https://notelyzer.test/");
  const entryUrl = new URL(entry, base);
  const version = entryUrl.search;
  assert.equal(version, "?v=20261226-handwritten", "stale modules were not cache-busted");
  const queue = [entryUrl];
  const seen = new Set();
  const moduleUrls = new Map();
  while (queue.length) {
    const url = queue.pop();
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    assert.equal(url.search, version, "stale or unversioned module: " + url.pathname);
    const previous = moduleUrls.get(url.pathname);
    assert.ok(!previous || previous === url.href, "module instantiated twice: " + url.pathname);
    moduleUrls.set(url.pathname, url.href);
    const source = fs.readFileSync(path.join(root, url.pathname), "utf8");
    for (const match of source.matchAll(/from "(\.\/[^"\n]+\.js(?:\?[^"\n]*)?)"/g)) {
      queue.push(new URL(match[1], url));
    }
    for (const match of source.matchAll(/import\("(\.\/[^"\n]+\.js(?:\?[^"\n]*)?)"\)/g)) {
      queue.push(new URL(match[1], url));
    }
  }
  assert.ok(moduleUrls.has("/assets/js/document-viewer.js"));
  assert.ok(moduleUrls.has("/assets/js/watcher.js"));
  assert.ok(moduleUrls.has("/assets/js/memory-client.js"));
  assert.ok(moduleUrls.has("/assets/js/whiteboard.js"));
  assert.ok(moduleUrls.has("/assets/js/math.js"));
});
