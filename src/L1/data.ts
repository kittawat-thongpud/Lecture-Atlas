import {ONE,ZERO} from './generated/registry.js'
import {type Clock,Bound} from './bounds.js'

export function requireData(ok:unknown):asserts ok{if(!ok)throw Error('INVALID_PAYLOAD')}
export const safeKey=(k:string)=>!['__proto__','constructor','prototype'].includes(k)
export function object(x:unknown):Record<string,unknown>{
  requireData(x!==null&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype)
  return x as Record<string,unknown>
}
export function strictJson(s:string,now:Clock,depth:number,nodes:number,field:number,timeout:number){
  const guard=new Bound(nodes,now()+timeout,now)
  const stack:(Set<string>|undefined)[]=[],token=/"(?:[^"\\]|\\.)*"|[{}\[\]]|[^{}\[\]",:\s]+/gy,space=/[\s,:]*/y
  const utf=new TextEncoder()
  let pos:number=ZERO
  for(let i:number=ZERO;i<nodes&&guard.take();i++){
    space.lastIndex=pos;space.exec(s);pos=space.lastIndex
    if(pos===s.length)break
    token.lastIndex=pos
    const hit=token.exec(s)
    requireData(hit)
    pos=token.lastIndex
    const raw=hit[ZERO]
    if(raw==='{'||raw==='['){
      requireData(stack.length<depth)
      stack[stack.length]=raw==='{'?new Set():undefined
    }else if(raw==='}'||raw===']')stack.pop()
    else if(raw.startsWith('"')){
      const text=JSON.parse(raw) as string
      requireData(utf.encode(text).length<=field&&!/[\uD800-\uDFFF]/u.test(text))
      const tail=/\s*:/y
      tail.lastIndex=pos
      if(tail.test(s)){
        const set=stack[stack.length-ONE]
        requireData(set&&safeKey(text)&&!set.has(text))
        set.add(text)
      }
    }else if(!['true','false','null'].includes(raw)){
      const x=Number(raw)
      requireData(Number.isFinite(x)&&(!Number.isInteger(x)||Number.isSafeInteger(x)))
    }
  }
  requireData(pos===s.length&&!stack.length)
  return object(JSON.parse(s))
}
