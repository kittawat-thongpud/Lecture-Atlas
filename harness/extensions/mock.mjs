import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import {host} from '../uniform/host.mjs'
import {faults} from '../../packages/plugin-test-harness/faults.mjs'
const sample=JSON.parse(fs.readFileSync('docs/vnext-architecture/plugin-platform/plugin-manifest.schema.example.json')).examples[0]
const expected=await faults(sample)
await host(process.argv[2],async(browser,origin)=>{
 const page=await browser.newPage()
 await page.route('**/packages/**',route=>{
  const resource=new URL(route.request().url()).pathname
  if(!/^\/packages\/[a-z-]+\/(dist\/)?(index|faults)\.m?js$/.test(resource))return route.abort()
  return route.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.resolve('.'+resource))})
 })
 await page.route(origin+'/dist/**',r=>r.continue({url:r.request().url().replace('/dist/','/')}))
 await page.route('**/start.mjs',route=>route.fulfill({contentType:'text/javascript',body:'// standalone'}))
 await page.goto(origin)
 const result=await page.evaluate(async sample=>(await import('/packages/plugin-test-harness/faults.mjs')).faults(sample),sample)
 assert.deepEqual(result,expected)
 console.log('Mock replay parity',process.argv[2],JSON.stringify(result))
})
