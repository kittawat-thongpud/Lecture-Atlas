import {ZERO,ONE,TWO,MS,HALF,defaults} from './generated/registry.js'
import {wire,limits} from './generated/extensions.js'
import {Bound,type Clock,validationSlice,visit} from './bounds.js'
import type {Span} from './trace.js'

// Iterative merge passes over bounded Cold snapshots. Deadline failure invalidates the sample.
function ordered(list:readonly number[],now:Clock){
  const n=list.length,passes=Math.ceil(Math.log2(Math.max(n,ONE)))
  if(n>limits.maxTraceRecords)throw Error('Quantile size')
  const g=new Bound(passes*(n*TWO+ONE),now()+defaults['runtime.limits.hostTimeoutMs'],now)
  let a=Float64Array.from(list),b=new Float64Array(n),width:number=ONE
  for(let p:number=ZERO;p<passes&&g.take();p++){
    let written:number=ZERO
    const blocks=Math.ceil(n/(TWO*width))
    for(let i:number=ZERO;i<blocks&&g.take();i++){
      let l=i*width*TWO,r=l+width
      const mid=r,end=Math.min(r+width,n)
      for(let j=l;j<end&&g.take();j++){
        b[j]=r>=end||l<mid&&a[l]!<=a[r]!?a[l++]!:a[r++]!
        written++
      }
    }
    if(written!==n)throw Error('Cold sort deadline')
    const t=a;a=b;b=t;width*=TWO
  }
  if(width<n)throw Error('Cold sort incomplete')
  return a
}
export function distribution(values:readonly number[],now:Clock){
  const a=ordered(values,now),n=a.length
  const at=(p:number)=>n?a[Math.ceil(p*n)-ONE]!:null
  return {p50:at(HALF),p95:at(wire.p95),p99:at(wire.p99),n,worst:at(ONE)}
}
export function cadence(rows:Span[],now:Clock){
  const periods:number[]=[],jitter:number[]=[]
  let last:Span|undefined,dt:number|undefined
  visit(rows,validationSlice(now),s=>{
    if(last&&s.epoch===last.epoch&&s.segmentId===last.segmentId&&s.frameId===last.frameId+ONE&&s.startUs>last.startUs){
      const d=(s.startUs-last.startUs)/MS
      periods[periods.length]=d
      if(dt!==undefined)jitter[jitter.length]=Math.abs(d-dt)
      dt=d
    }else dt=undefined
    last=s
  })
  const d=distribution(periods,now)
  return {...distribution(jitter,now),legacySpreadMs:d.n?d.p95!-d.p50!:null}
}

function credit(totals:Map<number,number>,key:number,t:number){totals.set(key,(totals.get(key)??ZERO)+t)}
export function ownership(rows:readonly Span[],epoch:number,segment:number,startUs:number,endUs:number,now:Clock){
  if(rows.length>limits.maxDescriptors||endUs<=startUs)throw Error('Frame bounds')
  const g=validationSlice(now),edges=[startUs,endUs],included:Span[]=[]
  visit(rows,g,r=>{
    if(r.epoch!==epoch||r.segmentId!==segment||r.threadId||r.clockDomain||r.startUs>=endUs||r.endUs<=startUs)return
    if(!(r.endUs>=r.startUs))throw Error('Clock')
    edges[edges.length]=Math.max(startUs,r.startUs);edges[edges.length]=Math.min(endUs,r.endUs)
    included[included.length]=r
  })
  const cuts=ordered(edges,now),exclusive=new Map<number,number>(),induced=new Map<number,number>()
  let unknown:number=ZERO,external:number=ZERO
  visit(Array.from(cuts),g,(b,i)=>{
    if(!i||b===cuts[i-ONE])return
    const a=cuts[i-ONE]!,ms=(b-a)/MS
    let winner:Span|undefined,gap=false,broken=false
    const live=new Map<number,Span>(),parents=new Set<number>()
    visit(included,g,s=>{
      if(s.startUs>a||s.endUs<b)return
      if(s.ownerId<ZERO){gap=true;return}
      if(live.has(s.spanId))broken=true
      live.set(s.spanId,s)
      if(s.parentSpanId!==null)parents.add(s.parentSpanId)
    })
    visit(Array.from(live.values()),g,s=>{
      const p=s.parentSpanId===null?undefined:live.get(s.parentSpanId)
      if(s.parentSpanId!==null&&(!p||p.startUs>s.startUs||p.endUs<s.endUs||p.spanId>=s.spanId))broken=true
      if(!parents.has(s.spanId)){if(winner)broken=true;winner=s}
    })
    const owner=winner as Span|undefined
    if(gap)external+=ms
    else if(!owner||broken)unknown+=ms
    else{credit(exclusive,owner.ownerId,ms);credit(induced,owner.sourceId,ms)}
  })
  return {exclusive,induced,unknown,external,mainCpuMs:null,grade:'occupied elapsed'}
}

export interface Step {owner:number|null;release:number;cost:number;depends:number[]}
export function criticalPath(chain:Step[],budget:number,subject:number,now:Clock){
  if(!chain.length)return {deadlineExcess:null,possibleSaving:null}
  if(chain.length>limits.maxDescriptors||!(budget>ZERO))throw Error('Chain bounds')
  function excess(remove:boolean){
    const times:number[]=[],g=validationSlice(now)
    visit(chain,g,(node,i)=>{
      let start=node.release
      if(!Number.isFinite(start+node.cost)||start<ZERO||node.cost<ZERO)throw Error('Critical clock')
      visit(node.depends,g,j=>{
        if(!Number.isInteger(j)||j<ZERO||j>=i)throw Error('Not ordered')
        start=Math.max(start,times[j]!)
      })
      times[i]=start+(remove&&node.owner===subject?ZERO:node.cost)
    })
    return Math.max(ZERO,times[chain.length-ONE]!-budget)
  }
  const deadlineExcess=excess(false)
  return {deadlineExcess,possibleSaving:Math.max(ZERO,deadlineExcess-excess(true))}
}
