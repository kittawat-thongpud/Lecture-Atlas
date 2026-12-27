import {host} from '../uniform/host.mjs'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
process.env.PROBE_SITE='M3'
const root=process.env.ATLAS_REPORT,index=JSON.parse(fs.readFileSync(path.join(root,'baseline','sample-index.json')))
const samples=[]
for(const [name,row] of Object.entries(index)){
 const bytes=fs.readFileSync(path.join(root,'archives',row.file))
 assert.equal(bytes.length,row.size)
 assert.equal(createHash('sha256').update(bytes).digest('hex'),row.sha256)
 samples.push({name,sha:row.sha256,raw:bytes.toString('base64')})
}
assert.equal(samples.length,7)
const expect={board:[7,3,1,320,3,7,1,0,0],empty:[0,0,0,0,0,0,0,0,0],folders:[5,0,1,0,0,0,0,2,0],
 media:[3,2,1,0,0,0,0,0,0],'multi-page':[3,0,3,0,0,0,0,0,0],'thai-cjk':[3,0,1,0,0,0,0,0,0],trash:[3,0,1,0,0,0,0,0,1]}
async function exercise(samples){
 const {defaults:v}=await import('/L1/generated/registry.js')
 const {StorageClient}=await import('/L5/storage-client.js')
 const {catalogDoc,stageData,publishPackage}=await import('/L1/storage/import-store.js')
 const {Workspace}=await import('/L1/storage/db.js')
 const {Wal}=await import('/L1/storage/wal.js')
 const {SyncPort}=await import('/L1/storage/sync.js')
 const now=()=>performance.now()
 const check=(ok,s)=>{if(!ok)throw Error(s)}
 const connect=async(ws,suffix='')=>{
  const client=new StorageClient(new Worker('/storage.mjs'+suffix,{type:'module'}),v,now)
  await client.send({kind:'open',workspace:ws,doc:catalogDoc,v})
  return client
 }
 const parse=file=>new Promise((ok,bad)=>{
  const w=new Worker('/import.mjs',{type:'module'})
  w.onerror=e=>{w.terminate();bad(Error(e.message))}
  w.onmessage=({data})=>{w.terminate();if(data.error)bad(Error(data.error));else ok(data.value)}
  w.postMessage({file,v})
 })
 const summaries={}
 let first
 for(const sample of samples){
   const pkg=await parse(new Blob([Uint8Array.from(atob(sample.raw),s=>s.charCodeAt(0))]))
   check(pkg.digest===sample.sha,'source digest')
   first??=pkg
   const ch=await connect('catalog')
   const a=await ch.send({kind:'import',pkg})
   ch.stop()
   const cold=await connect('catalog')
   const b=await cold.send({kind:'import',pkg})
   check(a.rev===b.rev&&a.hash===b.hash,'duplicate import')
   const p=await cold.send({kind:'package',source:pkg.digest})
   check(JSON.stringify(p.entities)===JSON.stringify(pkg.entities),'semantics')
   const docs=p.entities
   const kind=k=>docs.filter(e=>e.kind===k)
   const total=(k,f)=>kind(k).reduce((n,e)=>n+f(e),0)
   if(sample.name==='thai-cjk')check(kind('note')[0].source==='สวัสดี 中文','text')
   if(sample.name==='folders')check(docs.filter(e=>e.parent).length===2,'folders')
   summaries[sample.name]=[docs.length,p.resources.length,total('canvas',e=>e.pages),total('pdf',e=>e.pages),kind('board').length,total('board',e=>e.cards.length),total('board',e=>e.links.length),kind('folder').length,docs.filter(e=>e.trashed).length]
   cold.stop()
 }
 for(const suffix of ['?quota','?kill']){
   const ch=await connect(suffix,suffix)
   const signal=new Promise(ok=>ch.worker.addEventListener('message',e=>{if(e.data.started)ok()}))
   const importing=ch.send({kind:'import',pkg:first}).catch(e=>String(e))
   if(suffix==='?kill'){
     await signal
     ch.stop()
     check((await importing).includes('closed'),'worker kill')
   }else{
     check((await importing).includes('QuotaExceededError'),'quota')
     ch.stop()
   }
   const checkCold=await connect(suffix)
   check(!await checkCold.send({kind:'package',source:first.digest}),'partial import')
   for(const table of ['projections','receipts','outbox','assets','manifests'])check(!await checkCold.send({kind:'export',table}),'partial '+table)
   checkCold.stop()
 }
 const db=await Workspace.open(indexedDB,'sync',v,now,crypto.subtle),wal=new Wal(db)
 const plan=await stageData(first,db)
 const cancel=new AbortController();cancel.abort()
 const header=await wal.acquire(catalogDoc)
 const failed=await publishPackage(db,header,first,plan.hash,cancel.signal).then(()=>false,()=>true)
 check(failed&&!await db.read('projections',['package',catalogDoc,first.digest]),'cancel')
 const h=await wal.acquire('sync')
 const op={kind:'note',doc:'sync',opId:'X',generation:1,fence:h.fence,base:0,prev:'',meta:'local',chunks:[],points:0}
 await wal.publish(op)
 const cas=new SyncPort(db,{cas:async item=>({ok:false,remote:{rev:item.base+2,copy:'remote'}})},123)
 const outcome=await cas.drain('sync',new AbortController().signal)
 const conflict=await db.read('conflicts','sync')
 check(outcome==='conflict'&&conflict.local.op.meta==='local'&&conflict.remote.copy==='remote','CAS conflict')
 const w=new Worker('/index-worker.mjs',{type:'module'})
 const ask=job=>new Promise((ok,bad)=>{w.onmessage=e=>ok(e.data);w.onerror=e=>bad(e.message);w.postMessage(job)})
 const item=first.entities.find(e=>e.kind==='note')
 const updated=await ask({batch:[{id:item.id,entity:item,rev:2}]})
 const query=await ask({term:'中文'});w.terminate()
 check(updated.epoch===1&&query.hits[0]===item.id,'cold index')
 db.close()
 return {counts:summaries,conflict:outcome,abort:['quota','kill','cancel'],hardware:'WAIVED_BY_USER / NOT_TESTED'}
}
for(const channel of ['chrome','msedge'])await host(channel,async(browser,origin)=>{
 const page=await browser.newPage()
 const external=[]
 page.on('request',r=>{if(!r.url().startsWith(origin+'/'))external.push(r.url())})
 await page.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:''}))
 await page.route('**/storage.mjs?*',r=>{
  const inject=r.request().url().endsWith('?kill')?
   "postMessage({started:true});const start=performance.now();while(performance.now()-start<1400){};throw Error('kill missed');":
   "throw new DOMException('quota','QuotaExceededError')"
  return r.fulfill({contentType:'text/javascript',headers:{'Cross-Origin-Embedder-Policy':'require-corp'},body:
    "const add=IDBObjectStore.prototype.add;IDBObjectStore.prototype.add=function(...args){if(this.name==='receipts'){"+inject+"}return add.apply(this,args)};"+fs.readFileSync('build/site/storage.mjs','utf8')})
 })
 await page.goto(origin)
 const result=await page.evaluate(exercise,samples)
 assert.deepEqual(result.counts,expect);assert.deepEqual(external,[])
 console.log(channel,JSON.stringify(result))
 fs.mkdirSync(process.argv[2],{recursive:true})
 fs.writeFileSync(path.join(process.argv[2],channel+'-imports.json'),JSON.stringify(result,null,2))
})
