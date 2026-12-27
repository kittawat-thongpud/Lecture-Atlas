const assert=require('node:assert/strict')
const fs=require('node:fs')
const limits={maxMean:20,maxPeak:25,maxDifference:3,maxGapMs:1200,preflightSamples:2,timeoutMs:90000}
function samples(file){
 const fd=fs.openSync(file,'r')
 try{
  const size=fs.fstatSync(fd).size
  const buf=Buffer.alloc(Math.min(128*1024,size))
  fs.readSync(fd,buf,0,buf.length,size-buf.length)
  return buf.toString().split(/\r?\n/).slice(size>buf.length?1:0,-1).filter(Boolean).map(x=>JSON.parse(x))
 }finally{fs.closeSync(fd)}
}
function split(row,pid,device){
 const loads=row.engines[device]
 if(!loads||!Object.hasOwn(loads,pid)||row.duration<=0||row.end-row.start>limits.maxGapMs)return null
 const own=loads[pid],total=Object.values(loads).reduce((s,n)=>s+n,0)
 return {other:100*(total-own)/row.duration,own:100*own/row.duration}
}
async function attach(browser,file){
 const session=await browser.newBrowserCDPSession()
 const gpu=(await session.send('SystemInfo.getProcessInfo')).processInfo.find(x=>x.type.toLowerCase()==='gpu')
 const {gpu:{auxAttributes}}=await session.send('SystemInfo.getInfo')
 await session.detach()
 assert(gpu,'No GPU process')
 return {file,pid:gpu.id,renderer:auxAttributes.glRenderer}
}
async function quiet(meter,browser){
 const start=Date.now()
 while(Date.now()-start<limits.timeoutMs){
  const rows=samples(meter.file),recent=rows.slice(-limits.preflightSamples)
  if(recent.length&&!recent.some(r=>Object.values(r.engines).some(dev=>Object.hasOwn(dev,meter.pid)))){
   const next=await attach(browser,meter.file)
   if(next.pid!==meter.pid){
    console.log('GPU process changed',meter.pid,next.pid)
    Object.assign(meter,next,{device:undefined})
   }
  }
  for(const row of rows.slice().reverse()){
   meter.device??=Object.keys(row.engines).find(d=>row.engines[d][meter.pid]>0)
   if(meter.device)break
  }
  if(meter.device&&recent.length===limits.preflightSamples&&Date.now()-recent.at(-1).end<limits.maxGapMs&&
     recent.every(r=>split(r,meter.pid,meter.device)?.other<=limits.maxMean))return
  await new Promise(ok=>setTimeout(ok,500))
 }
 throw Error('GPU quiet window unavailable for PID '+meter.pid)
}
function load(rows,meter,run){
 const start=run.windowStarted,end=start+run.elapsed
 let other=0,own=0,peak=0,cursor=start
 for(const r of rows){
  if(r.end<=start||r.start>=end)continue
  const pair=split(r,meter.pid,meter.device)
  if(!pair||Math.max(r.start,start)!==cursor)return null
  cursor=Math.min(end,r.end)
  const span=cursor-Math.max(r.start,start)
  other+=span*pair.other;own+=span*pair.own;peak=Math.max(peak,pair.other)
 }
 return cursor===end?{other:other/run.elapsed,own:own/run.elapsed,peak}:null
}
function matches(a,b){
 return !!(a&&b&&Math.max(a.other,b.other)<=limits.maxMean&&Math.max(a.peak,b.peak)<=limits.maxPeak&&Math.abs(a.other-b.other)<=limits.maxDifference)
}
module.exports={limits,attach,quiet,split,load,matches}
