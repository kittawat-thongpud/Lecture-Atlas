import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
export function allowed(m,tag,lock){
 return tag==='v'+m.version&&/^\d+\.\d+\.\d+$/.test(m.version)&&lock.PROMOTION_LOCK===m.version&&lock.remote===true
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
 const read=p=>JSON.parse(fs.readFileSync(p))
 const m=read('atlas-release.json'),lock=read('promotion-lock.json')
 const file=n=>read('generated/'+n+'.json')
 const digest=createHash('sha256').update(fs.readFileSync('atlas-release.json')).digest('hex')
 for(const item of [file('ci'),file('windows'),file('android'),file('headers').backup.producer,file('headers').sync.producer])
   assert.equal(item.manifestSha256,digest)
 assert.equal(file('ci').tag,'v'+m.version);assert.equal(file('android').versionCode,m.buildSerial)
 assert.equal(file('windows').fileVersion,m.version.split('-')[0]+'.'+m.buildSerial)
 if(process.argv[2]==='release')assert.ok(allowed(m,process.argv[3],lock),'Tag mismatch, prerelease or locked promotion')
 console.log('Verified',m.codename,m.version,digest)
}
