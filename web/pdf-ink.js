(() => {
  'use strict';
  const tools = {
    Pen:{color:[0.16,0.19,0.48],width:2,opacity:1},
    Highlighter:{color:[1,0.77,0.06],width:13,opacity:0.38}
  };
  function paint(ctx,viewport,strokes) {
    ctx.save();
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const stroke of strokes) {
      const style = tools[stroke.tool];
      if (!style || !stroke.points.length) continue;
      ctx.globalAlpha = style.opacity;
      ctx.strokeStyle = 'rgb(' + style.color.map(v => Math.round(v*255)).join(',') + ')';
      ctx.lineWidth = viewport.scale * style.width;
      ctx.beginPath();
      stroke.points.forEach(([x,y],i) => {
        const p = viewport.convertToViewportPoint(x,y);
        if (!i) ctx.moveTo(...p);
        ctx.lineTo(...p);
      });
      ctx.stroke();
    }
    ctx.restore();
  }
  function editor(sheet,bar,commit) {
    const layer = document.createElement('canvas');
    layer.className = 'atlas-pdf-ink';
    sheet.append(layer);
    const select = document.createElement('select');
    select.setAttribute('aria-label','PDF tool');
    for (const name of ['Read',...Object.keys(tools),'Eraser']) select.add(new Option(name,name));
    bar.append(select);
    const committed = document.createElement('canvas');
    let viewport, strokes = [], draft, pointer, frame;
    function reset() {
      if (pointer !== undefined && layer.hasPointerCapture(pointer)) layer.releasePointerCapture(pointer);
      pointer = draft = undefined;
      cancelAnimationFrame(frame);
    }
    function draw() {
      const ctx = layer.getContext('2d');
      ctx.clearRect(0,0,layer.width,layer.height);
      if (viewport) {
        ctx.drawImage(committed,0,0);
        if(draft) paint(ctx,viewport,[draft]);
      }
    }
    select.onchange = () => { reset(); draw(); layer.classList.toggle('inking',select.value !== 'Read'); };
    function sample(e) {
      const rect = layer.getBoundingClientRect();
      draft.points.push(viewport.convertToPdfPoint((e.clientX-rect.left)*viewport.width/rect.width,(e.clientY-rect.top)*viewport.height/rect.height));
    }
    function eraseAt(e) {
      const rect=layer.getBoundingClientRect();
      const point=viewport.convertToPdfPoint((e.clientX-rect.left)*viewport.width/rect.width,(e.clientY-rect.top)*viewport.height/rect.height);
      const touchRadius=8*viewport.width/rect.width/viewport.scale;
      function touches(stroke) {
        const radius=touchRadius+tools[stroke.tool].width/2;
        return stroke.points.some(([x,y],i) => {
          const [x0,y0]=stroke.points[Math.max(0,i-1)], dx=x-x0,dy=y-y0;
          const t=Math.max(0,Math.min(1,((point[0]-x0)*dx+(point[1]-y0)*dy)/(dx*dx+dy*dy || 1)));
          return Math.hypot(point[0]-x0-t*dx,point[1]-y0-t*dy)<=radius;
        });
      }
      const hit=strokes.findLast(touches);
      if(!hit)return;
      strokes=commit(null,hit.id);
      const ctx=committed.getContext('2d');ctx.clearRect(0,0,committed.width,committed.height);paint(ctx,viewport,strokes);draw();
    }
    layer.onpointerdown = e => {
      if (viewport && pointer===undefined && e.button===0 && select.value==='Eraser') {
        e.preventDefault();pointer=e.pointerId;layer.setPointerCapture(pointer);eraseAt(e);return;
      }
      if (!viewport || pointer !== undefined || e.button !== 0 || !tools[select.value]) return;
      e.preventDefault();
      pointer = e.pointerId; layer.setPointerCapture(pointer);
      draft = {id:crypto.randomUUID(),tool:select.value,points:[]};
      sample(e); draw();
    };
    layer.onpointermove = e => {
      if (pointer !== e.pointerId) return;
      if(select.value==='Eraser'){eraseAt(e);return;}
      const events = e.getCoalescedEvents?.();
      for (const point of events?.length ? events : [e]) sample(point);
      cancelAnimationFrame(frame); frame = requestAnimationFrame(draw);
    };
    layer.onpointerup = e => {
      if (pointer !== e.pointerId) return;
      if(select.value==='Eraser'){reset();return;}
      sample(e);
      strokes = commit(draft); paint(committed.getContext('2d'),viewport,[draft]); reset(); draw();
    };
    layer.onpointercancel = () => { reset(); draw(); };
    return {
      reset() { reset(); viewport = null; draw(); },
      page(natural,saved) {
        reset();
        const base = sheet.querySelector('canvas');
        viewport = natural.clone({scale:base.width/natural.width});
        committed.width = layer.width = base.width; committed.height = layer.height = base.height;
        strokes = saved; paint(committed.getContext('2d'),viewport,strokes); draw();
      }
    };
  }
  async function exportFile(original,ink = {}) {
    if (!Object.values(ink).some(page => page.length)) return original.slice(0,original.size,'application/pdf');
    const {PDFDocument} = await window.lectureOutput.loadPdfWriter();
    const pdf = await PDFDocument.load(await original.arrayBuffer()), ctx = pdf.context;
    for (const [n,strokes] of Object.entries(ink)) {
      const page = pdf.getPages()[Number(n)-1];
      if (!page) continue;
      for (const stroke of strokes) {
        const style = tools[stroke.tool], points = stroke.points;
        if (!style || !points.length) continue;
        const rect = [Infinity,Infinity,-Infinity,-Infinity];
        for (const [x,y] of points) {
          rect[0]=Math.min(rect[0],x-style.width); rect[1]=Math.min(rect[1],y-style.width);
          rect[2]=Math.max(rect[2],x+style.width); rect[3]=Math.max(rect[3],y+style.width);
        }
        const commands = ['q /GS gs',style.color.join(' ')+' RG',style.width+' w 1 J 1 j'];
        points.forEach(([x,y],i) => commands.push(x.toFixed(3)+' '+y.toFixed(3)+(i?' l':' m')));
        commands.push('S Q');
        const stream = ctx.flateStream(commands.join('\n'),{Type:'XObject',Subtype:'Form',BBox:rect,
          Resources:{ExtGState:{GS:{Type:'ExtGState',CA:style.opacity}}}});
        const annotation = ctx.obj({Type:'Annot',Subtype:'Ink',Rect:rect,InkList:[points.flat()],C:style.color,CA:style.opacity,
          BS:{W:style.width},F:4,AP:{N:ctx.register(stream)}});
        page.node.addAnnot(ctx.register(annotation));
      }
    }
    return new Blob([await pdf.save()],{type:'application/pdf'});
  }
  window.lecturePdfInk = {editor,paint,exportFile};
})();
