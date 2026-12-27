import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {spec,defs,defaults} from '../dist/L1/generated/registry.js'
import {ConfigResolver} from '../dist/L1/config.js'
import {Adaptive,budget,journalDue} from '../dist/L1/policy.js'
const hzList=[120,144,165,240]
const sample={now:0,durationMs:8,down:true,active:true,frameSource:'callbackProxy',outstanding:true,mainCpuMs:3,proxyMs:3,gpuMs:null,callbackIntervalMs:8.7,presentIntervalMs:null,missedSlots:null,onTimeUnfinished:false,activeLeaseCount:4,nativeFps:25}
const caps={pen:true,barrel:true,backend:'worker-2d',leaseLimit:4,ipcBytes:1048576,headerBytes:64,workers:4}
test('display-class clamping is independent of 240 samples/s',()=>{
 const table=[[8.333,7,3.5,2],[6.944,5.744,3.5,2],[6.061,4.861,3.5,1.361],[4.167,2.967,2.967,0]]
 for(const [i,h] of hzList.entries())assert.deepEqual(Object.values(budget(defaults,h)).map(x=>+x.toFixed(3)),table[i])
 assert.equal(240/120,2)
 assert.throws(()=>budget(defaults,1000))
})
test('8.7 ms callback vs 16.667 ms present and evidence precedence',()=>{
 const p=new Adaptive(defaults,120,0)
 const a=p.observe(sample)
 assert.equal(a.policyState,'normal')
 assert(a.callbackLate&&!a.paused)
 assert.equal(p.observe({...sample,frameSource:'present',presentIntervalMs:8.7}).overrunReason,'none')
 const missed=p.observe({...sample,frameSource:'present',presentIntervalMs:16.667,onTimeUnfinished:true,mainCpuMs:9})
 assert.equal(missed.overrunReason,'missed-present')
 assert.equal(missed.policyState,'hard')
 for(const patch of [{active:false},{outstanding:false},{missedSlots:0}])assert.equal(new Adaptive(defaults,120,1).observe({...sample,frameSource:'present',presentIntervalMs:16.667,...patch}).policyState,'normal')
 const q=new Adaptive(defaults,120,0)
 for(let i=0;i<10;i++)assert.notEqual(q.observe({...sample,mainCpuMs:null,proxyMs:20}).policyState,'hard')
 assert.equal(q.observe({...sample,mainCpuMs:8}).overrunReason,'cpu-budget')
 assert.equal(q.observe({...sample,onTimeUnfinished:true}).overrunReason,'frame-deadline')
})
function matrix(){
 const hash=createHash('sha256'),covered=new Set(),resolver=new ConfigResolver(()=>0)
 const gif='render.media.gifInkingPolicy',wal='storage.persistence.persistenceMode',draft='storage.persistence.activeStrokeJournalMode'
 const axes=[Object.keys(spec.platformProfiles),Object.keys(spec.performancePresets),Object.keys(spec.adaptivePresets),defs[gif].options,defs[wal].options,defs[draft].options,hzList]
 for(const platform of axes[0])for(const perf of axes[1])for(const adaptive of axes[2])
 for(const policy of axes[3])for(const persistence of axes[4])for(const mode of axes[5])for(const hz of axes[6]){
   const values={'render.pipeline.adaptivePreset':adaptive,[gif]:policy,[wal]:persistence,[draft]:mode}
   const v=resolver.resolve({platform,performance:perf,capabilities:caps,layers:[{schemaVersion:1,scope:'UserGlobal',entries:Object.entries(values).map(([id,value])=>({id,value}))}]},0).effective
   const axis=[platform,perf,adaptive,policy,persistence,mode,hz]
   const b=budget(v,hz),p=new Adaptive(v,hz,1),events=[]
   const {B,H,W,T}=b
   assert(H+W<=B&&B<=T)
   let now=0
   function step(cpu,patch={}){
     const s=p.observe({...sample,now,mainCpuMs:B*cpu,durationMs:T,...patch})
     now+=T
     assert(!(s.throttleMs&&s.pauseMs))
     events.push([s.policyState,s.overrunReason,s.activeLeaseCount,s.fps,s.pauseMs,s.throttleMs,s.preempt,s.pauseMotion])
     return s
   }
   const normal=step(.3)
   assert.equal(normal.policyState,'normal')
   assert.equal(normal.fps,policy==='always-pause'?0:25)
   let soft
   for(let j=0;j<v['render.pipeline.softFrames'];j++)soft=step(.96)
   assert.equal(soft.policyState,'soft')
   const capped=Math.min(25,v['render.media.gifThrottleFps'])
   assert.equal(soft.fps,policy==='adaptive'?capped:normal.fps)
   const hard=step(.3,{frameSource:'present',presentIntervalMs:2*T})
   assert.equal(hard.policyState,'hard')
   assert.equal(hard.overrunReason,'missed-present')
   assert.equal(hard.fps,policy==='always-play'?25:policy==='adaptive'&&v['render.pipeline.frameBudgetOverrunAction']!=='pause'?capped:0)
   const up=now,delay=v['render.pipeline.resumeCooldownMsAfterPenUp']
   const frames=Math.max(v['render.pipeline.recoveryFrames'],Math.ceil(delay/T)+1)
   let last
   for(let i=0;i<=frames;i++){
     const elapsed=now-up
     last=step(.2,{down:false})
     if(elapsed+1e-8<delay)assert.equal(last.policyState,'recover')
   }
   assert.equal(last.policyState,'normal')
   assert.equal(last.fps,25)
   const timing=[journalDue(v,0,900,2,48,true,false),journalDue(v,0,50,1,24,false,false),
     journalDue(v,0,200,1,24,false,true),journalDue(v,0,200,32,24,false,false),
     journalDue(v,0,125,1,262144,false,false),journalDue(v,0,100,1,24,true,false)]
   assert.deepEqual(timing,[persistence==='every-stroke'?900:1000,persistence==='every-stroke'?50:350,200,200,125,
     persistence==='defer-on-overrun'?1000:persistence==='every-stroke'?100:400])
   assert.equal(v[draft],mode)
   assert.equal(v['ui.ux.touchTargetPx'],spec.platformProfiles[platform]['ui.ux.touchTargetPx']??defaults['ui.ux.touchTargetPx'])
   covered.add(axis.join('/'))
   hash.update(JSON.stringify([axis,b,events,timing,mode==='completed-only'?null:v['storage.persistence.longStrokeCheckpointMs']])+'\n')
 }
 return {count:covered.size,sha:hash.digest('hex')}
}
test('2592 policy combinations repeated from scratch',()=>{
 const t=performance.now(),a=matrix(),b=matrix()
 assert.equal(a.count,2592)
 assert.deepEqual(b,a)
 fs.mkdirSync('build',{recursive:true})
 fs.writeFileSync('build/policy-report.json',JSON.stringify({combinations:a.count,digest:a.sha,repeat:b.sha,wallMs:performance.now()-t}))
})
