// Headless desktop only. ABBA uses one Edge/Chrome process per document.
// RESULTS=<empty directory> node harness/solo-soak.cjs
// node harness/solo-soak.cjs --compare old1.json new1.json new2.json old2.json
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const {spawnSync}=require('node:child_process')
const {compare,stats}=require('./dense-compare.cjs')
const {buildSerial}=require('../atlas-release.json')
const scenario={INK:'5000',GIFS:'8',LINES:'50',LOOPS:'30',FRAMES:'48',BATCH:'8',PRED:'1',
 BRUSHES:'brush',CONTROL:'240',INTERLEAVE:'0',PROFILE:'',COUNT_PAINT:'',DIAG:''}

function report(runs){
 const core=stats(runs)
 const group=Math.max(1,Math.floor(runs.length/6))
 return {...core,first:stats(runs.slice(0,group)),last:stats(runs.slice(-group))}
}

function reversePair(input){
 assert.equal(input.length,4,'requires ABBA')
 const [a,b,c,d]=input
 assert.equal(a.name,'legacy')
 assert.equal(a.name,d.name)
 assert.equal(b.name,c.name)
 assert.notEqual(a.name,b.name)
 let last=-Infinity
 for(const r of input){
  assert.equal(r.mode,'sequential')
  assert(!r.paintAudit&&!r.gpu,'instrumented run')
  for(const row of r.runs){
   assert(!row.rafTime&&!row.callback,'traced run')
   assert(Number.isFinite(row.windowStarted)&&row.windowStarted>=last,'overlapping or unordered runs')
   assert(Number.isFinite(row.elapsed)&&row.elapsed>0)
   last=row.windowStarted+row.elapsed
  }
 }
 const pairs=[compare(a,b),compare(d,c)]
 compare(a,d) // settings and fixture must also match across the two launches
 const windows=pairs.flatMap(pair=>pair.before.windows.map((v,i)=>Math.sign(v.p95-pair.after.windows[i].p95)))
 return {channel:a.channel,browser:a.version,hash:a.hash,config:a.config,
  order:input.map(r=>r.name),pairs:pairs.map(p=>({legacy:p.before.all,candidate:p.after.all})),
  lowerP95Both:pairs.every(p=>p.after.all.p95<p.before.all.p95),
  lowerP99Both:pairs.every(p=>p.after.all.p99<p.before.all.p99),
  windowsP95:{lower:windows.filter(x=>x>0).length,equal:windows.filter(x=>!x).length,higher:windows.filter(x=>x<0).length},
  pooled:{legacy:stats([...a.runs,...d.runs]),candidate:stats([...b.runs,...c.runs])},
  trials:input.map(r=>({name:r.name,openedMs:r.opened,verify:r.verify??null,...report(r.runs)})),
  allReopened:pairs.every(p=>p.bothReopened)}
}

function launch(){
 const {RESULTS,CHANNEL='msedge'}=process.env
 assert(RESULTS,'Set RESULTS to a new evidence directory')
 assert(['msedge','chrome'].includes(CHANNEL))
 const dir=path.resolve(RESULTS)
 fs.mkdirSync(dir,{recursive:true})
 assert(!fs.readdirSync(dir).length,'refuse to overwrite previous evidence')
 const candidate='b'+buildSerial
 return ['legacy',candidate,candidate,'legacy'].map((ORDER,i)=>{
  const RUN='solo'+(i+1),log=fs.openSync(path.join(dir,RUN+'.log'),'wx')
  let result
  try{
   result=spawnSync(process.execPath,[path.join(__dirname,'dense-soak.cjs')],{
    env:{...process.env,...scenario,CHANNEL,ORDER,RUN,RESULTS:dir,SITE:path.resolve(__dirname,'../build/site')},
    stdio:['ignore',log,log],windowsHide:true})
  }finally{fs.closeSync(log)}
  if(result.error)throw result.error
  const file=path.join(dir,[RUN,CHANNEL,ORDER].join('-')+'.json')
  const data=JSON.parse(fs.readFileSync(file,'utf8'))
  if(result.status!==0){
   // Retain timings for a failed visual re-open, without declaring a passing verification.
   assert(result.status===1&&!data.verify&&data.stats&&data.runs.length===Number(scenario.LOOPS),'incomplete benchmark')
   console.error(RUN,'verification failed, see log')
  }
  return file
 })
}
module.exports={reversePair}
if(require.main===module){
 const files=process.argv[2]==='--compare'?process.argv.slice(3):launch()
 const result=reversePair(files.map(f=>JSON.parse(fs.readFileSync(f,'utf8'))))
 console.log(JSON.stringify(result,null,2))
 if(!result.allReopened)process.exitCode=2
 else if(!result.lowerP95Both||!result.lowerP99Both)process.exitCode=1
}
