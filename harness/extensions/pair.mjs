// The sealed host, adapter, clock and replay are imported byte-for-byte.
// Additional host-only, matched observations never re-time a sample or call guest code.
import {host} from '../uniform/host.mjs'
import {prepare,enter,finish} from '../uniform/prometheus.mjs'
import {replay} from '../uniform/probe.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const [channel,out,key,arm,pilot]=process.argv.slice(2)
const clock=JSON.parse(fs.readFileSync(new URL('../uniform/clock-protocol.json',import.meta.url)))
assert.deepEqual([clock.nominalHz,clock.toleranceHz,clock.clockUs,clock.calibrationSlots],[240,1,5,480])
function save(suffix,x){fs.writeFileSync(path.join(out,channel+'-'+key+suffix+'.json'),JSON.stringify(x),{flag:'wx'})}

function attach(){
 const t=globalThis.__atlasTest,v=t.object,trace=v.services?.trace,now=()=>performance.now()
 const n=40000,arrivals=new Float64Array(n),issued=new Float64Array(n),active=new Float64Array(n),finished=new Float64Array(n)
 let at=0,handled=0,from=0,until=0
 const store=v.writer.channel,stop=store.stop
 let done
 t.storageDone=new Promise(resolve=>done=resolve)
 store.stop=function(...args){try{return stop.apply(this,args)}finally{done()}}
 const record=()=>{
   if(until>=at)return
   const end=now()
   for(;until<at;until++)issued[until]=end
 }
 function input(e){
   if(e.pointerType!=='pen'||!e.target.matches('.lui-ink,.atlas-pdf-ink'))return
   if(at===n)throw Error('Submit ring full')
   arrivals[at++]=now()
 }
 function complete(e){
   if(e.pointerType!=='pen'||!e.target.matches('.lui-ink,.atlas-pdf-ink'))return
   handled++
   if(e.type==='pointerup'||e.target.matches('.atlas-pdf-ink'))record()
 }
 for(const type of ['pointerdown','pointermove','pointerup']){
   document.addEventListener(type,input,{capture:true,signal:v.scope.signal})
   document.addEventListener(type,complete,{signal:v.scope.signal})
 }
 // Canvas present() precedes motion() on both arms. PDF and sealed stroke upload are synchronous.
 const motion=v.surfaces.motion
 v.surfaces.motion=function(fps){
   record()
   if(from===n)throw Error('Callback ring full')
   active[from]=now()
   motion.call(this,fps)
   finished[from++]=now()
 }
 if(trace){
   trace.core.reserve(24576,true)
   trace.storage.reserve(4096)
 }
 t.profile=()=>{
   const parts=[]
   if(trace){
     for(const p of [trace.core,trace.storage,...trace.guests]){
       const r=p.captured(now)
       parts.push({capacity:r.capacity,total:r.total,loss:r.loss,completed:r.completed?Array.from(r.completed):null,
          tail:r.completed?r.tail:p.snapshot(now).rows})
     }
   }
   return {parts,at,handled,until,arrivals:Array.from(arrivals.slice(0,at)),submitted:Array.from(issued.slice(0,until)),
     motionStart:Array.from(active.slice(0,from)),motionEnd:Array.from(finished.slice(0,from))}
 }
}
await host(channel,async(browser,origin)=>{
 const began=performance.now(),errors=[]
 const {page,state}=await prepare(browser,origin,key,clock)
 page.on('pageerror',e=>errors.push(e.message))
 await enter(page,key)
 if(pilot){
  const {observe}=await import('./pilot-observer.mjs')
  await page.evaluate(observe,{pilot,on:arm==='candidate'})
 }
 await page.evaluate(attach)
 await page.waitForTimeout(key==='T0-120'?10000:600)
 await page.context().newCDPSession(page)
 const utc=new Date().toISOString()
 const raw=await page.evaluate(replay,{key,clock})
 const observed=await page.evaluate(()=>({userAgent:navigator.userAgent,devicePixelRatio,screen:[screen.width,screen.height]}))
 await page.waitForTimeout(800)
 if(pilot)save('.pilot',await page.evaluate(()=>globalThis.__atlasTest.pilot(false)))
 await finish(page,key,out,channel,raw)
 raw.errors=errors
 save('',{key,state,raw,utc,observed,browser:browser.version(),os:os.release(),wallMs:performance.now()-began,arm})
 const profile=await page.evaluate(async()=>{
   const t=globalThis.__atlasTest,o=t.object
   await t.storageDone
   const w=o.services?.workers
   return {...t.profile(),leases:o.surfaces.leases,disposed:[o.ink.disposed,o.media.disposed,o.writer.channel.disposed],
     held:w?['render','ai','plugin','storage'].map(k=>w.count(k)):null}
 })
 save('.sidecar',profile)
 if(pilot)save('.released',await page.evaluate(()=>globalThis.__atlasTest.pilot(true)))
 await page.close()
 console.log(key,arm,raw.observedHz,raw.resolution,profile.at,profile.parts.map(p=>[p.total,p.loss]),raw.errors)
})
