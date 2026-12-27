import {getDocument,GlobalWorkerOptions} from './pdf-engine.mjs'
GlobalWorkerOptions.workerSrc='/pdf.worker.mjs'
export function openPdf(data){
  return getDocument({data,isEvalSupported:false,disableAutoFetch:true,disableStream:true,useSystemFonts:true}).promise
}
export function encoder(){return import('./pdf-export.mjs')}
