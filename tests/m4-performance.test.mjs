import test from 'node:test'
import assert from 'node:assert/strict'
import {defaults as v} from '../dist/L1/generated/registry.js'
import {PdfModule} from '../dist/L4/pdf/pdf.js'
import {LiveInk,InkPool,point} from '../dist/L3/ink.js'
const now=()=>performance.now()
test('fit cache and clipped tiles stay separate at the same scale',async()=>{
 const sizes=[],page={getViewport:({scale})=>({width:612*scale,height:792*scale}),
  render:()=>({promise:Promise.resolve(),cancel(){}}),cleanup(){}}
 const pdf=new PdfModule({numPages:320,getPage:async()=>page,destroy:async()=>{}},
  ()=>({getContext(){return {}}}),v,now)
 const draw=t=>sizes.push([t.x,t.y,t.width,t.height])
 await pdf.render(1,1,{x:0,y:0,width:640,height:800},draw)
 assert.deepEqual(sizes,[[0,0,612,792]])
 const side=v['render.pipeline.tileSizePx']
 await pdf.render(1,1,{x:0,y:0,width:side,height:side},draw)
 assert.deepEqual(sizes[1],[0,0,side,side])
 await pdf.render(1,8,{x:9,y:10,width:side,height:side},draw)
 assert.equal(sizes.length,6)
 assert.ok(pdf.bytes<=v['runtime.limits.maxCacheBytes'])
 await pdf.close()
 assert.equal(pdf.bytes,0)
})
test('dirty area covers smoothed coalesced points and forecast without persisting a forecast',()=>{
 const ink=new LiveInk(new InkPool(v['runtime.limits.maxCacheBytes']),{...v,'input.stylus.predictionEnabled':true}, {min:0,max:1},now)
 const a=(x,y,time)=>({x,y,time,tiltX:0,tiltY:0,pressure:.75})
 ink.feed(a(200,90,10),[a(100,110,0),a(150,130,5)],[a(250,20,11)])
 const area=ink.extent(3)
 assert.equal(ink.previewCount,1)
 assert.ok(area.right>=253&&area.top<=17)
 const sealed=ink.finish('s',1,{tool:'brush',width:1,seed:1,opacity:1,color:'black'})
 assert.equal(sealed.count,3)
 assert.equal(ink.previewCount,0)
 for(let i=0;i<sealed.count;i++){
  const p=point(sealed,i)
  assert.ok(area.left<=p.x-3&&area.right>=p.x+3&&area.top<=p.y-3&&area.bottom>=p.y+3)
 }
})

test('append-only live pencil and fountain segments equal full render, including fractional pressure',async()=>{
 const {paint}=await import('../dist/L3/paint.js')
 const context=()=>({paths:[],beginPath(){},moveTo(x,y){this.a=[x,y]},lineTo(x,y){this.b=[x,y]},
   stroke(){this.paths.push([this.a,this.b,this.lineWidth,this.globalAlpha])}})
 for(const tool of ['pencil','fountain']){
  const ink=new LiveInk(new InkPool(v['runtime.limits.maxCacheBytes']),v,{min:0,max:1},now)
  const style={tool,color:'#102040',width:4,opacity:.68,seed:10},live=context(),full=context()
  for(let i=0;i<1030;i++){
   ink.real({x:i/4,y:i%20,time:i,pressure:(i%5+1)/5,tiltX:15,tiltY:-10})
   if(i)paint(live,ink.live('a',1,style),[],v,now,i-1)
  }
  paint(full,ink.finish('a',1,style),[],v,now)
  assert.equal(live.paths.length,1029)
  assert.deepEqual(live.paths,full.paths)
 }
})
