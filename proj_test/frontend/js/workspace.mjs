import {$,api,button,el,math} from './util.mjs';
import {Reader} from './reader.mjs';
import {Live} from './live.mjs';
import {begin,events,lesson,submit} from './practice.mjs';

$('main').innerHTML=`<div class="titlebar"><h1>Study workspace</h1><div class="actions"><button id="sample">Open sample lesson</button><button id="upload" class="primary">Upload document</button><input hidden type="file" id="picker" accept=".pdf,.png,.jpg,.jpeg,.webp"></div></div>
<details class="privacy" id="privacy"><summary>Privacy &amp; permissions</summary><label><input type="checkbox" id="storage"> Allow temporary storage of my uploaded file and extracted text. Remove my uploads when I withdraw.</label><label><input type="checkbox" id="google"> Allow the tutor to send page images and text, selections or marks, questions and optional microphone audio to Google.</label></details>
<div class="status" id="notice" role="status"></div>
<div class="workspace"><section class="panel"><div class="panelhead"><strong id="filename">Document reader</strong><button id="closeDoc" hidden>Close</button></div>
<div class="tools"><button id="prev" aria-label="Previous page">←</button><span id="pageNo">No page</span><button id="next" aria-label="Next page">→</button><button id="select">Select</button><button id="pen">Pen</button><button id="highlighter">Highlighter</button><button id="undo">Undo</button></div>
<div class="reader" id="view"><p id="empty">Open the sample lesson or upload your notes to begin.</p><div hidden class="surface" id="surface"><canvas id="paper"></canvas><div class="textLayer" id="text"></div><div id="steps"></div><canvas id="ink"></canvas></div></div>
<div class="panelbody"><div class="row" id="choices"></div><span id="focusLabel">Select a line or mark a step.</span> <button id="explain" disabled>Explain selection</button><button hidden id="markExplain">Explain mark</button></div></section>
<section class="panel tutor"><div class="panelhead"><strong>Study tutor</strong><button id="collapse" aria-expanded="true">Hide transcript</button></div><div class="transcript" id="chat" aria-live="polite"></div><div class="panelbody" id="practice" hidden></div>
<form class="composer" id="askForm"><label for="draft">Your question</label><textarea id="draft" placeholder="What happened in this step?"></textarea><div class="row"><button class="primary" id="send">Ask tutor</button><button type="button" id="call">Start call</button><button type="button" id="hang" hidden>Hang up</button></div><div id="connection" class="status">Disconnected</div><div id="recovery" class="row"></div></form></section></div>`;
const sampleId='sample-algebra',docKey='notelyzer.open-document';
let reader,live,epoch=0,answer,retry,attempt,locked=false,markTimer,hideTimer,micPending=false,idleTimer,uploading;
let grants={storage:false,google:false};
const channel=new BroadcastChannel('notelyzer.workspace');
const notice=text=>{$('notice').textContent=text};
const isSample=()=>reader?.meta.document_id===sampleId;
function controls(){
  const ready=!!reader?.ready;
  for(const id of ['send','call','draft','select','pen','highlighter','undo'])$(id).disabled=!ready;
  $('send').disabled||=locked||!!answer;
  $('call').disabled||=micPending||!!live?.stream;
  $('undo').disabled||=!reader?.strokes.length;
  $('prev').disabled=!ready||reader.page<=1;
  $('next').disabled=!ready||reader.page>=reader.meta.page_count;
  $('explain').disabled=!ready||locked||!!answer||!(reader.step||reader.selected);
  $('markExplain').disabled=!ready||locked||!!answer||!!(reader?.mark?.steps.length>1&&!reader.step);
  for(const t of ['select','pen','highlighter'])$(t).setAttribute('aria-pressed',String(reader?.tool===t));
}
function bubble(label,text='',mine=false){
  const node=el('div',undefined,'bubble'+(mine?' me':'')),body=el('span',text);
  node.append(el('small',label),body);$('chat').append(node);node.scrollIntoView({block:'nearest'});return {node,body};
}
function citation(node,source){
  if(!source)return;
  const {page,step}=source;
  const link=button('Page '+page+(step?' · Step '+step.stepId.slice(-1):''),async()=>{
    if(!reader?.ready)return;
    if(reader.page!==page)await turn(page);
    if(step){reader.pick(step);$(step.stepId)?.focus()}else $('view').scrollIntoView({block:'center'});
  });
  node.append(el('br'),link);
}
function renderPractice(open=false){
  const box=$('practice');box.replaceChildren();box.hidden=!attempt;if(!attempt)return;
  const a=attempt,rows=events().filter(e=>e.attemptId===a.attemptId);
  const done=rows.find(e=>e.type==='completion');
  if(done){
    box.append(el('strong',done.outcome==='after_hint'?'Correct after a hint.':'Correct on the first try.'));
    const link=el('a','View practice audit →');link.href='/audit?attemptId='+encodeURIComponent(a.attemptId);box.append(el('br'),link);return;
  }
  if(!open){box.append(button('Try a similar problem',()=>renderPractice(true),'primary'));return}
  const l=lesson(a.stepId),form=el('form',undefined,'practice'),input=el('input'),check=el('button','Check answer','primary'),feedback=el('p');
  input.required=true;input.setAttribute('aria-label','Practice answer');input.autocomplete='off';
  if(rows.some(e=>e.type==='hint'))feedback.textContent=l.hint;
  form.append(el('h3','Try a similar problem'),el('p',l.question),input,check,feedback);
  input.oninput=()=>{check.disabled=false};
  form.onsubmit=e=>{
    e.preventDefault();if(check.disabled||!input.value.trim())return;
    check.disabled=true;
    if(submit(a,input.value))renderPractice();
    else feedback.textContent=(a.stepId.startsWith('p1')&&input.value.trim()==='34'?'You added 7. ':'')+l.hint;
  };box.append(form);input.focus();
}
function finish(interrupted){
  if(!answer)return;
  const {bubble:b,source}=answer;answer=null;
  math(b.body);if(interrupted)b.node.append(el('small','Interrupted'));
  if(!interrupted&&b.body.textContent.trim()&&source.step&&isSample()){
    attempt=begin(source.step.stepId,'live');renderPractice();
  }
  citation(b.node,source);controls();
}
function snapshot(){return {page:reader.page,step:reader.step}}
function makeLive(){
  return new Live({allowed:()=>grants.google&&!!reader&&!reader.dead,
    status:s=>{$('connection').textContent=s;$('hang').hidden=s==='Disconnected';controls()},
    onSetup:()=>{if(reader?.ready)live.turn(reader.evidence(true),false)},
    spoken:t=>{if(!reader?.ready)return;if(!answer){answer={source:snapshot(),spoken:bubble('You','',true),bubble:bubble('Live tutor')};controls()}if(answer.spoken)answer.spoken.body.append(t)},
    text:t=>{if(!answer){answer={source:snapshot(),bubble:bubble('Live tutor')};controls()}answer.bubble.body.append(t)},
    end:finish,failure:m=>{finish(true);notice(m);controls()}});
}
function clearTimers(){clearTimeout(markTimer);clearTimeout(hideTimer);$('markExplain').hidden=true}
function changed(kind,message){
  controls();clearTimers();$('choices').replaceChildren();
  if(kind==='error'){notice(message);return}
  if(kind==='loading'){ $('focusLabel').textContent='Rendering page…';return}
  $('pageNo').textContent=reader.page+' / '+reader.meta.page_count;
  $('focusLabel').textContent=reader.step?.excerpt||reader.selected|| (reader.mark?'Marked region':'Select a line or mark a step.');
  if(reader.mark?.steps.length>1&&!reader.step){
    $('focusLabel').textContent='Choose a step in the mark.';
    for(const s of reader.mark.steps)$('choices').append(button(s.excerpt,()=>reader.pick(s)));
  }
  if(reader.mark)markTimer=setTimeout(()=>{$('markExplain').hidden=false;hideTimer=setTimeout(()=>{$('markExplain').hidden=true},6000)},reader.tool==='highlighter'?1000:1500);
  if(live?.ready)live.turn(reader.evidence(kind==='page'),false);
}
function dispose(){
  ++epoch;clearTimers();clearTimeout(idleTimer);uploading?.abort();uploading=null;reader?.dispose();
  live?.stop();live=null;reader=null;answer=retry=attempt=null;locked=micPending=false;sessionStorage.removeItem(docKey);
  for(const id of ['choices','steps','text','practice','recovery','chat'])$(id).replaceChildren();
  for(const id of ['paper','ink']){$(id).width=1;$(id).height=1}
  $('surface').hidden=true;$('empty').hidden=false;$('practice').hidden=true;$('closeDoc').hidden=true;
  $('filename').textContent='Document reader';$('pageNo').textContent='No page';$('draft').value='';$('focusLabel').textContent='Select a line or mark a step.';controls();
}
async function removeDoc(id){
  if(!id||id===sampleId)return;
  try{await api('documents/'+id,{method:'DELETE'});channel.postMessage({deleted:id})}catch(e){if(e.status!==404)notice('Deletion failed. The idle expiry still applies.')}
}
function armExpiry(){
  clearTimeout(idleTimer);
  if(reader&&!isSample())idleTimer=setTimeout(()=>{const id=reader.meta.document_id;dispose();void removeDoc(id);notice('The private workspace expired.')},3600000);
}
let lastTouch=0;
async function touch(){
  if(!reader||isSample()||Date.now()-lastTouch<30000)return;
  const current=reader;lastTouch=Date.now();
  try{await api('documents/'+current.meta.document_id);if(reader===current)armExpiry()}catch(e){if(e.status===404&&current===reader){dispose();notice('Document expired or deleted.')}}
}
for(const event of ['pointerdown','keydown'])document.addEventListener(event,touch);
async function show(meta,token,restore){
  if(epoch!==token){await removeDoc(meta.document_id);return}
  reader=new Reader(meta,changed);live=makeLive();
  $('surface').hidden=false;$('empty').hidden=true;$('closeDoc').hidden=false;$('filename').textContent=meta.filename;
  sessionStorage.setItem(docKey,meta.document_id);await reader.open();if(epoch!==token)return;
  armExpiry();if(restore&&isSample()){
    const recent=events().at(-1);if(recent){attempt=recent;renderPractice(true)}
  }
  notice(isSample()?'Select a worked step to explore the explanation.':'Your private document is ready.');
}
async function openId(id,restore=false){
  const prior=reader?.meta.document_id;dispose();const token=epoch;
  if(prior!==id)await removeDoc(prior);
  try{const meta=await api('documents/'+id);await show(meta,token,restore)}catch(e){if(token===epoch){dispose();notice(e.message)}}
}
async function turn(n){try{await reader.turn(n)}catch(e){if(reader&&!reader.dead)notice(e.message)}}
$('prev').onclick=()=>turn(reader.page-1);$('next').onclick=()=>turn(reader.page+1);
for(const t of ['select','pen','highlighter'])$(t).onclick=()=>{reader.setTool(t);controls()};
$('undo').onclick=()=>reader.undo();
$('sample').onclick=()=>openId(sampleId);
$('closeDoc').onclick=()=>{const id=reader.meta.document_id;dispose();void removeDoc(id);notice('Document closed.')};
$('upload').onclick=()=>{if(!grants.storage){$('privacy').open=true;$('storage').focus();notice('Allow temporary storage before uploading.')}else $('picker').click()};
$('picker').onchange=async()=>{
  const file=$('picker').files[0];$('picker').value='';if(!file)return;
  const prior=reader?.meta.document_id;dispose();const token=epoch;await removeDoc(prior);if(token!==epoch)return;
  const data=new FormData();data.append('file',file);notice('Uploading…');
  try{
    const meta=await new Promise((resolve,reject)=>{
      const xhr=uploading=new XMLHttpRequest();xhr.open('POST','/api/documents/upload');xhr.responseType='json';
      xhr.upload.onprogress=e=>{if(token===epoch&&e.lengthComputable)notice('Uploading '+Math.round(100*e.loaded/e.total)+'%')};
      xhr.onload=()=>xhr.status===200?resolve(xhr.response):reject(Error(xhr.response?.detail||'Upload rejected'));
      xhr.onerror=xhr.onabort=()=>reject(Error('Upload interrupted'));xhr.send(data);
    });if(token===epoch)uploading=null;await show(meta,token,false);
  }catch(e){if(token===epoch){dispose();notice(e.message)}}
};
function applyGrant(p,value){
  grants[p]=value;$(p).checked=value;
  if(!value&&p==='google'){live?.stop();finish(true);micPending=false;controls()}
  if(!value&&p==='storage'&&(uploading||(reader&&!isSample())))dispose();
}
channel.onmessage=({data})=>{
  if(data.deleted&&data.deleted===reader?.meta.document_id){dispose();notice('Document deleted.')}
  if(['google','storage'].includes(data.provider))applyGrant(data.provider,data.accepted);
};
for(const p of ['storage','google'])$(p).onchange=async()=>{
  const value=$(p).checked;$(p).disabled=true;
  if(!value){applyGrant(p,false);channel.postMessage({provider:p,accepted:false})}
  try{
    const grant=await api('session/consent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider:p,accepted:value})});
    applyGrant(p,value);channel.postMessage(grant);notice(value?'Permission enabled.':'Permission withdrawn.');
  }catch(e){notice(e.message);$(p).checked=grants[p]}finally{$(p).disabled=false}
};
function prepared(source,question){
  if(!isSample()||!source.step)return;
  retry=null;$('recovery').replaceChildren();$('draft').value='';
  bubble('You',question,true);const b=bubble('Prepared sample',lesson(source.step.stepId).answer);
  citation(b.node,source);attempt=begin(source.step.stepId,'prepared');renderPractice();notice('Prepared explanation ready.');
}
function showGooglePermission(action){
  $('privacy').open=true;
  $('google').focus();
  notice('To use Gemini Live, allow sharing with Google above, then select '+action+'.');
}
function offerRetry(question,source,parts){
  retry={source,parts,question};
  $('draft').value=question;
  $('recovery').replaceChildren(button('Retry',()=>{if(retry)ask(retry.question,retry)}));
  if(isSample()&&source.step)$('recovery').append(button('Use prepared sample',()=>prepared(source,question)));
}
async function ask(question,saved=null){
  if(!reader?.ready||!question.trim()||locked||answer)return;
  const token=epoch,source=saved?.source||snapshot(),parts=saved?.parts||reader.evidence(true);
  if(!grants.google){
    offerRetry(question,source,parts);
    showGooglePermission('Retry');
    return;
  }
  locked=true;controls();$('recovery').replaceChildren();const connection=live;
  try{
    await live.connect();if(token!==epoch)return;
    if(!reader.ready||(!saved&&reader.page!==source.page))throw Error('The page changed. Retry to ask about the original step.');
    connection.silence();
    if(!connection.turn([...parts,{text:question}],true))throw Error('Question was not sent.');
    bubble('You',question,true);answer={source,bubble:bubble('Live tutor')};retry=null;$('draft').value='';notice('Question sent.');
  }catch(e){
    if(token!==epoch)return;
    offerRetry(question,source,parts);notice(e.message);
  }finally{if(token===epoch){locked=false;controls()}}
}
$('draft').oninput=()=>{retry=null;$('recovery').replaceChildren()};
$('askForm').onsubmit=e=>{e.preventDefault();void ask($('draft').value,retry)};
for(const id of ['explain','markExplain']){
  $(id).onpointerdown=e=>e.preventDefault();
  $(id).onclick=()=>ask(isSample()&&reader.step?.stepId.endsWith('s2')?'Why did the sign change here?':reader.mark?'Explain the marked part of this page.':'Explain this selected step.');
}
$('call').onclick=async()=>{
  if(!grants.google){showGooglePermission('Start call');return}
  const token=epoch;micPending=true;controls();
  try{await live.mic()}catch(e){if(epoch===token)notice(e.message)}finally{if(token===epoch){micPending=false;controls()}}
};
$('hang').onclick=()=>{live?.stop();finish(true);micPending=false;controls();notice('Call ended.')};
$('collapse').onclick=()=>{const hide=!$('chat').hidden;$('chat').hidden=hide;$('collapse').textContent=hide?'Show transcript':'Hide transcript';$('collapse').setAttribute('aria-expanded',String(!hide))};
window.addEventListener('pagehide',()=>{live?.stop();reader?.dispose()});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
controls();
try{
  const previous=sessionStorage.getItem(docKey);
  grants=await api('session',{method:'POST'});for(const p of ['storage','google'])$(p).checked=grants[p];
  if(location.pathname==='/demo-user'){if(previous&&previous!==sampleId)await removeDoc(previous);await openId(sampleId,previous===sampleId)}
  else if(previous)await openId(previous,true);
  if(location.search.includes('upload=1')){$('privacy').open=true;notice('Enable storage, then choose Upload document.')}
}catch(e){notice(e.message)}

