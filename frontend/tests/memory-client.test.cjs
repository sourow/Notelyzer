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

test("discardDocument aborts in-flight work and drops pending turns without flushing", async () => {
  const calls = [];
  const aborted = [];
  const MemoryClient = loadMemoryClient((url, opts = {}) => {
    calls.push({ url, method: opts.method || "GET", keepalive: Boolean(opts.keepalive) });
    if ((opts.method || "GET") === "GET") {
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ summary: "Topics: Doc A", turn_count: 4, updated_at: 1700000000 }),
      });
    }
    return new Promise((_, reject) => {
      opts.signal?.addEventListener("abort", () => {
        aborted.push(url);
        reject(new Error("aborted"));
      });
    });
  });

  const client = new MemoryClient(5);
  await client.openDocument("doc-delete-me");
  client.recordExchange("Q1", "A1", 1);
  client.recordExchange("Q2", "A2", 1);

  client.discardDocument();
  assert.equal(calls.filter(c => c.method === "POST").length, 0, "discardDocument must not flush");
  assert.equal(client.documentId, null);
  assert.equal(client.getSummary(), "");
  assert.equal(client.flushing, false);

  // Also verify an in-flight manual flush is aborted cleanly on discardDocument.
  await client.openDocument("doc-inflight");
  client.recordExchange("Q1", "A1", 1);
  const inflight = client.flush();
  assert.equal(client.flushing, true);
  client.discardDocument();
  assert.equal(client.flushing, false);
  await inflight;
  assert.equal(aborted.length, 1);
});

test("rapid session switch flushes A with keepalive, isolates late responses, and notifies sidebar updates", async () => {
  const posts = [];
  const docUpdates = [];
  let resolveDocAPost;

  const MemoryClient = loadMemoryClient((url, opts = {}) => {
    const method = opts.method || "GET";
    if (method === "GET") {
      if (url.includes("doc-a")) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ summary: "", turn_count: 0, updated_at: null }) });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ summary: "Topics: Doc B\nStruggles: None\nResolved: Intro\nNext: Quiz", turn_count: 5, updated_at: 1700000100 }),
      });
    }
    posts.push({ url, keepalive: Boolean(opts.keepalive), turns: JSON.parse(opts.body).turns });
    if (url.includes("doc-a")) {
      return new Promise(resolve => {
        resolveDocAPost = () => resolve({
          ok: true,
          status: 200,
          json: async () => ({
            summary: "Topics: Doc A\nStruggles: None\nResolved: 2 turns\nNext: Practice",
            turn_count: 2,
            updated_at: 1700000200,
          }),
        });
      });
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      json: async () => ({
        summary: "Topics: Doc B updated",
        turn_count: 6,
        updated_at: 1700000300,
      }),
    });
  });

  const client = new MemoryClient(5);
  client.onDocumentMemory(update => docUpdates.push(update));

  await client.openDocument("doc-a");
  client.recordExchange("A Q1", "A A1", 1);
  client.recordExchange("A Q2", "A A2", 2);

  // Switch from A -> B before A's background flush settles.
  client.closeDocument();
  assert.equal(client.flushing, false, "flushing flag must reset synchronously on close");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].keepalive, true);
  assert.equal(posts[0].turns.length, 4);

  await client.openDocument("doc-b");
  assert.equal(client.getSummary(), "Topics: Doc B\nStruggles: None\nResolved: Intro\nNext: Quiz");
  assert.equal(client.flushing, false);

  // Now Doc A's late keepalive response arrives while Doc B is active.
  resolveDocAPost();
  await new Promise(resolve => setImmediate(resolve));

  // Doc B's active summary must be completely untouched, while Doc A's sidebar update was emitted.
  assert.equal(client.documentId, "doc-b");
  assert.equal(client.getSummary(), "Topics: Doc B\nStruggles: None\nResolved: Intro\nNext: Quiz");
  assert.equal(client.turnCount, 5);
  const docAUpdate = docUpdates.find(u => u.documentId === "doc-a" && u.turnCount === 2);
  assert.ok(docAUpdate, "expected background document memory update for doc-a");

  // Doc B can still flush its own new turn cleanly.
  client.recordExchange("B Q1", "B A1", 1);
  assert.equal(await client.flush(), true);
  assert.equal(client.getSummary(), "Topics: Doc B updated");
});

test("flush requeues batch with notice on skipped or HTTP failure, and drops batch on no_update", async () => {
  let mode = "skipped";
  const MemoryClient = loadMemoryClient(async (_url, opts = {}) => {
    if ((opts.method || "GET") === "GET") {
      return { ok: true, status: 200, json: async () => ({ summary: null, turn_count: 0, updated_at: null }) };
    }
    if (mode === "skipped") {
      return {
        ok: true,
        status: 200,
        headers: { get: k => (k.toLowerCase() === "x-memory-status" ? "skipped" : null) },
        json: async () => ({ summary: null, turn_count: 0, updated_at: null }),
      };
    }
    if (mode === "error") {
      return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}) };
    }
    if (mode === "no_update") {
      return {
        ok: true,
        status: 200,
        headers: { get: k => (k.toLowerCase() === "x-memory-status" ? "no_update" : null) },
        json: async () => ({ summary: null, turn_count: 0, updated_at: null }),
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: k => (k.toLowerCase() === "x-memory-status" ? "saved" : null) },
      json: async () => ({ summary: "Topics: FET (page 1)\nStruggles: None\nResolved: Load line\nNext: None", turn_count: 2, updated_at: 1700000500 }),
    };
  });

  const client = new MemoryClient(5);
  await client.openDocument("doc-retry");
  client.recordExchange("Explain mark", "AC load line", 1);

  assert.equal(await client.flush(), false);
  assert.equal(client.getSnapshot().pendingExchanges, 1, "skipped batch must stay queued for retry");
  assert.ok(client.getSnapshot().lastNotice.includes("Update now"));

  mode = "error";
  assert.equal(await client.flush(), false);
  assert.equal(client.getSnapshot().pendingExchanges, 1, "HTTP 500 batch must stay queued for retry");

  mode = "saved";
  assert.equal(await client.flush(), true);
  assert.equal(client.getSnapshot().pendingExchanges, 0);
  assert.equal(client.getSnapshot().lastNotice, "");
  assert.ok(client.getSummary().includes("FET"));

  mode = "no_update";
  client.recordExchange("Thanks", "You are welcome", 1);
  assert.equal(await client.flush(), true);
  assert.equal(client.getSnapshot().pendingExchanges, 0, "no_update must not keep retrying chitchat");
  assert.ok(client.getSnapshot().lastNotice.includes("No new study points"));
});
