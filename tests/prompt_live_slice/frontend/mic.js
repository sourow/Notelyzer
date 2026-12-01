class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.pcm = new ArrayBuffer(Math.round(sampleRate * 0.04) * 2);
    this.view = new DataView(this.pcm);
    this.pos = 0;
  }
  process(inputs) {
    const mono = inputs[0]?.[0];
    if (!mono) return true;
    for (const sample of mono) {
      const clipped = Math.max(-1, Math.min(1, sample));
      this.view.setInt16(this.pos, clipped * (clipped < 0 ? 32768 : 32767), true);
      this.pos += 2;
      if (this.pos === this.pcm.byteLength) {
        this.port.postMessage(this.pcm.slice(0));
        this.pos = 0;
      }
    }
    return true;
  }
}
registerProcessor("pcm-capture", Capture);
