const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn,execFileSync}=require('node:child_process');
const {mkdtempSync,rmSync,readFileSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const {once}=require('node:events');
const net=require('node:net');

test('signed-out browser, prepared practice, continuous call, privacy and outages',{skip:!process.env.LIVE_TEST_BROWSER,timeout:150000},async t=>{
  const {chromium}=require('playwright');
  const root=resolve(__dirname,'../..'), data=mkdtempSync(join(tmpdir(),'notelyzer-test-'));
  const python=process.env.TEST_PYTHON||join(root,process.platform==='win32'?'.venv/Scripts/python.exe':'.venv/bin/python');
  const probe=net.createServer();probe.listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(r=>probe.close(r));
  const url='http://127.0.0.1:'+port;
  const server=spawn(python,['backend/tests/run_service.py',String(port)],{cwd:root,env:{...process.env,NOTELYZER_DATA:data,GEMINI_API_KEY:''},stdio:['pipe','ignore','ignore'],windowsHide:true});
  t.after(async()=>{
    if(server.exitCode===null&&server.signalCode===null){
      const exited=once(server,'exit');
      server.stdin.end();
      await exited;
    }
    rmSync(data,{recursive:true,force:true,maxRetries:3});
  });
  for(let i=0;i<80;i++){
    try{if((await fetch(url+'/api/health')).ok)break}catch{}
    await new Promise(r=>setTimeout(r,100));
  }
  const browser=await chromium.launch({executablePath:process.env.LIVE_TEST_BROWSER,headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--no-first-run']});
  t.after(()=>browser.close());
  const ctx=await browser.newContext({viewport:{width:390,height:844},permissions:['microphone']});
  const errors=[];ctx.on('page',p=>p.on('pageerror',err=>errors.push(err.message)));
  const page=await ctx.newPage();page.setDefaultTimeout(7500);
  const click=id=>page.locator('#'+id).click();
  const wait=fn=>page.waitForFunction(fn);
  await t.test('phone lesson, citations, wrong answer, retry, restore and first try',async()=>{
    await page.goto(url+'/demo-user');
    await click('call');
    assert.equal(await page.evaluate(()=>document.querySelector('#privacy').open && document.activeElement.id==='google'),true);
    await click('p1-s2');await click('explain');
    assert.equal(await page.locator('#chat').innerText(),'');
    await page.getByRole('button',{name:'Use prepared sample'}).click();
    assert.match(await page.locator('#chat').innerText(),/subtract 5/i);
    await page.getByRole('button',{name:'Page 1 · Step 2'}).click();
    assert.equal(await page.evaluate(()=>document.activeElement.id),'p1-s2');
    await page.getByText('Try a similar problem',{exact:true}).click();
    await page.getByLabel('Practice answer').fill('34');await page.getByText('Check answer').click();
    assert.match(await page.locator('#practice').innerText(),/You added 7/);
    await page.locator('#practice form').evaluate(f=>f.requestSubmit());
    await page.getByLabel('Practice answer').fill('20');await page.getByText('Check answer').click();
    await page.reload();await page.getByText('View practice audit').click();
    assert.equal(await page.locator('ol li').count(),5);
    await page.goto(url+'/demo-user');await click('next');await click('p2-s2');await click('explain');
    await page.getByRole('button',{name:'Use prepared sample'}).click();
    await page.getByText('Try a similar problem',{exact:true}).click();
    await page.getByLabel('Practice answer').fill('11 + 4');await page.getByText('Check answer').click();
    await page.goto(url+'/admin');
    assert.deepEqual(await page.locator('.metrics').first().locator('b').allTextContents(),['2','3','1','1','1','1']);
    for(const route of ['/','/app','/docs','/api/docs','/architecture','/security','/data','/prompt','/presentation','/pitchdeck','/demo-admin','/audit']){
      await page.goto(url+route,{waitUntil:'domcontentloaded'});assert.equal((await page.reload({waitUntil:'domcontentloaded'})).status(),200);
    }
    const res=await ctx.request.get(url+'/prompt/download');assert.deepEqual(await res.body(),readFileSync(join(root,'MASTER_PROMPT.md')));
  });
  let tokens=0;
  await ctx.route('**/api/voice/live-token',async route=>{
    // Preserve the real backend permission decision even with a mocked provider.
    const res=await route.fetch();
    if(res.status()===503){tokens++;return route.fulfill({json:{token:'auth_tokens/'+tokens,model:'models/gemini-3.8-live'}})}
    return route.fulfill({response:res});
  });
  await ctx.addInitScript(()=>{
    if(!navigator.mediaDevices)return;
    window.sockets=[];window.hold=false;window.tracks=[];
    const gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia=async c=>{
      if(window.deny)throw new DOMException('denied','NotAllowedError');
      const stream=await gum(c);window.tracks.push(...stream.getTracks());return stream;
    };
    window.WebSocket=class{
      constructor(){this.sent=[];this.readyState=0;this.bufferedAmount=0;window.sockets.push(this);setTimeout(()=>{if(this.readyState===0){this.readyState=1;this.onopen?.()}},0)}
      send(data){const m=JSON.parse(data);this.sent.push(m);if(m.setup&&!window.hold)setTimeout(()=>this.frame({setupComplete:{}}),0)}
      frame(m){this.onmessage?.({data:JSON.stringify(m)})}
      close(){this.readyState=3;this.onclose?.()}
    };
  });
  await page.setViewportSize({width:1280,height:900});await page.goto(url+'/demo-user');
  await click('p1-s2');
  await page.locator('#draft').fill('Why subtract five?');await click('send');
  assert.equal(await page.evaluate(()=>document.activeElement.id),'google');
  assert.equal(await page.locator('#draft').inputValue(),'Why subtract five?');
  assert.equal(tokens,0);
  await page.locator('#google').check();
  await wait(()=>!document.querySelector('#google').disabled);
  await click('next');
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await wait(()=>sockets[0]?.sent.some(m=>m.clientContent?.turnComplete));
  const original=await page.evaluate(()=>sockets[0].sent.find(m=>m.clientContent?.turnComplete).clientContent.turns[0].parts);
  assert.equal(JSON.parse(original[0].text).step,'p1-s2');
  assert.equal(original.at(-1).text,'Why subtract five?');
  assert.equal(await page.evaluate(()=>tracks.length),0);
  await click('hang');await click('prev');
  await page.reload();await page.locator('#p1-s2').waitFor();
  tokens=0;
  await page.locator('#privacy summary').click();
  const other=await ctx.newPage();await other.goto(url+'/app');await other.locator('#privacy summary').click();
  async function grant(p,value){await p.locator('#google').setChecked(value);await p.waitForFunction(()=>!document.querySelector('#google').disabled)}
  const last=fn=>page.evaluate(fn);
  async function stroke(y){
    await click('pen');
    const b=await page.locator('#ink').boundingBox();
    await page.mouse.move(b.x+b.width*.12,b.y+b.height*y);await page.mouse.down();
    await page.mouse.move(b.x+b.width*.34,b.y+b.height*(y+.005),{steps:5});await page.mouse.up();
  }
  await t.test('one socket, silent selection and marks, voice, interruption and cross-tab withdrawal',async()=>{
    await click('call');await wait(()=>document.querySelector('#connection').textContent==='Listening');
    await click('p1-s2');await stroke(.58);await stroke(.30);await stroke(.58);await click('undo');await click('undo');await click('undo');
    await wait(()=>sockets[0].sent.some(m=>m.realtimeInput?.audio));
    const evidence=await last(()=>sockets[0].sent.filter(m=>m.clientContent).map(m=>({complete:m.clientContent.turnComplete,parts:m.clientContent.turns[0].parts})));
    assert.ok(evidence.every(e=>!e.complete));assert.ok(evidence.some(e=>JSON.parse(e.parts[0].text).mark&&e.parts.some(p=>p.inlineData)));
    assert.equal(JSON.parse(evidence.at(-1).parts[0].text).mark,null);
    await last(()=>sockets[0].frame({serverContent:{inputTranscription:{text:'Why subtract?'},outputTranscription:{text:'Subtract equally.'},modelTurn:{parts:[{inlineData:{data:'AAAAAA=='}}]}}}));
    await last(()=>sockets[0].frame({serverContent:{interrupted:true}}));assert.match(await page.locator('#chat').innerText(),/Interrupted/);
    await click('next');await wait(()=>document.querySelector('#pageNo').textContent==='2 / 2');
    assert.equal(await last(()=>sockets.length),1);assert.equal(tokens,1);
    await grant(other,false);await wait(()=>tracks.every(t=>t.readyState==='ended')&&sockets[0].readyState===3);
    assert.equal((await ctx.request.post(url+'/api/voice/live-token')).status(),403);
    await grant(other,true);await page.evaluate(()=>window.hold=true);await click('call');
    await wait(()=>sockets.length===2&&sockets[1].sent.some(m=>m.setup));await grant(other,false);
    await wait(()=>sockets[1].readyState===3);await last(()=>{window.hold=false;sockets[1].frame({setupComplete:{}})});
    assert.equal(await last(()=>sockets[1].sent.length),1);
  });
  await t.test('private file, fresh retry, microphone denial, late frames and isolation',async()=>{
    await grant(other,true);await page.locator('#storage').check();await wait(()=>!document.querySelector('#storage').disabled);
    const phrase='PRIVATE-ALGEBRA-6521';
    const pdf=execFileSync(python,['-c',"import fitz,sys;d=fitz.open();d.new_page().insert_text((50,50),'PRIVATE-ALGEBRA-6521');sys.stdout.buffer.write(d.tobytes())"]);
    await page.locator('#picker').setInputFiles({name:'private.pdf',mimeType:'application/pdf',buffer:pdf});
    await wait(()=>document.querySelector('#notice').textContent.includes('private document is ready'));
    await last(()=>{window.hold=true;window.previousSocket=sockets.at(-1)});await page.locator('#draft').fill('Explain the text');await click('send');
    await wait(()=>sockets.at(-1)!==previousSocket&&sockets.at(-1).sent.some(m=>m.setup));await last(()=>sockets.at(-1).close());
    await wait(()=>document.querySelector('#notice').textContent.includes('Gemini Live connection'));
    assert.equal(await page.locator('#draft').inputValue(),'Explain the text');
    await page.route('**/api/voice/live-token',route=>route.fulfill({status:503,json:{detail:'Live tutor is unavailable. Check server configuration.'}}));
    await page.getByRole('button',{name:'Retry',exact:true}).click();
    await wait(()=>document.querySelector('#notice').textContent.includes('Live token'));
    await page.unroute('**/api/voice/live-token');
    const before=tokens;await last(()=>window.hold=false);await page.getByRole('button',{name:'Retry',exact:true}).click();
    await wait(()=>sockets.at(-1).sent.some(m=>m.clientContent?.turnComplete));assert.equal(tokens,before+1);
    await last(()=>{const ws=sockets.at(-1);ws.frame({serverContent:{outputTranscription:{text:'Partial answer'}}});ws.close()});
    assert.match(await page.locator('#chat').innerText(),/Partial answer[\s\S]*Interrupted/);
    assert.equal(await page.locator('#recovery button').count(),0);
    await last(()=>window.deny=true);await click('call');await wait(()=>document.querySelector('#notice').textContent.includes('still type'));
    await page.locator('#draft').fill('Another question');await click('send');
    await wait(()=>sockets.at(-1).sent.some(m=>m.clientContent?.turnComplete));
    await last(()=>window.privateSocket=sockets.at(-1));await click('sample');await page.locator('#p1-s2').waitFor();
    await last(()=>privateSocket.frame({serverContent:{outputTranscription:{text:'PRIVATE-ALGEBRA-6521'}}}));
    assert.equal(await page.locator('#chat').innerText(),'');
    await click('p1-s2');await click('explain');await wait(()=>sockets.at(-1)!==privateSocket&&sockets.at(-1).sent.some(m=>m.clientContent?.turnComplete));
    assert.ok(!(await last(()=>JSON.stringify(sockets.at(-1).sent))).includes(phrase));
    assert.ok(!(await last(()=>JSON.stringify(sessionStorage))).includes(phrase));
    await page.goto(url+'/admin');assert.ok(!(await page.locator('body').innerText()).includes(phrase));
  });
  assert.deepEqual(errors,[]);
});

