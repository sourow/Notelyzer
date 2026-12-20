const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

function harness(module) {
  const elements = new Map();
  const strokes = [];
  const captures = new Set();
  const ctx = new Proxy({}, { get: (_, key) => (...args) => {
    if (key === "stroke") strokes.push(args);
  }});
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      style: { width: "300px" }, width: 600, height: 800,
      hidden: true, listeners: {}, classList: { toggle() {} },
      attributes: { "aria-expanded": "true" },
      getAttribute(name) { return this.attributes[name]; },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      getContext: () => ctx,
      getBoundingClientRect: () => ({ left: 10, top: 20, width: 300, height: 400 }),
      setPointerCapture: id => captures.add(id),
      hasPointerCapture: id => captures.has(id),
      releasePointerCapture: id => captures.delete(id),
      replaceChildren() {}, querySelector() { return null; },
    });
    return elements.get(id);
  }
  let selected = "Mobile PDF selection";
  const viewer = {
    pageReady: true, currentPage: 1, onZoomChanged() {}, onPageChanged(fn) { this.pageChanged = fn; },
    getSelection: () => selected,
  };
  const document = {
    getElementById: element, querySelector: element, addEventListener() {}, createElement: () => element("created"),
  };
  const sandbox = vm.createContext({
    document, viewer, chat: {}, window: {},
    setTimeout: () => 1, clearTimeout() {},
  });
  const source = fs.readFileSync(path.join(__dirname, "../assets/js", module), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/export (const|function) /g, "$1 ");
  vm.runInContext(source, sandbox);
  return {
    element, viewer, captures, strokes,
    run: code => vm.runInContext(code, sandbox),
    event(type, overrides = {}) {
      const e = { pointerId: 1, pointerType: "touch", isPrimary: true, button: 0,
        clientX: 40, clientY: 60, preventDefault() { this.prevented = true; }, ...overrides };
      element("ink-canvas").listeners[type](e);
      return e;
    },
  };
}

for (const tool of ["pen", "highlighter"]) {
  for (const pointerType of ["touch", "pen", "mouse"]) {
    test(tool + " accepts " + pointerType + " and captures final coordinates", () => {
      const h = harness("watcher.js");
      h.run('watcher.setTool("' + tool + '")');
      const down = h.event("pointerdown", { pointerType });
      assert.equal(down.prevented, true);
      assert.equal(h.captures.has(1), true);
      h.event("pointermove", { pointerType, clientX: 100 });
      h.event("pointerup", { pointerType, clientX: 160 });
      assert.equal(h.run("strokes.length"), 1);
      assert.equal(h.run("strokes[0].points.length"), 3);
      assert.equal(h.run("strokes[0].bounds.x1"), 0.5);
      assert.equal(h.captures.size, 0);
    });
  }
}

test("a second finger cannot alter or finish the active stroke", () => {
  const h = harness("watcher.js");
  h.run('watcher.setTool("pen")');
  h.event("pointerdown");
  h.event("pointerdown", { pointerId: 2, isPrimary: false });
  h.event("pointermove", { pointerId: 2, clientX: 200 });
  h.event("pointerup", { pointerId: 2 });
  assert.equal(h.run("active.pointerId"), 1);
  assert.equal(h.run("active.points.length"), 1);
  h.event("pointerup", { clientX: 100 });
  assert.equal(h.run("strokes.length"), 1);
});

for (const type of ["pointercancel", "lostpointercapture"]) {
  test(type + " discards unfinished ink and allows another stroke", () => {
    const h = harness("watcher.js");
    h.run('watcher.setTool("highlighter")');
    h.event("pointerdown");
    h.event("pointermove", { clientX: 100 });
    h.event(type);
    assert.equal(h.run("active"), null);
    assert.equal(h.run("strokes.length"), 0);
    assert.equal(h.captures.size, 0);
    h.event("pointerdown");
    h.event("pointerup", { clientX: 100 });
    assert.equal(h.run("strokes.length"), 1);
  });
}

test("select mode passes input through to native PDF text selection", () => {
  const h = harness("watcher.js");
  h.run('watcher.setTool("pen")');
  h.event("pointerdown");
  h.event("pointermove", { clientX: 100 });
  h.run('watcher.setTool("select")');
  assert.equal(h.run("active"), null);
  assert.equal(h.captures.size, 0);
  assert.equal(h.element("ink-canvas").style.pointerEvents, "none");
  assert.equal(h.event("pointerdown").prevented, undefined);
});

test("stationary taps and right clicks do not store strokes", () => {
  const h = harness("watcher.js");
  h.run('watcher.setTool("pen")');
  h.event("pointerdown", { pointerType: "mouse", button: 2 });
  assert.equal(h.run("active"), null);
  h.event("pointerdown");
  h.event("pointerup");
  assert.equal(h.run("strokes.length"), 0);
});

test("page changes release active input and reset ink", () => {
  const h = harness("watcher.js");
  h.run('watcher.setTool("pen")');
  h.event("pointerdown");
  h.event("pointermove", { clientX: 100 });
  h.viewer.pageChanged();
  assert.equal(h.run("active"), null);
  assert.equal(h.captures.size, 0);
  assert.equal(h.run("strokes.length"), 0);
});

test("Explain selection preserves selection on touch/pen/mouse pointerdown", () => {
  const h = harness("tutor-chat.js");
  const pill = h.element("selection-pill");
  h.run("chat.sendQuestion = (question, selection) => { globalThis.delivered = selection; return false; }");
  for (const pointerType of ["touch", "pen", "mouse"]) {
    const e = { pointerType, preventDefault() { this.prevented = true; } };
    pill.listeners.pointerdown(e);
    assert.equal(e.prevented, true);
    pill.listeners.click();
    assert.equal(h.run("delivered"), "Mobile PDF selection");
  }
});
