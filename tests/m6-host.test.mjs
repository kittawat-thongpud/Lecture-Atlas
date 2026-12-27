import test from 'node:test'
import assert from 'node:assert/strict'
import {allowed} from '../tools/version.mjs'
import {MessageHost} from '../dist/L0/messages.js'
import {release} from '../dist/L0/generated/release.js'
test('locked, legacy and pre-release tags cannot publish',()=>{
 const ok={PROMOTION_LOCK:'1.0.0',remote:true}
 for(const version of ['0.4.49-legacy','1.0.0-dev.3','1.0.0-rc.1'])assert.equal(allowed({version},'v'+version,{...ok,PROMOTION_LOCK:version}),false)
 assert.equal(allowed({version:'1.0.0'},'v1.1.0',ok),false)
 assert.equal(allowed({version:'1.0.0'},'v1.0.0',{}),false)
 assert.ok(allowed({version:'1.0.0'},'v1.0.0',ok))
})
test('bridge validates session, deadlines, cancellation and byte caps',async()=>{
 let on,wire
 const host=new MessageHost({receive:f=>on=f,send:s=>wire=JSON.parse(s)},1,1024,()=>()=>{},()=>100)
 const c=new AbortController()
 const q={protocol:release.formats.host,session:'a',requestId:'abc',seq:1,op:'clipboard.write',payload:{mime:'text/plain',bytes:new TextEncoder().encode('โน้ต')},generation:2,deadline:150}
 const p=host.request(q,c.signal)
 assert.equal(wire.payload.text,'โน้ต')
 on({data:JSON.stringify({...q,status:'ok',session:'b'})})
 await assert.rejects(host.request(q,c.signal))
 on({data:JSON.stringify({...q,status:'ok',data:'ok'})})
 assert.equal(new TextDecoder().decode((await p).data),'ok')
 assert.equal((await host.request({...q,deadline:20},c.signal)).status,'expired')
 const work=host.request(q,c.signal);c.abort();assert.equal((await work).status,'cancelled')
 await assert.rejects(host.request({...q,requestId:'q'.repeat(2048)},c.signal))
})
