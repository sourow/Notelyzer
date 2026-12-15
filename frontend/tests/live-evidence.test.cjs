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
