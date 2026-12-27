import {type Values,ZERO,ONE,TWO,SNAPSHOT_DIGITS} from '../../../L1/generated/registry.js'
import {type Clock,Bound} from '../../../L1/bounds.js'
import type {Package,Kind,Entity,Card} from '../../../L1/package.js'
import {Reader,record,list,str,id,number,count,ensure,exact,sha,sniff,type Obj} from './read.js'

const library='lecture-board-library-v1'
const board='lecture-mind-map-v1/'
const tables=(r:Reader,raw:unknown)=>{
  const source=record(raw)
  exact(source,['lecture-canvas','lecture-mini-library','lecture-library-groups'])
  const snapshots=record(source['lecture-canvas']),docs=record(source['lecture-mini-library']),groups=record(source['lecture-library-groups'])
  exact(snapshots,['snapshots']);exact(docs,['documents','catalog','tags','files']);exact(groups,['groups','assignments','legacyGroups','trash'])
  const roots=r.pairs(snapshots.snapshots)
  const catalog=r.pairs(docs.catalog),documents=r.pairs(docs.documents)
  r.each(Array.from(catalog),([k,value])=>ensure(record(value).id===k&&documents.has(k),'catalog'))
  r.pairs(docs.tags);r.pairs(groups.legacyGroups)
  return {roots,documents,files:r.pairs(docs.files),groups:r.pairs(groups.groups),assign:r.pairs(groups.assignments),trash:r.pairs(groups.trash)}
}
function snapshot(r:Reader,roots:Map<string,unknown>,local:Map<string,unknown>){
  const text=local.get(library)
  if(text&&text!=='indexeddb:lecture-canvas-v1')return r.parse(str(text))
  let stored=roots.get(library)
  if(!stored&&!text)return
  if(typeof stored!=='string'){
    const root=record(stored)
    ensure(root.format==='ink-blocks-v1','block format')
    const n=count(root.count,r.v['storage.import.maxRows']),parts:string[]=[]
    let size:number=ZERO,i:number=ZERO
    const g=new Bound(n,r.now()+r.v['runtime.limits.hostTimeoutMs'],r.now)
    for(;i<n&&g.take();i++){
      const name='ink-block/'+String(i).padStart(SNAPSHOT_DIGITS,'0')
      parts[i]=str(roots.get(name));roots.delete(name)
      size+=parts[i]!.length
      ensure(size<=r.v['storage.import.maxManifestBytes'],'snapshot size')
    }
    ensure(i===n,'block continuity')
    stored=parts.join('')
  }
  return r.parse(str(stored))
}
function geometry(r:Reader,rows:unknown,resolve:(key:string)=>string){
  const items=list(rows)
  r.each(items,value=>{
    const ink=record(value)
    if(ink.points!==undefined){
      const points=list(ink.points)
      ensure(points.length<=r.v['runtime.limits.maxPointsPerStroke']*TWO*TWO,'point limit')
      r.each(points,sample=>{
        if(Array.isArray(sample)){ensure(sample.length===TWO,'PDF ink point');r.each(sample,number)}
        else number(sample)
      })
    }
    r.each(['width','height','x','y','opacity','angle','rotation'],k=>{if(k in ink)number(ink[k])})
    if(ink.asset)ink.asset=resolve('asset/'+id(ink.asset))
  })
  return items
}
export async function convert(bytes:ArrayBuffer,v:Values,clock:Clock,crypto:SubtleCrypto):Promise<Package>{
  const r=new Reader(v,clock,crypto),{root,data,digest}=await r.decode(bytes)
  const t=tables(r,root.tables),local=r.pairs(root.local),canvas=snapshot(r,t.roots,local)
  const pkg:Package={digest,entities:[],resources:[]}
  const entities=new Map<string,Entity>(),ids=new Map<string,string>(),pending=new Map<string,Obj>()
  const images=new Map<string,string>(),folders=new Map<string,string>()
  const sourceKey=(kind:string,k:string)=>kind+'/'+k
  const allocate=(key:string)=>{
    ensure(!ids.has(key)&&ids.size<v['storage.import.maxRows'],'ID conflict')
    const value=digest+'-'+String(ids.size)
    ids.set(key,value);return value
  }
  const resolve=(key:string)=>{const x=ids.get(key);ensure(x,'unresolved reference');return x}
  const add=(kind:Kind,key:string,title:string,o:Obj)=>{
    const name=sourceKey(kind,key),e:Entity={id:allocate(name),kind,title,tags:[]}
    if(o.tags)r.each(list(o.tags),tag=>{e.tags[e.tags.length]=id(tag)})
    if(o.createdAt!==undefined)e.created=number(o.createdAt)
    entities.set(name,e);pkg.entities[pkg.entities.length]=e
    return e
  }
  const image=(key:string,src:unknown)=>{
    const url=str(src)
    ensure(!images.has(key)&&images.size+data.length<v['storage.import.maxBinaries'],'asset count')
    const owner=allocate('asset/'+key)
    images.set(owner,url)
  }
  r.each(Array.from(t.roots),([k,d])=>{
    if(k===library)return
    ensure(k.startsWith('board-image/'),'snapshot namespace')
    if(!k.endsWith('/poster'))image(k.slice('board-image/'.length),d)
  })
  r.each(Array.from(t.groups),([key,x])=>{
    const o=record(x)
    ensure(o.id===key,'folder')
    add('folder',key,str(o.name),o)
    if(o.parentId!=null)folders.set(key,id(o.parentId))
  })
  r.each(Array.from(local),([k,src])=>{
    if(k===library)return
    ensure(k.startsWith(board),'local allowlist')
    const o=r.parse(str(src)),key=id(o.id)
    ensure(k===board+key,'board key')
    add('board',key,str(o.title),o)
    pending.set(key,o)
  })
  const limit=v['storage.import.maxPages']
  if(canvas){
    const ink=r.pairs(canvas.ink??[]),media=r.pairs(canvas.media??[])
    r.each(Array.from(media),([k,x])=>image(k,x))
    r.each(list(canvas.notebooks),book=>{
      const b=record(book),details=record(b.details)
      r.each(Object.entries(details),([page,x])=>{
        const o=record(x),key=id(b.id)+'/'+id(page)
        const e=add('canvas',key,str(o.name??b.name),o)
        const extras=list(o.extraPages??[])
        e.pages=count(ONE+extras.length,limit)
        const pages=[{title:e.title,paper:o.paper,dimensions:o.previewSize,objects:geometry(r,ink.get(key)??[],resolve)}]
        ink.delete(key)
        r.each(extras,extra=>{
          const p=record(extra),name=id(p.id)
          const pageKey=key+'/'+name
          pages[pages.length]={title:str(p.name??name),paper:p.paper,dimensions:p.previewSize,objects:geometry(r,ink.get(pageKey)??[],resolve)}
          ink.delete(pageKey)
        })
        e.content=pages
      })
    })
    ensure(!ink.size,'orphan ink')
  }
  const seen=new Set<number>()
  r.each(Array.from(t.documents),([key,x])=>{
    const o=record(x),kind=o.kind
    ensure(o.id===key&&(kind==='note'||kind==='html'||kind==='pdf'),'document kind')
    const e=add(kind,key,str(o.title),o)
    if(kind!=='pdf'){e.source=str(o.body);return}
    e.pages=count(o.pages,limit)
    ensure(count(o.page,e.pages)>ZERO,'PDF page')
    const marker=record(t.files.get(key));exact(marker,['$atlasBlob'])
    const n=count(marker.$atlasBlob,data.length-ONE),file=data[n]!
    ensure(file.type==='application/pdf'&&!seen.has(n),'PDF handle')
    seen.add(n);t.files.delete(key)
    e.asset=allocate('file/'+key)
    const ink=record(o.ink??{}),pages:unknown[]=[]
    r.each(Object.entries(ink),([page,items])=>{
      ensure(count(Number(page),e.pages!)>ZERO,'annotation page')
      pages[pages.length]={page:Number(page),objects:geometry(r,items,resolve)}
    })
    e.content=pages
    pkg.resources[pkg.resources.length]={id:e.asset,...file}
  })
  ensure(seen.size===data.length,'unclaimed binary')
  r.each(Array.from(t.files),([k,text])=>ensure(k.startsWith('text-preview/')&&typeof text==='string','file allowlist'))
  r.each(Array.from(folders),([k,parentId])=>{
    const key='folder/'+k
    entities.get(key)!.parent=resolve('folder/'+parentId)
    const visited=new Set([k])
    let cursor:string|undefined=parentId
    const depth=v['runtime.limits.maxRecursionDepth'],g=new Bound(depth,clock()+v['runtime.limits.hostTimeoutMs'],clock)
    for(let i:number=ZERO;i<depth&&g.take();i++){
      if(!cursor)break
      ensure(!visited.has(cursor),'folder cycle')
      visited.add(cursor);cursor=folders.get(cursor)
    }
    ensure(!cursor,'folder depth')
  })
  r.each(Array.from(t.assign),([k,folder])=>{
    const e=entities.get(k);ensure(e,'assignment')
    if(folder==='!trash'){ensure(t.trash.has(k),'missing tombstone');e.trashed=true}
    else e.parent=resolve('folder/'+id(folder))
  })
  r.each(Array.from(t.trash),([k,x])=>{
    const e=entities.get(k)
    ensure(e&&record(x).id===k,'trash identity');e.trashed=true
  })
  r.each(Array.from(pending),([key,x])=>{
    const e=entities.get('board/'+key)!,nodes=new Set<string>(),cards:Card[]=[],links:string[][]=[]
    r.each(list(x.nodes),row=>{
      const n=record(row),token=id(n.id),kind=id(n.kind),name=id(n.ref)
      ensure(!nodes.has(token),'board duplicate node')
      nodes.add(token)
      const target=sourceKey(kind==='gif'||kind==='image'?'asset':kind,name)
      const card={id:token,kind,target:resolve(target),x:number(n.x),y:number(n.y),width:number(n.width),height:number(n.height)}
      ensure(card.width>ZERO&&card.height>ZERO,'dimensions')
      if(n.page!==undefined)ensure(count(n.page,entities.get(target)?.pages??ONE)>ZERO,'card page')
      cards[cards.length]=card
    })
    r.each(list(x.links),item=>{
      const link=list(item),a=id(link[ZERO]),b=id(link[ONE])
      ensure(link.length===TWO&&nodes.has(a)&&nodes.has(b),'link')
      links[links.length]=[a,b]
    })
    e.cards=cards;e.links=links
  })
  const source=Array.from(images),g=new Bound(v['storage.import.maxBinaries'],clock()+v['runtime.limits.hostTimeoutMs'],clock)
  let i:number=ZERO
  for(;i<source.length&&g.take();i++){
    const [name,url]=source[i]!,m=/^data:(image\/(?:gif|png));base64,/.exec(url)
    ensure(m,'image URI')
    const type=m[ONE]!,raw=Uint8Array.from(atob(url.slice(m[ZERO].length)),c=>c.charCodeAt(ZERO)).buffer
    sniff(raw,type,v)
    pkg.resources[pkg.resources.length]={id:name,bytes:raw,type,digest:await sha(raw,crypto,clock)}
  }
  ensure(i===source.length,'image budget')
  return pkg
}
interface Port {onmessage:((ev:MessageEvent<{file:Blob;v:Values}>)=>void)|null;postMessage:(data:unknown)=>void}
export function importer(port:Port,now:Clock,crypto:SubtleCrypto){
  port.onmessage=async({data:{file,v}})=>{
    port.onmessage=null
    try{
      ensure(file.size<=v['storage.import.maxArchiveBytes'],'size')
      port.postMessage({value:await convert(await file.arrayBuffer(),v,now,crypto)})
    }catch(e){port.postMessage({error:String(e)})}
  }
}
