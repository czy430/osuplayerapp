// All overrides are local to Auto. Keep the source difficulty and media clock intact.
window.AutoMods=(()=>{
 const choices={
  HR:['Hard Rock','增加难度，上下翻转'],EZ:['Easy','降低难度'],
  HD:['Hidden','物件在击打前隐去'],FL:['Flashlight','仅照亮光标周围'],
  MR:['Mirror','镜像物件与滑条'],DT:['Double Time','加速播放'],HT:['Half Time','减速播放']
 }
 const opposite={HR:'EZ',EZ:'HR',DT:'HT',HT:'DT'}
 const labels={cs:'物件大小',ar:'缩圈速度',hp:'掉血速度',od:'判定难度'}
 const defaults=()=>({DT:1.5,HT:.75,axis:'x',follow:false,stats:{}})
 function toggle(enabled,id){
  if(enabled.has(id))enabled.delete(id)
  else{enabled.delete(opposite[id]);enabled.add(id)}
 }
 function resolve(map,enabled,options){
  const has=id=>enabled.has(id),hr=has('HR'),ez=has('EZ')
  const rate=has('DT')?options.DT:has('HT')?options.HT:1
  const mods={rate,follow:rate!==1&&options.follow,hidden:has('HD'),flashlight:has('FL'),
   flipX:has('MR')&&options.axis!=='y',flipY:hr!==(has('MR')&&options.axis!=='x')}
  const stats={}
  for(const key in labels){
   const factor=hr ? (key==='cs'?1.3:1.4) : ez ? .5 : 1
   stats[key]=hr||ez?options.stats[key]??Math.min(10,map[key]*factor):map[key]
  }
  return {...stats,mods}
 }
 function speed(audio,mods){
  audio.preservesPitch=!mods?.follow
  audio.defaultPlaybackRate=mods?.rate??1
  audio.playbackRate=audio.defaultPlaybackRate
 }
 function setup(onChange){
  const enabled=new Set(),controls=$('modSettings'),buttons=new Map()
  let map,options=defaults()
  for(const [id,[name,hint]] of Object.entries(choices)){
   const button=document.createElement('button'),code=document.createElement('b')
   button.title=hint;code.textContent=id;button.append(code,name)
   button.onclick=()=>{
    toggle(enabled,id)
    if(id==='HR'||id==='EZ')options.stats={}
    render()
   }
   $('modChoices').append(button);buttons.set(id,button)
  }
  const value=()=>resolve(map,enabled,options)
  function summary(){
   const {cs,ar,hp,od,mods}=value()
   onChange()
   $('modSummary').textContent=enabled.size?[...enabled].join(' + '):'原始难度'
   $('modHint').textContent='CS '+cs.toFixed(1)+'　AR '+ar.toFixed(1)+'　HP '+hp.toFixed(1)+'　OD '+od.toFixed(1)+
    '　·　'+mods.rate.toFixed(2)+'×　·　300 判定 ±'+((80-6*od)/mods.rate).toFixed(1)+' ms'
  }
  function range(name,min,max,step,current,change){
   const label=document.createElement('label'),input=document.createElement('input'),out=document.createElement('output')
   Object.assign(input,{type:'range',min,max,step,value:current})
   input.setAttribute('aria-label',name)
   const update=n=>out.textContent=n.toFixed(step===.01?2:1)+(step===.01?'×':'')
   input.oninput=()=>{change(+input.value);update(+input.value);summary()}
   update(current);label.append(name,input,out);controls.append(label)
  }
  function optionsRow(name,items,current,change){
   const row=document.createElement('div')
   row.append(name)
   for(const [id,text] of items){
    const button=document.createElement('button')
    button.textContent=text;button.setAttribute('aria-pressed',id===current)
    button.onclick=()=>{change(id);render()}
    row.append(button)
   }
   controls.append(row)
  }
  function render(){
   controls.replaceChildren()
   for(const [id,button] of buttons)button.setAttribute('aria-pressed',enabled.has(id))
   $('modsClear').disabled=!enabled.size
   $('modHint').textContent=$('modSummary').textContent=''
   $('modsReset').hidden=true
   if(!map)return
   const data=value()
   if(enabled.has('HR')||enabled.has('EZ')){
    for(const key in labels)range(key.toUpperCase()+' '+labels[key],0,10,.1,data[key],n=>options.stats[key]=n)
   }
   if(enabled.has('MR'))optionsRow('镜像方向',[['x','左右'],['y','上下'],['xy','双轴']],options.axis,id=>options.axis=id)
   const dt=enabled.has('DT')
   if(dt||enabled.has('HT')){
    range('播放速度',dt?1.01:.5,dt?2:.99,.01,data.mods.rate,n=>options[dt?'DT':'HT']=n)
    optionsRow('音高',[[false,'保持原调'],[true,'随速度变调']],options.follow,id=>options.follow=id)
   }
   $('modsReset').hidden=!controls.childElementCount
   summary()
  }
  $('modsClear').onclick=()=>{enabled.clear();options=defaults();render()}
  $('modsReset').onclick=()=>{options=defaults();render()}
  function select(next){map=next;options.stats={};render()}
  function profiles(maps){
   if(!enabled.size)return null
   // Other rows preview the defaults they will receive on selection.
   const base={...options,stats:{}}
   return Object.fromEntries(maps.map(row=>[row.key,resolve(row,enabled,row===map?options:base)]))
  }
  return {select,value,profiles}
 }
 return {resolve,setup,speed,toggle,defaults}
})()
