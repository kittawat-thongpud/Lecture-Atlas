// Compare unmodified callback histories only. No filtering of stalls or warm-up windows.
const fs=require('node:fs'),assert=require('node:assert/strict')
function validate(report){
 const {config:c,runs,errors}=report
 assert.deepEqual(errors,[])
 assert.equal(runs.length,c.loops*c.tools.length,'incomplete soak')
 assert.equal(report.hash.split('.').length,32)
 for(const [i,r] of runs.entries()){
  assert.equal(r.media,c.gifs)
  assert.equal(r.start,i*c.lines)
  assert.equal(r.tool,c.tools[i%c.tools.length])
  for(const [name,n] of [['dt',c.lines*(c.frames+2)],['upCpu',c.lines],['up',c.lines],['cpu',c.lines*(c.frames+1)]]){
   assert.equal(r[name].length,n)
   assert(r[name].every(x=>Number.isFinite(x)&&x>=0),name)
  }
 }
 if(report.verify)assert.equal(report.verify.added,c.lines*runs.length)
}
function stats(runs){
 const dt=runs.flatMap(r=>r.dt)
 const jitter=runs.flatMap(r=>r.dt.slice(1).map((x,i)=>Math.abs(x-r.dt[i])))
 const q=(arr,p)=>Number(arr.toSorted((a,b)=>a-b)[Math.ceil(p*arr.length/100)-1].toFixed(4))
 return {seconds:+(dt.reduce((a,b)=>a+b,0)/1000).toFixed(3),frames:dt.length,deltas:jitter.length,
  p50:q(jitter,50),p95:q(jitter,95),p99:q(jitter,99),max:q(jitter,100),
  ge4:jitter.filter(x=>x>=4).length,over50:dt.filter(x=>x>50).length,
  dt50:q(dt,50),dt95:q(dt,95),dispatch95:q(runs.flatMap(x=>x.cpu),95),upDispatch95:q(runs.flatMap(x=>x.upCpu),95),
  peakSampledMainHeapMiB:+(Math.max(...runs.map(x=>x.usage.usedSize))/1048576).toFixed(2)}
}
function compare(before,after){
 validate(before);validate(after)
 assert.equal(before.mode??'sequential',after.mode??'sequential','unmatched mode')
 for(const key of ['channel','version','hash','config'])assert.deepEqual(before[key],after[key],'unmatched '+key)
 const review=r=>({name:r.name,reopen:r.verify??null,all:stats(r.runs),windows:r.runs.map(x=>stats([x]))})
 return {browser:before.version,channel:before.channel,config:before.config,
  before:review(before),after:review(after),bothReopened:!!(before.verify&&after.verify)}
}
module.exports={compare,stats}
if(require.main===module){
 const [before,after]=process.argv.slice(2).map(path=>JSON.parse(fs.readFileSync(path,'utf8')))
 const result=compare(before,after)
 console.log(JSON.stringify(result,null,2))
 if(!result.bothReopened)process.exitCode=2
}
