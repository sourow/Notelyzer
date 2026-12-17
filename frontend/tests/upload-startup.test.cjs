const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

for (const closeId of ["ink-clear", "document-close", null]) {
  test("upload opens the picker with close button " + closeId, async () => {
    const elements = new Map();
    let pickerOpened = 0;
    let uploaded = 0;
    let closed = 0;
    for (const id of ["file-input", "upload-btn", "doc-title", "tutor-context", "live-status", "chat-input", closeId].filter(Boolean)) {
      elements.set(id, {
        listeners: {}, files: [{ name: "test.pdf" }],
        addEventListener(name, fn) { this.listeners[name] = fn; },
        click() { pickerOpened++; },
      });
    }
    const sandbox = vm.createContext({
      document: { getElementById: id => elements.get(id) || null },
      upload: async () => { uploaded++; return { filename: "test.pdf", page_count: 1 }; },
      viewer: { openDocument: async () => {}, closeDocument: () => { closed++; } },
      chat: { setDocument() {} }, closeDocumentSession() {}, watcherDocumentOpened() {},
      alert: message => assert.fail(message),
    });
    const source = fs.readFileSync(path.join(__dirname, "../assets/js/app.js"), "utf8")
      .replace(/^import .*;\r?\n/gm, "").replace("export async function", "async function");
    vm.runInContext(source, sandbox);
    elements.get("upload-btn").listeners.click();
    assert.equal(pickerOpened, 1);
    await elements.get("file-input").listeners.change();
    assert.equal(uploaded, 1);
    assert.equal(elements.get("upload-btn").disabled, false);
    if (closeId) {
      elements.get(closeId).listeners.click();
      assert.equal(closed, 1);
      elements.get("upload-btn").listeners.click();
      assert.equal(pickerOpened, 2);
      await elements.get("file-input").listeners.change();
      assert.equal(uploaded, 2);
    }
  });
}
