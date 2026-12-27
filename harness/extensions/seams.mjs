import assert from 'node:assert/strict'
import {host} from '../uniform/host.mjs'
await host(process.argv[2]??'chrome',async(browser,origin)=>{
 const page=await browser.newPage(),errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.goto(origin)
 await page.locator('.settings-trigger').click({timeout:6000})
 await page.getByRole('button',{name:'Plugins',exact:true}).click()
 await page.locator('.plugin-settings [aria-label="Plugin category"]').selectOption("runtime")
 await page.locator('.plugin-settings').getByText('maxCpuSliceMs',{exact:false}).first().waitFor({timeout:4000})
 await page.locator('.plugin-settings button').last().click()
 await page.keyboard.press('Escape')
 const data=await page.evaluate(async()=>{
  const {Workspace}=await import('/L1/storage/db.js'),{Vault,linkSticker}=await import('/L1/storage/extensions.js')
  const {Wal}=await import('/L1/storage/wal.js'),{recover}=await import('/L1/storage/recover.js')
  const {defaults:v}=await import('/L1/generated/registry.js')
  const db=await Workspace.open(indexedDB,'seams',v,()=>performance.now(),crypto.subtle)
  const w=new Wal(db),h=await w.acquire('a'),id='atlas.plugin.tape-tool'
  const item={provider:id,id:'obj',before:null,after:'data',alt:'Tape',fallback:'covered'}
  const op={kind:'extension',doc:'a',opId:'1',generation:1,fence:h.fence,base:0,prev:'',meta:JSON.stringify(item),points:0,chunks:[]}
  await w.publish(op);await w.publish(op)
  const after=await recover(db,await w.acquire('a'))
  const vault=new Vault(db,id,'a'),entry={key:'hello',base:0,value:'abc',identity:'once'}
  await vault.cas(entry);await vault.cas(entry)
  let conflicts=0
  try{await vault.cas({...entry,identity:'another'})}catch{conflicts++}
  const sticker=Uint8Array.of(1,2,3).buffer
  const hash=await linkSticker(db,'x','one',sticker,'image/png')
  await linkSticker(db,'y','two',sticker,'image/png')
  const proof=[after.rows.length,after.head.rev,(await vault.get('hello')).rev,conflicts,
   await db.read('projections',['sticker',hash]),(await db.read('doc_ext_data',['a',id,'obj'])).fallback]
  db.close();return proof
 })
 assert.deepEqual(data,[1,1,1,1,2,'covered']);assert.deepEqual(errors,[]);console.log('Chromium IDB and Composer OK',data)
})
