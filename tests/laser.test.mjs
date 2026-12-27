import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import laser from '../build/pilots/laser.js'
import {MockCore} from '../packages/plugin-test-harness/index.mjs'
import {audit} from '../packages/plugin-lint/index.mjs'
const m=JSON.parse(readFileSync('docs/vnext-architecture/plugin-platform/plugin-manifest.schema.example.json')).examples[0]
test('laser grants, revocation, missing overlay, injected host fault, no WAL or guest leases',async()=>{
 assert.deepEqual(audit(readFileSync('pilots/laser.ts','utf8')),[])
 const core=new MockCore()
 const x=await core.exercise(laser,m)
 assert.deepEqual(x.calls.map(r=>r.cap),['tools.register','overlay.ephemeral.draw','ui.slot.mount'])
 assert.equal(x.acquired,2)
 assert.equal(core.revision,0)
 for(const cap of m.capabilities){
  const s=core.session(m.capabilities,m.capabilities.filter(v=>v!==cap),m.id)
  await assert.rejects(laser.activate(s.api,s.signal),/CAP_DENIED/)
  s.close()
  await assert.rejects(laser.activate(s.api,s.signal),/CANCELLED/)
  core.assertDrained()
 }
 const s=core.session(m.capabilities,m.capabilities,m.id,{draw(){throw Error('Injected')}})
 await assert.rejects(laser.activate(s.api,s.signal))
 s.close()
 core.assertDrained()
})
