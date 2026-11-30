class PcmCapture extends AudioWorkletProcessor {
  constructor(){
    super();this.batch=new ArrayBuffer(Math.round(sampleRate*.04)*2);
    this.view=new DataView(this.batch);this.offset=0;
  }
  process(inputs){
    const samples=inputs[0]?.[0];
    if(samples)for(const value of samples){
      const x=Math.max(-1,Math.min(1,value));
      this.view.setInt16(this.offset,x*(x<0?32768:32767),true);this.offset+=2;
      if(this.offset===this.batch.byteLength){
        this.port.postMessage(this.batch.slice(0));this.offset=0;
      }
    }
    return true;
  }
}
registerProcessor('notelyzer-pcm',PcmCapture);

