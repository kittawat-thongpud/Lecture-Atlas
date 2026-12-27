import {host} from '../uniform/host.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
process.env.PROBE_SITE='M3'
const dir=process.argv[2]
fs.mkdirSync(dir,{recursive:true})
async function exercise(){
 const {defaults:v}=await import('/L1/generated/registry.js')
 const {Workspace}=await import('/L1/storage/db.js')
 const {Wal}=await import('/L1/storage/wal.js')
 const {recover,compact}=await import('/L1/storage/recover.js')
 const {Checkpoints}=await import('/L1/storage/persistence.js')
 const {StorageClient}=await import('/L5/storage-client.js')
 const result={method:'synthetic',hardware:'WAIVED_BY_USER / NOT_TESTED'}
 const clock=()=>performance.now()
 function check(x,label){if(!x)throw Error(label)}
 async function reject(p,label){try{await p}catch(e){if(String(e).includes(label))return;throw e}throw Error('unexpected success '+label)}
 const cfg={...v,'storage.persistence.activeStrokeJournalMode':'long-stroke-draft'}
 const create=(name='',settings=cfg)=>new StorageClient(new Worker('/storage.mjs'+name,{type:'module'}),settings,clock)
 const open=(ch,doc,config=cfg)=>ch.send({kind:'open',workspace:'fault',doc,v:config})
 const mk=(doc,opId='A',fence=1,generation=1)=>({doc,opId,fence,generation})
 const entry=(t,prev='',base=0,chunks=[])=>({...t,kind:chunks.length?'stroke':'note',prev,base,chunks,points:chunks.reduce((n,r)=>n+r.bytes/24,0),meta:'{}'})
 const stage=(ch,t,n,offset,points,slot='asset')=>{
   const data=new Float32Array(points*6);data.fill(n+1)
   return ch.send({kind:'stage',token:t,ordinal:n,offset,data:data.buffer,slot})
 }
 const pub=(ch,op)=>ch.send({kind:'publish',op})
 const read=(ch,opId)=>ch.send({kind:'receipt',opId})
 for(const mode of ['before','before-ack','after-ack']){
   const doc='atomic-'+mode,t=mk(doc)
   const ch=create(mode==='before-ack'?'?hold':'')
   await open(ch,doc)
   const chunks=[]
   for(let i=0;i<262144;i+=2730)chunks.push(await stage(ch,t,chunks.length,i,Math.min(262144-i,2730)))
   check(chunks.length===97,'stride')
   const op=entry(t,'',0,chunks)
   if(mode==='before-ack'){
     const committed=new Promise(resolve=>ch.worker.addEventListener('message',e=>{if(e.data.held)resolve()}))
     const job=pub(ch,op).catch(e=>e)
     await committed;ch.stop();check(await job instanceof Error,'lost ACK')
   }else{
     if(mode==='after-ack'){
       const receipt=await pub(ch,op)
       check(receipt.durability==='strict'&&receipt.revision===1,'receipt')
       const dup=await pub(ch,op);check(dup.digest===receipt.digest,'idempotent')
       await reject(pub(ch,{...op,meta:'changed'}),'Conflicting replay')
     }
     ch.stop()
   }
   const cold=create(),snap=await open(cold,doc)
   const receipt=await read(cold,t.opId)
   check(!snap.head.quarantine&&snap.count===(mode==='before'?0:1)&&!!receipt===(mode!=='before'),'restart '+JSON.stringify(snap.head))
   if(!snap.count)check(await cold.send({kind:'export',table:'assets'})===null,'uncommitted chunks retained')
   if(snap.count){
     const row=await cold.send({kind:'row',index:0})
     check(row.op.points===262144&&row.op.chunks.length===97&&row.digest===receipt.digest,'manifest')
   }
   result[mode]={chunks:chunks.length,committed:snap.count,receipt:!!receipt}
   cold.stop()
 }
 for(const reason of ['pointercancel','palm','pinch','shape']){
   const ch=create(),a=mk(reason),b=mk(reason,'B',1,2)
   await open(ch,reason)
   const first=await stage(ch,a,0,0,9,'draft')
   await ch.send({kind:'cancel',token:a})
   await reject(stage(ch,a,1,9,10,'draft'),'Revoked')
   await stage(ch,b,0,0,10,'draft')
   await ch.send({kind:'cancel',token:a})
   await reject(stage(ch,a,1,9,10,'draft'),'Revoked')
   await reject(pub(ch,entry(a,'',0,[first])),'Chunk chain')
   const slot=await ch.send({kind:'export',table:'drafts'})
   check(slot.value.opId==='B','late delete')
   const ref=await stage(ch,b,0,0,10)
   await pub(ch,entry(b,'',0,[ref]))
   check(await ch.send({kind:'export',table:'drafts'})===null,'atomic delete')
   await reject(stage(ch,b,1,10,3,'draft'),'Revoked')
   ch.stop();result[reason]='B intact, then committed once'
 }
 const delayed=async(mode)=>{
   const settings={...cfg,'storage.persistence.activeStrokeJournalMode':mode}
   const ch=create('',settings)
   await open(ch,mode,settings)
   const cp=new Checkpoints(settings,clock),start=clock(),planned=8000
   let count=0,total=0
   while(clock()-start<7000){
     const step=cp.next(++total)
     if(step)await stage(ch,mk(mode),count++,step.from,step.length,'draft')
     await new Promise(resolve=>setTimeout(resolve,4))
   }
   const activeMs=clock()-start
   ch.stop()
   const cold=create('',settings),snap=await open(cold,mode,settings)
   check(snap.count===0&&!snap.head.quarantine&&!!snap.proposal===(mode==='long-stroke-draft'),'draft recovery')
   check(count===(mode==='long-stroke-draft'?2:0),'draft frequency')
   cold.stop()
   result[mode]={planned,activeMs,count,prefix:snap.proposal?.points??null,committed:snap.count}
 }
 await Promise.all(['completed-only','long-stroke-draft'].map(delayed))
 const quota=create('?quota')
 await open(quota,'aborted')
 await reject(pub(quota,entry(mk('aborted'))),'QuotaExceededError')
 check(!await read(quota,'A'),'quota partial receipt')
 quota.stop()
 const again=create()
 check((await open(again,'aborted')).count===0,'aborted partial')
 await reject(pub(again,entry(mk('aborted','A',2),'missing',1)),'Predecessor')
 const next=create()
 await open(next,'aborted')
 await reject(pub(again,entry(mk('aborted','A',2))),'stale fence')
 again.stop();next.stop()
 result.abort='injected quota rollback, predecessor, stale fence'
 for(const failure of ['gap','corrupt','overflow','compact','snapshot','receipt-gap','receipt-id','receipt-digest']){
   const conf={...cfg,'storage.persistence.maxJournalRecoveryOps':4,'storage.persistence.compactionThresholdOps':3,'storage.persistence.journalMaxDirtyOps':1}
   const db=await Workspace.open(indexedDB,failure,conf,clock,crypto.subtle)
   const w=new Wal(db)
   await w.acquire(failure)
   let prev=''
   for(let i=0;i<4;i++){
     const id='edit'+i
     await w.publish(entry(mk(failure,id),prev,i));prev=id
   }
   const h=await db.read('heads',failure)
   const before=await recover(db,h)
   check(before.rows.length===4&&!before.head.quarantine,'limit exact')
   await reject(w.publish(entry(mk(failure,'overflow'),prev,4)),'Compaction required')
   if(failure.startsWith('receipt-'))await db.transaction(['receipts'],async s=>{
     const key=[failure,'edit2'],a=await s.get('receipts',key)
     if(failure==='receipt-gap')await s.remove('receipts',key)
     else await s.set('receipts',key,failure==='receipt-id'?{...a,opId:'edit1'}:{...a,digest:'invalid'})
   })
   if(failure==='gap')await db.transaction(['operations'],s=>s.remove('operations',[failure,2]))
   if(failure==='corrupt'){
     const f=before.rows[0];f.op.meta='wrong'
     await db.transaction(['operations'],s=>s.set('operations',[failure,1],f))
   }
   if(failure==='overflow')await db.transaction(['heads'],s=>s.set('heads',failure,{...h,rev:5}))
   if(['compact','snapshot'].includes(failure)){
     check(await compact(db,h),'compact')
     await w.publish(entry(mk(failure,'tail'),prev,4))
     if(failure==='snapshot')await db.transaction(['snapshots'],s=>s.set('snapshots',[failure,4,0],new Uint8Array([1])))
   }
   const snap=await recover(db,await w.acquire(failure))
   if(failure==='compact')check(snap.head.snapshotRev===4&&snap.rows.length===5,'snapshot+tail')
   else{
     check(snap.head.quarantine&&snap.rows.length===0,'quarantine '+failure)
     if(failure.startsWith('receipt-'))check(snap.head.quarantine==='Error: Receipt mismatch',failure)
     await reject(w.publish(entry(mk(failure,'fail',2),prev,4)),'Read-only')
     check(await db.read('operations',[failure,1]),'source missing')
   }
   result[failure]=snap.head.quarantine||'snapshot + tail'
   db.close()
 }
 return result
}
for(const channel of ['chrome','msedge']){
 await host(channel,async(browser,origin)=>{
   const page=await browser.newPage(),errors=[]
   page.on('pageerror',e=>errors.push(String(e)))
   await page.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:''}))
   await page.route('**/storage.mjs?*',r=>{
     const injection=r.request().url().endsWith('?hold')?
      "const post=self.postMessage.bind(self);self.postMessage=(message,ports)=>message.value?.revision?post({held:true}):post(message,ports);":
      "const add=IDBObjectStore.prototype.add;IDBObjectStore.prototype.add=function(...args){if(this.name==='outbox')throw new DOMException('quota','QuotaExceededError');return add.apply(this,args)};"
     return r.fulfill({contentType:'text/javascript',headers:{'Cross-Origin-Embedder-Policy':'require-corp'},body:injection+fs.readFileSync('build/site/storage.mjs','utf8')})
   })
   await page.goto(origin)
   const report=await page.evaluate(exercise)
   assert.deepEqual(errors,[])
   console.log(channel,report)
   fs.writeFileSync(path.join(dir,channel+'.json'),JSON.stringify(report,null,2))
   await page.close()
 })
}
