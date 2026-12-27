import assert from 'node:assert/strict'
import test from 'node:test'
import focus from '../build/pilots/focus.js'
import {MockCore} from '../packages/plugin-test-harness/index.mjs'
import {wire,limits} from '../dist/L1/generated/extensions.js'
import {remaining} from '../dist/L5/focus.js'
import {parseWidget} from '../dist/L4/html/widget.js'
const id='atlas.plugin.focus-timer',rights=['storage.self.read','storage.self.write','events.subscribe:timer.elapsed','ui.slot.mount','scheduler.deadline']
test('timer uses one host deadline, elapsed once after hide, no polling and CAS',async()=>{
 const c=new MockCore(),fired=[]
 for(let revision=1;revision<=2;revision++){
  const start=c.clock.now()
  const session=c.session(rights,rights,id,{deliver:(topic,x)=>fired.push([topic,x.end])})
  await focus.activate(session.api,session.signal)
  const duration=limits.sessionMinutes*wire.minuteMs
  assert.equal(c.clock.jobs.size,1)
  assert.equal(c.store.get(id+'/session').rev,revision)
  c.clock.advance(duration-500)
  assert.equal(remaining(start+duration,c.clock.now()),'0:01')
  c.clock.advance(24000)
  assert.equal(remaining(start+duration,c.clock.now()),'0:00')
  c.events.drain();c.events.drain()
  assert.equal(fired.length,revision)
  assert.deepEqual(fired.at(-1),['timer.elapsed',start+duration])
  session.close();c.assertDrained()
 }
 for(const cap of rights){
  const s=c.session(rights,rights.filter(x=>cap!==x),id)
  await assert.rejects(focus.activate(s.api,s.signal),/CAP_DENIED/)
  s.close();c.assertDrained()
 }
})
test('untrusted markup and extra widget fields cannot activate',()=>{
 for(const x of ['<svg/onload=alert()>','javascript:alert(1)','data:text/html,test','https://example.org','onload=fetch()']){
  assert.throws(()=>parseWidget(JSON.stringify({question:'Review',answer:x}),()=>0))
 }
 assert.throws(()=>parseWidget('{"question":"Q","answer":"A","url":"x"}',()=>0))
})
