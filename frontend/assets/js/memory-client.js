/** Per-document 5-chat rolling conversation memory via loopback Ollama. */

export class MemoryClient {
  constructor(everyTurns = 5) {
    this.everyTurns = everyTurns;
    this.documentId = null;
    this.summary = "";
    this.pendingTurns = [];
    this.enabled = true;
    this.readController = null;
    this.flushController = null;
    this.flushing = false;
  }

  setEveryTurns(value) {
    if (Number.isInteger(value) && value >= 1) this.everyTurns = value;
  }

  getSummary() {
    return this.summary || "";
  }

  async openDocument(documentId) {
    this.readController?.abort();
    this.flushController?.abort();
    this.readController = null;
    this.flushController = null;
    this.documentId = documentId || null;
    this.summary = "";
    this.pendingTurns = [];
    this.enabled = Boolean(this.documentId);
    if (!this.documentId) return "";

    const controller = new AbortController();
    this.readController = controller;
    try {
      const response = await fetch(
        "/api/documents/" + encodeURIComponent(this.documentId) + "/memory",
        { credentials: "same-origin", cache: "no-store", signal: controller.signal },
      );
      if (response.status === 404) {
        if (this.documentId === documentId) this.enabled = false;
        return "";
      }
      if (!response.ok) return "";
      const data = await response.json();
      if (this.documentId === documentId && typeof data?.summary === "string") {
        this.summary = data.summary;
      }
      return this.summary;
    } catch {
      return "";
    } finally {
      if (this.readController === controller) this.readController = null;
    }
  }

  recordExchange(userText, assistantText, page = 1) {
    if (!this.enabled || !this.documentId) return;
    const user = String(userText || "").trim();
    const assistant = String(assistantText || "").trim();
    if (!user || !assistant) return;
    const safePage = Number.isInteger(page) && page >= 1 ? page : 1;
    this.pendingTurns.push(
      { role: "user", page: safePage, text: user },
      { role: "assistant", page: safePage, text: assistant },
    );
    if (this.pendingTurns.length >= this.everyTurns * 2) {
      void this.flush();
    }
  }

  async flush({ keepalive = false } = {}) {
    if (!this.enabled || !this.documentId || !this.pendingTurns.length || this.flushing) {
      return false;
    }
    const docId = this.documentId;
    const batch = this.pendingTurns.splice(0, 10);
    const controller = keepalive ? null : new AbortController();
    if (controller) this.flushController = controller;
    this.flushing = true;
    try {
      const response = await fetch(
        "/api/documents/" + encodeURIComponent(docId) + "/memory",
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ turns: batch }),
          signal: controller?.signal,
          keepalive,
        },
      );
      if (response.status === 404) {
        if (this.documentId === docId) this.enabled = false;
        return false;
      }
      if (!response.ok) return false;
      const data = await response.json();
      if (this.documentId === docId && typeof data?.summary === "string") {
        this.summary = data.summary;
      }
      return true;
    } catch {
      return false;
    } finally {
      this.flushing = false;
      if (controller && this.flushController === controller) this.flushController = null;
    }
  }

  closeDocument() {
    if (this.enabled && this.documentId && this.pendingTurns.length) {
      void this.flush({ keepalive: true });
    }
    this.readController?.abort();
    this.flushController?.abort();
    this.readController = null;
    this.flushController = null;
    this.documentId = null;
    this.summary = "";
    this.pendingTurns = [];
  }
}

export const memoryClient = new MemoryClient();
