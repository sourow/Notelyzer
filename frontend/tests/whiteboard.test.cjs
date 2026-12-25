const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

function makeNode(tag, id = "") {
  const classes = new Set();
  const attrs = {};
  return {
    tag,
    id,
    hidden: false,
    disabled: false,
    value: "",
    textContent: "",
    className: "",
    scrollTop: 0,
    scrollHeight: 300,
    dataset: {},
    children: [],
    listeners: {},
    classList: {
      toggle(name, on) {
        if (on) classes.add(name);
        else classes.delete(name);
      },
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k]; },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = [...nodes]; },
  };
}

test("whiteboard toggles PDF and White page views, generates page 1, and stacks page 2 below", async () => {
  const els = new Map();
  const readerPane = makeNode("section", "reader-pane");
  for (const id of [
    "workspace",
    "whiteboard-workspace",
    "whiteboard-empty",
    "whiteboard-stack",
    "whiteboard-back-pdf-btn",
    "mode-pdf-btn",
    "mode-whiteboard-btn",
    "whiteboard-count",
    "selection-pill",
  ]) {
    const el = makeNode("div", id);
    if (id === "whiteboard-workspace" || id === "whiteboard-count") el.hidden = true;
    els.set(id, el);
  }

  const explainCalls = [];
  const mathCalls = [];
  let createdIdx = 0;
  let pillHiddenCount = 0;

  const sandbox = vm.createContext({
    document: {
      getElementById: id => els.get(id) || null,
      querySelector: sel => (sel === ".reader-pane" ? readerPane : null),
      createElement: tag => makeNode(tag),
      importNode: node => node,
    },
    DOMParser: class {
      parseFromString() {
        return { documentElement: { nodeName: "svg", classList: { add() {} } } };
      }
    },
    viewer: { documentId: "doc123456789", docType: "pdf", currentPage: 2, pageReady: true, setPage() {} },
    watcher: {
      hidePill() { pillHiddenCount++; },
      imageForBounds: () => ({ inlineData: { mimeType: "image/jpeg", data: "YWJj" } }),
    },
    renderMathIntoElement: (el, text) => {
      el.textContent = text;
      mathCalls.push(text);
    },
    listWhiteboardPages: async () => [],
    requestExplainDeeply: async (docId, payload) => {
      explainCalls.push({ docId, payload });
      createdIdx++;
      return {
        id: "wb" + createdIdx,
        document_id: docId,
        page_index: createdIdx,
        source_page: payload.source_page,
        title: "Deep Sheet " + createdIdx,
        prompt: payload.question || "Explain deeply",
        notes_md: `### 1. Idea ${createdIdx}\nThe **Q-point** satisfies $V = IR$.\n- Point A\n- Point B\n\n**Key takeaway:** Clear step ${createdIdx}.`,
        diagram_svg: '<svg viewBox="0 0 760 400"><rect width="10" height="10"/></svg>',
        has_image: false,
        image_url: null,
        created_at: 1700000000 + createdIdx,
      };
    },
    deleteWhiteboardPage: async () => {},
    requestEditWhiteboardPage: async () => ({}),
  });

  const source = fs.readFileSync(path.join(__dirname, "../assets/js/whiteboard.js"), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace("export const whiteboard", "const whiteboard");
  vm.runInContext(source, sandbox);

  // Disabled until a document is loaded.
  assert.equal(els.get("mode-whiteboard-btn").disabled, true);

  await vm.runInContext('whiteboard.loadDocument("doc123456789")', sandbox);
  assert.equal(els.get("mode-whiteboard-btn").disabled, false);
  assert.equal(els.get("workspace").hidden, false);
  assert.equal(els.get("whiteboard-workspace").hidden, true);

  // Simulate scrolling the PDF before toggling to White page.
  els.get("workspace").scrollTop = 420;
  els.get("selection-pill").hidden = false;

  // Tap White page mode button -> swaps visibility, hides PDF pills & tools, saves scrollTop.
  els.get("mode-whiteboard-btn").listeners.click();
  assert.equal(els.get("workspace").hidden, true);
  assert.equal(els.get("whiteboard-workspace").hidden, false);
  assert.equal(readerPane.classList.contains("is-whiteboard-mode"), true);
  assert.equal(pillHiddenCount, 1);
  assert.equal(els.get("selection-pill").hidden, true);
  assert.equal(els.get("mode-whiteboard-btn").getAttribute("aria-selected"), "true");

  // Trigger Explain deeply on a mark on page 2.
  const page1 = await vm.runInContext(
    'whiteboard.explainDeeply({ sourcePage: 2, mark: { page: 2, bounds: { x0:0.1,y0:0.1,x1:0.5,y1:0.5 }, text: "Rgs" } })',
    sandbox,
  );
  assert.equal(page1.page_index, 1);
  assert.equal(explainCalls[0].payload.crop_base64, "YWJj");
  assert.equal(els.get("whiteboard-count").textContent, "1");
  assert.equal(els.get("whiteboard-count").hidden, false);
  assert.equal(els.get("whiteboard-stack").children.length, 1);
  assert.ok(mathCalls.some(t => t.includes("Q-point")));
  assert.ok(mathCalls.some(t => t.includes("$V = IR$")));
  assert.ok(mathCalls.some(t => t.includes("Point A")));

  // Continue deeper -> creates page 2 stacked below page 1.
  const page2 = await vm.runInContext(
    'whiteboard.explainDeeply({ sourcePage: 2, question: "More examples", continueFromPageId: "wb1" })',
    sandbox,
  );
  assert.equal(page2.page_index, 2);
  assert.equal(explainCalls[1].payload.continue_from_page_id, "wb1");
  assert.equal(els.get("whiteboard-stack").children.length, 2);
  assert.equal(els.get("whiteboard-count").textContent, "2");

  // Switch back to PDF view -> restores saved scrollTop and PDF toolbar mode.
  els.get("workspace").scrollTop = 0; // simulate browser reset while display:none
  els.get("mode-pdf-btn").listeners.click();
  assert.equal(els.get("workspace").hidden, false);
  assert.equal(els.get("whiteboard-workspace").hidden, true);
  assert.equal(readerPane.classList.contains("is-whiteboard-mode"), false);
  assert.equal(els.get("workspace").scrollTop, 420);

  // Closing document disables White page toggle again.
  vm.runInContext("whiteboard.clearDocument()", sandbox);
  assert.equal(els.get("mode-whiteboard-btn").disabled, true);
});

test("whiteboard supports live in-place editPage, 1-click undoEdit, and Gemini Live update_whiteboard tool calls", async () => {
  const els = new Map();
  const readerPane = makeNode("section", "reader-pane");
  for (const id of [
    "workspace",
    "whiteboard-workspace",
    "whiteboard-empty",
    "whiteboard-stack",
    "whiteboard-back-pdf-btn",
    "mode-pdf-btn",
    "mode-whiteboard-btn",
    "whiteboard-count",
    "selection-pill",
  ]) {
    els.set(id, makeNode("div", id));
  }

  const explainCalls = [];
  const editCalls = [];
  let createdIdx = 0;

  const sandbox = vm.createContext({
    document: {
      getElementById: id => els.get(id) || null,
      querySelector: sel => (sel === ".reader-pane" ? readerPane : null),
      createElement: tag => makeNode(tag),
      importNode: node => node,
    },
    DOMParser: class {
      parseFromString() {
        return { documentElement: { nodeName: "svg", classList: { add() {}, remove() {} } } };
      }
    },
    viewer: { documentId: "doc999", docType: "pdf", currentPage: 3, pageReady: true, setPage() {} },
    watcher: {
      hidePill() {},
      contextSnapshot: () => ({ selection: "", mark: null }),
      imageForBounds: () => ({ inlineData: { mimeType: "image/jpeg", data: "YWJj" } }),
    },
    renderMathIntoElement: (el, text) => { el.textContent = text; },
    listWhiteboardPages: async () => [],
    requestExplainDeeply: async (docId, payload) => {
      explainCalls.push({ docId, payload });
      createdIdx++;
      return {
        id: "wb" + createdIdx,
        document_id: docId,
        page_index: createdIdx,
        source_page: payload.source_page,
        title: "Sheet " + createdIdx,
        prompt: payload.question || "Explain",
        notes_md: `### 1. Step ${createdIdx}\nDetails ${createdIdx}`,
        diagram_svg: '<svg viewBox="0 0 760 400"><rect width="10" height="10"/></svg>',
        has_image: false,
        image_url: null,
        created_at: 1700000000 + createdIdx,
      };
    },
    requestEditWhiteboardPage: async (docId, pageId, payload) => {
      editCalls.push({ docId, pageId, payload });
      if (payload.restore_title !== undefined) {
        return {
          id: pageId,
          document_id: docId,
          page_index: 1,
          source_page: 3,
          title: payload.restore_title,
          prompt: "Restored",
          notes_md: payload.restore_notes_md,
          diagram_svg: payload.restore_diagram_svg,
          has_image: false,
          image_url: null,
          created_at: 1700000001,
        };
      }
      return {
        id: pageId,
        document_id: docId,
        page_index: 1,
        source_page: 3,
        title: "Edited: " + payload.instruction,
        prompt: payload.instruction,
        notes_md: "### 1. Redrawn\nUpdated notes.",
        diagram_svg: '<svg viewBox="0 0 760 400"><circle cx="50" cy="50" r="20"/></svg>',
        has_image: false,
        image_url: null,
        created_at: 1700000001,
      };
    },
    deleteWhiteboardPage: async () => {},
  });

  const source = fs.readFileSync(path.join(__dirname, "../assets/js/whiteboard.js"), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace("export const whiteboard", "const whiteboard");
  vm.runInContext(source, sandbox);

  await vm.runInContext('whiteboard.loadDocument("doc999")', sandbox);

  // 1. Live tool call when no white page exists yet creates White page 1.
  const firstTool = await vm.runInContext(
    'whiteboard.handleLiveToolCall({ mode: "edit_current", instruction: "Sketch the FET circuit" })',
    sandbox,
  );
  assert.equal(firstTool.status, "created");
  assert.equal(firstTool.page_index, 1);
  assert.equal(explainCalls.length, 1);

  // 2. Live tool call with mode="edit_current" edits White page 1 in place.
  const editTool = await vm.runInContext(
    'whiteboard.handleLiveToolCall({ mode: "edit_current", instruction: "Split DC and AC side by side" })',
    sandbox,
  );
  assert.equal(editTool.status, "updated");
  assert.equal(editTool.page_index, 1);
  assert.equal(editTool.title, "Edited: Split DC and AC side by side");
  assert.equal(editCalls.length, 1);
  assert.equal(editCalls[0].pageId, "wb1");

  // 3. Undo edit restores original title/notes/SVG via PATCH restore snapshot.
  const undone = await vm.runInContext('whiteboard.undoEdit("wb1")', sandbox);
  assert.equal(undone.title, "Sheet 1");
  assert.equal(editCalls.length, 2);
  assert.equal(editCalls[1].payload.restore_title, "Sheet 1");

  // 4. Live tool call with mode="new_page" stacks White page 2 below page 1.
  const newPageTool = await vm.runInContext(
    'whiteboard.handleLiveToolCall({ mode: "new_page", instruction: "Add a numerical example" })',
    sandbox,
  );
  assert.equal(newPageTool.status, "created");
  assert.equal(newPageTool.page_index, 2);
  assert.equal(explainCalls.length, 2);
  assert.equal(explainCalls[1].payload.continue_from_page_id, "wb1");
});

test("whiteboard renders multi-section handwritten notebook layout with divider column, boxes, and structured undo", async () => {
  const els = new Map();
  const readerPane = makeNode("section", "reader-pane");
  for (const id of [
    "workspace",
    "whiteboard-workspace",
    "whiteboard-empty",
    "whiteboard-stack",
    "whiteboard-back-pdf-btn",
    "mode-pdf-btn",
    "mode-whiteboard-btn",
    "whiteboard-count",
    "selection-pill",
  ]) {
    els.set(id, makeNode("div", id));
  }

  const editCalls = [];
  const samplePage = {
    id: "nb1",
    document_id: "doc77",
    page_index: 1,
    source_page: 2,
    title: "Transistor Switch : Circuit diagram and operation with the load",
    prompt: "Explain transistor switch",
    notes_md: "Summary",
    diagram_svg: '<svg viewBox="0 0 380 220"><line x1="10" y1="10" x2="100" y2="10"/></svg>',
    sections: [
      {
        number: 1,
        heading: "Given circuit (from the question):",
        layout: "diagram_left_values_right",
        diagram_svg: '<svg viewBox="0 0 380 220"><line x1="10" y1="10" x2="100" y2="10"/></svg>',
        bullets: [],
        right_heading: "Given values:",
        right_bullets: ["$V_{CC} = 12\\,\\text{V}$", "$\\beta = 145$"],
        right_note: "",
        summary: "",
      },
      {
        number: 3,
        heading: "OFF state (Cutoff):",
        layout: "diagram_bullets_divider_note",
        diagram_svg: '<svg viewBox="0 0 380 220"><circle cx="90" cy="90" r="20"/></svg>',
        bullets: ["$V_i < 0.5\\,\\text{V}$", "$I_B = 0$"],
        right_heading: "",
        right_bullets: [],
        right_note: "Base-emitter junction is not forward biased.",
        summary: "",
      },
      {
        number: 5,
        heading: "Power dissipation:",
        layout: "notes_left_boxes_right",
        diagram_svg: "",
        bullets: ["$P \\approx 0$ in cutoff"],
        right_heading: "",
        right_bullets: [],
        right_note: "",
        summary: "Load receives almost all the power.",
      },
    ],
    boxes: [
      { heading: "Conclusion:", body: "Almost zero power loss.", bullets: [] },
      { heading: "Remark:", body: "", bullets: ["Required $V_i \\approx 23\\,\\text{V}$."] },
    ],
    has_image: false,
    image_url: null,
    created_at: 1700000100,
  };

  function walkClasses(node, set = new Set()) {
    if (!node) return set;
    for (const c of String(node.className || "").split(/\s+/).filter(Boolean)) set.add(c);
    for (const child of node.children || []) walkClasses(child, set);
    return set;
  }

  const sandbox = vm.createContext({
    document: {
      getElementById: id => els.get(id) || null,
      querySelector: sel => (sel === ".reader-pane" ? readerPane : null),
      createElement: tag => makeNode(tag),
      importNode: node => node,
    },
    DOMParser: class {
      parseFromString() {
        return { documentElement: { nodeName: "svg", classList: { add() {}, remove() {} } } };
      }
    },
    viewer: { documentId: "doc77", docType: "pdf", currentPage: 2, pageReady: true, setPage() {} },
    watcher: {
      hidePill() {},
      contextSnapshot: () => ({ selection: "", mark: null }),
      imageForBounds: () => ({ inlineData: { mimeType: "image/jpeg", data: "YWJj" } }),
    },
    renderMathIntoElement: (el, text) => { el.textContent = text; },
    listWhiteboardPages: async () => [samplePage],
    requestExplainDeeply: async () => samplePage,
    requestEditWhiteboardPage: async (_docId, pageId, payload) => {
      editCalls.push({ pageId, payload });
      if (payload.restore_sections_json) {
        const parsed = JSON.parse(payload.restore_sections_json);
        return { ...samplePage, sections: parsed.sections, boxes: parsed.boxes };
      }
      return { ...samplePage, title: "Updated Switch Sheet", sections: [samplePage.sections[0]], boxes: [] };
    },
    deleteWhiteboardPage: async () => {},
  });

  const source = fs.readFileSync(path.join(__dirname, "../assets/js/whiteboard.js"), "utf8")
    .replace(/^import .*;\r?\n/gm, "")
    .replace("export const whiteboard", "const whiteboard");
  vm.runInContext(source, sandbox);

  await vm.runInContext('whiteboard.loadDocument("doc77")', sandbox);
  const stack = els.get("whiteboard-stack");
  const classes = walkClasses(stack);
  assert.ok(classes.has("wb-notebook-paper"), "expected cream handwritten notebook paper container");
  assert.ok(classes.has("wb-paper-title"), "expected underlined handwritten page title");
  assert.ok(classes.has("layout-diagram_left_values_right"), "expected Section 1 diagram+values layout");
  assert.ok(classes.has("layout-diagram_bullets_divider_note"), "expected 3-column divider layout");
  assert.ok(classes.has("wb-sec-divider-col"), "expected vertical blue pen divider column");
  assert.ok(classes.has("layout-notes_left_boxes_right"), "expected final section + boxes layout");
  assert.ok(classes.has("wb-callout-box"), "expected blue-bordered Conclusion/Remark boxes");

  await vm.runInContext('whiteboard.editPage("nb1", "Revise Section 3")', sandbox);
  const restored = await vm.runInContext('whiteboard.undoEdit("nb1")', sandbox);
  assert.equal(restored.sections.length, 3);
  assert.equal(restored.boxes.length, 2);
  assert.ok(editCalls[1].payload.restore_sections_json, "Undo must persist restore_sections_json");
});
