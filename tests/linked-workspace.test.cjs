const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');
const {createPreviewServer} = require('../preview.cjs');
const {createServer} = require('../sync/server.cjs');
const {PDFDocument,StandardFonts} = require('../web/export/pdf-lib-1.17.1.min.js');

async function listen(t,server) {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return 'http://127.0.0.1:'+server.address().port;
}
async function app(t) {
  const url=await listen(t,createPreviewServer());
  const browser=await chromium.launch({channel:process.env.LECTURE_BROWSER_CHANNEL}); t.after(()=>browser.close());
  return async ()=>{
    const ctx=await browser.newContext({viewport:{width:1060,height:800}});
    const p=await ctx.newPage();p.setDefaultTimeout(8000);
    const errors=[];p.on('pageerror',e=>errors.push(e.message));t.after(()=>assert.deepEqual(errors,[]));
    await p.goto(url);return p;
  };
}
const btn=(p,name)=>p.getByRole('button',{name,exact:true});
async function note(p,title,body) {
  await btn(p,'New').click();await btn(p,'New note').click();
  await p.getByLabel('Document title').fill(title);await p.getByLabel('Note body').fill(body);
}
async function links(p) {await p.locator('main[data-screen="mini"]:not([hidden])').getByLabel('Document menu').click();await btn(p,'Links and sharing').click();}
async function choose(p,kind,title) {
  await p.evaluate(async ([kind,title])=>{
    const doc=(await lectureWorkspace.documents.list({kind})).find(d=>d.title===title);
    if(!doc) throw Error('Missing '+title);await lectureWorkspace.documents.open(doc,'library');
  },[kind,title]);
}
test('PDF ink stays editable in export, search jumps, Note links return and generate backlinks',async t=>{
  const p=await (await app(t))();
  const source=await PDFDocument.create(), font=await source.embedFont(StandardFonts.Helvetica);
  for(const word of ['first page','spectral theorem'])source.addPage([360,450]).drawText(word,{x:36,y:350,size:19,font});
  const picker=p.waitForEvent('filechooser');await btn(p,'Upload').click();await btn(p,'PDF document').click();
  await (await picker).setFiles({name:'Math.pdf',mimeType:'application/pdf',buffer:Buffer.from(await source.save())});
  await btn(p,'Next').click();await p.getByText('Page 2 of 2',{exact:true}).waitFor();
  await p.waitForFunction(()=>document.querySelector('.atlas-pdf-ink')?.width>300);
  for (const [i,name] of ['Pen','Highlighter'].entries()){
    await p.getByLabel('PDF tool').selectOption(name);
    const box=await p.locator('.atlas-pdf-ink').boundingBox();
    await p.mouse.move(box.x+50,box.y+50+i*20);await p.mouse.down();await p.mouse.move(box.x+130,box.y+90+i*20,{steps:6});await p.mouse.up();
  }
  const annotations=await p.evaluate(async ()=>{
    await lectureMiniApps.whenSaved();
    const doc=await lectureMiniApps.record(lectureMiniApps.location().id);
    const pdf=await lectureMiniApps.readPdf(await lectureMiniApps.output(doc).file());
    try {const page=await pdf.getPage(2);return [(await page.getAnnotations()).map(a=>a.subtype),(await page.getTextContent()).items.map(x=>x.str).join(' ')];}
    finally{await pdf.destroy();}
  });
  assert.deepEqual(annotations,[['Ink','Ink'],'spectral theorem']);
  await p.getByLabel('PDF tool').selectOption('Read');
  const selectable=p.locator('.atlas-text-content span').filter({hasText:'spectral theorem'}).first();
  await selectable.waitFor({state:'attached'});
  assert.equal(await selectable.evaluate(e=>getComputedStyle(e).userSelect),'text');
  await links(p);await btn(p,'Save this location').click();await btn(p,'Close').click();await btn(p,'Back').click();
  await note(p,'Lecture','Proof follows.');await links(p);await btn(p,'Insert link to Math · Page 2').click();
  await btn(p,'Math · Page 2').click();await p.getByText('Page 2 of 2',{exact:true}).waitFor();
  await links(p);await btn(p,'Lecture').waitFor();await btn(p,'Close').click(); await btn(p,'Back').click();
  assert.match(await p.getByLabel('Note body').inputValue(),/\(atlas:/);
  await btn(p,'Back').click();await p.reload();await btn(p,'Search contents').click();
  await p.getByRole('searchbox',{name:'Search document contents'}).fill('spectral');
  await p.getByRole('button',{name:/Math · Page 2.*spectral/}).click();await p.getByText('Page 2 of 2',{exact:true}).waitFor();
});
test('Canvas content search indexes the edited page and follows its stable page ID',async t=>{
  const page=await (await app(t))();
  await btn(page,'New').click();await btn(page,'New Canvas').click();
  async function write(text) {
    await btn(page,'Insert').click();await btn(page,'Insert text').click();
    await page.getByLabel('Canvas text box').fill(text);
    await btn(page,'Done editing text').click();
  }
  await write('first theorem');
  await btn(page,'Add page').click();
  await write('second theorem');
  const second=await page.evaluate(()=>lectureCanvas.location().at.pageId);
  await page.evaluate(()=>lectureShowScreen('library'));await btn(page,'Search contents').click();
  await page.getByLabel('Search document contents').fill('second theorem');
  await page.getByRole('button',{name:/Page 2.*second theorem/}).click();
  assert.equal(await page.evaluate(()=>lectureCanvas.location().at.pageId),second);
  const versions=await page.evaluate(async()=>{const [c]=await lectureWorkspace.documents.list({kind:'canvas'});return c.pageVersions;});
  await write('edited page two');
  await page.evaluate(()=>lectureShowScreen('library'));
  const fresh=await page.evaluate(async()=>{await lectureCanvas.whenSaved();const [c]=await lectureWorkspace.documents.list({kind:'canvas'});return c.pageVersions;});
  assert.equal(versions[0],fresh[0]);assert.notEqual(versions[1],fresh[1]);
  await btn(page,'Search contents').click();await page.getByLabel('Search document contents').fill('edited page two');
  await page.getByRole('button',{name:/Page 2.*edited page two/}).click();
});
test('a scanned PDF can be read and searched offline after restarting the editor',async t=>{
  const p=await (await app(t))();
  const png=await p.evaluate(()=>{
    const c=document.createElement('canvas');c.width=800;c.height=160;
    const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);
    ctx.fillStyle='#000';ctx.font='52px Arial';ctx.fillText('Lecture Atlas',32,95);return c.toDataURL().split(',')[1];
  });
  const pdf=await PDFDocument.create(), page=pdf.addPage([400,80]);
  page.drawImage(await pdf.embedPng(Buffer.from(png,'base64')),{x:0,y:0,width:400,height:80});
  await btn(p,'Upload').click();const picker=p.waitForEvent('filechooser');await btn(p,'PDF document').click();
  await (await picker).setFiles({name:'Scan.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())});
  await p.getByText('Page 1 of 1',{exact:true}).waitFor();await links(p);
  await btn(p,'Read scanned page with OCR').click();
  await p.getByRole('dialog').getByRole('status').filter({hasText:/lecture/i}).waitFor({timeout:90000});
  await btn(p,'Close').click();await btn(p,'Back').click();await p.reload();
  await btn(p,'Search contents').click();await p.getByLabel('Search document contents').fill('Lecture');
  await p.getByRole('button',{name:/Scan · Page 1/}).click();
  await p.getByText('Page 1 of 1',{exact:true}).waitFor();
});
test('Board slide order survives reopening and editing a source returns to the same step',async t=>{
  const p=await (await app(t))();
  for(const name of ['Alpha','Beta']){await note(p,name,'Slide '+name);await btn(p,'Back').click();}
  await btn(p,'New').click();await btn(p,'New Board').click();
  for(const name of ['Alpha','Beta']){
    await btn(p,'Add reference').click();await p.getByRole('dialog').getByRole('button').filter({hasText:name}).click();
  }
  await btn(p,'Present').click();await btn(p,'Move up').last().click();await btn(p,'Start presentation').click();
  const stage=p.locator('.atlas-stage');assert.equal(await stage.locator('h2').textContent(),'Beta');
  await btn(stage,'Next').click();await btn(stage,'Open source').click();
  await p.getByLabel('Note body').fill('Revised Alpha');
  await p.evaluate(async()=>{const other=(await lectureWorkspace.documents.list({kind:'note'})).find(d=>d.title==='Beta');await lectureLinks.go(other);});
  await p.getByLabel('Note body').waitFor();assert.equal(await p.getByLabel('Note body').inputValue(),'Slide Beta');
  await p.evaluate(()=>lectureNavigateBack());await p.waitForFunction(()=>document.querySelector('.lm-body')?.value==='Revised Alpha');
  await btn(p,'Back').click();
  await stage.getByText('2 / 2').waitFor();assert.equal(await stage.locator('h2').textContent(),'Alpha');
  await btn(stage,'End presentation').click();
});
test('two independent Libraries sync offline edits, keep conflicting copies, and scope shared editing and comments to one document',async t=>{
  const open=await app(t), a=await open(), b=await open();
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'atlas-sync-test-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const token='test-pairing-key-long-enough-1234', url=await listen(t,createServer({directory,token}));
  async function connect(p) {
    await btn(p,'Sync').click();await p.getByLabel('Sync server URL').fill(url);await p.getByLabel('Workspace pairing key').fill(token);
    await btn(p,'Connect and sync').click();await p.getByText('Synced with your workspace.',{exact:true}).waitFor();await btn(p,'Close').click();
  }
  await note(a,'Common','initial');await btn(a,'Back').click();
  const folder=await a.evaluate(async()=>{
    const parent=await lectureGroups.create('Physics');const child=await lectureGroups.create('Week 1','library',parent);
    const [doc]=await lectureWorkspace.documents.list({kind:'note'});await lectureGroups.assign('note',doc.id,child);return child;
  });
  await btn(a,'New').click();await btn(a,'New Canvas').click();
  await btn(a,'Add page').click();await btn(a,'Insert').click();await btn(a,'Insert text').click();
  await a.getByLabel('Canvas text box').fill('Sync this page');await btn(a,'Done editing text').click();
  await a.evaluate(()=>lectureShowScreen('library'));
  const picker=a.waitForEvent('filechooser');await btn(a,'Upload').click();await btn(a,'PDF document').click();
  await (await picker).setFiles(path.join(__dirname,'fixtures','two-pages.pdf'));await a.getByText('Page 1 of 2',{exact:true}).waitFor();await btn(a,'Back').click();
  await btn(a,'New').click();await btn(a,'New Board').click();await btn(a,'Add reference').click();
  await a.getByRole('dialog').getByRole('button').filter({hasText:'two-pages'}).click();
  await a.evaluate(()=>lectureShowScreen('library'));
  await connect(a);await connect(b);
  const portable=await b.evaluate(async()=>{
    const [canvas]=await lectureWorkspace.documents.list({kind:'canvas'}),[board]=await lectureWorkspace.documents.list({kind:'map'});
    const [file]=await lectureWorkspace.documents.list({kind:'pdf'}),reader=await lectureMiniApps.readPdf(await lectureMiniApps.file(file.id));
    try{return [canvas.searchPages()[1].text,board.backlinkNodes()[0].ref===file.id,reader.numPages];}finally{await reader.destroy();}
  });
  assert.deepEqual(portable,['Sync this page',true,2]);
  assert.equal(await b.evaluate(async()=>{const [d]=await lectureWorkspace.documents.list({kind:'note'});
    return (await lectureGroups.read()).assignments.get(lectureWorkspace.sourceKey(d));}),folder);
  await b.context().setOffline(true);
  await choose(b,'note','Common');await b.getByLabel('Note body').fill('Offline B');await btn(b,'Back').click();
  await choose(a,'note','Common');await a.getByLabel('Note body').fill('Online A');await btn(a,'Back').click();
  await a.evaluate(()=>lectureSync.sync());
  await b.context().setOffline(false);
  for(const p of [b,b,a]) await p.evaluate(()=>lectureSync.sync());
  const bodies=await a.evaluate(async()=>Promise.all((await lectureWorkspace.documents.list({kind:'note'})).map(async d=>(await lectureMiniApps.record(d.id)).body)));
  assert.deepEqual(bodies.sort(),['Offline B','Online A']);
  await choose(a,'note','Common');await links(a);await btn(a,'Share and comment').click();
  await a.getByLabel('Link permission').selectOption('edit');await btn(a,'Create share link').click();
  const output=a.getByLabel('Share link',{exact:true});await output.waitFor();const link=await output.inputValue();
  const guest=await a.context().newPage();await guest.goto(link);await guest.getByLabel('Document text').fill('Shared revision');
  await btn(guest,'Save changes').click();await guest.getByText('Saved',{exact:true}).waitFor();
  await guest.getByLabel('Comment',{exact:true}).fill('Check the proof');await btn(guest,'Post comment').click();await guest.getByText('Check the proof',{exact:true}).waitFor();
  assert.equal((await fetch(url+'/heads')).status,401);
  await b.evaluate(()=>lectureSync.sync());await choose(b,'note','Common');assert.equal(await b.getByLabel('Note body').inputValue(),'Shared revision');
});
