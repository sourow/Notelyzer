export const KEY='notelyzer.sample.events.v1';
const statements=[
  ['Start with an unknown number multiplied by 3, then add 5 to get 17.',
   'Subtract 5 from both sides. On the left, +5 and −5 cancel. On the right, 17 − 5 leaves 12. Applying the same operation to both sides preserves equality.',
   'Divide both sides of 3x = 12 by 3. This leaves one x on the left and 4 on the right.'],
  ['Start with twice an unknown number, then subtract 3 to get 9.',
   'Add 3 to both sides to cancel −3 on the left. The right side becomes 9 + 3 = 12. Adding the same amount preserves equality.',
   'Divide both sides of 2x = 12 by 2 to get x = 6.']
];
export function lesson(step){
  const [,p,s]=/^p([12])-s([123])$/.exec(step);
  return {answer:statements[p-1][s-1],question:p==='1'?'After subtracting 7 from both sides of 4x + 7 = 27, what remains on the right?':'After adding 4 to both sides of 5x − 4 = 11, what remains on the right?',
    correct:p==='1'?['20','27-7']:['15','11+4'],
    hint:p==='1'?'Subtract 7 from 27 to undo +7.':'Add 4 to 11 to undo −4.'};
}
export function events(storage=sessionStorage){
  let rows;
  try {rows=JSON.parse(storage.getItem(KEY)||'[]')} catch {return []}
  return Array.isArray(rows)?[...new Map(rows.map(row=>[row.id,row])).values()]:[];
}
function commit(storage,attempt,pairs){
  const created=pairs.map(([type,outcome])=>({id:crypto.randomUUID(),attemptId:attempt.attemptId,at:new Date().toISOString(),stepId:attempt.stepId,type,outcome,mode:attempt.mode}));
  storage.setItem(KEY,JSON.stringify([...events(storage),...created]));
}
export function begin(stepId,mode,storage=sessionStorage){
  const attempt={attemptId:crypto.randomUUID(),stepId,mode};
  commit(storage,attempt,[['explanation','shown']]);
  return attempt;
}
export function submit(attempt,value,storage=sessionStorage){
  const history=events(storage).filter(row=>row.attemptId===attempt.attemptId);
  if(!history.length||history.some(row=>row.type==='completion'))return;
  const normalized=value.replace(/\s+/g,'').replace(/[−–—]/g,'-');
  const ok=lesson(attempt.stepId).correct.includes(normalized);
  commit(storage,attempt,ok?[['attempt','correct'],['completion',history.some(row=>row.type==='hint')?'after_hint':'first_try']]:[['attempt','incorrect'],['hint','shown']]);
  return ok;
}
export function counts(rows){
  const count=(type,outcome)=>rows.filter(e=>e.type===type&&(!outcome||e.outcome===outcome)).length;
  const submissions=rows.filter(e=>e.type==='attempt');
  return {'Explanations':count('explanation'),'Submissions':submissions.length,'Retries':submissions.length-new Set(submissions.map(e=>e.attemptId)).size,'Hints':count('hint'),'First try':count('completion','first_try'),'After hint':count('completion','after_hint')};
}

