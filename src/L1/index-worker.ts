import {type Values,ZERO} from './generated/registry.js'
import {type Clock,validationSlice,visit,Bound} from './bounds.js'
import type {Entity} from './package.js'
import {wakeDeadline} from './scheduler.js'
export interface Change {id:string;rev:number;entity?:Entity}
export class CatalogIndex {
  private rows=new Map<string,{revision:number;text:string;live:boolean}>()
  private epoch:number=ZERO
  constructor(private readonly v:Values,private readonly now:Clock){}
  update(batch:Change[]){
    if(batch.length>this.v['workers.index.batchPages'])throw Error('Index batch')
    visit(batch,validationSlice(this.now),({id,rev,entity})=>{
      const old=this.rows.get(id)
      if(old&&old.revision>=rev)return
      if(!old&&this.rows.size>=this.v['storage.import.maxRows'])throw Error('Index capacity')
      const text=entity?[entity.title,entity.tags.join(' ')].join(' ').normalize().toLowerCase():''
      if(text.length>this.v['storage.import.maxStringBytes'])throw Error('Index length')
      this.rows.set(id,{revision:rev,text,live:!!entity&&!entity.trashed})
      this.epoch++
    })
    return this.epoch
  }
  query(term:string,expected=this.epoch){
    if(this.epoch!==expected)throw Error('Stale cursor')
    const query=term.trim().normalize().toLowerCase(),cursor=this.rows.entries()
    const max=this.v['runtime.limits.maxIterations'],end=this.epoch
    return ()=>{
      if(this.epoch!==end)throw Error('Stale cursor')
      const hits:string[]=[],g=new Bound(max,this.now()+this.v['runtime.limits.workerChunkMs'],this.now)
      for(let i:number=ZERO;i<max&&g.take();i++){
        const entry=cursor.next()
        if(entry.done)return {hits,done:true}
        const [id,item]=entry.value
        if(item.live&&item.text.includes(query))hits[hits.length]=id
        if(hits.length>=this.v['runtime.limits.maxQueueDepth'])break
      }
      return {hits,done:false}
    }
  }
}
interface ColdPort {onmessage:((e:MessageEvent<{batch?:Change[];term?:string}>)=>void)|null;postMessage:(m:unknown)=>void}
export function indexWorker(port:ColdPort,v:Values,now:Clock){
  const idx=new CatalogIndex(v,now)
  let cursor:ReturnType<CatalogIndex['query']>|undefined,busy=false
  port.onmessage=({data})=>{
    try{
      if(data.batch){
        if(busy||data.batch.length>v['workers.index.batchPages'])throw Error('Index busy')
        busy=true
        wakeDeadline(v['workers.index.delayMs'],()=>{
          busy=false
          try{port.postMessage({epoch:idx.update(data.batch!)})}catch(e){port.postMessage({error:String(e)})}
        })
      }else{
        if(data.term!==undefined)cursor=idx.query(data.term)
        if(!cursor)throw Error('Closed cursor')
        const result=cursor()
        port.postMessage(result)
        if(result.done)cursor=undefined
      }
    }catch(e){port.postMessage({error:String(e)})}
  }
}
