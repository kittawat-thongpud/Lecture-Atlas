import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {ConfigResolver,ConfigSession} from '../dist/L1/config.js'
import {pointChunk} from '../dist/L1/semantics.js'
import {LeasePool} from '../dist/L1/leases.js'
import {defs,ids,handles,accepts,defaults} from '../dist/L1/generated/registry.js'
const source=JSON.parse(fs.readFileSync('docs/vnext-architecture/config-schema.example.json')).examples[0]
let clock=0
const now=()=>clock
const resolver=new ConfigResolver(now)
const caps={pen:true,barrel:true,backend:'worker-2d',leaseLimit:16,ipcBytes:1048576,headerBytes:64,workers:8}
const base={platform:'windows',performance:'balanced',capabilities:caps,layers:[]}
const layer=(v,i=3)=>({schemaVersion:1,scope:source.scopeOrder[i],entries:Object.entries(v).map(([id,value])=>({id,value}))})
const config=(v={},c={},i=3)=>({...base,capabilities:{...caps,...c},layers:[layer(v,i)]})
const snap=(...a)=>resolver.resolve(config(...a),1)
const preset='render.pipeline.adaptivePreset',key='input.stylus.smoothingAlpha',tile='render.pipeline.tileSizePx'
const limit='render.media.maxConcurrentAnimatedGifsInViewport',wait='storage.persistence.journalMaxWaitMs'
// Deliberately slow and per-key. No generated tables or production resolution logic.
function oracle(id,ctx){
 const data=source.knobs.find(k=>k.id===id)
 const stack=[{[id]:data.default},source.platformProfiles[ctx.platform],source.performancePresets[ctx.performance]]
 for(const p of ctx.layers){
   const raw=Object.fromEntries(p.entries.map(e=>[e.id,e.value]))
   stack.push({...source.adaptivePresets[raw[preset]],...raw})
 }
 return stack.reverse().find(o=>Object.hasOwn(o,id))[id]
}
for(const platform of Object.keys(source.platformProfiles))
 for(const performance of Object.keys(source.performancePresets))
  for(const mode of Object.keys(source.adaptivePresets))test('slow oracle '+[platform,performance,mode].join('/'),()=>{
   const ctx={platform,performance,capabilities:caps,layers:[layer({[preset]:mode,[key]:.55}),
    layer({[key]:.6},4),layer({[key]:.65},5),layer({[key]:.7,'render.media.gifThrottleFps':20},6)]}
   const s=resolver.resolve(ctx,72)
   for(const id of ids){
     assert.equal(s.requested[id],oracle(id,ctx),id)
     assert.equal(s.effective[id],s.read(handles[id]))
     assert.equal(s.inspect(id).jitterImpact,source.knobs.find(k=>k.id===id).jitterImpact)
   }
   assert.equal(s.inspect(key).originScope,source.scopeOrder.at(-1))
   assert.equal(s.inspect('render.pipeline.softRatio').presetSource,mode)
 })
test('registry guards all entries and authority',()=>{
 assert.equal(ids.length,source.knobs.length)
 for(const id of ids){
   assert(accepts(id,defaults[id]))
   for(const x of [null,NaN,Infinity,{},undefined])assert(!accepts(id,x))
   if(defs[id].min!=null)assert(!accepts(id,String(defaults[id])))
   for(let i=3;i<=6;i++)if(!defs[id].inheritableScopes.includes(source.scopeOrder[i]))assert.throws(()=>snap({[id]:defaults[id]},{},i),/SCOPE_DENIED/)
 }
 assert(!accepts(key,.551))
 assert(!accepts('ui.theme.paperLight','blue'))
 assert.throws(()=>snap({'ui.theme.inkLight':'#FFFFFF'}),/contrast/)
 assert.throws(()=>snap({'constructor.x':true}))
 const duplicate=config({[key]:.55})
 duplicate.layers[0].entries.push({id:key,value:.6})
 assert.throws(()=>resolver.resolve(duplicate,0))
 duplicate.layers[0].schemaVersion=2
 assert.throws(()=>resolver.resolve(duplicate,0),/READ_ONLY/)
 assert.throws(()=>resolver.resolve({...base,layers:[layer({},6),layer({},4)]},2),/SCOPE/)
})
for(const [code,p,c={},s=3] of [
 ['SCOPE_DENIED',{'runtime.limits.maxWorkers':5},{},5],
 ['BUDGET_INVALID',{'render.pipeline.softRatio':.6}],
 ['GEOMETRY_INVALID',{'input.gestures.pinchSlopPx':2}],
 ['TILE_NOT_POWER_OF_TWO',{[tile]:384}],
 ['MEDIA_BUDGET',{[limit]:9}],
 ['WAL_WAIT_ORDER',{[wait]:100}],
 ['WAL_CAPACITY',{'storage.persistence.maxStrokePayloadBytes':1048576}],
 ['CHUNK_CAPACITY',{},{ipcBytes:80}],
 ['WORKER_LIMIT',{'workers.ai.concurrency':4}],
 ['CAPABILITY',{},{workers:1}]
])test(code,()=>assert.throws(()=>snap(p,c,s),{code}))
test('safe capacity edges and capability overrides',()=>{
 for(const n of [128,256,512,1024])assert.equal(snap({[tile]:n}).requested[tile],n)
 for(const n of [300,1000])assert.equal(snap({[wait]:n}).requested[wait],n)
 const s=snap({}, {pen:false,barrel:false,leaseLimit:2})
 assert.equal(s.requested[limit],4)
 assert.equal(s.effective[limit],2)
 assert.equal(s.effective['input.stylus.penOnly'],'off')
 assert.equal(s.effective['input.stylus.slide'],'none')
 assert(s.inspect('input.stylus.slide').constraint)
 assert.equal(pointChunk(s.effective,caps,100000,5000),2730*24)
 assert.equal(pointChunk(s.effective,caps,70,5),0)
 assert.throws(()=>resolver.resolve({...base,layers:[layer({[limit]:2}),layer({[limit]:3},5)]},0),/MEDIA_BUDGET/)
})
test('pending atomicity, timeout, capability revalidation and retry',()=>{
 const session=new ConfigSession(resolver,base,now),old=session.active
 const drain={gestures:0,outstandingAcks:0,leases:0,fences:0,failed:false,reserve:()=>true}
 assert.equal(session.stage(config({[tile]:512,[key]:.6}),0),'pending')
 for(const k of ['gestures','outstandingAcks','leases','fences']){
   assert.equal(session.tick(0,caps,{...drain,[k]:1}),'pending')
   assert.equal(session.active,old)
   assert.equal(session.inspect(key).nextRequested,.6)
 }
 clock+=3000
 assert.equal(session.tick(0,caps,drain),'retry')
 session.retry()
 assert.equal(session.tick(0,caps,{...drain,reserve:()=>false}),'retry')
 session.retry()
 assert.equal(session.tick(0,caps,drain),'applied')
 assert.equal(session.active.epoch,1)
 assert.equal(session.active.read(handles[key]),.6)
 assert.equal(old.read(handles[key]),.45)
 assert.equal(session.stage(config({[tile]:512,[key]:.8}),1),'tick')
 assert.equal(session.tick(1,{...caps,pen:false},drain),'rebase')
 session.cancel()
 assert.equal(session.stage(config({[tile]:512,[key]:.65}),1),'tick')
 assert.equal(session.tick(1,caps,{...drain,gestures:1}),'applied')
 assert.equal(session.active.read(handles[key]),.65)
 assert.throws(()=>session.stage(config({[tile]:384}),2))
 assert.equal(session.active.epoch,2)
})
test('two documents never double-spend active leases',()=>{
 const pool=new LeasePool(4,now),items=['A','B'].flatMap(doc=>Array.from({length:4},(_,i)=>({id:doc+i,doc,active:doc==='B',requested:4,visibleArea:10,distance:i})))
 assert.deepEqual(pool.admit(items),['B0','B1','B2','B3'])
 assert.deepEqual(pool.admit(items.slice(0,4)),[])
 pool.release('B0')
 assert.deepEqual(pool.admit(items.slice(0,4)),['A0'])
 assert.equal(pool.count,4)
})
test('hot handle 240 samples per second, 60 seconds, zero allocation operations',()=>{
 const s=snap(),h=handles[key],b=handles['input.stylus.coalescing'],t=handles[preset]
 const read=s.read.toString()
 assert.doesNotMatch(read,/\bnew\b|\.\w+\(|=>|\.\.\.|return\s*[\[{]/)
 assert.equal((read.match(/\{/g)||[]).length,1)
 let sum=0
 for(let i=0;i<240*60;i++)if(s.read(b)&&s.read(t)==='ink-first')sum+=s.read(h)
 assert.equal(Math.round(sum),6480)
})
