import {chromium} from 'playwright'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import {seed,exportAtlas} from './seed.mjs'
const web=path.join(process.env.ATLAS_OLD,'web')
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
export async function prepare(browser,origin,key){
  const page=await browser.newPage({viewport:{width:1280,height:720}})
  page.setDefaultTimeout(60000)
  page.on('pageerror',err=>console.error('pageerror',key,err.message))
  await page.goto(origin)
  const state=await page.evaluate(seed,key)
  if(!key.startsWith('T'))return {page,state}
  await page.reload()
  await page.evaluate(()=>lectureCanvas.ready)
  await page.mouse.move(50,50)
  return {page,state}
}
export async function enter(page,key){
  const type=key.slice(0,2)
  await page.evaluate(type=>lectureWorkspace.documents.open(type==='T4'?{id:'board',kind:'map'}:type==='T3'?{id:'pdf',kind:'pdf'}:{id:'book/1',kind:'canvas'}),type)
  await page.locator(type==='T4'?'.lb-viewport':type==='T3'?'.lm-pager span':'.lui-ink').first().waitFor()
  if(type==='T3')await page.waitForFunction(()=>document.querySelector('.lm-pager span')?.textContent.includes('320')&&document.querySelector('.atlas-pdf-ink')?.width>300)
}
export async function archive(browser,origin,dir){
  for(const key of ['empty','multi-page','thai-cjk','media','board','folders','trash']){
    const {page}=await prepare(browser,origin,key)
    const bytes=Buffer.from(await page.evaluate(exportAtlas),'base64')
    fs.writeFileSync(path.join(dir,key+'.atlas'),bytes)
    console.log('exported',key,bytes.length)
    await page.close()
  }
}
