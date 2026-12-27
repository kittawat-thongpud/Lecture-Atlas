import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {defaults as v} from '../dist/L1/generated/registry.js'
import {convert} from '../dist/L4/importers/atlas-v049/import.js'
import {CatalogIndex} from '../dist/L1/index-worker.js'
import {Backoff} from '../dist/L1/storage/sync.js'
const hash=b=>createHash('sha256').update(b).digest('hex')
const archive=(j,bytes=Buffer.alloc(0))=>{
 const meta=Buffer.from(typeof j==='string'?j:JSON.stringify(j))
 return Buffer.concat([Buffer.from('LECTURE-ATLAS/1\n'+meta.length+'\n'+hash(meta)+'\n'),meta,bytes])
}
const parse=(bytes,config=v)=>convert(Uint8Array.from(bytes).buffer,config,()=>performance.now(),crypto.subtle)
const empty=()=>({tables:{'lecture-canvas':{snapshots:[]},'lecture-mini-library':{documents:[],catalog:[],tags:[],files:[]},
  'lecture-library-groups':{groups:[],assignments:[],trash:[],legacyGroups:[]}},local:[],binaries:[]})
test('archive header, framing, names, nested duplicate keys, numeric and depth limits',async()=>{
 const valid=archive(empty()),corrupt=Buffer.from(valid)
 corrupt[25]^=1
 assert.equal((await parse(valid)).entities.length,0)
 for(const bytes of [corrupt,valid.subarray(0,-1),Buffer.concat([valid,Buffer.of(0)]),Buffer.from('SQLite format 3\0'),
   Buffer.from(valid.toString().replace(/\n\d+\n/,'\n999999999999999999\n')),
   archive('{"a":1,"\\u0061":2}'),archive('{"bad":1e999}'),archive('{"__proto__":null}'),
   archive('{"a":'+'['.repeat(33)+']'.repeat(33)+'}'),archive({...empty(),local:[['lecture-board-library-v1','{"notebooks":[],"notebooks":[]}']]}),
   archive({...empty(),local:[['unknown','value']]}),archive({...empty(),tables:{...empty().tables,'evil':{}}})])await assert.rejects(parse(bytes))
 await assert.rejects(parse(valid,{...v,'storage.import.maxArchiveBytes':valid.length-1}))
 const bad=Buffer.of(255,254)
 await assert.rejects(parse(Buffer.concat([Buffer.from('LECTURE-ATLAS/1\n2\n'+hash(bad)+'\n'),bad])))
})
test('reject MIME mismatch, orphaned or discontinuous resources, cycles, ambiguous rows, missing pages',async()=>{
 const bytes=Buffer.from('not a PDF')
 await assert.rejects(parse(archive({...empty(),binaries:[{type:'application/pdf',size:bytes.length,hash:hash(bytes)}]},bytes)))
 for(const parent of ['a','unknown']){
  const input=empty()
  input.tables['lecture-library-groups'].groups=[['a',{id:'a',name:'A',parentId:parent}]]
  await assert.rejects(parse(archive(input)))
 }
 const input=empty()
 input.local=[['lecture-board-library-v1','indexeddb:lecture-canvas-v1']]
 await assert.rejects(parse(archive(input)))
 input.tables['lecture-canvas'].snapshots=[['lecture-board-library-v1',{format:'ink-blocks-v1',count:2}],['ink-block/00000000','{"notebooks":']]
 await assert.rejects(parse(archive(input)))
 input.tables['lecture-canvas'].snapshots.push(['ink-block/00000001','[]}'])
 assert.equal((await parse(archive(input))).entities.length,0)
 input.local.push(input.local[0]);await assert.rejects(parse(archive(input)))
})
test('cyclic Board graph keeps stable references without expansion, HTML stays inert',async()=>{
 const input=empty()
 for(const [key,to] of [['a','b'],['b','a']])input.local.push(['lecture-mind-map-v1/'+key,JSON.stringify({id:key,title:key,nodes:[{id:'c',kind:'board',ref:to,x:0,y:0,width:2,height:3}],links:[]})])
 input.tables['lecture-mini-library'].documents.push(['html',{id:'html',kind:'html',title:'demo',body:'<script>throw Error()</script>'}])
 const a=await parse(archive(input)),b=await parse(archive(input))
 assert.deepEqual(a,b)
 assert.equal(a.entities[0].cards[0].target,a.entities[1].id)
 assert.equal(a.entities[1].cards[0].target,a.entities[0].id)
 assert.match(a.entities[2].source,/script/)
})
test('cold index invalidates stale cursors, stale events ignored, backoff seeded and capped',()=>{
 const index=new CatalogIndex(v,()=>performance.now()),entity={title:'A สวัสดี 中文',tags:['Demo']}
 index.update([{id:'1',entity,rev:2}]);index.update([{id:'1',rev:1}])
 assert.deepEqual(index.query('demo')().hits,['1'])
 const read=index.query('中文')
 index.update([{id:'1',rev:3}]);assert.throws(read)
 const a=new Backoff(v,785),b=new Backoff(v,785)
 for(let i=0;i<v['runtime.limits.maxRetries'];i++)assert.equal(a.next(i),b.next(i))
 assert.throws(()=>a.next(v['runtime.limits.maxRetries']))
})
