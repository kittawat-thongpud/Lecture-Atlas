import test from 'node:test'
import assert from 'node:assert/strict'
import {toHsv,toHex,colorHex,validColor} from '../dist/L5/desk/pigment.js'
import {rememberColor} from '../dist/L5/desk/palette.js'
import {RECENT_COLOR_LIMIT} from '../dist/L1/generated/registry.js'

test('Color picker retains exact sRGB codes across all hue sectors and neutrals',()=>{
 for(let r=0;r<=255;r+=15)for(let g=0;g<=255;g+=15)for(let b=0;b<=255;b+=15){
  const hex=colorHex(r,g,b)
  assert.equal(toHex(toHsv(hex)),hex)
 }
 for(const hex of ['#009966','#123456','#fe8f2a','#f0f0f0','#000000','#ffffff']){
  assert.equal(toHex(toHsv(hex)),hex)
 }
 assert.equal(toHsv('#333333',196).h,196)
 assert.equal(toHex({h:360,s:1,v:1}),'#ff0000')
 for(const bad of ['#f00','03AF22','#FF1212AA','#ZZ22AA'])assert.equal(validColor(bad),false)
})

test('Recent colors evict the oldest and reuse the most recent position without duplicates',()=>{
 const lib={s:{}}
 for(let i=0;i<=RECENT_COLOR_LIMIT;i++)rememberColor(lib,colorHex(128,17,i))
 assert.equal(lib.s.recentColors.length,RECENT_COLOR_LIMIT)
 assert.equal(lib.s.recentColors.at(-1),'#801101')
 rememberColor(lib,'#801105')
 rememberColor(lib,'wrong')
 assert.equal(lib.s.recentColors.length,RECENT_COLOR_LIMIT)
 assert.equal(lib.s.recentColors[0],'#801105')
 assert.equal(new Set(lib.s.recentColors).size,RECENT_COLOR_LIMIT)
})
