const {test}=require('node:test');
const assert=require('node:assert/strict');
test('practice transitions, event shape, restoration and normalized retry',async()=>{
  const {begin,submit,events,counts}=await import('../js/practice.mjs');
  const values=new Map(),storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const a=begin('p1-s2','prepared',storage);
  assert.equal(submit(a,'34',storage),false);assert.equal(submit(a,'27 − 7',storage),true);
  submit(a,'20',storage);
  const b=begin('p2-s2','live',storage);assert.equal(submit(b,'11 + 4',storage),true);
  const rows=events(storage);
  assert.deepEqual(counts(rows),{Explanations:2,Submissions:3,Retries:1,Hints:1,'First try':1,'After hint':1});
  assert.equal(new Set(rows.map(e=>e.id)).size,rows.length);
  for(const row of rows)assert.deepEqual(Object.keys(row).sort(),['at','attemptId','id','mode','outcome','stepId','type']);
});
test('ink clusters use unpadded bounds and CSS distance',async()=>{
  const {cluster}=await import('../js/ink.mjs');
  const strokes=[[.1,.1,.3,.2],[.71,.7,.9,.8],[.31,.19,.35,.25]].map(box=>({box}));
  assert.deepEqual(cluster(strokes,500,500),[.1,.1,.35,.25]);
  assert.equal(cluster([{box:[.1,.1,.11,.11]}],500,500),null);
});

