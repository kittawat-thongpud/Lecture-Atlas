import {prepare,enter,host,archive} from './host.mjs'
import {replay} from './probe.js'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
const [channel,dir,task]=process.argv.slice(2)
const clock=()=>performance.now()
const cases=[['T0-120','T0-240','T1-main'],['T2-0','T3-main'],['T4-main','T5-main']]
async function leak(page){
  const session=await page.context().newCDPSession(page)
  await session.send('HeapProfiler.enable')
  async function capture(){
    await page.waitForTimeout(1200)
    await session.send('HeapProfiler.collectGarbage')
    const dom=await session.send('Memory.getDOMCounters')
    return {...dom,workers:page.workers().length,heap:(await session.send('Runtime.getHeapUsage')).usedSize}
  }
  const counts=[]
  for(let i=0;i<=30;i++){
    await enter(page,'T0-120')
    await page.evaluate(()=>lectureNavigateBack())
    await page.locator('.lui-ink').first().waitFor({state:'hidden',timeout:10000})
    if(i%10===0)counts.push({cycle:i,...await capture()})
  }
  return counts
}
const begin=clock()
await host(channel,async(browser,origin)=>{
  if(task==='archives'){await archive(browser,origin,dir);return}
  if(task==='leak'){
    const {page}=await prepare(browser,origin,'T0-120')
    const counts=await leak(page)
    fs.writeFileSync(path.join(dir,channel+'-leaks.json'),JSON.stringify({counts,wallMs:clock()-begin}))
    return
  }
  const keys=task==='pilot'?['T0-120','T3-main','T4-main']:cases[Number(task)]
  for(const key of keys){
    const started=clock()
    console.log('Begin',key)
    const {page,state}=await prepare(browser,origin,key),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await enter(page,key)
    if(task==='0'&&key==='T0-120')await page.waitForTimeout(10000)
    else await page.waitForTimeout(600)
    const utc=new Date().toISOString()
    const raw=await page.evaluate(replay,{key,measureUs:task==='pilot'?2500000:0})
    const observed=await page.evaluate(()=>({userAgent:navigator.userAgent,devicePixelRatio,screen:[screen.width,screen.height]}))
    await page.waitForTimeout(800)
    raw.errors=errors
    await page.close()
    console.log(key,raw.commits,raw.issues,raw.hz,raw.frames.length,raw.dispatched,raw.planCount,raw.view,errors.slice(0,4))
    fs.writeFileSync(path.join(dir,channel+'-'+key+'.json'),JSON.stringify({key,state,raw,utc,observed,browser:browser.version(),os:os.release(),wallMs:clock()-started}))
  }
})
console.log('wallMs',clock()-begin)
