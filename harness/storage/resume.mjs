import {host} from '../uniform/host.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
process.env.PROBE_SITE='M3'
async function boundary(){
 const {defaults:v}=await import('/L1/generated/registry.js')
 const {Workspace,encode}=await import('/L1/storage/db.js')
 const {Wal}=await import('/L1/storage/wal.js')
 const {recover}=await import('/L1/storage/recover.js')
 const db=await Workspace.open(indexedDB,'bound',v,()=>performance.now(),crypto.subtle)
 const writer=new Wal(db),h=await writer.acquire('test'),cap=v['storage.persistence.maxJournalRecoveryOps']
 // Fixture injection only. Verify exactly the same headers/digests the real worker reads.
 for(let base=0;base<cap;base+=128){
  const rows=await Promise.all(Array.from({length:Math.min(128,cap-base)},async(_,idx)=>{
   const i=base+idx,op={doc:'test',opId:String(i+1),kind:'note',base:i,prev:i?String(i):'',generation:i+1,fence:1,meta:'{}',chunks:[],points:0}
   return {op,rev:i+1,digest:await db.hash(encode(JSON.stringify(op)))}
  }))
  await db.transaction(['operations','receipts','heads'],async s=>{
    for(const row of rows){
      s.table('operations').add(row,['test',row.rev])
      s.table('receipts').add({doc:'test',opId:row.op.opId,digest:row.digest,revision:row.rev,durability:'strict'},['test',row.op.opId])
    }
    h.rev=rows.at(-1).rev;h.last=String(h.rev)
    await s.set('heads',h.doc,h)
  })
 }
 const start=performance.now(),snap=await recover(db,h),ms=performance.now()-start
 if(snap.rows.length!==cap)throw Error('Boundary '+snap.head.quarantine+' '+ms)
 h.rev++
 await db.transaction(['heads'],s=>s.set('heads',h.doc,h))
 const over=await recover(db,h)
 if(over.head.quarantine!=='Error: Replay overflow')throw Error('Overflow')
 db.close()
 return {rows:snap.rows.length,elapsedMs:ms,overflow:over.head.quarantine}
}
for(const channel of ['chrome','msedge'])await host(channel,async(b,origin)=>{
 const page=await b.newPage(),errors=[]
 page.on('pageerror',e=>errors.push(String(e)))
 await page.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:"import {mount} from './L5/view.js'; globalThis.view=await mount(document,window,{address:{workspace:'local',doc:'canvas'}})"}))
 await page.goto(origin)
 await page.waitForFunction(()=>!!globalThis.view)
 await page.mouse.move(160,300);await page.mouse.down();await page.mouse.move(620,350,{steps:30});await page.mouse.up()
 await page.evaluate(async()=>{
   dispatchEvent(new Event('pagehide'))
   await view.writer.flush('switch')
   if(!view.writer.saved||view.metrics().commits!==1)throw Error('write failed')
 })
 await page.reload()
 await page.waitForFunction(()=>!!globalThis.view&&view.metrics().queue===0)
 const snap=await page.evaluate(async()=>[view.writer.header.rev,(await view.ink.send({kind:'stats'})).count])
 assert.deepEqual(snap,[1,1])
 await page.evaluate(()=>view.close())
 const recovery=await page.evaluate(boundary)
 assert.deepEqual(errors,[])
 console.log(channel,snap,recovery)
 fs.writeFileSync(path.join(process.argv[2],channel+'-resume.json'),JSON.stringify({snap,recovery,hardware:'WAIVED_BY_USER / NOT_TESTED'},null,2))
})
