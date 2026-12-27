import test from 'node:test'
import assert from 'node:assert/strict'
import {LivePlane} from '../dist/L5/live-plane.js'
function surface(width,height,ratio){
 const cleared=[],transforms=[]
 return {el:{style:{},width,height,before(el){this.previous=el}},ratio,
  c:{cleared,transforms,setTransform(...t){transforms.push(t)},save(){},restore(){},resetTransform(){},clearRect(...r){cleared.push(r)}}}
}
for(const dpr of [1,1.5,2,3])test('live window keeps native pixel pitch and safely spills '+dpr,()=>{
 const full=surface(1000*dpr,700*dpr,dpr),tile=surface(256,256,dpr)
 const plane=new LivePlane(full,tile,{width:1000,height:700})
 assert.equal(full.el.previous,tile.el)
 const b={left:481,top:327,right:519,bottom:373}
 assert.deepEqual(plane.begin(b,0),{c:tile.c,prefix:0})
 assert.deepEqual(tile.c.transforms[0],[dpr,0,0,dpr,128-500*dpr,128-350*dpr])
 assert.equal(plane.begin(b,8).prefix,8)
 assert.equal(tile.c.cleared.length,0)
 assert.deepEqual(plane.begin({...b,right:940},8),{c:full.c,prefix:0})
 assert.equal(tile.el.style.opacity,'0')
 assert.equal(tile.c.cleared.length,1)
 assert.equal(plane.begin(b,0).c,full.c)
 plane.clear()
 assert.equal(full.c.cleared.length,2)
 assert.equal(full.el.style.opacity,'0')
 assert.equal(plane.begin({left:-3,right:12,top:-2,bottom:4},0).c,tile.c)
 plane.clear()
 assert.deepEqual(tile.c.cleared.at(-1),[Math.floor(-3*dpr),-2*dpr,12*dpr-Math.floor(-3*dpr),6*dpr])
 assert.equal(tile.el.style.opacity,'0')
})
test('low cache or a large prediction uses the sheet uncut',()=>{
 const full=surface(1200,720,1)
 for(const tile of [undefined,surface(128,128,1)]){
  const p=new LivePlane(full,tile,full.el)
  const b={left:15,top:6,right:1190,bottom:65}
  assert.deepEqual(p.begin(b,4),{c:full.c,prefix:0})
  p.clear()
  assert.deepEqual(full.c.cleared.at(-1),[15,6,1175,59])
 }
})

