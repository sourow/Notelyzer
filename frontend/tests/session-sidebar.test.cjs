const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

function createFakeDom(initialWidth = 1280) {
  const elements = new Map();
  const storage = new Map();
  const docListeners = {};
  const winListeners = {};

  function makeElement(tag, id = "") {
    const classes = new Set();
    const attrs = {};
    const el = {
      tag,
      id,
      hidden: false,
      disabled: false,
      value: "",
      textContent: "",
      title: "",
      files: [],
      children: [],
      listeners: {},
      className: "",
      classList: {
        toggle(name, force) {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name);
            else classes.add(name);
          } else if (force) classes.add(name);
          else classes.delete(name);
        },
        contains(name) {
          return classes.has(name);
        },
      },
      setAttribute(name, val) {
        attrs[name] = String(val);
      },
      getAttribute(name) {
        return attrs[name];
      },
      addEventListener(type, fn) {
        this.listeners[type] = fn;
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        this.children = [...nodes];
      },
      querySelector() {
        return null;
      },
      click() {
        this.clicked = (this.clicked || 0) + 1;
      },
    };
    return el;
  }

  const workspaceLayout = makeElement("main", "workspace-layout");
  for (const id of [
    "sidebar-toggle-btn",
    "sidebar-backdrop",
    "new-session-btn",
    "session-list",
    "session-empty",
    "document-file-input",
    "upload-document-btn",
    "empty-upload-btn",
    "delete-document-btn",
    "doc-badge",
    "doc-title",
    "tutor-context",
    "upload-banner",
    "upload-status-text",
    "error-banner",
    "error-banner-text",
    "error-banner-dismiss",
    "memory-toggle-btn",
    "memory-drawer",
    "memory-meta",
    "memory-body",
    "memory-flush-btn",
    "memory-clear-btn",
    "delete-modal",
    "delete-doc-name",
    "delete-cancel-btn",
    "delete-confirm-btn",
    "live-status",
    "chat-input",
    "ink-clear",
  ]) {
    const el = makeElement("div", id);
    if (id === "delete-modal" || id === "sidebar-backdrop" || id === "error-banner") {
      el.hidden = true;
    }
    elements.set(id, el);
  }

  const documentObj = {
    getElementById: id => elements.get(id) || null,
    querySelector: sel => (sel === ".workspace-layout" ? workspaceLayout : null),
    createElement: tag => makeElement(tag),
    addEventListener(type, fn) {
      docListeners[type] = fn;
    },
  };

  const windowObj = {
    innerWidth: initialWidth,
    addEventListener(type, fn) {
      winListeners[type] = fn;
    },
  };

  const localStorageObj = {
    getItem: key => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, val) => storage.set(key, String(val)),
  };

  return { elements, workspaceLayout, documentObj, windowObj, localStorageObj, storage, docListeners, winListeners };
}

function loadAppHarness(opts = {}) {
  const dom = createFakeDom(opts.width ?? 1280);
  const events = [];
  const memSubscribers = [];
  const docMemListeners = [];

  const docs = new Map([
    ["aaaa1111bbbb", { document_id: "aaaa1111bbbb", filename: "Calculus.pdf", doc_type: "pdf", page_count: 10, pages: [{ page: 1, text: "Calc", has_text: true }] }],
    ["cccc2222dddd", { document_id: "cccc2222dddd", filename: "<img src=x onerror=alert(1)>.pdf", doc_type: "pdf", page_count: 4, pages: [{ page: 1, text: "XSS", has_text: true }] }],
  ]);

  const turnsByDoc = new Map([
    ["aaaa1111bbbb", [{ role: "user", content: "Explain limits" }, { role: "assistant", content: "A limit approaches..." }]],
    ["cccc2222dddd", [{ role: "user", content: "Chapter 1" }, { role: "assistant", content: "Summary 1" }]],
  ]);

  const sessionRows = [
    { document_id: "aaaa1111bbbb", filename: "Calculus.pdf", doc_type: "pdf", page_count: 10, created_at: 2, last_access_at: 2, has_memory: true, memory_turn_count: 5, memory_updated_at: 100 },
    { document_id: "cccc2222dddd", filename: "<img src=x onerror=alert(1)>.pdf", doc_type: "pdf", page_count: 4, created_at: 1, last_access_at: 1, has_memory: false, memory_turn_count: 0, memory_updated_at: null },
  ];

  const memoryClient = {
    subscribe(fn) { memSubscribers.push(fn); return () => {}; },
    onDocumentMemory(fn) { docMemListeners.push(fn); return () => {}; },
    async openDocument(id) {
      events.push("memory.open:" + id);
      return "";
    },
    closeDocument() { events.push("memory.close"); },
    discardDocument() { events.push("memory.discard"); },
  };

  const sandbox = vm.createContext({
    document: dom.documentObj,
    window: dom.windowObj,
    localStorage: dom.localStorageObj,
    Date,
    Promise,
    listDocuments: async () => sessionRows.map(r => ({ ...r })),
    getCurrentDocument: async () => docs.get("aaaa1111bbbb"),
    getDocument: async id => docs.get(id),
    getDocumentTurns: async id => turnsByDoc.get(id) || [],
    deleteDocument: async id => {
      events.push("api.delete:" + id);
      docs.delete(id);
    },
    upload: async () => docs.get("aaaa1111bbbb"),
    viewer: {
      pageCount: 10,
      async openDocument(doc) { events.push("viewer.open:" + doc.document_id); },
      closeDocument() { events.push("viewer.close"); },
    },
    chat: {
      setDocument(doc) { events.push("chat.set:" + (doc?.document_id || "none")); },
      loadHistory(turns) { events.push("chat.history:" + turns.length); },
    },
    closeDocumentSession() { events.push("live.close"); },
    watcherDocumentOpened() { events.push("watcher.open"); },
    memoryClient,
  });

  const source = fs.readFileSync(path.join(__dirname, "../assets/js/app.js"), "utf8")
    .replace(/^import[\s\S]*?from "[^"]+";\r?\n/gm, "")
    .replace("export async function", "async function");
  vm.runInContext(source, sandbox);

  return {
    dom,
    events,
    docMemListeners,
    run: code => vm.runInContext(code, sandbox),
  };
}

test("sidebar restores sessions safely, switches with awaited preload, and syncs background memory badge", async () => {
  const h = loadAppHarness({ width: 1280 });
  await h.run("restoreCurrentDocument()");

  const list = h.dom.elements.get("session-list");
  assert.equal(list.children.length, 2);
  assert.equal(list.children[0].className.includes("is-active"), true);

  // Verify untrusted filename is rendered strictly via textContent, never HTML parsing.
  const secondSelectBtn = list.children[1].children[0];
  const secondNameSpan = secondSelectBtn.children[0];
  assert.equal(secondNameSpan.textContent, "<img src=x onerror=alert(1)>.pdf");

  // Verify memory.open completed before chat.set & chat.history.
  const memOpenIdx = h.events.indexOf("memory.open:aaaa1111bbbb");
  const chatSetIdx = h.events.indexOf("chat.set:aaaa1111bbbb");
  const chatHistIdx = h.events.indexOf("chat.history:2");
  assert.ok(memOpenIdx >= 0 && chatSetIdx > memOpenIdx && chatHistIdx > chatSetIdx);

  // Switch to the second session.
  h.events.length = 0;
  await secondSelectBtn.listeners.click();
  // Wait for async switchSession microtasks.
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(h.events.indexOf("memory.close") < h.events.indexOf("live.close"), true);
  assert.ok(h.events.includes("memory.open:cccc2222dddd"));
  assert.ok(h.events.includes("chat.history:2"));
  assert.equal(h.dom.elements.get("doc-title").textContent, "<img src=x onerror=alert(1)>.pdf");

  // Simulate background memory flush completing for session 2 -> badge appears live.
  h.docMemListeners[0]({ documentId: "cccc2222dddd", summary: "Topics: Done", turnCount: 3, updatedAt: 200 });
  const updatedRow = h.dom.elements.get("session-list").children[1];
  const metaRow = updatedRow.children[0].children[1];
  assert.equal(metaRow.children.length, 2);
  assert.equal(metaRow.children[1].textContent, "Memory · 3 turns");
});

test("deleting an inactive session leaves the active document and memory untouched; deleting active discards memory and promotes next", async () => {
  const h = loadAppHarness({ width: 1280 });
  await h.run("restoreCurrentDocument()");
  h.events.length = 0;

  // Click delete button on the INACTIVE second row.
  const list = h.dom.elements.get("session-list");
  const inactiveDelBtn = list.children[1].children[1];
  inactiveDelBtn.listeners.click({ stopPropagation() {} });
  assert.equal(h.dom.elements.get("delete-modal").hidden, false);

  await h.dom.elements.get("delete-confirm-btn").listeners.click();
  assert.deepEqual(h.events, ["api.delete:cccc2222dddd"]);
  assert.equal(h.dom.elements.get("session-list").children.length, 1);
  assert.equal(h.dom.elements.get("doc-title").textContent, "Calculus.pdf");

  // Now delete the ACTIVE remaining session -> must call discardDocument, NOT closeDocument!
  h.events.length = 0;
  const activeDelBtn = h.dom.elements.get("session-list").children[0].children[1];
  activeDelBtn.listeners.click({ stopPropagation() {} });
  await h.dom.elements.get("delete-confirm-btn").listeners.click();

  assert.ok(h.events.includes("memory.discard"), "active delete must discard memory without flushing");
  assert.equal(h.events.includes("memory.close"), false, "active delete must never flush outgoing memory");
  assert.ok(h.events.includes("api.delete:aaaa1111bbbb"));
  assert.equal(h.dom.elements.get("session-list").children.length, 0);
  assert.equal(h.dom.elements.get("doc-title").textContent, "No document");
});

test("sidebar toggles collapse on desktop with localStorage and slide-over drawer on mobile", () => {
  const desktop = loadAppHarness({ width: 1280 });
  const toggleBtn = desktop.dom.elements.get("sidebar-toggle-btn");
  assert.equal(desktop.dom.workspaceLayout.classList.contains("sidebar-collapsed"), false);
  toggleBtn.listeners.click();
  assert.equal(desktop.dom.workspaceLayout.classList.contains("sidebar-collapsed"), true);
  assert.equal(desktop.dom.storage.get("notelyzer:sidebar-collapsed"), "1");
  assert.equal(toggleBtn.getAttribute("aria-expanded"), "false");

  const mobile = loadAppHarness({ width: 640 });
  const mToggle = mobile.dom.elements.get("sidebar-toggle-btn");
  const backdrop = mobile.dom.elements.get("sidebar-backdrop");
  assert.equal(mobile.dom.workspaceLayout.classList.contains("sidebar-drawer-open"), false);
  assert.equal(backdrop.hidden, true);
  mToggle.listeners.click();
  assert.equal(mobile.dom.workspaceLayout.classList.contains("sidebar-drawer-open"), true);
  assert.equal(backdrop.hidden, false);
  backdrop.listeners.click();
  assert.equal(mobile.dom.workspaceLayout.classList.contains("sidebar-drawer-open"), false);
  assert.equal(backdrop.hidden, true);
});
