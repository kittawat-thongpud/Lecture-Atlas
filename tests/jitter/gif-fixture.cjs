// Deterministic, looping two-color GIF89a, with explicit LZW clears for each pixel.
function gif(width = 160, height = 96) {
  const word = n=>[n&255,n>>>8];
  const bytes = [...Buffer.from('GIF89a'),...word(width),...word(height),128,0,0,255,0,0,0,0,255,
    33,255,11,...Buffer.from('NETSCAPE2.0'),3,1,0,0,0];
  for (const color of [0,1]) {
    bytes.push(33,249,4,0,10,0,0,0,44,0,0,0,0,...word(width),...word(height),0,2);
    const packed=[];
    let bits=0,n=0;
    function emit(code) {
      bits |= code<<n; n+=3;
      if (n>=8) {packed.push(bits&255);bits>>>=8;n-=8;}
    }
    for (let i=0;i<width*height;i++) { emit(4); emit(color); }
    emit(5);
    if (n) packed.push(bits);
    for (let i=0;i<packed.length;i+=255) {
      const block=packed.slice(i,i+255);
      bytes.push(block.length,...block);
    }
    bytes.push(0);
  }
  return Buffer.from([...bytes,59]);
}
async function seedGifs({data,count,offscreen}) {
  const state=await lectureCanvasStorage.read();
  const ink=state.ink[0][1];
  const board=JSON.parse(localStorage.getItem('lecture-mind-map-v1/jitter-map'));
  state.media=[];
  const still = await lectureMotion.importGif(await (await fetch(data)).blob());
  for (let i=0;i<count+offscreen;i++) {
    const id='gif-'+crypto.randomUUID();
    const x=300+i%4*900,y=1400+Math.floor(i/4)*1100;
    if(i<count) {
      state.media.push([id,data]);
      ink.push({object:'image',asset:id,tool:'pen',color:'Graphite',width:1,opacity:100,points:[x,y,128,x+500,y+500,128]});
    }
    await lectureMotion.saveBoardGif(id,data,still.image);
    board.nodes.push({kind:'gif',ref:id,id,title:'Animation '+i,width:150,height:115,
      x:i<count ? 8+(i%4)*157 : 30000+i*180,y:210+Math.floor(i%count/4)*130});
  }
  still.image.close();
  localStorage.setItem('lecture-mind-map-v1/jitter-map',JSON.stringify(board));
  await lectureCanvasStorage.write(JSON.stringify(state));
}

async function addGifs(page,count,offscreen=0) {
  await page.evaluate(seedGifs,{data:'data:image/gif;base64,'+gif(320,192).toString('base64'),count,offscreen});
}
module.exports={gif,addGifs};
