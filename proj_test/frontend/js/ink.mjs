export function bounds(points){
  return points.reduce(([l,t,r,b],[x,y])=>[Math.min(l,x),Math.min(t,y),Math.max(r,x),Math.max(b,y)],[1,1,0,0]);
}
export function near(a,b,dx=0,dy=0){
  return a[0]<=b[2]+dx && a[2]+dx>=b[0] && a[1]<=b[3]+dy && a[3]+dy>=b[1];
}
export function cluster(strokes,w,h){
  if(!strokes.length)return null;
  const group=new Set([strokes.at(-1)]);
  for(const member of group){
    for(const stroke of strokes){
      if(near(member.box,stroke.box,60/w,60/h))group.add(stroke);
    }
  }
  const box=bounds([...group].flatMap(s=>[[s.box[0],s.box[1]],[s.box[2],s.box[3]]]));
  if(Math.max((box[2]-box[0])*w,(box[3]-box[1])*h)<20)return null;
  return box;
}
export function draw(ctx,strokes,w,h){
  ctx.lineCap='round';ctx.lineJoin='round';
  for(const stroke of strokes){
    const pen=stroke.tool==='pen';
    ctx.strokeStyle=pen?'#226448':'rgba(244,191,47,.42)';
    ctx.lineWidth=stroke.width*w;
    ctx.beginPath();
    stroke.points.forEach(([x,y],i)=>ctx[i?'lineTo':'moveTo'](x*w,y*h));
    ctx.stroke();
  }
}

