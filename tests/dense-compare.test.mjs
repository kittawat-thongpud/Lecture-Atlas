import test from 'node:test'
import assert from 'node:assert/strict'
import {compare} from '../harness/dense-compare.cjs'
import {reversePair} from '../harness/solo-soak.cjs'

function launches(){
 return ['legacy','b','b','legacy'].map((name,i)=>{
  const r=sample()
  r.mode='sequential';r.name=name
  r.runs.forEach((row,j)=>{
   row.windowStarted=1000*i+j*100
   if(name==='b')row.dt=[4,4,4]
   row.elapsed=row.dt.reduce((sum,d)=>sum+d,0)
  })
  return r
 })
}
test('reversed standalone runs distinguish timing consistency from complete reloads',()=>{
 const trials=launches()
 delete trials[0].verify
 const result=reversePair(trials)
 assert.equal(result.pooled.candidate.deltas,8)
 assert.deepEqual(result.windowsP95,{lower:4,equal:0,higher:0})
 assert(result.lowerP95Both&&result.lowerP99Both&&!result.allReopened)
 trials[2].runs[0].dt=[4,14,4]
 assert.equal(reversePair(trials).lowerP95Both,false)
})
test('standalone comparisons cannot pool mismatched, repeated, traced or interleaved launches',()=>{
 for(const damage of [r=>r.reverse(), r=>r[2]=r[1],r=>r[1].mode='interleaved',r=>r[1].paintAudit={},r=>r[3].runs[1].callback=[],
  r=>{r[2].config.gifs=r[3].config.gifs=9;r.slice(2).forEach(t=>t.runs.forEach(x=>x.media=9))}]){
   const rows=launches()
   damage(rows)
   assert.throws(()=>reversePair(rows))
 }
})
function sample(){
 const config={lines:1,frames:1,batch:8,loops:2,tools:['brush'],gifs:8}
 const runs=[[4,5,4],[20,23,20]].map((dt,start)=>({start,dt,media:8,tool:'brush',up:[4],cpu:[.1,.2],upCpu:[.5],usage:{usedSize:1048576}}))
 return {name:'candidate',version:'test-browser',channel:'test',hash:Array(32).fill(0).join('.'),config,runs,errors:[],verify:{added:2}}
}
test('soak uses adjacent absolute interval deltas only within a continuous window',()=>{
 const a=sample(),b=sample()
 const result=compare(a,b)
 assert.equal(result.before.all.deltas,4)
 assert.equal(result.before.all.p95,3)
 assert.equal(result.before.all.ge4,0)
 assert(result.bothReopened)
 delete b.verify
 assert(!compare(a,b).bothReopened)
})
test('incomplete, invalid or unmatched timing reports cannot pass as paired evidence',()=>{
 for(const damage of [r=>r.runs.pop(),r=>r.runs[0].dt[1]=null,r=>r.config.batch++,r=>r.runs[0].media--,r=>r.channel='other',r=>r.verify.added--]){
  const r=sample()
  damage(r)
  assert.throws(()=>compare(sample(),r))
 }
})
