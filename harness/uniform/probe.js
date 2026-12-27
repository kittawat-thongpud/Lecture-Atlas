// Injected by Playwright into an isolated test context. All times are relative, in Ã‚Âµs.
export async function replay({key,measureUs,clock}){
  if(!crossOriginIsolated)throw Error('COOP missing')
  let resolution=Infinity,prev=performance.now()
  for(let i=0;i<10000;i++){
    const at=performance.now()
    if(at>prev)resolution=Math.min(resolution,at-prev)
    prev=at
  }
  if(!(resolution>0 && resolution<0.1))throw Error('Clock resolution')
  const get=async p=>(await fetch('/fixture/'+p)).json()
  const manifest=await get(key+'.json'),events=await get(manifest.events),protocol=await get('protocol.json')
  const app=globalThis.__atlasTest
  const tools=['pen','fountain','pencil','brush','marker']
  const q=s=>document.querySelector(s)
  const frames=[],heapMiB=[],plan=[],arrivals=[],issues=[],peer=new Set()
  const tick=()=>new Promise(r=>requestAnimationFrame(r))
  const label=()=>app?app.view():q('#lecture-app-ui').dataset.activeScreen
  const type=manifest.id
  const wheel=(el,x,y,ctrlKey=false)=>el?.dispatchEvent(new WheelEvent('wheel',{deltaX:x,deltaY:y,ctrlKey,clientX:600,clientY:340,bubbles:true,cancelable:true}))
  const draw=(pt,phase,tool)=>{
    const pdf=type==='T3'
    const target=q(pdf?'.atlas-pdf-ink':'.lui-ink')
    if(!target?.offsetWidth){ if(issues.length<8)issues.push([label(),phase]);return false }
    if(phase==='down'){
      if(pdf){
        const sel=q('select[aria-label="PDF tool"]')
        if(sel){sel.value=tool===4?'Highlighter':'Pen';sel.dispatchEvent(new Event('change'))}
      }else{
        const b=q('[data-tool="'+tools[tool]+'"]')
        if(b && b.getAttribute('aria-pressed')!=='true')b.click()
      }
    }
    const rect=target.getBoundingClientRect()
    const evt=new PointerEvent('pointer'+phase,{bubbles:true,cancelable:true,pointerId:1,isPrimary:true,pointerType:'pen',
      button:phase==='move'?-1:0,buttons:phase==='up'?0:1,pressure:pt[2]/65535,tiltX:pt[3]/1000,
      clientX:rect.left+pt[0]/1024/1920*rect.width,clientY:rect.top+pt[1]/1024/1080*rect.height})
    target.dispatchEvent(evt)
    return true
  }
  for(const [when,op,data,times] of events){
    if(op==='ink'){
      const [tool,pts]=data
      pts.forEach((pt,i)=>plan.push([times[i],op,[pt,i===0?'down':i===pts.length-1?'up':'move',tool]]))
    }else if(op==='camera'){
      for(let j=1;j<protocol.camera.length;j++){
        const a=protocol.camera[j-1],b=protocol.camera[j]
        for(let k=0;k<120;k++)plan.push([when+a[0]*1000+Math.round(k*2000000/120),op,[(b[1]-a[1])/120,(b[2]-a[2])/120,-Math.log(b[3]/a[3])/.008/120]])
      }
    }else plan.push([when,op,data])
  }
  plan.sort((a,b)=>a[0]-b[0])
  const calibration=[]
  for(let i=0;i<481;i++)calibration.push(await tick())
  const period=calibration.slice(1).map((x,i)=>x-calibration[i]).sort((a,b)=>a-b)[239]
  const intervals=calibration.slice(1).map((x,i)=>x-calibration[i])
  // Monitor class from median timestamp intervals. Preserve all wall-clock callback samples.
  const calibrationSlots=intervals.filter(dt=>Math.abs(dt-period)<.1*period); const observedHz=1000*calibrationSlots.length/calibrationSlots.reduce((a,b)=>a+b,0),hz=clock.nominalHz
  const actions=[]
  let n=0,commits=0,thumbs=0,undo=0,duplicates=0,pageSteps=0
  const pending=[]
  function preview(id,version){
    const idKey='atlas-bench/'+id
    if(app)return app.preview(id,version)
    lecturePreviews.schedule(idKey,()=>lecturePreviews.copy(idKey,version,()=>{
      const dest=document.createElement('canvas');dest.width=128;dest.height=72
      dest.getContext('2d').drawImage(q('.lui-ink'),0,0,128,72)
      return dest.toDataURL()
    }))
  }
  const send=i=>pending.push(new Promise(ok=>setTimeout(()=>{if(peer.has(i))duplicates++;peer.add(i);ok()},150)))
  const now=()=>Math.round((performance.now()-start)*1000)
  const start=performance.now()
  const stops=measureUs||manifest.activeUs
  for(let count=0;count<30000;count++){
    await tick()
    const current=now()
    frames.push([current,hz,1,!document.hidden])
    if(performance.memory && count%30===0)heapMiB.push(performance.memory.usedJSHeapSize/1048576)
    const until=Math.min(current,stops-1)
    for(let batch=0;n<plan.length&&plan[n][0]<=until&&batch<240;batch++){
      const [when,op,d]=plan[n++]
      const stamp=now()
      if(op==='ink'){
        const at=now(),ok=draw(...d)
        arrivals.push([when,at,now(),ok])
        if(d[1]==='up'&&ok){
          commits++
          if(type==='T5'){
            preview('live',commits)
            pending.push(app?app.catalog():lectureMiniApps.catalog())
            send(commits)
            if(commits%10===0)send(commits)
          }
        }
      }else if(op==='camera'){
        const host=q(type==='T4'?'.lb-viewport':type==='T3'?'.lm-pdf':'.lui-surface')
        wheel(host,d[0],d[1]);if(d[2])wheel(host,0,d[2],true)
      }else if(op==='erase'){
        q('[data-tool="erase"][aria-pressed="false"]')?.click()
        const el=q('.lui-ink')
        for(let j=0;j<12;j++)el.dispatchEvent(new PointerEvent('pointer'+(j===0?'down':j===11?'up':'move'),{bubbles:true,pointerId:1,isPrimary:true,pointerType:'pen',button:j===0||j===11?0:-1,buttons:j===11?0:1,clientX:30+j*100,clientY:150+j*43}))
      }else if(op==='undo'){
        document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',code:'KeyZ',ctrlKey:true,bubbles:true}));undo++
      }else if(op==='page'){
        pageSteps++
        if(app)await app.page(d);else if(when<20000000){
          if(d>1)q('.lm-pager button:last-child')?.click()
        }else await lectureMiniApps.open('pdf','pdf','library',{page:d})
      }else if(app&&(op==='enter'||op==='board'||op==='back'))await app.route(op,d)
      else if(op==='enter')await lectureWorkspace.documents.open(d===0?{kind:'canvas',id:'book/1'}:{kind:'html',id:'html'},'map')
      else if(op==='back'||op==='board')lectureBoard.open(op==='back'?'board':d)
      else if(op==='thumbnails'){for(let i=0;i<d;i++)preview('tile'+i,when);thumbs+=d}
      if(type==='T1'&&(op==='erase'||op==='undo'))actions.push([op,when,stamp,now()])
    }
    if(current>=stops && n===plan.length)break
    if(current>stops+420000000)throw Error('Drain timeout')
  }
  if(n!==plan.length)throw Error('Replay backlog not drained')
  await tick()
  frames.push([now(),hz,1,!document.hidden])
  const elapsedUs=now()
  await Promise.all(pending)
  return {protocolId:clock.protocolId,observedHz,actions,resolution,crossOriginIsolated,frames,arrivals,heapMiB,distributions:{},elapsedUs,drainUs:Math.max(0,elapsedUs-stops),issues,commits,thumbs,duplicates,peers:peer.size,undo,pageSteps,
    planCount:plan.length,dispatched:n,hz,period,calibration:calibration.map(v=>v-calibration[0]),view:label(),actualLastPdfPage:q('.lm-pager span')?.textContent??null}
}

