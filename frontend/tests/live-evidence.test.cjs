const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

const source = name => fs.readFileSync(path.join(__dirname, "../assets/js", name), "utf8");

function loadCitations() {
  const element = { addEventListener() {}, replaceChildren() {} };
  const context = vm.createContext({
    document: {
      getElementById: () => element, querySelector: () => element,
      createElement: () => ({}), addEventListener() {},
    },
  });
  return vm.runInContext(source("tutor-chat.js").replace(/^import .*;\r?\n/gm, "")
    .replace("export const chat", "const chat") + "\ncitedPassages", context);
}

test("display only passages identified by the completed transcript", () => {
  const cite = loadCitations();
  const page2 = { page: 2, quote: "Multiply by the outside factor." };
  const page4 = { page: 4, quote: "Group the terms before division." };
  const also2 = { page: 2, quote: "The same factor applies to all terms." };
  const results = (text, candidates) => [...cite(text, candidates)];
  assert.deepEqual(results("The definition is on PDF page two.", [page2, page4]), [page2]);
  assert.deepEqual(results("See page 4.", [page2, page4]), [page4]);
  assert.deepEqual(results("See page 20.", [page2, page4]), []);
  assert.deepEqual(results("See page two hundred.", [page2, page4]), []);
  assert.deepEqual(results("No earlier source was found.", [page2, page4]), []);
  assert.deepEqual(results("Maybe page 2 or page 4.", [page2, page4]), []);
  assert.deepEqual(results("On page 2.", [page2, also2]), []);
  assert.deepEqual(results("On page 2 it says “the outside factor”.", [page2, also2]), [page2]);
});

for (const evidence of [false, true]) {
  test("Live exchanges stay on the negotiated socket, evidence=" + evidence, async () => {
    const sent = [], requested = [], frames = [], contents = [];
    let socket;
    class Socket {
      static OPEN = 1;
      readyState = Socket.OPEN;
      constructor() {
        socket = this;
        queueMicrotask(() => this.onopen());
      }
      send(data) {
        const msg = JSON.parse(data);
        sent.push(msg);
        if (msg.setup) queueMicrotask(() => this.emit({ setupComplete: {} }));
      }
      emit(msg) { this.onmessage({ data: JSON.stringify(msg) }); }
      close() { this.readyState = 3; }
    }
    const context = vm.createContext({
      AbortController, setTimeout, clearTimeout, WebSocket: Socket,
      AudioContext: class { async resume() {} async close() {} },
      fetch: async url => {
        requested.push(url);
        return { ok: true, json: async () => ({
          token: "mock", model: "models/mock",
          ...(evidence ? { document_evidence: true, term_helper: true } : {}),
        }) };
      },
    });
    const Session = vm.runInContext(source("live-session.js").replace("export class", "class")
      .replace("import.meta.url", '"http://localhost/live-session.js"') + "\nLiveSession", context);
    const session = new Session(content => contents.push(content), () => {}, msg => frames.push(msg));
    await session.ready;
    assert.deepEqual(requested, ["/api/voice/live-token?document_evidence=1"]);
    assert.equal(session.documentEvidence, evidence);
    assert.equal(session.termHelper, evidence);
    socket.emit({ toolCall: { functionCalls: [{ name: "find_supporting_passage", id: "id1" }] } });
    socket.emit({ toolCallCancellation: { ids: ["id1"] } });
    socket.emit({ voiceActivity: {} });
    socket.emit({ serverContent: { outputTranscription: { text: "Still streaming" } } });
    assert.equal(frames.length, evidence ? 3 : 0);
    assert.equal(contents[0].outputTranscription.text, "Still streaming");
    const output = { status: "no_match", passages: [] };
    assert.equal(session.sendToolResponse("id1", "find_supporting_passage", output), evidence);
    if (evidence) assert.deepEqual(sent[1], {
      toolResponse: { functionResponses: [{ id: "id1", name: "find_supporting_passage", response: { output } }] },
    });
    assert.equal(sent.length, evidence ? 2 : 1);
    session.close();
    assert.equal(session.sendToolResponse("id1", "find_supporting_passage", output), false);
  });
}

test("voice-controls debounces scroll sync by 450ms, flushes atomically on fast question, and sends jump immediately", async () => {
  const sentParts = [];
  const timers = new Map();
  let nextTimerId = 1;
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: "",
      listeners: {},
      classList: { toggle() {} },
      addEventListener(name, fn) { this.listeners[name] = fn; },
      setAttribute() {},
    });
    return elements.get(id);
  }
  let onPageChangedCb = null;
  let currentPage = 1;
  class LiveSession {
    constructor(onContent, onClose) {
      this.onClose = onClose;
      this.connected = true;
      this.ready = Promise.resolve();
    }
    sendParts(parts, turnComplete = false) {
      sentParts.push({ parts, turnComplete });
    }
    stopPlayback() {}
    close(reason = "") { this.connected = false; this.onClose(reason); }
  }
  const chatObj = { finishAnswer() {}, receive() {} };
  const sandbox = vm.createContext({
    LiveSession,
    document: { getElementById: element, addEventListener() {} },
    window: { addEventListener() {} },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    viewer: {
      pageReady: true,
      pageCount: 6,
      get currentPage() { return currentPage; },
      get pageContext() { return "Page " + currentPage + " text"; },
      onPageChanged(cb) { onPageChangedCb = cb; },
      getSelection: () => "",
    },
    watcher: {
      imageForBounds: (_b, p) => ({ inlineData: { mimeType: "image/jpeg", data: "page-" + p } }),
      contextSnapshot: () => ({ selection: "", mark: null }),
    },
    chat: chatObj,
  });
  vm.runInContext(
    source("voice-controls.js").replace(/^import .*;\r?\n/gm, "").replace("export function", "function"),
    sandbox,
  );

  // Open socket via first question on page 1.
  assert.equal(await chatObj.sendQuestion("Question on page 1", "", null), true);
  assert.equal(sentParts.length, 1);

  // Fast scroll across pages 2 -> 3 -> 4 must NOT send intermediate images immediately.
  currentPage = 2; onPageChangedCb(2, { reason: "scroll" });
  currentPage = 3; onPageChangedCb(3, { reason: "scroll" });
  currentPage = 4; onPageChangedCb(4, { reason: "scroll" });
  assert.equal(sentParts.length, 1, "scroll must debounce page image sync");
  assert.equal(timers.size, 1);
  const [[timerId, timerEntry]] = [...timers.entries()];
  assert.equal(timerEntry.ms, 450);

  // Asking a question BEFORE 450ms expires must atomically include page 4 image/text and cancel timer.
  assert.equal(await chatObj.sendQuestion("Explain page 4", "", null), true);
  assert.equal(timers.size, 0, "pending scroll debounce timer must be cancelled after atomic flush");
  assert.equal(sentParts.length, 2);
  const flushedText = sentParts[1].parts.map(p => p.text || "").join("\n");
  assert.ok(flushedText.includes("page 4 of 6"), "question must carry new page 4 context");
  assert.ok(sentParts[1].parts.some(p => p.inlineData?.data === "page-4"));

  // Scrolling to page 5 and letting the 450ms timer fire sends exactly one silent update.
  currentPage = 5; onPageChangedCb(5, { reason: "scroll" });
  assert.equal(sentParts.length, 2);
  const [[t5Id, t5]] = [...timers.entries()];
  timers.delete(t5Id);
  t5.fn();
  assert.equal(sentParts.length, 3);
  assert.equal(sentParts[2].turnComplete, false);
  assert.ok(sentParts[2].parts.some(p => p.inlineData?.data === "page-5"));

  // Citation jump to page 2 sends immediately without debouncing.
  currentPage = 2; onPageChangedCb(2, { reason: "jump" });
  assert.equal(timers.size, 0);
  assert.equal(sentParts.length, 4);
  assert.ok(sentParts[3].parts.some(p => p.inlineData?.data === "page-2"));
});

test("LiveSession with whiteboardLive opts into whiteboard_live=1 and handles tool responses even when documentEvidence is off", async () => {
  const sent = [], requested = [], frames = [];
  let socket;
  class Socket {
    static OPEN = 1;
    readyState = Socket.OPEN;
    constructor() {
      socket = this;
      queueMicrotask(() => this.onopen());
    }
    send(data) {
      const msg = JSON.parse(data);
      sent.push(msg);
      if (msg.setup) queueMicrotask(() => this.emit({ setupComplete: {} }));
    }
    emit(msg) { this.onmessage({ data: JSON.stringify(msg) }); }
    close() { this.readyState = 3; }
  }
  const context = vm.createContext({
    AbortController, setTimeout, clearTimeout, WebSocket: Socket,
    AudioContext: class { async resume() {} async close() {} },
    fetch: async url => {
      requested.push(url);
      return {
        ok: true,
        json: async () => ({ token: "mock", model: "models/mock", whiteboard_live: true }),
      };
    },
  });
  const Session = vm.runInContext(
    source("live-session.js").replace("export class", "class")
      .replace("import.meta.url", '"http://localhost/live-session.js"') + "\nLiveSession",
    context,
  );
  const session = new Session(() => {}, () => {}, msg => frames.push(msg), { whiteboardLive: true });
  await session.ready;
  assert.deepEqual(requested, ["/api/voice/live-token?document_evidence=1&whiteboard_live=1"]);
  assert.equal(session.documentEvidence, false);
  assert.equal(session.whiteboardLive, true);
  socket.emit({
    toolCall: { functionCalls: [{ name: "update_whiteboard", id: "wb1", args: { mode: "edit_current", instruction: "Redraw" } }] },
  });
  assert.equal(frames.length, 1);
  assert.equal(session.sendToolResponse("wb1", "update_whiteboard", { status: "updated" }), true);
  assert.deepEqual(sent[1], {
    toolResponse: { functionResponses: [{ id: "wb1", name: "update_whiteboard", response: { output: { status: "updated" } } }] },
  });
  session.close();
});
