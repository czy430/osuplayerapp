// Interpret osu! storyboard commands against the current audio clock.
const Storyboard=(()=>{
 const origins=['topleft','centre','centreleft','topright','bottomcentre','topcentre','custom','centreright','bottomleft','bottomright']
 const sizes={F:1,M:2,MX:1,MY:1,S:1,V:2,R:1,C:3,P:1}
 const anchors=['background','fail','pass','foreground','overlay']
 function ease(k,t){
  if(t<=0||t>=1)return t
  if(k===1)k=4
  if(k===2)k=3
  if(k>=3&&k<=14){
   const n=2+Math.floor((k-3)/3)
   return k%3===0?t**n:k%3===1?1-(1-t)**n:t<.5?(2*t)**n/2:1-(2-2*t)**n/2
  }
  const p=Math.PI
  if(k===15)return 1-Math.cos(t*p/2)
  if(k===16)return Math.sin(t*p/2)
  if(k===17)return (1-Math.cos(t*p))/2
  if(k===18)return 2**(10*t-10)
  if(k===19)return 1-2**(-10*t)
  if(k===20)return t<.5?2**(20*t-11):1-2**(9-20*t)
  if(k===21)return 1-Math.sqrt(1-t*t)
  if(k===22)return Math.sqrt(1-(t-1)**2)
  if(k===23)return t<.5?ease(21,2*t)/2:(1+ease(22,2*t-1))/2
  if(k===24)return 1-ease(25,1-t)
  if(k>=25&&k<=27)return 1-2**(-10*t)*Math.cos(2*p*t/(.3*2**(k-25)))
  if(k===28)return t<.5?ease(24,t*2)/2:(1+ease(25,t*2-1))/2
  if(k===29)return t*t*(2.70158*t-1.70158)
  if(k===30)return 1-ease(29,1-t)
  if(k===31)return t<.5?ease(29,2*t)/2:(1+ease(30,2*t-1))/2
  if(k===32)return 1-ease(33,1-t)
  if(k===33)return t<1/2.75?7.5625*t*t:t<2/2.75?7.5625*(t-1.5/2.75)**2+.75:t<2.5/2.75?7.5625*(t-2.25/2.75)**2+.9375:7.5625*(t-2.625/2.75)**2+.984375
  if(k===34)return t<.5?ease(32,2*t)/2:(1+ease(33,2*t-1))/2
  return t
 }
 function file(base,path){
  const parts=path.replaceAll('\\','/').split('/')
  if(!parts[0]||parts.includes('..')||path.includes(':'))return ''
  return base+parts.map(encodeURIComponent).join('/')
 }
 function add(obj,cmd){
  const {start,end,type}=cmd
  obj.start=Math.min(obj.start,start)
  obj.end=Math.max(obj.end,end)
  const key=type==='P'?'P'+cmd.values[0]:type
  ;(obj.tracks[key]??=[]).push(cmd)
 }
 function commandAt(track,t){
  let lo=0,hi=track.length
  while(lo<hi){
   const mid=(lo+hi)>>1
   if(track[mid].start<=t)lo=mid+1
   else hi=mid
  }
  return track[Math.max(0,lo-1)]
 }
 function sample(c,t){
  const {start,end,values,type,curve}=c
  if(type==='P')return t>=start&&(start===end||t<=end)
  if(t<start||values.length===sizes[type])return values
  const n=sizes[type],segments=Math.floor(values.length/n)-1
  if(t>=end)return values.slice(-n)
  const pos=(t-start)/(end-start)*segments,i=Math.floor(pos)*n
  const a=ease(curve,pos%1)
  const result=[]
  for(let j=i;j<i+n;j++)result.push(values[j]+(values[j+n]-values[j])*a)
  return result
 }
 async function parse(text,base,alive=()=>true){
  const sprites=[],vars=new Map()
  let obj,block,count=0
  function flush(){
   if(!block)return
   if(block.cmds.length&&block.count){
    // Editors may write a zero loop offset and put the delay on every child.
    const first=block.cmds.reduce((min,c)=>Math.min(min,c.start),Infinity)
    const len=block.cmds.reduce((max,c)=>Math.max(max,c.end),-Infinity)-first
    if(len>0&&block.count>0&&Number.isFinite(block.at+len*block.count)){
     const start=block.at+first,end=start+len*block.count
     obj.start=Math.min(obj.start,start)
     obj.end=Math.max(obj.end,end)
     const loop={start,end,len,tracks:{}}
     for(const c of block.cmds)add(loop,{...c,start:c.start-first,end:c.end-first})
     loop.start=start;loop.end=end
     obj.loops.push(loop)
    }else if(len===0&&Number.isFinite(block.at)){
     for(const c of block.cmds)add(obj,{...c,start:block.at+first,end:block.at+first})
    }
   }
   block=null
  }
  function finish(){
   flush()
   if(obj&&isFinite(obj.start)){
    for(const part of [obj,...obj.loops])for(const list of Object.values(part.tracks))list.sort((a,b)=>a.start-b.start)
    sprites.push(obj)
   }
   obj=null
  }
  for(const match of text.matchAll(/[^\r\n]+/g)){
   if(++count%12000===0){
    await new Promise(resolve=>setTimeout(resolve,0))
    if(!alive())return []
   }
   let line=match[0]
   if(line.startsWith('//'))continue
   if(line.startsWith('$')&&line.includes('=')){
    const i=line.indexOf('=')
    vars.set(line.slice(0,i),line.slice(i+1));continue
   }
   if(line.includes('$'))line=line.replace(/\$[\w]+/g,key=>vars.get(key)??key)
   const indent=line.match(/^[\s_]*/)[0].length
   line=line.slice(indent)
   if(!indent){
    finish()
    const m=line.match(/^(Sprite|Animation|4|6)\s*,\s*([^,]+),\s*([^,]+),\s*(?:"([^"]+)"|([^,]+)),(.*)$/i)
    if(!m)continue
    const layer=anchors[+m[2]]||m[2].trim().toLowerCase()
    if(layer==='fail')continue
    const origin=origins[+m[3]]||m[3].trim().toLowerCase().replace('center','centre')
    const [x,y,num,delay,loop]=m[6].split(',').map(v=>v.trim())
    const path=file(base,m[4]||m[5].trim())
    if(!path)continue
    obj={layer:anchors.indexOf(layer),x:+x,y:+y,path,frames:Math.max(0,+num||0),delay:Math.max(1,+delay||1),once:/^(LoopOnce|1)$/i.test(loop),
     ax:origin.includes('left')?0:origin.includes('right')?1:.5,ay:origin.includes('top')?0:origin.includes('bottom')?1:.5,
     start:Infinity,end:-Infinity,tracks:{},loops:[]}
    continue
   }
   if(!obj)continue
   if(block&&indent<=block.indent)flush()
   const f=line.split(','),type=f[0].trim()
   if(type==='L'||type==='T'){
    block={indent,at:+f[1],count:type==='L'?+f[2]:0,cmds:[]};continue
   }
   if(!Object.hasOwn(sizes,type))continue
   const start=+f[2],until=f[3]?.trim()?+f[3]:start
   const values=type==='P'?[f[4]?.trim()]:f.slice(4).map(Number)
   if(!isFinite(start)||!isFinite(until)||values.length<sizes[type]||(type!=='P'&&values.some(v=>!isFinite(v))))continue
   const segments=Math.max(1,Math.floor(values.length/sizes[type])-1)
   const end=start+Math.max(0,until-start)*segments
   const cmd={type,start,end,curve:+f[1],values}
   if(block)block.cmds.push(cmd)
   else add(obj,cmd)
  }
  finish()
  return sprites
 }
 function state(obj,t){
  const v={}
  const times={}
  for(const key in obj.tracks){
   const c=commandAt(obj.tracks[key],t)
   v[key]=sample(c,t)
   times[key]=c.start
  }
  for(const loop of obj.loops){
   const offset=t>=loop.end?loop.end-loop.len:
    loop.start+Math.max(0,Math.floor((t-loop.start)/loop.len))*loop.len
   for(const key in loop.tracks){
    let base=offset,c=commandAt(loop.tracks[key],t-base)
    if(t<base+c.start&&base>loop.start){
     base-=loop.len
     c=commandAt(loop.tracks[key],loop.len)
    }
    const at=base+c.start,old=times[key]
    if(old!==undefined&&(old<=t?(at>t||at<old):(at>t&&at>=old)))continue
    times[key]=at
    v[key]=sample(c,t-base)
   }
  }
  for(const [key,combined] of [['MX','M'],['MY','M'],['V','S'],['S','V']]){
   if(v[key]&&v[combined]&&times[combined]<=t&&(times[key]>t||times[key]<times[combined]))delete v[key]
  }
  return v
 }
 function frame(obj,t){
  if(!obj.frames)return obj.path
  const n=Math.floor(Math.max(0,t-obj.start)/obj.delay)
  return obj.path.replace(/\.[^.]+$/,ext=>(obj.once?Math.min(n,obj.frames-1):n%obj.frames)+ext)
 }
 function scene(sprites,canvas,wide,{mobile=false}={}){
  const ctx=canvas.getContext('2d'),images=new Map(),buckets=new Map()
  const tints=new Map()
  let tintPixels=0,lastBatch=null
  function colored(img,w,h,rgb){
   const color=rgb.map(c=>Math.max(0,Math.min(255,Math.round(c)))).join(',')
   if(color==='255,255,255')return img
   // Cache repeated particle colors and static full-screen masks separately.
   const small=w*h<=4096,key=small?img.src+'#'+color:img.src
   let item=tints.get(key)
   if(item)tints.delete(key)
   else{
    const surface=document.createElement('canvas')
    surface.width=w;surface.height=h
    item={surface,paint:surface.getContext('2d'),pixels:w*h}
    tintPixels+=item.pixels
   }
   tints.set(key,item)
   if(item.color!==color){
    const {paint}=item
    paint.globalCompositeOperation='source-over'
    paint.clearRect(0,0,w,h)
    paint.drawImage(img,0,0)
    paint.globalCompositeOperation='multiply'
    paint.fillStyle='rgb('+color+')'
    paint.fillRect(0,0,w,h)
    paint.globalCompositeOperation='destination-in'
    paint.drawImage(img,0,0)
    item.color=color
    while(tints.size>1&&(tintPixels>12e6||tints.size>384)){
     const oldest=tints.keys().next().value
     tintPixels-=tints.get(oldest).pixels
     tints.delete(oldest)
    }
   }
   return item.surface
  }
  sprites.sort((a,b)=>a.layer-b.layer)
  for(const s of sprites){
   for(let n=Math.max(0,Math.floor(s.start/1000));n<=Math.min(43200,Math.floor(s.end/1000));n++){
    if(!buckets.has(n))buckets.set(n,[])
    buckets.get(n).push(s)
   }
  }
  // Keep all visible textures pinned, even when a busy animation fills the cache.
  let revision=0,lastWindow=-1,lastTime=-Infinity,lastRevision=-1
  let waitingSince=null
  const previous=new Map()
  function texture(url,touch=true){
   let entry=images.get(url)
   if(entry&&!touch)return entry
   if(!entry){
    const img=new Image()
    entry={img,ready:false,failed:false}
    img.decoding='async'
    const settle=async ok=>{
     if(ok&&mobile&&img.naturalWidth*img.naturalHeight>1400000&&typeof createImageBitmap==='function'){
      // Downsize once before upload. Keep the sprite's logical dimensions and
      // origin, including rotations, flips and the original scale commands.
      const scale=1152/Math.max(img.naturalWidth,img.naturalHeight)
      const width=Math.max(1,Math.round(img.naturalWidth*scale)),height=Math.max(1,Math.round(img.naturalHeight*scale))
      try{
       const bitmap=await createImageBitmap(img,{resizeWidth:width,resizeHeight:height,resizeQuality:'medium'})
       entry.bitmap=bitmap
       entry.pixels=width*height
      }catch{}
     }
     entry.ready=ok&&img.naturalWidth>0
     entry.failed=!entry.ready
     revision++
    }
    img.onerror=()=>settle(false)
    img.src=url
    if(img.decode)img.decode().then(()=>settle(true),()=>settle(false))
    else if(img.naturalWidth)settle(true)
    else img.onload=()=>settle(true)
   }else images.delete(url)
   images.set(url,entry)
   return entry
  }
  function preload(t,pinned){
   // Request each frame in the lookahead interval, including short-lived sprites.
   const until=t+1000,seen=new Set()
   for(let i=Math.floor(t/1000);i<=Math.floor(until/1000);i++){
    for(const s of buckets.get(i)||[]){
     if(seen.has(s)||s.end<t||s.start>until)continue
     seen.add(s)
     if(!s.frames){
      if(s.start<=t+350)pinned.add(s.path)
      texture(s.path);continue
     }
     const first=Math.floor((Math.max(t,s.start)-s.start)/s.delay)
     const last=Math.min(first+s.frames-1,Math.floor((Math.min(until,s.end)-s.start)/s.delay))
     for(let j=first;j<=last;j++){
      const at=s.start+(j+.001)*s.delay,url=frame(s,at)
      if(at<=t+350)pinned.add(url)
      texture(url)
      if(s.once&&j>=s.frames-1)break
     }
    }
   }
  }
  // The compositor can reuse the last canvas while a sprite sequence holds
  // the same frame. Compare only properties consumed by the drawing pass.
  function unchanged({s,img,v,opacity},i){
   const last=lastBatch[i]
   if(s!==last.s||img!==last.img||opacity!==last.opacity)return false
   const u=last.v
   return v.M?.[0]===u.M?.[0]&&v.M?.[1]===u.M?.[1]&&
    v.MX?.[0]===u.MX?.[0]&&v.MY?.[0]===u.MY?.[0]&&v.R?.[0]===u.R?.[0]&&
    v.V?.[0]===u.V?.[0]&&v.V?.[1]===u.V?.[1]&&v.S?.[0]===u.S?.[0]&&
    v.PH===u.PH&&v.PV===u.PV&&v.PA===u.PA&&
    v.C?.[0]===u.C?.[0]&&v.C?.[1]===u.C?.[1]&&v.C?.[2]===u.C?.[2]
  }
  return t=>{
   if(!Number.isFinite(t))return
   // The stage contains a 16:9 picture. Size its backing store in physical
   // pixels, including when a paused frame moves to a higher-DPI monitor.
   const ratio=window.devicePixelRatio||1
   const units=Math.min(mobile?80:240,Math.max(80,Math.round(
    Math.min((window.innerWidth||1280)/16,(window.innerHeight||720)/9)*ratio)))
   const resize=canvas.width!==units*16||canvas.height!==units*9
   if(!resize&&t===lastTime&&lastRevision===revision&&waitingSince===null)return
   const sec=Math.floor(t/1000),windowId=Math.floor(t/200)
   const jump=t<lastTime||t-lastTime>400
   const batch=[],pinned=windowId!==lastWindow||jump?new Set():null
   let pending=false
   for(const s of buckets.get(sec)||[]){
    if(t<s.start||t>=s.end)continue
    const v=state(s,t),opacity=v.F?.[0]??1
    if(opacity<=0)continue
    const url=frame(s,t),entry=texture(url,!!pinned)
    pinned?.add(url)
    let img=entry.img
    if(!entry.ready){
     const prior=previous.get(s)
     if(prior&&t>=prior.time&&t-prior.time<=Math.max(150,s.delay*2))img=prior.img
     else{
      if(!entry.failed)pending=true
      continue
     }
    }else if(s.frames)previous.set(s,{img,time:t})
    batch.push({s,v,opacity,img,bitmap:img===entry.img?entry.bitmap:null})
   }
   if(pinned){
    for(const [s,prior] of previous)if(t<prior.time||t>=s.end)previous.delete(s)
    preload(t,pinned)
    lastWindow=windowId
    // Bound inactive decoded textures by pixel count, not just file count.
    let pixels=0,unused=0
    for(const [key,entry] of Array.from(images).reverse()){
     if(pinned.has(key))continue
     pixels+=entry.pixels||entry.img.naturalWidth*entry.img.naturalHeight
     if(pixels>(mobile?12e6:48e6)||++unused>1200)images.delete(key)
    }
   }
   lastTime=t
   lastRevision=revision
   // Never erase a complete frame just because an incoming layer is decoding.
   if(pending){
    if(jump||waitingSince===null)waitingSince=performance.now()
    if(performance.now()-waitingSince<150)return
   }else waitingSince=null
   if(!resize&&batch.length===lastBatch?.length&&batch.every(unchanged))return
   lastBatch=batch
   if(resize){
    canvas.width=units*16
    canvas.height=units*9
   }
   ctx.setTransform(1,0,0,1,0,0)
   ctx.clearRect(0,0,canvas.width,canvas.height)
   const scale=canvas.height/480
   ctx.save()
   ctx.translate(canvas.width/2,canvas.height/2)
   ctx.scale(scale,scale)
   if(!wide){ctx.beginPath();ctx.rect(-320,-240,640,480);ctx.clip()}
   for(const {s,v,opacity,img,bitmap} of batch){
    const w=img.naturalWidth,h=img.naturalHeight
    // On additive layers a neutral tint is the same as reducing opacity.
    const grey=mobile&&v.PA&&v.C&&v.C[0]===v.C[1]&&v.C[1]===v.C[2]
    const source=v.C&&!grey?colored(img,w,h,v.C):bitmap||img
    ctx.save()
    ctx.translate((v.MX?.[0]??v.M?.[0]??s.x)-320,(v.MY?.[0]??v.M?.[1]??s.y)-240)
    ctx.rotate(v.R?.[0]||0)
    ctx.scale((v.V?.[0]??v.S?.[0]??1)*(v.PH?-1:1),(v.V?.[1]??v.S?.[0]??1)*(v.PV?-1:1))
    ctx.globalAlpha=Math.min(1,opacity)*(grey?Math.min(1,Math.max(0,v.C[0]/255)):1)
    if(v.PA)ctx.globalCompositeOperation='lighter'
    // H/V mirror the texture inside its rectangle, preserving the origin.
    const x=-(v.PH?1-s.ax:s.ax)*w,y=-(v.PV?1-s.ay:s.ay)*h
    if(source===bitmap)ctx.drawImage(source,x,y,w,h)
    else ctx.drawImage(source,x,y)
    ctx.restore()
   }
   ctx.restore()
  }
 }
 return {parse,scene,state,frame}
})()
