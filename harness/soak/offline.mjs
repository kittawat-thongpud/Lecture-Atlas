import {pathToFileURL} from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
process.env.PROBE_SITE='M4'
const {host}=await import(pathToFileURL(path.resolve('harness/uniform/host.mjs')))
for(const channel of ['chrome','msedge'])await host(channel,async(b,o)=>{
 const page=await b.newPage()
 await page.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:''}))
 await page.goto(o)
 const result=await page.evaluate(async()=>{
   const {defaults:v}=await import('/L1/generated/registry.js')
   const {Workspace}=await import('/L1/storage/db.js')
   const {Wal}=await import('/L1/storage/wal.js')
   const {SyncPort}=await import('/L1/storage/sync.js')
   const open=()=>Workspace.open(indexedDB,'offline',v,()=>performance.now(),crypto.subtle)
   const db=await open(),w=new Wal(db)
   let calls=0
   const h=await w.acquire('a')
   const op={kind:'note',meta:'local words',base:0,prev:'',doc:'a',opId:'unique',fence:h.fence,generation:1,chunks:[],points:0}
   const ack=await w.publish(op)
   const signal=new AbortController().signal
   const failed=await new SyncPort(db,{cas:async()=>{calls++;throw Error('offline')}},12).drain('a',signal)
   db.close()
   const cold=await open()
   const retained=await cold.read('outbox',['a',1])
   const twin=await new Wal(cold).publish(op)
   const cas=new SyncPort(cold,{cas:async x=>({ok:false,remote:{rev:4,copy:'remote words'}})},12)
   const conflict=await cas.drain('a',signal)
   const resolution=await cold.read('conflicts','a')
   const stop=await cas.drain('a',signal)
   cold.close()
   return {calls,failed,conflict,stop,retained:retained?.opId===ack.opId,duplicate:ack.digest===twin.digest,
    copies:[resolution.local.op.meta,resolution.remote.copy],hardware:'WAIVED_BY_USER / NOT_TESTED'}
 })
 console.log(channel,result)
 fs.writeFileSync(path.join(process.argv[2],channel+'-offline.json'),JSON.stringify(result,null,2))
 assert.equal(result.calls,4)
 assert.ok(result.retained&&result.duplicate)
 assert.equal(result.failed,'offline');assert.equal(result.conflict,'conflict');assert.equal(result.stop,'paused')
 assert.deepEqual(result.copies,['local words','remote words'])
})
