const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const readJs = name => fs.readFileSync(path.join(__dirname, "../assets/js", name), "utf8");

test("math helper escapes HTML and uses KaTeX when available", () => {
  const source = readJs("math.js").replaceAll("export function ", "function ");
  const el = { textContent: "", innerHTML: "" };
  const calls = [];
  const sandbox = vm.createContext({
    katex: {
      renderToString(expr, opts) {
        calls.push({ expr, displayMode: opts.displayMode });
        return `<math>${expr}</math>`;
      },
    },
  });
  vm.runInContext(source, sandbox);
  sandbox.el = el;

  vm.runInContext('renderMathIntoElement(el, "<script>x</script> and $a+b$ and $$c^2$$")', sandbox);
  assert.equal(el.innerHTML, "&lt;script&gt;x&lt;/script&gt; and <math>a+b</math> and <math>c^2</math>");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].displayMode, false);
  assert.equal(calls[1].displayMode, true);

  delete sandbox.katex;
  vm.runInContext('renderMathIntoElement(el, "<b>plain</b>")', sandbox);
  assert.equal(el.textContent, "<b>plain</b>");
});

test("api client deletes owned documents", async () => {
  const calls = [];
  const source = readJs("api.js").replaceAll("export async function ", "async function ");
  const sandbox = vm.createContext({
    encodeURIComponent,
    fetch: async (url, opts = {}) => {
      calls.push({ url, opts });
      return { ok: true, status: 204, json: async () => null };
    },
  });
  vm.runInContext(source, sandbox);

  await vm.runInContext('deleteDocument("doc/1")', sandbox);
  assert.equal(calls[0].url, "/api/documents/doc%2F1");
  assert.equal(calls[0].opts.method, "DELETE");
  assert.equal(calls[0].opts.credentials, "same-origin");
});

test("memory client clear resets state and notifies subscribers", async () => {
  const calls = [];
  const source = readJs("memory-client.js")
    .replace("export class MemoryClient", "class MemoryClient")
    .replace("export const memoryClient = new MemoryClient();", "");
  const sandbox = vm.createContext({
    AbortController,
    encodeURIComponent,
    fetch: async (url, opts = {}) => {
      calls.push({ url, method: opts.method || "GET" });
      if ((opts.method || "GET") === "DELETE") return { ok: true, status: 204 };
      return {
        ok: true,
        status: 200,
        json: async () => ({ summary: "Topics: Algebra\nStruggles: None\nResolved: Signs\nNext: Practice", turn_count: 10, updated_at: 1700000000 }),
      };
    },
  });
  const MemoryClient = vm.runInContext(source + "\nMemoryClient", sandbox);
  const client = new MemoryClient(5);
  const updates = [];
  client.subscribe(snap => updates.push(snap));

  await client.openDocument("doc42");
  assert.equal(client.getSnapshot().available, true);
  assert.equal(client.getSnapshot().turnCount, 10);

  assert.equal(await client.clear(), true);
  assert.deepEqual(calls.at(-1), { url: "/api/documents/doc42/memory", method: "DELETE" });
  assert.equal(client.getSummary(), "");
  assert.equal(client.getSnapshot().turnCount, 0);
  assert.equal(updates.at(-1).summary, "");
});

test("source citation chip renders as a button that jumps to the cited PDF page", () => {
  const appended = [];
  const jumped = [];
  const bubble = { append: (...nodes) => appended.push(...nodes) };
  const makeNode = tag => ({
    tag,
    className: "",
    textContent: "",
    title: "",
    parentElement: bubble,
    listeners: {},
    append(...nodes) {
      for (const node of nodes) {
        if (typeof node === "string") this.textContent += node;
        else if (node && typeof node.text === "string") this.textContent += node.text;
      }
    },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelector() { return null; },
    replaceChildren() {},
  });
  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, { ...makeNode("div"), scrollTop: 0, scrollHeight: 0 });
    return elements.get(id);
  };
  const sandbox = vm.createContext({
    viewer: { docType: "pdf", currentPage: 5, setPage: page => jumped.push(page) },
    document: { getElementById: getEl, querySelector: getEl, createElement: makeNode, createTextNode: text => ({ text }), addEventListener() {} },
    renderMathIntoElement() {},
  });
  const source = readJs("tutor-chat.js")
    .replace(/^import .*;\r?\n/gm, "")
    .replace("export const chat", "const chat");
  vm.runInContext(source, sandbox);

  sandbox.onComplete = () => [{ page: 2, quote: "Multiply each term inside brackets." }];
  vm.runInContext('chat.receive({ outputTranscription: { text: "See PDF page 2." }, turnComplete: true }, onComplete)', sandbox);

  const citation = appended.find(node => node.tag === "button" && node.className === "citation-btn");
  assert.ok(citation, "expected clickable citation button");
  assert.equal(citation.textContent, "Source · PDF page 2");
  citation.listeners.click();
  assert.deepEqual(jumped, [2]);
});

test("tutor chat loadHistory renders user and assistant bubbles and applies math only to assistant", () => {
  const createdBubbles = [];
  const mathCalls = [];
  const makeNode = tag => ({
    tag,
    className: "",
    textContent: "",
    children: [],
    listeners: {},
    append(...nodes) {
      this.children.push(...nodes);
      for (const node of nodes) {
        if (typeof node === "string") this.textContent += node;
      }
    },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    querySelector() { return null; },
    replaceChildren(...nodes) { this.children = [...nodes]; },
  });
  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) {
      const node = { ...makeNode("div"), scrollTop: 0, scrollHeight: 120 };
      if (id === "chat-messages") {
        const origAppend = node.append.bind(node);
        node.append = (...args) => {
          createdBubbles.push(...args);
          origAppend(...args);
        };
      }
      elements.set(id, node);
    }
    return elements.get(id);
  };
  const sandbox = vm.createContext({
    viewer: { docType: "pdf", currentPage: 1 },
    document: {
      getElementById: getEl,
      querySelector: getEl,
      createElement: makeNode,
      createTextNode: text => ({ text }),
      addEventListener() {},
    },
    renderMathIntoElement(el, text) {
      mathCalls.push({ el, text });
    },
  });
  const source = readJs("tutor-chat.js")
    .replace(/^import .*;\r?\n/gm, "")
    .replace("export const chat", "const chat");
  vm.runInContext(source, sandbox);

  sandbox.savedTurns = [
    { role: "user", content: "What is $x^2$?" },
    { role: "assistant", content: "It is $x$ times $x$." },
    { role: "system", content: "ignored" },
    { role: "user", content: "   " },
  ];
  vm.runInContext("chat.loadHistory(savedTurns)", sandbox);

  assert.equal(createdBubbles.length, 2);
  assert.equal(createdBubbles[0].className, "bubble user");
  assert.equal(createdBubbles[0].children[0].textContent, "What is $x^2$?");
  assert.equal(createdBubbles[1].className, "bubble assistant");
  assert.equal(createdBubbles[1].children[0].textContent, "It is $x$ times $x$.");
  assert.equal(mathCalls.length, 1);
  assert.equal(mathCalls[0].text, "It is $x$ times $x$.");
});

test("reader toolbar zoom buttons update readout and reset zoom", () => {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id,
      style: { width: "300px", height: "400px" },
      width: 600,
      height: 800,
      scrollLeft: 0,
      scrollTop: 0,
      clientHeight: 500,
      textContent: "",
      disabled: false,
      listeners: {},
      addEventListener(name, fn) { this.listeners[name] = fn; },
      getContext: () => ({ clearRect() {} }),
      contains: () => true,
      getBoundingClientRect() {
        const scale = Number((element("page-stack").style.transform || element("page-container").style.transform)?.match(/scale\((.*)\)/)?.[1] || 1);
        return { left: 0, top: 0, width: 300 * scale, height: 400 * scale };
      },
    });
    return elements.get(id);
  }
  const sandbox = vm.createContext({
    document: { getElementById: element },
    window: { getSelection: () => null },
    Node: { TEXT_NODE: 3 },
    setTimeout: () => 1,
    clearTimeout() {},
  });
  const source = readJs("document-viewer.js")
    .replace(/^import .*;\r?\n/gm, "")
    .replace(/pdfjsLib.GlobalWorkerOptions.workerSrc = new URL\([\s\S]*?\)\.href;/, "")
    .replace("export const viewer", "const viewer");
  vm.runInContext(source, sandbox);
  vm.runInContext("pageReady = true; syncZoomSize()", sandbox);

  assert.equal(element("zoom-readout").textContent, "100%");
  element("zoom-in").listeners.click();
  assert.equal(element("zoom-readout").textContent, "125%");
  element("zoom-out").listeners.click();
  assert.equal(element("zoom-readout").textContent, "100%");
  element("zoom-in").listeners.click();
  element("zoom-readout").listeners.click();
  assert.equal(element("zoom-readout").textContent, "100%");
});
