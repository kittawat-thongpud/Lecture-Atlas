// Headless T6. Each minute reuses the same browser and GPU process. Independent
// document contexts make the persistent browser and disposed page measurable separately.
import fs from 'node:fs'
import path from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {host} from '../uniform/host.mjs'
import {prepare,enter,finish} from '../uniform/prometheus.mjs'
import {replay} from '../uniform/probe.js'
const [out,channel,mode]=process.argv.slice(2)
const quick=mode==='probe'
const clock=JSON.parse(fs.readFileSync(new URL('../uniform/clock-protocol.json',import.meta.url)))
const json=p=>JSON.parse(fs.readFileSync(p))
const file=n=>path.join(process.env.ATLAS_FIXTURES,n)
const digest=n=>createHash('sha256').update(fs.readFileSync(file(n))).digest('hex')
const manifest=json(file('T6-continuous.json'))
const {rounds}=json(file(manifest.content))
const events=json(file(manifest.events))
assert.equal(digest(manifest.content),manifest.files[manifest.content])
assert.equal(digest(manifest.events),manifest.eventsSha256)
assert.equal(rounds.length,60)
const put=(name,value)=>fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(value,null,2),{flag:'wx'})
fs.mkdirSync(out,{recursive:true})
const MiB=1048576
const slope=(rows,field)=>{
 const data=rows.slice(5),x=(data.length-1)/2
 return data.reduce((s,r,i)=>s+(i-x)*r[field],0)/data.reduce((s,r,i)=>s+(i-x)**2,0)
}
const minimum=array=>Math.min(...array)
const snapshot=async session=>{
 const {processInfo}=await session.send('SystemInfo.getProcessInfo')
 const ids=processInfo.map(p=>p.id)
 assert.ok(ids.length&&ids.every(Number.isSafeInteger))
 const query='@(Get-Process -Id '+ids.join(',')+' -ErrorAction SilentlyContinue | Select-Object Id,PrivateMemorySize64) | ConvertTo-Json -Compress -AsArray'
 const records=JSON.parse(execFileSync('pwsh',['-NoProfile','-Command',query],{encoding:'utf8',timeout:10000}))
 for(const row of records)row.type=processInfo.find(p=>p.id===row.Id).type
 if(records.length!==processInfo.length)return undefined
 const browser=processInfo.find(p=>p.type==='browser')
 assert.ok(browser&&records.some(p=>p.Id===browser.id))
 return {browser:browser.id,records,process:records.reduce((s,p)=>s+p.PrivateMemorySize64,0)/MiB}
}
const processes=async session=>{
 // If a renderer exited between enumeration and the OS query, acquire a fresh
 // complete set. Never return a partial process sum.
 for(let i=0;i<3;i++){
  const record=await snapshot(session)
  if(record)return record
 }
 throw Error('Incomplete process sample')
}
const hardware='WAIVED_BY_USER / NOT_TESTED'
await host(channel,async(browser,origin)=>{
 const cdp=await browser.newBrowserCDPSession()
 const base=await processes(cdp)
 const rows=[],start=performance.now()
 let activeUs=0,elapsedUs=0
 const errors=[]
 for(const [index,key,hash] of rounds.slice(0,quick?1:rounds.length)){
  const d=path.join(out,String(index))
  fs.mkdirSync(d)
  assert.equal(digest(key+'.json'),hash)
  assert.deepEqual(events[index],[activeUs,'open',key])
  const asset=json(file(key+'.json'))
  const {page}=await prepare(browser,origin,key,clock)
  page.on('pageerror',e=>errors.push(String(e)))
  await enter(page,key)
  const session=await page.context().newCDPSession(page)
  await page.waitForTimeout(600)
  const raw=await page.evaluate(replay,{key,clock})
  await page.waitForTimeout(800)
  await finish(page,key,d,channel,raw)
  const get=name=>json(path.join(d,channel+'-'+key+'.'+name+'.json'))
  const view=get('view'),closed=get('closed')
  fs.writeFileSync(path.join(d,'raw.json'),JSON.stringify(raw))
  assert.deepEqual(raw.issues,[]);assert.deepEqual(errors,[]);assert.deepEqual(view.errors,[])
  assert.ok(raw.crossOriginIsolated&&Math.abs(raw.resolution-.005)<.00001&&Math.abs(raw.observedHz-clock.nominalHz)<=clock.toleranceHz)
  assert.equal(raw.dispatched,raw.planCount)
  assert.deepEqual(closed,{depth:0,remaining:0,resources:0})
  if(!quick){
   assert.equal(raw.commits,asset.commits)
   assert.ok(raw.elapsedUs>=asset.activeUs)
   const all=view.extra.wal
   assert.ok(view.extra.saved&&all.length===asset.commits+(key.startsWith('T1')?20:0))
   assert.ok(all.every((w,i)=>w.rev===i+1&&w.ack>=w.dispatch))
   assert.equal(new Set(all.map(w=>w.id)).size,all.length)
   if(key.startsWith('T5')){
    const {wal,persistence,saved,revision}=view.extra
    assert.ok(saved&&revision===asset.commits&&wal.length===revision)
    assert.ok(persistence.flushes.every(f=>f.dirtyToDispatchMs<=persistence.journalMaxWaitMs))
   }
  }
  await page.evaluate(()=>{delete globalThis.__atlasTest})
  await page.waitForTimeout(450)
  await session.send('HeapProfiler.collectGarbage')
  const dom=await session.send('Memory.getDOMCounters')
  const {usedSize}=await session.send('Runtime.getHeapUsage')
  const workers=page.workers().length
  const before=await processes(cdp)
  await session.detach()
  await page.close()
  // Sampling after release uses the browser process list, with the WebView closed.
  await delay(800)
  const after=await processes(cdp)
  assert.equal(after.browser,base.browser)
  assert.equal(browser.contexts().length,0)
  activeUs+=asset.activeUs
  elapsedUs+=raw.elapsedUs
  const row={index,key,activeUs,elapsedUs,closed,workers,dom,before,after,heap:minimum([...raw.heapMiB,usedSize/MiB]),
   process:Math.min(before.process,after.process),clockHz:raw.observedHz,postGcHeap:usedSize/MiB}
  rows.push(row)
  put(index+'-sample',row)
  console.log(index,key,new Date().toISOString(),row.heap,row.process,workers,dom.jsEventListeners)
 }
 if(quick)return
 assert.equal(activeUs,manifest.activeUs)
 const byType={}
 for(const role of new Set(rows.flatMap(r=>r.after.records.map(p=>p.type)))){
  const series=rows.map(r=>({bytes:r.after.records.filter(p=>p.type===role).reduce((s,p)=>s+p.PrivateMemorySize64/MiB,0)}))
  byType[role]=slope(series,'bytes')
 }
 const stats={postClosePrivateSlopes:byType,heapSlopeMiBMin:slope(rows,'heap'),processSlopeMiBMin:slope(rows,'process')}
 const deltas=rows.slice(-6).map((r,i)=>{
  const old=rows[i]
  assert.equal(r.key,old.key)
  return {key:r.key,listeners:r.dom.jsEventListeners-old.dom.jsEventListeners,workers:r.workers-old.workers,
    nodes:r.dom.nodes-old.dom.nodes,resourceBytes:r.closed.remaining-old.closed.remaining,heapMiB:r.postGcHeap-old.postGcHeap}
 })
 const five=(slice)=>({heapMiB:minimum(slice.map(r=>r.postGcHeap)),processMiB:minimum(slice.map(r=>r.after.process)),
  listeners:minimum(slice.map(r=>r.dom.jsEventListeners)),workers:Math.max(...slice.map(r=>r.workers))})
 const first=five(rows.slice(0,5)),last=five(rows.slice(-5))
 const delta=Object.fromEntries(Object.keys(last).map(k=>[k,last[k]-first[k]]))
 put('continuous',{hardware,channel,version:browser.version(),activeUs,elapsedUs,wallMs:performance.now()-start,rows,errors,
  first,last,delta,deltas,...stats,gpuSlopeMiBMin:null,
  method:'One browser, new view/context per minute. 5 minute warm-up omitted from OLS of per-minute minima. Heap from 30-frame samples + post-teardown GC. Private bytes sum from browser CDP PID set after disposal and after context close. No physical GPU counter.'})
 assert.ok(stats.heapSlopeMiBMin<=.25&&stats.processSlopeMiBMin<=.50)
 assert.ok(rows.every(r=>!r.workers)&&deltas.every(d=>d.listeners<=0&&d.resourceBytes===0))
})
