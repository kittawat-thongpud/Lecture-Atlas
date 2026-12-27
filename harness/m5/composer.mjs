import assert from 'node:assert/strict'
import fs from 'node:fs'
import {host} from '../uniform/host.mjs'
const out=process.argv[2]
fs.mkdirSync(out,{recursive:true})
for(const channel of ['chrome','msedge'])await host(channel,async(browser,origin)=>{
 const errors=[],runs=[]
 for(const width of [360,800,1440]){
  const context=await browser.newContext({viewport:{width,height:800}})
  const tab=async()=>{
   const p=await context.newPage()
   p.setDefaultTimeout(4000);p.on('pageerror',e=>errors.push(e.message))
   await p.goto(origin)
   await p.getByRole('button',{name:'Settings',exact:true}).click()
   return p
  }
  const p=await tab(),q=sel=>p.locator('#composer '+sel)
  const apply=async(value,rev)=>{
    await q('[data-field] input').fill(String(value))
    await q('[data-apply]').click()
    await p.waitForFunction(r=>document.querySelector('#composer [role=status]').value.includes('Revision '+r+' ·'),rev)
  }
  assert.equal(await q('[data-scope] option').count(),7)
  assert.equal(await q('[data-category] option').count(),26)
  assert.equal(await p.evaluate(()=>document.activeElement.type),'search')
  await q('[data-category]').selectOption('')
  assert.equal(await q('[data-key]').count(),220)
  for(const impact of ['direct-hot-path','indirect','ui-only']){
    await q('[data-impact]').selectOption(impact);assert.ok(await q('[data-key]').count()>0)
  }
  await q('[data-impact]').selectOption('')
  await q('[type=search]').fill('tools.ink.width')
  await q('[data-key]').first().click()
  await q('[data-field] input').fill('6')
  await q('[data-try]').click()
  assert.match(await q('[data-preview] output').textContent(),/ = 6/)
  assert.notEqual(await q('dd').first().textContent(),'6')
  const other=width===800?await tab():null
  await apply(7,1)
  assert.equal(await q('dd').first().textContent(),'7')
  await p.screenshot({path:out+'/'+channel+'-'+width+'.png'})
  if(other){
   await other.locator('[data-key="tools.ink.width"]').click()
   await other.locator('[data-field] input').fill('9')
   await other.locator('[data-apply]').click()
   await other.locator('[data-rebase]').click()
   await other.waitForFunction(()=>document.querySelector('#composer [role=status]').value.includes('Revision 2 ·'))
   await other.close()
  }else{
   await q('[data-undo]').click()
   await p.waitForFunction(()=>document.querySelector('#composer [role=status]').value.includes('Revision 2 ·'))
   if(width<=720)await q('[data-back]').click()
   await q('[type=search]').fill('tileSizePx')
   await q('[data-key]').first().click();await apply(512,3)
  }
  await p.keyboard.press('Escape')
  await p.waitForFunction(()=>!document.querySelector('#composer').open&&document.activeElement?.ariaLabel==='Settings')
  await p.reload();await p.locator('.settings-trigger').click()
  await q('[type=search]').fill(width===800?'tools.ink.width':'tileSizePx')
  await q('[data-key]').first().click()
  assert.equal(await q('dd').first().textContent(),width===800?'9':'512')
  await p.mouse.click(2,2)
  assert.equal(await p.locator('#composer').isVisible(),false)
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth===innerWidth))
  runs.push(width);await context.close()
 }
 assert.deepEqual(errors,[])
 fs.writeFileSync(out+'/'+channel+'.json',JSON.stringify({runs,errors}))
 console.log(channel,'Settings OK',runs)
})
