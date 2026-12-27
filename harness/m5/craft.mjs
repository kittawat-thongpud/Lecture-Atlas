import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import {host} from '../uniform/host.mjs'
const out=process.argv[2]
fs.mkdirSync(out,{recursive:true})
for(const channel of ['chrome','msedge'])await host(channel,async(browser,o)=>{
 const rows=[],errors=[]
 const page=async(w,h,dpr)=>{
  const p=await browser.newPage({viewport:{width:w,height:h},deviceScaleFactor:dpr})
  p.setDefaultTimeout(6000)
  p.on('pageerror',e=>errors.push(e.message))
  return p
 }
 for(const dpr of [1,2,3]){
  const p=await page(360,800,dpr)
  await p.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:'// Matrix host'}))
  await p.goto(o)
  for(const [width,height] of [[360,800],[800,360],[800,1280],[1280,800],[1440,900],[900,1440]]){
   await p.setViewportSize({width,height})
   const batch=await p.evaluate(async({dpr,width,height})=>{
    const {Tools}=await import('/L5/controls.js'),{cover}=await import('/L5/craft.js')
    const {ConfigResolver}=await import('/L1/config.js')
    const {defaults}=await import('/L1/generated/registry.js'),{Scope}=await import('/L1/scope.js')
    const now=()=>performance.now(),rows=[]
    for(const profile of ['ink-first','balanced','full-fidelity'])for(const scale of [1,1.5,2])for(const theme of ['light','dark','custom']){
      const n=rows.length+width/10+dpr
      const android=n%2===0,glass=(n+Math.floor(n/2))%2===0,texture=['plain','grain','linen'][Math.floor(n/3)%3]
      const reduced=n%5===0,layout=['centered','left','right','compact'][n%4]
      const opt={'render.pipeline.adaptivePreset':profile,'ui.theme.fontScale':scale,'ui.theme.mode':theme==='dark'?'dark':'light',
       'ui.theme.surface':glass?'glass':'matte','ui.theme.paperTexture':texture,'ui.ux.toolbarLayout':layout,
       'ui.theme.accent':theme==='custom'?'#106452':defaults['ui.theme.accent'],'ui.motion.reducedMotion':reduced?'reduce':'off'}
      const v=new ConfigResolver(now).resolve({platform:android?'android':'windows',performance:'balanced',
       capabilities:{pen:true,barrel:false,backend:'worker-2d',leaseLimit:4,ipcBytes:8388608,headerBytes:64,workers:4},
       layers:[{schemaVersion:1,scope:'UserGlobal',entries:Object.entries(opt).map(([id,value])=>({id,value}))}]},1).effective
      const scope=Scope.root(v,now),app=document.querySelector('#app')
      app.replaceChildren(document.querySelector('#canvas').content.cloneNode(true))
      const element=s=>app.querySelector(s),root=element('.studio')
      new Tools(v,document,window,root,scope,now,android)
      const label='แผนผังการบรรยาย บันทึก 学习笔记 Lecture'
      element('header strong').textContent=label
      const tile=cover(document,label,'27 Dec',undefined,.75,.25)
      tile.style.position='absolute';tile.style.visibility='hidden';root.append(tile)
      const controls=[...root.querySelectorAll('button')].filter(b=>b.offsetWidth)
      const min=Math.min(...controls.map(b=>Math.min(b.offsetWidth,b.offsetHeight)))
      const r=element('.dock').getBoundingClientRect(),drift=Math.abs((r.right+r.left)/2-width/2)
      const clipped=controls.filter(b=>b.scrollWidth>b.clientWidth+1||b.scrollHeight>b.clientHeight+1).map(b=>b.ariaLabel)
      const inBounds=[...root.querySelectorAll('.rail')].every(b=>{
       const q=b.getBoundingClientRect();return q.top>=0&&q.bottom<=height&&q.left>=0&&q.right<=width&&b.clientWidth>=min
      })
      const cv=tile.firstChild.getBoundingClientRect(),name=tile.querySelector('strong')
      const textOK=name.scrollWidth<=name.clientWidth+1&&name.scrollHeight<=name.clientHeight+1
      const style=getComputedStyle(root),rgb=x=>x.match(/[\d.]+/g).slice(0,3).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0)
      const a=rgb(style.color),b=rgb(getComputedStyle(element('header')).backgroundColor)
      const contrast=(Math.max(a,b)+.05)/(Math.min(a,b)+.05)
      const size=getComputedStyle(name).fontSize
      const icons=[...root.querySelectorAll('.dock svg')].every(s=>s.viewBox.baseVal.width&&s.clientWidth>0)
      const noScroll=document.documentElement.scrollWidth===width&&document.documentElement.scrollHeight===height
      const allReachable=controls.every(b=>{
        const rail=b.closest('.rail'),br=b.getBoundingClientRect(),rr=rail.getBoundingClientRect()
        if(layout==='compact'&&width>700&&b.closest('.wells'))return b.closest('.wells').clientWidth>=b.offsetWidth
        return br.left>=rr.left&&br.right<=rr.right&&br.top>=rr.top&&br.bottom<=rr.bottom
      })
      const ok=allReachable&&contrast>=4.5&&min>=(android?48:44)&&(!reduced||style.getPropertyValue('--duration')==='0ms')&&
       (!['centered','compact'].includes(layout)||drift<=1)&&noScroll&&inBounds&&!clipped.length&&textOK&&icons&&
       Math.abs(cv.width-cv.height)<1&&cv.width>0&&parseFloat(size)===scale*16
      rows.push({width,height,dpr,theme,profile,scale,android,layout,glass,texture,reduced,min,drift,clipped,inBounds,allReachable,icons,contrast,noScroll,size,textOK,ok})
      scope.close()
    }
    return rows
   },{width,height,dpr})
   rows.push(...batch)
   if(width===360&&dpr===2||width===1440&&dpr===1)await p.screenshot({path:out+'/'+channel+'-'+width+'.png'})
  }
  await p.close()
 }
 fs.writeFileSync(out+'/'+channel+'-matrix.json',JSON.stringify(rows))
 const bad=rows.filter(r=>!r.ok)
 console.log(channel,rows.length,'failed',bad.length,bad[0])
 assert.equal(bad.length,0)
 const p=await page(960,720,1)
 await p.goto(o);const pages=()=>p.locator('.reading-trigger').click(),click=k=>p.locator('[data-'+k+']').click()
 await pages()
 await p.locator('.reader select').selectOption('brush');await click('first')
 await click('element="Star"')
 const handle=p.locator('.element-handle'),size=(await handle.boundingBox()).width
 await click('scale="in"')
 await p.waitForTimeout(330);assert.equal((await handle.boundingBox()).width,size)
 await handle.click();await pages();await click('keep')
 await p.locator('[data-title]').fill('สมการ 一');await click('pin')
 await pages();await click('reuse');await handle.click()
 await p.reload();await pages()
 assert.equal(await p.locator('.dock [data-tool]').first().getAttribute('data-tool'),'brush')
 await p.getByText('สมการ 一').click()
 await pages()
 const load=async()=>{
  await p.locator('.reader input[type=file]').setInputFiles(path.join(process.env.ATLAS_FIXTURES,'slides.pdf'))
  await p.locator('.lm-pager').waitFor()
 }
 await load()
 await p.locator('.lm-pager button').last().click()
 await p.waitForFunction(()=>document.querySelector('.lm-pager span').textContent.startsWith('2 /'))
 await pages();await p.locator('[data-title]').fill('Review');await click('pin')
 await pages();await click('return');await pages();await load()
 assert.match(await p.locator('.lm-pager span').textContent(),/^2 /)
 await pages();await p.getByText('Review',{exact:true}).click()
 await pages();await click('return')
 const covers=await p.evaluate(async()=>{
   const {cover}=await import('/L5/craft.js')
   const tile=cover(document,'Lecture','Today','data:image/png;base64,AA==',.75,.25)
   const img=tile.querySelector('img')
   const position=img.style.objectPosition
   await new Promise(ok=>img.addEventListener('error',ok))
   return [position,!tile.querySelector('img')]
 })
 assert.deepEqual(covers,['75% 25%',true])
 assert.deepEqual(errors,[])
 fs.writeFileSync(out+'/'+channel+'-p1.json',JSON.stringify({errors,covers,size}))
 console.log(channel,'P1 OK')
 await p.close()
})
