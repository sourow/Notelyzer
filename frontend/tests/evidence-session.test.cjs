const assert = require("node:assert/strict");
const { test } = require("node:test");


function callStub() {
  return {
    audioSeconds: 0,
    stream: false,
    sendParts() {},
    sendToolResponse() {},
  };
}

test("invalidation releases the pending turn for the next question", async () => {
  const { EvidenceSession } = await import("../assets/js/evidence-session.js");
  const context = { ready: true, documentId: "0123456789ab", page: 1, revision: 0, selection: "" };
  const evidence = new EvidenceSession(callStub(), () => context);

  assert.equal(evidence.typed("Explain the first step"), "r1");
  evidence.invalidate();

  assert.equal(evidence.pending, 0);
  assert.equal(evidence.typed("Explain the next step"), "r2");
  evidence.close();
});

test("a question reference keeps its frozen target when evidence changes", async () => {
  const { EvidenceSession } = await import("../assets/js/evidence-session.js");
  const context = { ready: true, documentId: "0123456789ab", page: 6, revision: 1, selection: "changed during setup" };
  const evidence = new EvidenceSession(callStub(), () => context);
  const frozen = { ready: true, documentId: context.documentId, page: 6, revision: 0, selection: "original" };

  const ref = evidence.typed("Where did we learn that?", frozen);
  assert.equal(ref, "r1");
  assert.equal(evidence.active.selection, "original");
  assert.equal(evidence.active.revision, 0);
  assert.equal(evidence.matches(evidence.active), false);
  evidence.close();
});
