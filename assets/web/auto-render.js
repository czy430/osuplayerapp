// Auto uses the media clock. Paths and object lifetimes are prepared once per difficulty.
window.AutoRender=(()=>{
 const clamp=(v,min=0,max=1)=>Math.max(min,Math.min(max,v))
 const mix=(a,b,k)=>({x:a.x+(b.x-a.x)*k,y:a.y+(b.y-a.y)*k})
 const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
 function bezier(points,out,depth=0){
  if(points.length<3||depth===9||points.length>32||
   points.slice(1,-1).every((p,i)=>dist(p,mix(points[i],points[i+2],.5))<.3)){
   for(let i=1;i<points.length;i++)out.push(points[i])
   return
  }
  const left=[points[0]],right=[points.at(-1)]
  while(points.length>1){
   points=points.slice(1).map((p,i)=>mix(points[i],p,.5))
   left.push(points[0]);right.unshift(points.at(-1))
  }
  bezier(left,out,depth+1);bezier(right,out,depth+1)
 }
 function path(o){
  const [type,...raw]=o.curve.split('|'),nodes=[{x:o.x,y:o.y}]
  // Control points can number in the hundreds even for short, intricate
  // sliders. Dropping the tail turns the remaining travel into a straight ray.
  for(const item of raw){
   const [x,y]=item.split(':').map(Number)
   if(Math.abs(x)<10000&&Math.abs(y)<10000)nodes.push({x,y})
  }
  const [a,b,c]=nodes,out=[a]
  if(type==='P'&&nodes.length===3){
   const d=2*(a.x*(b.y-c.y)+b.x*(c.y-a.y)+c.x*(a.y-b.y))
   if(Math.abs(d)>1e-4){
    const sq=p=>p.x*p.x+p.y*p.y
    const x=(sq(a)*(b.y-c.y)+sq(b)*(c.y-a.y)+sq(c)*(a.y-b.y))/d
    const y=(sq(a)*(c.x-b.x)+sq(b)*(a.x-c.x)+sq(c)*(b.x-a.x))/d
    const r=dist(a,{x,y}),angle=Math.atan2(a.y-y,a.x-x)
    const count=clamp(Math.ceil(o.length/3),2,512)
    for(let i=1;i<=count;i++){
     const theta=angle+Math.sign(d)*o.length*i/(count*r)
     out.push({x:x+r*Math.cos(theta),y:y+r*Math.sin(theta)})
    }
   }else out.push(b,c)
  }else if(type==='L'){
   for(let i=1;i<nodes.length;i++)out.push(nodes[i])
  }
  else if(type==='C'){
   for(let i=1;i<nodes.length;i++){
    const p=nodes[i-1],q=nodes[i],u=nodes[i-2]||p,v=nodes[i+1]||mix(p,q,2)
    bezier([p,{x:p.x+(q.x-u.x)/6,y:p.y+(q.y-u.y)/6},
              {x:q.x-(v.x-p.x)/6,y:q.y-(v.y-p.y)/6},q],out)
   }
  }else{
   let start=0
   for(let i=1;i<nodes.length;i++){
    if(i===nodes.length-1||!dist(nodes[i],nodes[i+1])){
     bezier(nodes.slice(start,i+1),out);start=i+1
    }
   }
  }
  const points=[a],lengths=[0]
  let sum=0
  for(let i=1;i<out.length&&sum<o.length;i++){
   const n=dist(out[i-1],out[i])
   if(!n)continue
   points.push(mix(out[i-1],out[i],Math.min(1,(o.length-sum)/n)))
   lengths.push(sum=Math.min(o.length,sum+n))
  }
  if(sum<o.length&&points.length>1){
   const p=points.at(-2),q=points.at(-1)
   points.push(mix(p,q,1+(o.length-sum)/dist(p,q)));lengths.push(sum=o.length)
  }
  function at(k){
   const goal=clamp(k)*sum
   let l=0,h=points.length-1
   while(h-l>1){const m=(l+h)>>1;if(lengths[m]<goal)l=m;else h=m}
   return h?mix(points[l],points[h],(goal-lengths[l])/(lengths[h]-lengths[l])):a
  }
  // Clip by travelled length rather than by the number of curve subdivisions.
  function trace(ctx,lo,hi){
   const start=at(lo),end=at(hi)
   ctx.beginPath();ctx.moveTo(start.x,start.y)
   for(let i=1;i<points.length&&lengths[i]<hi*sum;i++){
    if(lengths[i]>lo*sum)ctx.lineTo(points[i].x,points[i].y)
   }
   ctx.lineTo(end.x,end.y)
  }
  return {points,at,trace}
 }
 function upper(list,t,key='t'){
  let lo=0,hi=list.length
  while(lo<hi){const i=(lo+hi)>>1;if(list[i][key]<=t)lo=i+1;else hi=i}
  return lo
 }
 const preempt=ar=>ar<5?1800-ar*120:1200-(ar-5)*150
 // Negative chart time provides the missing approach window before audio zero.
 const startTime=(first,ar)=>Math.min(0,first.t-preempt(ar))
 const circleRadius=cs=>54.4-4.48*Math.min(cs,10)
 // Path.as_uri() escapes the @ in local high-resolution texture names.
 const textureScale=url=>/(?:@|%40)2x\.png$/i.test(url) ? .5 : 1
 const spinAngle=(o,t)=>(clamp(t,o.t,o.end)-o.t)*.029
 // Compute stacks in map coordinates before applying offsets to the entire path.
 function layoutStandard(items,chart){
  const threshold=preempt(chart.ar)*(chart.stackLeniency??.7)
  const spacing=circleRadius(chart.cs)/10
  for(const o of items)o.stack=0
  for(let i=items.length-1;i>0;i--){
   let top=items[i]
   if(top.stack||top.kind&8)continue
   for(let j=i-1;j>=0;j--){
    const prev=items[j]
    if(top.t-prev.end>threshold)break
    if(prev.kind&8)continue
    const tail=position(prev,prev.end)
    if(!top.path&&prev.path&&dist(tail,top)<3){
     const depth=top.stack+1-prev.stack
     for(let k=j+1;k<=i;k++)if(dist(tail,items[k])<3)items[k].stack-=depth
     break
    }
    if(dist(top.path?tail:prev,top)<3){
     prev.stack=top.stack+1
     top=prev
    }
   }
  }
  let previous=null
  for(const o of items){
   const offset=-o.stack*spacing
   if(offset){
    o.x+=offset;o.y+=offset
    if(o.path){
     for(const point of [...o.path.points,...o.ticks]){point.x+=offset;point.y+=offset}
    }
   }
   if(previous&&!(o.kind&12)&&!(previous.kind&8)&&o.t>previous.end){
    const a=position(previous,previous.end),distance=dist(a,o)
    if(distance>circleRadius(chart.cs)*3.5)o.link={a,start:previous.end,
     angle:Math.atan2(o.y-a.y,o.x-a.x),count:Math.min(32,Math.floor(distance/32))}
   }
   previous=o
  }
 }
 function prepare(chart){
  const events=[],objects=chart.objects.map(o=>({...o}))
  let colour=-1,n=0,latest=-Infinity
  for(const o of objects){
   if(!n||o.kind&4){colour+=1+((o.kind>>4)&7);n=0}
   o.index=++n;o.colour=colour
   o.until=latest=Math.max(latest,o.end)
   if(o.curve)o.path=path(o)
   if(o.path){
    o.ticks=[]
    const span=(o.end-o.t)/o.repeats
    const interval=o.tickDistance/o.length
    for(let i=1;i<=512&&i*interval<1&&span*(1-i*interval)>10;i++){
     const k=i*interval
     o.ticks.push({k,...o.path.at(k)})
    }
   }
   const duration=o.end-o.t,steps=o.repeats||0
   for(let j=0;j<=steps;j++){
    const t=steps?o.t+duration*j/steps:o.kind&8?o.end:o.t
    const [volume,files]=o.hits[j]
    events.push({t,volume,files})
   }
  }
  // Reflect the sampled path too, including slider ticks. Skin glyphs stay upright.
  const {flipX,flipY}=chart.mods||{}
  if(flipX||flipY){
   for(const o of objects){
    const points=o.path?[o,...o.path.points,...o.ticks]:[o]
    for(const p of points){
     if(flipX)p.x=512-p.x
     if(flipY)p.y=384-p.y
    }
   }
  }
  layoutStandard(objects,chart)
  events.sort((a,b)=>a.t-b.t)
  return {events,items:objects}
 }
 function position(o,t){
  if(o.path){
   const step=clamp((t-o.t)/Math.max(1,o.end-o.t))*o.repeats
   return o.path.at(1-Math.abs(step%2-1))
  }
  if(o.kind&8){
   const angle=spinAngle(o,t)
   return {x:256+68*Math.cos(angle),y:192+68*Math.sin(angle)}
  }
  return o
 }
 function target(items,t){
  const i=upper(items,t),prev=items[i-1],next=items[i]
  if(!prev){
   const k=clamp(1-(next.t-t)/360)
   return mix({x:256,y:192},position(next,next.t),k*k*(3-2*k))
  }
  if(t<=prev.end||!next)return position(prev,t)
  const k=clamp(1-(next.t-t)/clamp(next.t-prev.end,1,360))
  return mix(position(prev,t),position(next,next.t),k*k*(3-2*k))
 }
 function scene(canvas,chart,items){
  const {hidden,flashlight}=chart.mods||{}
  const ctx=canvas.getContext('2d'),images={},palette=chart.colours.length?chart.colours:['#ff76b0','#61dcff','#ffd779','#a497ff']
  const required=[],optional=[]
  let texturesChanged=true,lastTime,lastRise,lastRate
  required.push('cursor')
  optional.push('cursortrail','cursormiddle','followpoint','sliderfollowcircle','sliderendcircle','sliderscorepoint')
  for(let i=0;i<10;i++)optional.push('default-'+i)
  if(items.some(o=>!(o.kind&8)))required.push('hitcircle','hitcircleoverlay','approachcircle')
  if(items.some(o=>o.path))required.push('sliderb0')
  if(items.some(o=>o.repeats>1))required.push('reversearrow')
  if(items.some(o=>o.kind&8))optional.push(...Object.keys(chart.images).filter(k=>k.startsWith('spinner-')))
  for(const name of new Set([...required,...optional.filter(name=>chart.images[name])])){
   const url=chart.images[name]
   if(!url)continue
   const img=new Image()
   img.onload=()=>{images[name]=img;texturesChanged=true}
   img.src=url
  }
  const radius=circleRadius(chart.cs)
  const lead=preempt(chart.ar)
  const col=o=>palette[o.colour%palette.length]
  const unit=radius*2/(chart.circleDiameter||104)
  const dimensions=new Map()
  function skinSize(name){
   if(dimensions.has(name))return dimensions.get(name)
   const img=images[name]
   const scale=unit*textureScale(chart.images[name])
   const size={w:(img.naturalWidth||128)*scale,h:(img.naturalHeight||128)*scale}
   dimensions.set(name,size)
   return size
  }
  function image(name,x,y,w,h=w){
   const img=images[name]
   if(!img)return false
   ctx.drawImage(img,x-w/2,y-h/2,w,h);return true
  }
  function circle(x,y,r,colour,stroke=0){
   ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2)
   if(stroke){ctx.strokeStyle=colour;ctx.lineWidth=stroke;ctx.stroke()}
   else{ctx.fillStyle=colour;ctx.fill()}
  }
  function text(s,x,y,size){
   ctx.fillStyle='white';ctx.font='bold '+size+'px Segoe UI';ctx.textAlign='center';ctx.textBaseline='middle'
   ctx.fillText(s,x,y)
  }
  function burst(x,y,r,dt,colour){
   if(dt<0||dt>=180)return
   ctx.save();ctx.globalAlpha=1-dt/180
   circle(x,y,r*(1+dt/170),colour,3)
   circle(x,y,r*.7,'#ffffff66');ctx.restore()
  }
  // Composite the whole track once, including intersections. Fade its surface as a unit.
  const bodies=new Map()
  function trackPaint(g,o,reveal,c,isolated=false){
   const opacity=g.globalAlpha
   g.lineJoin=g.lineCap='round'
   o.path.trace(g,0,reveal)
   const stroke=(width,paint,alpha=1)=>{
    g.lineWidth=radius*width;g.strokeStyle=paint;g.globalAlpha=alpha*opacity;g.stroke()
   }
   stroke(2,chart.SliderBorder||'#fff')
   stroke(1.86,chart.SliderTrackOverride||'#100f18')
   if(!chart.SliderTrackOverride)stroke(1.84,c,.12)
   // Combine pairs of gradient strokes while snaking in. Cache the full
   // gradient as soon as the body finishes expanding, including all repeats.
   const moving=reveal<1
   if(moving){
    for(let i=0;i<5;i++)stroke(1.697-i*.332,'#fff',.031744)
   }else for(let i=0;i<10;i++)stroke(1.78-i*.166,'#fff',.016)
   // Cut alpha only on the isolated track. Crossing segments share one mask,
   // and the original border, slider head and ticks retain their opacity.
   if(isolated){
    g.globalCompositeOperation='destination-out'
    stroke(1.86,'#fff',.24)
    if(moving){
     for(let i=0;i<4;i++)stroke(1.62-i*.4,'#fff',.049375)
    }else for(let i=0;i<8;i++)stroke(1.72-i*.2,'#fff',.025)
    g.globalCompositeOperation='source-over'
   }
  }
  function body(o,reveal,c){
   if(typeof OffscreenCanvas==='undefined'&&typeof document==='undefined'){
    ctx.save();trackPaint(ctx,o,reveal,c);ctx.restore();return
   }
   let layer=bodies.get(o)
   if(!layer){
    let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity
    for(const p of o.path.points){
     x=Math.min(x,p.x);y=Math.min(y,p.y);right=Math.max(right,p.x);bottom=Math.max(bottom,p.y)
    }
    const pad=radius+2
    x=Math.max(-256,x-pad);y=Math.max(-192,y-pad)
    const w=Math.min(768,right+pad)-x,h=Math.min(576,bottom+pad)-y
    if(w<=0||h<=0)return
    const scale=Math.min(4,Math.max(1,ctx.getTransform().a),Math.sqrt(1500000/(w*h)))
    const tile=typeof OffscreenCanvas==='undefined'?document.createElement('canvas'):new OffscreenCanvas(1,1)
    tile.width=Math.ceil(w*scale);tile.height=Math.ceil(h*scale)
    layer={tile,x,y,scale,k:-1}
    bodies.set(o,layer)
   }
   const {tile,x,y,scale}=layer
   if(layer.k!==reveal&&(layer.k<0||reveal===1||Math.abs(layer.k-reveal)*o.length*scale>=.5)){
    const g=tile.getContext('2d')
    g.setTransform(scale,0,0,scale,-x*scale,-y*scale)
    g.globalAlpha=1
    g.clearRect(x-1,y-1,tile.width/scale+2,tile.height/scale+2)
    trackPaint(g,o,reveal,c,true)
    layer.k=reveal
   }
   ctx.drawImage(tile,x,y,tile.width/scale,tile.height/scale)
  }
  function slider(o,t,dt,c){
   const r=radius,span=Math.max(1,(o.end-o.t)/o.repeats)
   const step=clamp((t-o.t)/span,0,o.repeats)
   const pass=Math.min(Math.floor(step),o.repeats-1)
   const reverse=pass%2===1,last=pass===o.repeats-1
   const progress=reverse?1-(step-pass):step-pass
   const reveal=1-clamp(2*dt/lead-1)**3
   const destination=reverse?0:1
   const end=o.path.at(destination)
   body(o,reveal,c)
   if(t>=o.end)return
   for(const tick of o.ticks){
    if(tick.k>reveal||(reverse?tick.k>=progress:tick.k<=progress))continue
    const age=pass?t-o.t-pass*span:lead-dt-tick.k*lead*.38
    const k=clamp(age/110),zoom=.57+.43*k+.18*Math.sin(Math.PI*k)
    ctx.save();ctx.globalAlpha*=k
    if(!part('sliderscorepoint',tick.x,tick.y,zoom))circle(tick.x,tick.y,r*.22*zoom,'#fff')
    ctx.restore()
   }
   if(reveal>=1){
    if(!part('sliderendcircle',end.x,end.y))circle(end.x,end.y,r*.84,'#ffffff66',1.5)
    if(!last){
     // The arrow faces back along the local tangent at the next turnaround.
     const inner=o.path.at(reverse ? .01 : .99)
     const pulse=1+.2*clamp(1-(1-step+pass)*span/180)
     ctx.save();ctx.translate(end.x,end.y)
     ctx.rotate(Math.atan2(inner.y-end.y,inner.x-end.x))
     if(!part('reversearrow',0,0,pulse))text('➜',0,0,r*1.55*pulse)
     ctx.restore()
    }
   }
   if(pass>0){
    const turn=o.path.at(1-destination)
    burst(turn.x,turn.y,r,t-o.t-pass*span,c)
   }
  }
  function sliderBall(o,t){
   const p=position(o,t),r=radius
   const before=position(o,t-3),after=position(o,t+3)
   const age=t-o.t,span=(o.end-o.t)/o.repeats
   const grow=1-(1-clamp(age/Math.min(160,Math.max(1,span))))**2
   const release=clamp((t-o.end)/160)
   const step=age/Math.max(1,span),pass=Math.floor(step)
   const phase=age-pass*span
   let since=phase
   for(const tick of o.ticks){
    const delta=phase-(pass%2?1-tick.k:tick.k)*span
    if(delta>=0)since=delta
    if(pass%2&&delta>=0)break
   }
   const pulse=t<o.end&&(pass||since<age)?clamp(1-since/125):0
   ctx.save();ctx.translate(p.x,p.y)
   ctx.save()
   ctx.globalAlpha=clamp(age/55)*(1-release**2)
   const size=r*(2.15+2.05*grow+.28*pulse-.8*release)
   if(!part('sliderfollowcircle',0,0,size/(4.2*r))){
    circle(0,0,size*.44,'#ffffff20')
    circle(0,0,size*.44,'#ffffffbf',2)
   }
   ctx.restore()
   if(t>=o.end){ctx.restore();return}
   ctx.rotate(Math.atan2(after.y-before.y,after.x-before.x))
   if(!part('sliderb0',0,0)){
    circle(0,0,r*.86,col(o));circle(0,0,r*.86,'#fff',2)
   }
   ctx.restore()
  }
  // A single scale preserves each texture's padding and shared centre, even
  // when the active skin mixes SD and @2x artwork with different canvas sizes.
  const tinted=new Map()
  function part(name,x,y,zoom=1,colour=null){
   const img=images[name]
   if(!img)return false
   const {w,h}=skinSize(name)
   let texture=img
   if(colour&&typeof OffscreenCanvas!=='undefined'){
    const key=name+colour
    if(!tinted.has(key)){
     const scale=Math.min(1,512/Math.max(img.naturalWidth,img.naturalHeight))
     const width=Math.max(1,Math.round(img.naturalWidth*scale))
     const height=Math.max(1,Math.round(img.naturalHeight*scale))
     const tile=new OffscreenCanvas(width,height),g=tile.getContext('2d')
     g.fillStyle=colour;g.fillRect(0,0,width,height)
     g.globalCompositeOperation='multiply';g.drawImage(img,0,0,width,height)
     g.globalCompositeOperation='destination-in';g.drawImage(img,0,0,width,height)
     tinted.set(key,tile)
    }
    texture=tinted.get(key)
   }
   ctx.drawImage(texture,x-w*zoom/2,y-h*zoom/2,w*zoom,h*zoom)
   return true
  }
  const numbers=new Map()
  function number(o){
   let glyphs=numbers.get(o.index)
   if(!glyphs){
    const names=Array.from(String(o.index),d=>'default-'+d)
    if(!names.every(name=>images[name]))return text(o.index,o.x,o.y,radius*.76)
    const sizes=names.map(skinSize),widths=sizes.map(s=>s.w)
    const spacing=Math.min(Math.min(...widths)*.95,(chart.overlap?.hitcircle||0)*unit)
    const natural=widths.reduce((sum,w)=>sum+w,0)-spacing*(names.length-1)
    const zoom=Math.min(.82,radius*.78/Math.max(...sizes.map(s=>s.h)),radius*1.55/natural)
    let left=-natural*zoom/2
    glyphs=names.map((name,i)=>{
     const dx=left+widths[i]*zoom/2
     left+=(widths[i]-spacing)*zoom
     return {name,dx,zoom}
    })
    numbers.set(o.index,glyphs)
   }
   for(const g of glyphs)part(g.name,o.x+g.dx,o.y,g.zoom)
  }
  function guides(o,t){
   const {a,start,count,angle}=o.link
   for(let j=2;j<count-1;j++){
    const k=j/count,age=t-(start+(o.t-start)*k)
    const opacity=clamp((age+lead*.62)/140)*clamp(1-age/110)
    if(!opacity)continue
    const p=mix(a,o,k)
    ctx.save();ctx.translate(p.x,p.y);ctx.rotate(angle);ctx.globalAlpha=.75*opacity
    if(!image('followpoint',0,0,22))circle(0,0,2.7,'white')
    ctx.restore()
   }
  }
  const cursorConfig=chart.cursor||{}
  function cursorImage(name,p,size,angle=0,centre=true){
   const img=images[name]
   if(!img)return false
   const factor=size*textureScale(chart.images[name])
   const w=img.naturalWidth*factor,h=img.naturalHeight*factor
   ctx.save();ctx.translate(p.x,p.y)
   if(angle)ctx.rotate(angle)
   ctx.drawImage(img,centre?-w/2:0,centre?-h/2:0,w,h)
   ctx.restore()
   return true
  }
  const stamps=[]
  function trail(t,p,size,rate){
   const sprite=images.cursortrail
   if(sprite&&sprite.naturalWidth<=1&&sprite.naturalHeight<=1)return
   const long=!!images.cursormiddle,lifetime=(long?160:84)*rate
   // Mobile frame pacing can vary widely. Sample the actual chart path at
   // fixed intervals, never connecting seeks or long stalls.
   if(chart.mobileTrail&&stamps.length){
    const last=stamps.at(-1),gap=(t-last.time)/rate
    if(gap<0||gap>95)stamps.length=0
    else if(gap>10){
     const step=(long?5:9)*rate
     for(let at=last.time+step;at<t;at+=step){
      const point=target(items,at)
      if(dist(stamps.at(-1),point)>.4*size)stamps.push({x:point.x,y:point.y,time:at})
     }
    }
   }
   // Desktop keeps the original per-frame stamps.
   if(stamps.length&&t<stamps.at(-1).time)stamps.length=0
   while(stamps.length&&t-stamps[0].time>=lifetime)stamps.shift()
   const last=stamps.at(-1)
   if(last&&dist(last,p)<.25*size)last.time=t
   else if(!last||t-last.time>=(long?4:9)*rate)
    stamps.push({x:p.x,y:p.y,time:t})
   ctx.save()
   for(const stamp of stamps){
    if(dist(stamp,p)<.25*size)continue
    const age=(t-stamp.time)/lifetime
    ctx.globalAlpha=(long ? .55 : .9)*(1-age)**1.25
    if(!cursorImage('cursortrail',stamp,size,cursorConfig.CursorTrailRotate?stamp.time*.002:0))
     circle(stamp.x,stamp.y,6*size,'#ffd781')
   }
   ctx.restore()
  }
  function cursor(t,rate,p=target(items,t)){
   const hit=items[upper(items,t)-1]
   const size=chart.cursorSize||1
   const pulse=!hit||cursorConfig.CursorExpand===false?0:.16*clamp(1-(t-(hit?.t??-1000))/105)
   trail(t,p,size,rate)
   if(!cursorImage('cursor',p,size*(1+pulse),cursorConfig.CursorRotate?t*.002:0,cursorConfig.CursorCentre!==false)){
    circle(p.x,p.y,10*size,'#ffcb48');circle(p.x,p.y,11*size,'white',2)
   }
   cursorImage('cursormiddle',p,size)
  }
  function spinner(o,t){
   const progress=clamp((t-o.t)/Math.max(1,o.end-o.t)),angle=spinAngle(o,t)
   // The spinner uses screen-space skin units, independent of CircleSize.
   const od=chart.od??5
   const required=(o.end-o.t)/1000*(od<5?1.5+od*.2:2.5+(od-5)*.1)
   const filled=clamp(angle/(2*Math.PI*Math.max(.5,required)))
   const scale=600/(768*1.18)
   ctx.translate(256,192)
   function layer(part,rotation=0,zoom=1,opacity=1,offset=0){
    const name='spinner-'+part,img=images[name]
    if(!img)return false
    // Transparent placeholders deliberately disable the corresponding artwork.
    if(img.naturalWidth<=1||img.naturalHeight<=1||zoom<=0||opacity<=0)return true
    const size=scale*zoom*textureScale(chart.images[name])
    ctx.save();ctx.globalAlpha*=opacity
    ctx.translate(0,offset);ctx.rotate(rotation)
    image(name,0,0,img.naturalWidth*size,img.naturalHeight*size)
    ctx.restore()
    return true
   }
   layer('background')
   if(images['spinner-metre']){
    ctx.save();ctx.beginPath();ctx.rect(-512,254-508*filled,1024,508);ctx.clip()
    layer('metre');ctx.restore()
   }
   if(!layer('circle',angle)){
    if(images['spinner-bottom']||images['spinner-top']||images['spinner-middle']||images['spinner-middle2']){
     layer('glow',0,1,filled)
     layer('bottom',angle/3);layer('middle2',-angle/2)
     layer('top',angle);layer('middle')
    }else{
     circle(0,0,115,'#10142799');circle(0,0,115,'#ffffffcc',2)
     circle(0,0,9,col(o));circle(94*Math.cos(angle),94*Math.sin(angle),8,col(o))
    }
   }
   if(!layer('approachcircle',0,1-progress)&&progress<1)
    circle(0,0,185*(1-progress),'#ffffffaa',2)
   layer('spin',0,1,clamp(1-(t-o.t)/300),135)
   layer('clear',0,1,clamp((filled-.98)*50),-135)
  }
  function standard(list,t,rate){
   ctx.save();ctx.translate(512,300);ctx.scale(1.18,1.18);ctx.translate(-256,-192)
   const r=radius,fadeIn=Math.min(400,lead*.55)
   const visible=list.filter(o=>o.t-t<lead)
   for(const o of bodies.keys())if(!visible.includes(o))bodies.delete(o)
   if(!hidden)for(const o of visible)if(o.link)guides(o,t)
   // The list is newest first. Composite each complete object before earlier ones.
   for(const o of visible){
    const dt=o.t-t
    ctx.save()
    const fade=clamp((t-o.end)/180)
    ctx.globalAlpha=clamp((lead-dt)/fadeIn)*(1-fade*fade*(3-2*fade))
    if(o.kind&8){
     ctx.globalAlpha*=clamp((Math.min(lead,400)-dt)/200)
     if(ctx.globalAlpha>0)spinner(o,t)
    }else if(o.path){
     if(hidden)ctx.globalAlpha*=clamp((o.end-t)/(o.end-o.t+lead*.6))
     slider(o,t,dt,col(o))
    }
    ctx.restore()
    if(o.path){
     const point=position(o,o.end)
     burst(point.x,point.y,r,t-o.end,col(o))
    }
    if(o.path&&t>=o.t&&t<o.end+160)sliderBall(o,t)
    if(o.kind&8||t>=o.t+155||o.path&&t>=o.t)continue
    const hit=clamp((t-o.t)/155)
    ctx.save()
    ctx.globalAlpha=clamp((lead-o.t+t)/fadeIn)*(1-hit)**2
    if(hidden)ctx.globalAlpha=clamp((lead-dt)/(.4*lead))*clamp((dt/lead-.3)/.3)
    if(hit&&!o.path){
     const zoom=1+.34*(1-(1-hit)**3)
     ctx.translate(o.x,o.y);ctx.scale(zoom,zoom);ctx.translate(-o.x,-o.y)
    }
    if(!part('hitcircle',o.x,o.y,1,col(o)))circle(o.x,o.y,r,col(o))
    if(!part('hitcircleoverlay',o.x,o.y))circle(o.x,o.y,r-1,'#fff',2)
    if(!hit)number(o)
    ctx.restore()
   }
   // Approach rings and cursor stay above all object bodies.
   for(const o of visible){
    const dt=o.t-t
    if(o.kind&8||dt<=0||hidden&&o!==items[0])continue
    ctx.save()
    ctx.globalAlpha=clamp((lead-dt)/Math.min(2*fadeIn,lead))
    const size=r*(1+3*dt/lead)
    if(!part('approachcircle',o.x,o.y,size/r,col(o)))circle(o.x,o.y,size,col(o),2)
    ctx.restore()
   }
   if(flashlight){
    const p=target(items,t),count=upper(items,t)
    const size=count>=200?95:count>=100?120:145
    const light=ctx.createRadialGradient(p.x,p.y,size*.72,p.x,p.y,size)
    light.addColorStop(0,'rgba(0,0,0,0)');light.addColorStop(1,'black')
    ctx.fillStyle=light
    const extent=Math.max(canvas.width,canvas.height)/ctx.getTransform().a
    ctx.fillRect(256-extent/2,192-extent/2,extent,extent)
   }
   cursor(t,rate)
   ctx.restore()
  }
  return (t,rate=1,rise=null)=>{
   const scale=Math.min(devicePixelRatio||1,2)
   const w=Math.round(canvas.clientWidth*scale),h=Math.round(canvas.clientHeight*scale)
   if(!w||!h)return
   if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;bodies.clear()}
   else if(!texturesChanged&&lastTime===t&&lastRate===rate&&lastRise===rise)return
   texturesChanged=false;lastTime=t;lastRate=rate;lastRise=rise
   const s=Math.min(w/1024,h/600)
   ctx.setTransform(s,0,0,s,(w-1024*s)/2,(h-600*s)/2)
   ctx.clearRect(-w/s,-h/s,2*w/s,2*h/s)
   if(rise!==null){
    ctx.save();ctx.translate(512,300);ctx.scale(1.18,1.18);ctx.translate(-256,-192)
    cursor(t,1,{x:256,y:192+h/(2*s*1.18)*(1-rise*rise*(3-2*rise))})
    ctx.restore()
    return
   }
   const start=upper(items,t-185,'until'),end=upper(items,t+1850)
   const list=items.slice(start,end).filter(o=>o.end>=t-185).reverse()
   standard(list,t,Number.isFinite(rate)&&rate>0?clamp(rate,.5,2):1)
  }
 }
 return {scene,prepare,upper,path,position,target,textureScale,startTime}
})()
