'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createServer}=require('../sync/server.cjs');
test('concurrent deletion preserves the offline edit in either arrival order and retries survive a server restart',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'atlas-conflict-'));
  const token=randomUUID();
  let server,url;
  async function start(){
    server=createServer({directory,token});await new Promise(r=>server.listen(0,'127.0.0.1',r));
    url='http://127.0.0.1:'+server.address().port;
  }
  async function stop(){await new Promise(r=>{server.close(r);server.closeAllConnections();});}
  async function api(route,data,auth=token){
    const res=await fetch(url+route,{method:data?'POST':'GET',headers:{Authorization:'Bearer '+auth,'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
    const result=await res.json();return {status:res.status,...result};
  }
  const write=(ref,base,value,operation=randomUUID())=>api('/write',{ref,base,value,operation});
  await start();t.after(async()=>{await stop();await fs.rm(directory,{recursive:true,force:true});});
  for(const editFirst of [true,false]){
    const ref={kind:'note',id:randomUUID()}, value={...ref,title:'Lecture',data:{body:'Original'}};
    const initial=await write(ref,0,value);
    const updated={...value,data:{body:'Offline edit'}}, operation=randomUUID();
    await write(ref,initial.head.rev,editFirst?updated:null);
    const replay=()=>write(ref,initial.head.rev,editFirst?null:updated,operation);
    const result=await replay();assert.ok(result.conflict);assert.equal(result.head.digest,null);
    await stop();await start();assert.deepEqual(await replay(),result);
    const copy=await api('/document?key='+encodeURIComponent(JSON.stringify(['note',result.conflict.id])));
    assert.equal(copy.value.data.body,'Offline edit');assert.match(copy.value.title,/conflict copy/);
    const link=await api('/share',{...copy.head,mode:'view'});
    assert.equal((await api('/guest/comment',{message:'test'},link.capability)).status,403);
    assert.equal((await api('/guest/read',{},link.capability)).text,'Offline edit');
    await api('/revoke',copy.head);
    assert.equal((await api('/guest/read',{},link.capability)).status,403);
  }
});
