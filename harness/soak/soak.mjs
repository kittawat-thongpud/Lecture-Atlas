import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const folder=process.argv[2]
const {host}=await import(pathToFileURL(path.resolve('harness/uniform/host.mjs')))
const cycles=100,hardware='WAIVED_BY_USER / NOT_TESTED'
process.env.PROBE_SITE='M4'
async function boot(){
 const {mount}=await import('/L5/view.js')
 const {HtmlModule}=await import('/L4/html/html.js')
 const {BoardModule}=await import('/L4/board/board.js')
 const {NoteModule}=await import('/L4/note/note.js')
 const {PdfModule}=await import('/L4/pdf/pdf.js')
 const {openPdf}=await import('/pdf-port.mjs')
 const pdf=new Uint8Array(await (await fetch('/fixture/slides.pdf')).arrayBuffer())
 const gif=await (await fetch('/fixture/motion0.gif')).arrayBuffer()
 const {defaults:v}=await import('/L1/generated/registry.js')
 const now=()=>performance.now()
 let pages
 window.resetPdf=async()=>{pages=new PdfModule(await openPdf(pdf.slice()),()=>document.createElement('canvas'),v,now)}
 await resetPdf()
 const ensure=(ok,msg)=>{if(!ok)throw Error(msg)}
 const board={id:'parent',cards:Array.from({length:160},(_,i)=>({id:String(i),target:'source',kind:'canvas',x:i*5,y:i*5,width:120,height:100})),links:[]}
 let failures=[]
 window.step=async i=>{
   const doc='run-'+i
   const o=await mount(document,window,{address:{doc,workspace:'soak'},fail:e=>failures.push(String(e))})
   const tag=new NoteModule(doc,v,{submit:()=>{}},now)
   tag.begin();tag.update({offset:0,length:0,text:'Lecture สวัสดี 中文 atlas:source/'+i});tag.finish()
   ensure(tag.links().length===1,'tag')
   const html=new HtmlModule(document,v)
   if(i%5===0){
     const f=html.open('<b>Atlas</b><input type="range">',{network:false,active:true,signal:o.scope.signal})
     o.root.append(f)
     await new Promise(ok=>f.addEventListener('load',ok,{once:true}))
   }
   if(i%10===0){
     const data=gif.slice(0)
     await o.surfaces.image({id:'motion',mime:'image/gif',data,width:320,height:240,box:{left:0,top:0,right:320,bottom:240}},true)
   }
   const graph=new BoardModule(v,now,{assign:id=>o.surfaces.focus(id??null)})
   graph.register(board);graph.register({id:'child',cards:[],links:[],direct:'motion'})
   graph.enter(board.id);graph.camera(2,4,1.5)
   const visible=graph.visible({x:0,y:0,width:540,height:390})
   graph.enter('child');graph.edit('motion');graph.back();graph.back()
   ensure(graph.state.camera.scale===1.5&&visible.length>0&&visible.length<=v['documents.board.maxVisibleCards'],'route')
   const target=o.root.querySelector('.lui-ink')
   if(i%5!==4)o.root.querySelector('[data-tool="'+['pencil','fountain','marker','brush','pen'][i%5]+'"]').click()
   for(let j=0;j<22;j++)target.dispatchEvent(new PointerEvent(j===0?'pointerdown':j===21?'pointerup':'pointermove',
    {bubbles:true,pointerId:1,pointerType:'pen',button:j===0||j===21?0:-1,buttons:j===21?0:1,pressure:.5,clientX:60+j*10,clientY:210+j%7}))
   await o.writer.flush('switch')
   const n=1+i%320
   await pages.render(n,.5,{x:0,y:0,width:306,height:396},()=>{})
   const count=(await o.ink.send({kind:'stats'})).count
   const state=await o.writer.channel.send({kind:'status'})
   ensure(count===1&&state.rev===1&&o.writer.saved,'stroke commit')
   graph.close();html.close()
   o.close()
   ensure(!o.scope.count&&!o.ledger.total&&!o.ink.depth&&!o.media.depth&&!document.querySelector('#app').childElementCount,'teardown')
   ensure(failures.length===0,failures.join(','))
   return {page:n,bytes:pages.bytes,visible:visible.length,ack:state.rev}
 }
 window.shutdown=async()=>{await pages.close();return {tiles:pages.rendered,evictions:pages.evictions,bytes:pages.bytes,errors:failures}}
}
for(const name of ['chrome','msedge'])await host(name,async(b,o)=>{
 const p=await b.newPage({viewport:{width:540,height:390}})
 const errors=[]
 p.on('pageerror',e=>errors.push(String(e)))
 await p.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:''}))
 await p.goto(o)
 const session=await p.context().newCDPSession(p)
 const sample=async()=>{
   await p.waitForTimeout(400)
   await session.send('HeapProfiler.collectGarbage')
   const m=await session.send('Memory.getDOMCounters'),heap=await session.send('Runtime.getHeapUsage')
   return {nodes:m.nodes,listeners:m.jsEventListeners,workers:p.workers().length,heap:heap.usedSize,documents:m.documents}
 }
 await p.evaluate(boot)
 for(let i=0;i<5;i++)await p.evaluate(i=>step(i),i)
 await p.evaluate(()=>shutdown())
 const first=await sample(),start=performance.now(),work=[]
 await p.evaluate(()=>resetPdf())
 for(let i=5;i<cycles+5;i++)work.push(await p.evaluate(i=>step(i),i))
 const elapsedMs=performance.now()-start,digest=await p.evaluate(()=>shutdown()),last=await sample()
 const delta=Object.fromEntries(Object.entries(last).map(([k,n])=>[k,n-first[k]]))
 const closed=await sample()
 const record={hardware,method:'accelerated mixed documents',cycles,work,elapsedMs,first,last,closed,delta,digest,errors}
 fs.writeFileSync(path.join(folder,name+'-soak.json'),JSON.stringify(record,null,2))
 console.log(name,elapsedMs,delta,digest,closed)
 assert.equal(digest.bytes,0);assert.deepEqual(errors,[]);assert.deepEqual(digest.errors,[])
 assert.ok(delta.heap<=5*1048576&&delta.nodes<=0&&delta.listeners<=0&&delta.documents<=0&&delta.workers<=0&&closed.workers===0)
 await p.close()
})
