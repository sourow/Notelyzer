export const $=id=>document.getElementById(id);
export function el(tag,text,cls){
  const node=document.createElement(tag);
  if(text!==undefined)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
export function button(label,action,cls){
  const b=el('button',label,cls);
  b.type='button'; b.onclick=action; return b;
}
export async function api(path,options={}){
  const response=await fetch('/api/'+path,options);
  if(!response.ok){
    const body=await response.json().catch(()=>({}));
    const err=new Error(typeof body.detail==='string'?body.detail:'Request failed ('+response.status+')');
    err.status=response.status;throw err;
  }
  return response.status===204?null:response.json();
}
export function math(node){window.renderMathInElement?.(node,{throwOnError:false});}

