import type {Host,HostOp,Packet,Reply} from '../L0/host.js'
import {release} from '../L0/generated/release.js'
import {ZERO} from './generated/registry.js'
import type {Clock} from './bounds.js'
export class SyntheticHost implements Host{
  private last:number=ZERO
  constructor(private readonly clock:Clock,private readonly session:string,private readonly epoch:number){}
  now(){return this.clock()}
  async request<K extends HostOp>(p:Packet<K>,signal:AbortSignal):Promise<Reply<K>>{
    if(p.session!==this.session||p.protocol!==release.formats.host||p.seq<=this.last||
        !Number.isSafeInteger(p.seq)||!Number.isFinite(p.deadline))throw Error('Invalid packet')
    this.last=p.seq
    const status=signal.aborted||p.generation!==this.epoch?'cancelled':
      p.deadline<=this.now()?'expired':p.op==='clock.sync'||p.op==='metrics'?'ok':'unsupported'
    return {op:p.op,requestId:p.requestId,generation:p.generation,status}
  }
}
