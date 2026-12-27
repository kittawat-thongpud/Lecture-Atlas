// Dense headless comparison, isolated fresh contexts only. Fixture from the v0.4.49 test tree.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {chromium}=require('playwright'),{start,old,current,out}=require('./paired-ink.cjs')
const env=process.env,legacy=env.LEG||path.resolve('../atlas-legacy')
const channel=env.CHANNEL||'msedge',strokes=+(env.INK||5000),gifs=+(env.GIFS??8),loops=+(env.LOOPS||1),lines=+(env.LINES||20),frames=+(env.FRAMES||32),batch=+(env.BATCH||8)
const tools=(env.BRUSHES||'brush').split(','),label=env.RUN||'dense'
const {seed}=require(legacy+'/tests/jitter/fixture.cjs'),{addGifs,gif}=require(legacy+'/tests/jitter/gif-fixture.cjs')
const pdf=fs.readFileSync(legacy+'/tests/fixtures/two-pages.pdf').toString('base64')
const media=gif(320,192).toString('base64')
const write=(f,d)=>fs.writeFileSync(path.join(out,f+'.json'),JSON.stringify(d))
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms))
async function setup(p,modern){
 if(!modern){
  await p.evaluate(seed,{pdf,strokes,points:64,dense:true})
  if(gifs)await addGifs(p,gifs)
  return p.evaluate(async()=>{
   const rows=(await lectureCanvasStorage.read()).ink[0][1].filter(x=>!x.object)
   return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(rows))))).join('.')
  })
 }
 return p.evaluate(async({strokes,gifs,media})=>{
  const {Shelf,entry}=await import('/L4/library/catalog.js'),{translate}=await import('/L5/desk/migrate.js')
  const {Wal,key,check}=await import('/L1/storage/wal.js'),{compact}=await import('/L1/storage/recover.js')
  const lib=await Shelf.open()
  if(lib.s.docs.length)throw Error('fresh profile only')
  const d=entry('Canvas','Inked'),page=d.pages[0],store=lib.db,h=await new Wal(store).acquire(page.id)
  const objects=Array.from({length:strokes},(_,i)=>{
   const x=220+i*83%3200,y=350+i*47%3250,points=[]
   for(let j=0;j<64;j++)points.push(x+4*j+Math.sin(i+j*3),Math.round(y+22*Math.sin(j/7+i))+Math.cos(i+j*3),100+(j*3)%140)
   return {tool:['pen','pen','pencil','brush'][i%4],color:'#26498c',width:3,opacity:100,points}
  })
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(objects))))).join('.')
  // Preload validated WAL records in bounded transactions, independent of measured edits.
  for(let start=0;start<strokes;start+=128){
   const rows=translate({objects:objects.slice(start,start+128)},page)
   const records=await Promise.all(rows.map(async ({samples,style},j)=>{
    const i=start+j,opId='fixture-'+i,token={doc:h.doc,opId,generation:i+1,fence:h.fence}
    const data=new Float32Array(samples.flatMap(s=>[s.x,s.y,s.time,s.pressure,s.tiltX,s.tiltY])).buffer
    const ref={...token,slot:'asset',offset:0,ordinal:0,bytes:data.byteLength,hash:await store.hash(data)}
    const meta=JSON.stringify({id:'ink-'+i,z:i,start:0,style:{...style,seed:i}})
    const op={...token,kind:'stroke',base:i,prev:i?'fixture-'+(i-1):'',chunks:[ref],points:samples.length,meta}
    return {op,rev:i+1,digest:await store.hash(check(store,op)),data}
   }))
   await store.transaction(['heads','receipts','assets','operations','outbox'],async s=>{
    for(const {op,rev,digest,data} of records){
     const {doc,opId,base}=op
     s.table('operations').add({op,rev,digest},[doc,rev])
     s.table('assets').add(data,key(op.chunks[0]))
     s.table('receipts').add({doc,opId,revision:rev,digest,durability:'strict'},[doc,opId])
     s.table('outbox').add({opId,base,doc,rev},[doc,rev])
     h.rev=rev;h.last=opId
    }
    await s.set('heads',h.doc,h)
   })
   if(h.rev-h.snapshotRev>=store.v['storage.persistence.maxJournalRecoveryOps']||h.rev===strokes&&h.rev-h.snapshotRev>=store.v['storage.persistence.compactionThresholdOps']){
    if(await compact(store,h))h.snapshotRev=h.rev
   }
  }
  const files=new Map()
  for(let i=0;i<gifs;i++){
   const x=300+i%4*900,y=1400+Math.floor(i/4)*1100,asset=crypto.randomUUID()
   translate({objects:[{object:'image',asset,tool:'pen',width:1,opacity:100,points:[x,y,128,x+500,y+500,128]}]},page)
   files.set(asset,await (await fetch('data:image/gif;base64,'+media)).blob())
  }
  lib.s.docs.push(d);await lib.save(files);store.close()
  return hash
 },{strokes,gifs,media})
}
async function open(p,m){
 const t=Date.now()
 await p.reload()
 if(m){
  await p.locator('.names[aria-label="Inked"]').first().click()
  await p.waitForFunction(()=>document.querySelector('#panel[open]')||document.querySelector('.studio .settings-trigger')&&document.querySelector('#desk[aria-busy=false]'))
  if(await p.locator('#panel[open]').count())throw Error(await p.locator('#panel').innerText())
 }else{
  await p.locator('[data-item-id="jitter-book/2"] .lc-doc-open').click()
  await p.locator('.lui-ink').waitFor()
  await p.locator('.lui-ink[data-replaying]').waitFor({state:'detached'})
 }
 const img=m?'.animated[src]':'.lui-motion-layers img[src]'
 if(gifs)await p.waitForFunction(({img,gifs})=>Array.from(document.querySelectorAll(img)).filter(a=>a.naturalWidth===320).length===gifs,{img,gifs})
 await p.waitForFunction(m=>{
  const el=document.querySelectorAll(m?'[data-layer=committed]':'.lui-ink,.lui-motion-layers canvas')
  if(!el)return false
  const c=document.createElement('canvas');c.width=120;c.height=80
  const ctx=c.getContext('2d');for(const layer of el)if(layer.width&&layer.height)ctx.drawImage(layer,0,0,120,80)
  return ctx.getImageData(0,0,120,80).data.filter((v,i)=>i%4===3&&v>0).length>500
 },m,{timeout:45000,polling:250})
 const open=Date.now()-t
 await sleep(1250)
 if(gifs){
  const pics=new Set()
  for(let i=0;i<8&&pics.size<2;i++){pics.add((await p.locator(img).first().screenshot()).toString('base64'));await sleep(60)}
  assert.equal(pics.size,2,'GIF not animating')
 }
 return open
}
async function trace({m,start,lines,frames,batch,predicted,diagnostic}){
 const canvas=document.querySelector('.lui-ink'),rect=canvas.getBoundingClientRect()
 const anim=m?'.animated[src]':'.lui-motion-layers img[src]'
 const dt=[],up=[],down=[],cpu=[],tasks=[],idle=[]
 const observer=new PerformanceObserver(entries=>tasks.push(...entries.getEntries().map(e=>[e.startTime,e.duration])))
 observer.observe({type:'longtask'})
 const rafTime=[],callback=[]
 const frame=diagnostic?()=>new Promise(ok=>requestAnimationFrame(stamp=>{
  rafTime.push(stamp);callback.push(performance.now());ok()
 })):()=>new Promise(ok=>requestAnimationFrame(ok))
 const pt=(i,k)=>({pointerType:'pen',pointerId:72,isPrimary:true,button:0,buttons:1,
  clientX:rect.left+rect.width*(.49+.32*Math.sin(i/45+k*.14)),
  clientY:rect.top+rect.height*(.36+(k%18)*.025+.051*Math.sin(i/16+k)),
  pressure:Math.fround(.52+.38*Math.cos(i/29)),tiltX:30,tiltY:15,twist:i%360,timeStamp:base+i})
 canvas.setPointerCapture=()=>{}
 const emit=(type,i,k,coalesced)=>{
  const event=new PointerEvent(type,{...pt(i,k),buttons:type==='pointerup'?0:1,bubbles:true,cancelable:true})
  Object.defineProperty(event,'timeStamp',{value:base+i})
  if(coalesced)Object.defineProperty(event,'getCoalescedEvents',{value:()=>coalesced})
  if(predicted&&coalesced)Object.defineProperty(event,'getPredictedEvents',{value:()=>[pt(i+2,k),pt(i+4,k)]})
  if(window.paintAudit&&type!=='pointerdown')window.paintPulse++
  const t=performance.now();canvas.dispatchEvent(event)
  const elapsed=performance.now()-t
  if(type==='pointerup')down.push(elapsed)
  else cpu.push(elapsed)
 }
 let base=performance.now()
 if(diagnostic)performance.mark('atlas.draw.start')
 await frame()
 let last=performance.now(),began=last
 for(let k=start;k<start+lines;k++){
  if(document.querySelector('#panel[open]'))throw Error(document.querySelector('#panel').innerText)
  base=Math.max(performance.now(),base+(k===start?0:frames*batch+1))
  emit('pointerdown',0,k)
  for(let i=0;i<frames;i++){
   const pts=Array.from({length:batch},(_,j)=>pt(i*batch+j+1,k))
   emit('pointermove',(i+1)*batch,k,pts)
   await frame()
   const now=performance.now();dt.push(now-last);last=now
  }
  emit('pointerup',frames*batch,k)
  await frame()
  let end=performance.now();dt.push(end-last);up.push(end-last);last=end
  await frame()
  end=performance.now();dt.push(end-last);idle.push(end-last);last=end
 }
 if(diagnostic)performance.mark('atlas.draw.end')
 delete canvas.setPointerCapture;observer.disconnect()
 return {...diagnostic?{rafTime,callback}:{},dt,up,upCpu:down,cpu,tasks,idle,start,elapsed:last-began,heap:performance.memory?.usedJSHeapSize,media:document.querySelectorAll(anim).length}
}
const pct=(a,k)=>+a.toSorted((a,b)=>a-b)[Math.ceil(k/100*a.length)-1].toFixed(3)
const summarize=r=>{
 const dt=r.flatMap(x=>x.dt),j=r.flatMap(x=>x.dt.slice(1).map((v,i)=>Math.abs(v-x.dt[i])))
 const a=r.flatMap(x=>x.up),b=r.flatMap(x=>x.upCpu),c=r.flatMap(x=>x.cpu)
 return {seconds:+(r.reduce((s,x)=>s+x.elapsed,0)/1000).toFixed(2),n:j.length,p50:pct(j,50),p95:pct(j,95),p99:pct(j,99),peak:pct(j,100),ge4:j.filter(x=>x>=4).length,ge16:j.filter(x=>x>=16).length,dt50:pct(dt,50),dt95:pct(dt,95),dt99:pct(dt,99),over50:dt.filter(x=>x>50).length,up95:pct(a,95),up99:pct(a,99),upCpu95:pct(b,95),cpu95:pct(c,95),longTasks:r.flatMap(x=>x.tasks).length,heapMiB:+(r.at(-1).heap/1048576).toFixed(2)}
}
async function verify(p,m,count){
 if(m){
  await p.locator('[data-do=go][data-id=library]:visible').first().click()
  await p.waitForFunction(()=>document.querySelector('#panel[open]')||document.querySelector('#lookup'))
  if(await p.locator('#panel[open]').count())throw Error(await p.locator('#panel').innerText())
 }else{
  await p.locator('[data-action=leave-board]').click()
  await p.waitForFunction(async n=>(await lectureCanvasStorage.read())?.ink[0][1].length===n,count+strokes+gifs,{timeout:45000,polling:400})
 }
 const reOpen=m?await open(p,m):null
 const result=await p.evaluate(async({m,strokes,gifs})=>{
  if(!m){
   const rows=(await lectureCanvasStorage.read()).ink.find(x=>x[0]==='jitter-book/2')[1]
   return rows.slice(strokes+gifs).map(x=>[x.tool,x.points.length/3])
  }
  const {Shelf}=await import('/L4/library/catalog.js'),s=await Shelf.open(),page=s.s.docs[0].pages[0]
  const h=await s.db.read('heads',page.id)
  if(h.quarantine)throw Error(h.quarantine)
  const rows=await s.db.transaction(['operations'],async t=>await new Promise((ok,no)=>{
   const req=t.table('operations').getAll(IDBKeyRange.bound([page.id,strokes+1],[page.id,h.rev]))
   req.onsuccess=()=>ok(req.result);req.onerror=no
  }),false)
  s.db.close()
  return rows.map(({op})=>[JSON.parse(op.meta).style.tool.replace('ball','pen'),op.points])
 },{m,strokes,gifs})
 console.log('stored',result.length,'sample counts',[...new Set(result.map(x=>x[1]))])
 assert.equal(result.length,count)
 assert(result.every(([tool,n],i)=>tool===tools[Math.floor(i/lines)%tools.length]&&n===frames*batch+(m?2:1)), 'tool/sample mismatch')
 const storage={added:result.length,points:[...new Set(result.map(x=>x[1]))]}
 if(m)return {...storage,reOpen}
 await p.reload()
 const after=await p.evaluate(async()=>{
  await lectureCanvas.ready
  return (await lectureCanvasStorage.read()).ink.find(x=>x[0]==='jitter-book/2')[1].length
 })
 assert.equal(after,strokes+gifs+count)
 console.log('legacy reload count',after)
 return {...storage,after,reOpen:await open(p,m)}
}
// Separate structural diagnostic. Keep monkey-patching out of timing runs.
function countPaint(){
 const ctx=CanvasRenderingContext2D.prototype
 const layers={}
 window.paintPulse=0
 for(const op of ['stroke','clearRect','drawImage']){
  const original=ctx[op]
  ctx[op]=function(...args){
   const layer=this.canvas.dataset.layer
   if(layer){
    const bucket=layers[layer]??={stroke:0,clearRect:0,clearedPixels:0,drawImage:0,frames:0,backingPixels:0,copyPixels:0}
    if(bucket.last!==window.paintPulse){
     bucket.last=window.paintPulse
     bucket.frames++
     bucket.backingPixels+=this.canvas.width*this.canvas.height
    }
    if(op==='drawImage'&&args.length===9)bucket.copyPixels+=Math.abs(args[7]*args[8])
    bucket[op]++
    if(op==='clearRect')bucket.clearedPixels+=Math.abs(args[2]*args[3])
   }
   return original.apply(this,args)
  }
 }
 window.paintAudit=layers
}
// Optional control window observes the same dense page and playing GIFs without a stroke.
async function control(p){
 return p.evaluate(async n=>{
  const dt=[]
  const frame=()=>new Promise(ok=>requestAnimationFrame(ok))
  await frame()
  let t=performance.now()
  for(let j=0;j<n;j++){await frame();const end=performance.now();dt.push(end-t);t=end}
  return dt
 },Number(env.CONTROL))
}
async function* measure(p,m,name,hash,opened,errors,version){
 const file=label+'-'+channel+'-'+name, cdp=await p.context().newCDPSession(p)
 const traceLog=[]
 if(env.COUNT_PAINT==='1'&&m)await p.evaluate(countPaint)
 if(env.PROFILE){
  cdp.on('Tracing.dataCollected',v=>traceLog.push(...v.value))
  await cdp.send('Tracing.start',{categories:'devtools.timeline,blink.user_timing,cc,gpu,viz,toplevel,benchmark,v8,disabled-by-default-v8.cpu_profiler,disabled-by-default-devtools.timeline.frame',transferMode:'ReportEvents'})
 }
 const report={name,channel,version,hash,opened,mode:env.INTERLEAVE==='1'?'interleaved':'sequential',config:{strokes,gifs,loops,lines,frames,batch,tools,predicted:env.PRED==='1'},runs:[],errors}
 try{
  if(env.PROFILE||env.DIAG){
   report.layers=await p.evaluate(()=>[...document.querySelectorAll('canvas,.animated[src],.lui-motion-layers img[src]')].map(c=>[c.dataset.layer||c.className,c.width,c.height,c.clientWidth,c.clientHeight]))
   const client=await p.context().browser().newBrowserCDPSession()
   const {gpu}=await client.send('SystemInfo.getInfo');report.gpu={renderer:gpu.auxAttributes.glRenderer,features:gpu.featureStatus};await client.detach()
  }
  const meter=env.GPU_LOG?await require('./gpu-load.cjs').attach(p.context().browser(),env.GPU_LOG):null
  if(env.CONTROL)report.idleBefore=await control(p)
  for(let pass=0;pass<loops;pass++)for(const tool of tools){
   const el=p.locator((m?'.studio ':'.lui-tool-dock ')+'[data-tool="'+tool+'"]').first()
   if(await el.getAttribute('aria-pressed')!=='true')await el.click()
   if(env.INTERLEAVE==='1')await p.bringToFront()
   if(meter){
    await require('./gpu-load.cjs').quiet(meter,p.context().browser())
    report.meter??={pid:meter.pid,device:meter.device,renderer:meter.renderer}
   }
   const windowStarted=Date.now()
   const raw=await p.evaluate(trace,{m,start:report.runs.length*lines,lines,frames,batch,predicted:report.config.predicted,diagnostic:!!(env.PROFILE||env.DIAG)})
   const run={pass,tool,windowStarted,...raw,usage:await cdp.send('Runtime.getHeapUsage')}
   if(meter)run.meter={pid:meter.pid,device:meter.device,renderer:meter.renderer}
   report.runs.push(run)
   assert.equal(run.media,gifs)
   assert.deepEqual(errors,[])
   console.log(name,tool,pass,JSON.stringify(summarize([run])))
   if(report.runs.length%5===0)write(file,report)
   yield
  }
  if(env.PROFILE){
   const end=new Promise(ok=>cdp.once('Tracing.tracingComplete',ok))
   await cdp.send('Tracing.end');await end
   write(file+'-trace',traceLog)
  }
  if(env.CONTROL)report.idleAfter=await control(p)
  if(env.COUNT_PAINT==='1'&&m)report.paintAudit=await p.evaluate(()=>window.paintAudit)
  report.stats=summarize(report.runs)
  report.verify=await verify(p,m,report.runs.length*lines)
  assert.deepEqual(errors,[])
  console.log('total',name,JSON.stringify(report.stats))
 }finally{write(file,report)}
}
async function run(){
 fs.mkdirSync(out,{recursive:true})
 const urls=[await start(old),await start(current)],browser=await chromium.launch({channel,args:['--enable-precise-memory-info']})
 try{
  async function* scenario(name){
   const m=name.split('-')[0]!=='legacy',p=await browser.newPage({viewport:{width:1280,height:720}})
   p.setDefaultTimeout(30000)
   const errors=[]
   p.on('pageerror',e=>{console.log(e.message);errors.push(e.message)})
   // Seed without racing the interactive workspace's initial catalog write.
   if(m)await p.route(urls[1],route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Isolated fixture</title>'}),{times:1})
   await p.goto(urls[Number(m)])
   try{
    const hash=await setup(p,m)
    console.log(name,'seeded',hash)
    const opened=await open(p,m)
    console.log(name,'opened',opened)
    if(env.INTERLEAVE==='1')yield
    yield* measure(p,m,name,hash,opened,errors,browser.version())
   }catch(e){console.log(await p.evaluate(()=>Array.from(document.querySelectorAll('canvas')).map(c=>[c.className,c.width,c.height,c.dataset.layer])));await p.screenshot({path:path.join(out,label+'-'+name+'-error.png')});console.log((await p.locator('body').innerText()).slice(-300));throw e}
   finally{await p.close()}
  }
  const order=(env.ORDER||'legacy,new').split(',')
  if(env.INTERLEAVE==='1'){
   assert.equal(order.length,2);assert(!env.PROFILE&&!env.COUNT_PAINT)
   // Keep both documents open. Change which browser context draws first in each
   // pair so that slow periods affect both versions. Setup is outside timing.
   const tests=order.map(scenario)
   for(const gen of tests)assert(!(await gen.next()).done)
   for(let i=0;i<loops*tools.length;i++){
    for(const gen of i%2?tests.slice().reverse():tests)assert(!(await gen.next()).done)
   }
   const status=await Promise.allSettled(tests.map(g=>g.next()))
   for(const item of status){if(item.status==='rejected')throw item.reason;assert(item.value.done)}
  }else for(const name of order)for await(const unused of scenario(name)){}
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{old.close();current.close()})
