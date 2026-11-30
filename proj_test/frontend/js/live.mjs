import {api} from './util.mjs';
const endpoint='wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained';
export class Live{
  constructor(hooks){
    this.h=hooks;this.epoch=0;this.sources=new Set();this.time=0;
  }
  valid(id){return this.epoch===id&&this.h.allowed()}
  async connect(){
    if(!this.h.allowed())throw Error('Enable Google consent in Privacy to use Live.');
    if(this.ready)return;
    if(this.pending)return this.pending;
    const id=this.epoch;
    this.ac=new AudioContext();this.ac.resume().catch(()=>{});
    this.abort=new AbortController();
    const setup=this.setup(id);
    this.pending=setup;
    try{await setup}catch(e){if(id===this.epoch)this.stop();throw e}
    finally{if(id===this.epoch)this.pending=null}
  }
  async setup(id){
    this.h.status('Connecting…');
    const credentials=await api('voice/live-token',{method:'POST',signal:this.abort.signal}).catch(error=>{
      if(!this.valid(id))throw Error('Connection canceled.');
      throw Error('Could not obtain a Live token. '+error.message);
    });
    const {token,model}=credentials;
    if(!this.valid(id))throw Error('Connection canceled.');
    await new Promise((resolve,reject)=>{
      let ws;
      try{ws=this.ws=new WebSocket(endpoint+'?access_token='+encodeURIComponent(token))}
      catch{reject(Error('The browser could not open the Gemini Live connection.'));return}
      ws.binaryType='arraybuffer';
      this.reject=reject;
      this.timer=setTimeout(()=>reject(Error('Gemini Live connection timed out during setup.')),20000);
      ws.onopen=()=>{if(this.valid(id))ws.send(JSON.stringify({setup:{model}}))};
      ws.onmessage=e=>{
        if(!this.valid(id))return;
        try{
          const msg=JSON.parse(typeof e.data==='string'?e.data:new TextDecoder().decode(e.data));
          if(msg.error){this.fail('Gemini Live connection rejected the request.');return}
          if(msg.setupComplete){
            clearTimeout(this.timer);this.ready=true;this.reject=null;
            this.h.status('Connected');this.h.onSetup();resolve();
          }
          const s=msg.serverContent;
          if(!s)return;
          if(s.interrupted){this.silence();this.h.end(true);return}
          if(s.inputTranscription?.text)this.h.spoken(s.inputTranscription.text);
          if(s.outputTranscription?.text)this.h.text(s.outputTranscription.text);
          for(const p of s.modelTurn?.parts||[]){if(p.inlineData?.data)this.play(p.inlineData.data)}
          if(s.turnComplete)this.h.end(false);
        }catch{this.fail('Invalid Live response.')}
      };
      ws.onerror=ws.onclose=()=>this.fail(this.ready?'Gemini Live connection ended.':'Gemini Live connection failed during setup.');
    });
  }
  fail(message){
    this.reject?.(Error(message));
    this.stop();this.h.failure(message);
  }
  send(payload){
    if(!this.ready||!this.valid(this.epoch)||this.ws?.readyState!==1)return false;
    if(this.ws.bufferedAmount>524288){this.fail('Connection is congested.');return false}
    try{this.ws.send(JSON.stringify(payload));return true}catch{this.fail('Live connection ended.');return false}
  }
  turn(parts,complete){
    return this.send({clientContent:{turns:[{role:'user',parts}],turnComplete:complete}});
  }
  async mic(){
    await this.connect();
    const id=this.epoch;
    if(!this.valid(id)||this.stream)return;
    if(!navigator.mediaDevices?.getUserMedia)throw Error('Microphone needs HTTPS or localhost. You can still type.');
    let stream;
    try{stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true}})}
    catch{throw Error('Microphone unavailable. You can still type or explain a step.')}
    if(!this.valid(id)){stream.getTracks().forEach(t=>t.stop());return}
    this.stream=stream;
    try{
      await this.ac.audioWorklet.addModule('/js/mic.js');
      if(!this.valid(id))return;
      this.input=this.ac.createMediaStreamSource(stream);
      this.worklet=new AudioWorkletNode(this.ac,'notelyzer-pcm',{numberOfOutputs:0});
      this.input.connect(this.worklet);
      this.worklet.port.onmessage=e=>{
        if(this.valid(id))this.send({realtimeInput:{audio:{mimeType:'audio/pcm;rate='+this.ac.sampleRate,data:btoa(String.fromCharCode(...new Uint8Array(e.data)))}}});
      };
      this.h.status('Listening');
    }catch(e){if(this.valid(id))this.stop();throw e}
  }
  play(data){
    const bytes=Uint8Array.from(atob(data),x=>x.charCodeAt(0)),n=Math.floor(bytes.length/2);
    if(!n||!this.ac)return;
    const buffer=this.ac.createBuffer(1,n,24000),dst=buffer.getChannelData(0),view=new DataView(bytes.buffer);
    for(let i=0;i<n;i++)dst[i]=view.getInt16(i*2,true)/32768;
    const src=this.ac.createBufferSource();src.buffer=buffer;src.connect(this.ac.destination);
    src.onended=()=>this.sources.delete(src);this.sources.add(src);
    this.time=Math.max(this.time,this.ac.currentTime);src.start(this.time);this.time+=buffer.duration;
  }
  silence(){for(const s of this.sources){try{s.stop()}catch{}}this.sources.clear();this.time=0}
  stop(){
    this.epoch++;this.ready=false;this.pending=null;this.abort?.abort();
    this.reject?.(Error('Connection canceled.'));this.reject=null;clearTimeout(this.timer);
    if(this.ws){this.ws.onmessage=this.ws.onerror=this.ws.onclose=this.ws.onopen=null;this.ws.close();this.ws=null}
    this.stream?.getTracks().forEach(t=>t.stop());this.stream=null;
    this.worklet?.port.close();this.worklet?.disconnect();this.input?.disconnect();this.worklet=this.input=null;
    this.silence();this.ac?.close().catch(()=>{});this.ac=null;this.h.status('Disconnected');
  }
}

