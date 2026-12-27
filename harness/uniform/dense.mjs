import fs from 'node:fs'
import path from 'node:path'
import {Scene} from '../../dist/L3/edit.js'
import {LiveInk,InkPool,inkStyle} from '../../dist/L3/ink.js'
import {defaults as v} from '../../dist/L1/generated/registry.js'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const read=name=>JSON.parse(fs.readFileSync(path.join(process.env.ATLAS_FIXTURES,name)))
const scene=new Scene(v,()=>performance.now()),pool=new InkPool(v['runtime.limits.maxCacheBytes'])
const palette=read('protocol.json').palette
let n=0
for(const [i,pts] of read('dense.json')){
 const live=new LiveInk(pool,v,{min:0,max:1},()=>performance.now())
 pts.forEach(([x,y,p,tx,ty],k)=>live.real({x:x/1024,y:y/1024,pressure:p/65535,tiltX:tx/1000,tiltY:ty/1000,time:k*1000/240}))
 const style={...inkStyle(v,['ball','fountain','pencil','brush','marker'][i],palette[i],n),width:[2,5,2,8,12][i]}
 scene.add(live.finish('s'+n,n,style),false)
 n++
}
assert.equal(n,10000)
function hash(){
 const h=createHash('sha256')
 for(let i=0;i<n;i++){
  const shape=scene.get('s'+i)
  if(!shape)continue
  const {chunks,...fields}=shape.source
  h.update(JSON.stringify([fields,shape.bounds,shape.cuts]))
  for(const c of chunks)for(const arr of Object.values(c))h.update(arr)
 }
 return h.digest('hex')
}
const origin=hash()
const pt=i=>({x:(30+i*100)*1.5,y:(150+i*43)*1.5})
const sweeps=Array.from({length:11},(_,i)=>({a:pt(i),b:pt(i+1),r:v['tools.eraser.diameter']/2}))
const rows=[]
for(const mode of ['stroke','point','segment']){
 const start=performance.now()
 const patch=scene.erase(sweeps,mode)
 const elapsed=performance.now()-start
 assert.ok(patch.changes.length>0)
 const changed=hash()
 assert.notEqual(changed,origin)
 scene.undo()
 const restored=hash()
 assert.equal(restored,origin)
 rows.push({mode,elapsed,affected:patch.changes.length,changed,restored})
 console.error(mode,elapsed,patch.changes.length)
}
console.log(JSON.stringify({source:n,chunks:scene.tree.size,origin,rows,method:'Node geometry only, no display',physical:'WAIVED_BY_USER / NOT_TESTED'}))
