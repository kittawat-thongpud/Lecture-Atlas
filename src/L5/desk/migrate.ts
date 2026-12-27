import {ONE,ZERO,TWO,HALF,PCT,MAX_CHANNEL,LEGACY_COORD,LEGACY_SAMPLE,defaults as cfg} from '../../L1/generated/registry.js'
import {demand} from '../../L1/storage/db.js'
import {add,each,type Page} from '../../L4/library/catalog.js'
import {make,deg} from './art.js'
import {pieces,type Line} from './lines.js'
import {cut,capsule,type Cut} from '../../L3/edit.js'
import {Bound} from '../../L1/bounds.js'
import {clock} from '../../L4/library/catalog.js'
import type {Tool} from '../../L3/ink.js'
export interface Sheet {page?:number;dimensions?:{width:number;height:number};paper?:string;objects:Old[]}
interface Old {asset?:string;text?:string;object?:string;source?:string;points?:(number|number[])[];tool:string;color?:string;opacity?:number;width?:number;fontSize?:number;rotation?:number;timeSamples?:number[];erasures?:{width:number;points:number[]}[]}
interface Viewport {convertToViewportPoint(x:number,y:number):number[];scale:number}
function pigment(color=''){
 const colors:Record<string,string>={Graphite:'#252331',Violet:'#6b47b8',Blue:'#285eb7',Red:'#bd4055',Amber:'#bc820e'}
 return /^#[0-9a-f]{6}$/i.test(color)?color:colors[color]??cfg['ui.theme.swatch1']
}
export function translate(row:Sheet,p:Page,viewport?:Viewport){
 const lines:Line[]=[]
 const size=row.dimensions
 if(!viewport&&size){
  demand(size.width>ZERO&&size.height>ZERO&&size.width*size.height<=cfg['documents.pdf.maxPagePixels'],'Invalid sheet size')
  p.w=size.width;p.h=size.height
 }
 if(typeof row.paper==='string')p.rule=({grid:'Grid',lined:'Lines',dots:'Dots'} as Record<string,string>)[row.paper]??'Plain'
 each(row.objects,m=>{
  const pts=m.points
  demand(pts?.length,'Unsupported object in archive')
  const tool:Tool=m.tool==='Highlighter'||m.tool==='marker'?'marker':m.tool==='pencil'||m.tool==='fountain'||m.tool==='brush'?m.tool:'ball'
  const width=viewport?(tool==='marker'?cfg['tools.ink.markerWidth']:TWO)*viewport.scale:m.width??cfg['tools.ink.width']
  const color=viewport?(tool==='marker'?'#ffc411':'#292e7a'):pigment(m.color)
  const opacity=(m.opacity??(tool==='marker'?cfg['render.inkVisuals.highlightOpacity']:PCT))/PCT
  const line:Line={style:{tool,width,opacity,color,seed:lines.length},samples:[]}
  const take=(x:number,y:number,pressure:number)=>{
   demand(Number.isFinite(x)&&Number.isFinite(y)&&pressure>=ZERO&&pressure<=ONE,'Invalid sample')
   add(line.samples,{x,y,pressure,tiltX:ZERO,tiltY:ZERO,time:m.timeSamples?.[line.samples.length]??line.samples.length},cfg['runtime.limits.maxPointsPerStroke'])
  }
  if(viewport)each(pts,pair=>{
   demand(Array.isArray(pair),'Invalid PDF ink')
   const [x,y]=viewport.convertToViewportPoint(pair[ZERO]!,pair[ONE]!)
   take(x!,y!,HALF)
  })
  else{
   demand(pts.length%LEGACY_SAMPLE===ZERO,'Invalid legacy stroke')
   each(pts,(x,j)=>{
    if(j%LEGACY_SAMPLE===ZERO)take(Number(x)*p.w/LEGACY_COORD,Number(pts[j+ONE])*p.h/LEGACY_COORD,Number(pts[j+TWO])/MAX_CHANNEL)
   })
  }
  if(!m.object){
   let cuts:readonly Cut[]=[]
   const budget=new Bound(cfg['runtime.limits.maxIterations'],clock()+cfg['runtime.limits.hostTimeoutMs'],clock)
   each(m.erasures??[],mask=>{
    const raw=mask.points
    demand(raw.length&&raw.length%LEGACY_SAMPLE===ZERO&&mask.width>ZERO,'Invalid eraser mask')
    each(raw,(x,j)=>{
     if(j%LEGACY_SAMPLE)return
     const pos=(k:number)=>({x:raw[k]!*p.w/LEGACY_COORD,y:raw[k+ONE]!*p.h/LEGACY_COORD})
     const sweep={a:pos(Math.max(ZERO,j-LEGACY_SAMPLE)),b:pos(j),r:mask.width*HALF}
     demand(Number.isFinite(sweep.b.x+sweep.b.y+sweep.r),'Invalid erasure')
     each(line.samples,(a,i)=>{
      if(i&&i===line.samples.length-ONE)return
      demand(budget.take(),'Eraser mask exceeds import budget')
      const span=capsule(a,line.samples[i+ONE]??a,sweep,sweep.r+width*HALF)
      if(span)cuts=cut(i+span[ZERO],i+span[ONE],cuts,budget)
     })
    })
   })
   each(pieces(line,cuts),part=>add(lines,part));return
  }
  const [a,b]=line.samples
  demand(a&&b&&['equation','image','text'].includes(m.object),'Unsupported object')
  const obj=make(m.asset?'Image':m.object==='equation'?'Equation':'Text',m.text??m.source??'',Math.min(a.x,b.x),Math.min(a.y,b.y))
  obj.w=Math.max(ONE,Math.abs(a.x-b.x));obj.h=Math.max(ONE,Math.abs(a.y-b.y))
  if(m.asset)obj.url=m.asset
  obj.color=color;obj.size=m.fontSize??obj.size;obj.angle=deg(m.rotation??ZERO)
  add(p.items,obj)
 })
 return lines
}
