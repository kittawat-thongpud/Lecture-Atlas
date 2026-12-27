import {chromium} from 'playwright'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const web=process.env.PROBE_SITE==='legacy'?path.join(process.env.ATLAS_OLD,'web'):path.join(process.env.ATLAS_V1,'build','site')
const fixtures=process.env.ATLAS_FIXTURES
const types={'.pdf':'application/pdf','.gif':'image/gif','.png':'image/png','.json':'application/json','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.html':'text/html','.webp':'image/webp','.wasm':'application/wasm'}
export async function host(channel,fn){
  const server=http.createServer((req,res)=>{
    const url=decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    const dir=url.startsWith('/fixture/')?fixtures:web
    const file=path.resolve(dir,url==='/'?'index.html':url.slice(dir===web?1:9))
    if(!file.startsWith(dir+path.sep)||!fs.statSync(file,{throwIfNoEntry:false})?.isFile()){res.writeHead(404);res.end();return}
    res.writeHead(200,{'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp','Content-Type':types[path.extname(file)]||'application/octet-stream'})
    fs.createReadStream(file).pipe(res)
  })
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
  let browser
  try{
    browser=await chromium.launch({channel,headless:true,args:['--enable-precise-memory-info','--disable-background-timer-throttling','--disable-renderer-backgrounding']})
    await fn(browser,'http://127.0.0.1:'+server.address().port)
  }finally{await browser?.close();server.closeAllConnections();server.close()}
}
