import type {boot} from '../composer.js'
import type {OpenPdf} from '../reader.js'
import type {Bundle} from '../pilots.js'
export interface PdfSheet{
 node:{addAnnot(ref:unknown):void}
 getSize():{width:number;height:number}
 getRotation():{angle:number}
 getCropBox():{x:number;y:number;width:number;height:number}
 drawImage(img:unknown,opts:Record<string,unknown>):void
}
export interface PdfDoc{
 copyPages(src:PdfDoc,indices:number[]):Promise<PdfSheet[]>
 context:{obj(data:unknown):unknown;register(obj:unknown):unknown;flateStream(data:string,props:unknown):unknown}
 addPage(page:PdfSheet|number[]):PdfSheet
 embedPng(bytes:ArrayBuffer):Promise<unknown>
 save():Promise<Uint8Array<ArrayBuffer>>
}
export interface Encoder{PDFDocument:{create():Promise<PdfDoc>;load(data:ArrayBuffer):Promise<PdfDoc>};degrees(n:number):unknown}
export type Studio=Awaited<ReturnType<typeof boot>>['view']
export type Ports={openPdf:OpenPdf;bundles:Bundle[];encoder:()=>Promise<Encoder>}
export type Form=(title:string,body:string,caption:string,ok:()=>Promise<void>)=>void
export type Change=(cb:()=>void)=>Promise<void>
export type Report=(error:unknown)=>void
