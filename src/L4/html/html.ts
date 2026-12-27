import {type Values,ZERO} from '../../L1/generated/registry.js'
export interface HtmlLease {active:boolean;network:boolean;signal:AbortSignal}
export class HtmlModule {
  private session:HTMLIFrameElement|undefined
  private remove:(()=>void)|undefined
  constructor(private readonly doc:Document,private readonly v:Values){}
  poster(source:string){
    const element=this.doc.createElement('pre')
    element.textContent=source.slice(ZERO,this.v['runtime.limits.maxPatchEntries'])
    return element
  }
  open(source:string,lease:HtmlLease){
    this.close()
    if(lease.signal.aborted||!lease.active||new TextEncoder().encode(source).length>this.v['documents.html.maxSourceBytes'])throw Error('HTML lease')
    const frame=this.doc.createElement('iframe')
    frame.title='HTML preview'
    frame.referrerPolicy='no-referrer'
    frame.setAttribute('sandbox','allow-scripts')
    frame.setAttribute('allow',"camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'")
    const network=lease.network?'https:':''
    const policy="default-src 'none'; base-uri 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; worker-src 'none'; script-src 'unsafe-inline' "+network+"; style-src 'unsafe-inline' "+network+"; img-src data: blob: "+network+"; connect-src "+(network||"'none'")
    frame.srcdoc='<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'">'+source
    const revoke=()=>this.close()
    lease.signal.addEventListener('abort',revoke,{once:true})
    this.remove=()=>lease.signal.removeEventListener('abort',revoke)
    this.session=frame
    return frame
  }
  close(){
    this.remove?.();this.remove=undefined
    const frame=this.session
    if(frame){frame.remove();frame.removeAttribute('srcdoc');this.session=undefined}
  }
}
