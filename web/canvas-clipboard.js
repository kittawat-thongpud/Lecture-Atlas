(() => {
  'use strict';
  const requests = new Map();
  let port, current, writing;
  const timeoutMs = 15000;
  window.addEventListener('message', event => {
    if (event.source != null || event.data !== 'lecture-clipboard' || event.ports.length !== 1) return;
    port?.close();
    port = event.ports[0];
    port.onmessage = ({data}) => {
      const reply = JSON.parse(data);
      requests.get(reply.id)?.(reply);
    };
  });

  function native(action, payload = {}) {
    const id = crypto.randomUUID();
    return new Promise((resolve,reject) => {
      const timer = setTimeout(() => { requests.delete(id); reject(new Error('Clipboard timeout')); },timeoutMs);
      requests.set(id, reply => {
        clearTimeout(timer);
        requests.delete(id);
        if (reply.error) reject(new Error('Clipboard operation failed'));
        else resolve(reply);
      });
      port.postMessage(JSON.stringify({id,action,...payload}));
    });
  }

  const marker = token => 'atlas-copy-' + token;
  async function write({token,text,raster}) {
    if (port) {
      const payload = text !== undefined ? {text} : {image:(await raster).toDataURL('image/png').split(',')[1]};
      return native('write',{token,...payload});
    }
    if (text !== undefined) return navigator.clipboard.writeText(text);
    const png = raster.then(canvas => new Promise((resolve,reject) =>
      canvas.toBlob(data => data ? resolve(data) : reject(new Error('PNG encoding failed')),'image/png')));
    // Preserve editable objects in this session even if the OS re-encodes the PNG.
    if (!navigator.clipboard?.write) { await png; throw new Error('Clipboard unavailable'); }
    const html = png.then(blob => new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Blob(['<img id="'+marker(token)+'" src="'+reader.result+'">'],{type:'text/html'}));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }));
    return navigator.clipboard.write([new ClipboardItem({'image/png':png,'text/html':html})]);
  }

  function copy(text,raster) {
    current = {token:crypto.randomUUID(),text,raster};
    const entry = current;
    entry.pending = true;
    writing = write(entry).then(()=>true,()=>false).then(shared => {
      delete entry.raster;
      entry.pending = false;
      entry.shared = shared;
      return shared;
    });
    return writing;
  }

  function content({text,html='',image,token}) {
    if (current && (token === current.token || html.includes(marker(current.token)) ||
      (!image && text !== undefined && text === current.text))) return {local:true};
    return {image,text};
  }
  function fromEvent(data) {
    const image = Array.from(data.files).find(file=>file.type.startsWith('image/'));
    return content({image,text:data.getData('text/plain'),html:data.getData('text/html')});
  }
  async function read() {
    const published = await writing;
    if (current && published === false) return {local:true};
    try {
      if (port) {
        const data = await native('read',{token:current?.token});
        if (data.image) {
          const bytes = Uint8Array.from(atob(data.image),c=>c.charCodeAt(0));
          data.image = new Blob([bytes],{type:data.type});
        }
        return content(data);
      }
      if (!navigator.clipboard?.read) return content({text:await navigator.clipboard.readText()});
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const mime = item.types.find(type=>type.startsWith('image/'));
        if (mime) {
          const html = current && item.types.includes('text/html') ? await (await item.getType('text/html')).text() : '';
          return content({image:await item.getType(mime),html});
        }
      }
      const item = items.find(item=>item.types.includes('text/plain'));
      return item ? content({text:await (await item.getType('text/plain')).text()}) : {};
    } catch {
      return current && !port ? {local:true} : {unavailable:true};
    }
  }
  window.lectureClipboard = {copy,read,fromEvent,get preferRead(){return Boolean(port || window.chrome?.webview || current?.pending || current?.shared === false);},get native(){return Boolean(port);}};
})();
