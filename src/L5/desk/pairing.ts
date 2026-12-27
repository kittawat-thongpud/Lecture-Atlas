import {release} from '../../L0/generated/release.js'
import {ZERO,ONE,defaults as cfg,SYNC_TOKEN_MIN} from '../../L1/generated/registry.js'
import {demand,encode} from '../../L1/storage/db.js'
import {wakeDeadline} from '../../L1/scheduler.js'
import {Shelf,each,choose,add,type Entry} from '../../L4/library/catalog.js'
import {reference,signature,pack,receive,walk,type Packet} from './transport.js'
import {input,field,item,select,show,list,modal} from './ui.js'
import {E} from './icons.js'
import type {Form} from './ports.js'

interface Remote {rev:number;kind:string;id:string;digest:string}
interface ResponsePair {head:Remote;conflict?:Remote}
export class Pairing{
 private host=''
 private token=''
 constructor(private lib:Shelf,private form:Form,private refresh:()=>Promise<void>,private tell:(s:string)=>void){}
 private async request<T>(path:string,body?:unknown){
  const cancel=new AbortController()
  const stop=wakeDeadline(cfg['workers.sync.timeoutMs'],()=>cancel.abort())
  try{
   const req:RequestInit={method:body?'POST':'GET',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:cancel.signal,
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+this.token}}
   if(body)req.body=JSON.stringify(body)
   const res=await fetch(this.host+path,req)
   const n=Number(res.headers.get('Content-Length'))
   demand(n>ZERO&&n<=cfg['storage.import.maxArchiveBytes'],'Invalid server response size')
   const result=await res.json()
   demand(res.ok,result.error??'Sync failed')
   return result as T
  }finally{stop()}
 }
 disconnect(){this.token='';this.host='';this.tell('Disconnected on this device')}
 connect(){
  this.form('Sync workspace','<p>Sync all active documents and their ink history with your private Prometheus server. Trash and permanent deletion stay local. Simultaneous edits are kept as separate copies. Sync runs when you press Sync now.</p>'+
   input('Server URL',this.host||this.lib.s.remote?.site||'','server','url')+
   input(this.token?'Pairing key · leave blank for this session':'Workspace pairing key','','password','password')+
   (this.token?item('disconnect','close','Disconnect session'):''),
   'Sync now',async()=>{
    const host=new URL(field('server')),key=field('password')||(host.origin===this.host?this.token:'')
    demand((host.protocol==='https:'||host.protocol==='http:'&&['localhost','127.0.0.1'].includes(host.hostname))&&!host.username&&!host.password&&host.pathname==='/'&&!host.search&&!host.hash,'Use an HTTPS server origin or localhost')
    demand(key.length>=SYNC_TOKEN_MIN,'Enter the pairing key for this workspace')
    this.host=host.origin;this.token=key
    const proof=await this.request<{service:string;format:number}>('/prometheus')
    demand(proof.service==='prometheus'&&proof.format===release.formats.sync,'Expected a Prometheus sync service')
    await this.sync()
   })
 }
 private async sync(){
  const {lib}=this,s=lib.s,old=s.remote
  const records=old?.site===this.host?structuredClone(old.records):{}
  const incoming=new Map<string,Entry>(),files=new Map<string,Blob>()
  let conflicts:number=ZERO
  await walk(choose(s.docs,d=>!d.trash),async d=>{
   const stamp=records[d.id],hash=await signature(lib,d)
   if(stamp?.hash===hash)return
   const ref=reference(d),base=stamp?.rev??ZERO
   const operation=(await lib.db.hash(encode(JSON.stringify([ref,base,hash])))).replace(/[^a-z0-9]/ig,'_')
   const receipt=await this.request<ResponsePair>('/write',{ref,base,value:await pack(lib,d),operation})
   if(receipt.conflict)conflicts++
   else records[d.id]={hash,rev:receipt.head.rev}
  })
  const heads=await this.request<Remote[]>('/heads')
  await walk(heads,async h=>{
   if(!h.digest||records[h.id]?.rev===h.rev||lib.doc(h.id)?.trash)return
   const path='/document?key='+encodeURIComponent(JSON.stringify([h.kind,h.id]))
   const {head,value}=await this.request<{head:Remote;value:Packet}>(path)
   const d=await receive(lib,value,h.id,files)
   incoming.set(d.id,d);records[d.id]={rev:head.rev,hash:await signature(lib,d)}
  })
  const previous=s.docs,next=s.docs.slice(),erased:string[]=[],seen=new Set<string>()
  each(Array.from(incoming),([id,d])=>{
   const local=lib.doc(id)
   if(local){
    each(local.pages,p=>add(erased,p.inkKey??p.id))
    next[next.indexOf(local)]=d
   }else add(next,d)
  })
  each(next,d=>each(d.pages,p=>{demand(!seen.has(p.id),'Duplicate synced page');seen.add(p.id)}))
  s.docs=next;s.remote={site:this.host,records}
  try{await lib.save(files,[],erased)}catch(e){s.docs=previous;if(old)s.remote=old;else delete s.remote;throw e}
  await this.refresh()
  this.tell('Synced · '+incoming.size+' received · '+conflicts+' conflict copies')
 }
 async sharing(d:Entry,mode=''){
  if(!this.token||!this.lib.s.remote?.records[d.id]){this.connect();return}
  const ref=reference(d),comments=await this.request<{message:string}[]>('/comments',ref)
  const modes=d.type==='Note'||d.type==='HTML'?['view','comment','edit']:['view','comment']
  const actions=item('revoke','close','Revoke all links',d.id)+item('comment','edit','Post comment',d.id)
  this.form('Share · '+d.title,'<p>Only this document. Anyone with the link can use its permission until revoked. Sync before sharing changes.</p>'+select('Permission','permission',modes,mode||'view')+
   '<h3>Comments</h3>'+list(comments,c=>'<p>'+E(c.message)+'</p>')+actions,'Create link',async()=>{
    const selected=field('permission')
    const {capability}=await this.request<{capability:string}>('/share',{...ref,mode:selected})
    const address=this.host+'/share#'+encodeURIComponent(capability)
    this.form('Share link','<label>Share link<input type="text" readonly value="'+E(address)+'"></label>'+item('copyLink','group','Copy link'),'Done',async()=>{})
    modal().querySelector('input')!.select()
   })
 }
 async revoke(d:Entry){await this.request('/revoke',reference(d));this.tell('All links revoked')}
 comment(d:Entry){
  this.form('Post comment',input('Comment'),'Post',async()=>{
   await this.request('/comment',{...reference(d),message:field('name')})
   this.tell('Comment posted')
  })
 }
}
