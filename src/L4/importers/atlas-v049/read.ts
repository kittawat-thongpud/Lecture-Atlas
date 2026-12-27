import {type Values,ONE,TWO,ZERO,ARCHIVE_HEADER_LIMIT,DIGEST_HEX,HEX_OCTET,HEX_RADIX,U32,
 PNG_SIZE_OFFSET,GIF_SIZE_OFFSET,PNG_MAGIC,PNG_MAGIC_END} from '../../../L1/generated/registry.js'
import {type Clock,Bound,visit,validationSlice} from '../../../L1/bounds.js'

export function ensure(ok:unknown,label:string):asserts ok{if(!ok)throw Error('Invalid archive '+label)}
export type Obj=Record<string,unknown>
export function record(value:unknown):Obj{
  ensure(value&&typeof value==='object'&&!Array.isArray(value),'object')
  return value as Obj
}
export function list(value:unknown):unknown[]{ensure(Array.isArray(value),'array');return value}
export function str(value:unknown){ensure(typeof value==='string','text');return value}
export function id(value:unknown){
  const name=str(value)
  ensure(name.trim()&&!/[\u0000-\u001f]/.test(name),'identifier')
  return name
}
export function number(value:unknown){ensure(typeof value==='number'&&Number.isFinite(value),'geometry');return value}
export function count(value:unknown,max:number){
  const n=number(value)
  ensure(Number.isSafeInteger(n)&&n>=ZERO&&n<=max,'count')
  return n
}
export function exact(obj:Obj,keys:string[]){
  ensure(Object.keys(obj).length===keys.length,'fields')
  visit(keys,validationSlice(()=>performance.now()),k=>ensure(Object.hasOwn(obj,k),'missing '+k))
}
export const utf=(b:BufferSource)=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b)
export const binary=(s:string)=>new TextEncoder().encode(s)
export async function sha(buffer:BufferSource,crypto:SubtleCrypto,now:Clock){
  const bytes=new Uint8Array(await crypto.digest('SHA-256',buffer))
  let s=''
  visit(Array.from(bytes),validationSlice(now),b=>{s+=b.toString(HEX_RADIX).padStart(HEX_OCTET,'0')})
  return s
}
export function sniff(bytes:ArrayBuffer,mime:string,v:Values){
  const data=new DataView(bytes)
  const prefix=new TextDecoder().decode(bytes.slice(ZERO,GIF_SIZE_OFFSET))
  let w:number=ZERO,h:number=ZERO
  if(mime==='application/pdf'){ensure(prefix.startsWith('%PDF-'),'PDF signature');return}
  if(mime==='image/png'){
    ensure(data.getUint32(ZERO)===PNG_MAGIC&&data.getUint32(U32)===PNG_MAGIC_END,'PNG signature')
    w=data.getUint32(PNG_SIZE_OFFSET);h=data.getUint32(PNG_SIZE_OFFSET+U32)
  }else if(mime==='image/gif'){
    ensure(prefix==='GIF89a'||prefix==='GIF87a','GIF signature')
    w=data.getUint16(GIF_SIZE_OFFSET,true);h=data.getUint16(GIF_SIZE_OFFSET+TWO,true)
  }else throw Error('Unsupported binary MIME')
  ensure(w&&h&&w*h<=v['render.media.maxDecodePixels'],'image dimensions')
}
export class Reader {
  private nodes:number=ZERO
  private rows:number=ZERO
  private readonly end:number
  constructor(readonly v:Values,readonly now:Clock,readonly crypto:SubtleCrypto){
    this.end=now()+v['runtime.limits.hostTimeoutMs']
  }
  bound(max:number){return new Bound(max,this.end,this.now)}
  each<T>(values:readonly T[],fn:(x:T,i:number)=>void){
    ensure(values.length<=this.v['storage.import.maxRows'],'row count')
    visit(values,this.bound(this.v['storage.import.maxRows']),fn)
  }
  pairs(rows:unknown){
    const m=new Map<string,unknown>()
    this.each(list(rows),pair=>{
      ensure(++this.rows<=this.v['storage.import.maxRows'],'rows')
      const p=list(pair),k=id(p[ZERO])
      ensure(p.length===TWO&&!m.has(k),'duplicate or malformed row')
      m.set(k,p[ONE])
    })
    return m
  }
  // Inspect tokens before native JSON parsing can collapse duplicate keys.
  parse(text:string){
    const max=this.v['storage.import.maxNodes'],g=new Bound(max,this.end,this.now)
    const stack:(Set<string>|undefined)[]=[]
    const token=/"(?:[^"\\]|\\.)*"|[{}\[\]]|[^{}\[\]",:\s]+/gy
    const space=/[\s,:]*/y
    let pos:number=ZERO
    for(let n:number=ZERO;n<max&&g.take();n++){
      space.lastIndex=pos;space.exec(text);pos=space.lastIndex
      if(pos===text.length)break
      token.lastIndex=pos
      const match=token.exec(text)
      ensure(match&&++this.nodes<=max,'node limit')
      pos=token.lastIndex
      const value=match[ZERO]
      if(value==='{'||value==='['){
        ensure(stack.length<this.v['runtime.limits.maxRecursionDepth'],'depth')
        stack[stack.length]=value==='{'?new Set<string>():undefined
      }else if(value==='}'||value===']')stack.pop()
      else if(value.startsWith('"')){
        const decoded=str(JSON.parse(value))
        ensure(binary(decoded).length<=this.v['storage.import.maxStringBytes'],'string bytes')
        const tail=/\s*:/y
        tail.lastIndex=pos
        if(tail.test(text)){
          const keys=stack[stack.length-ONE]
          ensure(keys&&!keys.has(decoded)&&!['__proto__','constructor','prototype'].includes(decoded),'duplicate or unsafe key')
          keys.add(decoded)
        }
      }else if(!['true','false','null'].includes(value))ensure(Number.isFinite(Number(value)),'finite')
    }
    ensure(pos===text.length&&!stack.length,'token budget')
    return record(JSON.parse(text))
  }
  async decode(buffer:ArrayBuffer){
    const v=this.v
    ensure(buffer.byteLength<=v['storage.import.maxArchiveBytes'],'file size')
    const head=new TextDecoder().decode(buffer.slice(ZERO,ARCHIVE_HEADER_LIMIT))
    const parsed=/^LECTURE-ATLAS\/1\n([1-9]\d*)\n([a-f0-9]+)\n/.exec(head)
    ensure(parsed&&parsed[TWO]?.length===DIGEST_HEX,'header')
    const size=count(Number(parsed[ONE]),v['storage.import.maxManifestBytes'])
    const start=parsed[ZERO].length,meta=buffer.slice(start,start+size)
    ensure(meta.byteLength===size&&await sha(meta,this.crypto,this.now)===parsed[TWO],'metadata digest')
    const root=this.parse(utf(meta))
    exact(root,['tables','local','binaries'])
    const all=list(root.binaries),max=v['storage.import.maxBinaries']
    ensure(all.length<=max,'binaries')
    const data:{bytes:ArrayBuffer;digest:string;type:string}[]=[]
    let offset=start+size,i:number=ZERO
    const guard=new Bound(max,this.end,this.now)
    for(;i<all.length&&guard.take();i++){
      const block=record(all[i])
      exact(block,['size','type','hash'])
      const length=count(block.size,buffer.byteLength-offset)
      const type=str(block.type),bytes=buffer.slice(offset,offset+length)
      const digest=await sha(bytes,this.crypto,this.now)
      ensure(digest===block.hash,'binary digest')
      sniff(bytes,type,v)
      data[i]={bytes,digest,type}
      offset+=length
    }
    ensure(i===all.length&&offset===buffer.byteLength,'trailing bytes')
    return {root,data,digest:await sha(buffer,this.crypto,this.now)}
  }
}
