// Continuous Gemini Live WebSocket client, PCM16 mic streamer, and 24 kHz audio player.
import {
  CONSENT_CHANNEL_NAME,
  LIVE_WS_BASE,
  MAX_PAGE_TEXT_CHARS,
  MAX_WS_BACKLOG_BYTES,
  MIC_BATCH_MS,
  PLAYBACK_SAMPLE_RATE,
  SETUP_TIMEOUT_MS,
} from "./config.js";

export function arrayBufferToBase64(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function buildContextParts({
  docTitle,
  pageNumber,
  pageCount,
  currentText,
  prevText,
  nextText,
  pageImageBase64,
  selectionText,
  mark,
  stepLabel,
}) {
  const clip = (t) => String(t ?? "").slice(0, MAX_PAGE_TEXT_CHARS);
  const lines = [
    `[SILENT WORKSPACE EVIDENCE — DO NOT ANSWER UNTIL ASKED]`,
    `Document: ${docTitle || "Untitled"} (Page ${pageNumber} of ${pageCount})`,
  ];
  if (stepLabel) lines.push(`Active indexed step: ${stepLabel}`);
  if (currentText) lines.push(`Current page text:\n${clip(currentText)}`);
  if (prevText) lines.push(`Previous page text (excerpt):\n${clip(prevText).slice(-4000)}`);
  if (nextText) lines.push(`Next page text (excerpt):\n${clip(nextText).slice(0, 4000)}`);
  if (selectionText) lines.push(`Selected text:\n${clip(selectionText).slice(0, 2000)}`);
  if (mark) {
    lines.push(`Active mark tool: ${mark.tool || "pen"}`);
    if (mark.text) lines.push(`Text under mark:\n${clip(mark.text).slice(0, 2000)}`);
  }

  const parts = [{ text: lines.join("\n\n") }];
  if (pageImageBase64) {
    parts.push({ inlineData: { mimeType: "image/jpeg", data: pageImageBase64 } });
  }
  if (mark?.cropBase64) {
    parts.push({ inlineData: { mimeType: "image/jpeg", data: mark.cropBase64 } });
  }
  return parts;
}

export function buildClientContentPayload(parts, turnComplete = false) {
  return {
    clientContent: {
      turns: [{ role: "user", parts }],
      turnComplete: Boolean(turnComplete),
    },
  };
}

export class LiveClient {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.ws = null;
    this.connected = false;
    this.setupDone = false;
    this.connecting = false;
    this.connId = 0;
    this.setupTimer = null;

    // Audio capture state
    this.micStream = null;
    this.micContext = null;
    this.micSource = null;
    this.workletNode = null;
    this.micActive = false;
    this.micRequestId = 0;

    // Audio playback state (24 kHz PCM16)
    this.playContext = null;
    this.nextPlayTime = 0;
    this.activeSources = new Set();

    // Cross-tab consent channel
    this.channel = null;
    this._setupBroadcastListener();
  }

  _setupBroadcastListener() {
    if (typeof BroadcastChannel !== "undefined") {
      try {
        this.channel = new BroadcastChannel(CONSENT_CHANNEL_NAME);
        this.channel.onmessage = (evt) => {
          if (evt?.data?.type === "google-consent-withdrawn") {
            this.forceShutdown("Google consent was withdrawn in another tab.");
            this.cb.onConsentWithdrawn?.("google");
          }
          if (evt?.data?.type === "storage-consent-withdrawn") {
            this.cb.onConsentWithdrawn?.("storage");
          }
        };
      } catch {
        this.channel = null;
      }
    }
    if (typeof window !== "undefined") {
      window.addEventListener("storage", (evt) => {
        if (evt.key === "notelyzer:google-withdrawn") {
          this.forceShutdown("Google consent was withdrawn in another tab.");
          this.cb.onConsentWithdrawn?.("google");
        }
      });
    }
  }

  broadcastConsentWithdrawal(provider) {
    const msgType =
      provider === "google" ? "google-consent-withdrawn" : "storage-consent-withdrawn";
    try {
      this.channel?.postMessage({ type: msgType, ts: Date.now() });
    } catch {
      // Ignore broadcast failures
    }
    if (provider === "google") {
      try {
        localStorage.setItem("notelyzer:google-withdrawn", String(Date.now()));
      } catch {
        // Ignore storage restrictions
      }
    }
  }

  isReady() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN && this.setupDone);
  }

  async ensureConnected(getContextSnapshot, { docGeneration }) {
    if (this.isReady()) {
      return { reused: true };
    }
    if (this.connecting) {
      throw Object.assign(new Error("Live connection setup is already in progress."), {
        phase: "setup",
      });
    }

    this.connecting = true;
    this.connId += 1;
    const myConnId = this.connId;
    const myGen = docGeneration;

    this.cb.onStatus?.("connecting", "Connecting…");

    let tokenData;
    try {
      const resp = await fetch("/api/voice/live-token", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Accept": "application/json" },
      });
      if (!resp.ok) {
        let detail = "Could not obtain a Gemini Live session token.";
        try {
          const j = await resp.json();
          if (typeof j.detail === "string" && j.detail) detail = j.detail;
        } catch {
          // Keep default message
        }
        const err = new Error(detail);
        err.phase = "token";
        err.status = resp.status;
        throw err;
      }
      tokenData = await resp.json();
    } catch (err) {
      if (myConnId === this.connId) {
        this.connecting = false;
        this.cb.onStatus?.("error", "Token failed");
      }
      if (!err.phase) {
        err.phase = "token";
        err.message = "Token request failed. Check your connection and try again.";
      }
      throw err;
    }

    // Abort if disposed, switched document, or consent withdrawn during token fetch
    if (myConnId !== this.connId || !this.cb.isGenerationValid?.(myGen)) {
      this.connecting = false;
      throw Object.assign(new Error("Connection cancelled."), { phase: "cancelled" });
    }

    const encodedToken = encodeURIComponent(tokenData.token);
    const wsUrl = `${LIVE_WS_BASE}?access_token=${encodedToken}`;

    await new Promise((resolve, reject) => {
      let settled = false;
      let socket;
      try {
        socket = new WebSocket(wsUrl);
      } catch {
        this.connecting = false;
        this.cb.onStatus?.("error", "Setup failed");
        reject(
          Object.assign(new Error("Failed to open the Gemini Live connection."), {
            phase: "setup",
          }),
        );
        return;
      }

      this.ws = socket;

      const failSetup = (msg) => {
        if (settled) return;
        settled = true;
        clearTimeout(this.setupTimer);
        if (myConnId === this.connId) {
          this.connecting = false;
          this.setupDone = false;
          this.connected = false;
          this._closeSocketOnly();
          this.cb.onStatus?.("error", "Setup failed");
        }
        reject(Object.assign(new Error(msg), { phase: "setup" }));
      };

      this.setupTimer = setTimeout(() => {
        failSetup("Gemini Live setup timed out after 20 seconds.");
      }, SETUP_TIMEOUT_MS);

      socket.onopen = () => {
        if (myConnId !== this.connId || !this.cb.isGenerationValid?.(myGen)) {
          try {
            socket.close(1000, "cancelled");
          } catch {
            // ignore
          }
          failSetup("Connection cancelled before setup.");
          return;
        }
        try {
          socket.send(JSON.stringify({ setup: { model: tokenData.model } }));
        } catch {
          failSetup("Failed to send Live setup handshake.");
        }
      };

      socket.onmessage = async (event) => {
        if (myConnId !== this.connId || !this.cb.isGenerationValid?.(myGen)) {
          return; // Ignore late frames from disposed document/session
        }
        let text = "";
        if (typeof event.data === "string") {
          text = event.data;
        } else if (event.data instanceof Blob) {
          text = await event.data.text();
        } else if (event.data instanceof ArrayBuffer) {
          text = new TextDecoder().decode(event.data);
        }
        if (myConnId !== this.connId || !this.cb.isGenerationValid?.(myGen)) {
          return;
        }
        let msg;
        try {
          msg = JSON.parse(text);
        } catch {
          return;
        }

        if (msg.setupComplete && !settled) {
          settled = true;
          clearTimeout(this.setupTimer);
          this.connecting = false;
          this.setupDone = true;
          this.connected = true;
          this.cb.onStatus?.(this.micActive ? "listening" : "connected", this.micActive ? "Listening" : "Connected");

          // Send current page context immediately after async setup
          try {
            const snap = await getContextSnapshot?.();
            if (snap && myConnId === this.connId && this.cb.isGenerationValid?.(myGen)) {
              const parts = buildContextParts(snap);
              this._sendJson(buildClientContentPayload(parts, false));
            }
          } catch {
            // Non-fatal; next turn or page update will send evidence
          }
          resolve();
          return;
        }

        this._handleServerMessage(msg);
      };

      socket.onerror = () => {
        if (!settled) {
          failSetup("Gemini Live connection setup failed.");
        }
      };

      socket.onclose = () => {
        if (!settled) {
          failSetup("Gemini Live closed before setup completed.");
          return;
        }
        if (myConnId === this.connId) {
          const wasConnected = this.connected;
          this.connected = false;
          this.setupDone = false;
          this.connecting = false;
          this.ws = null;
          this.stopMic();
          this.stopPlayback();
          if (wasConnected) {
            this.cb.onStatus?.("error", "Disconnected");
            this.cb.onDisconnect?.("Disconnected from Gemini Live after setup.");
          }
        }
      };
    });

    return { reused: false };
  }

  _handleServerMessage(msg) {
    const sc = msg?.serverContent;
    if (!sc) return;

    if (sc.interrupted) {
      this.stopPlayback();
      this.cb.onInterrupted?.();
    }

    if (sc.inputTranscription?.text) {
      this.cb.onInputTranscript?.(sc.inputTranscription.text);
    }

    if (sc.outputTranscription?.text) {
      this.cb.onOutputTranscript?.(sc.outputTranscription.text);
    }

    const parts = sc.modelTurn?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (part?.inlineData?.data && String(part.inlineData.mimeType || "audio/pcm").includes("audio")) {
          this._enqueuePcm24k(part.inlineData.data);
        } else if (typeof part?.text === "string" && part.text && !sc.outputTranscription) {
          this.cb.onOutputTranscript?.(part.text);
        }
      }
    }

    if (sc.turnComplete) {
      this.cb.onTurnComplete?.();
    }
  }

  _enqueuePcm24k(base64Data) {
    if (typeof AudioContext === "undefined") return;
    try {
      if (!this.playContext) {
        this.playContext = new AudioContext({ sampleRate: PLAYBACK_SAMPLE_RATE });
      }
      if (this.playContext.state === "suspended") {
        this.playContext.resume().catch(() => {});
      }
      const bytes = base64ToUint8Array(base64Data);
      const sampleCount = Math.floor(bytes.byteLength / 2);
      if (sampleCount <= 0) return;
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const audioBuf = this.playContext.createBuffer(1, sampleCount, PLAYBACK_SAMPLE_RATE);
      const ch = audioBuf.getChannelData(0);
      for (let i = 0; i < sampleCount; i += 1) {
        ch[i] = view.getInt16(i * 2, true) / 0x8000;
      }
      const src = this.playContext.createBufferSource();
      src.buffer = audioBuf;
      src.connect(this.playContext.destination);
      const now = this.playContext.currentTime;
      const startAt = Math.max(now + 0.01, this.nextPlayTime);
      this.nextPlayTime = startAt + audioBuf.duration;
      this.activeSources.add(src);
      src.onended = () => {
        this.activeSources.delete(src);
      };
      src.start(startAt);
    } catch {
      // Ignore transient playback decode issues
    }
  }

  stopPlayback() {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    this.activeSources.clear();
    if (this.playContext) {
      this.nextPlayTime = this.playContext.currentTime;
    }
  }

  _sendJson(payload) {
    if (!this.isReady()) return false;
    if (this.ws.bufferedAmount > MAX_WS_BACKLOG_BYTES) {
      this.cb.onStatus?.("error", "Connection backlog exceeded");
      this.disconnect("Connection backlog exceeded 512 KiB.");
      return false;
    }
    try {
      this.ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  sendSilentContext(snapshot) {
    if (!this.isReady()) return false;
    const parts = buildContextParts(snapshot);
    return this._sendJson(buildClientContentPayload(parts, false));
  }

  sendSilentSelection(selectionText, pageNumber) {
    if (!this.isReady()) return false;
    const text = selectionText
      ? `[SILENT SELECTION UPDATE — Page ${pageNumber}]\n${selectionText.slice(0, 2000)}`
      : `[SILENT SELECTION CLEARED — Page ${pageNumber}]`;
    return this._sendJson(buildClientContentPayload([{ text }], false));
  }

  sendSilentMark(mark, pageNumber) {
    if (!this.isReady()) return false;
    if (!mark) {
      return this._sendJson(
        buildClientContentPayload(
          [{ text: `[SILENT MARK CLEARED — Page ${pageNumber}]` }],
          false,
        ),
      );
    }
    const parts = [
      {
        text: `[SILENT MARK UPDATE — Page ${pageNumber}, tool=${mark.tool || "pen"}]${
          mark.text ? `\nUnderlying text:\n${mark.text.slice(0, 2000)}` : ""
        }`,
      },
    ];
    if (mark.cropBase64) {
      parts.push({ inlineData: { mimeType: "image/jpeg", data: mark.cropBase64 } });
    }
    return this._sendJson(buildClientContentPayload(parts, false));
  }

  sendQuestionTurn({ text, mark, pageNumber, pageImageBase64, selectionText, stepLabel }) {
    if (!this.isReady()) return false;
    this.stopPlayback();
    const parts = [];
    const header = [`Page ${pageNumber}`];
    if (stepLabel) header.push(stepLabel);
    if (selectionText) header.push(`Selection: "${selectionText.slice(0, 1200)}"`);
    if (mark) {
      header.push(`Mark tool: ${mark.tool || "pen"}`);
      if (mark.text) header.push(`Text under mark: "${mark.text.slice(0, 1200)}"`);
    }
    parts.push({ text: `${header.join(" | ")}\n\nQuestion: ${text}` });
    if (mark?.cropBase64) {
      parts.push({ inlineData: { mimeType: "image/jpeg", data: mark.cropBase64 } });
    } else if (pageImageBase64) {
      parts.push({ inlineData: { mimeType: "image/jpeg", data: pageImageBase64 } });
    }
    return this._sendJson(buildClientContentPayload(parts, true));
  }

  async startMic(getIsValid) {
    this.micRequestId += 1;
    const myReqId = this.micRequestId;

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture requires HTTPS or localhost.");
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      const denied = new Error(
        "Microphone permission was denied. You can still type questions and use Explain without the microphone.",
      );
      denied.code = "MIC_DENIED";
      denied.cause = err;
      throw denied;
    }

    // Release late microphone grants if user hung up, closed doc, or withdrew consent.
    if (myReqId !== this.micRequestId || !this.isReady() || (getIsValid && !getIsValid())) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      throw Object.assign(new Error("Microphone capture cancelled."), { code: "MIC_CANCELLED" });
    }

    this.micStream = stream;
    try {
      const ctx = new AudioContext();
      this.micContext = ctx;
      await ctx.audioWorklet.addModule(new URL("./audio-worklet.js", import.meta.url).href);
      if (myReqId !== this.micRequestId || !this.isReady() || (getIsValid && !getIsValid())) {
        this.stopMic();
        return;
      }
      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, "pcm-batch-processor", {
        processorOptions: { batchMs: MIC_BATCH_MS },
      });
      node.port.onmessage = (evt) => {
        if (!this.micActive || !this.isReady()) return;
        const { pcmBuffer, sampleRate } = evt.data || {};
        if (!pcmBuffer) return;
        if (this.ws.bufferedAmount > MAX_WS_BACKLOG_BYTES) {
          this.stopMic();
          this.cb.onStatus?.("error", "Audio backlog exceeded");
          this.disconnect("Audio send backlog exceeded 512 KiB.");
          return;
        }
        const b64 = arrayBufferToBase64(pcmBuffer);
        this._sendJson({
          realtimeInput: {
            audio: {
              data: b64,
              mimeType: `audio/pcm;rate=${Math.round(sampleRate || ctx.sampleRate)}`,
            },
          },
        });
      };
      source.connect(node);
      this.micSource = source;
      this.workletNode = node;
      this.micActive = true;
      this.cb.onStatus?.("listening", "Listening");
    } catch (err) {
      this.stopMic();
      throw err;
    }
  }

  stopMic() {
    this.micRequestId += 1;
    this.micActive = false;
    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    if (this.micContext) {
      try {
        this.micContext.close().catch(() => {});
      } catch {
        // ignore
      }
      this.micContext = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      this.micStream = null;
    }
    if (this.isReady()) {
      this.cb.onStatus?.("connected", "Connected");
    }
  }

  _closeSocketOnly() {
    clearTimeout(this.setupTimer);
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        if (sock.readyState === WebSocket.OPEN || sock.readyState === WebSocket.CONNECTING) {
          sock.close(1000, "client-close");
        }
      } catch {
        // ignore
      }
    }
  }

  disconnect(reason = "") {
    this.connId += 1;
    this.connecting = false;
    this.setupDone = false;
    this.connected = false;
    this.stopMic();
    this.stopPlayback();
    this._closeSocketOnly();
    this.cb.onStatus?.("idle", reason ? "Disconnected" : "Idle");
  }

  forceShutdown(reason = "") {
    this.disconnect(reason);
    if (this.playContext) {
      try {
        this.playContext.close().catch(() => {});
      } catch {
        // ignore
      }
      this.playContext = null;
    }
  }
}
