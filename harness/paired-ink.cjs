// Paired callback probe, run from the Prometheus worktree. No app state shared.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),assert=require('node:assert/strict')
const {chromium}=require('playwright')
const root=path.resolve(process.env.SITE||'build/site'),legacy=process.env.LEG||path.resolve('../atlas-legacy')
const out=process.env.RESULTS||path.resolve('build/paired'),phase=process.argv[2]||'F7'
const media=process.env.SCENE==='brush-gif'
const old=require(legacy+'/preview.cjs').createPreviewServer()
const current=http.createServer((req,res)=>{
 const f=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname)
 if(!f.startsWith(root+path.sep)||!fs.statSync(f,{throwIfNoEntry:false})?.isFile()){res.writeHead(404);res.end();return}
 res.setHeader('Content-Type',({'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.wasm':'application/wasm','.json':'application/json'})[path.extname(f)]||'application/octet-stream')
 res.setHeader('Cross-Origin-Opener-Policy','same-origin');res.setHeader('Cross-Origin-Embedder-Policy','require-corp')
 fs.createReadStream(f).pipe(res)
})
const start=async s=>{await new Promise(ok=>s.listen(0,'127.0.0.1',ok));return 'http://127.0.0.1:'+s.address().port+'/index.html'}
function stats(rows){
 const seq=rows.flatMap(r=>r.dt),jit=rows.flatMap(r=>r.dt.slice(1).map((v,i)=>Math.abs(v-r.dt[i])))
 const pct=(a,p)=>+a.toSorted((x,y)=>x-y)[Math.ceil(p*a.length)-1].toFixed(3)
 return {n:seq.length,frameMedian:pct(seq,.5),p95MinusP50:+(pct(seq,.95)-pct(seq,.5)).toFixed(3),
 p50:pct(jit,.5),p95:pct(jit,.95),p99:pct(jit,.99),max:pct(jit,1),ge4:jit.filter(v=>v>=4).length,heapDelta:rows.map(r=>r.heapDelta)}
}
async function test(browser,url,modern,count,pass){
 const p=await browser.newPage({viewport:{width:1280,height:820}}),errors=[]
 p.setDefaultTimeout(6000)
 p.on('pageerror',e=>errors.push(e.message))
 await p.goto(url)
 if(modern){
  await p.locator('[data-do=new]:visible').first().click()
  await p.locator('#panel [data-do=create][data-id=Canvas]').click()
  await p.locator('#panel .primary').click()
  await p.locator('.studio .settings-trigger').waitFor()
 }else{
  for(const name of ['New','New Canvas'])await p.getByRole('button',{name,exact:true}).click()
  await p.locator('.lui-ink').waitFor()
 }
 if(media){
  const action=async name=>p.getByRole('button',{name,exact:true}).first().click()
  const cmd=async id=>p.locator('[data-do="'+id+'"]:visible').first().click()
  if(modern){await cmd('insert');await cmd('image')}
  else{await action('Insert');await action('Insert image')}
  const chooser=p.waitForEvent('filechooser')
  if(modern)await cmd('device')
  else await action('From device')
  await (await chooser).setFiles({name:'motion.gif',mimeType:'image/gif',buffer:require(legacy+'/tests/jitter/gif-fixture.cjs').gif(320,192)})
  const img=p.locator(modern?'.animated[src]':'.lui-motion-layers .atlas-gif[src]').first()
  await img.waitFor()
  const frames=new Set()
  for(let i=0;i<8&&frames.size<2;i++){
   frames.add((await img.screenshot()).toString('base64'));await p.waitForTimeout(63)
  }
  assert.equal(frames.size,2,'static image')
 }
 if(media||phase==='F7'&&pass%2===1)await p.getByRole('button',{name:'Brush',exact:true}).first().click()
 const draw=async i=>{
  if(media){
   const y=310+i*43%232
   await p.mouse.move(255,y);await p.mouse.down()
   for(let k=0;k<18;k++)await p.mouse.move(280+k*34,y+(k%2?65:-50),{steps:14})
   await p.mouse.up()
   return
  }
  const x=240+i*67%470,y=300+i*31%270
  await p.mouse.move(x,y);await p.mouse.down()
  await p.mouse.move(x+94,y+35,{steps:6});await p.mouse.move(x+180,y-22,{steps:6})
  await p.mouse.up()
 }
 await draw(0);await p.waitForTimeout(460)
 await p.evaluate(()=>{const a=window.samples=[];window.heap0=performance.memory?.usedJSHeapSize||0
  requestAnimationFrame(function probe(){a.push(performance.now());if(a.length<15000)window.frame=requestAnimationFrame(probe)})})
 for(let i=1;i<=count;i++)await draw(i)
 const raw=await p.evaluate(()=>{cancelAnimationFrame(window.frame);const a=window.samples;return {dt:a.slice(1).map((x,i)=>+(x-a[i]).toFixed(3)),heapDelta:(performance.memory?.usedJSHeapSize||0)-window.heap0}})
 assert(raw.dt.length>15);await p.waitForTimeout(320)
 const ink=await p.locator(modern?'[data-layer=committed]':'.lui-ink').first().evaluate(c=>{
  const ctx=c.getContext('2d');return ctx?ctx.getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0):false
 })
 assert(ink,'empty ink surface '+modern);assert.deepEqual(errors,[])
 if(media)assert(await p.locator(modern?'.animated[src]':'.lui-motion-layers .atlas-gif[src]').first().isVisible())
 await p.close()
 return {...raw,ink,pass,count,brush:media||phase==='F7'&&pass%2===1}
}
async function run(){
 fs.mkdirSync(out,{recursive:true})
 const urls=[await start(old),await start(current)],channel=process.env.CHANNEL||'chrome',b=await chromium.launch({channel})
 try{
 const data={phase,channel,browser:b.version(),metric:'abs(diff(performance.now callback intervals)) ms',legacy:[],prometheus:[]}
 if(media)data.scene='320 x 192 cycling GIF, brush, 252 moves per stroke'
 const runs=Number(process.env.PAIRS||1),count=Number(process.env.STROKES||10)
 for(let i=0;i<runs;i++)for(const k of (i+Number(phase.slice(1)))%2?[1,0]:[0,1]){
  const key=k?'prometheus':'legacy'
  data[key].push(await test(b,urls[k],!!k,count,i))
 }
 data.summary={legacy:stats(data.legacy),prometheus:stats(data.prometheus)}
 fs.writeFileSync(path.join(out,phase+'-'+channel+(media?'-brush-gif.json':'-ink.json')),JSON.stringify(data,null,2))
 console.log(phase,channel,data.summary)
 }finally{await b.close()}
}
module.exports={start,old,current,out,phase}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{old.close();current.close()})
