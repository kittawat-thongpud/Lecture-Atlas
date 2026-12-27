import {test} from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v,STRIDE,INK_CHUNK} from '../dist/L1/generated/registry.js'
import {Bound} from '../dist/L1/bounds.js'
import {InkPool,LiveInk,footprint,inkStyle,point} from '../dist/L3/ink.js'
import {Scene,capsule} from '../dist/L3/edit.js'
import {RTree,order,overlap,box} from '../dist/L3/rtree.js'
import {touches,crossing,narrow} from '../dist/L3/geometry.js'
import {InkWorker} from '../dist/L3/renderer.js'
const now=()=>0,budget=()=>new Bound(1000000,100,now)
const pool=new InkPool(32*1024*1024)
const sample=(x,y,time,pressure=1)=>({x,y,time,pressure,tiltX:0,tiltY:0})
const start=(opts=v,cal={min:0,max:1})=>new LiveInk(pool,opts,cal,now)
function stroke(points,z=1,tool='ball'){
 const live=start({...v,'input.stylus.smoothingAlpha':1})
 points.forEach(([x,y],i)=>live.real(sample(x,y,i*10)))
 return live.finish('s'+z,z,inkStyle(v,tool,'black',z))
}
test('coalesced last point, prediction isolation, fallback pressure, time offset, cancel',()=>{
 const live=start(v,{min:1,max:1})
 const a=sample(10,20,2**36),b=sample(15,25,a.time+4)
 live.feed(b,[a,b],[sample(99,99,b.time+4),sample(888,88,b.time+100)])
 assert.equal(live.previewCount,1)
 assert.equal(live.preview(0).x,99)
 live.feed(sample(20,20,b.time+4),[],[])
 assert.throws(()=>live.preview(0))
 const s=live.finish('a',0,inkStyle(v,'ball','#333',7))
 assert.equal(s.count,3)
 assert.equal(s.start,2**36)
 assert.equal(s.chunks[0].dt[2],8)
 assert.equal(s.chunks[0].pressure[1],v['input.stylus.fallbackPressure'])
 assert.equal(Object.values(s.chunks[0]).length,6)
 for(const channel of Object.values(s.chunks[0]))assert.ok(channel instanceof Float32Array)
 assert.ok(!JSON.stringify(s).includes('888'))
 assert.throws(()=>live.real(b))
 const used=pool.used
 const scratch=start()
 scratch.real(a)
 scratch.cancel()
 assert.equal(pool.used,used)
 assert.throws(()=>new InkPool(INK_CHUNK*STRIDE-1).take())
})
test('time normalized smoothing and tangent across chunk',()=>{
 function render(dt){
  const l=start()
  l.real(sample(0,0,0))
  for(let t=dt;t<=16;t+=dt)l.real(sample(10,0,t))
  return l.finish('a',0,inkStyle(v,'brush','blue',1))
 }
 assert.ok(Math.abs(point(render(4),4).x-point(render(8),2).x)<.0001)
 const s=stroke(Array.from({length:300},(_,i)=>[i,0]),1,'brush')
 assert.equal(s.chunks.length,3)
 const width=i=>footprint(s,i,v).width
 assert.ok(width(1)<width(100)&&width(299)<width(100))
 assert.equal(width(127),width(128))
 const pencil=stroke([[0,0],[1,1],[2,1]],2,'pencil')
 assert.deepEqual(footprint(pencil,1,v),footprint(structuredClone(pencil),1,v))
 assert.ok(footprint(pencil,1,v).alpha<1)
 const nib=stroke([[0,0],[20,20],[40,0]],3,'fountain')
 assert.ok(footprint(nib,1,v).width<footprint(nib,2,v).width)
})
test('bounded tree cursor visits all overlap and z order with tiny result pages',()=>{
 const cfg={...v,'runtime.limits.maxQueryCandidates':3},tree=new RTree(cfg,now),list=[]
 for(let i=0;i<1150;i++){
  const x=i*719%201,y=i*73%229
  const s=stroke([[x,y],[x+10,y+5]],i)
  list.push({bounds:tree.add(s),stroke:s})
 }
 const query=box({x:3,y:2},{x:156,y:120},0),cursor=tree.query(query)
 const matches=[]
 while(!cursor.done){const batch=cursor.next();assert.ok(batch.length<=3);matches.push(...batch)}
 const expected=list.filter(r=>overlap(r.bounds,query)).map(r=>r.stroke.z)
 assert.deepEqual(order(matches,budget()).map(r=>r.stroke.z),expected)
 assert.throws(()=>order(matches,new Bound(3,100,now)))
})
test('exact capsule, intersection and near miss',()=>{
 const a={x:0,y:0},b={x:100,y:0},s={a:{x:50,y:-25},b:{x:50,y:25},r:10}
 assert.deepEqual(capsule(a,b,s,s.r),[.4,.6])
 assert.equal(crossing(a,b,s.a,s.b),.5)
 assert.ok(touches(a,b,s.a,s.b,0))
 assert.ok(!touches(a,b,{x:30,y:3},{x:100,y:3},2))
 const tree=new RTree(v,now)
 tree.add(stroke([[0,0],[100,100]]))
 const candidates=tree.query(box(a,b,1)).next()
 assert.equal(narrow(candidates[0],{a:b,b,r:2},v,budget(),()=>true),false)
})
for(const mode of ['segment','stroke','point'])test(mode+' eraser restores immutable inverse delta and redo',()=>{
 const scene=new Scene(v,now)
 const line=stroke([[0,0],[100,0]])
 line.style.width=2 // Keep the two-unit geometry fixture independent of the toolbar preset.
 scene.add(line,false)
 scene.add(stroke([[20,-20],[20,20]],2),false)
 scene.add(stroke([[80,-20],[80,20]],3),false)
 const before=scene.get('s1'),s={a:{x:50,y:-4},b:{x:50,y:4},r:4}
 const delta=scene.erase([s],mode),after=scene.get('s1')
 assert.equal(delta.changes.length,1)
 if(mode==='stroke')assert.equal(after,undefined)
 else assert.deepEqual(after.cuts,mode==='point'?[[.45,.55]]:[[.2,.8]])
 scene.undo()
 assert.equal(scene.get('s1'),before)
 scene.redo()
 assert.equal(scene.get('s1'),after)
 scene.undo();scene.add(stroke([[1,1],[2,2]],4))
 assert.equal(scene.redo(),undefined)
})
test('point preview is reversible and a whole drag makes one history step',()=>{
 const scene=new Scene(v,now),line=stroke([[0,0],[100,0]])
 scene.add(line,false)
 const before=scene.get('s1'),a={x:33,y:0},b={x:58,y:0},r=12
 const edit=scene.prepareErase('point')
 edit.sweepStep({a,b:a,r})
 assert.ok(edit.takeDirty())
 assert.equal(edit.takeDirty(),undefined)
 assert.equal(scene.get('s1'),before)
 assert.equal(scene.undo(),undefined)
 assert.deepEqual(edit.lookup('s1').mask.path,[{a,b:a,r}])
 edit.sweepStep({a,b,r})
 assert.ok(edit.takeDirty())
 assert.deepEqual(edit.lookup('s1').mask.path,[{a,b,r}])
 const delta=edit.publish(),after=scene.get('s1')
 assert.equal(scene.erase([{a,b:a,r},{a,b,r}],'point'),undefined)
 assert.equal(scene.undo(),delta)
 assert.equal(scene.get('s1'),before)
 assert.equal(scene.undo(),undefined)
 assert.equal(scene.redo(),delta)
 assert.equal(scene.get('s1'),after)
})
test('point clips the edge of thick ink, transforms with it and preserves the original',()=>{
 const scene=new Scene(v,now),line=stroke([[0,0],[100,0]])
 line.style.width=40
 scene.add(line,false)
 const a={x:50,y:-18},s={a,b:a,r:6}
 scene.erase([s],'point')
 const before=scene.get('s1')
 assert.deepEqual(before.cuts,[])
 assert.deepEqual(before.mask.path,[s])
 scene.adjust({ids:['s1'],cx:0,cy:0,scale:2,dx:1,dy:2,angle:Math.PI/2})
 const moved=scene.get('s1').mask.path[0]
 assert.equal(moved.r,12)
 assert.ok(Math.abs(moved.a.x-37)<1e-6&&Math.abs(moved.a.y-102)<1e-6)
 scene.undo()
 assert.deepEqual(before.mask.path,[s])
 assert.equal(scene.erase([s],'point'),undefined)
 assert.ok(scene.redo())
})
test('point removes a covered dot, cancelling a preview leaves the original intact',()=>{
 const scene=new Scene(v,now)
 scene.add(stroke([[20,30]]),false)
 const before=scene.get('s1'),a={x:20,y:30},s={a,b:a,r:12}
 const edit=scene.prepareErase('point')
 edit.sweepStep(s)
 assert.equal(edit.lookup('s1'),undefined)
 assert.ok(edit.restore())
 assert.equal(scene.get('s1'),before)
 scene.erase([s],'point')
 assert.equal(scene.get('s1'),undefined)
 scene.undo()
 assert.equal(scene.get('s1'),before)
})
test('z planes route markers below ordinary ink and context loss requests restore',()=>{
 const seen=[]
 const w=new InkWorker(v,now,{make:()=>({getContext:()=>null}),lost:i=>seen.push(i)})
 w.load([stroke([[0,0],[10,10]],1),stroke([[0,0],[10,10]],2,'marker')])
 const p={lo:0,hi:3,marker:false},region={left:0,right:20,top:0,bottom:20}
 assert.deepEqual(w.ordered(region,p).map(x=>x.stroke.z),[1])
 assert.deepEqual(w.ordered(region,{...p,marker:true}).map(x=>x.stroke.z),[2])
 w.render({region,size:256},5,p)
 assert.deepEqual(seen,[5])
})

const rub=(x,y=0,r=4)=>({a:{x,y},b:{x,y},r})
test('point holes bound segment removal on sparse ink, including multiple holes and undo',()=>{
 const scene=new Scene(v,now),line=stroke([[0,0],[100,0]])
 line.style.width=2
 scene.add(line,false)
 scene.erase([rub(30),rub(70)],'point')
 const split=scene.get('s1')
 assert.equal(scene.erase([rub(30,0,2)],'segment'),undefined)
 const edit=scene.prepareErase('segment')
 edit.sweepStep(rub(50))
 assert.deepEqual(edit.lookup('s1').cuts,[[.25,.75]])
 assert.equal(scene.get('s1'),split)
 const delta=edit.publish()
 assert.equal(scene.undo(),delta)
 assert.equal(scene.get('s1'),split)
 assert.equal(scene.redo(),delta)
 scene.erase([rub(90)],'segment')
 assert.deepEqual(scene.get('s1').cuts,[[.25,1]])
 scene.erase([rub(10)],'segment')
 assert.equal(scene.count,0)
 scene.undo()
 assert.deepEqual(scene.get('s1').cuts,[[.25,1]])
})
test('a segment sweep hitting both sides of a hole removes both in one operation',()=>{
 const scene=new Scene(v,now)
 scene.add(stroke([[0,0],[100,0]]),false)
 scene.erase([rub(50,0,12)],'point')
 const split=scene.get('s1')
 assert.ok(scene.erase([{a:{x:10,y:0},b:{x:90,y:0},r:3}],'segment'))
 assert.equal(scene.count,0)
 scene.undo()
 assert.equal(scene.get('s1'),split)
})
test('segment stops at a crossing or a point hole, but not a surface skim',()=>{
 const scene=new Scene(v,now),line=stroke([[0,0],[100,0]])
 line.style.width=10
 scene.add(line,false)
 scene.add(stroke([[25,-20],[25,20]],2),false)
 scene.erase([rub(47,5,3),rub(70,0,10)],'point')
 scene.erase([rub(58)],'segment')
 assert.deepEqual(scene.get('s1').cuts,[[.25,.85]])
 assert.equal(scene.count,2)
})
test('a crossing is tested on the other stroke at its own parameter',()=>{
 const scene=new Scene(v,now)
 scene.add(stroke([[20,-20],[20,80]],1),false)
 scene.erase([rub(20,0,9)],'point')
 scene.add(stroke([[0,0],[25,0]],2),false)
 scene.erase([rub(5,0,2)],'segment')
 assert.equal(scene.get('s2'),undefined)
 assert.ok(scene.get('s1'))
})
test('pre-fix Segment commands replay across the original point hole, new edits respect it',()=>{
 const scene=new Scene(v,now)
 scene.add(stroke([[0,0],[100,0]]),false)
 scene.erase([rub(50,0,12)],'point')
 const old=scene.prepareErase('segment',true)
 old.sweepStep(rub(15))
 old.publish()
 assert.equal(scene.count,0)
 scene.undo()
 scene.erase([rub(15)],'segment')
 assert.equal(scene.count,1)
})

test('a long stylus stroke can be followed to the next gap beyond one iteration slice',()=>{
 const scene=new Scene(v,now),n=v['runtime.limits.maxIterations']+128
 scene.add(stroke(Array.from({length:n},(_,i)=>[i,0])),false)
 scene.add(stroke([[0,100],[50,100]],2),false)
 scene.erase([rub(n-32,0,12)],'point')
 scene.erase([rub(12)],'segment')
 const split=scene.get('s1')
 assert.equal(split.cuts[0][0],0)
 assert.ok(split.cuts[0][1]>v['runtime.limits.maxIterations'])
 scene.erase([rub(n-6)],'segment')
 assert.ok(!scene.get('s1'))
})
