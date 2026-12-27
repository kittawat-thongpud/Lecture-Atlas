import test from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v} from '../dist/L1/generated/registry.js'
import {BoardModule} from '../dist/L4/board/board.js'
import {NoteModule} from '../dist/L4/note/note.js'
import {LibraryModule} from '../dist/L4/library/library.js'
import {RecognitionModule} from '../dist/L4/recognition/recognition.js'
import {transmit} from '../dist/L4/export/port.js'
const clock=()=>performance.now()
test('nested board cycle, selection, poster epochs and single lease handoff',()=>{
 const leases=[],board=new BoardModule(v,clock,{assign:id=>leases.push(id)})
 const cards=Array.from({length:160},(_,i)=>({x:i*10,y:0,width:20,height:20,id:String(i),target:'child',kind:'canvas'}))
 for(const id of ['map','child','leaf'])board.register({id,cards,links:[['0','1']],direct:'direct-'+id})
 board.enter('map');board.camera(41,-3,4);board.select('5')
 const saved=board.state
 board.enter('child');board.enter('leaf');assert.equal(board.depth,2)
 board.edit('source')
 assert.equal(leases.at(-1),'source')
 board.back();assert.equal(leases.at(-1),'direct-leaf')
 board.back();board.back();assert.deepEqual(board.state,saved)
 board.enter('child');board.enter('leaf');board.enter('map')
 assert.deepEqual(board.state,saved);assert.equal(board.depth,0)
 assert.equal(board.visible({x:0,y:0,width:2400,height:500}).length,64)
 assert(board.poster('canvas',2,'still'));assert(!board.poster('canvas',1,'stale'))
 for(const mode of ['single','slide','vertical','horizontal']){
  board.configure(cards[0],mode,2,4)
  assert.deepEqual(board.panel(cards[0],2,4),{x:mode==='horizontal'?20:0,y:mode==='vertical'?20:0})
 }
 board.close();assert.equal(leases.at(-1),undefined)
})
test('IME groups composition, normalizes and links without premature undo',()=>{
 const facts=[],note=new NoteModule('note',v,{submit:f=>facts.push(f)},clock)
 note.begin()
 for(const text of ['T','ท','ไทย 中文\r\natlas:ไทย/1'])note.update({text,offset:0,length:note.text.length})
 assert.equal(facts.length,0);assert(!note.undo());note.finish()
 assert.equal(note.text,'ไทย 中文\natlas:ไทย/1');assert.deepEqual(note.links(),['atlas:ไทย/1'])
 assert(note.undo());assert.equal(note.text,'')
})
test('folder graph, cursor invalidation, tag queries, virtual range and trash',()=>{
 const library=new LibraryModule(v,clock,{submit(){}},{})
 library.put({id:'one',title:'Library',kind:'folder',tags:[]})
 const search=library.cursor('class')
 library.put({id:'two',title:'Unit',kind:'note',tags:['class'],parent:'one'})
 assert.throws(search);assert.equal(library.cursor('CLASS')().rows[0].id,'two')
 library.trash('two');assert.equal(library.cursor('', 'one',true)().rows.length,1)
 assert.throws(()=>library.put({id:'one',title:'Loop',kind:'folder',tags:[],parent:'one'}))
 const grid=library.visible(800,600,10000,Array(1000))
 assert(grid.first>0&&grid.rows.length<100)
})
test('model adapters, unloaded weights, cancellation, late data, timeout, idle release and memory',async()=>{
 let worker,released=0
 const engine={reserveBytes:400,create:()=>worker={terminate(){released++},postMessage(m){this.epoch=m.epoch}}}
 const m=new RecognitionModule({...v,'workers.ai.ocrTimeoutMs':15,'workers.ai.releaseDelayMs':10},{Ink2TeX:engine,PaddleOCR:engine})
 const data=new ArrayBuffer(64)
 const stale=m.infer('Ink2TeX',data),staleWorker=worker
 const result=m.infer('PaddleOCR',data)
 staleWorker.onmessage({data:{epoch:staleWorker.epoch,text:'wrong'}})
 worker.onmessage({data:{epoch:worker.epoch,text:'test fixture'}})
 await assert.rejects(stale);assert.equal(await result,'test fixture')
 await new Promise(r=>setTimeout(r,30));assert.equal(released,2)
 await assert.rejects(m.infer('PaddleOCR',data));assert.equal(released,3)
 await assert.rejects(new RecognitionModule(v,{}).infer('Ink2TeX',data))
 await assert.rejects(new RecognitionModule({...v,'workers.ai.memoryBytes':401},{Ink2TeX:engine}).infer('Ink2TeX',data))
})
test('export and print stream never exceed IPC budget and abort without finish',async()=>{
 const blob=new Blob([new Uint8Array(3000000)])
 for(const cancel of [true,false]){
  let sent=0,ended=false,aborted=false
  const controller=new AbortController()
  const job=transmit(blob,true,{async begin(type,size,print){assert(print);assert.equal(size,blob.size)},
   async append(i,d){assert(d.length+64<=v['runtime.limits.maxIpcBytes']);sent+=d.length;if(cancel)controller.abort()},
   async finish(){ended=true},async abort(){aborted=true}},v,clock,controller.signal)
  if(cancel)await assert.rejects(job);else{await job;assert.equal(sent,blob.size)}
  assert.equal(ended,!cancel);assert.equal(aborted,cancel)
 }
})
