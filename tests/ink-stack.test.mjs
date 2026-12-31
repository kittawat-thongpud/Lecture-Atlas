import test from 'node:test'
import assert from 'node:assert/strict'
import {arrange,cutOf,cutsFor,inOrder} from '../dist/L5/desk/stack.js'

test('Older objects stay below ink and repeated boundaries share one ink run',()=>{
 const items=[{}, {inkBefore:1}, {inkBefore:1}, {inkBefore:5}]
 assert.deepEqual(cutsFor(items,6),[1,5])
 assert.deepEqual(items.map(cutOf),[0,1,1,5])
 const invalid=[{inkBefore:-1},{inkBefore:2},{inkBefore:1},{inkBefore:3.2},{inkBefore:99}]
 assert.deepEqual(cutsFor(invalid,6),[2,6])
 assert.deepEqual(invalid.map(cutOf),[0,2,2,2,6])
})

test('Spatial queries replay in page order with highlighter behind pens only within its own run',()=>{
 const s=(z,tool='ball')=>({source:{z,style:{tool}}})
 const items=[{id:'photo',inkBefore:1},{id:'gif',inkBefore:3}]
 const output=[]
 inOrder(items,[s(3),s(2,'marker'),s(1),s(0)],o=>output.push(o.id),l=>output.push(l.source.z))
 assert.deepEqual(output,[0,'photo',2,1,'gif',3])
})

test('Layer controls step over a neighboring object or ink and preserve grouped order',()=>{
 const a={id:'photo',inkBefore:1},b={id:'gif',inkBefore:1}
 const raised=arrange([a,b],[a],'raise',3)
 assert.deepEqual(raised,[b,a])
 assert.deepEqual(raised.map(cutOf),[1,1])
 const group=arrange(raised,[a,b],'raise',3)
 assert.deepEqual(group.map(cutOf),[2,2])
 const back=arrange(group,[a,b],'backward',3)
 assert.deepEqual(back,[b,a])
 assert.deepEqual(back.map(cutOf),[0,0])
 assert.deepEqual(arrange(back,[b],'front',3).map(cutOf),[0,3])
})
