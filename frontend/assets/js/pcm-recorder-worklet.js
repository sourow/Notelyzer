/** Batch mono PCM at the actual AudioContext rate (advertised on each packet). */
class LivePCM extends AudioWorkletProcessor {
  constructor() {
    super();
    this.frame = new DataView(new ArrayBuffer(Math.round(sampleRate * 0.04) * 2));
    this.offset = 0;
  }

  process(inputs) {
    for (const sample of inputs[0]?.[0] || []) {
      const value = Math.max(-1, Math.min(1, sample));
      this.frame.setInt16(this.offset, value * (value < 0 ? 32768 : 32767), true);
      this.offset += 2;
      if (this.offset === this.frame.byteLength) {
        const packet = this.frame.buffer;
        this.frame = new DataView(new ArrayBuffer(packet.byteLength));
        this.offset = 0;
        this.port.postMessage(packet, [packet]);
      }
    }
    return true;
  }
}
registerProcessor("live-pcm", LivePCM);
