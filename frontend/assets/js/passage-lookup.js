/** Local evidence work belonging to one Gemini Live socket. */
const TOOL = "find_supporting_passage";
const LOOKUP_MS = 5000;

function post(url, body, signal) {
  return fetch(url, {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function validArgs(args) {
  return args && typeof args.query === "string" && args.query.trim() &&
    [...args.query.trim()].length <= 240 &&
    ["earlier_pages", "open_document"].includes(args.scope) &&
    typeof args.context_ref === "string" && args.context_ref.length > 0 &&
    Object.keys(args).every(key => ["query", "scope", "context_ref"].includes(key));
}

function validPassages(passages, scope, anchorPage) {
  return Array.isArray(passages) && passages.length > 0 && passages.length <= 2 &&
    passages.every(p => p && Number.isInteger(p.page) && p.page > 0 &&
      (scope !== "earlier_pages" || p.page < anchorPage) &&
      Number.isInteger(p.start) && Number.isInteger(p.end) && p.start >= 0 &&
      p.end > p.start && typeof p.quote === "string" && p.quote.trim() &&
      p.end - p.start === [...p.quote].length);
}

export class PassageLookup {
  constructor(sendResponse, isCurrent) {
    this.sendResponse = sendResponse;
    this.isCurrent = isCurrent;
    this.seen = new Set();
    this.current = null;
    this.pending = null;
    this.hintJob = null;
    this.closed = false;
  }

  begin(turn) {
    if (this.closed) return;
    const previous = this.current;
    const useHint = turn.usePriorHint && previous?.completed &&
      previous.turn.documentId === turn.documentId && previous.turn.page === turn.page;
    this.invalidate();
    this.current = {
      turn, previousHint: useHint ? previous.term : null, term: null,
      completed: false, callId: null, passages: [],
    };
  }

  invalidate() {
    this.current = null;
    this.hintJob?.abort();
    this.hintJob = null;
    if (this.pending) this.settle(this.pending, { status: "context_changed" });
  }

  close() {
    this.closed = true;
    this.invalidate();
    this.seen.clear();
  }

  cancel(ids) {
    if (this.closed || !Array.isArray(ids)) return;
    for (const id of ids) {
      if (typeof id !== "string" || !id) continue;
      this.seen.add(id);
      if (this.current?.callId === id) this.current.passages = [];
      if (this.pending?.id === id) this.settle(this.pending, null);
    }
  }

  handle(calls) {
    if (this.closed || !Array.isArray(calls)) return;
    for (const call of calls) {
      if (!call || typeof call.id !== "string" || !call.id || this.seen.has(call.id)) continue;
      this.seen.add(call.id);
      const state = this.current;
      const { id, name, args } = call;
      if (name !== TOOL || !validArgs(args)) {
        this.sendResponse(id, name, { status: "invalid_request" });
      } else if (!state || state.completed || args.context_ref !== state.turn.ref || !this.isCurrent(state.turn)) {
        this.sendResponse(id, name, { status: "context_changed" });
      } else if (state.callId !== null) {
        this.sendResponse(id, name, { status: "limit_reached" });
      } else {
        state.callId = id;
        void this.search(state, call);
      }
    }
  }

  async search(state, { id, name, args }) {
    const { documentId, page } = state.turn;
    const job = { id, name, controller: new AbortController() };
    this.pending = job;
    job.timer = setTimeout(() => {
      const status = this.isCurrent(state.turn) ? "unavailable" : "context_changed";
      this.settle(job, { status });
    }, LOOKUP_MS);
    const body = { query: args.query.trim(), scope: args.scope, anchor_page: page };
    if (state.previousHint) body.term_hint = state.previousHint;
    let output = { status: "unavailable" };
    try {
      const response = await post("/api/documents/" + encodeURIComponent(documentId) + "/supporting-passage",
        body, job.controller.signal);
      if (response.status === 422) output.status = "invalid_request";
      if (response.ok) {
        const result = await response.json();
        if (result.status === "found" && validPassages(result.passages, args.scope, page)) {
          if (this.pending === job && this.isCurrent(state.turn)) {
            state.passages = result.passages;
            output = { status: "found", passages: result.passages.map(({ page, quote }) => ({ page, quote })) };
          }
        } else if (["no_match", "no_text"].includes(result.status)) {
          output = { status: result.status };
        }
      }
    } catch {
      // A failed local request settles its tool call while the Live session continues.
    }
    if (this.pending !== job) return;
    this.settle(job, this.isCurrent(state.turn) ? output : { status: "context_changed" });
  }

  settle(job, output) {
    if (this.pending !== job) return;
    this.pending = null;
    clearTimeout(job.timer);
    job.controller.abort();
    if (!this.closed && output) this.sendResponse(job.id, job.name, output);
  }

  complete(turn, transcript, helperEnabled) {
    const state = this.current;
    if (!state || state.turn !== turn || state.completed || !this.isCurrent(turn)) return [];
    state.completed = true;
    if (this.pending) this.settle(this.pending, { status: "context_changed" });
    if (helperEnabled && transcript.trim()) void this.extractHint(state, transcript);
    return state.passages;
  }

  async extractHint(state, transcript) {
    const job = new AbortController();
    this.hintJob = job;
    try {
      const response = await post("/api/tutor/term-hint", { transcript }, job.signal);
      if (!response.ok) return;
      const { term } = await response.json();
      if (this.hintJob === job && this.current === state && this.isCurrent(state.turn) &&
          typeof term === "string" && term) state.term = term;
    } catch {
      // A hint is optional. The backend applies the training prompt and copy validator.
    } finally {
      if (this.hintJob === job) this.hintJob = null;
    }
  }
}
