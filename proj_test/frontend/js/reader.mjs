import {getDocument,GlobalWorkerOptions,TextLayer} from '../vendor/pdfjs/pdf.mjs';
import {$,button} from './util.mjs';
import {bounds,cluster,near,draw} from './ink.mjs';
GlobalWorkerOptions.workerSrc=new URL('../vendor/pdfjs/pdf.worker.mjs',import.meta.url).href;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export class Reader{
  constructor(meta,changed){
    Object.assign(this,{meta,changed,page:1,zoom:1,tool:'select',strokes:[],revision:0,selected:'',step:null});
    this.abort=new AbortController();
    const opt={signal:this.abort.signal};
    const ink=$('ink'),view=$('view');
    for(const name of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'])
      ink.addEventListener(name,e=>this.pointer(e),opt);
    view.addEventListener('wheel',e=>{
      if(e.ctrlKey||e.metaKey){e.preventDefault();this.scale(this.zoom*Math.exp(-e.deltaY*.002),e.clientX,e.clientY)}
    },{...opt,passive:false});
    const pinch=e=>{
      if(e.touches.length!==2){this.pinch=null;return}
      e.preventDefault();
      const [a,b]=e.touches,d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
      if(this.pinch)this.scale(this.zoom*d/this.pinch,(a.clientX+b.clientX)/2,(a.clientY+b.clientY)/2);
      this.pinch=d;
    };
    for(const name of ['touchstart','touchmove','touchend'])view.addEventListener(name,pinch,{...opt,passive:false});
    document.addEventListener('selectionchange',()=>{
      clearTimeout(this.selectTimer);
      this.selectTimer=setTimeout(()=>{
        const sel=getSelection();
        if(!this.ready||!sel.rangeCount||!$('text').contains(sel.anchorNode))return;
        const text=sel.toString().slice(0,16000);
        if(text!==this.selected){this.selected=text;this.step=this.steps().find(s=>s.excerpt===text)||null;changed('selection')}
      },80);
    },opt);
    this.size=new ResizeObserver(()=>{if(this.ready && this.fit!==this.fitWidth())this.scale(this.zoom)});
    this.size.observe(view);
  }
  fitWidth(){return Math.max(180,$('view').clientWidth-32)}
  steps(){return (this.meta.steps||[]).filter(s=>s.page===this.page)}
  async open(){
    const url='/api/documents/'+this.meta.document_id+'/file';
    if(this.meta.doc_type==='pdf'){
      this.task=getDocument({url,isEvalSupported:false,cMapUrl:'/vendor/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/vendor/pdfjs/standard_fonts/'});
      this.pdf=await this.task.promise;
    }else{
      const res=await fetch(url,{signal:this.abort.signal});
      if(!res.ok)throw Error('Document unavailable');
      const blob=await res.blob();if(this.dead)return;
      this.url=URL.createObjectURL(blob);this.img=new Image();this.img.src=this.url;await this.img.decode();
    }
    if(!this.dead)await this.turn(1);
  }
  async turn(n){
    if(this.dead||n<1||n>this.meta.page_count)return;
    const rev=++this.revision;this.ready=false;this.page=n;
    this.renderTask?.cancel();this.layer?.cancel();clearTimeout(this.sharp);
    this.strokes=[];this.active=null;this.selected='';this.step=null;this.mark=null;this.changed('loading');
    $('steps').replaceChildren();$('text').replaceChildren();
    this.pg=this.pdf?await this.pdf.getPage(n):null;
    if(this.dead||rev!==this.revision)return;
    const base=this.pg?this.pg.getViewport({scale:1}):{width:this.img.width,height:this.img.height};
    this.w=base.width;this.h=base.height;this.zoom=1;this.layout();
    await this.raster(rev);
    if(this.dead||rev!==this.revision)return;
    if(this.pg){
      this.layer=new TextLayer({textContentSource:this.pg.streamTextContent(),container:$('text'),viewport:this.pg.getViewport({scale:this.fit/this.w})});
      await this.layer.render();
    }
    if(this.dead||rev!==this.revision)return;
    for(const s of this.steps()){
      const b=button(s.excerpt,()=>this.pick(s),'line');
      const [l,t,r,bt]=s.bounds;
      Object.assign(b.style,{left:l*100+'%',top:t*100+'%',width:(r-l)*100+'%',height:(bt-t)*100+'%'});
      b.id=s.stepId;b.setAttribute('aria-label','Select step '+s.stepId.slice(-1)+', '+s.excerpt);
      $('steps').append(b);
    }
    this.ready=true;this.setTool(this.tool);this.paint();this.changed('page');
  }
  pick(s){this.selected=s.excerpt;this.step=s;for(const b of $('steps').children)b.classList.toggle('picked',b.id===s.stepId);this.changed('selection')}
  layout(){
    this.fit=this.fitWidth();const width=this.fit*this.zoom;
    const surface=$('surface');surface.style.width=width+'px';surface.style.height=width*this.h/this.w+'px';
    surface.style.setProperty('--scale-factor',width/this.w);
  }
  scale(z,x,y){
    if(!this.ready)return;
    const surface=$('surface'),view=$('view'),old=surface.getBoundingClientRect();
    const px=x??old.left,py=y??old.top;
    this.zoom=clamp(z,.5,4);this.layout();
    const fresh=surface.getBoundingClientRect();
    view.scrollLeft+=fresh.left+(px-old.left)*fresh.width/old.width-px;
    view.scrollTop+=fresh.top+(py-old.top)*fresh.height/old.height-py;
    this.paint();clearTimeout(this.sharp);this.sharp=setTimeout(()=>this.raster(this.revision).catch(e=>{if(!this.dead)this.changed('error',e.message)}),150);
  }
  async raster(rev){
    const width=this.fit*this.zoom*devicePixelRatio;
    const k=Math.min(width/this.w,8192/this.w,8192/this.h,Math.sqrt(16e6/(this.w*this.h)),this.img?1:Infinity);
    const c=document.createElement('canvas');c.width=Math.max(1,Math.floor(this.w*k));c.height=Math.max(1,Math.floor(this.h*k));
    const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
    this.renderTask?.cancel();
    if(this.pg){
      this.renderTask=this.pg.render({canvasContext:ctx,viewport:this.pg.getViewport({scale:k})});
      try{await this.renderTask.promise}catch(e){if(e.name==='RenderingCancelledException')return;throw e}
    }else ctx.drawImage(this.img,0,0,c.width,c.height);
    if(!this.dead&&rev===this.revision){c.id='paper';$('paper').replaceWith(c);this.paint()}
  }
  setTool(tool){this.tool=tool;$('ink').style.pointerEvents=tool==='select'?'none':'auto'}
  pointer(e){
    if(!this.ready||!e.isPrimary||e.button>0)return;
    const rect=$('ink').getBoundingClientRect();
    const p=[clamp((e.clientX-rect.left)/rect.width,0,1),clamp((e.clientY-rect.top)/rect.height,0,1)];
    if(e.type==='pointerdown'){
      this.active={id:e.pointerId,tool:this.tool,width:(this.tool==='pen'?3:14)/rect.width,points:[p]};
      $('ink').setPointerCapture(e.pointerId);return;
    }
    if(this.active?.id!==e.pointerId)return;
    if(e.type==='pointermove'){this.active.points.push(p);this.paint();return}
    const s=this.active;this.active=null;
    if(e.type==='pointerup'){
      s.points.push(p);s.box=bounds(s.points);
      if(Math.hypot((s.box[2]-s.box[0])*rect.width,(s.box[3]-s.box[1])*rect.height)>3){
        this.strokes.push(s);this.updateMark();
      }
    }
    this.paint();
  }
  paint(){
    const c=$('ink'),p=$('paper');c.width=p.width;c.height=p.height;
    draw(c.getContext('2d'),this.active?[...this.strokes,this.active]:this.strokes,c.width,c.height);
  }
  undo(){if(this.strokes.pop()){this.paint();this.updateMark()}}
  crop(box,pad=0){
    const p=$('paper'),surface=$('surface').getBoundingClientRect();
    const [l,t,r,b]=box.map((v,i)=>clamp(v+(i<2?-1:1)*pad/(i%2?surface.height:surface.width),0,1));
    const w=Math.max(1,(r-l)*p.width),h=Math.max(1,(b-t)*p.height),k=Math.min(1,1600/Math.max(w,h));
    const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
    const ctx=c.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height);
    for(const src of [p,$('ink')])ctx.drawImage(src,l*p.width,t*p.height,w,h,0,0,c.width,c.height);
    return c.toDataURL('image/jpeg',.85).split(',')[1];
  }
  updateMark(){
    this.paint();
    const rect=$('surface').getBoundingClientRect(),box=cluster(this.strokes,rect.width,rect.height);
    this.mark=null;this.step=null;this.selected='';
    for(const b of $('steps').children)b.classList.remove('picked');
    if(box){
      const steps=this.steps().filter(s=>near(s.bounds,box));
      const spans=[...$('text').querySelectorAll('span[role=presentation]')];
      const text=spans.filter(s=>{const a=s.getBoundingClientRect();return near(box,[(a.left-rect.left)/rect.width,(a.top-rect.top)/rect.height,(a.right-rect.left)/rect.width,(a.bottom-rect.top)/rect.height])}).map(s=>s.textContent).join(' ').slice(0,16000);
      this.mark={box,tool:this.strokes.at(-1).tool,text,steps,image:this.crop(box,25)};
      if(steps.length===1)this.step=steps[0];
    }
    this.changed('mark');
  }
  evidence(full=false){
    const m=this.mark;
    const detail={page:this.page,selection:this.selected,step:this.step?.stepId||null,mark:m?{bounds:m.box,tool:m.tool,text:m.text}:null};
    if(full)detail.pages=this.meta.pages.filter(p=>Math.abs(p.page-this.page)<=1).map(p=>({page:p.page,text:p.text.slice(0,16000)}));
    const parts=[{text:JSON.stringify(detail)}];
    if(full)parts.push({inlineData:{mimeType:'image/jpeg',data:this.crop([0,0,1,1])}});
    if(m)parts.push({inlineData:{mimeType:'image/jpeg',data:m.image}});
    return parts;
  }
  dispose(){
    this.dead=true;this.ready=false;this.abort.abort();this.size.disconnect();clearTimeout(this.selectTimer);clearTimeout(this.sharp);
    this.layer?.cancel();this.renderTask?.cancel();this.task?.destroy().catch(()=>{});if(this.url)URL.revokeObjectURL(this.url);
  }
}

