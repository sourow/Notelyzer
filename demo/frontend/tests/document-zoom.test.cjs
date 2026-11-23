const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

function setup() {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      style: { width: "300px", height: "400px" }, width: 600, height: 800,
      scrollLeft: 0, scrollTop: 0, clientHeight: 500, listeners: {},
      addEventListener(name, fn) { this.listeners[name] = fn; },
      getContext: () => ({ clearRect() {} }),
      contains: node => ["page-container", "doc-canvas", "ink-canvas", "text-layer"].includes(node?.id),
      getBoundingClientRect() {
        const scale = Number(element("page-container").style.transform?.match(/scale\((.*)\)/)?.[1] || 1);
        return { left: 10 - element("workspace").scrollLeft, top: 20 - element("workspace").scrollTop, width: 300 * scale, height: 400 * scale };
      },
      id,
    });
    return elements.get(id);
  }
  const sandbox = vm.createContext({
    document: { getElementById: element }, window: { getSelection: () => null },
    Node: { TEXT_NODE: 3 },
  });
  const source = fs.readFileSync(path.join(__dirname, "../assets/js/document-viewer.js"), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/pdfjsLib.GlobalWorkerOptions.workerSrc = new URL\([\s\S]*?\)\.href;/, "")
    .replace("export const viewer", "const viewer");
  vm.runInContext(source, sandbox);
  const run = code => vm.runInContext(code, sandbox);
  run("pageReady = true");
  return {
    run, element,
    wheel(overrides = {}) {
      const event = { target: element("doc-canvas"), ctrlKey: true, deltaY: -200, deltaMode: 0,
        clientX: 160, clientY: 220, preventDefault() { this.prevented = true; }, ...overrides };
      element("workspace").listeners.wheel(event);
      return event;
    },
  };
}

test("Ctrl+wheel scales the page stack and preserves annotation pixels", () => {
  const h = setup();
  assert.equal(h.wheel().prevented, true);
  assert.ok(h.run("viewer.zoom") > 1);
  assert.equal(h.element("ink-canvas").width, 600);
  assert.equal(h.element("ink-canvas").height, 800);
  assert.equal(h.element("page-container").style.width, "300px");
  assert.ok(parseFloat(h.element("page-viewport").style.width) > 300);
  h.wheel({ deltaY: 200 });
  assert.ok(Math.abs(h.run("viewer.zoom") - 1) < 0.0001);
});

test("ordinary scrolling and gestures outside the document are left alone", () => {
  const h = setup();
  assert.equal(h.wheel({ ctrlKey: false }).prevented, undefined);
  assert.equal(h.wheel({ target: h.element("chat-input") }).prevented, undefined);
  h.run("pageReady = false");
  assert.equal(h.wheel().prevented, undefined);
  assert.equal(h.run("viewer.zoom"), 1);
});

test("zoom is bounded between 50 and 400 percent", () => {
  const h = setup();
  h.wheel({ deltaY: -100000 });
  assert.equal(h.run("viewer.zoom"), 4);
  h.wheel({ deltaY: 100000 });
  assert.equal(h.run("viewer.zoom"), 0.5);
});

test("pinch scales around the two-finger distance and waits until all fingers lift", () => {
  const h = setup(), workspace = h.element("workspace");
  // Observe zoom-start notifications used by the watcher to cancel unfinished ink.
  h.run("viewer.onZoomChanged(() => globalThis.zoomNotified = true)");
  const pair = distance => [{ clientX: 100, clientY: 200, target: h.element("doc-canvas") },
    { clientX: 100 + distance, clientY: 200, target: h.element("doc-canvas") }];
  workspace.listeners.touchstart({ touches: pair(100), preventDefault() {} });
  assert.equal(h.run("viewer.isPinching"), true);
  assert.equal(h.run("globalThis.zoomNotified"), true);
  workspace.listeners.touchmove({ touches: pair(180), preventDefault() {} });
  assert.equal(h.run("viewer.zoom"), 1.8);
  workspace.listeners.touchend({ touches: pair(100).slice(0, 1), preventDefault() {} });
  assert.equal(h.run("viewer.isPinching"), true);
  workspace.listeners.touchend({ touches: [], preventDefault() {} });
  assert.equal(h.run("viewer.isPinching"), false);
});
