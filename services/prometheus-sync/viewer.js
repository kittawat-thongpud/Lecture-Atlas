'use strict';
const token=location.hash.slice(1), find=s=>document.querySelector(s);
let revision, draft, saving=false, canvasPage=0;
async function api(route,data={}) {
  const res=await fetch('/guest/'+route,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(data)});
  const response=await res.json(); if(!res.ok) throw Error(response.error);return response;
}
function info(message){find('#status').textContent=message;}
const el=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text || ''});
async function refresh() {
  try {
    const doc=await api('read');
    find('#title').textContent=doc.title;
    if (!draft || (!saving && draft.value===draft.defaultValue)) {
      revision=doc.rev;
      const panel=find('#document');panel.replaceChildren();
      if(doc.mode==='edit' && ['note','html'].includes(doc.kind)) {
        draft=el('textarea');draft.id='content';draft.setAttribute('aria-label','Document text');draft.defaultValue=doc.text || '';
        const save=el('button','Save changes');
        save.onclick=async () => {
          saving=true;save.disabled=true;
          const text=draft.value;
          try {const r=await api('edit',{base:revision,text});revision=r.rev;draft.defaultValue=text;info('Saved');}
          catch(e){info(e.message);}finally{saving=false;save.disabled=false;}
        };
        panel.append(draft,save);
      } else if(doc.text!==undefined) panel.append(el('pre',doc.text));
      else if(doc.kind==='pdf' && doc.file?.startsWith('data:application/pdf')) {
        const a=el('a','Download PDF');a.href=doc.file;a.download=doc.title+'.pdf';panel.append(a);
      } else if(doc.previews?.length) {
        canvasPage=Math.min(canvasPage,doc.previews.length-1);
        const img=el('img'),label=el('span'),prev=el('button','Previous'),next=el('button','Next');
        function showPage() {
          const src=doc.previews[canvasPage];
          if(typeof src==='string' && /^data:image\/(png|jpeg|webp);base64,/.test(src)) img.src=src;else img.removeAttribute('src');
          img.alt=doc.title+' · Page '+(canvasPage+1);label.textContent=(canvasPage+1)+' / '+doc.previews.length;
          prev.disabled=canvasPage===0;next.disabled=canvasPage===doc.previews.length-1;
        }
        prev.onclick=()=>{canvasPage--;showPage();};next.onclick=()=>{canvasPage++;showPage();};showPage();
        panel.append(img,prev,label,next);
      } else if(doc.cards) { const list=el('ol');for(const card of doc.cards)list.append(el('li',card.title));panel.append(list); }
      else panel.append(el('p','Preview unavailable.'));
      info('');
    } else if(doc.rev!==revision) info('Another editor saved changes. Copy your draft before reloading.');
    find('#discussion').hidden=false;find('#comments').replaceChildren(...doc.comments.map(c=>el('li',c.message)));
    find('form').hidden=doc.mode==='view';
  } catch(e) {info(e.message);}
}
find('form').onsubmit=async e=>{
  e.preventDefault();const text=find('form textarea');
  try{await api('comment',{message:text.value});text.value='';await refresh();}catch(err){info(err.message);}
};
refresh();document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
