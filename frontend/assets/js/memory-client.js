/** Per-document 5-chat rolling conversation memory via loopback Ollama. */

export class MemoryClient {
  constructor(everyTurns = 5) {
    this.everyTurns = everyTurns;
    this.documentId = null;
    this.summary = "";
    this.turnCount = 0;
    this.updatedAt = null;
    this.available = false;
    this.pendingTurns = [];
    this.lastNotice = "";
    this.enabled = true;
    this.readController = null;
    this.flushController = null;
    this.flushing = false;
    this.flushToken = 0;
    this.listeners = new Set();
    this.documentListeners = new Set();
  }

  subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Subscribe to per-document memory updates, including background switch flushes. */
  onDocumentMemory(listener) {
    if (typeof listener !== "function") return () => {};
    this.documentListeners.add(listener);
    return () => this.documentListeners.delete(listener);
  }

  _notify() {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  _notifyDocumentMemory(documentId, detail) {
    if (!documentId) return;
    const payload = {
      documentId,
      summary: detail?.summary || "",
      turnCount: Number.isInteger(detail?.turnCount) ? detail.turnCount : 0,
      updatedAt: typeof detail?.updatedAt === "number" ? detail.updatedAt : null,
    };
    for (const listener of this.documentListeners) listener(payload);
  }

  _resetState({ abortFlush = true } = {}) {
    this.flushToken++;
    this.readController?.abort();
    this.readController = null;
    if (abortFlush) {
      this.flushController?.abort();
    }
    this.flushController = null;
    this.flushing = false;
    this.documentId = null;
    this.summary = "";
    this.turnCount = 0;
    this.updatedAt = null;
    this.available = false;
    this.pendingTurns = [];
    this.lastNotice = "";
  }

  getSnapshot() {
    return {
      documentId: this.documentId,
      available: this.available,
      enabled: this.enabled,
      summary: this.summary || "",
      turnCount: this.turnCount,
      updatedAt: this.updatedAt,
      pendingExchanges: Math.floor(this.pendingTurns.length / 2),
      flushing: this.flushing,
      lastNotice: this.lastNotice,
      everyTurns: this.everyTurns,
    };
  }

  setEveryTurns(value) {
    if (Number.isInteger(value) && value >= 1) this.everyTurns = value;
  }

  getSummary() {
    return this.summary || "";
  }

  async openDocument(documentId) {
    this._resetState({ abortFlush: true });
    this.documentId = documentId || null;
    this.enabled = Boolean(this.documentId);
    const token = this.flushToken;
    this._notify();
    if (!this.documentId) return "";

    const controller = new AbortController();
    this.readController = controller;
    try {
      const response = await fetch(
        "/api/documents/" + encodeURIComponent(this.documentId) + "/memory",
        { credentials: "same-origin", cache: "no-store", signal: controller.signal },
      );
      if (response.status === 404) {
        if (this.documentId === documentId && token === this.flushToken) {
          this.enabled = false;
          this.available = false;
          this._notify();
        }
        return "";
      }
      if (!response.ok) return "";
      const data = await response.json();
      const summary = typeof data?.summary === "string" ? data.summary : "";
      const turnCount = Number.isInteger(data?.turn_count) ? data.turn_count : 0;
      const updatedAt = typeof data?.updated_at === "number" ? data.updated_at : null;
      this._notifyDocumentMemory(documentId, { summary, turnCount, updatedAt });
      if (this.documentId === documentId && token === this.flushToken) {
        this.available = true;
        if (typeof data?.summary === "string") this.summary = data.summary;
        if (Number.isInteger(data?.turn_count)) this.turnCount = data.turn_count;
        if (typeof data?.updated_at === "number") this.updatedAt = data.updated_at;
        this._notify();
      }
      return this.documentId === documentId && token === this.flushToken ? this.summary : "";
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
    this.lastNotice = "";
    this.pendingTurns.push(
      { role: "user", page: safePage, text: user },
      { role: "assistant", page: safePage, text: assistant },
    );
    this._notify();
    if (this.pendingTurns.length >= this.everyTurns * 2) {
      void this.flush();
    }
  }

  async flush({ keepalive = false } = {}) {
    if (!this.enabled || !this.documentId || !this.pendingTurns.length || (!keepalive && this.flushing)) {
      return false;
    }
    const docId = this.documentId;
    const token = this.flushToken;
    const batch = this.pendingTurns.splice(0, 10);
    const controller = keepalive ? null : new AbortController();
    if (controller) this.flushController = controller;
    if (!keepalive) {
      this.flushing = true;
      this.lastNotice = "";
      this._notify();
    }
    const requeue = (notice) => {
      if (!keepalive && this.documentId === docId && token === this.flushToken) {
        this.pendingTurns = [...batch, ...this.pendingTurns].slice(0, 10);
        this.lastNotice = notice;
      }
    };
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
        if (this.documentId === docId && (keepalive || token === this.flushToken)) {
          this.enabled = false;
          this.available = false;
          if (keepalive) this._notify();
        }
        return false;
      }
      if (!response.ok) {
        requeue("Study memory could not update right now — click Update now to retry.");
        return false;
      }
      const status = (response.headers?.get?.("x-memory-status") || "").toLowerCase();
      const data = await response.json();
      if (status === "skipped") {
        requeue("Study memory could not update right now — click Update now to retry.");
        return false;
      }
      const summary = typeof data?.summary === "string" ? data.summary : "";
      const turnCount = Number.isInteger(data?.turn_count) ? data.turn_count : 0;
      const updatedAt = typeof data?.updated_at === "number" ? data.updated_at : null;
      this._notifyDocumentMemory(docId, { summary, turnCount, updatedAt });
      if (this.documentId === docId && (keepalive || token === this.flushToken)) {
        this.available = true;
        if (typeof data?.summary === "string") this.summary = data.summary;
        if (Number.isInteger(data?.turn_count)) this.turnCount = data.turn_count;
        if (typeof data?.updated_at === "number") this.updatedAt = data.updated_at;
        this.lastNotice = status === "no_update"
          ? "No new study points found in those turns."
          : "";
        if (keepalive) this._notify();
      }
      return true;
    } catch (err) {
      if (err?.name !== "AbortError") {
        requeue("Study memory could not update right now — click Update now to retry.");
      }
      return false;
    } finally {
      if (!keepalive && token === this.flushToken && this.documentId === docId) {
        this.flushing = false;
        if (controller && this.flushController === controller) this.flushController = null;
        this._notify();
      } else if (controller && this.flushController === controller) {
        this.flushController = null;
      }
    }
  }

  async clear() {
    if (!this.enabled || !this.documentId) return false;
    const docId = this.documentId;
    const token = this.flushToken;
    try {
      const response = await fetch(
        "/api/documents/" + encodeURIComponent(docId) + "/memory",
        { method: "DELETE", credentials: "same-origin" },
      );
      if (response.status === 404) {
        if (this.documentId === docId && token === this.flushToken) {
          this.enabled = false;
          this.available = false;
          this._notify();
        }
        return false;
      }
      if (!response.ok) return false;
      this._notifyDocumentMemory(docId, { summary: "", turnCount: 0, updatedAt: null });
      if (this.documentId === docId && token === this.flushToken) {
        this.summary = "";
        this.turnCount = 0;
        this.updatedAt = null;
        this.pendingTurns = [];
        this.lastNotice = "";
        this._notify();
      }
      return true;
    } catch {
      return false;
    }
  }

  closeDocument() {
    if (this.enabled && this.documentId && this.pendingTurns.length) {
      void this.flush({ keepalive: true });
    }
    this._resetState({ abortFlush: false });
    this._notify();
  }

  /** Drop active memory state without flushing — used before permanent deletion. */
  discardDocument() {
    this._resetState({ abortFlush: true });
    this._notify();
  }
}

export const memoryClient = new MemoryClient();
