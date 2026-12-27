import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {audit} from '@lecture-atlas/plugin-lint'
import {MockCore,stream} from '@lecture-atlas/plugin-test-harness'
import {faults} from '../packages/plugin-test-harness/faults.mjs'
import {define} from '@lecture-atlas/plugin-sdk'
const schema=JSON.parse(fs.readFileSync('docs/vnext-architecture/plugin-platform/plugin-manifest.schema.example.json'))
test('mock virtual host fault ledger and deterministic replay',async()=>{
 const a=await faults(schema.examples[0])
 assert.deepEqual(await faults(schema.examples[0]),a)
 assert.deepEqual(a.points,[120,240])
 assert.deepEqual(stream(1,120)[0],[0,270369/2**32,67634689/2**32,2647435461/2**32])
 const core=new MockCore()
 assert.throws(()=>core.clock.advance(-1))
 const lease=core.resource('port','sample')
 assert.throws(()=>core.assertDrained());lease();core.assertDrained()
 const plugin=define({async activate(api){await api.register({cap:'tools.register',op:'register',body:{id:'test',kernel:'path',output:'transient'},id:'plan'})},async suspend(){},async dispose(){}})
 assert.equal((await core.exercise(plugin,schema.examples[0])).acquired,1)
})
test('plugin AST, symbol and import boundaries',()=>{
 for(const text of ['const a=window','const {setTimeout:t}=globalThis','self["set"+"Interval"]','const x=requestAnimationFrame',
 'const b=localStorage','const x=9','for(;;){}','do{}while(true)','function a(){b()} function b(){a()}',
 'function a(){const z=a;z()}','const q=fetch','const p=()=>document.body','export * from "./Core.js"',
 'import {x} from "#L1/data"','import {define as X} from "fs"','const e=eval','import("os")',
 'const x=()=>({}).constructor','Object.getPrototypeOf(x)','const {x}=await import("node:fs")']){
  assert.ok(audit(text).length,text)
 }
 assert.deepEqual(audit('import {define} from "@lecture-atlas/plugin-sdk";export default define({async activate(api){await api.register(plan)},async suspend(){},async dispose(){}})'),[])
})
