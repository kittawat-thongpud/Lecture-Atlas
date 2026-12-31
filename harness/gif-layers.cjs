// Two transparent frames with disjoint marks. A red AND a blue mark in
// the same screenshot reveals a poster under the moving image.
const {start,current,out}=require('./paired-ink.cjs')
const {chromium}=require('playwright')
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
function transparentGif(){
 const w=16,h=8
 const data=[...Buffer.from('GIF89a'),w,0,h,0,129,0,0,0,0,0,255,0,0,0,0,255,255,255,255,
  33,255,11,...Buffer.from('NETSCAPE2.0'),3,1,0,0,0]
 for(const index of [1,2]){
  const packed=[]
  let bits=0,n=0
  function emit(code){
   bits|=code<<n;n+=3
   if(n>=8){packed.push(bits&255);bits>>>=8;n-=8}
  }
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   emit(4);emit((x<w/2)===(index===1)?index:0)
  }
  emit(5);if(n)packed.push(bits)
  data.push(33,249,4,9,18,0,0,0,44,0,0,0,0,w,0,h,0,0,2,packed.length,...packed,0)
 }
 return Buffer.from([...data,59])
}
async function run(){
 const browser=await chromium.launch({channel:process.env.CHANNEL||'msedge'})
 const errors=[],label=process.env.SITE?'before':'after',gif=transparentGif()
 fs.mkdirSync(out,{recursive:true})
 fs.writeFileSync(path.join(out,'transparent.gif'),gif)
 try{
  const page=await browser.newPage({viewport:{width:1280,height:820}})
  page.setDefaultTimeout(7000)
  page.on('pageerror',e=>errors.push(e.message))
  const q=s=>page.locator(s),idle=()=>q('#desk[aria-busy=true]').waitFor({state:'detached'})
  async function act(what,id){
   await idle()
   const scope=await q('#panel').isVisible()?'#panel ':''
   await q(scope+'[data-do='+what+']'+(id?'[data-id="'+id+'"]':'')+':visible').first().click()
   await idle()
  }
  await page.goto(await start(current))
  await page.evaluate(async()=>{
   const {Editor}=await import('/L5/desk/editor.js')
   const orig=Editor.prototype.sheet
   Editor.prototype.sheet=function(...args){window.editor=this;return orig.apply(this,args)}
  })
  await act('new');await act('create','Canvas');await q('#panel .primary').click();await idle()
  await q('.studio.editor-ready').waitFor()
  await page.evaluate(async base64=>{
   const {make}=await import('/L5/desk/art.js')
   const obj=editor.objects,p=obj.p
   window.insertGif=async(x,y)=>{
    const file=new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],{type:'image/gif'})
    await obj.photo(file)
    Object.assign(p.items.at(-1),{x:p.w*x,y:p.h*y,w:p.w*.23,h:p.h*.24})
    obj.sel.clear();await obj.save()
   }
   window.addText=async()=>{
    p.items.push(Object.assign(make('Text','Lecture',p.w*.69,p.h*.49),{color:'#087222'}))
    await obj.save()
   }
   await insertGif(.28,.35)
  },gif.toString('base64'))
  const playing=async n=>page.waitForFunction(n=>[...document.querySelectorAll('.animated[src]')].filter(el=>el.naturalWidth&&getComputedStyle(el).visibility==='visible').length===n,n)
  await playing(1)
  await page.evaluate(()=>addText())
  const seen=new Set()
  for(let i=0;i<20&&seen.size<2;i++){
   const box=await q('.animated').first().boundingBox()
   const image=await page.screenshot({clip:box})
   const marks=await page.evaluate(async data=>{
    const bitmap=await createImageBitmap(await (await fetch('data:image/png;base64,'+data)).blob())
    const ctx=new OffscreenCanvas(bitmap.width,bitmap.height).getContext('2d')
    ctx.drawImage(bitmap,0,0);bitmap.close()
    const rgb=x=>ctx.getImageData(ctx.canvas.width*x,ctx.canvas.height/2,1,1).data
    const a=rgb(.25),b=rgb(.75)
    return [a[0]>200&&a[1]<50,b[2]>200&&b[1]<50]
   },image.toString('base64'))
   const key=marks.join('-')
   if(!seen.has(key))fs.writeFileSync(path.join(out,label+'-'+key+'.png'),image)
   assert(!marks.every(Boolean),'poster and GIF visible together on a mixed page')
   if(marks.some(Boolean))seen.add(key)
   await page.waitForTimeout(55)
  }
  assert.equal(seen.size,2,'both animation phases must be visible')
  console.log('PASS single visible frame with transparent GIF and text')
  await page.evaluate(async()=>{
   const cache=editor.cache,original=cache.motion.bind(cache)
   cache.motion=(...args)=>new Promise(resolve=>window.resume=()=>resolve(original(...args)))
   await insertGif(.28,.65)
   cache.motion=original
  })
  const inspect=()=>page.evaluate(()=>{
   const obj=editor.objects,p=obj.p,layer=obj.art.layer,c=layer.getContext('2d'),snapshot=editor.view.covers.exportPage()
   const probe=(canvas,item)=>{
    const x=(item.x+item.w*.25)/p.w,y=(item.y+item.h*.5)/p.h
    const [r,g,b,a]=canvas.getContext('2d').getImageData(x*canvas.width,y*canvas.height,1,1).data
    return r>200&&g<40&&b<40&&a>200
   }
   const images=p.items.filter(o=>o.kind==='Image')
   const text=c.getImageData(p.w*.68,p.h*.47,p.w*.31,p.h*.18).data.some((v,i)=>i%4===3&&v>0)
   return {posters:images.map(o=>probe(layer,o)),exported:images.map(o=>probe(snapshot,o)),text}
  })
  assert.deepEqual(await inspect(),{posters:[false,true],exported:[true,true],text:true})
  await page.evaluate(()=>resume())
  await playing(2)
  const mixed={posters:[false,false],exported:[true,true],text:true}
  assert.deepEqual(await inspect(),mixed)
  await page.evaluate(()=>{
   const obj=editor.objects,item=obj.p.items[0]
   obj.sel.preview.objects([item],[{...item,angle:27,x:item.x*.42}])
  })
  assert(await q('.animated').first().evaluate(el=>el.style.transform.includes('27deg')))
  await page.evaluate(()=>editor.objects.sel.preview.restore())
  assert.deepEqual(await inspect(),mixed)
  console.log('PASS per-GIF delayed URL, static export, drag rotation and cancel')
  await act('pageAdd');await act('prev');await playing(2)
  assert.deepEqual(await inspect(),mixed)
  await act('go','pages');await act('go','long');await act('next');await act('prev')
  await playing(2)
  assert.deepEqual(await inspect(),mixed)
  assert.equal(await q('.animated').count(),2)
  assert.deepEqual(errors,[])
  console.log('PASS Single and Continuous page reactivation')
 }finally{await browser.close();current.close()}
}
module.exports={transparentGif}
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1})
