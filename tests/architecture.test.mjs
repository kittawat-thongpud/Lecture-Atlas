import test from 'node:test'
import assert from 'node:assert/strict'
import {lint,check} from '../tools/lint.mjs'
import {release,read,outputs,verify} from '../tools/generate.mjs'
import {release as web} from '../dist/L0/generated/release.js'
const m=read('atlas-release.json')
test('one release manifest across all targets',async()=>{
 const files=await outputs()
 verify(files)
 assert(Object.isFrozen(web)&&Object.isFrozen(web.formats)&&Object.isFrozen(web.identity))
 assert.equal(web.version,m.version)
 assert.equal(read('generated/android.json').versionCode,m.buildSerial)
 assert.equal(read('generated/windows.json').fileVersion,m.version.split('-')[0]+'.'+m.buildSerial)
 assert.equal(read('generated/headers.json').sync.format,m.formats.sync)
 for(const p of Object.keys(files))assert.throws(()=>verify({...files,[p]:'forged'}))
 assert.throws(()=>release(m,'v0.4.49-legacy'))
 assert.throws(()=>release(m,'v'+m.version,true))
 for(const version of ['2.0.0','1.0.0-dev.0','1.0.0-rc.0','1.0.0-rc.01','1.0.0-beta.1','1.0.01','1.65536.0'])assert.throws(()=>release({...m,version}))
 for(const buildSerial of [55,65536,56.2])assert.throws(()=>release({...m,buildSerial}))
 assert.doesNotThrow(()=>release({...m,version:'1.0.0'},'v1.0.0',true))
 await check()
})
const a='src/L1/kernel.ts', worker='src/L0/worker.ts', upper='src/L3/core.ts'
const negative=[
 ['LOC','\n'.repeat(401)],['number','const x=0'],['number','const a=1n'],['legacy','import ":shared"'],['legacy','import "SQLite"'],['legacy','import "ArchiveActivity"'],
 ['global','window.lectureCanvas'],['global',"const w=window; w['lecture'+'Board']()"],['global','self[path]()'],
 ['mutable','let store'],['mutable','class M{static current}'],['effect','boot()'],['effect','const s=new Set()'],
 ['storage','const {localStorage:store}=window'],['storage',"const s=self['local'+'Storage']",worker],
 ['hot-storage','function documentWrite(){localStorage.setItem(k,v)}','src/L0/config-storage.worker.ts'],
 ['untrusted','export const a=ID','src/L1/generated/fake.ts'],['untrusted','const fake=true','src/out.ts'],
 ['upward',"import type {A} from '../L3/core.js'",a,{[upper]:''}],
 ['upward',"async function load(){return import('#L3/core.js')}",a,{[upper]:''}],
 ['feature',"import {a} from '../note/x.js'",'src/L4/board/a.ts',{'src/L4/note/x.ts':''}],
 ['cycle',"export * from './b.js'",a,{'src/L1/b.ts':"export * from './kernel.js'"}],
 ['dependency','function f(){import(spec)}'],['escape',"eval(x)"],['recursion','function a(){b()} function b(){a()}'],
 ['loop','for(let i=ZERO;i<limit && fake.take();i++){}'],['recursion','function spin(){task.then(spin)}'],['unbounded',"function all(){Promise['all'](tasks)}"],
 ['loop','while(active){}'],['loop','for(;;){}'],['unbounded','function q(){return Promise.all(xs)}'],
 ['unbounded','function q(){xs.push(y)}'],['unbounded','function q(){xs.forEach(f)}']
]
for(const t of ['setTimeout','setInterval','requestAnimationFrame','requestIdleCallback','queueMicrotask','MessageChannel','postTask']){
 negative.push(['timer','function app(){'+t+'(cb)}'],['timer','const { '+t+':f } = globalThis; f(cb)',worker],
 ['timer',"const w=self; const k='"+t.slice(0,3)+"'+'"+t.slice(3)+"';function wrap(){w[k](cb)}",'src/L1/wrapper.ts'],
 ['timer','const f=window.'+t+';f(cb)','src/L1/generated/fake.ts'])
}
for(const [i,[reason,code,p=a,others={}]] of negative.entries())test('negative '+i+' '+reason,()=>{
 const result=lint({[p]:code,...others})
 assert(result.some(v=>v.endsWith(' '+reason)),result.join(','))
})
test('real allowlist only',()=>{
 assert.deepEqual(lint({'src/L1/scheduler.ts':'function wake(){requestAnimationFrame(cb)}','src/L0/config-storage.worker.ts':'function config(){return self.localStorage}'}),[])
 assert(lint({[a]:'export const x=7'},{[a]:'export const x=ID'}).some(e=>e.endsWith('untrusted')))
})
