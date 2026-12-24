const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");

function loadMemoryClient(fetchImpl) {
  const source = fs.readFileSync(
    path.join(__dirname, "../assets/js/memory-client.js"),
    "utf8",
  )
    .replace("export class MemoryClient", "class MemoryClient")
    .replace("export const memoryClient = new MemoryClient();", "");
  const sandbox = vm.createContext({
    AbortController,
    encodeURIComponent,
    fetch: fetchImpl,
  });
  return vm.runInContext(source + "\nMemoryClient", sandbox);
}

test("batches every 5 completed chats and flushes remainder on call end or close", async () => {
  const calls = [];
  const summary5 = "Topics: Algebra (page 2)\nStruggles: None\nResolved: 5 turns\nNext: None";
  const summary6 = "Topics: Algebra (page 3)\nStruggles: None\nResolved: 6 turns\nNext: None";
  let postCount = 0;

  const MemoryClient = loadMemoryClient(async (url, opts = {}) => {
    calls.push({ url, method: opts.method || "GET", body: opts.body ? JSON.parse(opts.body) : null, keepalive: Boolean(opts.keepalive) });
    if ((opts.method || "GET") === "GET") {
      return { ok: true, status: 200, json: async () => ({ summary: "Topics: Prior (page 1)" }) };
    }
    postCount++;
    return { ok: true, status: 200, json: async () => ({ summary: postCount === 1 ? summary5 : summary6 }) };
  });

  const client = new MemoryClient(5);
  assert.equal(await client.openDocument("doc123456789"), "Topics: Prior (page 1)");
  assert.equal(client.getSummary(), "Topics: Prior (page 1)");

  for (let i = 1; i <= 4; i++) {
    client.recordExchange("Question " + i, "Answer " + i, i);
  }
  assert.equal(calls.filter(c => c.method === "POST").length, 0, "must wait for 5 completed chats");

  client.recordExchange("Question 5", "Answer 5", 5);
  await new Promise(resolve => setImmediate(resolve));
  const postsAfterFive = calls.filter(c => c.method === "POST");
  assert.equal(postsAfterFive.length, 1);
  assert.equal(postsAfterFive[0].body.turns.length, 10);
  assert.equal(client.getSummary(), summary5);

  client.recordExchange("Question 6", "Answer 6", 6);
  assert.equal(await client.flush(), true);
  assert.equal(client.getSummary(), summary6);

  client.recordExchange("Question 7", "Answer 7", 7);
  client.closeDocument();
  const finalPost = calls.filter(c => c.method === "POST").at(-1);
  assert.equal(finalPost.keepalive, true);
  assert.equal(finalPost.body.turns.length, 2);
  assert.equal(client.getSummary(), "");
});

test("silently disables on 404 and aborts stale reads on document switch", async () => {
  const aborted = [];
  let resolveFirst;
  const MemoryClient = loadMemoryClient((url, opts = {}) => {
    if (url.includes("disabled")) {
      return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
    }
    if (url.includes("doc-a")) {
      return new Promise((_, reject) => {
        opts.signal.addEventListener("abort", () => {
          aborted.push(url);
          reject(new Error("aborted"));
        });
        resolveFirst = reject;
      });
    }
    return Promise.resolve({ ok: true, status: 200, json: async () => ({ summary: "Topics: Doc B" }) });
  });

  const client = new MemoryClient(5);
  assert.equal(await client.openDocument("disabled"), "");
  assert.equal(client.enabled, false);
  client.recordExchange("Q", "A", 1);
  assert.equal(await client.flush(), false);

  const first = client.openDocument("doc-a");
  const second = await client.openDocument("doc-b");
  await first;
  assert.equal(aborted.length, 1);
  assert.equal(second, "Topics: Doc B");
  assert.equal(client.getSummary(), "Topics: Doc B");
});
