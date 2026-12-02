(() => {
  'use strict';
  const {documents,storageName} = window.lectureWorkspace;
  const {action,el,modal} = window.lectureLinks;
  const configKey=storageName('atlas-sync-connection'), ledgerKey=storageName('atlas-sync-ledger');
  const intervalMs=30000, settleMs=1000;
  const keyOf=ref => JSON.stringify([ref.kind,ref.id]);
  const stamp=doc => doc ? JSON.stringify([doc.title,doc.tags,doc.folder,doc.kind==='folder'?doc.data.parentId:null,doc.previewVersion || doc.previewRevision || doc.updatedAt || doc.createdAt]) : '';
  let config=JSON.parse(localStorage.getItem(configKey) || 'null');
  let ledger=JSON.parse(localStorage.getItem(ledgerKey) || '{}');
  let busy,timer,report='',statusNode;
  function status(text) {report=text;if(statusNode?.isConnected) statusNode.textContent=text;}
  function save() {localStorage.setItem(ledgerKey,JSON.stringify(ledger));}
  async function api(path,data,connection=config) {
    if (!connection) throw Error('Connect a sync server first.');
    const response=await fetch(connection.url+path,{method:data===undefined?'GET':'POST',credentials:'omit',redirect:'error',
      headers:{Authorization:'Bearer '+connection.token,...(data===undefined?{}:{'Content-Type':'application/json'})},
      body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(45000)});
    const value=await response.json();
    if (!response.ok) throw Error(value.error || 'Sync server unavailable.');
    return value;
  }
  async function exportDoc(doc) {
    let bundle;
    if(doc.kind==='folder') {
      const data={...doc.data};
      for(const field of ['cover','background']) if(data[field]?.image instanceof Blob)
        data[field]={...data[field],image:await window.lectureOutput.asDataURL(data[field].image)};
      bundle={data};
    } else if (doc.kind==='canvas') {
      bundle=await window.lectureCanvas.exportBundle(doc);
      bundle.previews=[];
      for (let n=1;n<=doc.pages;n++) {
        const image=await doc.pagePreview(n);
        bundle.previews.push(image instanceof Blob ? await window.lectureOutput.asDataURL(image) : image);
      }
    } else if (doc.kind==='map') bundle=await window.lectureBoard.exportBundle(doc);
    else {
      const data=await window.lectureMiniApps.record(doc.id);
      bundle={data};
      if (doc.kind==='pdf') {
        const file=await window.lectureMiniApps.file(doc.id);
        bundle.file=await window.lectureOutput.asDataURL(file);
        if (Object.values(data.ink || {}).some(strokes => strokes.length))
          bundle.sharedPdf=await window.lectureOutput.asDataURL(await window.lecturePdfInk.exportFile(file,data.ink));
      }
    }
    return {kind:doc.kind,id:doc.id,title:doc.title,folder:doc.folder || null,...bundle};
  }
  async function importDoc(value) {
    if(value.kind==='folder') return window.lectureGroups.importFolder(value);
    const owner=value.kind==='canvas'?window.lectureCanvas:value.kind==='map'?window.lectureBoard:window.lectureMiniApps;
    await owner.importBundle(value);
  }
  async function localDocs(kind) {
    const [docs,groups]=await Promise.all([kind==='folder' ? [] : documents.list({kind}),window.lectureGroups.read()]);
    const folders=groups.groups.map(data=>({id:data.id,kind:'folder',title:data.name,data,previewRevision:data.revision,createdAt:data.createdAt}));
    return [...(!kind || kind==='folder'?folders:[]),...docs.map(doc=>({...doc,folder:groups.assignments.get(window.lectureWorkspace.sourceKey(doc)) || null}))];
  }
  const screen=() => document.querySelector('#lecture-app-ui').dataset.activeScreen;
  async function run(only) {
    const connection=config;
    if (!connection) return;
    await Promise.all([window.lectureMiniApps.whenSaved(),window.lectureCanvas.whenSaved()]);
    const [docs,heads]=await Promise.all([localDocs(),api('/heads',undefined,connection)]);
    const local=new Map(docs.map(d => [keyOf(d),d])), remote=new Map(heads.map(h => [keyOf(h),h]));
    const keys=only ? [keyOf(only)] : [...new Set([...local.keys(),...remote.keys(),...Object.keys(ledger)])];
    // Parents arrive before children and documents. Apply removed folders last so
    // a surviving document can first be moved to its new parent.
    const depth=key => {
      const entry=local.get(key), head=remote.get(key);
      if ((entry || head)?.kind!=='folder') return 10000;
      if (!entry || (head && !head.digest)) return 20000;
      let parent=entry.data.parentId, n=0; const seen=new Set();
      while(parent && !seen.has(parent)){seen.add(parent);n++;
        const k=keyOf({kind:'folder',id:parent});parent=local.get(k)?.data.parentId || remote.get(k)?.parentId;}
      return n;
    };
    const priority=key => {
      const h=remote.get(key);
      if (!local.has(key) && h?.kind==='folder' && h.digest) {
        let n=0,p=h.parentId;const seen=new Set();
        while(p && !seen.has(p)){seen.add(p);n++;p=remote.get(keyOf({kind:'folder',id:p}))?.parentId;}
        return n;
      }
      return depth(key);
    };
    keys.sort((a,b)=>priority(a)-priority(b));
    let refresh=false,conflicts=0;
    const canPull=ref => screen()==='library' || (['note','html'].includes(ref.kind) && window.lectureMiniApps.location()?.id===ref.id);
    for (const key of keys) {
      if (config!==connection) return;
      const [kind,id]=JSON.parse(key), ref={kind,id}, entry=ledger[key] || {rev:0,stamp:''};
      let doc=local.get(key), head=remote.get(key);
      const before=stamp(doc);
      if (before!==entry.stamp) {
        const value=doc ? await exportDoc(doc) : null;
        if (entry.pending?.stamp!==before) entry.pending={stamp:before,operation:crypto.randomUUID()};
        ledger[key]=entry;save();
        const reply=await api('/write',{ref,base:entry.rev,value,operation:entry.pending.operation},connection);
        if(config!==connection)return;
        head=reply.head;
        delete entry.pending;
        if(!reply.conflict) {entry.rev=head.rev;entry.stamp=before;save();continue;}
        conflicts++;
        // Pull the canonical version after preserving the local edit under its new ID.
        entry.stamp=before;save();
      }
      if (!head || head.rev===entry.rev || !canPull(ref)) continue;
      const transfer=await api('/document?key='+encodeURIComponent(key),undefined,connection);
      if(config!==connection || !canPull(ref) || !transfer.head || (!transfer.value && screen()!=='library')) continue;
      const latest=(await localDocs(kind)).find(d => d.id===id);
      if (!canPull(ref) || stamp(latest)!==before) continue;
      if (transfer.value) {
        if (screen()!=='library' && !window.lectureMiniApps.applyRemoteText(id,{...transfer.value.data,id,title:transfer.value.title})) continue;
        await importDoc(transfer.value);
        // A remote restore can revive a document previously moved to Trash.
        if(kind!=='folder') {
          await window.lectureGroups.reviveDocument(ref);
          const groups=await window.lectureGroups.read(), folder=transfer.value.folder;
          await window.lectureGroups.assign(kind,id,groups.groups.some(g=>g.id===folder)?folder:null);
        }
      } else if (latest) {
        if(kind==='folder') {
          const groups=await window.lectureGroups.read();
          for(const group of groups.groups.filter(g=>g.parentId===id)) await window.lectureGroups.importFolder({id:group.id,title:group.name,data:{...group,parentId:null}});
          for(const [key,parent] of groups.assignments) if(parent===id) {
            const child=window.lectureWorkspace.parseKey(key);
            await window.lectureGroups.assign(child.kind,child.id,null);
          }
        }
        await window.lectureGroups.moveToTrash({...ref,title:latest.title});
      }
      const after=(await localDocs(kind)).find(d => d.id===id);
      ledger[key]={rev:transfer.head.rev,stamp:stamp(after)};save();refresh=true;
    }
    if(refresh && screen()==='library') window.lectureCatalog.render();
    status(conflicts ? 'Synced. Concurrent edits were kept as conflict copies.' : 'Synced with your workspace.');
    if(conflicts) schedule();
  }
  async function sync(only) {
    if (busy) {await busy;if(!only) return;}
    const work=() => run(only);
    busy=(navigator.locks ? navigator.locks.request(ledgerKey,async () => {
      ledger=JSON.parse(localStorage.getItem(ledgerKey) || '{}'); await work();
    }) : work());
    try {await busy;} finally {busy=null;}
  }
  function background() {
    if (!config || document.hidden || !navigator.onLine) return;
    sync().catch(e => status('Pending sync · '+e.message));
  }
  function schedule() {if (!config) return;clearTimeout(timer);timer=setTimeout(background,settleMs);}
  documents.onChange(schedule);
  addEventListener('online',schedule);
  document.addEventListener('visibilitychange',schedule);
  setInterval(background,intervalMs);
  function configure() {
    const d=modal('Device sync'), url=el('input'), token=el('input');
    url.type='url';url.placeholder='https://sync.example.com';url.setAttribute('aria-label','Sync server URL');url.value=config?.url || '';
    token.type='password';token.placeholder='Workspace pairing key';token.setAttribute('aria-label','Workspace pairing key');token.value=config?.token || '';
    statusNode=el('p',report || 'Use the same server and pairing key on both devices.');statusNode.setAttribute('role','status');
    d.append(url,token,action('Connect and sync',async () => {
      const address=new URL(url.value.trim());
      if (address.protocol!=='https:' && !(address.protocol==='http:' && ['localhost','127.0.0.1','[::1]'].includes(address.hostname))) throw Error('Use an HTTPS server URL.');
      if(address.username || address.password || address.search || address.hash) throw Error('Enter the server URL without credentials.');
      const next={url:address.href.replace(/\/$/,''),token:token.value.trim()};
      await api('/heads',undefined,next);
      if(busy) await busy.catch(() => {});
      if(config?.url!==next.url || config?.token!==next.token){ledger={};save();}
      config=next;localStorage.setItem(configKey,JSON.stringify(config));status('Syncing…');await sync();
    }),statusNode);
    if(config) d.append(action('Sync now',() => sync()),action('Disconnect this device',() => {
      config=null;localStorage.removeItem(configKey);ledger={};save();d.close();
    }));
  }
  async function share(ref) {
    if(!config) {configure();return;}
    const box=modal('Share and comment'),mode=el('select');
    mode.setAttribute('aria-label','Link permission');
    for(const [value,label] of [['view','Can view'],['comment','Can comment'],...(['note','html'].includes(ref.kind)?[['edit','Can edit and comment']]:[])]) mode.add(new Option(label,value));
    const output=el('input');output.readOnly=true;output.hidden=true;output.setAttribute('aria-label','Share link');
    const comments=el('div');
    async function refresh() {comments.replaceChildren(...(await api('/comments',ref)).map(c => el('p',c.message)));}
    box.append(mode,action('Create share link',async () => {
      await sync(ref);
      const {capability}=await api('/share',{kind:ref.kind,id:ref.id,mode:mode.value});
      output.value=config.url+'/share#'+capability;output.hidden=false;output.focus();output.select();
      await navigator.clipboard?.writeText(output.value).catch(() => {});
    }),output,action('Revoke all links',async () => {await api('/revoke',ref);output.hidden=true;}),
    el('h3','Comments'),comments,action('Refresh comments',refresh));
    const reply=el('textarea');reply.setAttribute('aria-label','Comment');reply.maxLength=4000;
    box.append(reply,action('Post comment',async () => {
      if (!reply.value.trim()) return;
      await api('/comment',{kind:ref.kind,id:ref.id,message:reply.value});reply.value='';await refresh();
    }));
    await sync(ref);await refresh();
  }
  document.getElementById('atlas-sync').onclick=configure;
  window.lectureSync={configure,share,sync};
  if(config) addEventListener('load',schedule,{once:true});
})();
