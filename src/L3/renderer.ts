import {type Values,ONE,ZERO} from '../L1/generated/registry.js'
import {type Clock,Bound,visit} from '../L1/bounds.js'
import {type Stroke} from './ink.js'
import {type Box,type Chunk,order} from './rtree.js'
import {Scene,type Shape} from './edit.js'
import {type Tile,raster,type RasterPort} from './tiles.js'
import {type Sweep} from './geometry.js'
import {MaskPainter} from './paint.js'

export interface Plane {lo:number;hi:number;marker:boolean|'both'}
export class InkWorker {
  readonly scene:Scene
  private renders:number=ZERO
  private edits:number=ZERO
  constructor(private readonly v:Values,private readonly now:Clock,private readonly port:RasterPort){
    this.scene=new Scene(v,now)
  }
  get counters(){return {renders:this.renders,edits:this.edits,count:this.scene.count}}
  load(batch:readonly Stroke[]){
    const g=new Bound(this.v['runtime.limits.maxIterations'],this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
    visit(batch,g,s=>{this.scene.add(s,false)})
  }
  commit(s:Stroke){const dirty=this.scene.add(s);this.edits++;return dirty}
  remove(sweeps:readonly Sweep[],mode:Values['tools.eraser.mode']){
    const delta=this.scene.erase(sweeps,mode)
    if(delta)this.edits++
    return delta
  }
  ordered(bounds:Box,plane:Plane){
    const unique=new Map<number,Chunk>()
    this.scene.search(bounds,r=>{
      const {z,style}=r.stroke
      if(z>=plane.lo&&z<plane.hi&&(plane.marker==='both'||plane.marker===(style.tool==='marker')))unique.set(z,r)
    })
    const count=unique.size
    const passes=ONE+Math.ceil(Math.log2(Math.max(ONE,count)))
    const limit=this.v['runtime.limits.maxIterations']*this.v['runtime.limits.maxCursorsPerJob']
    if((count+ONE)*passes>limit)throw Error('Tile capacity')
    const g=new Bound((count+ONE)*passes,this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
    return order(Array.from(unique.values()),g)
  }
  render(tile:Tile,epoch:number,plane:Plane,lookup?:(id:string)=>Shape|undefined){
    const runs=plane.marker==='both'
      ?[...this.ordered(tile.region,{...plane,marker:true}),...this.ordered(tile.region,{...plane,marker:false})]
      :this.ordered(tile.region,plane)
    raster(this.port,tile,epoch,c=>{
      const g=new Bound(runs.length,this.now()+this.v['runtime.limits.hostTimeoutMs'],this.now)
      const painter=new MaskPainter(c,this.v,this.now)
      try{
        visit(runs,g,row=>{
          const shape=lookup?lookup(row.stroke.id):this.scene.get(row.stroke.id)
          if(shape)painter.draw(shape)
        })
      }finally{painter.close()}
    })
    this.renders++
  }
}
