import * as T from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {paint} from './web/art.js';

let renderer;
const scenes={}, camera=new T.PerspectiveCamera(43,1.78,.03,75);
function make(v){
  const world=new T.Scene(), cube=new T.BoxGeometry(), mats=new Map();
  const seatGeo=new RoundedBoxGeometry(.59,.64,.13,3,.082);
  function box(x,y,z,w,h,d,c,flat=false,geo=null){
    const k=c+':'+flat;
    if(!mats.has(k))mats.set(k,flat?new T.MeshBasicMaterial({color:c}):new T.MeshStandardMaterial({color:c,roughness:.76}));
    const obj=new T.Mesh(geo||cube,mats.get(k));
    if(!geo)obj.scale.set(w,h,d);
    obj.position.set(x,y,z);world.add(obj);return obj;
  }
  const sun=new T.DirectionalLight(0xb3bfff,3);
  sun.position.set(3,5,-3);
  world.add(sun,new T.HemisphereLight(0x8b88ff,0x292568,1.6));
  world.background=new T.Color(0x080719);
  {
    const art=document.createElement('canvas');art.width=1536;art.height=768;paint(art,true);
    const tex=new T.CanvasTexture(art);tex.colorSpace=T.SRGBColorSpace;
    const led=new T.Mesh(new T.PlaneGeometry(7.85,3.95),new T.MeshBasicMaterial({map:tex}));
    led.position.set(0,3.04,0);world.add(led);
    const haze=document.createElement('canvas');haze.width=haze.height=128;
    const g=haze.getContext('2d'),grad=g.createRadialGradient(64,64,0,64,64,64);
    for(const [x,c] of [[0,'#ffffff'],[.08,'#ffffffe0'],[.22,'#ffffff72'],[1,'#ffffff00']])grad.addColorStop(x,c);
    g.fillStyle=grad;g.fillRect(0,0,128,128);
    const blob=new T.CanvasTexture(haze);
    function glow(x,y,z,size,color){
      const obj=new T.Sprite(new T.SpriteMaterial({map:blob,color,blending:T.AdditiveBlending,transparent:true,depthWrite:false}));
      obj.position.set(x,y,z);obj.scale.setScalar(size);world.add(obj);
    }
    function beam(a,b,color){
      const length=a.distanceTo(b);
      const cone=new T.Mesh(new T.CylinderGeometry(.045,.55,length,20,1,true),
        new T.MeshBasicMaterial({color,transparent:true,opacity:.14,blending:T.AdditiveBlending,depthWrite:false}));
      cone.position.copy(a).lerp(b,.5);
      cone.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),a.clone().sub(b).normalize());
      world.add(cone);
      glow(...a.toArray(),1.4,color);
    }
    box(0,.47,0,15,.94,3.58,0x1a1640);
    box(0,.71,1.81,15,.03,.035,0xbf9cff,true);
    box(0,.9,1.81,15,.06,.03,0x8864f8,true);
    box(0,3.1,-.42,23,7.2,.14,0x13102c);
    for(const side of [-1,1]){
      for(let i=0;i<12;i++){
        const x=side*(4.11+i*.27);
        box(x,2.78,.03,.11,3.55-.08*i,.12,[0x6449da,0xa684ff,0x473faf,0x6480ff][i%4],true);
      }
      for(let k=0;k<5;k++)box(side*3.96,1.18+.38*k,.85,.44,.36,.5,0x090817);
      for(let i=0;i<6;i++){
        const x=side*(2.3+i*.96);
        beam(new T.Vector3(x,5.48,.7),new T.Vector3(side*(6.9-i*.91),.98,1.4),i%2?0x6e8cff:0xcf7dff);
        box(x,5.56,.64,.28,.25,.26,0x2c2743);
        box(x,5.47,.78,.11,.06,.03,0xfffaff,true);
      }
      for(let i=0;i<10;i++){
        box(side*7.2,2.2,i+1,.2,5,.98,0x14122d);
        box(side*7.08,2.2,i+1,.04,4,.045,0x6d5ad1,true);
      }
      for(let i=0;i<4;i++){
        const a=side*(1.92+i*.51);
        box(a,1.04,1.3,.22,.19,.23,0x262339);glow(a,1.16,1.37,.71,0x876bff);
      }
    }
    for(let i=-12;i<=12;i++){
      box(i*.45,5.15,-.03,.2,.071,.08,i%2?0xfbc0ff:0xaba6fc,true);
      glow(i*.45,5.14,.1,.49,0xb0a1ff);
    }
    for(let i=0;i<4;i++)box(0,5.8+i*.41,1+i*2,16,.09,.14,0x242133);
    box(0,1.61,1.33,.027,1.33,.027,0x1f1832);
    box(0,2.25,1.33,.19,.047,.047,0xb4adc7);
    box(0,-.06,8,16,.09,16,0x150f25);
  }
  for(const [r,z] of v.z.entries()){
    const base=r*v.step;
    box(0,base-.07,z,14,.13,.98,0x201c38);
    for(const x of v.x){
      box(x,base+.45,z,.53,.09,.48,0x33296a);
      box(x,base+.72,z+.23,1,1,1,0x5143a3,false,seatGeo);
      box(x,base+.24,z,.085,.48,.09,0x272730);
      {
        box(x,base+.99,z+.30,.4,.012,.01,0x9781df,true);
        for(const dx of [-.31,.31])box(x+dx,base+.66,z,.065,.08,.42,0x19192e);
      }
    }
  }
  return world;
}
export function render(canvas,type,v,eye){
  if(!renderer) {
    renderer=new T.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true,alpha:false});
    renderer.setSize(1280,720,false);
  }
  if(!scenes[type]) scenes[type]=make(v);
  camera.fov=42;
  camera.updateProjectionMatrix();
  camera.position.set(...eye);
  camera.lookAt(0,v.target,0);
  renderer.render(scenes[type],camera);
}
