import test from 'node:test'
import assert from 'node:assert/strict'
import {ComposerModel} from '../dist/L1/preferences.js'
import {defs,ids,spec} from '../dist/L1/generated/registry.js'
const ctx={layers:[],platform:'windows',performance:'balanced',capabilities:{pen:true,barrel:false,backend:'worker-2d',leaseLimit:4,ipcBytes:1048576,headerBytes:64,workers:8}}
const draft=()=>new ComposerModel(ctx,{revision:0,layers:[]},()=>0)
const clear={gestures:0,outstandingAcks:0,leases:0,fences:0,failed:false,reserve:()=>true}
const save=async()=>true,scope='UserGlobal',id='tools.ink.width',cold={scope,id:'render.pipeline.tileSizePx',value:512}
test('all keys, seven scopes, four editable levels and sample isolation',async()=>{
 const m=draft()
 assert.equal(new Set(ids.map(i=>defs[i].category)).size,25)
 for(const s of spec.scopeOrder.slice(0,3))assert.throws(()=>m.start({scope:s,id,value:5}))
 for(const s of spec.scopeOrder.slice(3).reverse()){
  assert.equal(m.fork({id,scope:s,value:7}).requested[id],7)
  assert.equal(m.read(s,id),undefined)
  m.start({id,scope:s,value:7})
  await m.tick(clear,save)
 }
 assert.deepEqual(m.data.layers.map(p=>p.scope),spec.scopeOrder.slice(3))
 assert.equal(m.session.active.inspect(id).originScope,spec.scopeOrder.at(-1))
 m.revert();await m.tick(clear,save);assert.equal(m.read(scope,id),undefined)
})
test('drain, cancel, retry, stale epoch, storage race and rebase',async()=>{
 const m=draft()
 m.start(cold)
 for(const k of ['gestures','outstandingAcks','leases','fences']){
  await m.tick({...clear,[k]:2},save);assert.equal(m.phase,'pending')
  if(k==='outstandingAcks')assert.equal(m.session.inspect(cold.id).outstandingAcks,2)
 }
 m.cancel();assert.equal(m.data.revision,0)
 m.start(cold);await m.tick({...clear,reserve:()=>false},save)
 assert.equal(m.phase,'retry');m.session.retry();await m.tick(clear,save)
 assert.equal(m.session.active.effective[cold.id],512)
 m.start({id,scope,value:8},0);assert.equal(m.phase,'rebase')
 m.rebase(m.data);await m.tick(clear,async()=>false)
 assert.equal(m.phase,'rebase');assert.equal(m.read(scope,id),undefined)
 m.rebase({...m.data,revision:8});await m.tick(clear,save)
 assert.equal(m.data.revision,9);assert.equal(m.read(scope,id),8)
 m.start({scope,id});await m.tick(clear,save)
 assert.equal(m.read(scope,id),undefined)
})

