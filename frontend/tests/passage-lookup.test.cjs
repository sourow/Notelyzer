const assert = require("node:assert/strict");
const { test } = require("node:test");

const TOOL = "find_supporting_passage";
const doc = "0123456789ab";
const passage = { page: 2, start: 30, end: 41, quote: "Café slopes" };
const result = { status: "found", passages: [passage] };
const tick = () => new Promise(resolve => setImmediate(resolve));

function turn(ref, extras = {}) {
  return { ref, documentId: doc, page: 6, usePriorHint: false, ...extras };
}

function call(id, ref, overrides = {}) {
  return { id, name: TOOL, args: { query: "slope", scope: "earlier_pages", context_ref: ref }, ...overrides };
}

async function setup(t) {
  const { PassageLookup } = await import("../assets/js/passage-lookup.js");
  const requests = [], responses = [];
  let visible = true;
  t.mock.method(globalThis, "fetch", (url, { signal, method, body }) => new Promise((resolve, reject) => {
    // Resolving after cancellation exercises the same race as a late response body.
    requests.push({ url, signal, method, body: JSON.parse(body),
      reply(data, status = 200) { resolve({ ok: status === 200, status, json: async () => data }); },
      fail() { reject(new TypeError("Request failed")); },
    });
  }));
  const lookup = new PassageLookup((id, name, output) => responses.push({ id, name, output }), () => visible);
  t.after(() => lookup.close());
  return { lookup, requests, responses, changePage() { visible = false; } };
}

test("one verified result per question and socket call ID", async t => {
  const { lookup, responses, requests } = await setup(t);
  const original = turn("r1");
  lookup.begin(original);
  lookup.handle([call("a", "r1"), call("a", "r1"), call("b", "r1")]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "/api/documents/" + doc + "/supporting-passage");
  assert.equal(requests[0].method, "POST");
  assert.deepEqual(requests[0].body, { query: "slope", scope: "earlier_pages", anchor_page: 6 });
  requests[0].reply(result);
  await tick();
  lookup.handle([call("a", "r1")]);
  assert.deepEqual(responses, [
    { id: "b", name: TOOL, output: { status: "limit_reached" } },
    { id: "a", name: TOOL, output: { status: "found", passages: [{ page: 2, quote: passage.quote }] } },
  ]);
  assert.deepEqual(lookup.complete(original, "PDF page 2.", false), [passage]);
  assert.deepEqual(lookup.complete(original, "duplicate completion", true), []);
  assert.equal(requests.length, 1);
});

test("stale references and unsupported tool fields never trigger a search", async t => {
  const { lookup, responses, requests } = await setup(t);
  lookup.begin(turn("r2"));
  lookup.handle([call("a", "r1"), call("b", "r2", { name: "unknown" }),
    call("c", "r2", { args: { query: "slope", scope: "open_document", context_ref: "r2", documentId: "other" } })]);
  assert.deepEqual(responses.map(r => r.output.status), ["context_changed", "invalid_request", "invalid_request"]);
  assert.equal(requests.length, 0);
});

for (const action of ["cancel", "replace", "close", "page change", "timeout"]) {
  test("a late success after " + action + " cannot attach evidence", async t => {
    const { lookup, requests, responses, changePage } = await setup(t);
    const original = turn("r1");
    if (action === "timeout") t.mock.timers.enable({ apis: ["setTimeout"] });
    lookup.begin(original);
    lookup.handle([call("a", "r1")]);
    if (action === "cancel") lookup.cancel(["a"]);
    if (action === "replace") lookup.begin(turn("r2"));
    if (action === "close") lookup.close();
    if (action === "page change") changePage();
    if (action === "timeout") t.mock.timers.tick(5000);
    if (action !== "page change") assert.equal(requests[0].signal.aborted, true);
    requests[0].reply(result);
    await tick();
    const expected = { cancel: [], replace: ["context_changed"], close: [],
      "page change": ["context_changed"], timeout: ["unavailable"] };
    assert.deepEqual(responses.map(r => r.output.status), expected[action]);
    assert.deepEqual(lookup.complete(original, "late answer", false), []);
  });
}

test("backend statuses and transport failures settle the call", async t => {
  const { lookup, requests, responses } = await setup(t);
  const cases = [
    ["no_match", 200, { status: "no_match", passages: [] }],
    ["no_text", 200, { status: "no_text", passages: [] }],
    ["invalid_request", 422, {}], ["unavailable", 503, {}],
    ["unavailable", 200, { status: "found", passages: [{ ...passage, page: 7 }] }],
    ["unavailable", 0, null],
  ];
  for (const [i, [expected, status, data]] of cases.entries()) {
    const ref = "r" + i;
    lookup.begin(turn(ref));
    lookup.handle([call("call" + i, ref)]);
    if (status) requests[i].reply(data, status);
    else requests[i].fail();
    await tick();
    assert.equal(responses[i].output.status, expected);
  }
});

test("only the already-ready hint from the preceding applicable answer is used", async t => {
  const { lookup, requests } = await setup(t);
  const first = turn("r1");
  lookup.begin(first);
  lookup.complete(first, "This is a slope.", true);
  assert.equal(requests[0].url, "/api/tutor/term-hint");
  assert.deepEqual(requests[0].body, { transcript: "This is a slope." });
  requests[0].reply({ term: "slope" });
  await tick();
  const next = turn("r2", { usePriorHint: true });
  lookup.begin(next);
  lookup.handle([call("b", "r2")]);
  assert.equal(requests[1].body.term_hint, "slope");
  requests[1].reply(result);
  await tick();
  lookup.complete(next, "This is rise over run.", true);
  lookup.begin(turn("r3", { usePriorHint: true }));
  assert.equal(requests[2].signal.aborted, true);
  lookup.handle([call("c", "r3")]);
  assert.equal(requests[3].body.term_hint, undefined);
  requests[2].reply({ term: "rise over run" });
  requests[3].reply(result);
  await tick();
  lookup.begin(turn("r4", { usePriorHint: true }));
  lookup.handle([call("d", "r4")]);
  assert.equal(requests[4].body.term_hint, undefined);
});
