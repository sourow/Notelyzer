/** One Gemini Live connection, including audio resources owned by this call. */
const endpoint = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

export class LiveSession {
  constructor(onContent, onClose, onFrame, options = {}) {
    this.onContent = onContent;
    this.onClose = onClose;
    this.onFrame = onFrame;
    this._requestWhiteboardLive = Boolean(options?.whiteboardLive);
    this.documentEvidence = false;
    this.whiteboardLive = false;
    this.termHelper = false;
    this.memoryEnabled = false;
    this.memoryUpdateEveryTurns = 5;
    this.audioSeconds = 0;
    this.abort = new AbortController();
    this.sources = new Set();
    this.nextAudioTime = 0;
    this.context = new AudioContext();
    // Unlock playback during the mic click or chat submit user gesture.
    this.ready = this.connect();
  }

  async connect() {
    const { signal } = this.abort;
    const timeout = setTimeout(() => this.close("Gemini Live connection timed out."), 20000);
    try {
      await this.context.resume();
      const params = [];
      if (this.onFrame) params.push("document_evidence=1");
      if (this._requestWhiteboardLive) params.push("whiteboard_live=1");
      const tokenPath = params.length ? "/api/voice/live-token?" + params.join("&") : "/api/voice/live-token";
      const response = await fetch(tokenPath, { method: "POST", signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || "Could not start Gemini Live.");
      signal.throwIfAborted();
      this.documentEvidence = Boolean(this.onFrame) && result.document_evidence === true;
      this.whiteboardLive = Boolean(this.onFrame) && result.whiteboard_live === true;
      this.termHelper = this.documentEvidence && result.term_helper === true;
      this.memoryEnabled = result.memory_enabled === true;
      if (Number.isInteger(result.memory_update_every_turns) && result.memory_update_every_turns >= 1) {
        this.memoryUpdateEveryTurns = result.memory_update_every_turns;
      }
      const ws = new WebSocket(endpoint + "?access_token=" + encodeURIComponent(result.token));
      this.socket = ws;
      ws.binaryType = "arraybuffer";
      await new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("Call ended.")), { once: true });
        ws.onopen = () => ws.send(JSON.stringify({ setup: { model: result.model } }));
        ws.onclose = () => this.close("Gemini Live disconnected. Start again to reconnect.");
        ws.onerror = () => this.close("Could not connect to Gemini Live.");
        ws.onmessage = ({ data }) => {
          if (signal.aborted) return;
          let msg;
          try {
            msg = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
            if (msg.error) throw new Error("Gemini rejected the session.");
            if (msg.setupComplete) {
              this.connected = true;
              resolve();
            }
            if (msg.serverContent) this.receive(msg.serverContent);
          } catch {
            this.close("Gemini Live could not process this session. Check model access.");
            return;
          }
          if ((this.documentEvidence || this.whiteboardLive) && (msg.toolCall || msg.toolCallCancellation || msg.voiceActivity)) {
            this.onFrame(msg);
          }
        };
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  sendParts(parts, turnComplete = false) {
    if (!this.connected || this.socket.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts }], turnComplete } }));
  }

  sendToolResponse(id, name, output) {
    if (!(this.documentEvidence || this.whiteboardLive) || !this.connected || this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify({ toolResponse: {
      functionResponses: [{ id, name, response: { output } }],
    } }));
    return true;
  }

  async enableMic() {
    if (!navigator.mediaDevices?.getUserMedia || !this.context.audioWorklet) {
      throw new Error("Live voice needs microphone access on HTTPS or localhost.");
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
    });
    if (this.abort.signal.aborted) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    this.stream = stream;
    stream.getAudioTracks()[0].onended = () => this.close("Microphone disconnected.");
    await this.context.audioWorklet.addModule(new URL("./pcm-recorder-worklet.js", import.meta.url));
    this.abort.signal.throwIfAborted();
    this.recorder = new AudioWorkletNode(this.context, "live-pcm", { numberOfOutputs: 0 });
    this.recorder.port.onmessage = ({ data }) => {
      if (!this.connected || this.socket.readyState !== WebSocket.OPEN) return;
      if (this.socket.bufferedAmount > 512 * 1024) {
        this.close("Connection too slow for live audio. Start again to reconnect.");
        return;
      }
      const bytes = new Uint8Array(data);
      const audio = { mimeType: "audio/pcm;rate=" + this.context.sampleRate,
        data: btoa(String.fromCharCode(...bytes)) };
      this.socket.send(JSON.stringify({ realtimeInput: { audio } }));
      this.audioSeconds += bytes.byteLength / (2 * this.context.sampleRate);
    };
    this.input = this.context.createMediaStreamSource(stream);
    this.input.connect(this.recorder);
  }

  receive(content) {
    if (content.interrupted) this.stopPlayback();
    else {
      for (const part of content.modelTurn?.parts || []) {
        if (part.inlineData?.mimeType?.startsWith("audio/pcm")) this.playAudio(part.inlineData.data);
      }
    }
    this.onContent(content);
  }

  playAudio(encoded) {
    const raw = atob(encoded);
    const data = Uint8Array.from(raw, char => char.charCodeAt(0));
    const samples = new DataView(data.buffer);
    const buffer = this.context.createBuffer(1, data.length / 2, 24000);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < channel.length; i++) channel[i] = samples.getInt16(i * 2, true) / 32768;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);
    source.onended = () => { this.sources.delete(source); source.disconnect(); };
    this.sources.add(source);
    const start = Math.max(this.context.currentTime, this.nextAudioTime);
    source.start(start);
    this.nextAudioTime = start + buffer.duration;
  }

  stopPlayback() {
    for (const source of this.sources) source.stop();
    this.sources.clear();
    this.nextAudioTime = 0;
  }

  close(reason = "") {
    if (this.abort.signal.aborted) return;
    this.abort.abort();
    this.connected = false;
    this.socket?.close();
    this.stream?.getTracks().forEach(track => track.stop());
    this.input?.disconnect();
    this.recorder?.port.close();
    this.recorder?.disconnect();
    this.stopPlayback();
    void this.context.close().catch(() => {});
    this.onClose(reason);
  }
}
