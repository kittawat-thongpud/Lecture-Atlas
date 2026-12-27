import test from 'node:test'
import assert from 'node:assert/strict'
import {outline} from '../dist/L5/reader.js'
import {defaults as v} from '../dist/L1/generated/registry.js'
test('PDF outline includes named and indirect nested destinations',async()=>{
 const pdf={numPages:4,getDestination:async n=>n==='start'?[0]:null,getPageIndex:async ref=>ref.i,
 getOutline:async()=>[{title:'Chapter',dest:'start',items:[{title:'§2',dest:[{i:2}]}]},{title:'bad',dest:[4]}]}
 assert.deepEqual(await outline(pdf,v,()=>0),[{page:1,title:'Chapter'},{page:3,title:'§2'}])
 const loop={title:'cycle',items:[]};loop.items.push(loop)
 await assert.rejects(outline({...pdf,getOutline:async()=>[loop]},v,()=>0),/limit/)
})

