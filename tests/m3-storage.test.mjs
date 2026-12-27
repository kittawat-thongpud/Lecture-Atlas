import test from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v} from '../dist/L1/generated/registry.js'
import {Journal,streamPoints,layout,validateSize,Checkpoints} from '../dist/L1/storage/persistence.js'

const harness=(mode,more={})=>{
 let time=0,id=0
 const batches=[]
 const journal=new Journal({...v,'storage.persistence.persistenceMode':mode,...more},()=>time,(entries,cause)=>batches.push([time,entries.map(x=>x.opId),cause]))
 return {batches,journal,set:t=>time=t,add:(n=1)=>journal.add({opId:String(++id),bytes:n})}
}
test('non-sliding max wait dispatch, delayed ACK and out-of-order retirement',()=>{
 const {journal,batches,set,add}=harness('incremental-journal')
 for(let time=0;time<=1000;time+=200){set(time);add();journal.tick(false)}
 assert.deepEqual(batches,[[1000,['1','2','3','4','5','6'],'deadline']])
 set(1200);add();set(1500);journal.tick(false)
 assert.equal(batches.length,2)
 journal.ack('7',true)
 assert.equal(journal.depth,7)
 set(2500)
 for(let i=6;i>=1;i--)journal.ack(String(i),true)
 assert(journal.saved)
 assert(!journal.ack('7',true))
})
test('defer-on-overrun yields to hard deadline even while busy',()=>{
 const {journal,batches,set,add}=harness('defer-on-overrun')
 add();set(300);journal.tick(true);set(999);journal.tick(true);assert.equal(batches.length,0)
 set(1000);journal.tick(true);assert.equal(batches.length,1)
})
test('dirty ops and bytes limit-1, limit, limit+1, single oversized immediate dispatch',()=>{
 const {journal,batches,add}=harness('incremental-journal')
 const cap=v['storage.persistence.journalMaxDirtyBytes'],n=v['storage.persistence.journalMaxDirtyOps']
 add(cap-1);assert.equal(journal.dirtyBytes,cap-1);add();assert.equal(batches.length,1)
 add(cap+1);assert.equal(journal.dirtyBytes,0);assert.equal(batches.length,2)
 for(let i=1;i<n;i++)add()
 assert.equal(batches.length,2);add();assert.equal(batches.length,3);add()
 for(const cause of ['hidden','pagehide','switch','close'])journal.flush(cause)
 assert.equal(batches.length,4)
 assert.equal(batches.at(-1)[2],'hidden')
})
test('every stroke idempotent emergency, failed ACK preserves export, bounded retries',()=>{
 const {journal,batches,add}=harness('every-stroke')
 add();add();journal.flush('close')
 assert.equal(batches.length,2);journal.ack('1',false)
 assert.throws(()=>add());assert.equal(journal.exportPending().length,2)
 for(let i=0;i<v['runtime.limits.maxRetries'];i++)journal.retry()
 assert.throws(()=>journal.retry())
})
test('7 MiB exact cap and real six-channel byte layout',async()=>{
 const count=262144,bytes=7*1024**2
 for(const n of [-1,0])assert.equal(validateSize(count,bytes-count*24+n,v),bytes+n)
 assert.throws(()=>validateSize(count,bytes-count*24+1,v))
 for(const n of [count+1,-1,NaN,1.1,Number.MAX_SAFE_INTEGER])assert.throws(()=>layout(v,n))
 assert.deepEqual(layout(v,count),{capacity:2730,count:97})
 let cursor=0,ordinal=0
 await streamPoints(count,v,()=>performance.now(),async(i,start,n)=>{
   assert.equal(i,ordinal++);assert.equal(start,cursor);assert(n*24<=65536);cursor+=n
 })
 assert.equal(cursor,count);assert.equal(ordinal,97)
})
test('completed-only never emits while writing. Draft checks points, interval and revoke',()=>{
 for(const mode of ['completed-only','long-stroke-draft']){
  let t=0
  const c=new Checkpoints({...v,'storage.persistence.activeStrokeJournalMode':mode},()=>t)
  const seen=[]
  for(;t<8000;t+=100){
    const packet=c.next(t)
    if(packet)seen.push(packet)
    if(t===7000)c.revoke()
  }
  assert.deepEqual(seen,mode==='completed-only'?[]:[{from:0,length:2048,cutoff:2048},{from:2048,length:2048,cutoff:4096}])
  t+=8000;assert.equal(c.next(t),undefined)
 }
})

test('scheduler wake reserve protects continuous and deferred first-dirty limits',async()=>{
 const {dispatchTarget}=await import('../dist/L5/canvas-store.js')
 for(const mode of ['incremental-journal','defer-on-overrun']){
  const {journal,set,add}=harness(mode)
  set(50);add()
  const target=dispatchTarget(journal.v,journal.hard)
  assert.ok(journal.deadline<target)
  assert.ok(target+50<journal.hard)
  for(let t=250;t<=850;t+=200){set(t);add();assert.equal(dispatchTarget(journal.v,journal.hard),target)}
  assert.equal(journal.hard,1050)
  assert.ok(target<journal.deadline)
  assert.equal(dispatchTarget({...journal.v,'storage.persistence.journalMaxWaitMs':20},120),110)
 }
})

test('a busy writer leaves a bounded wake margin for a late timer without extending hard time',async()=>{
 const {dispatchTarget,CanvasStore}=await import('../dist/L5/canvas-store.js')
 const {journal,batches,add,set}=harness('incremental-journal')
 let t=100
 const writer=Object.assign(Object.create(CanvasStore.prototype),{channel:{v},clock:()=>t,journal})
 const record=at=>{set(at);t=at;add();writer.arm()}
 record(100);record(300)
 assert.equal(writer.scheduled,dispatchTarget(v,1100))
 const cancel=writer.clear
 record(500)
 assert.equal(writer.clear,cancel)
 assert.equal(batches.length,0)
 record(750)
 assert.deepEqual(batches,[[750,['1','2','3','4'],'deadline']])
 assert.equal(writer.scheduled,undefined)
 assert.equal(journal.hard,1100)
})
test('replay deadline rejects the open without labeling good data corrupt',async()=>{
 const {recover}=await import('../dist/L1/storage/recover.js')
 let ticks=0
 const db={v,now:()=>ticks++?4000:0,transaction:async()=>assert.fail('invalid persistent quarantine')}
 await assert.rejects(recover(db,{doc:'a',rev:1,snapshotRev:0}),/Replay budget exhausted/)
})

test('a maximum length pen erasure stages bounded chunks and replays exactly after a transient busy writer',async()=>{
 const {CanvasStore}=await import('../dist/L5/canvas-store.js')
 const {readSweep}=await import('../dist/L5/erase-path.js')
 const {check}=await import('../dist/L1/storage/wal.js')
 const assets=[],ops=[],errors=[],attempts=[]
 let serial=0
 const now=()=>0,channel={v,async send(job){
  if(job.kind==='stage'){
   const {ordinal,data,offset,slot,token}=job,bytes=data.byteLength
   assert.ok(bytes<=v['storage.persistence.strokeChunkBytes'])
   assets[ordinal]=structuredClone(data,{transfer:[data]})
   attempts.push(token.opId)
   if(attempts.length===1)throw Error('Writer busy')
   return {...token,ordinal,offset,slot,bytes,hash:'test'}
  }
  if(job.kind==='asset')return assets[job.ref.ordinal]
  const {op}=job
  check({v,now},op)
  ops.push(op)
  return {doc:op.doc,opId:op.opId,revision:op.base+1}
 }}
 const store=new CanvasStore(channel,{doc:'page',rev:0,snapshotRev:0,fence:1,last:''},now,e=>errors.push(e),()=>String(++serial))
 let p={x:1,y:3}
 const path=Array.from({length:v['runtime.limits.maxIterations']},(_,i)=>{
  const a=p,b=p={x:i/13,y:Math.sin(i)}
  return {a,b,r:7/3}
 })
 store.record('erase',undefined,path,undefined,'point')
 store.record('erase',undefined,path.slice(0,1),undefined,'segment')
 await store.flush('switch')
 assert.deepEqual(errors,[])
 assert.deepEqual(ops.map(o=>[o.opId,o.prev]),[['1',''],['2','1']])
 assert.ok(assets.length>1)
 assert.equal(attempts.length,assets.length+1)
 assert.equal(new Set(attempts).size,1)
 const meta=JSON.parse(ops[0].meta)
 assert.equal(meta.path,undefined)
 assert.deepEqual(JSON.parse(ops[1].meta).path,path.slice(0,1))
 assert.deepEqual(await readSweep(ops[0],meta.from,channel,now),path)
 assert.ok(store.saved)
 assert.throws(()=>check({v,now},{...ops[0],meta:'{}'}),/Eraser payload/)
 await assert.rejects(readSweep({...ops[0],chunks:ops[0].chunks.slice(1)},meta.from,channel,now),/chunk order/)
})
test('a permanent failure cannot falsely unlock the writer or discard the original erasure on Retry',async()=>{
 const {CanvasStore}=await import('../dist/L5/canvas-store.js')
 let writes=0
 const failures=[],channel={v,async send(){writes++;throw Error('Predecessor conflict')}}
 const store=new CanvasStore(channel,{doc:'page',rev:0,snapshotRev:0,fence:1,last:''},()=>0,e=>failures.push(e.message),()=>String(writes))
 store.record('erase',undefined,[{a:{x:1,y:1},b:{x:1,y:4},r:2}],undefined,'point')
 await store.flush('switch')
 assert.equal(writes,1)
 for(let i=0;i<v['runtime.limits.maxRetries'];i++)await store.retry()
 assert.throws(()=>store.retry(),/Retry cap/)
 assert.equal(writes,1+v['runtime.limits.maxRetries'])
 assert.equal(failures.length,writes)
 assert.ok(store.blocked)
 assert.throws(()=>store.record('undo'),/Unsaved changes/)
 assert.equal(store.outstanding,1)
 assert.equal(store.exportPending()[0].mode,'point')
})
