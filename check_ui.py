"""Offline WebView UI check with synthetic data, no VPN or PC library required."""
from pathlib import Path
from tempfile import TemporaryDirectory
import asyncio
import json
import time
import urllib.request
import aiohttp
import subprocess
import re

root = Path(__file__).resolve().parent
# Test what Android will actually load. Windows zipfile normalizes backslashes in filename.
from zipfile import ZipFile
import sys
with ZipFile(root/('release/osu-player-release.apk' if '--release' in sys.argv else 'build/debug/osu-player.apk')) as apk:
    entries={e.orig_filename:e for e in apk.infolist()}
    for name in ['index.html','mobile.js','mobile.css','web/storyboard.js','web/auto-mods.js','web/auto-render.js']:
        asset='assets/'+name
        assert asset in entries and apk.read(entries[asset])==(root/asset).read_bytes(),asset
mock = """
window.Phone={libraryOptions:()=>JSON.stringify({autoOffset:15}),host:()=>'',stage:()=>{},select:(rows,i)=>{window.selected=JSON.parse(rows)[i].id},
 preferences:(...args)=>window.prefs=args,command:act=>window.action=act,disconnect:()=>{},connect:()=>{},seek:ms=>window.sought=ms,speed:r=>window.boosted=r,saveOptions:s=>window.saved=JSON.parse(s)}
window.fetch=async path=>({ok:true,json:async()=>path==='/library'?
 Array.from({length:8000},(_,i)=>({id:String(i+1),Title:'Song '+i,Artist:'Artist',hasStandard:true})):
 path.endsWith('list')?{maps:[{name:'Unknown',key:'3'},{name:'Hard',key:'2',stars:6},{name:'Demo',key:'1',stars:2,ar:8,hp:5,od:6,cs:4}]}:path.includes('play?')?
 {name:'Test',objects:[{x:256,y:192,t:1000,end:1000,kind:1,hits:[[100,[]]]}],samples:{},images:{},colours:[],cs:4,ar:8,od:5,cursor:{}}:{}})
"""
check = """
(async()=>{
 const check=(x,msg)=>{if(!x)throw Error(msg)}
 await notice('ok',true)
 check($('space').children.length>2&&$('space').children.length<40,'list')
 check($('list').clientHeight>60&&document.body.scrollWidth<=innerWidth,'layout')
 $('search').value='Song 999';filter()
 $('space').firstChild.click()
 check(window.selected==='1000','search')
 check(autoOffset===15&&$('offset').value==='15','restore calibration')
 $('offset').value=0;$('offset').oninput();$('offset').onchange()
 check(saved.autoOffset===0,'clear calibration')
 sync(['1000',2000,50000,false,false,''])
 await cinema()
 check(mode==='Cinema'&&!stage.hidden&&movie.hidden,'cinema')
 check(getComputedStyle($('bar')).display==='none','cinema timeline')
 const press=x=>({pointerId:1,isPrimary:true,button:0,target:stage,clientX:x,clientY:80})
 function double(x){for(let i=0;i<2;i++){stage.onpointerdown(press(x));stage.onpointerup(press(x))}}
 stage.onpointerdown(press(20));stage.onpointerup(press(20))
 await new Promise(r=>setTimeout(r,345))
 check(window.action==='toggle'&&!$('stagePlay'),'single tap')
 window.action=''
 double(innerWidth*.8);check(window.sought===12000,'forward')
 double(innerWidth*.2);check(window.sought===2000,'back')
 sync(['1000',2000,50000,true,true,'',Date.now(),1,0,1])
 stage.onpointerdown(press(20));await new Promise(r=>setTimeout(r,480))
 check(window.boosted===2&&!window.action,'hold and double taps')
 stage.onpointercancel(press(20));check(window.boosted===1,'release')
 stage.classList.add('quiet')
 back()
 check(getComputedStyle($('bar')).visibility==='visible','controls after cinema')
 await $('auto').onclick()
 check(picker.open&&$('maps').firstChild.textContent.endsWith('Demo')&&$('maps').lastChild.textContent.endsWith('Unknown'),'stars')
 const mod=id=>document.querySelector('[data-mod='+id+']').click()
 mod('EZ');mod('HR');mod('HT');mod('DT');mod('HD');mod('MR')
 const profile=AutoMods.resolve(mapRows[2],enabledMods,modOptions)
 check(!enabledMods.has('EZ')&&!enabledMods.has('HT')&&profile.mods.rate===1.5&&profile.mods.flipX&&profile.mods.flipY&&profile.mods.hidden&&profile.ar===10,'mods')
 $('clearMods').click();check(!enabledMods.size,'reset')
 await auto(current,'1')
 check(getComputedStyle($('bar')).display==='none','auto timeline')
 check(mode==='Auto'&&render,'auto '+$('toast').textContent)
 sync(['1000',1500,50000,false,false,'',Date.now(),1,0])
 $('offset').value=50;$('offset').oninput()
 check(position()===1550,'positive calibration')
 $('offset').value=-30;$('offset').oninput()
 check(position()===1470,'negative calibration')
 $('offset').onchange();check(saved.autoOffset===-30,'persist calibration')
 render(400)
 back()
 check(stage.hidden&&position()===1500,'exit and restore clock')
 // Exercise the real Auto scheduler with a delayed output clock and deterministic transport.
 const original={fetch,AudioContext,setInterval}
 const realNow=performance.now
 let tick,starts=[]
 window.setInterval=(fn,ms,...args)=>ms===20?(tick=fn,0):original.setInterval(fn,ms,...args)
 performance.now=()=>500
 window.AudioContext=class {
  constructor(){this.state='running';this.currentTime=1;this.outputLatency=.1;this.destination={}}
  async resume(){}
  close(){}
  async decodeAudioData(bytes){return bytes.byteLength===8?{duration:60,music:true}:{}}
  createGain(){return {gain:{},connect(){}}}
  createBufferSource(){return {playbackRate:{setValueAtTime(){}},connect(){},disconnect(){},
   start(when,at){this.when=when;this.at=at;starts.push(this)},stop(){this.stopped=true}}}
 }
 window.fetch=async path=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(8),json:async()=>({
  name:'Seek',samples:{pulse:'AA=='},images:{},colours:[],cs:4,ar:8,od:6,cursor:{},
  objects:[960,999.5,1000,1030].map(t=>({x:100,y:100,t,end:t,kind:1,hits:[[100,['pulse']]]}))
 })})
 await auto({...current,duration:60},'seek')
 check(mode==='Auto'&&tick,'scheduler ready')
 let revision=0
 for(const speed of [1,1.5,.75])for(const offset of [0,50,-30]){
  autoOffset=offset
  for(const start of [1001,1000,1020]){
   const transport=playing=>sync(['1000',start-offset,60000,playing,playing,'',0,2,revision,speed])
   revision++;transport(false)
   check(starts.every(n=>n.stopped),'stale audio after pause')
   starts=[];transport(true);tick()
   const [music,...hits]=starts
   check(music?.buffer.music&&Math.abs(music.at*1000-start+offset)<.001,'music anchor')
   const expected=start===1000?[1000,1030]:[1030]
   check(hits.length===expected.length,'extra/missing hits '+speed+'x at '+start+' got '+hits.length)
   hits.forEach((hit,i)=>check(Math.abs(hit.when-music.when-(expected[i]-start)/1000/speed)<1e-6,'hit time'))
   const count=starts.length
   ctx.outputLatency=.19;tick();ctx.outputLatency=.1
   check(starts.length===count,'clock jitter replay')
   // A rate change can arrive while the newly scheduled music is still silent.
   const nextSpeed=speed===1.5 ? .75 : 1.5
   sync(['1000',start-offset,60000,true,true,'',0,2,revision,nextSpeed])
   check(starts.filter(n=>!n.stopped&&!n.buffer.music).length===expected.length,'preroll requeue')
  }
 }
 back();autoOffset=0
 // Streaming has no buffer source. A transport revision still starts a new hit queue.
 starts=[]
 await auto({...current,duration:721},'seek')
 sync(['1000',1001,800000,true,true,'',0,3,0,1])
 tick()
 check(starts.length===1&&!starts[0].buffer.music,'streaming hit boundary')
 sync(['1000',1000,800000,true,true,'',0,3,1,1])
 tick()
 check(starts[0].stopped&&starts.length===3,'streaming backward seek')
 back();performance.now=realNow;Object.assign(window,original)
 $('settingsBtn').click();check(settings.open,'settings')
 $('skip').value='15';$('skip').onchange();check(window.saved.skip===15,'persist')
 back();check(!settings.open,'close settings')
 setupLibrary([{id:'a',setId:123,Creator:'Mapper',Title:'Zoo',Artist:'Alice',duration:30,bpm:160},
  {id:'alt',versionOf:'a',Title:'Zoo',hasMV:true,versions:['Hard'],Source:'Game',Tags:'Jazz',setId:2665984},
  {id:'b',Title:'Alpha',Artist:'Beta',duration:60,bpm:120,hasStandard:true},
  {id:'c',Title:'Zzz',Artist:'Y'}])
 display(byId.get('a'));await $('version').onclick()
 check(versions.open&&$('choices').textContent.includes('#123 · Mapper')&&$('choices').textContent.includes('#2665984'),'version names')
 back()
 $('search').value='2665984 JAZZ game Hard';$('scope').value='mv';filter()
 check(filtered.length===1&&filtered[0].match.id==='alt','variant search')
 $('search').value='';$('scope').value='auto';filter()
 check(filtered.length===1&&filtered[0].id==='b','auto filter')
 hearts.add('c');$('scope').value='liked';filter()
 check(filtered.length===1&&filtered[0].id==='c','liked')
 $('scope').value=''
 for(const [key,order] of Object.entries({'':'abc',Title:'bac',Artist:'abc',romanTitle:'bac',romanArtist:'abc',bpm:'bac',shortest:'abc',longest:'bac'})){
  $('sort').value=key;filter()
  check(filtered.map(s=>s.id).join('')===order,'sort '+key)
 }
 $('scopeBtn').click();check(menu.open,'filter dialog');back()
 $('sortBtn').click();check(menu.open,'sort dialog');back()
 $('speed').value=125;$('speed').onchange();$('tone').value=12;$('tone').onchange()
 check(prefs[0]===1.25&&prefs[1]===2,'speed & pitch')
 $('follow').click();check(prefs[1]===1.25,'follow speed')
 $('resetTune').click();check(prefs[1]===1&&prefs[0]===1,'restore')
 $('order').click();$('order').click();check(prefs[2]===2,'shuffle')
 $('random').click();check(selected!=='a','random jump')
 setupLibrary([{id:'x',group:'same',Title:'Suite',versions:['Intro']},{id:'y',group:'same',Title:'Suite',versions:['Outro']}])
 $('sort').value='';filter()
 check(visible.length===1&&filtered.length===2,'group')
 $('space').firstChild.click()
 check(visible.length===3&&$('space').textContent.includes('Outro'),'expand')
 await details(roots[0]);check($('details').open&&$('facts').textContent.includes('Intro'),'details');back()
 editLists(roots[0]);$('newName').value='Local';$('createList').click()
 check(saved.lists[0].ids[0]==='x','local add')
 $('membership').firstChild.click();check(!saved.lists[0].ids.length,'local remove');back()
 window.fetch=async()=>({ok:true,json:async()=>[{name:'Mix',ids:['y','x']}]})
 await refreshLists();$('scope').value='pc:0';filter()
 check(filtered.map(s=>s.id).join('')==='yx','playlist order')
 $('scope').value='';await refreshLists();check(!$('scope').value,'keep all during refresh')
 const requests=[]
 window.fetch=async path=>{requests.push(path);return {ok:true,blob:async()=>new Blob(['test'],{type:'video/mp4'}),text:async()=> 'Sprite,Foreground,Centre,"star.png",320,240\\n F,0,0,3000,1'}}
 await prepareVisual({sb:['/cmd'],base:'/media/a/',video:'/media/video/'},epoch)
 check(requests.includes('/media/a/star.png?warm')&&requests.includes('/media/video/')&&videoURL?.startsWith('blob:'),'precache '+requests)
 const priorSelection=window.selected
 $('scope').value='';filter()
 const hold=$('space').children[1]||$('space').children[0]
 if(hold.classList.contains('group'))hold.click()
 const songButton=$('space').querySelector('.child')
 songButton.onpointerdown({clientX:10,clientY:10})
 $('list').onscroll()
 check(songButton.isConnected,'stable press target')
 await new Promise(r=>setTimeout(r,560))
 check($('details').open&&window.selected===priorSelection,'hold without playback')
 back()
 const oldEpoch=epoch
 exit();await prepareVisual({video:'late'},oldEpoch)
 check(!videoURL&&!requests.includes('late'),'cancelled preload')
 $('story').click();$('video').click();$('cursor').value=145;$('cursor').onchange()
 check(!saved.story&&!saved.video&&saved.cursor===145,'visual options')
 revoked()
 check(!$('login').hidden&&$('home').hidden,'revoked')
 document.title='UI-PASS'
})().catch(e=>document.title='FAIL '+e.message)
"""
html = (root/'assets/index.html').read_text('utf8')
html = re.sub('<meta http-equiv=.*?>','',html)
html = html.replace('<link rel="stylesheet" href="mobile.css">','<style>'+(root/'assets/mobile.css').read_text('utf8')+'</style>')
html = re.sub('<script src="(.*?)"></script>',lambda m:'<script>'+(root/'assets'/m[1]).read_text('utf8')+'</script>',html)
html = html.replace('<body>','<body><script>'+mock+'</script>').replace('</body>','<script>'+check+'</script></body>')

# Some Edge builds exit successfully without returning --dump-dom on Windows.
# Read only the synthetic test page title from a fresh, temporary browser profile.
async def close_browser(addr):
 async with aiohttp.ClientSession() as client:
  async with client.get(addr+'/json/version') as resp:
   url=(await resp.json())['webSocketDebuggerUrl']
  async with client.ws_connect(url) as ws:
   await ws.send_json({'id':1,'method':'Browser.close'})
   await ws.receive()
for size in ('390,844','844,390'):
 with TemporaryDirectory(ignore_cleanup_errors=True) as temp:
  file=Path(temp)/'test.html'
  file.write_text(html,'utf8')
  proc=subprocess.Popen([r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe','--headless','--no-first-run','--no-default-browser-check','--disable-background-networking','--user-data-dir='+temp,'--remote-debugging-port=0','--window-size='+size,file.as_uri()],creationflags=subprocess.CREATE_NO_WINDOW)
  try:
   port=Path(temp)/'DevToolsActivePort'
   for _ in range(60):
    if port.exists():break
    time.sleep(.1)
   addr='http://127.0.0.1:'+port.read_text().splitlines()[0]
   for _ in range(40):
    tabs=json.load(urllib.request.urlopen(addr+'/json/list',timeout=2))
    titles=[t['title'] for t in tabs if t['type']=='page' and t['url']==file.as_uri()]
    if 'UI-PASS' in titles or any(t.startswith('FAIL') for t in titles):break
    time.sleep(.1)
   print(size,titles)
   asyncio.run(close_browser(addr))
   proc.wait(timeout=4)
   assert 'UI-PASS' in titles
  finally:
   if proc.poll() is None:
    proc.terminate()
    proc.wait(timeout=4)
