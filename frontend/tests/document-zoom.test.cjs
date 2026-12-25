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
      contains: node => ["page-stack", "page-container", "doc-canvas", "ink-canvas", "text-layer"].includes(node?.id),
      getBoundingClientRect() {
        const scale = Number((element("page-stack").style.transform || element("page-container").style.transform)?.match(/scale\((.*)\)/)?.[1] || 1);
        return { left: 10 - element("workspace").scrollLeft, top: 20 - element("workspace").scrollTop, width: 300 * scale, height: 400 * scale };
      },
      classList: { add() {}, remove() {}, toggle() {} },
      replaceChildren() {},
      append(...nodes) { this.children = (this.children || []).concat(nodes); },
      remove() { this.removed = true; },
      dataset: {},
      setAttribute() {},
      id,
    });
    return elements.get(id);
  }
  const sandbox = vm.createContext({
    document: {
      getElementById: element,
      createElement(tag) {
        return {
          tag,
          className: "",
          style: { setProperty() {} },
          width: 0,
          height: 0,
          dataset: {},
          classList: { add() {}, remove() {}, toggle() {} },
          addEventListener() {},
          append(...nodes) { this.children = (this.children || []).concat(nodes); },
          replaceChildren() {},
          remove() { this.removed = true; },
          setAttribute() {},
          getContext: () => ({ clearRect() {}, drawImage() {} }),
        };
      },
    },
    window: { getSelection: () => null },
    Node: { TEXT_NODE: 3 }, setTimeout: () => 1, clearTimeout() {}, Date,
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


test("PDF resolution follows high-density screens and zoom", () => {
  const h = setup();
  h.run("window.devicePixelRatio = 3; zoom = 2");
  assert.equal(h.run("renderRatio(350, 500)"), 6);
});

test("raster memory and dimensions remain bounded on large pages", () => {
  const h = setup();
  h.run("window.devicePixelRatio = 4; zoom = 4");
  const ratio = h.run("renderRatio(1200, 1800)");
  assert.ok(1200 * 1800 * ratio * ratio <= 16000001);
  assert.ok(1800 * ratio <= 8192);
});

test("image zoom redraws up to native resolution without inventing extra pixels", () => {
  const h = setup();
  h.run("window.devicePixelRatio = 3; zoom = 4");
  assert.equal(h.run("renderRatio(300, 400, { naturalWidth: 1200, naturalHeight: 1600 })"), 4);
});

test("continuous stack reserves 20px gaps, evicts pages outside active ±2 window, and jumps via setPage", async () => {
  const h = setup();
  const pageEvents = [];
  const redrawn = [];
  h.run("viewer.onPageChanged((p, meta) => globalThis._events.push({ p, reason: meta?.reason }))");
  h.run("viewer.onPageCanvasRedrawn(p => globalThis._redrawn.push(p))");
  h.run("globalThis._events = []; globalThis._redrawn = [];");

  // Inject a mock 6-page PDF.js document into the sandbox.
  h.run(`
    globalThis.pdfjsLib = {
      getDocument() {
        return {
          promise: Promise.resolve({
            destroy: () => Promise.resolve(),
            getPage: async (n) => ({
              getViewport: ({ scale }) => ({ width: 300 * scale, height: 400 * scale, scale }),
              render: () => ({ promise: Promise.resolve() }),
              streamTextContent: () => ({}),
              cleanup() {},
            }),
          }),
          destroy: () => Promise.resolve(),
        };
      },
      TextLayer: class { async render() {} cancel() {} },
    };
  `);

  await h.run(`viewer.openDocument({
    document_id: "abcdef123456",
    filename: "multi.pdf",
    doc_type: "pdf",
    page_count: 6,
    pages: [1,2,3,4,5,6].map(p => ({ page: p, text: "Page " + p, has_text: true })),
  })`);

  // Flush background window renders for pages 2..3.
  await new Promise(resolve => setImmediate(resolve));

  const stackH = parseFloat(h.element("page-stack").style.height);
  const slot1H = h.run("slots.get(1).height");
  assert.equal(stackH, slot1H * 6 + 5 * 20, "stack height must include 20px gaps");
  assert.equal(h.run("slots.get(1).rendered"), true);
  assert.equal(h.run("slots.get(2).rendered"), true);
  assert.equal(h.run("slots.get(3).rendered"), true);
  assert.equal(h.run("slots.get(6).rendered"), false, "distant page 6 must stay lazy");

  // Jump to page 6 via citation setPage(6): scrolls stack, renders 6, and evicts pages 1..3.
  await h.run("viewer.setPage(6)");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.run("viewer.currentPage"), 6);
  assert.equal(h.element("page-label").textContent, "6 / 6");
  assert.equal(h.run("slots.get(6).rendered"), true);
  assert.equal(h.run("slots.get(1).rendered"), false, "page 1 evicted outside active ±2 window");
  assert.equal(h.run("slots.get(1).canvas.width"), 0, "evicted canvas backing memory freed");
  assert.ok(h.element("workspace").scrollTop > 0, "setPage scrolled workspace to target slot");

  const events = h.run("globalThis._events");
  assert.equal(events[0].reason, "reset");
  assert.equal(events[1].reason, "open");
  assert.equal(events.at(-1).reason, "jump");
  assert.equal(events.at(-1).p, 6);
});
