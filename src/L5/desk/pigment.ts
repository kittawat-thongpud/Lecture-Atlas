import {ZERO,ONE,TWO,TURN_DEG,HUE_SECTORS,HEX_RADIX,HEX_OCTET,MAX_CHANNEL,FIRST_CHANNEL,SECOND_CHANNEL,THIRD_CHANNEL} from '../../L1/generated/registry.js'

export const validColor=(hex:string)=>/^#[0-9a-f]{6}$/i.test(hex)
export function channels(hex:string){
 const byte=(i:number)=>parseInt(hex.slice(i,i+HEX_OCTET),HEX_RADIX)
 return [byte(FIRST_CHANNEL),byte(SECOND_CHANNEL),byte(THIRD_CHANNEL)] as const
}
export function colorHex(r:number,g:number,b:number){
 const byte=(c:number)=>Math.round(c).toString(HEX_RADIX).padStart(HEX_OCTET,'0')
 return '#'+byte(r)+byte(g)+byte(b)
}
export function toHsv(hex:string,priorHue:number=ZERO){
 const [r,g,b]=channels(hex),max=Math.max(r,g,b),min=Math.min(r,g,b),d=max-min
 const index=!d?ZERO:max===r?(g-b)/d:max===g?TWO+(b-r)/d:HUE_SECTORS-TWO+(r-g)/d
 return {h:d?(index+HUE_SECTORS)%HUE_SECTORS*TURN_DEG/HUE_SECTORS:priorHue,s:max?d/max:ZERO,v:max/MAX_CHANNEL}
}
export function toHex({h,s,v}:ReturnType<typeof toHsv>){
 const channel=(offset:number)=>{
  const k=(offset+h*HUE_SECTORS/TURN_DEG)%HUE_SECTORS
  return MAX_CHANNEL*v*(ONE-s*Math.max(ZERO,Math.min(k,HUE_SECTORS-TWO-k,ONE)))
 }
 return colorHex(channel(HUE_SECTORS-ONE),channel(HUE_SECTORS-ONE-TWO),channel(ONE))
}
