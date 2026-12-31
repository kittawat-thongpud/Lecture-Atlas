import {ZERO,ONE,TWO,DEFAULT_WIDTH,DEFAULT_HEIGHT,defaults as cfg} from '../../L1/generated/registry.js'
import {Bound,visit,validationSlice} from '../../L1/bounds.js'
import {demand,Workspace} from '../../L1/storage/db.js'

export const clock=()=>performance.now()
export const uuid=()=>crypto.randomUUID()
export function each<T>(xs:readonly T[],fn:(item:T,i:number)=>void){visit(xs,validationSlice(clock),fn)}
export function choose<T>(xs:readonly T[],test:(x:T,i:number)=>boolean){
 const selected:T[]=[]
 each(xs,(x,i)=>{if(test(x,i))selected[selected.length]=x})
 return selected
}
export function transform<T,U>(xs:readonly T[],fn:(x:T,i:number)=>U){
 const out:U[]=[]
 each(xs,(x,i)=>out[i]=fn(x,i))
 return out
}
export function add<T>(xs:T[],x:T,limit:number=cfg['runtime.limits.maxIterations']){
 demand(xs.length<limit,'Collection limit reached')
 xs[xs.length]=x
}
export type Kind='Canvas'|'PDF'|'Board'|'HTML'|'Note'|'Folder'
export type Mode='library'|'fav'|'trash'|'closed'|'recent'|'overview'|'pages'|'read'|'long'
export interface Item {
 /** Exclusive cutoff in the page's ink sequence. Older documents default to the paper side. */
 inkBefore?:number
 id:string;kind:string;x:number;y:number;w:number;h:number;angle:number;color:string;size:number;value:string
 opacity?:number;nodes?:{x:number;y:number}[];tag?:string;url?:string;page?:string;display?:string;underline?:boolean;italic?:boolean;align?:string;font?:string;to?:string;path?:string;sourceWidth?:number;sourceHeight?:number
}
export interface Page {
 inkKey?:string;id:string;w:number;h:number;paper:string;rule:string;items:Item[];source?:string;number?:number
 background?:string;fit?:string;anchor?:string;mark?:string;text?:string;ocr?:string
}
export interface Link {doc:string;page:string;label:string}
export interface Entry {
 id:string;title:string;type:Kind;parent:string;tags:string[];date:number;modified:number;pages:Page[]
 wallpaper?:string;fav:boolean;trash:string;body:string;links:Link[];color:string;cover:string;edges:string[][];slides:string[]
}
export interface Tab {id:string;page:string;key:string;scroll:number;continuous?:boolean}
export interface Group {id:string;title:string;color:string;tabs:Tab[];last:string}
export interface Catalog {
 remote?:{site:string;records:Record<string,{rev:number;hash:string}>};wells?:string[];recentColors?:string[];inkSlot?:number;language?:string;flowWidth?:number
 shortcuts?:Record<string,string>
 version:number;docs:Entry[];groups:Group[];group:string;mode:Mode;hist:string[];recentGroups:string[];closed:(Tab&{g:string})[]
 folder:string;theme:string;accent:string;layout:string;trail:(Tab&{g:string})[];paper:Pick<Page,'paper'|'w'|'h'|'rule'>
}
export const page=():Page=>({id:uuid(),w:DEFAULT_WIDTH,h:DEFAULT_HEIGHT,paper:'#ffffff',rule:'Plain',items:[]})
export function entry(type:Kind,title:string,parent=''):Entry{
 const date=Date.now()
 return {id:uuid(),type,title,parent,tags:[],date,modified:date,pages:[page()],fav:false,trash:'',body:'',links:[],color:'',cover:'',edges:[],slides:[]}
}
export const makeGroup=(title:string,color:string):Group=>({id:uuid(),title,color,tabs:[],last:''})
export const tab=(d:Entry,p=d.pages[ZERO]!.id):Tab=>({id:d.id,page:p,key:uuid(),scroll:ZERO})
export const shelfKey='desk-v1'
export const defaultAccent='#315fd6'
export class Shelf {
 saved? :()=>void
 interaction? :(active:boolean)=>void
 clipboardId=''
 private pending:Promise<void>=Promise.resolve()
 private revision:number
 private constructor(readonly db:Workspace,readonly s:Catalog){this.revision=s.version}
 static async open(){
  const db=await Workspace.open(indexedDB,'local',cfg,clock,crypto.subtle)
  const saved=await db.read<Catalog>('projections',shelfKey)
  if(saved)return new Shelf(db,saved)
  const accent=defaultAccent,g=makeGroup('Study',accent)
  const d=entry('Canvas','My canvas')
  d.pages[ZERO]!.id='canvas'
  const old=await db.read<{rev:number}>('heads','canvas')
  const {paper,w,h,rule}=page()
  const shelf=new Shelf(db,{version:ZERO,docs:old?[d]:[],groups:[g],group:g.id,mode:'library',hist:[],recentGroups:[],closed:[],
   folder:'',theme:'system',accent,layout:'grid',trail:[],paper:{paper,w,h,rule}})
  await shelf.save()
  return shelf
 }
 doc(id:string){return choose(this.s.docs,x=>x.id===id)[ZERO]}
 group(id=this.s.group){return choose(this.s.groups,g=>g.id===id)[ZERO]}
 get g(){return this.group()!}
 copied:Item[]=[]
 inline:Tab|undefined
 get active(){return this.inline??choose(this.g.tabs,t=>t.id===this.g.last)[ZERO]}
 current(){const d=this.doc(this.active!.id)!;return {d,t:this.active!,p:this.pageOf(d,this.active!.page)}}
 pageOf(d:Entry,id?:string){return choose(d.pages,p=>p.id===id)[ZERO]??d.pages[ZERO]!}
 recent(ids:string[],id:string){return [id,...choose(ids,v=>v!==id)].slice(ZERO,cfg['runtime.limits.maxHistoryOps'])}
 openTab(d:Entry,pageId?:string){
  demand(!d.trash&&d.type!=='Folder','Document unavailable')
  let t=choose(this.g.tabs,t=>t.id===d.id)[ZERO]
  if(!t){t=tab(d);add(this.g.tabs,t,cfg['runtime.limits.maxQueueDepth'])}
  if(pageId)t.page=this.pageOf(d,pageId).id
  this.g.last=d.id
  this.s.hist=this.recent(this.s.hist,d.id)
  this.s.recentGroups=this.recent(this.s.recentGroups,this.g.id)
  this.s.mode=t.continuous?'long':'read'
 }
 closeTab(id:string,g=this.g,remember=true){
  const old=choose(g.tabs,t=>t.id===id)[ZERO]
  if(!old)return
  if(remember)this.s.closed=[{...old,g:g.id},...this.s.closed].slice(ZERO,cfg['runtime.limits.maxHistoryOps'])
  g.tabs=choose(g.tabs,t=>t!==old)
  if(g.last===id){
   const next=g.tabs.at(-ONE)
   g.last=next?.id??''
   if(g===this.g&&['read','pages','long'].includes(this.s.mode))this.s.mode=next?(next.continuous?'long':'read'):'overview'
  }
 }
 parents(d:Entry){
  const a:Entry[]=[],seen=new Set([d.id]),max=cfg['runtime.limits.maxRecursionDepth'],budget=validationSlice(clock)
  let parent=d.parent
  for(let i:number=ZERO;i<max&&budget.take();i++){
   if(!parent)break
   const item=this.doc(parent)
   demand(item&&item.type==='Folder'&&!seen.has(parent),'Invalid folder path')
   add(a,item);seen.add(parent);parent=item.parent
  }
  demand(!parent,'Folder nesting limit');return a
 }
 move(d:Entry,id:string){
  const folder=this.doc(id)
  if(id)demand(folder&&folder.type==='Folder'&&!folder.trash&&folder!==d&&!this.parents(folder).includes(d),'Invalid destination')
  const old=d.parent;d.parent=id
  try{each(this.s.docs,x=>this.parents(x))}catch(e){d.parent=old;throw e}
 }
 trash(d:Entry,restore:boolean){
  if(restore){
   if(this.doc(d.parent)?.trash)d.parent=''
   each(this.s.docs,x=>{if(x.trash===d.id)x.trash=''})
   return
  }
  each(this.s.docs,x=>{
   if(!x.trash&&(x===d||this.parents(x).includes(d))){
    x.trash=d.id;each(this.s.groups,g=>this.closeTab(x.id,g,false))
   }
  })
 }
 blob(key:string){return this.db.read<Blob>('projections',['media',key])}
 async purge(id:string){
  const discarded=choose(this.s.docs,d=>d.trash===id)
  demand(id&&discarded.length,'Select an item in Trash')
  const retained=choose(this.s.docs,d=>d.trash!==id)
  const pages=new Set<string>(),media=new Set<string>()
  const collect=(d:Entry,remove:boolean)=>{
   const handle=(key?:string)=>{if(key){if(remove)media.add(key);else media.delete(key)}}
   handle(d.cover);handle(d.wallpaper)
   each(d.pages,p=>{
    if(remove)pages.add(p.inkKey??p.id)
    else pages.delete(p.inkKey??p.id)
    handle('preview/'+p.id);handle('pdf-art/'+p.id);handle('pdf-ink/'+p.id);handle(p.source);handle(p.background)
    each(p.items,o=>handle(o.url))
   })
  }
  each(discarded,d=>collect(d,true))
  each(retained,d=>collect(d,false))
  const before=this.s.docs
  this.copied=[]
  this.s.docs=retained
  try{await this.save(new Map(),Array.from(media),Array.from(pages))}
  catch(e){this.s.docs=before;throw e}
 }
 save(files=new Map<string,Blob>(),remove:string[]=[],erase:string[]=[]){
  // Serialize acknowledgements and reject stale writers, including another window.
  const snapshot=structuredClone(this.s)
  const write=async()=>{
   snapshot.version=this.revision+ONE
   await this.db.transaction(erase.length?['projections','heads','drafts','operations','receipts','outbox','snapshots','manifests','assets']:['projections'],async tx=>{
    const old=await tx.get<Catalog>('projections',shelfKey)
    demand((old?.version??ZERO)===this.revision,'Library changed in another window. Reopen this workspace.')
    each(Array.from(files),([id,file])=>tx.table('projections').put(file,['media',id]))
    each(remove,id=>tx.table('projections').delete(['media',id]))
    each(erase,id=>{
     tx.table('heads').delete(id);tx.table('drafts').delete(id)
     tx.table('projections').delete(['draft-tombstone',id])
     const scope=IDBKeyRange.bound([id],[id,[]])
     const keys=['operations','receipts','outbox','snapshots','manifests'] as const
     each(keys,key=>tx.table(key).delete(scope))
     each(['asset','draft'],slot=>tx.table('assets').delete(IDBKeyRange.bound([slot,id],[slot,id,[]])))
    })
    await tx.set('projections',shelfKey,snapshot)
   })
   this.revision=this.s.version=snapshot.version
   this.saved?.()
  }
  const op=this.pending.then(write)
  this.pending=op.catch(()=>undefined)
  return op
 }
}
