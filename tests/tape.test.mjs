import assert from 'node:assert/strict'
import test from 'node:test'
import tape from '../build/pilots/tape.js'
import {MockCore} from '../packages/plugin-test-harness/index.mjs'
import {EditOrder,inverse} from '../dist/L5/history.js'
import {seal,decode,contains} from '../dist/L5/covers.js'
const m={id:'atlas.plugin.tape-tool',capabilities:['scene.objects.register','commands.register','tools.register','ui.slot.mount']}
test('tape requires all grants, rolls back faulted activation and revokes',async()=>{
 const core=new MockCore()
 const x=await core.exercise(tape,m)
 assert.equal(x.acquired,4)
 assert.deepEqual(x.calls.map(x=>x.cap),m.capabilities)
 for(const cap of m.capabilities){
  const s=core.session(m.capabilities,m.capabilities.filter(c=>c!==cap),m.id)
  await assert.rejects(tape.activate(s.api,s.signal),/CAP_DENIED/)
  s.close()
  await assert.rejects(tape.activate(s.api,s.signal),/CANCELLED/)
  core.assertDrained()
 }
 const s=core.session(m.capabilities,m.capabilities,m.id,{slot(){throw Error('fault')}})
 await assert.rejects(tape.activate(s.api,s.signal));s.close();core.assertDrained()
})
test('tape bounds, shape hit, exact history inversion and replay',()=>{
 const m={x:0,y:0,angle:Math.PI/2,length:60,height:20,color:'#ff0012',pattern:'solid'}
 const item=seal('a',m),size={width:60,height:100}
 assert.deepEqual(decode(item,size),m)
 assert.ok(contains(m,{x:0,y:25}))
 assert.ok(!contains(m,{x:22,y:25}))
 assert.throws(()=>decode(seal('x',{...m,color:'transparent'}),size))
 assert.throws(()=>decode(seal('x',{...m,length:2e9}),size))
 assert.deepEqual(inverse(inverse(item)),item)
 const q=new EditOrder(8),out=[]
 q.note('ink');q.replay(item);q.replay(inverse(item));q.replay(item)
 for(const kind of ['undo','undo','redo','redo'])q.step(kind,x=>out.push(x))
 assert.deepEqual(out,[inverse(item),'ink','ink',item])
 q.step('undo',()=>{});q.note('ink');q.step('redo',()=>assert.fail('redo branch'))
})
