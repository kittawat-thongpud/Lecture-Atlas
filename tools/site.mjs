import fs from 'node:fs'
import path from 'node:path'
const dest='build/site'
fs.mkdirSync(dest,{recursive:true})
fs.cpSync('site',dest,{recursive:true})
for(const [name,src] of Object.entries({'pdf-engine.mjs':'pdfjs-dist/build/pdf.min.mjs','pdf.worker.mjs':'pdfjs-dist/build/pdf.worker.min.mjs','pdf-export.mjs':'pdf-lib/dist/pdf-lib.esm.min.js','PDFjs-LICENSE.txt':'pdfjs-dist/LICENSE','PDF-lib-LICENSE.txt':'pdf-lib/LICENSE.md'})){
  fs.copyFileSync(path.join('node_modules',src),path.join(dest,name))
}
fs.cpSync('dist',dest,{recursive:true,filter:p=>!p.endsWith('.d.ts')})
fs.writeFileSync(path.join(dest,'checkpoint.mjs'),"import {checkpointWorker} from './L5/desk/checkpoint.js'\ncheckpointWorker(self)\n")
fs.writeFileSync(path.join(dest,'import.mjs'),"import {importer} from './L4/importers/atlas-v049/import.js'\nimporter(self,()=>performance.now(),crypto.subtle)\n")
fs.writeFileSync(path.join(dest,'index-worker.mjs'),"import {indexWorker} from './L1/index-worker.js'\nimport {defaults} from './L1/generated/registry.js'\nindexWorker(self,defaults,()=>performance.now())\n")
fs.writeFileSync(path.join(dest,'storage.mjs'),"import {serveStorage} from './L1/storage/worker.js'\nserveStorage(self,indexedDB,crypto.subtle,()=>performance.now())\n")
fs.writeFileSync(path.join(dest,'worker.mjs'),"import {serve} from './L3/service.js'\nserve(self,()=>performance.now(),(w,h)=>new OffscreenCanvas(w,h),opts=>new ImageDecoder(opts))\n")
process.argv.push('--site')
await import('./pilots.mjs')
fs.writeFileSync(path.join(dest,'start.mjs'),"import {bundles} from './catalog.mjs'\nimport {workspace} from './L5/desk/workspace.js'\nworkspace({openPdf:async data=>(await import('./pdf-port.mjs')).openPdf(data),encoder:()=>import('./pdf-export.mjs'),bundles}).catch(e=>{document.getElementById('main').textContent='Workspace could not open. '+e;console.error(e)})\n")
