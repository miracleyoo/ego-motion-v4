import {viewer} from './view.mjs'
import {observe,solve} from './motion.mjs?v=41'
const $=id=>document.getElementById(id),v=$('video'),slider=$('seek'),overlay=$('overlay')
const names={wuji:'Wuji 五指',g1:'G1 三指',pinch:'平行夹爪'}
let view,kind='wuji',url='',rows=[],actions=[],from=0,to=0,mode=0,token=0,mirrored=false,net,stamp=0,lastIndex=-1
let analyzing=false
const status=text=>$('status').textContent=text
const time=t=>String(Math.floor(t/60)).padStart(2,'0')+':'+(t%60).toFixed(1).padStart(4,'0')
const bones=[[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[17,0]]
function draw(row){
 const c=overlay.getContext('2d'),w=overlay.width,h=overlay.height
 c.clearRect(0,0,w,h)
 for(let j=0;j<2;j++){
   const pts=row?.hands[j]?.uv
   if(!pts)continue
   c.strokeStyle=c.fillStyle=j?'#70b4ff':'#5cf4ab'
   c.lineWidth=Math.max(2,w*.004)
   for(const line of bones){
     c.beginPath()
     for(const id of line){const [x,y]=pts[id];c.lineTo((mirrored?1-x:x)*w,y*h)}
     c.stroke()
   }
   for(const [x,y] of pts){c.beginPath();c.arc((mirrored?1-x:x)*w,y*h,Math.max(2,w*.006),0,7);c.fill()}
 }
}
function bands(){
 const c=$('bars').getContext('2d')
 c.canvas.width=1400;c.canvas.height=10
 rows.forEach((r,i)=>r.hands.forEach((h,j)=>{
   if(!h)return
   c.fillStyle=j?'#79afff':'#74e9be'
   c.fillRect(1400*i/rows.length,j*6,1400/rows.length+1,4)
 }))
}
function refresh(t,force=false){
 if(!actions.length)return
 const i=Math.min(rows.length-1,Math.max(0,Math.round((t-from)*10)))
 slider.value=t;$('time').textContent=time(t)+' / '+time(to)
 if(i===lastIndex&&!force)return
 lastIndex=i
 const pair=actions[i]
 view.pose(pair,kind);draw(rows[i])
 pair.forEach((r,h)=>{
   $(h?'right':'left').textContent=!r?'未检出':r.held?'保持上次姿态':kind==='pinch'?Math.round(r.pinch[0]*1000)+' mm':'跟随中'
 })
 $('tag').textContent='G1　/　'+names[kind]+'　·　'+(pair.some(r=>r?.observed)?'跟随':pair.some(Boolean)?'保持':'待机')
}
function setPlay(on){
 if(!actions.length)return
 if(on){
   if(v.currentTime>=to-.025||v.currentTime<from)v.currentTime=from
   v.play().catch(()=>{status('浏览器未允许播放，请再次轻点播放');setPlay(false)})
 }else v.pause()
 $('play').textContent=on?'Ⅱ':'▶';$('play').setAttribute('aria-label',on?'暂停':'播放')
}
function tick(){
 if(!analyzing&&actions.length&&(!v.paused||v.ended)){
   if(v.currentTime>=to||v.ended){setPlay(false);refresh(to)}
   else refresh(v.currentTime)
 }
 requestAnimationFrame(tick)
}
function wait(event,id){
 return new Promise((resolve,reject)=>{
   const end=err=>{
     clearTimeout(timer);v.removeEventListener(event,ok);v.removeEventListener('error',fail)
     if(id!==token)reject(Error('更换视频'))
     else if(err)reject(err)
     else resolve()
   }
   const timer=setTimeout(()=>end(Error('解码超时，请试用较短的 MP4 视频')),18000)
   const ok=()=>end(),fail=()=>end(Error('视频无法解码，请使用 H.264 MP4'))
   v.addEventListener(event,ok);v.addEventListener('error',fail)
 })
}
async function seekTo(t,id){
 if(v.readyState>=2&&!v.seeking&&Math.abs(t-v.currentTime)<.0001)return
 const ready=wait('seeked',id);v.currentTime=t;await ready
}
async function model(){
 if(net)return net
 const {FilesetResolver,HandLandmarker}=await import('./vision.mjs')
 const wasm=await FilesetResolver.forVisionTasks(new URL('wasm',document.baseURI).href)
 net=await HandLandmarker.createFromOptions(wasm,{baseOptions:{modelAssetPath:'./hand.task',delegate:'CPU'},
 runningMode:'VIDEO',numHands:2,minHandDetectionConfidence:.32,minHandPresenceConfidence:.32,minTrackingConfidence:.35})
 return net
}
function controls(enabled){
 for(const id of ['prev','play','next','download','seek'])$(id).disabled=!enabled
}
function clear(){
 rows=[];actions=[];lastIndex=-1;draw();bands();controls(false)
 v.pause();$('play').textContent='▶';$('play').setAttribute('aria-label','播放')
 $('tag').textContent='G1　/　'+names[kind]+'　·　待机'
 $('coverage').textContent='运动学预览 · 本机处理'
 $('time').textContent='00:00.0 / 00:00.0';slider.min=0;slider.max=1;slider.value=0
 $('right').textContent=$('left').textContent='—';view?.pose(null,kind)
}
function busy(on){
 analyzing=on;$('run').textContent=on?'取消':'分析';$('progress').hidden=!on
 for(const id of ['length','mirror','begin','demo'])$(id).disabled=on
}
async function analyze(){
 if(analyzing){token++;busy(false);clear();status('已取消，可重新分析');return}
 if(!view||!Number.isFinite(v.duration)||v.duration<=0){status('视频未就绪，请重新选择');return}
 const id=++token
 try{
   busy(true);clear();$('progress').value=0
   from=Math.max(0,Math.min(Number($('begin').value)||0,Math.max(0,v.duration-.1)))
   $('begin').value=from.toFixed(1)
   to=Math.min(v.duration,from+Number($('length').value))
   mirrored=$('mirror').checked
   const n=Math.ceil((to-from)*10-1e-7)
   status('正在准备手部识别模型…')
   const detector=await model()
   if(id!==token)return
   const input=document.createElement('canvas'),scale=Math.min(1,640/Math.max(v.videoWidth,v.videoHeight))
   overlay.width=input.width=Math.round(v.videoWidth*scale);overlay.height=input.height=Math.round(v.videoHeight*scale)
   const ctx=input.getContext('2d',{alpha:false,willReadFrequently:true})
   // Flush video tracker between files so the last hand from another clip cannot carry over.
   ctx.fillRect(0,0,input.width,input.height)
   for(let j=0;j<2;j++)detector.detectForVideo(input,stamp+=1000)
   const obs=[]
   for(let i=0;i<n;i++){
     if(id!==token)return
     const t=from+i/10
     await seekTo(t,id)
     if(id!==token)return
     ctx.drawImage(v,0,0,input.width,input.height)
     const result=detector.detectForVideo(input,stamp+=100)
     const row={t,hands:observe(result,input.width,input.height,mirrored)}
     obs.push(row);draw(row)
     $('progress').value=(i+1)/n
     status('本机识别　'+(i+1)+' / '+n)
     if(i%5===0)await new Promise(r=>setTimeout(r,0))
   }
   if(id!==token)return
   const count=[0,1].map(j=>obs.filter(r=>r.hands[j]).length)
   await seekTo(from,id)
   if(id!==token)return
   if(!count[0]&&!count[1]){clear();status('未检出手，请换一段双手清晰的视频');return}
   actions=solve(obs,view.defs);rows=obs
   slider.min=from;slider.max=to;bands()
   $('coverage').textContent='检出率　左 '+Math.round(count[0]*100/n)+'%　右 '+Math.round(count[1]*100/n)+'%'
   controls(true);refresh(from,true)
   status('已分析 '+(to-from).toFixed(1)+' 秒 · 可切换手型')
 }catch(e){
   if(id===token){clear();status('分析失败 · '+e.message.slice(0,54));console.error(e)}
 }finally{if(id===token)busy(false)}
}
async function load(file){
 const id=++token
 busy(false);clear()
 $('options').hidden=true;$('empty').hidden=true;$('preview').hidden=false
 $('preview').classList.remove('big')
 if(url)URL.revokeObjectURL(url)
 url=file?URL.createObjectURL(file):''
 status('正在读取视频…')
 const ready=wait('loadeddata',id)
 v.src=url||'demo.mp4';v.muted=true;v.load()
 try{
   await ready
   if(id!==token)return
   if(!view)await init
   if(id!==token)return
   $('begin').value=0;$('begin').max=v.duration
   $('length').value='10';$('mirror').checked=false;$('options').hidden=false
   await analyze()
 }catch(e){if(id===token)status(e.message)}
}
$('file').onchange=e=>{const f=e.target.files?.[0];if(f)load(f);e.target.value=''}
$('demo').onclick=()=>load(null)
$('run').onclick=analyze
$('play').onclick=()=>setPlay(v.paused)
function jump(t){
 if(!actions.length)return
 setPlay(false);v.currentTime=Math.max(from,Math.min(t,to));refresh(v.currentTime,true)
}
slider.oninput=()=>jump(+slider.value)
$('prev').onclick=()=>jump(rows[Math.max(0,lastIndex-1)].t)
$('next').onclick=()=>jump(rows[Math.min(rows.length-1,lastIndex+1)].t)
$('speed').onclick=()=>{v.playbackRate=({1:1.5,1.5:2,2:.25,.25:.5,.5:1})[v.playbackRate]||1;$('speed').textContent=v.playbackRate+'×'}
$('enlarge').onclick=()=>$('preview').classList.toggle('big')
$('info').onclick=()=>{setPlay(false);$('details').showModal()}
$('close').onclick=()=>$('details').close()
$('reset').onclick=()=>view?.reset()
$('camera').onclick=()=>{mode=(mode+1)%4;view?.reset(mode);$('camera').textContent=['斜视','俯视','肩后','全身'][mode]+'　↻'}
document.querySelectorAll('[data-hand]').forEach(b=>b.onclick=()=>{
 kind=b.dataset.hand
 document.querySelectorAll('[data-hand]').forEach(a=>a.classList.toggle('active',a===b))
 if(actions.length)refresh(v.currentTime,true)
 else{view?.pose(null,kind);$('tag').textContent='G1　/　'+names[kind]+'　·　待机'}
})
$('download').onclick=()=>{
 setPlay(false)
 const a=document.createElement('a')
 const order=[0,1].map(h=>({
  arm:view.defs.g1.slice(17+h*14,24+h*14).map(d=>d.name),
  g1:view.defs.g1.slice(24+h*14,31+h*14).map(d=>d.name),
  wuji:view.defs[h?'right':'left'].slice(2).map(d=>d.name),pinch:['aperture_m']}))
 const data={version:4,units:'seconds, radians, meters; UV normalized',side:['left','right'],order,
  features:'targetXYZ, yawCue, pitchCue, normalZ, gap01, then MCP/PIP/DIP per digit from thumb',
  mirrored,from,to,frames:rows.map((r,i)=>({...r,commands:actions[i]}))}
 a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
 a.download='ego-motion-v4.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),15000)
}
document.onvisibilitychange=()=>{if(document.hidden)setPlay(false)}
const init=viewer($('view')).then(result=>{
 view=result;view.pose(null,kind);$('demo').disabled=false;status('选择视频后自动分析');tick()
}).catch(e=>{status('机器人加载失败，请检查 WebGL 和网络');console.error(e)})
