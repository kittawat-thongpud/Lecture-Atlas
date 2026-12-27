import {host} from './host.mjs'
import {prepare as legacy,enter as enterOld} from '../adapters/legacy-v049/isolated-host.mjs'
import {replay} from './probe.js'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
const [channel,out,job,build]=process.argv.slice(2)
const v1=build!=='legacy'
const clock=JSON.parse(fs.readFileSync(new URL('./clock-protocol.json',import.meta.url),'utf8'))
assert.equal(clock.nominalHz,240)
assert.equal(clock.toleranceHz,1)
assert.equal(clock.clockUs,5)
assert.equal(clock.calibrationSlots,480)
const adapter=v1?await import('./prometheus.mjs'):{prepare:legacy,enter:enterOld}
const groups={'0':['T0-120','T0-240','T1-main'],'1':['T2-0','T3-main'],'2':['T4-main','T5-main'],
 'profile':['T1-main'],'ink':['T0-ink-gate'],'variants':['T2-1','T2-2','T2-3']}
function save(name,data){fs.writeFileSync(path.join(out,channel+'-'+name+'.json'),JSON.stringify(data),{flag:'wx'})}
await host(channel,async(browser,origin)=>{
  const keys=job==='M2'?['T2-0']:groups[job]??job.split(',')
  for(const key of keys){
    const began=performance.now(),errors=[]
    console.log('begin',key,new Date().toISOString())
    const {page,state}=await adapter.prepare(browser,origin,key,clock)
    page.on('pageerror',e=>errors.push(e.message))
    await adapter.enter(page,key)
    await page.waitForTimeout(key==='T0-120'?10000:600)
    const session=await page.context().newCDPSession(page)
    if(job==='profile'){
      await session.send('Profiler.enable')
      await session.send('Profiler.setSamplingInterval',{interval:2000})
      await session.send('Profiler.start')
    }
    const utc=new Date().toISOString()
    const raw=await page.evaluate(replay,{key,clock})
    if(job==='profile')save('cpu',(await session.send('Profiler.stop')).profile)
    const observed=await page.evaluate(()=>({userAgent:navigator.userAgent,devicePixelRatio,screen:[screen.width,screen.height]}))
    await page.waitForTimeout(800)
    if(v1)await adapter.finish(page,key,out,channel,raw)
    raw.errors=errors
    await page.close()
    save(key,{key,state,raw,utc,observed,browser:browser.version(),os:os.release(),wallMs:performance.now()-began})
    console.log('end',key,raw.hz,raw.observedHz,raw.resolution,raw.dispatched,raw.planCount,raw.issues,errors.slice(0,3))
  }
})
