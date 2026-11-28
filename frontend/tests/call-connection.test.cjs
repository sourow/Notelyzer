const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

function setup() {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: id === "call-connection-label" ? "Disconnected" : "",
      listeners: {}, classes: new Set(),
      classList: { toggle(name, on) { if (on) element(id).classes.add(name); else element(id).classes.delete(name); } },
      addEventListener(name, fn) { this.listeners[name] = fn; }, setAttribute() {},
    });
    return elements.get(id);
  }
  const calls = [];
  class LiveSession {
    constructor(onContent, onClose) {
      this.onClose = onClose;
      this.ready = new Promise((resolve, reject) => { this.resolve = resolve; this.reject = reject; });
      calls.push(this);
    }
    connect() { this.connected = true; this.resolve(); }
    async enableMic() {}
    sendParts() {}
    stopPlayback() {}
    close(reason = "") { this.connected = false; this.onClose(reason); }
  }
  const sandbox = vm.createContext({
    LiveSession,
    document: { getElementById: element, addEventListener() {} },
    window: { addEventListener() {} }, clearTimeout() {}, setTimeout() {},
    viewer: { pageReady: true, onPageChanged() {}, getSelection: () => "" },
    watcher: { imageForBounds() {}, contextSnapshot: () => ({}) },
    chat: { finishAnswer() {}, receive() {} },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../assets/js/voice-controls.js"), "utf8")
    .replace(/^import .*;\r?\n/gm, "").replace("export function", "function"), sandbox);
  return { calls, element, run: code => vm.runInContext(code, sandbox) };
}

for (const end of ["user", "disconnect", "document-close"]) {
  test("call pill follows confirmed connection and " + end, async () => {
    const h = setup();
    const pill = h.element("call-connection"), label = h.element("call-connection-label");
    assert.equal(label.textContent, "Disconnected");
    const start = h.element("mic-btn").listeners.click();
    assert.equal(label.textContent, "Disconnected", "connecting is not connected");
    assert.equal(pill.classes.has("is-connected"), false);
    h.calls[0].connect();
    await start;
    assert.equal(label.textContent, "Connected");
    assert.equal(pill.classes.has("is-connected"), true);
    if (end === "user") await h.element("mic-btn").listeners.click();
    else if (end === "disconnect") h.calls[0].close("Connection lost");
    else h.run("closeDocumentSession()");
    assert.equal(label.textContent, "Disconnected");
    assert.equal(pill.classes.has("is-connected"), false);
  });
}

test("failed connections never activate the connected pill", async () => {
  const h = setup();
  const start = h.element("mic-btn").listeners.click();
  h.calls[0].reject(new Error("Connection failed"));
  await start;
  assert.equal(h.element("call-connection-label").textContent, "Disconnected");
  assert.equal(h.element("call-connection").classes.has("is-connected"), false);
});

test("a text-only connection leaves the call pill disconnected", async () => {
  const h = setup();
  const sent = h.run('chat.sendQuestion("Hello", "", null)');
  h.calls[0].connect();
  await sent;
  assert.equal(h.element("call-connection-label").textContent, "Disconnected");
});
