import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
const spec=JSON.parse(fs.readFileSync(new URL('./clock-protocol.json',import.meta.url),'utf8'))
const dir=process.env.ATLAS_FIXTURES
const read=p=>JSON.parse(fs.readFileSync(p))
const digest=a=>createHash('sha256').update(JSON.stringify(a)).digest('hex')
export async function prepare(browser,origin,key,clock=spec){
 const page=await browser.newPage({viewport:{width:1280,height:720},deviceScaleFactor:1})
 assert.deepEqual(clock,spec)
 const hz=clock.nominalHz
 await page.route('**/start.mjs',route=>route.fulfill({contentType:'text/javascript',body:'// Controller booted explicitly by test adapter.'}))
 if(key==='T1-main'){
  // Test-only observer over the real worker. Hash every visible source and cut, in order.
  await page.route('**/worker.mjs',async route=>{
   const source=fs.readFileSync('build/site/worker.mjs','utf8')
   const code=source.replace('\nserve(','\nconst readScene=serve(')+'\n;('+observe.toString()+')(readScene)'
   await route.fulfill({contentType:'text/javascript',headers:{'Cross-Origin-Embedder-Policy':'require-corp','Cross-Origin-Opener-Policy':'same-origin'},body:code})
  })
 }
 await page.goto(origin+'/index.html')
 page.on('pageerror',e=>console.error('init',e.stack?.slice(0,500)))
 const state=await page.evaluate(seed,{key,hz})
 return {page,state}
}
function observe(readScene){
 const dispatch=self.onmessage
 let saved
 function snapshot(){
   const scene=readScene(),sequence=[]
   for(let z=0;z<scene.nextZ;z++){
     const shape=scene.get('ink-'+z)
     if(!shape)continue
     sequence.push([shape.source.id,shape.source.z,shape.source.count,shape.source.start,shape.source.style,shape.cuts,shape.bounds])
   }
   const encoded=new TextEncoder().encode(JSON.stringify(sequence))
   return crypto.subtle.digest('SHA-256',encoded).then(a=>Array.from(new Uint8Array(a),b=>b.toString(16).padStart(2,'0')).join(''))
 }
 const send=self.postMessage.bind(self)
 self.onmessage=async e=>{
   if(e.data.job.kind==='erase')saved=snapshot()
   await dispatch(e)
 }
 self.postMessage=(msg,transfer)=>{
   if(msg.value.inverted===true){
     Promise.all([saved,snapshot()]).then(([before,after])=>{
       msg.value.hashes={before,after};send(msg,transfer)
     })
   }else send(msg,transfer)
 }
}
async function seed({key,hz}){
 const {mount}=await import('/L5/view.js')
 const {LiveInk,InkPool}=await import('/L3/ink.js')
 const {paint}=await import('/L3/paint.js')
 const load=name=>fetch('/fixture/'+name).then(r=>r.json())
 const meta=await load(key+'.json'),content=await load(meta.content),protocol=await load('protocol.json')
 const state={canvasRecords:0,media:0,pdfAnnotations:0,cards:0,links:0}
 const assets=[],results=[],errors=[],events=[],allocations=[]
 const kinds=['ball','fountain','pencil','brush','marker']
 const capacity=40000,block=1024,pages=[]
 // Allocate new pages only when the previous page fills. All time fields retain Float64 precision.
 function makePage(){
  return {time:new Float64Array(block),tick:new Float64Array(block),frameId:new Uint32Array(block),
   dt:new Float64Array(block),leases:new Uint16Array(block),throttle:new Float64Array(block),pause:new Float64Array(block),
   state:new Uint8Array(block),reason:new Uint8Array(block),late:new Uint8Array(block),elapsed:new Float64Array(block)}
 }
 const states=['normal','soft','hard','recover'],reasons=['none','soft-cpu','soft-gpu','cpu-budget','frame-deadline','missed-present']
 let index=0
 let extraTick=()=>{}
 const sample=(time,tick,s,elapsed)=>{
  extraTick(time)
  if(index===capacity)throw Error('Policy capacity')
  const i=index%block,slot=Math.floor(index++/block)
  const p=pages[slot]??=makePage()
  p.time[i]=time;p.tick[i]=tick;p.frameId[i]=s.frameId;p.dt[i]=s.callbackIntervalMs;p.leases[i]=s.activeLeaseCount
  p.throttle[i]=s.throttleMs;p.pause[i]=s.pauseMs;p.state[i]=states.indexOf(s.policyState);p.reason[i]=reasons.indexOf(s.overrunReason)
  p.late[i]=+s.callbackLate;p.elapsed[i]=elapsed
  if(p.frameId[i]!==s.frameId||p.leases[i]!==s.activeLeaseCount||states[p.state[i]]!==s.policyState||
    reasons[p.reason[i]]!==s.overrunReason||!!p.late[i]!==s.callbackLate)throw Error('Policy field overflow')
 }
 const record=e=>{
  if(allocations.length>=250000)throw Error('Allocation trace capacity')
  allocations.push(e)
 }
 async function initialize({ink,surfaces,under,v}){
  if(!meta.files['dense.json'])return 0
  const dense=await load('dense.json'),pool=new InkPool(v['runtime.limits.maxCacheBytes'])
  let z=0,batch=[]
  for(const [tool,pts] of dense){
   const line=new LiveInk(pool,v,{min:0,max:1},()=>performance.now())
   pts.forEach(([x,y,p,tx,ty],k)=>line.real({x:x/1024,y:y/1024,pressure:p/65535,tiltX:tx/1000,tiltY:ty/1000,time:k*1000/meta.sampleHz}))
   const stroke=line.finish('ink-'+z,z,{tool:kinds[tool],width:[2,5,2,8,12][tool],color:protocol.palette[tool],seed:z,opacity:tool===4?.32:1})
   batch.push(stroke);z++
   if(batch.length===128||z===dense.length){
     await ink.send({kind:'seed',batch},[],batch.length*128*24)
     batch=[]
   }
  }
  const info=await ink.send({kind:'stats'})
  if(info.count!==dense.length)throw Error('Seed count')
  state.canvasRecords=info.count
  await surfaces.tiles(under,{lo:0,hi:z,marker:true})
  const still=async(i,motion)=>{
    const name=(motion?'motion'+i:'image'+(i-6))+(motion?'.gif':'.png')
    const left=(i%3*1060+210)*1920/4096,top=(Math.floor(i/3)*960+160)*1080/4096
    const box={left,top,right:left+720*1920/4096,bottom:top+820*1080/4096}
    const data=await fetch('/fixture/'+name).then(r=>r.arrayBuffer())
    const result=await surfaces.image({id:name,data,mime:motion?'image/gif':'image/png',width:motion?320:4096,height:motion?240:3072,box},motion&&i<4)
    results.push(result)
    state.media++;state.canvasRecords++
  }
  let lo=0
  const stops=content.gifAfter||[]
  for(let i=0;i<=stops.length;i++){
   const hi=stops[i]??z
   // Non-animated posters are ordered between the adjacent static spans.
   if(hi>lo){
    const layer=surfaces.layer('ink-'+i)
    await surfaces.tiles(layer,{lo,hi,marker:false})
   }
   if(i<stops.length)await still(i,true)
   lo=hi
  }
  if(meta.id==='T2'){
   for(let i=6;i<10;i++)await still(i,false)
   const labels=surfaces.layer('labels'),c=labels.c
   const draw=(s,j)=>{
    c.fillStyle=protocol.palette[0]
    c.font=j<32?'italic 18px Georgia':'16px system-ui'
    c.fillText(s,(j%8*470+80)*1920/4096,(Math.floor(j/8)*310+140)*1080/4096,200)
    state.canvasRecords++
   }
   content.equations.forEach((s,i)=>draw(s.replace(/\^(\d+)/,(_,n)=>[...n].map(d=>'⁰¹²³⁴⁵⁶⁷⁸⁹'[d]).join('')),i))
   content.text.forEach((s,i)=>draw(s,i+32))
  }
  return z
 }
 const view=await mount(document,window,{address:{workspace:'replay',doc:key},refresh:hz,sample,record,initialize,
   fail:e=>{errors.push(String(e));console.error(e)},event:(kind,r)=>events.push({kind,...r})})
 const stats=await view.ink.send({kind:'stats'}),initial=view.metrics()
 const now=()=>performance.now(),v=view.snapshot.effective
 const fail=e=>{errors.push(String(e));console.error(e)}
 const writer=view.writer,ch=writer.channel
 const wal=[],when=new Map(),batches=[]
 if(meta.id==='T5'){
   // Timestamp the existing send callback without changing the journal's clock,
   // deadlines, batch order, promises or ACKs. No timers or storage writes.
   const journal=writer.journal,send=journal.send
   if(typeof send!=='function')throw Error('Missing dispatch boundary')
   journal.send=function(rows,cause){
     const issued=now(),firstDirty=this.first
     if(batches.length>=meta.commits||!Number.isFinite(firstDirty)||!rows.length)throw Error('Unobservable dispatch')
     batches.push({firstDirty,issued,cause,firstOp:rows[0].opId,count:rows.length})
     return send.call(this,rows,cause)
   }
 }
 writer.observation=(id,method,rev)=>{
   const t=now()
   if(method==='dispatch'){when.set(id,t);return}
   wal.push({id,rev,dispatch:when.get(id),ack:t})
 }
 let screen='canvas',pdf,board,html,previews,restores=0,peakDepth=0,turns=0,checks=0
 if(meta.id==='T3'){
   const {PdfModule}=await import('/L4/pdf/pdf.js')
   const {PdfPanel}=await import('/L5/pdf-panel.js')
   const {openPdf}=await import('/pdf-port.mjs')
   const source=await openPdf(new Uint8Array(await (await fetch('/fixture/slides.pdf')).arrayBuffer()))
   const core=new PdfModule(source,()=>document.createElement('canvas'),v,now)
   const items=await load('annotations.json')
   for(let i=0;i<items.length;i++){
     const [tool,pts]=items[i]
     core.annotate(1+Math.floor(i/64),{marker:tool===4,width:(tool===4?10:2)/612,points:pts.map(([x,y])=>({x:x/1024/1920,y:y/1024/1080}))})
     state.pdfAnnotations++
   }
   pdf=new PdfPanel(core,document,innerWidth,innerHeight,devicePixelRatio,v,now,fail,(page,mark)=>writer.record('pdf',undefined,undefined,JSON.stringify({page,mark})))
   document.querySelector('#app').append(pdf.root)
   view.root.style.display='none';screen='pdf'
   await pdf.show(1)
   extraTick=t=>pdf.tick(t)
 }
 if(meta.id==='T4'){
   const {BoardPanel}=await import('/L5/board-panel.js')
   const {HtmlModule}=await import('/L4/html/html.js')
   const {NoteModule}=await import('/L4/note/note.js')
   const {openPdf}=await import('/pdf-port.mjs')
   const {PdfModule}=await import('/L4/pdf/pdf.js')
   const cards=content.cards.map(([id,kind,x,y])=>({id:'n'+id,kind,x,y,width:230,height:150,target:kind}))
   const links=content.links.map(arr=>arr.map(i=>'n'+i))
   view.surfaces.focus(null)
   for(const name of [content.direct,content.ref[1]]){
     const data=await (await fetch('/fixture/'+name)).arrayBuffer()
     await view.surfaces.image({id:name,data,mime:'image/gif',width:320,height:240,box:{left:220,top:120,right:540,bottom:360}},true)
     state.media++
   }
   const direct=content.direct,ref=content.ref[1]
   cards.push({id:'direct',target:direct,kind:'gif',x:10,y:380,width:144,height:105})
   state.cards=cards.length;state.links=links.length;state.canvasRecords=1
   const nav={open:async(kind,id)=>{route('enter',kind==='canvas'?0:3)},back:async()=>route('back')}
   board=new BoardPanel(document,innerWidth,innerHeight,v,now,view.surfaces,nav)
   html=new HtmlModule(document,v)
   const note=new NoteModule('note',v,{submit:()=>{}},now)
   note.update({offset:0,length:0,text:'สวัสดี 中文'})
   const doc=new PdfModule(await openPdf(new Uint8Array(await (await fetch('/fixture/slides.pdf')).arrayBuffer())),()=>document.createElement('canvas'),v,now)
   const thumbnail=await doc.thumbnail(1,200)
   board.graph.poster('pdf',1,thumbnail.toDataURL())
   await doc.close()
   const poster=await createImageBitmap(await (await fetch('/fixture/'+ref)).blob())
   const target=view.surfaces.plane(ref)
   target.getContext('2d').drawImage(poster,0,0);poster.close()
   board.graph.poster('canvas',1,target.toDataURL())
   board.graph.register({id:'board',cards,links,direct})
   board.graph.register({id:'child',cards:cards.slice(0,3),links:[]})
   board.graph.register({id:'leaf',cards:cards.slice(0,1),links:[]})
   document.querySelector('#app').append(board.root)
   board.enter('board');view.root.style.display='none';screen='board'
   extraTick=t=>board.tick(t)
 }
 let previous
 function route(op,d){
   if(op==='enter'){
    previous=JSON.stringify(board.graph.state.camera)
    screen=d===0?'canvas':'html'
    board.edit('n'+d,d===0?content.ref[1]:undefined)
    if(d===0){board.root.style.display='none';view.root.style.display=''}
    else board.root.append(html.open('<h1>Atlas</h1><input type="range">',{network:false,active:true,signal:view.scope.signal}))
   }else{
    html.close()
    if(op==='back'){
     board.back()
     if(previous!==JSON.stringify(board.graph.state.camera))throw Error('Camera drift')
     restores++
    }else board.enter(d)
    peakDepth=Math.max(peakDepth,board.graph.depth)
    board.root.style.display='';view.root.style.display='none';screen='board'
   }
 }
 if(meta.id==='T5'){
   const {Previews}=await import('/L5/previews.js')
   previews=new Previews(view.root.querySelector('canvas[data-layer="committed"]'),ch,now,fail)
   extraTick=()=>previews.tick()
 }
 const adapter={
  view:()=>screen,route,
  page(n){turns++;pdf.show(n).catch(fail)},
  preview:(id,version)=>previews.schedule(id,version),
  catalog:async()=>{const list=await ch.send({kind:'catalog'});if(!list.length)throw Error('Empty catalog');checks++},
  ready:()=>!pdf?.pending&&!previews?.depth,
  async inspect(){
    await writer.flush('switch')
    const head=await ch.send({kind:'status'})
    const metrics=view.metrics()
    if(pdf)metrics.commits=pdf.commits
    const saved=writer.saved&&head.rev===wal.length&&new Set(wal.map(x=>x.id)).size===wal.length&&wal.every((entry,i)=>entry.rev===i+1&&entry.ack>=entry.dispatch)
    const extra={wal,saved,revision:head.rev,peakDOM:board?.peakDOM,restores,peakDepth,route:board?.graph.state,turns,checks,posters:previews?.writes,
     tilePeak:pdf?.pdf.peak,tiles:pdf?.pdf.rendered,evictions:pdf?.pdf.evictions,shown:pdf?.shown,finalPage:pdf?.pdf.current}
    if(meta.id==='T5'){
      // Keep queue dispatch, first worker handoff and all per-operation ACKs distinct.
      let index=0
      const flushes=batches.map(b=>{
        const first=wal[index]
        if(first.id!==b.firstOp)throw Error('Wrong batch order')
        index+=b.count
        return {...b,dispatch:first.dispatch,dirtyToDispatchMs:first.dispatch-b.firstDirty,
          dirtyToIssueMs:b.issued-b.firstDirty}
      })
      if(index!==wal.length)throw Error('Incomplete T5 observation')
      extra.persistence={flushes,journalMaxWaitMs:v['storage.persistence.journalMaxWaitMs'],
        dispatchToAckMs:wal.map(x=>x.ack-x.dispatch),
        consecutiveDispatchGapMs:wal.slice(1).map((x,i)=>x.dispatch-wal[i].dispatch)}
    }
    return {metrics,extra}
  },
  async release(){extraTick=()=>{};html?.close();board?.close();await pdf?.close();previews?.close()}
 }

 globalThis.__atlasTest={...adapter,object:view,results,index:()=>index,errors,events,stats,initial,allocations,
  collect(){
   const rows=[]
   for(let i=0;i<index;i++){
    const j=i%block,p=pages[Math.floor(i/block)]
    const time=p.time[j],tick=p.tick[j],frameId=p.frameId[j],callbackIntervalMs=p.dt[j],activeLeaseCount=p.leases[j]
    const throttleMs=p.throttle[j],pauseMs=p.pause[j],policyState=states[p.state[j]],overrunReason=reasons[p.reason[j]]
    rows.push({time,tick,frameId,epoch:1,segmentId:0,frameSource:'callbackProxy',refreshHz:hz,eligibility:'active',
      mainCpuMs:null,hotCpuMs:null,presentIntervalMs:null,callbackIntervalMs,activeLeaseCount,throttleMs,pauseMs,
      policyState,overrunReason,callbackLate:!!p.late[j],hotElapsedMs:p.elapsed[j]})
   }
   return rows
  }}
 return state
}
export async function enter(page,key){
 await page.locator(key.startsWith('T3')?'.atlas-pdf-ink':key.startsWith('T4')?'.lb-viewport':'.lui-ink').waitFor()
 const issues=await page.evaluate(()=>__atlasTest.errors)
 assert.deepEqual(issues,[])
}
export function align(raw,log){
 // Same rAF timeline. Identify the full 481-entry calibration prefix before taking
 // exactly the callbacks measured by the unmodified probe.
 const n=raw.calibration.length,total=raw.frames.length
 let best=null,score=Infinity
 for(let start=0;start+n+total<=log.length;start++){
   let err=0
   for(let i=0;i<n;i++){
    err=Math.max(err,Math.abs((log[start+i].tick-log[start].tick)-raw.calibration[i]))
    if(err>1e-4)break
   }
   if(err>1e-4)continue
   const base=log[start+n-1].time
   const residual=raw.frames.reduce((sum,f,i)=>sum+Math.abs(log[start+n+i].time-base-f[0]/1000),0)
   if(residual<score){best=start+n;score=residual}
 }
 assert.ok(best!==null,'No matching calibration')
 const rows=log.slice(best,best+total)
 assert.equal(rows.length,total)
 return {rows,meanErrorMs:score/total,start:best}
}
export async function finish(page,key,out,channel,raw){
 function write(name,data){fs.writeFileSync(path.join(out,channel+'-'+key+'.'+name+'.json'),JSON.stringify(data),{flag:'wx'})}
 await page.waitForFunction(()=>__atlasTest.object.metrics().queue===0&&__atlasTest.ready(),{},{timeout:90000})
 const stats=await page.evaluate(async()=>{
  const t=__atlasTest,o=t.object
  const result=await o.ink.send({kind:'stats'})
  return {errors:t.errors,...await t.inspect(),events:t.events,seedStats:t.stats,finalStats:result,assets:t.results}
 })
 write('view',stats)
 const log=await page.evaluate(()=>__atlasTest.collect())
 const {rows,meanErrorMs,start}=align(raw,log)
 write('alignment',{start,meanErrorMs})
 write('policy',rows)
 if(key.startsWith('T2')){
  const ledger=await page.evaluate(()=>({events:__atlasTest.allocations,peak:__atlasTest.object.ledger.peak}))
  write('alloc',ledger)
 }
 await page.evaluate(()=>__atlasTest.release())
 const end=await page.evaluate(()=>{const o=__atlasTest.object;o.close();return {depth:o.ink.depth+o.media.depth,remaining:o.ledger.total,resources:o.scope.count}})
 write('closed',end)
}
