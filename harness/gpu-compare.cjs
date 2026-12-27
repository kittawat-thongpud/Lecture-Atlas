// The background gate never uses frame times or the app's own GPU share.
const fs=require('node:fs'),assert=require('node:assert/strict')
const {compare,stats}=require('./dense-compare.cjs')
const {limits,load,matches}=require('./gpu-load.cjs')
function matched(before,after,samples){
 const full=compare(before,after)
 for(const trial of [before,after]){
  assert.equal(trial.mode,'sequential')
  assert(!trial.gpu&&!trial.paintAudit,'instrumentation enabled')
  assert(trial.meter?.device&&trial.meter.pid&&trial.meter.renderer)
 }
 for(const key of ['device','renderer'])assert.equal(before.meter[key],after.meter[key])
 const input=[before,after]
 const end=before.runs.at(-1)
 assert(end.windowStarted+end.elapsed<=after.runs[0].windowStarted,'overlapping tests')
 const windows=before.runs.map((r,i)=>{
  const loads=input.map(t=>{
   const run=t.runs[i],meter=run.meter??t.meter
   assert.equal(meter.device,t.meter.device)
   assert.equal(meter.renderer,t.meter.renderer)
   return load(samples,meter,run)
  })
  return {i,loads,matched:matches(...loads),p95:[full.before,full.after].map(t=>t.windows[i].p95)}
 })
 function aggregate(rows){
  return input.map((t,i)=>{
   const runs=rows.map(w=>t.runs[w.i])
   const avg=key=>rows.every(w=>w.loads[i])?rows.reduce((sum,w)=>sum+w.loads[i][key],0)/rows.length:null
   return {name:t.name,otherPct:avg('other'),appPct:avg('own'),...stats(runs)}
  })
 }
 const valid=windows.filter(x=>x.matched)
 return {channel:full.channel,version:full.browser,config:full.config,limits,device:before.meter.device,
  all:aggregate(windows),pairCount:valid.length,lower:valid.filter(w=>w.p95[1]<w.p95[0]).length,
  equal:valid.filter(w=>w.p95[1]===w.p95[0]).length,matched:valid.length?aggregate(valid):null,
  reopened:input.map(t=>t.verify??null),windows}
}
module.exports={matched}
if(require.main===module){
 const [a,b,gpu]=process.argv.slice(2)
 const read=f=>fs.readFileSync(f,'utf8').trim()
 const result=matched(JSON.parse(read(a)),JSON.parse(read(b)),read(gpu).split(/\r?\n/).map(JSON.parse))
 console.log(JSON.stringify(result,null,2))
 if(!result.matched||result.reopened.some(x=>!x))process.exitCode=2
}
