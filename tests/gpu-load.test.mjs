import test from 'node:test'
import assert from 'node:assert/strict'
import {load,matches} from '../harness/gpu-load.cjs'
import {brushOrigin} from '../dist/L5/brush-run.js'
test('brush windows keep integer bounds on direction changes and at page edges',()=>{
 for(const delta of [-60,0,60]){
  for(const size of [41,42,256]){
   const left=brushOrigin(-20,21,size,delta,5)
   assert(Number.isInteger(left)&&left<=-20&&left+size>=21)
  }
 }
 assert.equal(brushOrigin(0,80,256,40,4),-4)
 assert.equal(brushOrigin(0,80,256,-40,4),80-256+4)
})
test('pair selection is based on competing engine load only, including partial counter intervals',()=>{
 const counter=(start,own,other)=>({start,end:start+500,duration:100,engines:{g:{app:own,os:other}}})
 const meter={device:'g',pid:'app'},win={windowStarted:250,elapsed:750}
 const a=load([counter(0,10,7),counter(500,40,10)],meter,win)
 assert.deepEqual(a,{own:30,other:9,peak:10})
 assert(matches(a,{other:12,peak:18,own:80}))
 assert(!matches(a,{other:13,peak:18,own:30}))
 assert(!matches(a,{other:9,peak:30,own:30}))
 assert.equal(load([counter(500,10,10)],meter,win),null)
 assert.equal(load([counter(0,10,5),counter(500,10,5)],{...meter,pid:'absent'},win),null)
 assert(!matches(a,null))
})
