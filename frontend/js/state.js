// Shared singleton application state (imported across modules by identical URL).
export function createInitialState() {
  return {
    sessionReady: false,
    consent: { storage: false, google: false },
    storageNotice: "",
    googleNotice: "",
    document: null, // { document_id, filename, doc_type, page_count, pages, is_sample, sample_index, prepared_explanation }
    currentPage: 1,
    pageReady: false,
    zoom: 1.0,
    tool: "select", // "select" | "pen" | "highlighter"
    activeSelection: "",
    activeStep: null, // sample index item
    activeMark: null, // { tool, bounds, cropDataUrl, cropBase64, text, matchedSteps }
    strokes: [], // strokes on current page
    transcript: [], // [{ id, role, text, page, stepId, stepLabel, citation, interrupted, mode, retryPayload }]
    pendingAction: null, // { type: "ask"|"explain"|"call", question, evidence, page, step }
    callState: "idle", // "idle" | "connecting" | "connected" | "listening" | "error"
    micEnabled: false,
    docGeneration: 0, // incremented on every open/close/replace to invalidate stale async work
  };
}

export const state = createInitialState();

const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function notify(topic = "all") {
  for (const fn of listeners) {
    try {
      fn(state, topic);
    } catch {
      // Keep UI resilient if a listener throws
    }
  }
}

export function nextDocGeneration() {
  state.docGeneration += 1;
  return state.docGeneration;
}
