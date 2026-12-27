import type {Entity} from '../../L1/package.js'
import {type Values,ZERO,ONE,TWO} from '../../L1/generated/registry.js'
import {type Clock,Bound,validationSlice} from '../../L1/bounds.js'
import type {ChangePort} from '../../L2/document.js'
export interface ArchivePort {ingest:(file:Blob,signal:AbortSignal)=>Promise<Entity[]>;backup:(signal:AbortSignal)=>Promise<Blob>}
export class LibraryModule {
  private records=new Map<string,Entity>()
  private revision:number=ZERO
  constructor(private readonly v:Values,private readonly now:Clock,private readonly bus:ChangePort,readonly archives:ArchivePort){}
  put(item:Entity,announce=true){
    if(!item.id||(!this.records.has(item.id)&&this.records.size>=this.v['storage.import.maxRows']))throw Error('Catalog capacity')
    let parent=item.parent
    const g=validationSlice(this.now),depth=this.v['runtime.limits.maxRecursionDepth']
    for(let i:number=ZERO;i<depth&&g.take();i++){
      if(!parent)break
      const p=this.records.get(parent)
      if(parent===item.id||p?.kind!=='folder')throw Error('Invalid folder')
      parent=p.parent
    }
    if(parent)throw Error('Folder depth')
    this.records.set(item.id,{...item,tags:item.tags.slice()});this.revision++
    if(announce)this.bus.submit({doc:item.id,kind:'edit',revision:this.revision})
  }
  trash(id:string,trashed=true){
    const row=this.records.get(id)
    if(!row)throw Error('Unknown document')
    this.put({...row,trashed})
  }
  cursor(term:string,folder?:string,trash=false){
    const keys=this.records.values(),epoch=this.revision,q=term.trim().normalize().toLowerCase()
    return ()=>{
      if(epoch!==this.revision)throw Error('Catalog changed')
      const limit=this.v['runtime.limits.maxIterations'],g=new Bound(limit,this.now()+this.v['runtime.limits.workerChunkMs'],this.now)
      const rows:Entity[]=[]
      for(let i:number=ZERO;i<limit&&g.take();i++){
        const it=keys.next()
        if(it.done)return {rows,done:true}
        const e=it.value
        if(!!e.trashed!==trash||(!q&&e.parent!==folder))continue
        if(!q||(e.title+' '+e.tags.join(' ')).normalize().toLowerCase().includes(q))rows[rows.length]=e
        if(rows.length>=this.v['runtime.limits.maxQueueDepth'])break
      }
      return {rows,done:false}
    }
  }
  visible(width:number,height:number,y:number,rows:Entity[]){
    const size=this.v['library.gallery.coverSizePx'],extra=this.v['library.gallery.overscanRows']
    const columns=Math.max(ONE,Math.floor(width/size)),first=Math.max(ZERO,Math.floor(y/size)-extra)*columns
    const count=(Math.ceil(height/size)+TWO*extra+ONE)*columns
    return {first,columns,rows:rows.slice(first,first+count),height:Math.ceil(rows.length/columns)*size}
  }
}
