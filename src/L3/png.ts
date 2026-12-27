import {type Clock,Bound} from '../L1/bounds.js'
import {ZERO,ONE,TWO,RGBA,RGB,PNG_MAGIC,PNG_MAGIC_END,U32,PNG_DEPTH,PNG_RGBA,IHDR_SIZE,CHUNK_OVERHEAD,
  IHDR,IEND,IDAT,MAX_CHANNEL,ODD_BYTES,EVEN_BYTES,DEFLATE_FEED,PNG_FILTER_BLOCK,type Values} from '../L1/generated/registry.js'

export interface Preview {data:ArrayBuffer;width:number;height:number;targetW:number;targetH:number}
async function unpack(src:Preview,v:Values,now:Clock){
  const {data,width,height}=src,b=new DataView(data)
  if(b.getUint32(ZERO)!==PNG_MAGIC||b.getUint32(U32)!==PNG_MAGIC_END)throw Error('PNG signature')
  const parts:ArrayBuffer[]=[]
  const max=v['runtime.limits.maxIterations'],guard=new Bound(max,now()+v['runtime.limits.hostTimeoutMs'],now)
  let offset=U32*TWO,channels:number=ZERO,done=false,i:number=ZERO
  for(;i<max&&guard.take();i++){
    const n=b.getUint32(offset),type=b.getUint32(offset+U32),p=offset+U32*TWO
    if(offset+n+CHUNK_OVERHEAD>data.byteLength)throw Error('PNG size')
    if(type===IHDR&&i===ZERO){
      if(n!==IHDR_SIZE||b.getUint32(p)!==width||b.getUint32(p+U32)!==height||
        b.getUint8(p+U32*TWO)!==PNG_DEPTH||b.getUint8(p+n-ONE)!==ZERO)throw Error('PNG format')
      const space=b.getUint8(p+U32*TWO+ONE)
      channels=space===TWO?RGB:space===PNG_RGBA?RGBA:ZERO
    }else if(type===IDAT)parts[parts.length]=data.slice(p,p+n)
    else if(type===IEND){done=true;break}
    offset+=CHUNK_OVERHEAD+n
  }
  if(!done||!channels||!parts.length||width*height>v['render.media.maxDecodePixels'])throw Error('PNG poster unavailable')
  const compressed=new Uint8Array(await new Blob(parts).arrayBuffer())
  let at:number=ZERO
  const bytes=new ReadableStream<BufferSource>({
    async pull(controller){
      if(at>=compressed.length){controller.close();return}
      const end=Math.min(compressed.length,at+DEFLATE_FEED)
      controller.enqueue(compressed.subarray(at,end))
      at=end
    }
  })
  return {channels,stream:bytes.pipeThrough(new DecompressionStream('deflate')).getReader()}
}
function paeth(l:number,u:number,d:number){
  const z=l+u-d,dl=Math.abs(z-l),du=Math.abs(z-u),dd=Math.abs(z-d)
  return dl<=du&&dl<=dd?l:du<=dd?u:d
}
// One clock check per fixed block. Preserve left-to-right dependencies of Sub, Average and Paeth.
function quad(write:(i:number)=>void,i:number){
  write(i++);write(i++);write(i++);write(i++)
  return i
}
function scan(from:number,end:number,write:(i:number)=>void,max:number,deadline:number,now:Clock){
  if(end-from>max)throw Error('Wide PNG row')
  const blocks=Math.floor((end-from)/PNG_FILTER_BLOCK)
  const guard=new Bound(max,deadline,now)
  let i:number=ZERO,j=from
  for(;i<blocks&&guard.take();i++){
    j=quad(write,j);j=quad(write,j);j=quad(write,j);j=quad(write,j)
  }
  if(i!==blocks)throw Error('PNG filter budget')
  for(;j<end&&guard.take();j++)write(j)
  if(j!==end||now()>=deadline)throw Error('PNG filter budget')
}
function unfilter(line:Uint8Array,last:Uint8Array,bpp:number,now:Clock,v:Values,deadline:number){
  const mode=line[ZERO]!
  if(mode===ZERO)return
  if(mode>RGBA)throw Error('PNG scan filter')
  if(mode===TWO&&(line.length-ONE)%U32===ZERO){
    const a=new Uint32Array(line.buffer,line.byteOffset+ONE),b=new Uint32Array(last.buffer,last.byteOffset+ONE)
    scan(ZERO,a.length,j=>{
      const x=a[j]!,y=b[j]!
      a[j]=(((x&ODD_BYTES)+(y&ODD_BYTES))&ODD_BYTES)|(((x&EVEN_BYTES)+(y&EVEN_BYTES))&EVEN_BYTES)
    },v['runtime.limits.maxIterations'],deadline,now)
    return
  }
  let k:number=ONE
  const max=v['runtime.limits.maxIterations'],g=new Bound(max,deadline,now)
  const passes=Math.ceil((line.length-ONE)/max)
  let i:number=ZERO
  for(;i<passes&&g.take();i++){
    const end=Math.min(k+max,line.length)
    scan(k,end,k=>{
      const a=k>bpp?line[k-bpp]!:ZERO,b=last[k]!,c=k>bpp?last[k-bpp]!:ZERO
      line[k]=line[k]!+(mode===ONE?a:mode===TWO?b:mode===RGB?Math.floor((a+b)/TWO):paeth(a,b,c))
    },max,deadline,now)
    k=end
  }
  if(k!==line.length)throw Error('PNG filter budget')
}
/** Non-interlaced RGB8 or RGBA8. Keep just two source scanlines and one preview. */
export async function preview(src:Preview,v:Values,now:Clock){
  const {width,height,targetW:w,targetH:h}=src
  if(w<ONE||h<ONE||w>width||h>height||w*h*RGBA>v['render.media.maxDecodedBytes'])throw Error('PNG target')
  const {stream,channels}=await unpack(src,v,now),out=new Uint8ClampedArray(w*h*RGBA)
  const stride=width*channels+ONE
  const rowBuffer=()=>new Uint8Array(stride+U32-ONE).subarray(U32-ONE)
  let current=rowBuffer(),last=rowBuffer()
  const max=v['runtime.limits.maxIterations'],deadline=now()+v['runtime.limits.hostTimeoutMs']
  const steps=new Bound(v['runtime.limits.maxCursorsPerJob'],deadline,now)
  let read:number=ZERO,y:number=ZERO,dest:number=ZERO,start:number=ZERO
  const limit=v['runtime.limits.maxCursorsPerJob']
  try{
    for(;read<limit&&steps.take();read++){
      const {value,done}=await stream.read()
      if(done){
        if(now()>=deadline)throw Error('PNG budget')
        if(start||y!==height||dest!==h)throw Error('PNG truncated')
        return new ImageData(out,w,h)
      }
      let pos:number=ZERO
      const g=new Bound(max,deadline,now)
      for(let k:number=ZERO;k<max&&g.take();k++){
        if(pos>=value.length)break
        if(y>=height)throw Error('PNG overflow')
        const size=Math.min(stride-start,value.length-pos)
        current.set(value.subarray(pos,pos+size),start);start+=size;pos+=size
        if(start!==stride)continue
        unfilter(current,last,channels,now,v,deadline)
        if(y===Math.floor(dest*height/h)){
          const row=new Bound(max,deadline,now)
          let x:number=ZERO
          for(;x<w&&row.take();x++){
            const a=ONE+Math.floor(x*width/w)*channels,b=(dest*w+x)*RGBA
            out[b]=current[a]!;out[b+ONE]=current[a+ONE]!;out[b+TWO]=current[a+TWO]!
            out[b+RGB]=channels===RGBA?current[a+RGB]!:MAX_CHANNEL
          }
          if(x!==w)throw Error('PNG row limit')
          dest++
        }
        y++;start=ZERO
        const tmp=last;last=current;current=tmp
      }
      if(pos!==value.length)throw Error('PNG slice')
    }
    throw Error('PNG budget')
  }finally{await stream.cancel()}
}
