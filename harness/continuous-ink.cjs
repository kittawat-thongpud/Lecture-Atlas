// Run with a fresh browser profile after building the site. SITE selects an archived build.
// First ink = first live canvas submission, not a hardware presentation timestamp.
const {current,start,out}=require('./paired-ink.cjs')
const {chromium}=require('playwright')
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const label=process.env.LABEL||'current',rounds=Number(process.env.ROUNDS||8)
const withGif=process.env.SCENE==='brush-gif'
const dpr=Number(process.env.DPR||1)
const pct=(xs,q)=>+xs.toSorted((a,b)=>a-b)[Math.ceil(xs.length*q)-1].toFixed(3)
function summarize(rows){
 const dt=rows.flatMap(r=>r.dt),jitter=rows.flatMap(r=>r.dt.slice(1).map((v,i)=>Math.abs(v-r.dt[i])))
 const start=rows.map(r=>r.first),ready=rows.map(r=>r.ready).filter(v=>v!=null)
 return {strokes:rows.length,frames:dt.length,first50:pct(start,.5),first95:pct(start,.95),ready50:ready.length?pct(ready,.5):null,
  frame50:pct(dt,.5),frame95:pct(dt,.95),jitter95:pct(jitter,.95),slow:dt.filter(t=>t>1.5*pct(dt,.5)).length,
  workers:rows.reduce((v,r)=>v+r.workers,0)}
}
async function check(){
 const url=await start(current),browser=await chromium.launch({channel:process.env.CHANNEL||'msedge'})
 const p=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:dpr,hasTouch:true}),errors=[]
 p.on('pageerror',e=>errors.push(e.message))
 p.setDefaultTimeout(7500)
 const q=s=>p.locator(s),idle=()=>q('#desk[aria-busy=true]').waitFor({state:'detached'})
 const click=async s=>{await idle();await q(s+':visible').first().click();await idle()}
 const action=async(a,id)=>click((await q('#panel').isVisible()?'#panel ':'')+'[data-do='+a+']'+(id?'[data-id="'+id+'"]':''))
 const mode=async id=>{await action('go','pages');await action('go',id);await p.waitForTimeout(320)}
 try{
  await p.addInitScript(()=>{
   window.created=0
   window.Worker=class extends Worker{constructor(...args){super(...args);window.created++}}
   for(const op of ['fill','stroke']){
    const port=CanvasRenderingContext2D.prototype,raw=port[op]
    port[op]=function(...args){
     const result=raw.apply(this,args),m=window.pendingMeasurement
     if(m&&m.first===null&&this.canvas.isConnected&&/^(live|committed)/.test(this.canvas.dataset.layer||'')){
      m.first=performance.now()-m.t;m.firstLayer=this.canvas.dataset.layer
     }
     return result
    }
   }
  })
  await p.goto(url)
  const addMotion=async()=>{
   if(!withGif)return
   const {gif}=require(path.resolve(process.env.LEG||'../atlas-legacy','tests/jitter/gif-fixture.cjs'))
   for(let i=0;i<2;i++){
    await action('insert');await action('image')
    const chooser=p.waitForEvent('filechooser')
    await action('device')
    await (await chooser).setFiles({name:'motion.gif',mimeType:'image/gif',buffer:gif(480,288)})
    await q('.animated[src]').nth(i).waitFor()
    await p.keyboard.press('Escape')
   }
  }
  await action('new');await action('create','Canvas');await click('#panel .primary')
  await addMotion();await action('pageAdd');await addMotion()
  await q('.pageBar [aria-label="2 / 2"]').waitFor()
  await click('.dock [data-tool=brush]')
  const samples={single:[],continuous:[],twoVisible:[],otherPage:[]}
  const stroke=async(y,index,cross=false)=>{
   const result=await p.evaluate(async({y,index,cross})=>{
    const app=document.getElementById('app'),frame=()=>new Promise(ok=>requestAnimationFrame(ok))
    const initial=app.querySelector('.studio'),workers=window.created
    const target=initial.querySelector('.lui-ink')
    await frame()
    const row=window.pendingMeasurement={dt:[],first:null,ready:null,t:performance.now()}
    let last=row.t
    for(let i=0;i<=23;i++){
     const type=!i?'pointerdown':i===23?'pointerup':'pointermove'
     const surface=app.classList.contains('switching-page')?app:target.isConnected?target:app.querySelector('.lui-ink')
     surface.dispatchEvent(new PointerEvent(type,{pointerType:'pen',pointerId:87,isPrimary:true,bubbles:true,buttons:i===23?0:1,
      clientX:430+i*18,clientY:y+(index%4)*6+Math.sin(i/3)*14,pressure:.55+.32*Math.cos(i/6)}))
     await frame()
     const now=performance.now()
     row.dt.push(now-last);last=now
     if(cross&&row.ready===null&&!app.classList.contains('switching-page')&&!initial.isConnected)row.ready=now-row.t
    }
    row.up=last-row.t
    for(let i=0;i<360&&(row.first===null||cross&&row.ready===null);i++){
     await frame()
     if(cross&&!app.classList.contains('switching-page')&&!initial.isConnected)row.ready=performance.now()-row.t
    }
    window.pendingMeasurement=null
    return {...row,workers:window.created-workers,leak:!!app.ownerDocument.querySelector('[data-layer=live-turn]')}
   },{y,index,cross})
   assert(result.first!==null&&(!cross||result.ready!==null),JSON.stringify({result,errors}))
   assert.equal(result.leak,false,'temporary plane survived page handoff')
   if(cross&&!process.env.SITE){assert.equal(result.firstLayer,'live-turn');assert.equal(result.workers,0)}
   if(!cross)assert.equal(result.workers,0,'editor remounted on active sheet')
   await idle()
   return result
  }
  await stroke(493,0)
  for(const kind of ['single','continuous','continuous','single']){
   await mode(kind==='single'?'read':'long')
   for(let i=0;i<rounds/2;i++)samples[kind].push(await stroke(493,i))
  }
  await mode('long')
  const box=await q('.studio .paper').boundingBox()
  await p.mouse.move(680,485);await p.mouse.wheel(0,-Math.round(box.height*.44))
  await q('.continuous .sheet-preview:not([hidden])').first().waitFor()
  await p.waitForTimeout(400)
  const split=(await q('.studio .paper').boundingBox()).y
  for(let i=0;i<rounds;i++)samples.twoVisible.push(await stroke(493,i))
  await p.evaluate(async()=>{
   const {Shelf}=await import('/L4/library/catalog.js'),read=Shelf.prototype.blob
   window.readMotion=0
   Shelf.prototype.blob=async function(key){
    const b=await read.call(this,key)
    if(b?.type==='image/gif')window.readMotion++
    return b
   }
  })
  for(let i=0;i<rounds;i++){
   samples.otherPage.push(await stroke(split+(i%2?90:-98),i,true))
   await q('.pageBar [aria-label="'+(i%2?2:1)+' / 2"]').waitFor()
  }
  if(withGif){
   await q('.animated[src]').first().waitFor()
   const reads=await p.evaluate(()=>window.readMotion)
   console.log('GIF reads during turns',reads)
   if(!process.env.SITE)assert.equal(reads,0)
  }
  assert.deepEqual(errors,[])
  assert.equal(await q('#panel[open]').count(),0)
  const summary=Object.fromEntries(Object.entries(samples).map(([k,v])=>[k,summarize(v)]))
  console.table(summary)
  fs.mkdirSync(out,{recursive:true})
  fs.writeFileSync(path.join(out,label+'.json'),JSON.stringify({label,dpr,browser:browser.version(),summary,samples},null,2))
 }finally{await browser.close()}
}
check().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>current.close())
