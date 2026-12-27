// Executed inside a new, private Playwright browser context on loopback.
export async function seed(key) {
  const json = name => fetch('/fixture/'+name).then(r=>r.json())
  const bytes=async name=> (await fetch('/fixture/'+name)).blob()
  const url=async name=>{const b=await bytes(name);return new Promise(ok=>{const r=new FileReader();r.onload=()=>ok(r.result);r.readAsDataURL(b)})}
  await lectureCanvas.ready
  if((await lectureMiniApps.catalog()).length || lectureBoard.catalog().length || (await lectureCanvasStorage.read())?.notebooks?.length)throw Error('Only isolated empty test profile allowed')
  if(key==='empty')return {}
  const workload=key.startsWith('T'), board=key.startsWith('T4')||key==='board',pdf=key.startsWith('T3')
  const meta=workload?await json(key+'.json'):{files:{}}, content=workload?await json(meta.content):{}
  const palette=(await json('protocol.json')).palette
  const tools=['pen','fountain','pencil','brush','marker']
  const ink=[], media=[]
  const data={notebooks:[{id:'book',name:'Lab',selected:1,groups:[{boards:[1]}],details:{1:{name:'Atlas',paper:'blank'}}}],ink:[['book/1',ink]],media}
  const box=(j)=>{const x=(j%8)*470+80,y=Math.floor(j/8)*310+65;return [x,y,128,x+420,y+240,128]}
  const image=async (name,n)=>{
    const asset='gif-a'+n,src=await url(name)
    media.push([asset,src])
    const x=n%3*1060+210,y=Math.floor(n/3)*960+160
    return {tool:'pen',object:'image',asset,color:'Graphite',opacity:100,width:1,points:[x,y,128,x+720,y+820,128]}
  }
  if(meta.files['dense.json']){
    const strokes=await json('dense.json')
    for(const [tool,pts] of strokes){
      const points=[]
      for(const [x,y,p] of pts)points.push(x*4/1920,y*4/1080,Math.round(p/257))
      const s={tool:tools[tool],color:palette[tool],opacity:tool===4?32:100,width:[2,5,2,8,12][tool],points}
      if(tool===1||tool===4)s.angle=45
      if(tool===2)s.tiltSamples=pts.map(p=>Math.round(Math.abs(p[3])/900))
      ink.push(s)
    }
  }
  if(meta.id==='T2'){
    for(let i=5;i>=0;i--)ink.splice(content.gifAfter[i],0,await image('motion'+i+'.gif',i))
    for(let i=0;i<4;i++)ink.push(await image('image'+i+'.png',i+6))
    content.equations.forEach((source,i)=>ink.push({object:'equation',source,tool:'pen',width:1,color:'Graphite',opacity:100,points:box(i)}))
    content.text.forEach((text,i)=>ink.push({object:'text',text,fontSize:22,tool:'pen',width:1,color:'Graphite',opacity:100,points:box(i+32)}))
  }
  if(key==='media'){ink.push(await image('image0.png',0),await image('motion0.gif',1))}
  if(key==='multi-page')data.notebooks[0].details[1].extraPages=[{id:'second',paper:'blank'},{id:'third',paper:'blank'}]
  const docs=[],storeFiles=[]
  if(pdf||board){
    const doc={id:'pdf',kind:'pdf',title:'Slides',tags:[],page:1,pages:320,ink:{}}
    if(pdf){
      const items=await json('annotations.json')
      for(let i=0;i<320;i++)doc.ink[i+1]=items.slice(i*64,i*64+64).map(([tool,pts],j)=>({
        id:'s'+i+'-'+j,tool:tool===4?'Highlighter':'Pen',points:pts.map(([x,y])=>[612*x/1920/1024,792*(1-y/1080/1024)])}))
    }
    docs.push(doc);storeFiles.push(['pdf',await bytes('slides.pdf')])
  }
  for(const kind of ['note','html'])docs.push({kind,id:kind,title:kind+' สวัสดี 中文',tags:['Atlas'],body:kind==='note'?'สวัสดี 中文':'<h1>Atlas</h1><input type="range">'})
  if(board){
    const map=(id,nodes,links)=>localStorage.setItem('lecture-mind-map-v1/'+id,JSON.stringify({id,nodes,links,tags:[],title:id,createdAt:1,updatedAt:1}))
    const cards=content.cards||[[0,'canvas',20,30],[1,'note',300,30]]
    const nodes=cards.map(([id,kind,x,y])=>({kind,id:'n'+id,x,y,ref:kind==='canvas'?'book/1':kind,width:230,height:150}))
    ink.push(await image('motion1.gif',1))
    const gif=await url('motion0.gif')
    const still=await lectureMotion.importGif(await (await fetch(gif)).blob())
    await lectureMotion.saveBoardGif('gif-b0',gif,still.image);still.image.close()
    nodes.push({kind:'gif',id:'direct',ref:'gif-b0',x:10,y:380,width:144,height:105,title:'Direct'})
    map('board',nodes,(content.links||[[0,1]]).map(row=>row.map(i=>'n'+i)))
    map('child',nodes.slice(0,3),[]);map('leaf',nodes.slice(0,1),[])
  }
  await lectureCanvasStorage.write(JSON.stringify(data))
  const db=await new Promise((ok,no)=>{const r=indexedDB.open('lecture-mini-library',2);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
  await new Promise((ok,no)=>{
    const tx=db.transaction(['files','catalog','documents'],'readwrite')
    tx.oncomplete=ok;tx.onabort=()=>no(tx.error)
    for(const record of docs){
      record.createdAt=1;record.updatedAt=1
      tx.objectStore('documents').put(record)
      const {ink, ...card}=record
      tx.objectStore('catalog').put(card)
      if(record.body)tx.objectStore('files').put(record.body,'text-preview/'+record.id)
    }
    for(const [id,blob] of storeFiles)tx.objectStore('files').put(blob,id)
  }); db.close()
  if(key==='folders'){
    const f=await lectureGroups.create('Lectures')
    const sub=await lectureGroups.create('Labs','library',f)
    await lectureGroups.assign('note','note',sub)
  }
  if(key==='trash')await lectureGroups.moveToTrash({id:'note',title:'Synthetic trash',kind:'note'})
  const restored=await lectureCanvasStorage.read()
  return {canvasRecords:restored.ink[0][1].length,media:media.length,pdfAnnotations:pdf?Object.keys(docs[0].ink).length*64:0,
    cards:board?JSON.parse(localStorage.getItem('lecture-mind-map-v1/board')).nodes.length:0,links:board?JSON.parse(localStorage.getItem('lecture-mind-map-v1/board')).links.length:0}
}
export async function exportAtlas(){
  const local=Object.keys(localStorage).filter(k=>k==='lecture-board-library-v1'||k.startsWith('lecture-mind-map-v1/')).map(k=>[k,localStorage.getItem(k)])
  const worker=new Worker('library-archive-worker.js')
  try{
    const b=await new Promise((ok,no)=>{
      worker.onmessage=({data})=>data.error?no(Error(data.error)):ok(data.result)
      worker.onerror=e=>no(Error(e.message))
      worker.postMessage({action:'export',profile:'',local})
    })
    return new Promise(ok=>{const r=new FileReader();r.onload=()=>ok(r.result.split(',')[1]);r.readAsDataURL(b)})
  }finally{worker.terminate()}
}

