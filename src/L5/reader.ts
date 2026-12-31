import {ZERO,ONE,HALF,type Values} from '../L1/generated/registry.js'
import {visit,validationSlice,type Clock,Bound} from '../L1/bounds.js'
import {wakeDeadline} from '../L1/scheduler.js'
import {type Point,type Stroke,point} from '../L3/ink.js'
import type {Camera} from '../L3/camera.js'
import {type PdfSource,PdfModule} from '../L4/pdf/pdf.js'
import {PdfPanel} from './pdf-panel.js'
import type {Mark} from '../L2/document.js'
import {cover,orderTools} from './craft.js'
import type {mount} from './view.js'
interface Position extends Point {page:number;zoom:number;title:string}
interface Reading {last?:Position;marks:Position[];order?:string[];saved?:Point[]}
interface Node {title:string;dest?:unknown;items?:Node[]}
interface Source extends PdfSource {
  getDestination?:(s:string)=>Promise<unknown[]>
  getPageIndex?:(r:unknown)=>Promise<number>
}
type View=Awaited<ReturnType<typeof mount>>
export type OpenPdf=(bytes:Uint8Array)=>Promise<Source>
function restore(c:Camera,p:Position){
  c.set(p.zoom,{x:ZERO,y:ZERO},false);c.x=p.x;c.y=p.y
}
function position(c:Camera,page:number,title=''):Position{return {x:c.x,y:c.y,zoom:c.zoom,page,title}}

export async function outline(source:Source,v:Values,now:Clock){
  const raw=await source.getOutline()
  if(!Array.isArray(raw))return []
  const rows:{title:string;page:number}[]=[],queue:Node[]=[]
  const limit=v['runtime.limits.maxIterations'],g=new Bound(limit,now()+v['runtime.limits.hostTimeoutMs'],now)
  const append=(nodes:Node[])=>visit(nodes,validationSlice(now),n=>{
    if(queue.length>=limit)throw Error('Outline limit')
    queue[queue.length]=n
  })
  append(raw)
  let i:number=ZERO
  for(;i<queue.length&&g.take();i++){
    const n=queue[i]!,dest=typeof n.dest==='string'?await source.getDestination?.(n.dest):n.dest
    if(Array.isArray(dest)){
      const a=dest[ZERO],index=typeof a==='number'?a:await source.getPageIndex?.(a)
      if(index!==undefined&&Number.isInteger(index)&&index>=ZERO&&index<source.numPages)
        rows[rows.length]={page:index+ONE,title:n.title}
    }
    if(Array.isArray(n.items))append(n.items)
  }
  if(i!==queue.length)throw Error('Outline deadline')
  return rows
}
export function reading(doc:Document,host:Window,openPdf:OpenPdf,now:Clock,savePng:(view:View,url:string)=>Promise<string>|undefined,canvasKey='local/canvas'){
  const db=new Promise<IDBDatabase>((ok,no)=>{
    const q=host.indexedDB.open('prometheus-reading',ONE)
    q.onupgradeneeded=()=>{q.result.createObjectStore('reading');q.result.createObjectStore('marks',{autoIncrement:true})}
    q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)
  })
  const load=async(key:string)=>{
    const conn=await db
    return new Promise<Reading>((ok,no)=>{
      const q=conn.transaction('reading').objectStore('reading').get(key)
      q.onerror=()=>no(q.error);q.onsuccess=()=>ok(q.result??{marks:[]})
    })
  }
  let first:Promise<Reading>|undefined=load(canvasKey)
  void first.catch(()=>{})
  let last:Stroke|undefined,changed:(()=>void)|undefined
  function commit(s:Stroke){last=s}
  function moved(){changed?.()}
  async function attach(view:View,managed=false){
    const {root,scope,cam}=view,v=view.snapshot.effective,signal=scope.signal
    const get=<T extends HTMLElement=HTMLElement>(el:HTMLElement,s:string)=>el.querySelector<T>(s)!
    const dock=get(root,'.dock'),header=get(root,'header')
    const canvas=await (first??load(canvasKey));first=undefined
    const tools=orderTools(dock,canvas.order??[],now)
    if(canvas.last){restore(cam,canvas.last);view.invalidate()}
    root.append(doc.querySelector<HTMLTemplateElement>('#reader')!.content.cloneNode(true))
    const dialog=get<HTMLDialogElement>(root,'.reader'),status=get(dialog,'output')
    const fail=(e:unknown)=>{status.textContent=String(e);host.reportError(e)}
    const btn=(k:string)=>get<HTMLButtonElement>(dialog,'[data-'+k+']')
    const button=(label:string,call:()=>void)=>{
      const b=doc.createElement('button');b.textContent=label;b.onclick=call;return b
    }
    const reveal=doc.createElement('input'),consent=doc.createElement('label'),row=doc.createElement('div')
    reveal.type='checkbox';consent.append(reveal,' Reveal all answers in export')
    const png=button('Export PNG',async()=>{
      const answers=reveal.checked
      reveal.checked=false;png.disabled=true
      try{
        await view.writer?.flush('switch')
        if(signal.aborted)return
        const canvas=view.covers.exportPage(answers)
        const url=canvas.toDataURL('image/png')
        canvas.width=canvas.height=ZERO
        const sent=savePng(view,url)
        if(sent)status.textContent=await sent
        else{
          const link=doc.createElement('a')
          link.download='Canvas.png';link.href=url;link.click()
        }
      }catch(e){status.textContent=String(e)}finally{png.disabled=false}
    })
    row.append(png,consent)
    btn('canvas').append(row)
    const title=get<HTMLInputElement>(dialog,'[data-title]'),menu=get<HTMLSelectElement>(dialog,'select')
    const file=get<HTMLInputElement>(dialog,'[type=file]')
    let panel:PdfPanel|undefined,key=canvasKey,state=canvas,toc:{page:number;title:string}[]=[]
    let delayed:(()=>void)|undefined,handle:HTMLButtonElement|undefined
    const conn=await db
    const save=()=>{
      delayed?.();delayed=undefined
      state.last=position(panel?.camera??cam,panel?.page??ONE)
      const tx=conn.transaction('reading','readwrite')
      tx.objectStore('reading').put(state,key)
      tx.onabort=()=>fail(tx.error)
    }
    const later=()=>{delayed?.();delayed=wakeDeadline(v['storage.persistence.previewDelayMs'],save)}
    changed=()=>{if(!panel&&!delayed)later()}
    host.addEventListener('pagehide',save,{signal})
    doc.addEventListener('visibilitychange',()=>{if(doc.hidden)save()},{signal})
    const jump=async(n:number,p?:Position)=>{
      if(panel){
        await panel.show(n)
        if(p){restore(panel.camera,p);await panel.show(n)}
      }else{
        if(p){restore(cam,p);view.invalidate()}else view.reset()
      }
      save()
    }
    const open=()=>{
      const nav=get(dialog,'nav'),pages=get(dialog,'section')
      nav.replaceChildren();pages.replaceChildren()
      reveal.checked=false;consent.hidden=!view.covers.count
      btn('canvas').hidden=!!panel;btn('return').hidden=!panel
      btn('reuse').disabled=!canvas.saved;btn('keep').disabled=!last
      const show=(n:number,p?:Position)=>{dialog.close();void jump(n,p).catch(fail)}
      const g=validationSlice(now)
      visit(state.marks,g,(mark,index)=>{
        const del=button('×',()=>{
          state.marks=state.marks.slice(ZERO,index).concat(state.marks.slice(index+ONE))
          del.previousElementSibling?.remove();del.remove();save()
        })
        del.ariaLabel='Remove '+mark.title
        nav.append(button(mark.title,()=>show(mark.page,mark)),del)
      })
      if(!panel){
        const b=button('Canvas · fit page',()=>show(ONE))
        const card=cover(doc,'Canvas','',undefined)
        card.querySelector('strong')!.remove()
        b.prepend(card);pages.append(b)
      }
      else{
        visit(toc,validationSlice(now),item=>pages.append(button(item.title,()=>show(item.page))))
        const input=doc.createElement('input')
        input.type='number';input.min=String(ONE);input.max=String(panel.pdf.source.numPages)
        input.value=String(panel.page);input.ariaLabel='Page number';input.required=true
        pages.append(input,button('Go to page',()=>{if(input.reportValidity())show(input.valueAsNumber)}))
      }
      title.placeholder=panel?'Page '+panel.page:'Canvas view '+(state.marks.length+ONE)
      title.value='';status.textContent=''
      dialog.showModal()
    }
    const trigger=button('',open)
    trigger.className='reading-trigger';trigger.ariaLabel='Pages and elements'
    const icon=doc.createElementNS('http://www.w3.org/2000/svg','svg')
    icon.setAttribute('viewBox','0 0 24 24')
    const path=doc.createElementNS(icon.namespaceURI,'path')
    path.setAttribute('d','M5 3h14v18l-7-5-7 5z');icon.append(path);trigger.append(icon)
    if(!managed)header.append(trigger)
    btn('pin').onclick=()=>{
      if(state.marks.length>=v['runtime.limits.maxQueueDepth']){status.textContent='Bookmark limit reached';return}
      state.marks[state.marks.length]=position(panel?.camera??cam,panel?.page??ONE,title.value.trim()||title.placeholder)
      save();dialog.close()
    }
    btn('end').onclick=()=>dialog.close()
    dialog.onclick=e=>{
      const b=dialog.getBoundingClientRect()
      if(e.target===dialog&&(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom))dialog.close()
    }
    visit(canvas.order??tools,validationSlice(now),t=>{
      const o=doc.createElement('option');o.value=t;o.textContent=get(dock,'[data-tool="'+t+'"]').ariaLabel;menu.add(o)
    })
    btn('first').onclick=()=>{
      const order=[menu.value]
      visit(canvas.order??tools,validationSlice(now),t=>{if(t!==menu.value)order[order.length]=t})
      orderTools(dock,order,now);canvas.order=order
      menu.prepend(menu.selectedOptions[ZERO]!);save();status.textContent='Toolbar updated'
    }
    const insert=(pts:Point[])=>{
      dialog.close();handle?.remove()
      const b=button('✓',()=>{
        const p=cam.doc({x,y}),offset=pts[ZERO]!,placed:Point[]=[]
        visit(pts,validationSlice(now),t=>{placed[placed.length]={x:t.x-offset.x+p.x,y:t.y-offset.y+p.y}})
        view.insert(placed);b.remove()
      })
      let x=host.innerWidth*HALF,y=host.innerHeight*HALF
      if(managed){b.click();return}
      const draw=()=>b.style.transform='translate3d('+x+'px,'+y+'px,0) translate(-50%,-50%)'
      b.className='element-handle';b.ariaLabel='Drag to position and confirm element'
      let drag=false
      b.onpointerdown=e=>{b.setPointerCapture(e.pointerId);drag=false}
      b.onpointermove=e=>{
        if(!b.hasPointerCapture(e.pointerId))return
        drag=true;x=e.clientX;y=e.clientY;draw()
      }
      b.onkeydown=e=>{if(e.key==='Escape')b.remove()}
      b.addEventListener('click',e=>{if(drag&&e.detail){e.stopImmediatePropagation();drag=false}},{capture:true})
      handle=b;root.append(b);draw();b.focus()
    }
    visit(Array.from(dialog.querySelectorAll<HTMLButtonElement>('[data-element]')),validationSlice(now),b=>{
      b.onclick=()=>{
        const pts:Point[]=[]
        visit(Array.from(b.querySelector('polyline')!.points),validationSlice(now),p=>{pts[pts.length]={x:p.x,y:p.y}})
        insert(pts)
      }
    })
    btn('keep').onclick=()=>{
      if(!last||last.count>v['runtime.limits.maxIterations']){status.textContent='Choose a shorter stroke';return}
      const points:Point[]=[]
      const budget=validationSlice(now)
      for(let i:number=ZERO;i<last.count&&budget.take();i++)points[i]=point(last,i)
      if(points.length!==last.count)throw Error('Element deadline')
      canvas.saved=points;save();btn('reuse').disabled=false;status.textContent='Stroke saved as an element'
    }
    btn('reuse').onclick=()=>{if(canvas.saved)insert(canvas.saved)}
    const bar=doc.createElement('div')
    bar.className='reader-header rail'
    const back=async()=>{
      if(!panel)return
      save();dialog.close()
      const closing=panel
      panel=undefined;state=canvas;key=canvasKey
      bar.remove();header.inert=false;dock.inert=false;header.append(trigger);trigger.focus()
      await closing.close()
    }
    btn('return').onclick=()=>void back().catch(fail)
    file.onchange=async()=>{
      const f=file.files?.[ZERO];if(!f)return
      if(f.size>v['storage.import.maxArchiveBytes']){status.textContent='PDF is too large';return}
      file.disabled=true
      try{
        const data=new Uint8Array(await f.arrayBuffer())
        const target='pdf/'+Array.from(new Uint8Array(await host.crypto.subtle.digest('SHA-256',data))).join('-')
        const source=await openPdf(data),saved=await load(target)
        if(signal.aborted){await source.destroy();return}
        const pdf=new PdfModule(source,()=>doc.createElement('canvas'),v,now)
        await new Promise<void>((ok,no)=>{
          const tx=conn.transaction('marks'),q=tx.objectStore('marks').openCursor(IDBKeyRange.bound([target,ZERO],[target,v['runtime.limits.maxHistoryOps']]))
          const budget=validationSlice(now)
          q.onsuccess=()=>{
            const c=q.result
            if(!c)return
            if(!budget.take()){tx.abort();return}
            pdf.annotate(c.value.page,c.value.mark);c.continue()
          }
          tx.oncomplete=()=>ok();tx.onabort=()=>no(tx.error??Error('Annotation limit'))
        })
        const next=new PdfPanel(pdf,doc,host.innerWidth,host.innerHeight,host.devicePixelRatio,v,now,fail,(page:number,mark:Mark)=>{
          const tx=conn.transaction('marks','readwrite'),s=tx.objectStore('marks')
          const counter=s.get(target)
          counter.onsuccess=()=>{
            const index=(counter.result??ZERO)+ONE
            if(index>v['runtime.limits.maxHistoryOps']){tx.abort();return}
            s.put(index,target);s.add({page,mark},[target,index])
          }
          tx.onabort=()=>fail(tx.error??Error('Annotation limit'))
        })
        try{
          toc=await outline(source,v,now)
          await next.show(saved.last?.page??ONE)
          if(saved.last){restore(next.camera,saved.last);await next.show(saved.last.page)}
        }catch(e){await next.close();throw e}
        if(signal.aborted){await next.close();return}
        save();panel=next;key=target;state=saved
        next.positionChanged=later
        bar.append(trigger);header.inert=true;dock.inert=true;root.append(next.root,bar);dialog.close();trigger.focus()
      }catch(e){status.textContent=String(e)}finally{file.value='';file.disabled=false}
    }
    scope.own(()=>{changed=undefined;save();if(panel)void panel.close().catch(fail)})
    return (section:string)=>{
      const label=section==='elements'?'Elements':section==='toolbar'?'Toolbar order':'Saved views'
      dialog.dataset.section=section
      dialog.ariaLabel=label;get(dialog,'h2').textContent=label
      open()
    }
  }
  return {attach,commit,moved,close:async()=>(await db).close()}
}
