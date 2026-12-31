// Run against a built site (SITE for comparison) or an isolated Android test WebView (PORT).
const {start,current,out}=require('./paired-ink.cjs')
const {chromium}=require('playwright')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const gif=require(path.resolve(process.env.LEG||'../atlas-legacy','tests/jitter/gif-fixture.cjs')).gif(640,384).toString('base64')
async function test(data){
 const pause=n=>new Promise(r=>setTimeout(r,n)),q=s=>document.querySelector(s),busy=()=>!!q('#desk[aria-busy=true]')
 const until=async(fn,msg)=>{
  for(let i=0;i<1800;i++){if(fn())return;if(q('#panel[open]')?.innerText.includes('Action could not finish'))break;await pause(8)}
  throw Error(msg+' '+document.body.innerText.slice(0,300))
 }
 const act=async(a,id)=>{
  await until(()=>!busy(),'locked')
  const s=(q('#panel[open]')?'#panel ':'')+'[data-do='+a+']'+(id?'[data-id="'+id+'"]':'')
  await until(()=>q(s),s);q(s).click();await pause(32);await until(()=>!busy(),s)
 }
 const {Editor}=await import(location.origin+'/L5/desk/editor.js')
 const {CanvasStore}=await import(location.origin+'/L5/canvas-store.js')
 const {StorageClient}=await import(location.origin+'/L5/storage-client.js')
 const {Objects}=await import(location.origin+'/L5/desk/objects.js')
 const {Shelf}=await import(location.origin+'/L4/library/catalog.js')
 const orig=Editor.prototype.sheet,bitmap=window.createImageBitmap
 let ed,stats={},delay=false
 Editor.prototype.sheet=function(...args){ed=this;return orig.apply(this,args)}
 const instrument=(type,key,name,filter=()=>true)=>{
  const orig=type[key]
  type[key]=async function(...args){
   if(!filter(...args))return orig.apply(this,args)
   const t=performance.now(),result=await orig.apply(this,args)
   stats[name]=Math.round((stats[name]||0)+performance.now()-t)
   return result
  }
 }
 instrument(CanvasStore.prototype,'replay','replayMs',(_,count)=>count>0)
 instrument(StorageClient.prototype,'send','openMs',j=>j.kind==='open')
 instrument(Objects.prototype,'loaded','settleMs')
 instrument(Shelf.prototype,'save','saveMs')
 const seen=()=>document.querySelectorAll('.animated[src]').length
 const ready=()=>!q('#panel[open]')&&!busy()&&ed?.view?.root?.isConnected&&q('.studio.editor-ready .paper')&&!q('#app.opening-page')
 const testName='Switch '+Date.now()
 if(q('.editor-ready'))await act('go','library')
 await act('new');await act('create','Canvas');q('#panel .primary').click()
 await until(ready,'creation')
 ed.lib.current().d.title=testName
 for(let i=0;i<2;i++){
  const transfer=new DataTransfer()
  transfer.items.add(new File([Uint8Array.from(atob(data.gif),c=>c.charCodeAt(0))],'test.gif',{type:'image/gif'}))
  document.dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,cancelable:true}))
  await until(()=>seen()===i+1,'GIF paste');await pause(90)
 }
 async function seed(){
  const view=ed.view
  for(let i=0;i<120;i++){
   const y=250+i*3
   view.insert([{x:300,y},{x:400,y:y+1},{x:500,y}])
   if(i%10===9){await view.writer.flush('switch');await until(()=>!view.ink.depth,'seed')}
  }
  await ed.flush()
 }
 q('.dock [data-tool=brush]').click()
 await seed()
 await act('pageAdd')
 await seed()
 await act('prev')
 await act('go','library')
 // Force the first open to have no process-local ink or media. The last
 // reopen below exercises the Library return path with no forced eviction.
 ed.cache.close()
 const rows=[]
 let uiGifUrls=0
 const register=URL.createObjectURL
 URL.createObjectURL=function(blob){if(blob.type==='image/gif')uiGifUrls++;return register.call(this,blob)}
 const turn=async (mode,name)=>{
  const before=ed.view
  const btn=name==='open'?q('.names[aria-label="'+testName+'"]'):q('.pageBar [data-do='+name+']')
  stats={};const t=performance.now()
  btn.click()
  await until(()=>ed.view!==before&&ready(),name)
  const ms=Math.round(performance.now()-t)
  const view=ed.view,rev=view.writer.header.rev
  if(view.root.classList.contains('selecting'))q('.dock [data-tool=brush]').click()
  const el=view.root.querySelector('.lui-ink')
  for(const [i,type] of ['pointerdown','pointermove','pointerup'].entries()){
   el.dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,pointerType:'pen',pointerId:10,clientX:innerWidth*.4+i*10,clientY:innerHeight*.58,buttons:i===2?0:1,pressure:.5}))
   await pause(5)
  }
  await until(()=>view.writer.header.rev===rev+1,'first stroke')
  rows.push({mode,name,ms,inkMs:Math.round(performance.now()-t),...stats,rev,decoded})
  if(delay)finishDecode()
  if(name!=='next')await until(()=>seen()===2,'animation')
  await pause(120)
 }
 let decoded=false
 let finishDecode
 const waitForPen=new Promise(ok=>{finishDecode=ok})
 const forced=[]
 window.createImageBitmap=async function(blob,...rest){
  if(delay&&blob?.type==='image/gif'){
   forced.push(1)
   await Promise.race([waitForPen,pause(3500)])
   decoded=true
  }
  return bitmap.call(this,blob,...rest)
 }
 delay=true;await turn('held GIF','open');delay=false
 for(const mode of ['single','continuous']){
  if(mode==='continuous'){await act('go','pages');await act('go','long');await pause(250)}
  for(let i=0;i<6;i++)await turn(mode,i%2?'prev':'next')
 }
 const v=ed.view
 await v.writer.flush('switch')
 const count=async()=> (await v.ink.send({kind:'stats'})).count
 const before=await count()
 v.history('undo');await until(()=>!v.ink.depth,'undo');await pause(100)
 const undo=await count()
 v.history('redo');await pause(100)
 const redo=await count()
 await ed.flush()
 const revisions=ed.lib.current().d.pages.map(p=>p.id)
 await act('go','library')
 await turn('single','open')
 const reopened=(await ed.view.ink.send({kind:'stats'})).count
 const result={rows,before,undo,redo,reopened,pages:revisions.length,forced:forced.length}
 if(!data.baseline){
  // Interpose another writer's fence. Pixels alone must not let us skip replay.
  await act('next');await act('prev')
  const id=revisions[1]
  if(!ed.cache.slots.get(ed.lib.current().d.pages[1])?.ink?.resume)throw Error('missing parked ticket')
  await ed.lib.db.transaction(['heads'],async tx=>{
   const h=await tx.get('heads',id)
   await tx.set('heads',id,{...h,fence:h.fence+1})
  })
  stats={}
  const old=ed.view,remount=ed.remount.bind(ed)
  let resume
  ed.remount=async(...args)=>{await new Promise(done=>{resume=done});return remount(...args)}
  q('.pageBar [data-do=next]').click()
  await until(()=>!!resume,'hold page change')
  const app=q('#app')
  for(const end of ['pointercancel','pointerup']){
   for(const [i,type] of ['pointerdown','pointermove',end].entries()){
    app.dispatchEvent(new PointerEvent(type,{bubbles:true,isPrimary:true,pointerType:'pen',pointerId:19,clientX:innerWidth*.4+i*15,clientY:innerHeight*.62,buttons:i===2?0:1,pressure:.45}))
   }
  }
  resume()
  await until(()=>ed.view!==old&&ready(),'resume')
  await ed.flush()
  result.fallbackReplay='replayMs' in stats
  result.early=(await ed.view.ink.send({kind:'stats'})).count
  await until(()=>!q('.loading-ink'),'backdrop release')
  result.leak=!!q('[data-layer=live-turn]')
 }
 URL.createObjectURL=register
 result.uiGifUrls=uiGifUrls
 return result
}
const input={gif,baseline:!!process.env.SITE}
async function webview(port){
 const [tab]=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()
 assert.equal(new URL(tab.url).host,'prometheus.lecture.local')
 const ws=new WebSocket(tab.webSocketDebuggerUrl)
 return new Promise((ok,no)=>{
  ws.onopen=()=>ws.send(JSON.stringify({id:1,method:'Runtime.evaluate',params:{expression:'('+test.toString()+')('+JSON.stringify(input)+')',returnByValue:true,awaitPromise:true,userGesture:true}}))
  ws.onerror=no
  ws.onmessage=e=>{const r=JSON.parse(e.data);if(r.id===1){
   ws.close()
   if(!r.result?.exceptionDetails&&r.result?.result?.value?.rows)ok(r.result.result.value)
   else no(Error(r.result?.exceptionDetails?.exception?.description||JSON.stringify(r)))
  }}
 })
}
async function main(){
 const port=process.env.PORT
 const browser=port?null:await chromium.launch({channel:process.env.CHANNEL||'msedge'})
 try{
  const p=await browser?.newPage({viewport:{width:1280,height:800}})
  if(p)await p.goto(await start(current))
  const result=p?await p.evaluate(test,input):await webview(port)
  console.table(result.rows)
  console.log(result.before,result.undo,result.redo,result.reopened)
  fs.mkdirSync(out,{recursive:true})
  fs.writeFileSync(path.join(out,'instant-'+(port?'android':'edge')+(process.env.SITE?'-base':'')+'.json'),JSON.stringify(result,null,2))
  assert.equal(result.before,127);assert.equal(result.undo,126);assert.equal(result.redo,127);assert.equal(result.reopened,128)
  if(!process.env.SITE){
   assert(result.fallbackReplay);assert.equal(result.early,127);assert(!result.leak)
   assert.equal(result.forced,2);assert.equal(result.uiGifUrls,0)
   assert(!result.rows[0].decoded,'input was blocked behind GIF decode')
   for(const r of result.rows.slice(2))assert.equal(r.replayMs,undefined,'warm page replayed')
  }
 }finally{await browser?.close();current.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
