import {host} from '../uniform/host.mjs'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
process.env.PROBE_SITE='M4'
async function exercise(){
 const {defaults:v}=await import('/L1/generated/registry.js')
 const {PdfModule,point,local}=await import('/L4/pdf/pdf.js'),{PdfPanel}=await import('/L5/pdf-panel.js')
 const {HtmlModule}=await import('/L4/html/html.js')
 const {openPdf,encoder}=await import('/pdf-port.mjs')
 const bytes=new Uint8Array(await (await fetch('/fixture/slides.pdf')).arrayBuffer())
 const src=await openPdf(bytes.slice())
 const check=(v,msg)=>{if(!v)throw Error(msg)}
 const now=()=>performance.now(),pdf=new PdfModule(src,()=>document.createElement('canvas'),v,now)
 const panel=new PdfPanel(pdf,document,800,600,1,v,now,e=>{throw e})
 document.querySelector('#app').append(panel.root)
 check(src.numPages===320,'pages')
 const begun=now()
 for(let i=1;i<=src.numPages;i++)await panel.show(i)
 check(pdf.current===320&&pdf.evictions>0&&pdf.peak<=v['runtime.limits.maxCacheBytes'],'cache')
 const sweep=now()-begun
 const pending=pdf.thumbnail(3,128);pdf.cancelThumbnail();check(!await pending,'stale thumbnail')
 pdf.bookmark(80);check(pdf.bookmarks.has(80),'bookmark')
 const thumb=await pdf.thumbnail(7,128)
 check(thumb.width>0,'thumbnail')
 await pdf.outline()
 const mark={marker:false,width:0.003,points:[{x:.48,y:.5},{x:.52,y:.5}]}
 pdf.annotate(320,mark)
 const zooms=[]
 for(const scale of [1,4,8,1]){
   panel.zoom(scale)
   await panel.show(320)
   const at=point({x:.5,y:.5},panel.frame)
   const b=local(at,panel.frame)
   const px=panel.overlay.getContext('2d').getImageData(0,0,800,600).data
   let mx=0,my=0,w=0
   for(let k=3;k<px.length;k+=4)if(px[k]){
    const i=k>>2;mx+=(i%800+.5)*px[k];my+=(Math.floor(i/800)+.5)*px[k];w+=px[k]
   }
   const error=Math.hypot(mx/w-at.x,my/w-at.y)
   check(w&&error<=1&&Math.abs(b.x-.5)<1e-8&&Math.abs(b.y-.5)<1e-8,'alignment '+error)
   zooms.push({scale,error})
 }
 const out=await pdf.export(bytes,await encoder())
 const readback=await openPdf(new Uint8Array(await out.arrayBuffer()))
 check(readback.numPages===320,'export')
 await readback.destroy()
 const summary={pages:src.numPages,tiles:pdf.rendered,evictions:pdf.evictions,peak:pdf.peak,sweep,zooms,exportBytes:out.size}
 await panel.close()
 check(pdf.bytes===0,'cache retained')
 const html=new HtmlModule(document,v),abort=new AbortController()
 const code='<script>let d=false,t=false;try{d=!!parent.document}catch{}try{t=!!localStorage}catch{}parent.postMessage({d,t,bridge:!!self.chrome?.webview},"*");fetch("https://invalid.invalid/ping").catch(()=>{});</script>'
 const received=new Promise((ok,bad)=>{
   const timer=setTimeout(()=>bad(Error('iframe timeout')),5000)
   addEventListener('message',e=>{clearTimeout(timer);ok([e.origin,e.data])},{once:true})
 })
 const poster=html.poster(code)
 check(!poster.querySelector('script'),'poster execution')
 const frame=html.open(code,{active:true,network:false,signal:abort.signal})
 document.body.appendChild(frame)
 const [origin,proof]=await received
 check(origin==='null'&&!proof.d&&!proof.t&&!proof.bridge,'frame isolation')
 abort.abort();check(!frame.isConnected,'frame retained')
 return {summary,origin,proof,hardware:'WAIVED_BY_USER / NOT_TESTED',weights:'UNAVAILABLE / adapter tests only'}
}
for(const channel of ['chrome','msedge'])await host(channel,async(browser,origin)=>{
 const page=await browser.newPage({viewport:{width:800,height:600}})
 const external=[],errors=[]
 page.on('pageerror',e=>errors.push(String(e)))
 page.on('request',r=>{if(!r.url().startsWith(origin+'/'))external.push(r.url())})
 await page.route('**/start.mjs',r=>r.fulfill({contentType:'text/javascript',body:''}))
 await page.goto(origin)
 const result=await page.evaluate(exercise)
 assert.deepEqual(errors,[]);assert.deepEqual(external,[])
 console.log(channel,JSON.stringify(result))
 fs.mkdirSync(process.argv[2],{recursive:true})
 fs.writeFileSync(path.join(process.argv[2],channel+'-documents.json'),JSON.stringify(result,null,2))
})
