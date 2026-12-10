// Keep original GIF bytes for editing. Thumbnails and exports use a still bitmap.
// Only visible hosts own a browser image decoder. No RAF loop or ink replay per frame.
(() => {
  'use strict';
  const gif = 'image/gif';
  const isGif = data => typeof data === 'string' && data.startsWith('data:image/gif;base64,');
  function dataURL(blob) {
    return new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  async function importGif(file) {
    const header = await file.slice(0,6).text();
    if (!/^GIF8[79]a$/.test(header)) throw new Error('Choose a GIF image.');
    const blob = file.slice(0,file.size,gif);
    const [image,data] = await Promise.all([createImageBitmap(blob),dataURL(blob)]);
    return {image,data,blob};
  }
  // Reading the logical screen size doesn't allocate a bitmap for an unopened page.
  function lazy(data,onPoster) {
    const header = atob(data.slice(data.indexOf(',')+1).slice(0,16));
    const word = i => header.charCodeAt(i) | header.charCodeAt(i+1)<<8;
    let loading;
    const media = {data,width:word(6),height:word(8),
      get ready() {
        loading ??= restore(data).then(({image,blob})=>{
          media.image=image;
          media.blob=blob;
          onPoster();
        }).catch(()=>{media.failed=true;});
        return loading;
      }};
    return media;
  }
  async function restore(data) {
    if (!isGif(data)) throw new Error('Missing GIF');
    const blob = await (await fetch(data)).blob();
    return {image:await createImageBitmap(blob),blob,data};
  }
  async function poster(data,bitmap) {
    const image = bitmap || (await restore(data)).image;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1,window.LectureImageAdjustment.previewEdge/Math.max(image.width,image.height));
    canvas.width = Math.max(1,Math.round(image.width*scale));
    canvas.height = Math.max(1,Math.round(image.height*scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    if (!bitmap) image.close();
    const blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    return dataURL(blob);
  }

  const hosts = new Map();
  function stop(state) {
    state.ticket = null;
    if (state.url) {
      state.image.removeAttribute('src');
      URL.revokeObjectURL(state.url);
      state.url = null;
    }
  }
  async function sync(state) {
    const {host,image} = state;
    if (!state.visible || document.hidden || !host.isConnected || host.closest('[hidden], [inert]') ||
        (host.closest('.lb-world') && document.querySelector('.atlas-stage'))) return stop(state);
    if (state.ticket) return;
    const token = state.ticket = {};
    try {
      const blob = await state.load();
      if (state.ticket !== token || !host.isConnected) return;
      state.url = URL.createObjectURL(blob);
      image.src = state.url;
    } catch {
      if (state.ticket === token) image.alt = 'GIF unavailable';
    }
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const state = hosts.get(entry.target);
      if (!state) continue;
      state.visible = entry.isIntersecting && entry.intersectionRatio > 0;
      sync(state);
    }
  },{threshold:[0,Number.EPSILON]});
  function detach(host) {
    const state = hosts.get(host);
    if (!state) return;
    observer.unobserve(host);
    stop(state);
    hosts.delete(host);
  }
  function refresh() {
    for (const [host,state] of hosts) {
      if (!host.isConnected) detach(host);
      else sync(state);
    }
  }
  document.addEventListener('visibilitychange',refresh);
  for (const page of document.querySelectorAll('main[data-screen]')) {
    new MutationObserver(refresh).observe(page,{attributes:true,attributeFilter:['hidden','inert']});
  }
  function attach(host,load) {
    detach(host);
    const image = new Image();
    image.className = 'atlas-gif';
    image.draggable = false;
    image.alt = '';
    image.decoding = 'async';
    host.replaceChildren(image);
    hosts.set(host,{host,image,load,visible:false});
    observer.observe(host);
    return image;
  }
  async function saveBoardGif(id,data,image) {
    const still = await poster(data,image);
    const storage = window.lectureCanvasStorage;
    await Promise.all([storage.writePageImage(id,data),storage.writePageImage(id+'/poster',still)]);
  }
  async function boardPoster(id) {
    const storage = window.lectureCanvasStorage;
    const cached = await storage.readPageImage(id+'/poster');
    if (cached) return cached;
    const still = await poster(await storage.readPageImage(id));
    await storage.writePageImage(id+'/poster',still);
    return still;
  }
  async function boardBlob(id) {
    const data = await window.lectureCanvasStorage.readPageImage(id);
    if (!isGif(data)) throw new Error('Missing GIF');
    return (await fetch(data)).blob();
  }
  window.lectureMotion = {attach,detach,refresh,boardBlob,boardPoster,saveBoardGif,importGif,lazy,isGif,dataURL};
})();
