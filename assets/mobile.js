'use strict'
const $=id=>document.getElementById(id)
let songs=[],filtered=[],byId=new Map(),current,frame,draw,render,epoch=0,mode='',clock=[],stamp=0
let toastTimer,quietTimer,connected=false,dragging=false,lastError='',lastTime=0,ctx
const movie=$('movie'),stage=$('stage'),picker=$('picker'),seek=$('seek')
const url=(s,k)=>'/song/'+s.id+'/'+k
const time=ms=>Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')
function toast(text){
 $('toast').textContent=text;$('toast').hidden=false
 clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3500)
}
async function get(path,plain=false){
 const response=await fetch(path)
 if(!response.ok)throw Error('资源不可用，请检查电脑服务与授权')
 return plain?response.text():response.json()
}
let connection=0,roots=[]
const options=JSON.parse(Phone.libraryOptions?.()||'{}')
const hearts=new Set(options.hearts||[])
const expanded=new Set()
let visible=[],serverLists=[],listRevision=0
const menu=$('menu')
const localLists=options.lists??=[]
function selectedList(value){
 if(value.startsWith('pc:'))return serverLists[+value.slice(3)]
 if(value.startsWith('local:'))return localLists[+value.slice(6)]
}
function populateLists(){
 const scope=$('scope'),value=scope.value
 while(scope.options.length>4)scope.remove(4)
 localLists.forEach((list,i)=>scope.add(new Option(list.name,'local:'+i)))
 serverLists.forEach((list,i)=>scope.add(new Option(list.name,'pc:'+i)))
 scope.value=value
}
function editLists(v){
 const id=owner(v).id
 const dialog=$('editLists'),rows=$('membership')
 $('listSong').textContent=v.t
 $('newName').value='';$('listError').textContent=''
 function render(){
  rows.replaceChildren()
  for(const list of localLists){
   const b=document.createElement('button')
   b.textContent=list.name
   b.setAttribute('aria-pressed',list.ids.includes(id))
   b.onclick=()=>{
    if(list.ids.includes(id))list.ids=list.ids.filter(k=>k!==id)
    else list.ids.push(id)
    saveOptions();render()
   }
   rows.append(b)
  }
 }
 $('createList').onclick=()=>{
  const name=$('newName').value.trim()
  if(!name||localLists.some(l=>l.name===name)){$('listError').textContent='请输入未使用的歌单名称';return}
  localLists.push({name,ids:[id]})
  $('newName').value='';$('listError').textContent=''
  saveOptions();populateLists();render()
 }
 render();dialog.showModal()
}
$('closeLists').onclick=()=>$('editLists').close()
$('editLists').onclose=()=>{if($('scope').value.startsWith('local:'))filter()}
function marquee(el,text){
 const span=document.createElement('span')
 span.textContent=text;el.replaceChildren(span)
 requestAnimationFrame(()=>{
  if(!span.isConnected)return
  const travel=span.offsetWidth-el.clientWidth
  if(travel<=2)return
  span.style.setProperty('--travel',-travel+'px')
  span.style.setProperty('--seconds',Math.max(4,travel/28+2)+'s')
  span.className='moving'
 })
}
async function refreshLists(manual=false){
 const seq=++listRevision,id=connection
 try{
  const data=await get('/playlists')
  if(seq!==listRevision||id!==connection||!Array.isArray(data))return
  const scope=$('scope'),old=scope.value.startsWith('pc:')&&selectedList(scope.value)?.name
  serverLists=data
  populateLists()
  if(old){
   const index=data.findIndex(l=>l.name===old)
   scope.value=index<0?'':'pc:'+index
  }
  filter()
  if(manual&&menu.open)showMenu('scope')
 }catch{if(manual){menu.close();toast('无法读取歌单，请更新电脑端并重启手机服务')}}
}
function showMenu(key){
 const control=$(key),rows=$('menuRows')
 $('menuTitle').textContent=key==='scope'?'选择曲库或歌单':'排列顺序'
 rows.replaceChildren()
 function button(text,action,cls){
  const b=document.createElement('button')
  b.textContent=text;b.className=cls;b.onclick=action;rows.append(b)
 }
 for(const item of control.options){
  if(item.value==='local:0'||item.value==='pc:0'){
   const h=document.createElement('h3');h.textContent=item.value==='pc:0'?'电脑歌单':'手机歌单';rows.append(h)
  }
  const list=key==='scope'?selectedList(item.value):null
  const caption=key==='sort'&&!item.value&&selectedList($('scope').value)?'歌单顺序':item.text
  button(caption+(list?' · '+list.ids.length+' 首':''),()=>{
   control.value=item.value
   if(list){$('sort').value='';$('search').value=''}
   menu.close();control.onchange()
  },item.selected?'chosen':'')
 }
 if(key==='scope')button('刷新电脑歌单',()=>refreshLists(true),'refresh')
 if(!menu.open)menu.showModal()
 rows.querySelector('.chosen')?.scrollIntoView({block:'nearest'})
}
$('scopeBtn').onclick=()=>showMenu('scope')
$('sortBtn').onclick=()=>showMenu('sort')
$('dismissMenu').onclick=()=>menu.close()
$('random').textContent='随机换歌'
$('random').onclick=()=>{
 const others=filtered.filter(s=>s!==owner(current))
 const s=others[Math.floor(Math.random()*others.length)]||filtered[0]
 if(s){select(s.match||s);$('locate').click()}
 else toast('当前列表没有歌曲')
}
function cacheSize(bytes){
 $('cacheLabel').textContent='已缓存 '+(bytes/1048576).toFixed(1)+' MB'
 $('clearCache').disabled=!bytes
}
$('clearCache').onclick=()=>{$('clearCache').disabled=true;Phone.cacheInfo?.(true)}
function preferences(){
 const speed=options.speed/100
 const pitch=options.follow?speed:2**(options.tone/12)
 $('speedLabel').textContent=speed+'×'
 $('toneLabel').textContent=options.follow?'随速变化':(options.tone>0?'+':'')+options.tone+' 半音'
 $('tone').disabled=options.follow
 $('tune').textContent=speed+'×'+(pitch!==1?' ♪':'')
 $('order').textContent=['列表循环','单曲循环','随机播放'][options.order]
 Phone.preferences?.(speed,pitch,options.order)
}
options.order??=0
$('order').onclick=()=>{options.order=(options.order+1)%3;preferences();saveOptions()}
$('tune').onclick=()=>$('tuning').showModal()
$('tuneDone').onclick=()=>$('tuning').close()
for(const [key,fallback] of Object.entries({story:true,video:true,follow:false})){
 const c=$(key);c.checked=options[key]??fallback;options[key]=c.checked
 c.onchange=()=>{options[key]=c.checked;preferences();saveOptions()}
}
for(const key of ['speed','tone']){
 const c=$(key)
 c.value=options[key]??(key==='speed'?100:0)
 options[key]=+c.value
 c.oninput=()=>{options[key]=+c.value;preferences()}
 c.onchange=()=>{c.oninput();saveOptions()}
}
for(const rate of [.75,1,1.25,1.5,2]){
 const b=document.createElement('button');b.textContent=rate+'×'
 b.onclick=()=>{$('speed').value=rate*100;$('speed').onchange()}
 $('rates').append(b)
}
$('resetTune').onclick=()=>{
 $('speed').value=100;$('tone').value=0;$('follow').checked=false
 $('speed').oninput();$('tone').oninput();$('follow').onchange()
}
preferences()
const collator=new Intl.Collator('zh',{numeric:true}),roman=new Intl.Collator('en',{numeric:true,sensitivity:'base'})
const saveOptions=()=>{
 const json=JSON.stringify({...options,hearts:[...hearts]})
 if(json.length>=4000000){toast('本地歌单过大，请减少条目后重试');return}
 Phone.saveOptions?.(json)
}
const owner=s=>byId.get(s?.root)||s
const label=(s,k)=>(options.original!==false&&s[k+'Unicode'])||s[k]||s[k+'Unicode']||'—'
const romanName=(s,k)=>s[k]?.trim()||s[k+'Unicode']||'—'
function names(){
 for(const s of songs){s.t=label(s,'Title');s.a=label(s,'Artist')}
 $('language').textContent=options.original===false?'罗马音':'原文'
}
$('sort').value=options.sort||''
$('sort').onchange=()=>{options.sort=$('sort').value;saveOptions();filter()}
$('scope').onchange=()=>filter()
$('language').onclick=()=>{options.original=options.original===false;saveOptions();names();filter();display(current)}
$('heart').onclick=()=>{
 if(!current)return
 const id=owner(current).id
 if(hearts.has(id))hearts.delete(id);else hearts.add(id)
 saveOptions();filter();display(current)
}
$('locate').onclick=()=>{
 if(current?.group){expanded.add(current.group);rebuildRows()}
 let index=visible.indexOf(owner(current))
 if(index<0&&current){$('scope').value='';$('search').value='';filter();index=visible.indexOf(owner(current))}
 if(index>=0){$('list').scrollTop=Math.max(0,index*68-($('list').clientHeight-68)/2);rows()}
}
function setupLibrary(data){
 songs=data.map(s=>({...s,standard:s.hasStandard,root:s.versionOf,diff:s.versions?.join(' / ')||'',
  search:[s.Title,s.TitleUnicode,s.Artist,s.ArtistUnicode,s.Tags,s.Source,s.Creator,s.setId,s.folder,
    s.lazer?'osu!lazer':'osu!stable',...(s.versions||[]),s.bpm?s.bpm+' BPM':'BPM —'].join(' ').toLowerCase()}))
 byId=new Map(songs.map(s=>[s.id,s]))
 roots=songs.filter(s=>!s.root||!byId.has(s.root))
 for(const s of roots){s.variants=[s];s.text=s.search}
 for(const s of songs){
  const r=owner(s)
  if(r===s)continue
  r.variants.push(s);r.text+=' '+s.search
  if(hearts.delete(s.id))hearts.add(r.id)
 }
 names()
}
$('host').oninput=$('pin').oninput=()=>{Phone.cancel();connection++;$('status').textContent='输入地址后点击连接电脑'}
function connect(){
 connection++
 $('status').textContent='正在连接…'
 const host=$('host').value.trim()
 Phone.connect(host.includes(':')?host:host+':17832',$('pin').value.replace(/\s/g,'').toLowerCase())
}
async function notice(text,ok){
 $('status').textContent=text
 if(!ok)return
 const task=connection
 $('status').textContent='正在加载曲库…'
 try{
  const data=await get('/library')
  if(task!==connection)return
  expanded.clear();serverLists=[];$('scope').value=''
  populateLists()
  setupLibrary(data)
  if(data.length&&!('hasMV' in data[0]))toast('请更新并重启电脑端，以使用 MV 筛选、BPM 排序和完整搜索')
  connected=true
  $('pin').value='';$('login').hidden=true;$('home').hidden=$('bar').hidden=false
  $('address').textContent=Phone.host()
  $('search').value=''
  filter()
  display(byId.get(clock[0])||filtered[0]?.match||filtered[0])
  await refreshLists()
 }catch(e){$('status').textContent=e.message}
}
$('connect').onclick=connect
$('host').value=Phone.host()
if($('host').value&&Phone.paired())connect()
$('leave').onclick=()=>{
 connection++;connected=false;exit();Phone.disconnect()
 $('login').hidden=false;$('home').hidden=$('bar').hidden=true
 $('status').textContent='已断开，已保存的设备可直接重连。'
 current=null;target='';songs=[];roots=[];filtered=[];byId.clear();$('space').replaceChildren()
}
function revoked(){
 for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close()
 $('leave').click()
 $('status').textContent='授权已撤销，请重新配对'
}
function display(song){
 current=song
 marquee($('title'),song?.t||'暂无歌曲')
 $('artist').textContent=song?.a||''
 $('cover').style.backgroundImage=song?'url('+url(song,'cover')+')':''
 const variants=song?owner(song).variants:[]
 $('heart').textContent=hearts.has(owner(song)?.id)?'♥':'♡'
 $('version').hidden=variants.length<2
 $('version').textContent='版本 · '+variants.length
 $('auto').hidden=!song?.standard
 $('cinema').disabled=!song
 rows()
}
const versions=$('versions'),settings=$('settings')
$('cancelVersion').onclick=()=>versions.close()
$('version').onclick=async()=>{
 const root=owner(current)
 if(!root)return
 $('versionTitle').textContent=current.t+' · '+current.a
 $('choices').replaceChildren()
 versions.showModal()
 await Promise.all(root.variants.map(async v=>{
  const button=document.createElement('button')
  const name=document.createElement('b'),detail=document.createElement('small')
  const selected=v===current
  if(selected)button.className='current'
  detail.textContent=[selected?'当前播放':'',v.lazer?'lazer':'stable',v.duration?time(v.duration*1000):'',v.diff].filter(Boolean).join(' · ')
  button.append(name,detail)
  $('choices').append(button)
  button.onclick=()=>{versions.close();if(v!==current)select(v)}
  const title=creator=>(v.setId?'#'+v.setId:'本地谱面')+' · '+creator
  name.textContent=title(v.Creator||'读取谱师…')
  if(!v.Creator||!v.setId){
   try{
    const info=await get(url(v,'mapper'))
    if(info.Creator)v.Creator=info.Creator
    if(info.setId)v.setId=info.setId
   }catch{ /* Older hosts still offer the indexed set ID and difficulties. */ }
  }
  name.textContent=title(v.Creator||'未知谱师')
 }))
}
$('settingsBtn').onclick=()=>{settings.showModal();Phone.cacheInfo?.(false)}
$('done').onclick=()=>settings.close()
$('leave').addEventListener('click',()=>settings.close())
for(const [key,fallback] of Object.entries({skip:10,boost:2,hit:50,shade:60,cursor:100})){
 const control=$(key)
 control.value=options[key]??fallback
 const apply=()=>{
  options[key]=+control.value
  if($(key+'Label'))$(key+'Label').textContent=control.value+'%'
  if(key==='shade')stage.style.setProperty('--shade',control.value+'%')
 }
 apply()
 control.oninput=apply
 control.onchange=()=>{apply();saveOptions()}
}
function filter(){
 const q=$('search').value.toLowerCase().trim().split(/\s+/)
 const key=$('sort').value,scope=$('scope').value
 const groups=new Map(),blocks=[]
 const list=selectedList(scope)
 for(const id of ['sort','scope']){
  const b=$(id+'Btn')
  b.textContent=id==='sort'&&!key&&list?'歌单顺序':$(id).selectedOptions[0]?.text
  b.classList.toggle('active',!!$(id).value)
 }
 const matches=v=>scope==='mv'?v.hasMV:scope==='auto'?v.standard:true
 const candidates=list?[...new Set(list.ids.map(id=>owner(byId.get(id))).filter(Boolean))]:roots
 for(const r of candidates){
  if(scope==='liked'&&!hearts.has(r.id)||!q.every(w=>r.text.includes(w)))continue
  const valid=r.variants.filter(matches)
  if(!valid.length)continue
  r.match=valid.find(v=>q.every(w=>v.search.includes(w)))||valid[0]
  if(!r.group||list){blocks.push([r]);continue}
  if(!groups.has(r.group)){groups.set(r.group,[]);blocks.push(groups.get(r.group))}
  groups.get(r.group).push(r)
 }
 const compare=(a,b)=>{
  const x=a.match,y=b.match
  if(key==='shortest'||key==='longest'){
   if(!x.duration||!y.duration)return Number(!x.duration)-Number(!y.duration)
   return key==='shortest'?x.duration-y.duration:y.duration-x.duration
  }
  if(key==='bpm')return (x.bpm??Infinity)-(y.bpm??Infinity)
  if(key==='romanTitle'||key==='romanArtist'){
   const primary=key==='romanTitle'?'Title':'Artist',other=primary==='Title'?'Artist':'Title'
   return roman.compare(romanName(x,primary),romanName(y,primary))||roman.compare(romanName(x,other),romanName(y,other))
  }
  return collator.compare(label(x,key),label(y,key))
 }
 for(const group of groups.values())group.sort(['shortest','longest','bpm'].includes(key)?compare:
  (a,b)=>collator.compare(a.diff,b.diff))
 if(key)blocks.sort((a,b)=>compare(a[0],b[0]))
 filtered=blocks.flat()
 $('count').textContent=filtered.length+' 首'
 rebuildRows()
 $('list').scrollTop=0
 rows()
}
function rebuildRows(){
 visible=[]
 const groupView=!selectedList($('scope').value)
 for(let i=0;i<filtered.length;){
  const s=filtered[i++]
  if(!groupView||!s.group){visible.push(s);continue}
  const children=[s]
  while(filtered[i]?.group===s.group)children.push(filtered[i++])
  if(children.length===1){visible.push(s);continue}
  visible.push({children,group:s.group})
  if(expanded.has(s.group)||$('search').value.trim())visible.push(...children)
 }
 $('space').style.height=visible.length*68+'px'
}
$('doneDetails').onclick=()=>$('details').close()
async function details(v){
 const dialog=$('details')
 $('detailTitle').textContent=v.t;$('detailArtist').textContent=v.a
 $('addLocal').onclick=()=>editLists(v)
 $('playDetail').onclick=()=>{dialog.close();select(v)}
 $('facts').replaceChildren()
 const add=(key,value)=>{
  if(!value)return
  const dt=document.createElement('dt'),dd=document.createElement('dd')
  dt.textContent=key;dd.textContent=value;$('facts').append(dt,dd)
  return dd
 }
 const author=add('谱师',v.Creator||'读取中…')
 const set=add('谱面集',v.setId?'#'+v.setId:'本地')
 add('难度',v.diff);add('时长',v.duration?time(v.duration*1000):'—')
 add('BPM',v.bpm);add('来源',v.Source);add('曲库',v.lazer?'osu!lazer':'osu!stable')
 add('画面',[v.hasMV?'MV':'',v.standard?'Auto':''].filter(Boolean).join(' · '))
 add('标签',v.Tags);dialog.showModal()
 if(!v.Creator||!v.setId){
  try{
   const data=await get(url(v,'mapper'))
   if(data.Creator)v.Creator=data.Creator
   if(data.setId)set.textContent='#'+(v.setId=data.setId)
  }catch{}
  author.textContent=v.Creator||'未知'
 }
}
function songGestures(b,v){
 let timer,held=false
 b.oncontextmenu=e=>e.preventDefault()
 b.onpointerdown=e=>{
  held=false;clearTimeout(timer)
  const x=e.clientX,y=e.clientY
  timer=setTimeout(()=>{if(b.isConnected){held=true;details(v)}},480)
  b.onpointermove=p=>{if(Math.hypot(p.clientX-x,p.clientY-y)>10)clearTimeout(timer)}
 }
 b.onpointercancel=b.onpointerup=()=>clearTimeout(timer)
 b.onpointerleave=e=>{if(e.pointerType==='mouse')clearTimeout(timer)}
 b.onclick=()=>{if(!held)select(v)}
}
let rowStart=-1,rowHeight=-1
function rows(reuse=false){
 const list=$('list'),first=Math.max(0,Math.floor(list.scrollTop/68)-4)
 if(reuse&&first===rowStart&&list.clientHeight===rowHeight)return
 rowStart=first;rowHeight=list.clientHeight
 const nodes=[]
 for(let i=first;i<Math.min(visible.length,first+Math.ceil(list.clientHeight/68)+10);i++){
  const song=visible[i],b=document.createElement('button')
  b.style.top=i*68+'px'
  if(song.children){
   const v=song.children[0],open=expanded.has(song.group)||!!$('search').value.trim()
   b.className='group'
   b.setAttribute('aria-expanded',String(open))
   const title=document.createElement('b'),subtitle=document.createElement('small'),badge=document.createElement('span')
   title.textContent=v.t;subtitle.textContent=v.a+(v.setId?' · #'+v.setId:'')
   badge.className='details';badge.textContent=song.children.length+' 首 '+(open?'⌃':'⌄')
   b.append(title,subtitle,badge)
   b.onclick=()=>{
    if($('search').value.trim()){toast('搜索时自动展开匹配的难度');return}
    if(open)expanded.delete(song.group);else expanded.add(song.group)
    rebuildRows();rows()
   }
   nodes.push(b);continue
  }
  if(song.group)b.classList.add('child')
  if(owner(current)===song)b.classList.add('current')
  const v=song.match||song
  for(const [tag,text] of [['b',v.group&&v.diff?v.diff:v.t],['small',v.group?v.t+' · '+v.a:v.a]]){
   const part=document.createElement(tag);part.textContent=text;b.append(part)
  }
  const meta=document.createElement('span')
  meta.className='details'
  meta.textContent=(v.bpm?v.bpm+' BPM':'—')+'\n'+(hearts.has(song.id)?'♥ ':'')+(v.duration?time(v.duration*1000):'—')
  b.append(meta)
  if(owner(current)===song)marquee(b.firstChild,b.firstChild.textContent)
  songGestures(b,v)
  nodes.push(b)
 }
 $('space').replaceChildren(...nodes)
}
$('search').oninput=filter
$('list').onscroll=()=>rows(true)
window.onresize=()=>{rows(true);if(current)marquee($('title'),current.t)}
const offsetControl=$('offset')
let mixClock=null,changeRate=null
let autoOffset=Math.max(-300,Math.min(300,Number(options.autoOffset)||0)),stopHits=null,resetHits=null
offsetControl.value=autoOffset
function showOffset(){ $('offsetLabel').textContent=(autoOffset>0?'+':'')+autoOffset+' ms' }
showOffset()
offsetControl.oninput=()=>{autoOffset=+offsetControl.value;showOffset()}
offsetControl.onchange=()=>{options.autoOffset=autoOffset;saveOptions()}
let target='',loading=false,videoURL=null
function select(song,mixed=false,base=0){
 if(!song)return
 target=song.id;display(song)
 const queue=filtered.map(s=>s===owner(song)?song:s.match||s)
 if(!queue.includes(song)){Phone.select(JSON.stringify([{id:song.id,t:song.t,a:song.a}]),0,mixed,base);return}
 Phone.select(JSON.stringify(queue.map(({id,t,a})=>({id,t,a}))),queue.indexOf(song),mixed,base)
}
for(const key of ['prev','next','toggle'])$(key).onclick=()=>{
 if(!clock[0]&&key!=='toggle'&&filtered.length){
  const index=filtered.indexOf(owner(current)),n=filtered.length
  const s=filtered[(Math.max(0,index)+(key==='prev'?-1:1)+n)%n]
  select(s.match||s)
 }else if(!clock[0])select(current)
 else Phone.command(key)
 wake()
}
seek.oninput=()=>{dragging=true;$('elapsed').textContent=time(+seek.value);wake()}
seek.onchange=()=>{resetHits?.();clock[3]=false;Phone.seek(+seek.value);dragging=false}
seek.onpointercancel=()=>dragging=false
function sync(state){
 const oldRate=rate()
 const discontinuity=state[7]!==clock[7]||state[8]!==clock[8]||state[3]!==clock[3]
 // Include time spent waiting for the WebView main thread, even during heavy scenes.
 const delay=state[6]?Math.min(250,Math.max(0,Date.now()-state[6])):0
 clock=state;stamp=performance.now()-delay
 if(mode&&!loading&&state[3]&&!stage.classList.contains('quiet')&&!quietTimer)wake()
 if(discontinuity)resetHits?.()
 else if(oldRate!==rate())changeRate?.(oldRate,rate())
 if(gesture&&(gesture.generation!==state[7]||gesture.fast&&!state[3]))cancelHold()
 if(gesture?.fast&&oldRate!==rate()&&rate()>1)feedback(rate()+'×  加速中',true)

 if(!connected)return
 const [id,t,duration,playing,want,error]=state
 if(error&&error!==lastError){toast(error);target='';exit()}
 lastError=error
 if(target&&id!==target)return
 if(id)target=''
 if(id&&byId.has(id)&&current?.id!==id){
  if(picker.open)picker.close()
  if(versions.open)versions.close()
  display(byId.get(id))
  if(mode==='Cinema')cinema()
  else if(mode)exit()
 }
 if(!dragging){seek.max=duration||1;seek.value=t;$('elapsed').textContent=time(t)}
 $('total').textContent=time(duration)
 $('toggle').textContent=want?(playing?'Ⅱ':'…'):'▶'
 if(!id&&mode&&!target&&!loading)exit()
}
function wake(){
 clearTimeout(quietTimer);quietTimer=null;stage.classList.remove('quiet')
 if(mode&&!loading&&clock[4])quietTimer=setTimeout(()=>stage.classList.add('quiet'),3000)
}
function position(now=performance.now()){
 const elapsed=clock[3]?Math.min(150,Math.max(0,now-stamp)):0
 const timeline=mixClock?.()??((clock[1]||0)+elapsed*rate())
 return Math.max(0,timeline+(mode==='Auto'?autoOffset:0))
}
function exit(replacing=false){
 clearGesture();autoRate=1
 if(loading){Phone.cancelCache?.();Phone.command('resumeBuffer')}
 ++epoch;mode='';loading=false;cancelAnimationFrame(frame);draw=render=null
 clearTimeout(quietTimer);quietTimer=null;stage.classList.remove('quiet')
 stage.hidden=true
 if(!replacing)Phone.stage(false)
 stopHits?.();stopHits=resetHits=mixClock=changeRate=null
 movie.hidden=true;movie.onloadeddata=null;movie.onerror=null;movie.pause();movie.removeAttribute('src');movie.load()
 if(videoURL){URL.revokeObjectURL(videoURL);videoURL=null}
 for(const id of ['sb','objects'])$(id).width=1
 if(ctx){ctx.close();ctx=null}
}
function enter(name){
 exit(true);mode=name;stage.hidden=false;Phone.stage(true);wake()
 $('mode').textContent=name
 $('still').src=url(current,'cover');$('still').hidden=false
 $('objects').classList.toggle('dim',name==='Auto')
 return epoch
}
let autoRate=1
const rate=()=>clock[9]||1
let gesture=null,lastTap=null,tapTimer,holdTimer,feedbackTimer,seekTarget=null
function feedback(text,sticky=false){
 clearTimeout(feedbackTimer)
 $('feedback').textContent=text
 $('feedback').hidden=false
 if(!sticky)feedbackTimer=setTimeout(()=>$('feedback').hidden=true,800)
}
function cancelHold(){
 clearTimeout(holdTimer)
 if(gesture?.fast){
  Phone.speed(mode==='Auto'?autoRate:options.speed/100,gesture.generation)
  $('feedback').hidden=true
 }
 gesture=null
}
function clearGesture(){
 cancelHold()
 clearTimeout(tapTimer);clearTimeout(feedbackTimer)
 lastTap=seekTarget=null
 $('feedback').hidden=true
}
function jump(side){
 if(!clock[2]||loading)return
 const now=performance.now()
 const base=seekTarget&&now-seekTarget.at<800?seekTarget.ms:mixClock?.()??clock[1]
 const delta=side*options.skip
 const ms=Math.round(Math.max(0,Math.min(clock[2],base+delta*1000)))
 seekTarget={at:now,ms}
 resetHits?.();clock[3]=false;Phone.seek(ms)
 feedback((side<0?'−':'+')+options.skip+' 秒  ·  '+time(ms))
}

stage.oncontextmenu=e=>e.preventDefault()
stage.onpointerdown=e=>{
 if(!e.isPrimary||e.target.closest('button')||e.button!==0)return
 clearTimeout(tapTimer)
 if(e.isTrusted)stage.setPointerCapture(e.pointerId)
 if(loading)return
 const point=gesture={id:e.pointerId,x:e.clientX,y:e.clientY,generation:clock[7],side:e.clientX<innerWidth/2?-1:1}
 holdTimer=setTimeout(()=>{
  if(gesture!==point||!clock[3]||loading)return
  point.fast=true;lastTap=null
  Phone.speed(Math.min(2,Math.max(options.boost,(mode==='Auto'?autoRate:options.speed/100)*1.25)),point.generation)
  stage.classList.add('quiet')
  feedback('加速中',true)
 },420)
}
stage.onpointermove=e=>{
 if(gesture?.id===e.pointerId&&!gesture.fast&&Math.hypot(e.clientX-gesture.x,e.clientY-gesture.y)>22)cancelHold()
}
stage.onpointerup=e=>{
 if(gesture?.id!==e.pointerId)return
 const point=gesture
 cancelHold()
 if(point.fast)return
 const now=performance.now()
 if(lastTap&&point.side===lastTap.side&&now-lastTap.at<=310&&Math.hypot(point.x-lastTap.x,point.y-lastTap.y)<88){
  lastTap=null;jump(point.side);return
 }
 lastTap={...point,at:now}
 tapTimer=setTimeout(()=>{
  lastTap=null
  if(loading)return
  const paused=!!clock[4]
  Phone.command('toggle')
  feedback(paused?'已暂停':'继续播放')
  wake()
  if(paused)clearTimeout(quietTimer)
 },310)
}
stage.onpointercancel=stage.onlostpointercapture=e=>{if(gesture?.id===e.pointerId)clearGesture()}
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearGesture()})
window.addEventListener('blur',clearGesture)
$('close').onclick=e=>{e.stopPropagation();exit()}
function back(){
 for(const dialog of [picker,versions,settings,menu,$('editLists'),$('details'),$('tuning')])if(dialog.open){dialog.close();return true}
 if(mode){exit();return true}
 if(document.activeElement===$('search')){$('search').blur();return true}
 return false
}
async function prepareVisual(mv,token){
 const sprites=[],paths=new Set()
 if(mv.video)paths.add(mv.video)
 for(const file of mv.sb||[]){
  if(token!==epoch)return
  try{
   const text=await get(file,true)
   const parts=await Storyboard.parse(text,mv.base,()=>token===epoch)
   for(const s of parts){
    sprites.push(s)
    if(!s.frames)paths.add(s.path)
    else for(let n=0;n<Math.min(s.frames,4096);n++)paths.add(Storyboard.frame(s,s.start+(n+.001)*s.delay))
   }
  }catch{if(token===epoch)toast('部分故事板指令不可用')}
 }
 let done=0,failed=0
 const jobs=paths.values()
 async function worker(){
  for(const path of jobs){
   if(token!==epoch)return
   try{
    // WebView's media backend can stall on intercepted HTTPS range requests.
    // The Java bridge publishes the complete cache file before returning it.
    const video=path===mv.video
    const res=await fetch(video?path:path+'?warm')
    if(!res.ok)throw Error()
    if(video){
     const blob=await res.blob()
     if(!blob.size)throw Error()
     if(token!==epoch)return
     videoURL=URL.createObjectURL(blob)
    }
   }catch{
    failed++
    if(path===mv.video)delete mv.video
   }
   if(token!==epoch)return
   $('mode').textContent='正在缓存画面 · '+(++done)+' / '+paths.size
  }
 }
 if(paths.size){
  $('mode').textContent='正在缓存画面 · 0 / '+paths.size
  await Promise.all(Array.from({length:Math.min(5,paths.size)},worker))
 }
 if(token!==epoch)return
 if(failed)toast('有 '+failed+' 个资源未缓存，请检查网络与存储空间')
 if(sprites.length){draw=Storyboard.scene(sprites,$('sb'),mv.wide,{mobile:true});$('still').hidden=true}
}
function visual(mv,token){
 const offset=mv.offset||0
 let lastAdjust=-Infinity
 if(mv.video&&videoURL){
  movie.onerror=()=>{if(epoch===token){movie.hidden=true;toast('设备无法解码视频');if(!draw)$('still').hidden=false}}
  movie.muted=true;movie.preload='auto'
  movie.hidden=false;movie.style.opacity='0'
  movie.src=videoURL;movie.load()
  movie.play().catch(()=>{})
 }
 frame=requestAnimationFrame(function tick(now){
  if(token!==epoch)return
  const t=position()
  if(videoURL&&!movie.error&&movie.readyState>=1){
   const pos=(t-offset)/1000,active=pos>=0&&pos<movie.duration
   const drift=pos-movie.currentTime
   const running=active&&clock[3]
   if(active&&!movie.seeking&&Math.abs(drift)>(running ? .25 : .035)){
    movie.currentTime=pos;lastAdjust=now
   }
   if(now-lastAdjust>=180||!running){
    const correction=running&&Math.abs(drift)>.035?Math.max(-.08,Math.min(.08,drift*.7)):0
    const next=rate()*(1+correction)
    if(Math.abs(movie.playbackRate-next)>.004)movie.playbackRate=next
    lastAdjust=now
   }
   const show=active&&movie.readyState>=2
   movie.style.opacity=show?'1':'0'
   $('still').hidden=show||!!draw
   if(!running&&!movie.paused)movie.pause()
   else if(running&&movie.paused&&!movie.seeking)movie.play().catch(()=>{})
  }
  draw?.(t);render?.(t)
  frame=requestAnimationFrame(tick)
 })
}
async function cinema(){
 if(!current)return
 const song=current,token=enter('Cinema')
 const start=clock[0]!==song.id
 loading=true;wake()
 if(!start)Phone.command('buffer')
 try{
  const mv=await get(url(song,'cinema'))
  if(epoch!==token)return
  await prepareVisual(mv,token)
  if(epoch!==token)return
  if(start&&clock[0]!==song.id)select(song)
  $('mode').textContent='Cinema · '+song.t
  visual(mv,token)
 }catch(e){if(epoch===token){toast(e.message);exit()}}
 finally{if(token===epoch){loading=false;Phone.command('resumeBuffer');wake()}}
}
$('cinema').onclick=cinema
$('dismiss').onclick=()=>picker.close()
const enabledMods=new Set(),modOptions=AutoMods.defaults()
let mapRows=[],mapSong=null,mapRequest=0,ratingRequest=0,starTimer
const modNames={EZ:'简单',HR:'困难',HD:'隐形',FL:'手电筒',MR:'镜像',DT:'1.5×',HT:'0.75×'}
for(const [id,text] of Object.entries(modNames)){
 const button=document.createElement('button'),hint=document.createElement('small')
 button.dataset.mod=id;button.textContent=id;hint.textContent=text;button.append(hint)
 button.onclick=()=>{AutoMods.toggle(enabledMods,id);refreshRatings()}
 $('modGrid').append(button)
}
$('mirrorAxis').onchange=()=>{modOptions.axis=$('mirrorAxis').value;refreshRatings()}
$('clearMods').onclick=()=>{
 enabledMods.clear();modOptions.axis=$('mirrorAxis').value='x';refreshRatings()
}
function drawMaps(rows,note){
 $('ratingNote').textContent=note
 $('maps').replaceChildren()
 for(const {map,stars} of rows.sort((a,b)=>(a.stars??Infinity)-(b.stars??Infinity)||(a.map.count||0)-(b.map.count||0))){
  const button=document.createElement('button'),badge=document.createElement('b')
  badge.textContent=Number.isFinite(stars)?'★ '+stars.toFixed(2):'★ —'
  button.append(badge,map.name)
  button.onclick=()=>auto(mapSong,map.key,map)
  $('maps').append(button)
 }
}
function refreshRatings(){
 const request=++ratingRequest
 clearTimeout(starTimer)
 for(const button of $('modGrid').children)button.setAttribute('aria-pressed',enabledMods.has(button.dataset.mod))
 $('mirrorRow').hidden=!enabledMods.has('MR')
 $('clearMods').disabled=!enabledMods.size
 if(!mapRows.length)return
 const base=mapRows.map(map=>({map,stars:map.stars}))
 drawMaps(base,enabledMods.size?'原始星级 ↑ · 正在计算 Mod 星级…':'原始星级 ↑')
 if(!enabledMods.size)return
 starTimer=setTimeout(async()=>{
  const valid=()=>request===ratingRequest&&picker.open
  const results=[]
  try{
   for(let i=0;i<mapRows.length;i+=4){
    if(!valid())return
    const chunk=mapRows.slice(i,i+4)
    const profiles=Object.fromEntries(chunk.map(map=>[map.key,AutoMods.resolve(map,enabledMods,modOptions)]))
    const data=await get(url(mapSong,'modStars?profiles='+encodeURIComponent(JSON.stringify(profiles))))
    if(!valid())return
    if(!data.stars)throw Error()
    for(const map of chunk)results.push({map,stars:data.stars[map.key]})
   }
   if(results.some(row=>Number.isFinite(row.stars)))drawMaps(results,'Mod 星级 ↑')
   else throw Error()
  }catch{if(valid())drawMaps(base,'原始星级 ↑ · 暂无 Mod 星级，仍可播放')}
 },200)
}
$('auto').onclick=async()=>{
 const song=current,request=++mapRequest
 mapSong=song;mapRows=[];refreshRatings()
 $('ratingNote').textContent='';$('maps').textContent='正在加载难度…';picker.showModal()
 try{
  const data=await get(url(song,'list'))
  if(request!==mapRequest||current!==song||!picker.open)return
  mapRows=data.maps||[]
  if(mapRows.length)refreshRatings()
  else $('maps').textContent='没有可用的 Standard 难度'
 }catch(e){if(request===mapRequest)$('maps').textContent=e.message}
}
async function auto(song,key,map){
 const active=[...enabledMods]
 const selection=map&&active.length?AutoMods.resolve(map,enabledMods,modOptions):null
 picker.close()
 const token=enter('Auto');loading=true;wake()
 autoRate=selection?.mods.rate||1
 const audio=ctx=new AudioContext({latencyHint:'interactive'})
 audio.resume().catch(()=>{})
 Phone.command('buffer')
 $('mode').textContent='正在加载谱面…'
 
 try{
  const data=await get(url(song,'play?key='+encodeURIComponent(key)))
  if(epoch!==token)return
  if(data.error)throw Error(data.error)
  if(selection)Object.assign(data,selection)
  data.cursorSize=options.cursor/100
  data.mobileTrail=true
  const bg=data.background||{}
  if(!options.story)delete bg.sb
  if(!options.video)delete bg.video
  const {events,items}=AutoRender.prepare(data),paint=AutoRender.scene($('objects'),data,items)
  const sounds=new Map()
  // Decode once, then schedule the track and its hits on one output sample clock.
  // Long or unsupported tracks retain the streaming player.
  const loadMusic=async()=>{
   if(!song.duration||song.duration>720)return null
   try{
    const r=await fetch(url(song,'audio?auto=1'))
    if(!r.ok||token!==epoch)return null
    const bytes=await r.arrayBuffer()
    if(token!==epoch)return null
    return await audio.decodeAudioData(bytes)
   }catch{return null}
  }
  const [music]=await Promise.all([loadMusic(),prepareVisual(bg,token),Promise.all(Object.entries(data.samples).map(async([name,raw])=>{
   try{sounds.set(name,await audio.decodeAudioData(Uint8Array.from(atob(raw),c=>c.charCodeAt(0)).buffer))}catch{}
  }))])
  if(epoch!==token)return
  const previousGeneration=clock[7]??-1
  let cursor=0,reset=true,source=null,origin=null,enabled=false
  const pending=new Map()
  let transition=null,sourceStart=null
  // Include a hit exactly on the new boundary, even for fractional slider ticks.
  function firstHit(media){
   const boundary=media+autoOffset
   let lo=0,hi=events.length
   while(lo<hi){
    const mid=(lo+hi)>>>1
    if(events[mid].t<boundary)lo=mid+1
    else hi=mid
   }
   return lo
  }
  function outputTime(){
   const ts=audio.getOutputTimestamp?.()
   const estimate=ts?.performanceTime>0?ts.contextTime+(performance.now()-ts.performanceTime)/1000:NaN
   return estimate>=audio.currentTime-.35&&estimate<=audio.currentTime?estimate:
    audio.currentTime-(audio.outputLatency||audio.baseLatency||0)
  }
  function nativeTime(){
   return (clock[1]||0)+(clock[3]?Math.min(150,Math.max(0,performance.now()-stamp))*rate():0)
  }
  // The output device is still playing the previous rate until the change reaches it.
  function timeline(t){
   if(transition&&t<transition.at)return (t-transition.origin)*1000*transition.rate
   return (t-origin)*1000*rate()
  }
  mixClock=()=>origin===null?null:timeline(outputTime())
  changeRate=(before,after)=>{
   const now=audio.currentTime
   if(source){
    const at=Math.max(now,sourceStart.when)
    transition={origin,rate:before,at}
    origin=at-(at-origin)*before/after
    source.playbackRate.setValueAtTime(after,now)
   }
   // Preserve playing tails. Requeue future hits against the new music clock.
   for(const [node,start] of pending){
    if(start>now){node.stop();node.disconnect();pending.delete(node)}
   }
   const media=source?timeline(now):nativeTime()+(now-outputTime())*1000*after
   cursor=source&&now<sourceStart.when
    ?firstHit(sourceStart.media)
    :AutoRender.upper(events,media+autoOffset)
   reset=false;lastTime=(mixClock()??nativeTime())+autoOffset
   schedule()
  }
  resetHits=()=>{
   if(source){source.onended=null;source.stop();source.disconnect();source=null}
   origin=transition=sourceStart=null
   for(const node of pending.keys()){node.stop();node.disconnect()}
   pending.clear();reset=true
  }
  function useMixer(on){
   if(enabled===on)return
   enabled=on
   Phone.mix?.(on,clock[7])
  }
  function schedule(){
   if(token!==epoch||!clock[3]||document.hidden||clock[0]!==song.id||clock[7]===previousGeneration)return
   if(audio.state!=='running'){useMixer(false);return}
   const now=audio.currentTime,heard=outputTime(),media=nativeTime()
   if(music&&!source&&media<music.duration*1000){
    // Native MediaSession owns transport/lock-screen controls. Only one path is audible.
    const when=now+.018
    const at=Math.min(music.duration,media/1000)
    source=audio.createBufferSource()
    source.buffer=music;source.connect(audio.destination)
    source.playbackRate.value=rate()
    origin=when-at/rate()
    sourceStart={when,media}
    source.start(when,at)
    // The output timestamp still describes the old audio queue. Schedule only
    // from the new music buffer offset, never from the earlier display clock.
    cursor=firstHit(media)
    reset=false
    useMixer(true)
   }
   const scale=1000*rate()
   const anchor=origin??(heard-media/scale)
   const t=(source?timeline(heard):media)+autoOffset
   // Only streaming playback needs to infer seeks from the native clock.
   // Decoded playback resets explicitly; output jitter must not replay queued hits.
   if(!source&&(reset||t<lastTime-40||t-lastTime>250)){
    cursor=firstHit(media);reset=false
   }
   lastTime=t
   const horizon=(now+.120-anchor)*scale+autoOffset
   while(cursor<events.length&&events[cursor].t<=horizon){
    const event=events[cursor++]
    if(event.t<t-45)continue
    const when=anchor+(event.t-autoOffset)/scale
    for(const name of event.files){
     const buffer=sounds.get(name)
     if(!buffer||!options.hit)continue
     const node=audio.createBufferSource(),gain=audio.createGain()
     node.buffer=buffer;gain.gain.value=event.volume*options.hit/10000
     node.connect(gain);gain.connect(audio.destination)
     pending.set(node,Math.max(now,when));node.onended=()=>pending.delete(node)
     node.start(Math.max(now,when))
    }
   }
  }
  const timer=setInterval(schedule,20)
  const visibility=()=>{
   resetHits()
   if(document.hidden)useMixer(false)
   else{
    if(clock[0]===song.id)Phone.restoreRate(autoRate,clock[7])
    audio.resume().then(schedule).catch(()=>useMixer(false))
   }
  }
  const contextState=()=>{if(audio.state!=='running'){resetHits();useMixer(false)}}
  document.addEventListener('visibilitychange',visibility)
  audio.onstatechange=contextState
  stopHits=()=>{
   clearInterval(timer);document.removeEventListener('visibilitychange',visibility)
   audio.onstatechange=null;resetHits();useMixer(false)
  }
  render=t=>paint(clock[7]===previousGeneration?0:t,rate())
  $('mode').textContent='Auto · '+data.name+(active.length?' · '+active.join(' + '):'')+(music?'':' · 流式')
  loading=false
  clock[1]=0;clock[3]=false
  enabled=!!music&&audio.state==='running'
  select(song,enabled,autoRate)
  visual(bg,token)
  wake()
 }catch(e){if(epoch===token){exit();toast(e.message)}}
}
