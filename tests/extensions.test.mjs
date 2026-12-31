import test from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v} from '../dist/L1/generated/registry.js'
import {Segment,ExtensionSettings} from '../dist/L1/config.js'
import {LayerStack} from '../dist/L3/edit.js'
import {BoardModule} from '../dist/L4/board/board.js'
import {WorkerBroker} from '../dist/L1/leases.js'
import {Scope} from '../dist/L1/scope.js'
import {Frames,Scheduler} from '../dist/L1/scheduler.js'
import {Sequencer} from '../dist/L2/bus.js'
import {packDocument,unpackDocument} from '../dist/L1/storage/backup.js'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const now=()=>0
test('one command authority with ordered durable receipts and no duplicate projections',()=>{
 const scope=Scope.root(v,now),seen=[],seq=new Sequencer('x',scope,1,0,v,now,x=>seen.push(x.opId))
 const first={opId:'one',kind:'stroke',bytes:8}
 assert.equal(seq.issue(first),1);assert.throws(()=>seq.issue(first))
 seq.issue({...first,opId:'undo'})
 seq.acknowledge('undo',2);assert.equal(seq.bus.durable,0)
 seq.acknowledge('one',1);assert.ok(seq.bus.saved);assert.equal(seq.bus.durable,2)
 assert.deepEqual(seen,['one','undo']);scope.close()
})
test('layer order, visibility, locked deletion and explicit anchor grants',()=>{
 const s=new LayerStack(v,now),b=new BoardModule(v,now,{assign(){}})
 const layer=(id,order,visible=true,locked=false)=>s.configure({id,order,visible,locked})
 for(const id of ['a','b']){
  layer(id,id==='b'?1:0)
  s.replace(id,{id,provider:'example.demo',layer:id,bounds:{top:0,left:0,right:4,bottom:4},order:1,payload:'{}',fallback:'opaque',alt:'Label'})
 }
 assert.equal(s.hit(2,2).id,'b');layer('a',2);assert.equal(s.hit(2,2).id,'a')
 layer('a',2,false,true);assert.equal(s.hit(2,2).id,'b');assert.throws(()=>s.replace('a'))
 b.bindAnchor('a','doc','b');assert.throws(()=>b.resolveAnchor('a',()=>false))
 assert.equal(b.resolveAnchor('a',()=>true).target,'b');b.bindAnchor('b','doc','a');assert.throws(()=>b.resolveAnchor('a',()=>true))
})
test('global frame and worker reservation survives multiple views',()=>{
 const p=new WorkerBroker(3,1),a=p.acquire('render'),b=p.acquire('ai')
 assert.throws(()=>p.acquire('plugin'));const c=p.acquire('storage');assert.throws(()=>p.acquire('storage'));c()
 assert.throws(()=>p.acquire('plugin'));a();a();b();assert.equal(p.available,2)
 const root=Scope.root(v,now),one=root.child('workspace'),two=root.child('workspace')
 let tick,requests=0,calls=0
 const frames=new Frames(new Scheduler(v,now,()=>1,()=>{}),{reserve(f){tick=f;return ++requests},release(){}},root,v,now)
 frames.listen(one,()=>calls++);frames.listen(two,()=>calls++);assert.equal(requests,1)
 tick(0);assert.equal(calls,2);one.close();tick(1);assert.equal(calls,3);two.close();assert.equal(root.count,0)
})
test('demand frames coalesce input, finish finite work and sleep with observers still mounted',()=>{
 const root=Scope.root(v,now),view=root.child('workspace')
 let frame,tickets=0,draws=0
 const port={reserve(fn){frame=fn;return ++tickets},release(){frame=undefined}}
 const frames=new Frames(new Scheduler(v,now,()=>1,()=>{}),port,root,v,now)
 frames.observe(view,()=>{if(++draws===1)frames.request()})
 assert.equal(tickets,0)
 frames.request();frames.request();assert.equal(tickets,1)
 frame(10);assert.equal(tickets,2)
 frame(20);assert.equal(draws,2);assert.equal(frame,undefined);assert(frames.idle)
 const release=frames.listen(view,()=>{})
 frame(30);frame(40);assert.equal(draws,4)
 release();frame(50);assert(frames.idle)
 frames.request();view.close();assert.equal(frame,undefined);assert.equal(root.count,0)
 root.close()
})
test('backup v3 opaque round trip, hash failure, base v2 and forbidden v2 extension directory',async()=>{
 const doc={doc:'a',records:['a'],extensions:[{provider:'atlas.plugin.tape-tool',id:'x',before:null,after:'payload',fallback:'covered',alt:'test'}]}
 const pack=await packDocument(doc,v,now,crypto.subtle)
 const open=x=>unpackDocument(x,v,now,crypto.subtle)
 assert.deepEqual(await open(pack),doc);new Uint8Array(pack)[pack.byteLength-1]^=1;await assert.rejects(open(pack))
 function base(o){
  const data=Buffer.from(JSON.stringify(o)),hash=createHash('sha256').update(data).digest('base64')
  const head=Buffer.from(JSON.stringify({format:2,hash,size:data.length})),size=Buffer.alloc(4);size.writeUInt32BE(head.length)
  return Uint8Array.from(Buffer.concat([size,head,data])).buffer
 }
 assert.deepEqual((await open(base({doc:'a',records:['a']}))).extensions,[])
 await assert.rejects(open(base(doc)))
})
test('extension registry dense handles, scopes, inherited hard ceiling, drain and reload',()=>{
 const segment=Segment.budgets(v,[{key:'maxCpuSliceMs',value:1,scope:'UserGlobal'}],now,{maxCpuSliceMs:1.5})
 const info=segment.details.get('maxCpuSliceMs')
 assert.equal(segment.details.size,60);assert.equal(segment.read(info.handle),.5);assert.equal(info.requested,1)
 const laser=JSON.parse(readFileSync('docs/vnext-architecture/plugin-platform/plugin-manifest.schema.example.json')).examples[0]
 const m=new ExtensionSettings(laser.id,'Laser',laser.settings.map(s=>({...s,hotReloadable:false})),now)
 const old=m.active.details.get('color').handle
 m.propose([{scope:'UserGlobal',key:'color',value:'#110011'}]);assert.equal(m.tick(true),false)
 assert.equal(m.tick(false),true);assert.throws(()=>m.active.read(old))
 assert.equal(m.active.read(m.active.details.get('color').handle),'#110011')
 assert.throws(()=>m.propose([{key:'color',value:'bad',scope:'UserGlobal'}]))
})
