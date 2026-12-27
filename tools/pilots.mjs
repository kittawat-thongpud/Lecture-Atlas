import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {audit} from '../packages/plugin-lint/index.mjs'
import {limits,policies} from '../dist/L1/generated/extensions.js'
import assert from 'node:assert/strict'
const schema=JSON.parse(fs.readFileSync('docs/vnext-architecture/plugin-platform/plugin-manifest.schema.example.json'))
const write=process.argv.includes('--site')
const read=file=>fs.readFileSync(file,'utf8')
const entries=['laser','tape','focus']
const baseLaser=schema.examples[0]
const setting=(key,label,type,value,unit,extra={})=>({...baseLaser.settings[1],key,label,type,category:'recall',unit,
 description:label,rationale:'Keep recall covers legible',default:value,...extra})
const catalog=[baseLaser,{...baseLaser,id:'atlas.plugin.tape-tool',displayName:'Tape Tool',entry:'tape',
 capabilities:['scene.objects.register','commands.register','tools.register','ui.slot.mount'],
 settings:[setting('color','Tape color','color','#5264DA','sRGB'),setting('pattern','Pattern','enum','stripe','fill',{options:['solid','stripe']}),
  setting('straightTape','Keep horizontal','boolean',true,'toggle')],
 contributions:[{kind:'object',id:'cover',label:'Tape'},{kind:'command',id:'applyTape',label:'Apply tape'},
  {kind:'tool',id:'tape',kernel:'mask',label:'Tape'},{kind:'slot',id:'tapeButton',label:'Tape',zone:'toolbar.secondary'}]}]
const range=policies.find(x=>x.key==='sessionMinutes')
catalog.push({...baseLaser,id:'atlas.plugin.focus-timer',displayName:'Focus Timer',entry:'focus',
 capabilities:['storage.self.read','storage.self.write','events.subscribe:timer.elapsed','ui.slot.mount','scheduler.deadline'],
 budgetRequests:{maxCpuSliceMs:limits.maxCpuSliceMs},
 settings:[{...setting('sessionMinutes','Session minutes','integer',range.default,range.unit,{min:range.min,max:range.max,step:range.step}),
  category:'focus',description:'Applies on the next start',rationale:'Keep a session deadline fixed',hotReloadable:false}],
 contributions:[{kind:'slot',zone:'floating.hud',id:'focusMeter',label:'Focus'}]})
const modules=["import {scoped} from './sdk.mjs'"]
const records=[]
for(const id of entries){
 const source=read('pilots/'+id+'.ts')
 assert.deepEqual(audit(source,id+'.ts'),[])
 const mod=read('build/pilots/'+id+'.js').replaceAll("'@lecture-atlas/plugin-sdk'","'./sdk.mjs'")
 const base=catalog.find(x=>x.entry===id)
 assert.ok(base&&base.execution==='trusted-bundle')
 const manifest={...base,digest:createHash('sha256').update(mod).digest('hex')}
 assert.ok(Buffer.byteLength(JSON.stringify(manifest))<=limits.maxManifestBytes)
 if(write){
  fs.writeFileSync('build/site/'+id+'.mjs',mod)
  fs.writeFileSync('build/site/'+id+'.manifest.json',JSON.stringify(manifest))
 }
 modules.push("import "+id+" from './"+id+".mjs'")
 records.push('{meta:'+JSON.stringify(manifest)+',open:async(call,settings,signal)=>{await '+id+'.activate(scoped(call,settings,signal),signal);return '+id+'}}')
}
if(write){
 const source=read('pilots/study.json')
 const manifest={...schema.examples[1],id:'atlas.widget.study-timer',displayName:'Flashcard Timer',widgetType:'timer',
  digest:createHash('sha256').update(source).digest('hex')}
 fs.writeFileSync('build/site/study.manifest.json',JSON.stringify(manifest))
 fs.writeFileSync('build/site/study.json',source)
 records.push('{meta:'+JSON.stringify(manifest)+',source:'+JSON.stringify(source)+'}')
 fs.writeFileSync('build/site/sdk.mjs',read('packages/plugin-sdk/dist/index.js').replace('../../../dist/L1/','./L1/'))
 fs.writeFileSync('build/site/catalog.mjs',modules.join('\n')+'\nexport const bundles=['+records.join(',')+']\n')
}
console.log('Bundled plugin-lint passed',entries)
