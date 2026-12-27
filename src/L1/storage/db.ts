import {release} from '../../L0/generated/release.js'
import {ONE,ZERO,type Values} from '../generated/registry.js'
import {type Clock,validationSlice,visit} from '../bounds.js'

export type Table='heads'|'operations'|'receipts'|'assets'|'snapshots'|'manifests'|'drafts'|'outbox'|'conflicts'|'projections'|'plugin_kv'|'plugin_docs'|'assets.stickers'|'doc_ext_data'
export const tables=():Table[]=>['heads','operations','receipts','assets','snapshots','manifests','drafts','outbox','conflicts','projections','plugin_kv','plugin_docs','assets.stickers','doc_ext_data']
export function demand(ok:unknown,why:string):asserts ok {if(!ok)throw Error(why)}
export const natural=(x:number)=>Number.isSafeInteger(x)&&x>=ZERO
export const encode=(s:string)=>new TextEncoder().encode(s)
export async function digest(data:BufferSource,engine:SubtleCrypto,now:Clock){
  const bytes=new Uint8Array(await engine.digest('SHA-256',data))
  let value=''
  visit(Array.from(bytes),validationSlice(now),b=>{value+=String.fromCharCode(b)})
  return btoa(value)
}
export function answer<T>(q:IDBRequest<T>){
  return new Promise<T>((resolve,reject)=>{
    q.onsuccess=()=>resolve(q.result)
    q.onerror=()=>reject(q.error)
  })
}
export class Session {
  constructor(readonly tx:IDBTransaction){}
  table(name:Table){return this.tx.objectStore(name)}
  get<T>(name:Table,key:IDBValidKey){return answer<T|undefined>(this.table(name).get(key))}
  set(name:Table,key:IDBValidKey,value:unknown){return answer(this.table(name).put(value,key))}
  append(name:Table,key:IDBValidKey,value:unknown){return answer(this.table(name).add(value,key))}
  remove(name:Table,key:IDBValidKey){return answer(this.table(name).delete(key))}
}
export class Workspace {
  constructor(readonly db:IDBDatabase,readonly v:Values,readonly now:Clock,readonly crypto:SubtleCrypto){}
  static async open(factory:IDBFactory,workspace:string,v:Values,now:Clock,crypto:SubtleCrypto){
    demand(workspace&&workspace.length<=v['runtime.limits.maxPatchEntries'],'Workspace identity')
    const q=factory.open(release.identity.origin+'/'+workspace,release.formats.storage)
    q.onupgradeneeded=()=>visit(tables(),validationSlice(now),name=>{
      if(!q.result.objectStoreNames.contains(name))q.result.createObjectStore(name)
    })
    const db=await answer(q)
    db.onversionchange=()=>db.close()
    return new Workspace(db,v,now,crypto)
  }
  hash(bytes:BufferSource){return digest(bytes,this.crypto,this.now)}
  // Only IDB requests can be awaited inside the callback. Hash and encode before opening it.
  async transaction<T>(names:Table[],fn:(s:Session)=>Promise<T>,write=true){
    demand(names.length>=ONE&&names.length<=tables().length,'Transaction scope')
    const tx=this.db.transaction(names,write?'readwrite':'readonly',{durability:write?'strict':'default'})
    const done=new Promise<void>((resolve,reject)=>{
      tx.oncomplete=()=>resolve()
      tx.onabort=()=>reject(tx.error??Error('Aborted'))
    })
    try{
      const value=await fn(new Session(tx))
      await done
      return value
    }catch(e){
      try{tx.abort()}catch{/* already aborted */}
      await done.catch(()=>undefined)
      throw e
    }
  }
  read<T>(name:Table,key:IDBValidKey){return this.transaction([name],s=>s.get<T>(name,key),false)}
  close(){this.db.close()}
}
