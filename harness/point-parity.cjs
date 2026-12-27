// Run alongside live-tools.cjs with LEG pointing at a v0.4.49 checkout.
const {old,current,start,out}=require('./paired-ink.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')

// Measure actual transparent pixels in the ink plane, excluding the cursor.
function gap(){
 const canvas=document.querySelector('canvas.lui-ink,canvas[data-layer=committed]')
 const rect=canvas.getBoundingClientRect(),sx=canvas.width/rect.width
 const y=Math.floor((400-rect.top)*canvas.height/rect.height)
 const alpha=canvas.getContext('2d').getImageData(0,y,canvas.width,1).data
 let left=Math.floor((640-rect.left)*sx),right=left
 while(left>0&&alpha[left*4+3]<128)left--
 while(right<canvas.width&&alpha[right*4+3]<128)right++
 return Math.max(0,(right-left-1)/sx)
}
async function measure(browser,legacy){
 const p=await browser.newPage({viewport:{width:1280,height:800}})
 p.setDefaultTimeout(5000)
 try{
  await p.goto(await start(legacy?old:current))
  if(legacy){
   for(const name of ['New','New Canvas'])await p.getByRole('button',{name,exact:true}).first().click()
  }else{
   for(const selector of ['[data-do=new]','#panel [data-do=create][data-id=Canvas]','#panel .primary'])
    await p.locator(selector).first().click()
   await p.locator('.studio.editor-ready').waitFor()
  }
  const tip=p.locator('.lui-ink-cursor,.tool-tip').first()
  const select=async id=>{
   const button=p.locator('[data-tool='+id+']').first()
   if(await button.getAttribute('aria-pressed')!=='true')await button.click()
   await p.mouse.move(641,415);await p.mouse.move(640,415)
   await tip.waitFor()
   return tip.evaluate(el=>{
    const css=getComputedStyle(el)
    return [parseFloat(css.width),parseFloat(css.height),css.borderStyle]
   })
  }
  const tools={}
  for(const name of ['pen','pencil','fountain','brush','marker','erase'])tools[name]=await select(name)
  await select('pen')
  await p.mouse.move(423,400);await p.mouse.down()
  await p.mouse.move(850,400,{steps:36});await p.mouse.up()
  await p.waitForTimeout(300)
  const before=await p.evaluate(gap)
  await select('erase');await p.mouse.move(640,400);await p.mouse.down()
  await p.waitForTimeout(240)
  const during=await p.evaluate(gap)
  await p.mouse.up();await p.waitForTimeout(240)
  return {legacy,tools,before,during,after:await p.evaluate(gap)}
 }finally{await p.close()}
}
async function main(){
 const browser=await chromium.launch({channel:process.env.CHANNEL||'msedge'})
 try{
  const results=[await measure(browser,true),await measure(browser,false)]
  fs.mkdirSync(out,{recursive:true})
  fs.writeFileSync(path.join(out,'Point-comparison.json'),JSON.stringify(results,null,2))
  console.log(JSON.stringify(results))
  assert.deepEqual(results[0].tools,results[1].tools)
  for(const row of results){
   assert.equal(row.before,0)
   assert(Math.abs(row.during-24)<=1)
   assert(Math.abs(row.after-24)<=1)
  }
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{old.close();current.close()})
