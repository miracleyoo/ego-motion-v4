import {Vector3 as V,Quaternion as Q,Euler,Matrix3} from './three.module.min.js'
const clip=(n,l=0,u=1)=>Math.max(l,Math.min(u,n))
const angle=(a,b,c)=>a.clone().sub(b).angleTo(b.clone().sub(c))
const mix=(a,b,w)=>a+(b-a)*w
export function observe(r,width,height,mirror){
 const raw=r.landmarks.map((pts,i)=>{
   const uv=pts.map(p=>[mirror?1-p.x:p.x,p.y])
   const p=r.worldLandmarks[i].map(a=>new V(mirror?-a.x:a.x,a.y,a.z))
   const [u,v]=uv[0],palm=uv[9]
   const len=(i,j)=>Math.hypot((uv[i][0]-uv[j][0])*width,(uv[i][1]-uv[j][1])*height)/Math.max(width,height)
   const scale=Math.max(len(0,9),len(5,17),.025)
   const confidence=r.handedness[i][0]
   const label=(confidence.categoryName==='Right'?1:-1)*(mirror?-1:1)
   const score=(.5-u)*1.9+label*(confidence.score-.48)
   const bend=[]
   for(const b of [1,5,9,13,17]){
     const spread=p[b+1].clone().sub(p[b]).angleTo(p[9].clone().sub(p[0]))
     bend.push(clip(spread,0,1.55),angle(p[b+2],p[b+1],p[b]),angle(p[b+3],p[b+2],p[b+1]))
   }
   const normal=p[5].clone().sub(p[0]).cross(p[17].clone().sub(p[0])).normalize()
   const gap=clip(p[4].distanceTo(p[8])/Math.max(.04,p[5].distanceTo(p[17]))*.68-.09)
   const fore=clip((.12-scale)*1.35+.26+(1-v)*.09,.19,.46)
   const state=[fore,clip((.5-u)*.91,-.41,.41),clip(1.25-v*.44,.82,1.23),
      clip((u-palm[0])*3.5,-.8,.8),clip((palm[1]-v)*3,-.55,.55),normal.z,gap,...bend]
   return {score,uv,state}
 }).filter(x=>x.state.every(Number.isFinite)).sort((a,b)=>b.score-a.score)
 const result=[null,null]
 if(raw.length===1)result[raw[0].score>=0?0:1]=raw[0]
 else if(raw.length===2){
   if(Math.hypot(...raw[0].uv[0].map((v,j)=>v-raw[1].uv[0][j]))>.03)return raw
   result[raw[0].score>=0?0:1]=raw[0]
 }
 return result
}
// Interpolate only short gaps. A hidden hand has no robot command in the export.
export function filter(rows,h){
 const states=rows.map(r=>r.hands[h]?.state||null)
 let prev=-1
 states.forEach((x,i)=>{
   if(!x)return
   if(prev>=0&&rows[i].t-rows[prev].t<=.36)
     for(let j=prev+1;j<i;j++)states[j]=x.map((v,k)=>mix(states[prev][k],v,(j-prev)/(i-prev)))
   prev=i
 })
 return states.map((x,i)=>x&&x.map((v,k)=>(2*v+(states[i-1]?.[k]??v)+(states[i+1]?.[k]??v))/4))
}
export function fingers(a,kind,side){
 const s=side===0?1:-1
 const gap=a[6],b=a.slice(7)
 if(kind==='pinch')return [gap*.09]
 if(kind==='wuji'){
   const result=[.45+.84*(1-gap),b[0]*.55,b[1],b[2]]
   for(let j=1;j<=4;j++)result.push(b[3*j]*.87,(j-2.3)*.16*gap,b[3*j+1],b[3*j+2])
   return result
 }
 return [.2+.72*(1-gap),s*(.08+.43*b[1]),s*(.22+.74*b[2]+.39*(1-gap)),
   -s*b[6]*.8,-s*(b[7]+.2*b[8]),-s*b[3]*.8,-s*(b[4]+.2*b[5])]
}
export function rigModel(defs){
 const nodes=defs.map(d=>({...d,axis:d.axis&&new V(...d.axis),rest:new Q(...d.q),pos:new V(...d.x),world:new V(),rot:new Q()}))
 function fk(q,a=1,b=nodes.length-1){
   for(let i=a;i<=b;i++){
     const n=nodes[i],parent=nodes[n.p]
     n.world.copy(n.pos).applyQuaternion(parent.rot).add(parent.world)
     n.rot.copy(parent.rot).multiply(n.rest)
     if(n.axis)n.rot.multiply(new Q().setFromAxisAngle(n.axis,q[i]||0))
   }
 }
 const limit=(i,x)=>clip(x,...nodes[i].limits)
 return {nodes,fk,limit}
}
export function solve(rows,defs){
 const body=rigModel(defs.g1),q=new Array(45).fill(0)
 const data=rows.map(()=>[null,null])
 body.fk(q,1,16)
 for(let h=0;h<2;h++){
   const s=h?-1:1,i0=17+h*14,tip=i0+6
   const five=rigModel(defs[h?'right':'left'])
   const rest=[-.49,.35*s,-.22*s,-.39,0,0,-.14*s]
   let last=null
   filter(rows,h).forEach((x,i)=>{
     if(!x){last=null;return}
     const target=new V(x[0],s*Math.max(.05,s*x[1]),x[2])
     const desired=new Q().setFromEuler(new Euler(.68*x[5],x[4],x[3]-.26*s,'ZYX'))
     const prior=last||rest
     for(let j=0;j<7;j++)q[i0+j]=prior[j]
     for(let it=0;it<(last?9:22);it++){
       body.fk(q,i0,tip)
       const wrist=body.nodes[tip],dp=target.clone().sub(wrist.world)
       const diff=desired.clone().multiply(wrist.rot.clone().invert())
       const dr=new V(diff.x,diff.y,diff.z).multiplyScalar(diff.w<0?-2:2)
       const mat=new Matrix3().set(.003,0,0,0,.003,0,0,0,.003)
       const jac=rest.map((_,j)=>{
         const n=body.nodes[i0+j],axis=n.axis.clone().applyQuaternion(n.rot)
         const v=axis.clone().cross(wrist.world.clone().sub(n.world))
         const c=v.toArray()
         for(let a=0;a<3;a++)for(let b=0;b<3;b++)mat.elements[3*a+b]+=c[a]*c[b]
         return [v,axis]
       })
       const step=dp.applyMatrix3(mat.invert())
       jac.forEach(([v,axis],j)=>{
         const id=i0+j
         const dx=.67*v.dot(step)+.15*axis.dot(dr)+.013*(prior[j]-q[id])+.004*(rest[j]-q[id])
         q[id]=body.limit(id,q[id]+clip(dx,-.22,.22))
       })
     }
     body.fk(q,i0,tip)
     last=q.slice(i0,i0+7)
     data[i][h]={arm:last,err:target.distanceTo(body.nodes[tip].world),
       g1:fingers(x,'g1',h).map((v,j)=>body.limit(tip+1+j,v)),
       wuji:fingers(x,'wuji',h).map((v,j)=>five.limit(2+j,v)),
       pinch:fingers(x,'pinch',h),observed:!!rows[i].hands[h]}
   })
 }
 return data
}
