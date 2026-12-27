import {ZERO,ONE,HALF,defaults as cfg} from '../../L1/generated/registry.js'
import {RecognitionModule} from '../../L4/recognition/recognition.js'
import {demand} from '../../L1/storage/db.js'
import {transform,choose} from '../../L4/library/catalog.js'
import type {Shape} from '../../L3/edit.js'
import {point} from '../../L3/ink.js'
import type {Studio} from './ports.js'
import {show,modal,cmd,onPanelClose} from './ui.js'
import {asBlob} from './imports.js'
export async function recognize(lang:string,ink:Shape[],v:Studio,page?:HTMLCanvasElement){
 const math=lang==='tex'
 demand(math||lang==='en'||lang==='th'||lang==='ch','Unknown language')
 demand(!math||ink.length,'Write or select an equation first')
 const make=(name:string)=>({reserveBytes:cfg['workers.ai.memoryBytes']*HALF,create:()=>new Worker('/models/'+name+'/worker.js')})
 const runner=new RecognitionModule(cfg,{Ink2TeX:make('ink2tex'),PaddleOCR:make('paddleocr')})
 show('Reading handwriting','<p>Running on this device…</p>'+cmd('dismiss','close','Cancel'))
 const off=onPanelClose(()=>runner.close())
 try{
  const paths=transform(ink,s=>{
   const indexes=Array.from({length:s.source.count},(_,i)=>i)
   return transform(choose(indexes,i=>!choose(s.cuts,c=>c[ZERO]<=i&&c[ONE]>=i).length),i=>point(s.source,i))
  })
  const bytes=ink.length?new TextEncoder().encode(JSON.stringify(paths)).buffer:await (await asBlob(page??v.covers.exportPage())).arrayBuffer()
  if(!modal().open)return ''
  const text=await runner.infer(math?'Ink2TeX':'PaddleOCR',bytes,lang==='th'||lang==='ch'?lang:'en')
  demand(!math||!/^([.?,])\1+$/.test(text.trim()),'Unclear equation. Select more handwriting or type the equation.')
  demand(text.trim(),'No text found. Try selecting a smaller area.')
  return modal().open?text:''
 }catch(e){if(modal().open)throw e;return ''}
 finally{off();runner.close();modal().close()}
}
