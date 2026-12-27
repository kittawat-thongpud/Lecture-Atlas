const {start,old,current,out,phase}=require('./paired-ink.cjs')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {chromium}=require('playwright')
async function test(){
 const base=await start(old),url=await start(current),channel=process.env.CHANNEL||'chrome'
 fs.mkdirSync(out,{recursive:true})
 const browser=await chromium.launch({channel})
 const errors=[],evidence={phase,channel,legacy:[],modern:[]}
 const fresh=async url=>{
  const p=await browser.newPage({viewport:{width:1280,height:820}})
  p.setDefaultTimeout(5000)
  p.on('pageerror',e=>errors.push(e.message));await p.goto(url);return p
 }
 const a=await fresh(base),p=await fresh(url)
 const q=s=>p.locator(s),oldClick=async name=>a.getByRole('button',{name,exact:true}).first().click()
 const idle=()=>q('#desk[aria-busy=true]').waitFor({state:'detached'})
 const act=async (action,id)=>{await idle();await q((await q('#panel').isVisible()?'#panel ':'')+'[data-do="'+action+'"]'+(id?'[data-id="'+id+'"]':'')+':visible').first().click();await idle()}
 const submit=async()=>{await q('#panel .primary').last().click();await q('#panel').waitFor({state:'hidden'});await idle()}
 const make=async type=>{await act('new');await act('create',type);await submit()}
 const canvas=async()=>{await make('Canvas');await q('.studio.editor-ready').waitFor()}
 const draw=async()=>{await p.mouse.move(440,410);await p.mouse.down();await p.mouse.move(710,480,{steps:18});await p.mouse.up();await p.waitForTimeout(240)}
 try{
 if(phase==='F1'){
  await oldClick('App settings');await oldClick('Shortcuts');await a.locator('#shortcut-context').waitFor()
  evidence.legacy.push('Shortcut context')
  await act('settings');await q('#panel.preferences').waitFor()
  const key=q('[name="key-Toggle eraser"]')
  await key.focus();await key.press('KeyR');await submit()
  await p.reload();await canvas()
  const button=tool=>q('[data-tool="'+tool+'"][aria-pressed=true]').waitFor()
  const pen=detail=>p.evaluate(detail=>window.dispatchEvent(new CustomEvent('atlas-pen',{detail})),detail)
  await pen('doubleTap');await button('erase')
  await p.keyboard.press('r');await button('pen')
  await pen('squeeze');await button('erase')
  await pen('doubleTap');await button('pen')
  await pen('slideUp');await pen('attached')
  assert.equal(await p.locator('html').getAttribute('data-stylus'),'seen')
  await pen('detached');assert.equal(await p.locator('html').getAttribute('data-stylus'),'')
  await act('options');await pen('doubleTap');await button('pen')
  evidence.modern.push('remap persisted, synthetic double tap / squeeze, pen state, modal isolation')
 }
 if(phase==='F2'){
  for(const name of ['New','New Canvas','Insert','Insert shape'])await oldClick(name)
  await a.getByRole('button',{name:'Arrow',exact:true}).first().waitFor()
  const present=async (name)=>a.getByRole('button',{name,exact:true}).count()
  assert(await present('Triangle'));assert(await present('Star'))
  evidence.legacy.push('Arrow, Triangle, Star')
  await canvas()
  await act('insert');await act('shape');assert.equal(await q('[data-do=shapeAdd]').count(),18)
  await act('shapeAdd','Triangle')
  const joints=q('.selection .joint');await joints.first().waitFor()
  assert.equal(await joints.count(),3)
  const tip=await joints.first().boundingBox()
  await p.mouse.move(tip.x+8,tip.y+8);await p.mouse.down();await p.mouse.move(tip.x+42,tip.y-24,{steps:6});await p.mouse.up()
  await p.waitForTimeout(150)
  const after=await joints.first().boundingBox()
  assert(after.x>tip.x+25&&after.y<tip.y-20)
  await act('insert');await act('shape');await act('shapeAdd','Double arrow')
  assert.equal(await joints.count(),2)
  await act('properties');await act('lower')
  await act('properties');await act('raise')
  evidence.modern.push('18 shapes, triangle vertex dragged, double arrow endpoints and layer steps')
 }
 if(phase==='F3'){
  for(const name of ['New','New Canvas','Add page','Pages, page 2 of 2','Continuous'])await oldClick(name)
  await oldClick('Pages, page 2 of 2');await oldClick('Page 1')
  await a.locator('[data-sheet-index="1"]').waitFor()
  evidence.legacy.push('Continuous adjacent sheet')
  await canvas()
  await q('.wells button').first().click();await q('input[name=tone]').fill('#009966');await q('.atlas-colors .primary').click()
  await act('pageAdd');await q('[aria-label="2 / 2"]').waitFor()
  assert.equal(await q('.wells button').first().evaluate(x=>x.style.getPropertyValue('--tone')),'#009966')
  await act('go','pages');await act('go','long')
  await q('#app.stacked .studio.editor-ready').waitFor()
  const sheet=q('.paper').first()
  const second=await sheet.boundingBox()
  await p.mouse.move(520,470);await p.mouse.wheel(0,-Math.round(second.height+16))
  await q('.pageBar [aria-label="1 / 2"]').waitFor();await idle()
  const b=await sheet.boundingBox()
  await p.mouse.move(b.x+128,b.y+250);await p.mouse.down();await p.mouse.move(b.x+380,b.y+280,{steps:15});await p.mouse.up()
  assert.equal(await q('#app.stacked .dock [data-tool]').count(),6)
  await p.waitForTimeout(400)
  await act('go','pages');await act('go','read');await q('.studio.editor-ready').waitFor()
  await p.waitForFunction(()=>{const c=document.querySelector('[data-layer=committed]');return c&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0)})
  await act('insert');await act('addText');await q('#words').fill('One Two')
  await q('#words').evaluate(el=>el.setSelectionRange(0,3));await p.keyboard.press('Control+b')
  assert.equal(await q('#words').inputValue(),'**One** Two')
  await q('[name=texttag]').fill('quantum');await submit();await act('go','library');await q('#lookup').fill('quantum')
  await q('#results .names').first().waitFor()
  evidence.modern.push('persisted color, continuous page 1 committed ink, partial bold, object tag')
 }
 if(phase==='F4'){
  const {PDFDocument}=require('../node_modules/pdf-lib')
  const src=await PDFDocument.create()
  for(const term of ['Introduction','Spectral theorem'])src.addPage([500,600]).drawText(term,{x:44,y:460,size:24})
  const file={name:'pair.pdf',mimeType:'application/pdf',buffer:Buffer.from(await src.save())}
  await oldClick('Upload')
  const picker=a.waitForEvent('filechooser');await oldClick('PDF document');await (await picker).setFiles(file);await oldClick('Next')
  await a.locator('.atlas-text-content span').filter({hasText:'Spectral theorem'}).first().waitFor({state:'attached'})
  evidence.legacy.push('selectable PDF span on page 2')
  const pick=p.waitForEvent('filechooser');await act('import');await (await pick).setFiles(file)
  await q('.range').waitFor();await act('batch');await q('#lookup').fill('Spectral theorem')
  await q('.names[aria-label="pair.pdf"]').click();await q('[aria-label="2 / 2"]').waitFor()
  await act('options');await act('readOnly')
  const span=q('.pdf-text span').filter({hasText:'Spectral theorem'}).first();await span.waitFor()
  assert.equal(await span.evaluate(s=>getComputedStyle(s).userSelect),'text')
  await span.dblclick({position:{x:28,y:12}});assert((await p.evaluate(()=>getSelection().toString())).trim().length>0)
  await act('options');await act('ocrPage');await act('scan','en')
  const text=q('#scanText')
  await text.waitFor({timeout:24000})
  const raw=await text.inputValue()
  assert(raw.length>0)
  await text.fill(raw+' UniqueOCR');await submit()
  await act('go','library');await p.reload();await q('#lookup').fill('UniqueOCR')
  await q('.names[aria-label="pair.pdf"]').click();await q('[aria-label="2 / 2"]').waitFor()
  evidence.modern.push('indexed text jumps to page 2 before and after reload, selected PDF text',raw)
 }
 if(phase==='F5'){
  const lesson='<b style="color:teal">offline</b><script src="https://course.example.test/lesson.js"></script>'
  for(const page of [a,p])await page.route('https://course.example.test/lesson.js',r=>r.fulfill({status:200,contentType:'application/javascript',headers:{'Cross-Origin-Resource-Policy':'cross-origin','Access-Control-Allow-Origin':'*'},body:"document.querySelector('b').textContent='loaded lesson'"}))
  const rendered=page=>page.frameLocator('iframe[title="HTML preview"]').locator('b')
  await oldClick('New');await oldClick('New HTML');await a.getByLabel('HTML source',{exact:true}).fill(lesson)
  await rendered(a).filter({hasText:'loaded lesson'}).waitFor();evidence.legacy.push('external lesson script')
  await make('HTML');await q('#body').fill(lesson);await rendered(p).filter({hasText:'offline'}).waitFor()
  await act('source');assert(await q('#body').isHidden());await act('reload');await act('source')
  await act('options');await act('allowHost');await q('[name=origin]').fill('https://course.example.test/');await submit()
  await rendered(p).filter({hasText:'loaded lesson'}).waitFor()
  await act('go','library');await canvas();await act('pageAdd');await act('go','library')
  await make('Board');await act('insert');await act('reference')
  await q('[data-do=card]').filter({hasText:'HTML'}).first().click();await idle()
  await act('insert');await act('reference');await q('[data-do=card]').filter({hasText:'Canvas'}).first().click();await idle()
  await act('properties');await act('modify');await q('[name=display]').selectOption('Horizontal');await submit()
  await act('present');await p.frameLocator('#slide iframe').locator('b').filter({hasText:'offline'}).waitFor()
  await act('advance');await q('#slide.horizontal').waitFor();assert.equal(await q('#slide .poster').count(),2)
  await act('dismiss');await act('options');await act('output')
  const f=p.waitForEvent('download');await submit()
  const html=fs.readFileSync(await (await f).path(),'utf8')
  assert(html.includes('id="ref1"')&&html.includes('href="#ref0"')&&!html.includes('lesson.js'))
  evidence.modern.push('offline by default, explicit site, source toggle, horizontal two-page reference, slides, structured safe Board export')
 }
 if(phase==='F6'){
  const {createServer}=require('../services/prometheus-sync/server.cjs')
  const token=crypto.randomUUID(),directory=fs.mkdtempSync(path.join(require('os').tmpdir(),'atlas-pair-'))
  const server=createServer({directory,token}),endpoint=new URL(await start(server)).origin
  try{
   await a.getByRole('button',{name:'Sync',exact:true}).click()
   await a.getByLabel('Workspace pairing key').waitFor()
   evidence.legacy.push('pairing form (full offline collision test in linked-workspace.test.cjs)')
   const b=await fresh(url)
   const sync=async page=>{
    await page.locator('[data-do=sync]').click()
    await page.locator('[name=server]').fill(endpoint);await page.locator('[name=password]').fill(token)
    await page.locator('#panel .primary').click()
    try{await page.locator('#panel').waitFor({state:'hidden'})}catch(e){console.log(await page.locator('#panel').textContent());throw e}
    await page.locator('#desk[aria-busy=true]').waitFor({state:'detached'})
   }
   const go=async page=>{await page.locator('[data-do=go][data-id=library]:visible').first().click();await page.locator('#lookup').waitFor()}
   const open=async (page,name)=>page.locator('.names[aria-label="'+name+'"]').click()
   await canvas();await draw();await go(p)
   await make('Note');await q('#body').fill('initial');await go(p)
   await sync(p);await sync(b)
   await open(b,'Untitled Canvas')
   await b.waitForFunction(()=>{const c=document.querySelector('[data-layer=committed]');return c&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0)})
   await go(b)
   await b.context().setOffline(true)
   await open(b,'Untitled Note');await b.locator('#body').fill('offline b');await go(b)
   await open(p,'Untitled Note');await q('#body').fill('online a');await go(p);await sync(p)
   await b.context().setOffline(false);await sync(b);await sync(p)
   for(const page of [p,b])for(const [suffix,body] of [['','online a'],[' (conflict copy)','offline b']]){
    await open(page,'Untitled Note'+suffix);await page.locator('#body').waitFor()
    assert.equal(await page.locator('#body').inputValue(),body);await go(page)
   }
   const share=async()=>{await q('[aria-label="Details for Untitled Note"]').click();await act('collaborate')}
   await share();await q('[name=permission]').selectOption('edit');await q('#panel .primary').click()
   const link=await q('#panel input[readonly]').inputValue()
   const guest=await fresh(link),draft=guest.getByLabel('Document text')
   await draft.fill('guest edit');await guest.getByText('Save changes').click();await guest.getByText('Saved',{exact:true}).waitFor()
   await guest.getByLabel('Comment',{exact:true}).fill('check this');await guest.getByText('Post comment').click();await guest.getByText('check this').waitFor()
   const headers={Authorization:'Bearer '+new URL(link).hash.slice(1)}
   assert.equal((await fetch(endpoint+'/heads',{headers})).status,401)
   await submit();await sync(b);await open(b,'Untitled Note');await b.locator('#body').waitFor()
   assert.equal(await b.locator('#body').inputValue(),'guest edit')
   await share();assert((await q('#panel').textContent()).includes('check this'));await act('revoke')
   assert.equal((await fetch(endpoint+'/guest/read',{method:'POST',headers,body:'{}'})).status,403)
   evidence.modern.push('two profiles synced editable ink, divergent Note copies, guest edit + comment, denied workspace access and revoked link')
  } finally{server.closeAllConnections();server.close()}
 }
 if(phase==='F0'){
  a.on("dialog",d=>d.accept());const archive=path.join(__dirname,'fixtures','multi.atlas')
  assert(fs.existsSync(archive))
  await oldClick('Upload');await oldClick('Library backup…')
  await a.locator('#library-backup input[type=file]').setInputFiles(archive);await oldClick('Replace Library')
  await a.locator('strong[title="Untitled canvas"]:visible').first().click()
  await a.locator('[data-action="leave-board"]').waitFor()
  evidence.legacy.push('same .atlas opens')
  const pick=p.waitForEvent('filechooser');await act('import');await (await pick).setFiles(archive)
  const open=async()=>{await q('.names[aria-label*="canvas" i]').first().click();await q('.studio.editor-ready').waitFor()}
  await open();await act('go','library');await p.reload();await open()
  function spot(){
   const c=document.querySelector('[data-layer=committed]')
   if(!c)return false
   const ctx=c.getContext('2d'),img=ctx.getImageData(0,0,c.width,c.height),b=c.getBoundingClientRect()
   let x=0,y=0,n=0
   for(let i=3;i<img.data.length;i+=4)if(img.data[i]>24){const k=Math.floor(i/4);n++;x+=k%c.width;y+=Math.floor(k/c.width)}
   return n?{n,x:b.x+b.width*x/n/c.width,y:b.y+b.height*y/n/c.height}:false
  }
  await p.waitForFunction(spot);const before=await p.evaluate(spot)
  await q('[data-tool=erase]').click()
  await p.mouse.move(before.x,before.y-35);await p.mouse.down();await p.mouse.move(before.x,before.y+35,{steps:16});await p.mouse.up()
  await p.waitForTimeout(650)
  const after=await p.evaluate(spot);assert(!after||after.n<before.n)
  await act('go','library');await p.reload();await open();await p.waitForTimeout(550)
  const back=await p.evaluate(spot);assert((back.n||0)===(after.n||0))
  await act('go','library');await act('backup')
  const down=p.waitForEvent('download');await q('#backupLib').click()
  const backup=await (await down).path()
  await make('Note');await act('go','library')
  const count=await q('.names').count()
  const restore=async accept=>{
    await act('backup')
    const dialog=p.waitForEvent('dialog').then(d=>accept?d.accept():d.dismiss())
    const file=p.waitForEvent('filechooser');await q('#restoreLib').click()
    await (await file).setFiles(backup);await dialog
  }
  await restore(false);assert.equal(await q('.names').count(),count)
  const safety=p.waitForEvent('download');await restore(true);assert((await safety).suggestedFilename().includes('Before restore'))
  await p.waitForFunction(n=>document.querySelectorAll('.names').length===n,count-1)
  evidence.modern.push({before,after,back},'eraser after reload, cancelled restore preserved docs, replacement with safety backup')
 }
 if(phase==='F7'){
  await oldClick('New');await oldClick('New Canvas');await oldClick('Brush')
  const long=async page=>{
   await page.mouse.move(300,410);await page.mouse.down()
   for(let i=0;i<18;i++)await page.mouse.move(320+30*i,i%2?470:365,{steps:14})
   await page.mouse.up();await page.waitForTimeout(500)
  }
  await long(a)
  evidence.legacy.push('continuous 252 move brush stroke')
  await canvas();await q('[data-tool=brush]').click();await long(p)
  await act('go','library')
  await act('new');await act('create','Folder');await submit()
  await q('.names[aria-label="Untitled Canvas"]').focus();await p.keyboard.press('Control+x')
  await q('.names[aria-label="Untitled Folder"]').click();await idle();await p.keyboard.press('Control+v')
  await q('.names[aria-label="Untitled Canvas"]').click();await q('.studio.editor-ready').waitFor()
  await p.waitForFunction(()=>{const c=document.querySelector('[data-layer=committed]');return c&&c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v>0)})
  await act('options');await act('paper');await q('select[name=profile]').selectOption('A4');await q('select[name=orientation]').selectOption('Portrait')
  assert.equal(await q('[name=anchor] option').count(),9);assert(+await q('[name=w]').inputValue()<+await q('[name=h]').inputValue())
  await act('dismiss')
  const result=await p.evaluate(async()=>{
   const {LivePlane}=await import('/L5/live-plane.js'),{paint}=await import('/L3/paint.js'),{defaults:v,INK_CHUNK}=await import('/L1/generated/registry.js')
   function plane(w,h){const el=document.createElement('canvas');el.width=w;el.height=h;return {el,c:el.getContext('2d'),ratio:1}}
   const full=plane(840,410),scratch=plane(240,200),screen=plane(840,410),reference=plane(840,410)
   const run=plane(180,180),brush=new LivePlane(full,scratch,{width:840,height:410},run),chunks=[]
   const s={id:'long',z:0,start:0,count:0,chunks,style:{tool:'brush',width:14,color:'#1133ff',seed:1,opacity:1}}
   const now=()=>performance.now(),box={left:0,top:0,right:840,bottom:410}
   let frames=0
   for(let i=0;i<512;i++){
    const j=i%INK_CHUNK
    if(!j)chunks.push(Object.fromEntries(['x','y','pressure','dt','tiltX','tiltY'].map(k=>[k,new Float32Array(INK_CHUNK)])))
    const c=chunks.at(-1);c.x[j]=55+i*1.4;c.y[j]=210+50*Math.sin(i*.035);c.dt[j]=5*i;c.pressure[j]=.4+i/1024;s.count++
    if(i>INK_CHUNK&&i%5===1){const k=s.count-Math.ceil(Math.max(1,v['render.inkVisuals.taperLength']));if(!brush.taper(box,s,k,20,v,now))throw Error('no incremental path');frames++}
   }
   s.count=512;paint(reference.c,s,[],v,now)
   const t=scratch.c.getTransform()
   const location=run.c.getTransform()
   screen.c.drawImage(full.el,0,0);screen.c.drawImage(run.el,-location.e,-location.f);screen.c.drawImage(scratch.el,-t.e,-t.f)
   const bits=o=>o.c.getImageData(0,0,840,410).data,x=bits(reference),y=bits(screen)
   let missing=0,extra=0,visible=0;for(let i=3;i<x.length;i+=4){if(x[i]>32)visible++;if(x[i]>32&&y[i]===0)missing++;if(y[i]>32&&x[i]===0)extra++}
   brush.clear()
   const clean=()=>bits(full).every(v=>!v)&&bits(scratch).every(v=>!v)&&bits(run).every(v=>!v)
   if(!clean())throw Error('Brush planes retained ink')
   const committed=plane(840,410)
   let predictedFrames=0
   for(let count=8;count<512;count+=8){
    s.count=count
    const k=count-Math.ceil(Math.max(1,v['render.inkVisuals.taperLength']))
    if(!brush.taper(box,s,k,20,v,now,{x:55+count*1.4,y:260}))throw Error('prediction fallback')
    predictedFrames++
   }
   s.count=512
   const from=brush.copyPrefix(committed)
   paint(committed.c,s,[],v,now,from)
   brush.clear()
   const z=bits(committed)
   let committedMissing=0,predictionLeak=0
   for(let i=3;i<x.length;i+=4){
    if(x[i]>32&&z[i]===0)committedMissing++
    if(z[i]>32&&x[i]===0)predictionLeak++
   }
   return {visible,missing,extra,frames,cleared:clean(),predictedFrames,from,committedMissing,predictionLeak}
  })
  assert(result.from>0&&result.committedMissing===0&&result.predictionLeak===0&&result.frames>40&&result.visible>0&&result.missing===0&&result.extra===0&&result.cleared,JSON.stringify(result))
  const insertGif=async()=>{
    await act('insert');await act('image');const pick=p.waitForEvent('filechooser');await act('device')
    await (await pick).setFiles({name:'dots.gif',mimeType:'image/gif',buffer:Buffer.from('47494638396101000100800000ff00000000ff21ff0b4e45545343415045322e30030100000021f904000a0000002c000000000100010000020244010021f904000a0000002c00000000010001000002024c01003b','hex')})
    await q('.animated[src]').waitFor()
  }
  await insertGif()
  await p.waitForFunction(()=>{
   const poster=document.querySelector('.paper .artwork'),gif=document.querySelector('.paper .animated[src]')
   return gif?.naturalWidth&&getComputedStyle(gif).visibility==='visible'&&getComputedStyle(poster).visibility==='hidden'
  })
  assert(await p.evaluate(()=>{
   const c=document.querySelector('.paper .artwork')
   return c.getContext('2d').getImageData(0,0,c.width,c.height).data.some((v,i)=>i%4===3&&v)
  }),'static preview missing while animated GIF is visible')
  await act('go','library');await make('Board');await act('insert');await act('reference');await act('card')
  await q('#selection').waitFor();assert.equal(await q('.animated').count(),0)
  assert.equal(await q('.paper .artwork').isVisible(),true,'static Board card hidden')
  await act('properties');await act('inline');await q('.animated[src]').waitFor()
  await act('exitCard');await q('[data-do=present]').waitFor();assert.equal(await q('.animated').count(),0)
  await insertGif()
  evidence.modern.push('252 move brush survives folder cut/paste and reopen, paper profiles, active GIF vs static card',result)
 }
 // NEXT
 assert.equal(errors.length,0,JSON.stringify(errors));assert(evidence.legacy.length&&evidence.modern.length)
 evidence.ok=true
 }catch(e){console.log('UI', (await p.locator('body').innerText()).slice(-260));await p.screenshot({path:path.join(out,phase+'-failure.png')});throw e}
 finally{console.log(evidence);fs.writeFileSync(path.join(out,phase+'-'+channel+'-checks.json'),JSON.stringify(evidence,null,2));await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{current.close();old.close()})
