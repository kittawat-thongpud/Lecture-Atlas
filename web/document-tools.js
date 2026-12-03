(() => {
  'use strict';
  const {documents,storageName} = window.lectureWorkspace;
  const stack = [], markKey = storageName('atlas-saved-location');
  const known = new Set(['note','canvas','pdf','map','html']);
  const el = (tag,text) => Object.assign(document.createElement(tag),text === undefined ? {} : {textContent:text});
  function action(label,run) {
    const b = el('button',label);
    b.type = 'button'; b.className = 'lui-quiet';
    b.onclick = async () => {
      try { await run(); }
      catch (error) { const box = modal('Could not complete this action'); box.append(el('p',error.message)); }
    };
    return b;
  }
  function modal(title) {
    const d = el('dialog'); d.className = 'lui-dialog atlas-dialog'; d.setAttribute('aria-label',title);
    const header = el('header'); header.append(el('h2',title),action('Close',() => d.close()));
    d.append(header); document.querySelector('#lecture-app-ui').append(d);
    d.addEventListener('close',() => d.remove(),{once:true});
    window.lecturePanels.showDialog(d); return d;
  }
  function locationHere() {
    const screen = document.querySelector('#lecture-app-ui').dataset.activeScreen;
    return ({canvas:window.lectureCanvas,mini:window.lectureMiniApps,map:window.lectureBoard})[screen]?.location();
  }
  const key = ref => JSON.stringify([ref.kind,ref.id]);
  async function find(ref) {
    if (!ref || !known.has(ref.kind) || typeof ref.id !== 'string') throw Error('Invalid document link.');
    const doc = (await documents.list({kind:ref.kind})).find(d => d.id === ref.id);
    if (!doc) throw Error('This document is no longer in your Library.');
    return doc;
  }
  async function go(ref,remember = true) {
    const doc = await find(ref), previous = locationHere();
    if (ref.at?.pageId && doc.pageIds && !doc.pageIds.includes(ref.at.pageId)) throw Error('The linked page has been removed.');
    if (remember && previous) stack.push({previous,target:key(doc)});
    const boardSource = previous?.kind === 'map' || document.querySelector('#lecture-app-ui').classList.contains('lui-source-focus');
    try { await documents.open({...doc,at:ref.at},boardSource ? 'map' : 'library'); }
    catch (error) { if (remember && previous) stack.pop(); throw error; }
  }
  function back() {
    const current = locationHere(), last = stack.at(-1);
    if (!last || !current || last.target !== key(current)) return false;
    stack.pop(); go(last.previous,false).catch(e => modal('Return to document').append(el('p',e.message))); return true;
  }
  function links(text) {
    const result = [];
    for (const m of text.matchAll(/\[([^\]\n]*)\]\(atlas:([a-zA-Z0-9_%.-]+)\)/g)) {
      try { const ref = JSON.parse(decodeURIComponent(m[2])); if (known.has(ref.kind) && typeof ref.id === 'string') result.push({ref,label:m[1],offset:m.index}); } catch {}
    }
    return result;
  }
  function renderNote(container,text) {
    const list = links(text);
    container.hidden = !list.length;
    container.replaceChildren(...list.map(({ref,label}) => action(label,() => go(ref))));
  }
  function label(ref) { return ref.title + (ref.at?.page ? ' · Page '+ref.at.page : ''); }
  function insert(ref) {
    const area = document.querySelector('.lm-body');
    const encoded = encodeURIComponent(JSON.stringify({kind:ref.kind,id:ref.id,at:ref.at})).replace(/[!'()*~]/g,c => '%'+c.charCodeAt().toString(16));
    area.setRangeText('['+label(ref).replace(/[\]\n]/g,' ')+'](atlas:'+encoded+')',area.selectionStart,area.selectionEnd,'end');
    area.dispatchEvent(new Event('input',{bubbles:true})); area.focus();
  }
  async function sourceLinks(doc) {
    const cacheKey=['links',doc.kind,doc.id], rev=doc.previewRevision || doc.updatedAt;
    const saved=await cacheGet(cacheKey);
    if (rev && saved?.rev===rev) return saved.rows;
    const rows=doc.kind==='map' ? doc.backlinkNodes().map(n=>({kind:n.kind,id:n.ref,at:{node:n.id}}))
      : links((await window.lectureMiniApps.record(doc.id))?.body || '').map(l=>({...l.ref,at:{offset:l.offset}}));
    await cacheSet(cacheKey,{rev,rows});return rows;
  }
  async function panel() {
    const current = locationHere(); if (!current) return;
    const box = modal('Links and sharing');
    const feedback = el('p'); feedback.setAttribute('role','status');
    box.append(action('Save this location',() => { localStorage.setItem(markKey,JSON.stringify(current)); feedback.textContent = 'Location saved. Insert it from a Note.'; }));
    if (current.kind === 'note') {
      const saved = JSON.parse(localStorage.getItem(markKey) || 'null');
      if (saved) box.append(action('Insert link to '+label(saved), async () => { await find(saved); box.close(); insert(saved); }));
      box.append(action('Link to a document',async () => {
        const picker = modal('Choose a document');
        for (const doc of await documents.list()) picker.append(action(doc.title,() => { picker.close(); box.close(); insert(doc); }));
      }));
    }
    if (current.kind === 'canvas' || current.kind === 'pdf') {
      const langs = el('select'); langs.setAttribute('aria-label','Handwriting language');
      for (const [name,code] of [['English','en'],['ไทย','th'],['中文','ch']]) langs.add(new Option(name,code));
      box.append(langs,action(current.kind==='canvas'?'Index handwriting on this page':'Read scanned page with OCR',async () => {
        const doc = await find(current), pageId = current.at.pageId;
        if(current.kind==='pdf') {
          const page=current.at.page || 1;
          const pdf=await window.lectureMiniApps.readPdf(await window.lectureMiniApps.file(doc.id));
          try {
            feedback.textContent='Reading this page on your device…';
            const p=await pdf.getPage(page), natural=p.getViewport({scale:1});
            const viewport=p.getViewport({scale:1800/Math.max(natural.width,natural.height)});
            const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
            await p.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
            const text=await recognize(null,langs.value,await createImageBitmap(canvas));
            const cacheKey=['pdf-ocr',doc.id], rev=doc.createdAt || doc.id;
            const prior=await cacheGet(cacheKey);
            await cacheSet(cacheKey,{rev,byPage:{...(prior?.rev===rev?prior.byPage:{}),[page]:text}});
            feedback.textContent=text || 'No text found on this page.';
          } finally {await pdf.destroy();}
          return;
        }
        const rev = doc.pageVersions[doc.pageIds.indexOf(pageId)];
        feedback.textContent = 'Reading handwriting on this device…';
        const text = await recognize(window.lectureCanvas.handwriting(),langs.value);
        const latest = await find(current);
        if (latest.pageVersions[latest.pageIds.indexOf(pageId)] !== rev) throw Error('The page changed. Read its handwriting again.');
        await cacheSet(['ink',doc.id,pageId],{rev,text});
        feedback.textContent = text || 'No handwriting found.';
      }));
    }
    if (window.lectureSync) box.append(action('Share and comment',() => window.lectureSync.share(current)));
    box.append(feedback,el('h3','Backlinks'));
    let count = 0;
    for (const doc of await documents.list()) {
      if (!box.isConnected) return;
      const incoming = ['map','note'].includes(doc.kind) ? (await sourceLinks(doc)).filter(row=>key(row)===key(current)).map(row=>row.at) : [];
      for (const at of incoming) { count++; box.append(action(doc.title,() => { box.close(); return go({...doc,at}); })); }
    }
    if (!count) box.append(el('p','No documents link here yet.'));
  }
  let database;
  function db() {
    if (!database) database = new Promise((resolve,reject) => {
      const req = indexedDB.open(storageName('atlas-content-index'),1);
      req.onupgradeneeded = () => req.result.createObjectStore('pages');
      req.onsuccess = () => resolve(req.result); req.onerror = () => {database=null;reject(req.error);};
    });
    return database;
  }
  async function cacheGet(key) {
    const database = await db();
    return new Promise((resolve,reject) => {
      const req = database.transaction('pages').objectStore('pages').get(key);
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
  }
  async function cacheSet(key,value) {
    const database = await db();
    await new Promise((resolve,reject) => {
      const tx = database.transaction('pages','readwrite'); tx.objectStore('pages').put(value,key);
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
    });
  }
  function recognize(paths,language,bitmap) {
    if (!bitmap && !paths.length) return Promise.resolve('');
    return new Promise((resolve,reject) => {
      const worker = new Worker('paddleocr/worker.js');
      const finish = (error,text) => { clearTimeout(deadline); worker.terminate(); error ? reject(Error(error)) : resolve(text); };
      const deadline = setTimeout(() => finish('Reading timed out.'),90000);
      worker.onmessage = ({data}) => finish(data.error,data.text || '');
      worker.onerror = () => finish('Handwriting recognition is unavailable.');
      worker.postMessage({paths,language,bitmap},bitmap?[bitmap]:[]);
    });
  }
  async function pages(doc,alive,onlyPage) {
    if (doc.kind === 'canvas') {
      const result = [];
      for (const [i,pageId] of doc.pageIds.entries()) {
        if (onlyPage && pageId!==onlyPage) continue;
        if (!alive()) break;
        const rev=doc.pageVersions[i], cacheKey=['canvas',doc.id,pageId];
        let saved=await cacheGet(cacheKey);
        if (saved?.rev!==rev) {
          const row=doc.searchPages(pageId)[0];
          saved={rev,text:row?.text || ''}; await cacheSet(cacheKey,saved);
        }
        const ink=await cacheGet(['ink',doc.id,pageId]);
        result.push({page:i+1,pageId,text:saved.text+(ink?.rev===rev?'\n'+ink.text:'')});
      }
      return result;
    }
    if (doc.kind !== 'pdf' && doc.kind !== 'note') return [];
    const cacheKey = [doc.kind,doc.id], rev = doc.kind === 'pdf' ? doc.createdAt || doc.id : doc.previewRevision || doc.updatedAt;
    async function withOcr(rows) {
      if (doc.kind!=='pdf') return rows;
      const ocr=await cacheGet(['pdf-ocr',doc.id]);
      return ocr?.rev===rev ? rows.map(row => ({...row,text:row.text+'\n'+(ocr.byPage[row.page] || '')})) : rows;
    }
    const saved = await cacheGet(cacheKey); if (saved && rev === saved.rev) return withOcr(saved.rows);
    const rows = [];
    if (doc.kind === 'note') {
      const body = doc.body ?? (await window.lectureMiniApps.record(doc.id))?.body ?? '';
      let offset = 0;
      for (const [i,text] of body.split('\f').entries()) { rows.push({page:i+1,text,offset}); offset += text.length+1; }
    } else {
      const pdf = await window.lectureMiniApps.readPdf(await window.lectureMiniApps.file(doc.id));
      try {
        for (let n=1;n<=pdf.numPages;n++) {
          if (!alive()) return [];
          const page = await pdf.getPage(n);
          const data = await page.getTextContent();
          rows.push({page:n,text:data.items.map(i => i.str || '').join(' ')}); page.cleanup();
        }
      } finally { await pdf.destroy(); }
    }
    await cacheSet(cacheKey,{rev,rows}); return withOcr(rows);
  }
  const indexing = new window.lectureWorkspace.KeyedTaskQueue(500,() => {});
  documents.onChange(event => {
    if (event.type!=='saved' || !['pdf','note','canvas'].includes(event.kind)) return;
    indexing.schedule(JSON.stringify([event.key,event.pageId]),async current => {
      // Canvas uses the registry to expose the committed page IDs and text.
      // Notes and PDFs already have their source and revision in the document store.
      const doc = event.kind === 'canvas'
        ? (await documents.resolveReferences([event])).get(event.key)
        : await window.lectureMiniApps.record(event.id);
      if (doc && current()) await pages(doc,current,event.pageId);
    });
  });
  async function search() {
    const box = modal('Search contents'), input = el('input'), results = el('div'), status = el('p');
    input.type = 'search'; input.placeholder = 'Words in Notes, Canvas or PDFs'; input.setAttribute('aria-label','Search document contents');
    input.value = document.querySelector('.lc-search input').value;
    results.className = 'atlas-results'; status.setAttribute('role','status');
    box.append(input,status,results);
    let generation = 0,timer;
    async function run() {
      const ticket = ++generation, query = input.value.trim().toLocaleLowerCase();
      const alive = () => box.open && generation === ticket;
      results.replaceChildren(); status.textContent = ''; if (!query) return;
      let count=0, failed=0;
      status.textContent = 'Searching on this device…';
      for (const doc of await documents.list()) {
        if (!alive()) return;
        let rows;
        try { rows = await pages(doc,alive); } catch {failed++;continue;}
        for (const row of rows) {
          if (!alive()) return;
          const at = row.text.toLocaleLowerCase().indexOf(query); if (at < 0) continue;
          const ref = {...doc,at:{page:row.page,pageId:row.pageId,offset:(row.offset || 0)+at,length:query.length}};
          results.append(action(label(ref)+' — '+row.text.slice(Math.max(0,at-35),at+query.length+65),async () => {box.close();await go(ref);}));
          count++;
        }
      }
      if (alive()) status.textContent = count+' matching pages'+(failed?' · '+failed+' documents unavailable':'');
    }
    input.oninput = () => {generation++;clearTimeout(timer);timer=setTimeout(run,220);};
    box.onclose = () => {generation++;clearTimeout(timer);};
    input.focus(); await run();
  }
  function tagLocation(text,tags,onChange) {
    const box=modal('Tags from text');
    const excerpt=el('p',text.trim().replace(/\s+/g,' ').slice(0,120));
    excerpt.className='atlas-tag-excerpt';
    const editor=window.lectureMiniApps.tagEditor(tags,onChange,tags?.length ? '' : text);
    box.append(excerpt,editor);
    const input=editor.querySelector('input');
    input.focus();input.select();
  }
  window.lectureLinks = {modal,action,el,panel,renderNote,tagLocation,go,back,locationHere,clear:() => {stack.length=0;}};
  document.getElementById('atlas-search').onclick = search;
})();
