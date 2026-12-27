import {ZERO,DEFAULT_HEIGHT,DEFAULT_WIDTH,POSTER_WIDTH} from '../L1/generated/registry.js'
import {wakeDeadline} from '../L1/scheduler.js'
import {type Clock,validationSlice} from '../L1/bounds.js'
import type {StorageClient} from './storage-client.js'
export class Previews {
  private jobs=new Map<string,number>()
  private stop:(()=>void)|undefined
  private busy=false
  private readonly scratch=new OffscreenCanvas(POSTER_WIDTH,Math.round(POSTER_WIDTH*DEFAULT_HEIGHT/DEFAULT_WIDTH))
  private closed=false
  writes:number=ZERO
  constructor(private readonly source:HTMLCanvasElement,private readonly ch:StorageClient,private readonly now:Clock,
    private readonly fail:(e:unknown)=>void){}
  get depth(){return this.jobs.size+Number(this.busy)}
  schedule(id:string,revision:number){
    if(this.closed||!this.jobs.has(id)&&this.jobs.size>=this.ch.v['runtime.limits.maxQueueDepth'])throw Error('Poster capacity')
    this.jobs.set(id,Math.max(this.jobs.get(id)??ZERO,revision))
    if(!this.stop)this.stop=wakeDeadline(this.ch.v['storage.persistence.previewDelayMs'],()=>{
      this.stop=undefined;void this.run().catch(this.fail)
    })
  }
  private async run(){
    if(this.closed||this.busy)return
    this.busy=true
    try{
      const queue=Array.from(this.jobs)
      this.jobs.clear()
      const canvas=this.scratch,c=canvas.getContext('2d')!
      c.globalCompositeOperation='copy'
      c.drawImage(this.source,ZERO,ZERO,canvas.width,canvas.height)
      const image=await canvas.convertToBlob()
      const guard=validationSlice(this.now)
      let i:number=ZERO
      for(;i<queue.length&&guard.take();i++){
        if(this.closed)return
        const [id,revision]=queue[i]!
        if(await this.ch.send<boolean>({kind:'preview',id,revision,image}))this.writes++
      }
      if(i!==queue.length)throw Error('Poster deadline')
    }finally{this.busy=false}
  }
  tick(){if(!this.closed&&!this.busy&&!this.stop&&this.jobs.size)void this.run().catch(this.fail)}
  close(){this.closed=true;this.stop?.();this.jobs.clear();this.scratch.width=ZERO}
}
