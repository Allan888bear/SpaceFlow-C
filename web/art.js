// Draw a deterministic panoramic illustration. The LED wall uses the same visual identity.
export function paint(canvas, wall=false) {
  const g=canvas.getContext('2d'), w=canvas.width,h=canvas.height;
  let seed=133;
  const rnd=()=> (seed=seed*16807%2147483647)/2147483647;
  const gradient=(grad,stops)=>{stops.forEach(([a,b])=>grad.addColorStop(a,b));return grad};
  function glow(x,y,r,col) {
    g.fillStyle=gradient(g.createRadialGradient(x,y,0,x,y,r),[[0,col],[1,'transparent']]);
    g.fillRect(x-r,y-r,2*r,2*r);
  }
  g.fillStyle=gradient(g.createLinearGradient(0,h,w,0),    [[0,'#101133'],[.39,'#211951'],[.73,'#4f3aae'],[1,'#161341']]);
  g.fillRect(0,0,w,h);
  const cx=w*(wall?.50:.76),cy=h*(wall?.49:.53),r=h*(wall?.32:.67);
  glow(cx-r*.75,cy-r*.13,r*2.6,'#9788ff');
  glow(cx+r,cy+r*.9,r*2.8,'#416aff');
  for(let i=0;i<1800;i++){
    const x=rnd()*w,y=rnd()*h,size=rnd()**4*2+.25;
    g.fillStyle='rgba(245,245,255,'+(rnd()*.83+.14)+')';g.beginPath();g.arc(x,y,size,0,Math.PI*2);g.fill();
    if(i%90===0){glow(x,y,19,'#dcd3ff');g.fillRect(x-11,y-.65,22,1.3);g.fillRect(x-.65,y-11,1.3,22);}
  }
  function rings(front){
    g.save();g.translate(cx,cy);g.rotate(-.235);
    for(let i=0;i<123;i++){
      const a=1.38+i*.018, t=i===38||i===40||i===7||i===100;
      if(i>53 && !t && rnd()<.61) continue;
      g.beginPath();g.ellipse(0,0,r*a,r*a*.13,0,front?0:Math.PI,front?Math.PI:Math.PI*2);
      g.lineWidth=t?2.8:1.7;
      g.strokeStyle=t?'#fff1ff':(i<44?'rgba(222,195,255,'+(rnd()*.7)+')':'rgba(162,187,255,.53)');g.stroke();
    }g.restore();
  }
  rings(false);
  g.save();g.beginPath();g.arc(cx,cy,r,0,2*Math.PI);
  g.shadowColor='#e3d5ff';g.shadowBlur=28;g.fillStyle='#dddeff';g.fill();g.shadowBlur=0;g.clip();
  g.fillStyle=gradient(g.createRadialGradient(cx+r*.39,cy+r*.43,r*.05,cx+r*.34,cy+r*.38,r*1.49),
    [[0,'#090b2b'],[.45,'#171549'],[.7,'#4134a1'],[.85,'#8961ef'],[.94,'#efb9fd'],[1,'#fffef8']]);
  g.fillRect(0,0,w,h);
  for(let i=0;i<11000;i++) {
    const x=cx+(rnd()*2-1)*r,y=cy+(rnd()*2-1)*r;
    g.fillStyle=rnd()>.5?'#ebe2ff1f':'#02013a22';g.fillRect(x,y,rnd()*3,rnd()*2);
  }
  g.restore();rings(true);
  glow(cx-r*.86,cy+r*.48,.35*r,'#ffe3fd');
  glow(cx+r*1.67,cy-r*.13,.24*r,'#f4caff');
  if(!wall){
    g.fillStyle=gradient(g.createLinearGradient(0,0,w,0),[[0,'#0d1230'],[.28,'#181744ef'],[.63,'#17143e00']]);
    g.fillRect(0,0,w,h);
  }
}
