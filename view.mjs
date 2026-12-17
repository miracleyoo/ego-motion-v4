import * as T from 'three'
import {OrbitControls} from './OrbitControls.js'
const V=T.Vector3,Q=T.Quaternion
export async function get(url,bin=true){
 const r=await fetch(url)
 if(!r.ok)throw Error('下载模型失败 '+url)
 return bin?r.arrayBuffer():r.json()
}
export async function viewer(el){
 const [defs,g,w]=await Promise.all([get('rigs.json',false),get('g1.bin'),get('wuji.bin')])
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(32,1,.01,10),ren=new T.WebGLRenderer({antialias:true,alpha:true})
 camera.up.set(0,0,1)
 ren.setPixelRatio(Math.min(devicePixelRatio,2))
 el.append(ren.domElement)
 const orbit=new OrbitControls(camera,ren.domElement)
 orbit.minDistance=.16;orbit.maxDistance=3.5
 scene.add(new T.HemisphereLight(0xe6f4ff,0xe8d8c9,1.5))
 for(const [c,v,x,y,z] of [[0xfff8e7,2.24,3,-2,4],[0xc8e3ff,1.55,-2,2,2],[0xffffff,.6,1,2,1]]){
  const l=new T.DirectionalLight(c,v);l.position.set(x,y,z);scene.add(l)
 }
 const group=(parent)=>{const a=new T.Group();parent.add(a);return a}
 const mat=c=>new T.MeshStandardMaterial({color:c,roughness:.48,metalness:.18})
 const shell=mat(0xdde4ea),dark=mat(0x192632),joint=mat(0x435364),mint=mat(0x22aa91),blue=mat(0x5684cd)
 function build(parent,nodes){
   const rig=[]
   nodes.forEach((d,i)=>{
     const a=group(i?rig[d.p]:parent)
     a.position.fromArray(d.x);a.quaternion.fromArray(d.q)
     a.rest=a.quaternion.clone();a.axis=d.axis&&new V(...d.axis)
     rig.push(a)
   })
   return rig
 }
 const robot=build(scene,defs.g1),native=[],hands=[],grips=[]
 function box(p,c,w,d,h,x,y,z){
   const a=new T.Mesh(new T.BoxGeometry(w,d,h),c);a.position.set(x,y,z);p.add(a);return a
 }
 for(const h of [0,1]){
   const s=h?-1:1,root=robot[23+h*14]
   const wu=build(root,defs[h?'right':'left'])
   wu[0].quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new V(0,-s,0),new V(0,0,-s),new V(1,0,0)))
   wu[0].position.x=.028
   hands.push(wu)
   const mount=group(root)
   box(mount,dark,.067,.055,.05,.04,0,0)
   box(mount,h?blue:mint,.036,.139,.054,.085,0,0)
   const fingers=[1,-1].map(side=>{
     const a=group(mount)
     box(a,joint,.076,.013,.03,.139,0,0)
     box(a,dark,.041,.005,.032,.157,-side*.009,0)
     return a
   })
   grips.push({mount,fingers})
 }
 function attach(buf,meshDefs,wu){
   let start=0
   for(const [id,name,n,f,light] of meshDefs){
     const geo=new T.BufferGeometry()
     geo.setAttribute('position',new T.BufferAttribute(new Float32Array(buf,start,n*3),3));start+=n*12
     geo.setIndex(new T.BufferAttribute(new Uint16Array(buf,start,f*3),1));start+=f*6+f%2*2
     geo.computeVertexNormals()
     const isHand=name.includes('_hand_')
     const a=new T.Mesh(geo,wu?(id===1?shell:id%4===2?joint:id%4===1?(name==='left'?mint:blue):shell):isHand?(id===23||id===37?joint:id%2?shell:dark):light?shell:dark)
     if(!wu&&isHand)native.push(a)
     const parent=wu?hands[name==='left'?0:1]:robot
     parent[id].add(a)
   }
 }
 attach(g,defs.meshes,false);attach(w,defs.wuji,true)
 const quat=new Q()
 const set=(node,v)=>node.quaternion.copy(node.rest).multiply(quat.setFromAxisAngle(node.axis,v))
 let mode=0,dirty=true
 function pose(pair,kind){
   native.forEach(a=>a.visible=kind==='g1')
   for(let h=0;h<2;h++){
     const r=pair?.[h],s=h?-1:1,j=17+h*14
     const arm=r?.arm||[-.56,.27*s,-.23*s,-.33,-.13*s,.25,-.18*s]
     for(let k=0;k<7;k++)set(robot[j+k],arm[k])
     hands[h][0].visible=kind==='wuji';grips[h].mount.visible=kind==='pinch'
     if(kind==='wuji'){
       const a=r?.wuji||[.78,.24,.35,.32,...Array(4).fill([.23,0,.36,.22]).flat()]
       a.forEach((v,i)=>set(hands[h][i+2],v))
     }else if(kind==='g1'){
       const a=r?.g1||[.45,.18*s,.5*s,-.19*s,-.55*s,-.18*s,-.54*s]
       a.forEach((v,i)=>set(robot[j+7+i],v))
     }else grips[h].fingers.forEach((a,i)=>a.position.y=(i?-1:1)*(.0115+(r?.pinch[0]??.068)/2))
   }
   dirty=true
 }
 function reset(m=mode){
   mode=m
   const [p,d,span]=[[[.16,0,1.005],[1,.46,.52],.93],[[.29,0,1],[.76,.1,1.42],.76],[[.22,0,1.02],[-1,.03,.83],.95],[[.12,0,.695],[1,.64,.27],1.56]][m]
   orbit.target.fromArray(p)
   const dist=span/(.573*Math.min(1,camera.aspect))
   camera.position.copy(orbit.target).addScaledVector(new V(...d).normalize(),dist)
   orbit.update();dirty=true
 }
 new ResizeObserver(()=>{
   const w=el.clientWidth,h=el.clientHeight
   if(!w||!h)return
   camera.aspect=w/h;camera.updateProjectionMatrix();ren.setSize(w,h);reset()
 }).observe(el)
 orbit.addEventListener('change',()=>dirty=true)
 function animate(){if(dirty){ren.render(scene,camera);dirty=false}requestAnimationFrame(animate)}
 pose(null,'wuji');reset();animate()
 return {pose,reset,defs}
}
