// AudioWorkletProcessor that batches mono Float32 mic samples into ~40 ms little-endian PCM16 frames.
class PcmBatchProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const batchMs = (options?.processorOptions?.batchMs) || 40;
    this.targetSamples = Math.max(256, Math.round((sampleRate * batchMs) / 1000));
    this.buffer = [];
    this.sampleCount = 0;
  }

  process(inputs) {
    const channel = inputs?.[0]?.[0];
    if (!channel || channel.length === 0) {
      return true;
    }
    const copy = new Float32Array(channel);
    this.buffer.push(copy);
    this.sampleCount += copy.length;

    while (this.sampleCount >= this.targetSamples) {
      const pcm = new Int16Array(this.targetSamples);
      let written = 0;
      while (written < this.targetSamples && this.buffer.length > 0) {
        const chunk = this.buffer[0];
        const needed = this.targetSamples - written;
        const take = Math.min(chunk.length, needed);
        for (let i = 0; i < take; i += 1) {
          const s = Math.max(-1, Math.min(1, chunk[i]));
          pcm[written + i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        written += take;
        if (take < chunk.length) {
          this.buffer[0] = chunk.subarray(take);
        } else {
          this.buffer.shift();
        }
      }
      this.sampleCount -= this.targetSamples;
      this.port.postMessage(
        { pcmBuffer: pcm.buffer, sampleRate },
        [pcm.buffer],
      );
    }
    return true;
  }
}

registerProcessor("pcm-batch-processor", PcmBatchProcessor);
