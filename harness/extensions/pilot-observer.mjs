// Synthetic second presenter shares the overlay, not the editor's tool selection.
// Same input events, including timing and work on the base document, in both arms.
export async function observe({pilot,on}){
 const t=globalThis.__atlasTest,v=t.object
 const [{Pilots},{PluginSettings},{bundles}]=await Promise.all([import('/L5/pilots.js'),import('/L5/plugin-settings.js'),import('/catalog.mjs')])
 const list=bundles.filter(x=>pilot==='trio'||x.meta.entry===pilot||pilot==='focus'&&x.meta.widgetType==='timer')
 if(!list.length)throw Error('Unknown pilot')
 // PDF and Board park the Canvas. Keep the presenter controls in their own visible host.
 const root=v.root.style.display==='none'?document.createElement('section'):v.root
 if(root!==v.root){
  root.className='studio'
  root.style.cssText=v.root.style.cssText
  Object.assign(root.style,{position:'fixed',inset:'0',display:'block',zIndex:'1',pointerEvents:'none',background:'transparent'})
  document.body.append(root);v.scope.own(()=>root.remove())
 }
 const presentation={...v,root,tools:Object.create(v.tools)}
 const unit=new Pilots(presentation,new PluginSettings(),list,()=>performance.now(),'replay')
 if(on)for(const item of list)await unit.enable(item.meta.id)
 const meter=root.querySelector('.focus-meter')
 const widget=root.querySelector('.study-card iframe')
 const start=meter?.querySelector('span').getAnimations()[0]?.currentTime
 const calls=unit.calls,overlay=root.querySelector('[data-action-id=laserButton]')
 const mask=root.querySelector('[data-action-id=tapeButton]')
 // Admission only. No style or bounds reads during the timed replay.
 const bounds={}
 if(root!==v.root){
  const layers={presenter:root}
  if(on&&pilot==='trio')Object.assign(layers,{hud:meter,widget,laser:root.querySelector('.presentation-laser')})
  for(const [id,node] of Object.entries(layers)){
   const rect=node?.getBoundingClientRect()
   if(!rect||!node.checkVisibility({opacityProperty:true,visibilityProperty:true})||
      !(rect.width>0&&rect.height>0&&rect.right>0&&rect.bottom>0&&rect.left<innerWidth&&rect.top<innerHeight)||
      !getComputedStyle(node).getPropertyValue('--target'))throw Error('Invalid presenter geometry: '+id)
   bounds[id]=rect.toJSON()
  }
 }
 const tapeIds=[]
 const write=v.writer.record
 v.writer.record=function(...args){
  const id=write.apply(this,args)
  if(args[0]==='extension'){
   if(tapeIds.length>=40000)throw Error('WAL observation full')
   tapeIds.push(id)
  }
  return id
 }
 const trio=pilot==='trio'
 if(overlay&&!trio)overlay.click()
 if(mask&&!trio)mask.click()
 let laserStrokes=0,tapeStrokes=0
 const laserTimes=[],tapeTimes=[]
 const controller=new AbortController()
 const times=new Float64Array(40000)
 let n=0,strokes=0,inputs=0,completed=0,rpcHot=0,ink=0
 function mirror(e){
  if(e.pointerType!=='pen'||!e.target.matches('.lui-ink,.atlas-pdf-ink'))return
  if(e.type==='pointerdown')strokes++
  // Deterministically alternate enabled-idle and presented strokes.
  if(!trio&&strokes%2===0)return
  inputs++
  const pre=unit.calls,start=performance.now()
  const isLaser=trio?strokes%2===1:pilot==='laser'
  if(trio&&on&&e.type==='pointerdown')(isLaser?overlay:mask).click()
  const route=presentation.tools.route
  if(route){
   if(e.type==='pointerdown')route.begin(e)
   else if(e.type==='pointerup'){route.finish(e);completed++;if(isLaser)laserStrokes++;else tapeStrokes++}
   else if(e.type==='pointercancel')route.cancel()
   else route.move(e)
  }
  if(n===times.length)throw Error('Pilot trace full')
  times[n++]=performance.now()-start
  if(trio)(isLaser?laserTimes:tapeTimes).push(times[n-1])
  rpcHot+=unit.calls-pre
 }
 for(const phase of ['pointerdown','pointermove','pointercancel','pointerup'])document.addEventListener(phase,mirror,{capture:true,signal:controller.signal})
 const present=v.surfaces.motion
 v.surfaces.motion=function(rate){ink++;return present.call(this,rate)}
 const canvas=root.querySelector('.presentation-laser')
 t.pilot=closed=>{
  if(!closed){
   controller.abort()
   return {pilot,on,bounds,version:1,activationCalls:calls,totalCalls:unit.calls,grants:list.map(x=>({id:x.meta.id,digest:x.meta.digest,grants:on?x.meta.capabilities:[]})),
    laserStrokes,tapeStrokes,laserTimes,tapeTimes,timer:!!meter,widgets:unit.widgetCount,elapsed:meter?meter.querySelector('span').getAnimations()[0].currentTime-start:null,
    tapeIds,covers:v.covers.count,mask:!!mask,overlays:!!canvas,slots:unit.zones,live:unit.size,strokes,inputs,completed,rpcHot,frames:ink,triggerMs:[...times.slice(0,n)]}
  }
  return {host:root!==v.root&&root.isConnected,widgets:unit.widgetCount,hud:!!meter?.isConnected,widget:!!widget?.isConnected,live:unit.size,zones:unit.zones,canvas:!!canvas?.isConnected,route:!!presentation.tools.route}
 }
}
