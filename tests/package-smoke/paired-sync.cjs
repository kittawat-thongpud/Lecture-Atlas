const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {spawn,execFileSync}=require('node:child_process'),{randomUUID}=require('node:crypto');
const {chromium,_android}=require('playwright'),{createServer}=require('../../sync/server.cjs');
const {setTimeout:wait}=require('node:timers/promises'), assert=require('node:assert/strict');
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-paired-')),token=randomUUID();
 const exe=process.argv[2], serial=process.env.ANDROID_SERIAL,root=path.join(process.env.ANDROID_HOME,'platform-tools','adb.exe');
 if(!/^emulator-\d+$/.test(serial)) throw Error('Select a disposable Android emulator.');
 const adb=(...args)=>execFileSync(root,['-s',serial,...args],{encoding:'utf8',windowsHide:true,timeout:15000});
 const cert=path.join(dir,'cert.pem'),key=path.join(dir,'key.pem');
 execFileSync(process.env.ATLAS_TEST_OPENSSL || 'openssl',['req','-x509','-newkey','rsa:2048','-keyout',key,'-out',cert,'-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1'],{stdio:'ignore',windowsHide:true});
 const server=createServer({directory:path.join(dir,'data'),token,tls:{key:fs.readFileSync(key),cert:fs.readFileSync(cert)}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const port=server.address().port,url='https://127.0.0.1:'+port;
 adb('reverse','tcp:'+port,'tcp:'+port);
 const probe=net.createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const cdpPort=probe.address().port;await new Promise(r=>probe.close(r));
 const host=spawn(exe,[],{windowsHide:true,stdio:'ignore',env:{...process.env,LECTURE_BOARD_DATA_DIR:path.join(dir,'win'),WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+cdpPort}});
 let desktop,device;
 try {
  for(let n=0;n<80&&!desktop;n++) {try{desktop=await chromium.connectOverCDP('http://127.0.0.1:'+cdpPort,{timeout:700});}catch{await wait(250);}}
  assert(desktop);
  const win=desktop.contexts()[0].pages()[0];
  device=(await _android.devices({omitDriverInstall:true})).find(d=>d.serial()===serial);assert(device);
  const android=await (await device.webView({pkg:'com.lectureboard.workspace'})).page();
  for(const p of [win,android]) {
   p.setDefaultTimeout(12000);await p.waitForFunction(()=>typeof window.lectureShowScreen==='function');await p.evaluate(()=>lectureShowScreen('library'));
   // Trust only the test session's ephemeral HTTPS listener inside these disposable profiles.
   const cdp=await p.context().newCDPSession(p);await cdp.send('Security.setIgnoreCertificateErrors',{ignore:true});
  }
  const name='Paired '+randomUUID().slice(0,8);
  const button=(p,n)=>p.getByRole('button',{name:n,exact:true});
  async function connect(p){
   await button(p,'Sync').click();await p.getByLabel('Sync server URL').fill(url);await p.getByLabel('Workspace pairing key').fill(token);
   await button(p,'Connect and sync').click();
   try{await p.getByText('Synced with your workspace.',{exact:true}).waitFor();}
   catch(e){throw Error('Pairing failed: '+(await p.locator('dialog[open]').allTextContents()).join(' '));}
   await button(p,'Close').click();
  }
  await button(win,'New').click();await button(win,'New note').click();
  await win.getByLabel('Document title').fill(name);await win.getByLabel('Note body').fill('Sent from Windows');await button(win,'Back').click();
  await connect(win);await connect(android);
  async function open(p){await p.evaluate(async name=>{const doc=(await lectureWorkspace.documents.list({kind:'note'})).find(d=>d.title===name);if(!doc)throw Error('Missing note');await lectureWorkspace.documents.open(doc,'library');},name);}
  await open(android);assert.equal(await android.getByLabel('Note body').inputValue(),'Sent from Windows');
  await android.getByLabel('Note body').fill('Edited on Android');await button(android,'Back').click();
  await android.evaluate(()=>lectureSync.sync());await win.evaluate(()=>lectureSync.sync());await open(win);
  assert.equal(await win.getByLabel('Note body').inputValue(),'Edited on Android');
  console.log('Windows portable → Android APK → Windows portable: create, sync, edit and return passed.');
 }finally{
   await device?.close().catch(()=>{});await desktop?.close().catch(()=>{});
   if(host.exitCode===null){try{execFileSync('taskkill',['/PID',String(host.pid),'/T','/F'],{stdio:'ignore'});}catch{}}
   try{adb('reverse','--remove','tcp:'+port);}catch{}
   server.close();server.closeAllConnections();
 }
})().catch(e=>{console.error(e.message);process.exitCode=1;});
