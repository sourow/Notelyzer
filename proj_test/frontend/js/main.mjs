import {$,el} from './util.mjs';
import {events,counts} from './practice.mjs';
const path=location.pathname;
const main=$('main');
if(path==='/')main.innerHTML='<section class="hero"><div><h1>Understand the step that stopped you.</h1><p>Mark a line in your notes, ask why it works, then try the same idea on a new problem.</p><div class="actions"><a class="btn primary" href="/demo-user">Open sample lesson →</a><a class="btn" href="/app?upload=1">Upload document</a></div></div><div class="preview"><div class="sheet"><small>Algebra · Worked example</small><p>3x + 5 = 17</p><p><mark>3x = 17 − 5 = 12</mark></p><p>x = 4</p></div><div class="hero-note">Why did the sign change here?</div></div></section>';
else if(['/app','/demo-user'].includes(path))await import('./workspace.mjs');
else{
  const article=el('article',undefined,'article');main.append(article);
  const heading=text=>article.append(el('h2',text));
  const p=text=>article.append(el('p',text));
  const titles={'/docs':'Product guide','/data':'Your study data','/architecture':'From mark to practice','/security':'Security & limits','/presentation':'A lesson in transfer','/pitchdeck':'Notelyzer pitch deck','/audit':'Practice timeline','/admin':'Classroom','/demo-admin':'Classroom','/prompt':'Build prompt'};
  article.append(el('h1',titles[path]||'Page unavailable'));
  document.title=titles[path]+' · Notelyzer';
  if(path==='/prompt'){
    const a=el('a','Download verbatim prompt','btn');a.href='/prompt/download';article.append(a);
    article.append(el('pre',await (await fetch(a.href)).text()));
  }else if(path==='/audit'){
    const id=new URLSearchParams(location.search).get('attemptId');
    const rows=events().filter(e=>!id||e.attemptId===id);
    if(!rows.length)p('Complete a sample explanation to start a timeline in this tab.');
    const ol=el('ol',undefined,'timeline');
    for(const e of rows)ol.append(el('li',new Date(e.at).toLocaleTimeString()+' · '+e.stepId+' · '+e.type+' / '+e.outcome+' · '+e.mode));
    article.append(ol);
  }else if(path.endsWith('admin')){
    for(const [name,rows] of [['This tab’s sample activity',events()],['Synthetic example',[['explanation','shown'],['attempt','correct'],['completion','first_try']].map(([type,outcome])=>({type,outcome,attemptId:'example'}))]]){
      heading(name);const group=el('div',undefined,'metrics');
      for(const [k,v] of Object.entries(counts(rows))){const box=el('div',undefined,'metric');box.append(el('b',v),el('span',k));group.append(box)}article.append(group);
    }
  }else{
    const sections={
      '/docs':[['Study a worked example','Open the sample lesson, select an equation and choose Explain. Follow its citation, then try a similar problem. Prepared sample works without a Google key.'],['Bring your notes','Enable temporary storage in Privacy, then upload PDF, JPEG, PNG or WebP. The default limit is 50 MiB and 16 million image pixels. Select text or draw with the pen or highlighter.'],['Connect Live','Set GEMINI_API_KEY in backend/.env or the server environment. Enable Google consent. Start call needs microphone permission and HTTPS or localhost. Typing needs no microphone.'],['Run locally','Install backend/requirements.txt in a Python 3.11+ virtual environment. Run python -m uvicorn app:app --app-dir backend --port 8000 from the project root.'],['Verification','See the verification record below for the local test results and external access limits.']],
      '/architecture':[['1 · Reader','PDF.js renders the page and selectable text. The ink layer records normalized points. A marked region supplies a crop and overlapping text.'],['2 · Live watcher','The backend checks consent and exchanges its server key for a short-lived token. A single browser socket carries quiet context updates and optional microphone audio.'],['3 · Tutor','An explicit question completes a turn. The transcript and citation stay with the document. Prepared explanations cover the indexed sample steps.'],['4 · Practice checker','A completed sample explanation opens a transfer exercise. The checker appends outcome-only events. Classroom and audit read the same tab-local history.']],
      '/data':[['Source','The two-page algebra lesson and practice feedback were authored for this project. The classroom labels synthetic examples separately.'],['Private uploads','Storage consent permits a temporary original and extracted page text on the server. Closing or replacing an upload deletes it. Idle uploads expire after one hour. Withdrawing storage consent deletes all uploads owned by the session.'],['Google processing','With consent, the browser can send page images and text, selection, ink crops, questions and optional microphone audio to Google. Withdrawal stops the application connection. Previously transmitted information is subject to the provider’s policies.'],['Learning events','Only identifiers, timestamps, sample step, mode and outcomes enter tab session storage. Private conversations and drawings stay in browser memory.']],
      '/security':[['Session access','A random HttpOnly SameSite=Lax cookie binds consent and ownership. HTTPS cookies also use Secure. Private file and API responses use no-store.'],['Credentials','The server retains the Google API key and returns a single-use ephemeral token. Cross-site token requests are rejected.'],['Deployment limits','This prototype uses one server instance and local SQLite. Use persistent storage for restart durability on a host with an ephemeral filesystem. The classroom is a signed-out view of this tab, not a shared roster. Browser events are editable by the learner and do not establish identity.']],
      '/presentation':[['The learner problem','A student can repeat “move the five” without understanding why the equation remains balanced.'],['The working lesson','Select the second equation, ask why the sign changes and follow the explanation back to its source.'],['Evidence of transfer','The new problem changes the numbers. A wrong answer earns a targeted hint. The audit distinguishes first-try success from success after a hint.'],['Next milestone','Observe students using their own notes and compare independent performance on a later problem.']],
      '/pitchdeck':[['Problem','A worked solution shows what happened. A learner still needs to understand why a specific step is valid.'],['Product','Notelyzer connects a selected equation or pen mark to a grounded explanation, a page citation and a short transfer exercise.'],['Demonstration','Try page 1, step 2. Answer 34 on the new problem, read the hint, then answer 20. Inspect the resulting audit.'],['Evidence','The classroom separates synthetic examples from the learner’s actual sample attempts in this tab.'],['Next milestone','Pilot the two-step workflow with students and measure unaided transfer after a delay.']]
    };
    if(path==='/pitchdeck'){
      const slides=sections[path],deck=el('section',undefined,'deck'),number=el('span'),title=el('h2'),body=el('p');
      const previous=el('button','Previous'),next=el('button','Next'),actions=el('div',undefined,'actions');
      const show=n=>{const i=Math.min(slides.length-1,Math.max(0,n));number.textContent='Slide '+(i+1)+' of '+slides.length;
        title.textContent=slides[i][0];body.textContent=slides[i][1];previous.disabled=i===0;next.disabled=i===slides.length-1;
        previous.onclick=()=>show(i-1);next.onclick=()=>show(i+1)};
      actions.append(previous,next);deck.setAttribute('aria-live','polite');deck.append(number,title,body,actions);article.append(deck);show(0);
    }else for(const [h,b] of sections[path]||[]){heading(h);p(b)}
    if(path==='/docs'){const r=await fetch('/verification.txt');if(r.ok)p(await r.text())}
    const a=el('a','Open sample lesson →','btn primary');a.href='/demo-user';article.append(a);
  }
}

