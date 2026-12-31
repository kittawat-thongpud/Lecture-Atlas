// Exercise real input and inspect both the composited screen and the export.
// Oldest to newest: black pen, green image, magenta pen, animated image,
// cyan pen. An implementation with a fixed pen z-index fails either end.
const {start,current,out}=require('./paired-ink.cjs')
const {chromium}=require('playwright')
const {transparentGif}=require('./gif-layers.cjs')
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
async function run(){
 const browser=await chromium.launch({channel:process.env.CHANNEL||'msedge'})
 fs.mkdirSync(out,{recursive:true})
 const errors=[]
 try{
  const page=await browser.newPage({viewport:{width:1280,height:820}})
  page.setDefaultTimeout(8000)
  page.on('pageerror',e=>errors.push(e.message))
  const q=s=>page.locator(s),idle=()=>q('#desk[aria-busy=true]').waitFor({state:'detached'})
  async function act(a,id){
   await idle()
   const scope=await q('#panel').isVisible()?'#panel ':''
   await q(scope+'[data-do='+a+']'+(id?'[data-id="'+id+'"]':'')+':visible').first().click()
   await idle()
  }
  await page.goto(await start(current))
  await page.evaluate(async()=>{
   const {Editor}=await import('/L5/desk/editor.js')
   const sheet=Editor.prototype.sheet
   Editor.prototype.sheet=function(...args){window.ed=this;return sheet.apply(this,args)}
  })
  await act('new');await act('create','Canvas');await q('#panel .primary').click();await idle()
  await q('.studio.editor-ready').waitFor()
  const settle=async()=>{await idle();await q('.studio.editor-ready').waitFor();await page.evaluate(async()=>{await ed.objects.loaded();await ed.view.finishTiles()})}
  const add=async(gif=false)=>{
   await page.evaluate(async data=>{
    const obj=ed.objects,p=obj.p,c=document.createElement('canvas')
    c.width=c.height=64;const ctx=c.getContext('2d');ctx.fillStyle='#009933';ctx.fillRect(0,0,64,64)
    const file=data?new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/gif'}):await new Promise(ok=>c.toBlob(ok))
    await obj.photo(file)
    Object.assign(p.items.at(-1),{x:p.w*.25,y:p.h*.3,w:p.w*.5,h:p.h*.4})
    obj.sel.deselect();await obj.save()
   },gif?transparentGif().toString('base64'):null)
   if(gif)await playing()
   await settle()
  }
  const playing=()=>page.waitForFunction(()=>[...document.querySelectorAll('.animated[src]')].some(el=>el.naturalWidth&&getComputedStyle(el).visibility==='visible'))
  const point=async(x,y)=>page.evaluate(([x,y])=>{
   const {cam}=ed.view,p=ed.objects.p
   return [Math.round(cam.x+x*p.w*cam.zoom),Math.round(cam.y+y*p.h*cam.zoom)]
  },[x,y])
  async function pen(y,color,live=false){
   await page.evaluate(color=>{ed.objects.sel.deselect();ed.view.tools.resize(12);ed.view.tools.setColor(color)},color)
   const m=page.mouse
   await m.move(...await point(.18,y));await m.down();await m.move(...await point(.82,y),{steps:15})
   if(live){await page.waitForTimeout(70);await check('down',[[.37,y,color],[.63,y,color]],true)}
   await m.up();await settle()
  }
  async function check(label,points,screen=false){
   const source=screen?(await page.screenshot({path:path.join(out,label+'.png')})).toString('base64'):null
   const colors=await page.evaluate(async({points,source})=>{
    const cam=ed.view.cam,p=ed.objects.p
    let c
    if(source){
     const bmp=await createImageBitmap(await (await fetch('data:image/png;base64,'+source)).blob())
     c=new OffscreenCanvas(bmp.width,bmp.height).getContext('2d')
     c.drawImage(bmp,0,0);bmp.close()
    }else c=ed.view.covers.exportPage().getContext('2d')
    return points.map(([x,y])=>{
     const pos=source?[cam.x+x*p.w*cam.zoom,cam.y+y*p.h*cam.zoom]:[x*c.canvas.width,y*c.canvas.height]
     return '#'+[...c.getImageData(...pos,1,1).data].slice(0,3).map(b=>b.toString(16).padStart(2,'0')).join('')
    })
   },{points,source})
   for(const [i,[x,y,col]] of points.entries())assert.equal(colors[i],col,label+' at '+x+','+y+' got '+colors)
  }
  const green='#009933',pink='#dd11cc',cyan='#00ccee',dark='#202030',red='#ff0000'
  await pen(.4,dark);await add()
  await check('image above old pen',[[.37,.4,green],[.21,.4,dark]])
  await pen(.5,pink,true)
  await check('image-pen',[[.37,.4,green],[.37,.5,pink]],true)
  await add(true);await pen(.6,cyan,true)
  const expected=[[.37,.4,red],[.63,.4,green],[.37,.5,red],[.63,.5,pink],[.37,.6,cyan],[.63,.6,cyan]]
  await check('gif-pen',expected.slice(-2),true)
  await check('export',expected)
  const history=async a=>{await q('[data-action='+a+']').click();await page.waitForTimeout(90);await settle()}
  await history('undo');await check('undo stroke',[[.37,.6,red],[.63,.6,green]])
  await history('redo');await check('redo stroke',expected)
  console.log('PASS live and committed pen, alternating photo/GIF/ink, snapshot and undo/redo')
  await act('select')
  await page.mouse.click(...await point(.37,.6))
  await page.waitForFunction(()=>ed.objects.sel.ink.length===1&&!ed.objects.sel.items.length)
  await page.evaluate(()=>{ed.objects.sel.clear();ed.objects.sel.select([ed.objects.p.items[1]])})
  const order=async name=>{await act('properties');await act(name);await settle();await playing()}
  await order('front');await check('bring front',[[.37,.6,red]])
  await order('backward');await check('send back',[[.37,.4,green],[.37,.5,pink],[.37,.6,cyan]])
  await check('still-over-gif',[[.37,.4,green],[.63,.4,green],[.37,.5,pink],[.63,.6,cyan]],true)
  await history('undo');await playing();await check('undo order',[[.37,.6,red]])
  await history('undo');await playing();await check('original order',expected)
  console.log('PASS tap selects upper ink, bring front, send back and undo order')
  await act('pageAdd');await act('prev');await settle();await playing();await check('return',expected)
  await act('go','pages');await act('go','long');await act('next');await act('prev')
  await settle();await playing();await check('continuous',expected)
  await act('go','library')
  await page.evaluate(()=>ed.cache.close())
  await q('.names[aria-label="Untitled Canvas"]').first().click();await settle();await playing()
  await check('cold read',expected)
  await check('reopen-screen',expected.slice(-2),true)
  assert.deepEqual(errors,[])
  console.log('PASS Single/Continuous, cold document reopen, visible pixels and export')
 }finally{await browser.close();current.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
