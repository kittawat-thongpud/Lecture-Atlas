import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Scheduler} from '../dist/L1/scheduler.js'
import {Scope} from '../dist/L1/scope.js'
import {defaults} from '../dist/L1/generated/registry.js'
test('continuous frame subscription owns one slot, reuses callback, revokes once',()=>{
 const now=()=>0,s=new Scheduler(defaults,now,()=>1,()=>{}),owner=Scope.root(defaults,now)
 let callback,id=0,count=0,releases=0
 const port={reserve:f=>{callback=f;return ++id},release:t=>{assert.equal(t,id);releases++}}
 const stop=s.subscribe(port,owner,()=>count++)
 const first=callback
 assert.throws(()=>s.subscribe(port,owner,()=>{}))
 for(let i=0;i<40000;i++){
  assert.equal(callback,first)
  callback(i)
  assert.equal(owner.count,1)
 }
 owner.close();callback(41000);stop()
 assert.equal(count,40000);assert.equal(releases,1)
 assert.equal(owner.count,0)
})
test('closing a view during the callback cannot schedule another frame',()=>{
 const owner=Scope.root(defaults,()=>0)
 const s=new Scheduler(defaults,()=>0,()=>1,()=>{})
 let frame,requests=0
 s.subscribe({reserve:f=>{frame=f;return ++requests},release:()=>{}},owner,()=>owner.close())
 frame(1)
 assert.equal(requests,1)
 assert.equal(owner.count,0)
})
