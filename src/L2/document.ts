import type {Kind} from '../L1/package.js'
export interface SessionPort {
  open:(kind:Kind,id:string)=>Promise<void>
  back:()=>Promise<void>
}
export interface Coords {x:number;y:number}
export interface Placement extends Coords {width:number;height:number}
export interface Mark {points:readonly Coords[];marker:boolean;width:number}
export interface BytePort {
  begin:(mime:string,length:number,print:boolean)=>Promise<void>
  append:(index:number,bytes:Uint8Array<ArrayBuffer>)=>Promise<void>
  finish:()=>Promise<void>
  abort:()=>Promise<void>
}
export type Intent={kind:'edit'|'open'|'delete'|'poster';doc:string;revision:number}
export interface ChangePort {submit:(intent:Intent)=>void}
