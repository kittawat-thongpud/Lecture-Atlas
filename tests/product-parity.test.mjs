import test from 'node:test'
import assert from 'node:assert/strict'
import {pieces} from '../dist/L5/desk/lines.js'
import {translate} from '../dist/L5/desk/migrate.js'
import {shiftLayer} from '../dist/L5/desk/geometry.js'
import {htmlPreview} from '../dist/L5/desk/ui.js'
import {boardHtml} from '../dist/L5/desk/cards.js'
import {defaults} from '../dist/L1/generated/registry.js'
import {corners} from '../dist/L3/corners.js'

test('F0 partial eraser preserves interpolated ends across two samples',()=>{
 const line={style:{},samples:[0,100].map(x=>({x,y:1,time:2*x,pressure:x/100,tiltX:0,tiltY:1}))}
 const parts=pieces(line,[[.15,.25],[.7,.8]])
 assert.deepEqual(parts.map(p=>p.samples.map(q=>q.x)),[[0,15],[25,70],[80,100]])
 assert.equal(parts[1].samples[0].pressure,.25)
 assert.equal(parts[2].samples[0].time,160)
})
test('F0 a legacy cut belongs only to the original stroke',()=>{
 const ink={tool:'pen',width:4,points:[0,2048,100,4096,2048,100]}
 const row={objects:[{...ink,erasures:[{width:16,points:[2048,0,255,2048,4096,255]}]},ink]}
 const lines=translate(row,{w:100,h:100,items:[]})
 assert.deepEqual(lines.map(p=>p.samples.map(q=>q.x)),[[0,40],[60,100],[0,100]])
 assert.throws(()=>translate({objects:[{...ink,erasures:[{points:[],width:-1}]}]},{w:100,h:100,items:[]}))
})
test('F2 contiguous selections move one layer without changing their order',()=>{
 const source=['a','b','c','d'],selected=['b','c']
 assert.deepEqual(shiftLayer(source,selected,true),['a','d','b','c'])
 assert.deepEqual(shiftLayer(source,selected,false),['b','c','a','d'])
 assert.deepEqual(source,['a','b','c','d'])
})
test('F2 angled polygons are considered by segment geometry',()=>{
 const pts=[[20,20],[90,39],[160,60],[145,105],[130,150],[59,128],[-10,110],[4,65],[20,20]]
 const moved=[]
 corners(pts.map(([x,y])=>({x,y})),170,defaults,()=>0,(i,x,y)=>moved.push([i,x,y]))
 assert.ok(moved.length>0)
 assert.ok(moved.every(([,x,y])=>Number.isFinite(x+y)))
})
test('F5 preview starts offline and export escapes markup',()=>{
 assert.match(htmlPreview('test'),/default-src 'none'/)
 assert.match(htmlPreview('test','https://course.test'),/script-src 'unsafe-inline' https:\/\/course.test/)
 const html=boardHtml({current:()=>({d:{title:'<x>'}})},{w:12,h:22,items:[{kind:'Text',x:0,y:1,w:10,h:11,angle:0,value:'<script>bad</script>'}]},'data:image/png;base64,')
 assert.doesNotMatch(html,/<script>/)
 assert.match(html,/href="#ref0"/)
})
