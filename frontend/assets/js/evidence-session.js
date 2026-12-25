import { PassageLookup } from "./passage-lookup.js?v=20261226-handwritten";

// Each instance belongs to exactly one Live socket. Gemini's transcript frames
// have no question ID, so overlapping answers are ineligible for attribution.
export class EvidenceSession {
  constructor(call, readContext) {
    this.call = call;
    this.readContext = readContext;
    this.sequence = 0;
    this.pending = 0;
    this.lookup = new PassageLookup(
      (id, name, output) => call.sendToolResponse(id, name, output),
      turn => this.active === turn && this.matches(turn),
    );
  }

  matches(turn) {
    const now = this.readContext();
    return now.ready && turn.documentId === now.documentId && turn.page === now.page &&
      turn.revision === now.revision && turn.selection === now.selection;
  }

  reference(usePriorHint, frozenContext = null) {
    const context = frozenContext || this.readContext();
    if (!context.ready || !context.documentId) return null;
    return { ...context, ref: "r" + ++this.sequence, usePriorHint };
  }

  invalidate() {
    this.lookup.invalidate();
    this.pending = 0;
    this.active = null;
    this.voice = null;
    this.startOffset = null;
  }

  typed(question, frozenContext = null) {
    this.voice = null;
    this.startOffset = null;
    if (++this.pending > 1) {
      this.invalidate();
      return null;
    }
    const refersBack = /\b(that|this|it|your (answer|explanation)|you (said|mentioned))\b/i.test(question);
    this.active = this.reference(refersBack, frozenContext);
    if (this.active) this.lookup.begin(this.active);
    else this.invalidate();
    return this.active?.ref;
  }

  prepareVoice() {
    if (this.pending || this.voice) return;
    this.voice = this.reference(false);
    if (!this.voice) return;
    this.sharedAt = this.call.audioSeconds;
    this.call.sendParts([{ text: "For the next spoken question use context_ref: " + this.voice.ref }]);
  }

  activity(event) {
    const validOffset = typeof event.audioOffset === "string" && /^\d+(?:\.\d+)?s$/.test(event.audioOffset);
    const offset = validOffset ? parseFloat(event.audioOffset) : -1;
    if (event.type === "ACTIVITY_START") {
      if (++this.pending !== 1 || !this.voice || !this.matches(this.voice) || offset < this.sharedAt) {
        this.invalidate();
        return;
      }
      this.startOffset = offset;
    } else if (event.type === "ACTIVITY_END") {
      if (this.pending === 1 && this.voice && this.startOffset != null &&
          offset >= this.startOffset && this.matches(this.voice)) {
        this.active = this.voice;
        this.lookup.begin(this.active);
      } else {
        this.invalidate();
      }
      this.voice = null;
      this.startOffset = null;
    }
  }

  receive(content, render) {
    if (content.interrupted) this.invalidate();
    render(content, transcript => {
      if (this.pending !== 1 || !this.active || !this.matches(this.active)) return [];
      return this.lookup.complete(this.active, transcript, this.call.termHelper);
    });
    if (content.turnComplete) {
      this.pending = Math.max(0, this.pending - 1);
      this.voice = null;
      this.startOffset = null;
      if (this.call.stream) this.prepareVoice();
    }
  }

  frame(message) {
    if (message.voiceActivity) this.activity(message.voiceActivity);
    if (message.toolCallCancellation) this.lookup.cancel(message.toolCallCancellation.ids || []);
    if (message.toolCall) this.lookup.handle(message.toolCall.functionCalls || []);
  }

  close() {
    this.lookup.close();
  }
}
