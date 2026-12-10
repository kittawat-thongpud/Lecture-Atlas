(() => {
  'use strict';
  const limit = 1500;
  const words = new Intl.Segmenter(undefined, { granularity:'word' });
  const graphemes = new Intl.Segmenter();
  const blockTags = new Set(['DIV', 'P']);

  function runs(text, bold, ranges = []) {
    if (!text) return [];
    const parts = [];
    let cursor = 0;
    for (const range of ranges) {
      if (!Number.isInteger(range?.start) || !Number.isInteger(range.end)
        || range.start < cursor || range.end <= range.start || range.end > text.length
        || typeof range.bold !== 'boolean') continue;
      if (range.start > cursor) parts.push({ text:text.slice(cursor, range.start), bold });
      parts.push({ text:text.slice(range.start, range.end), bold:range.bold });
      cursor = range.end;
    }
    if (cursor < text.length) parts.push({ text:text.slice(cursor), bold });
    return parts;
  }

  function read(root, baseBold) {
    let text = '';
    const boldRanges = [];
    const add = (value, bold) => {
      const start = text.length;
      text += value;
      if (!value || bold === baseBold) return;
      const last = boldRanges.at(-1);
      if (last?.end === start && last.bold === bold) last.end = text.length;
      else boldRanges.push({ start, end:text.length, bold });
    };
    function visit(parent, bold) {
      let previousBlock = false;
      for (const [index, node] of Array.from(parent.childNodes).entries()) {
        if (node.nodeType === Node.TEXT_NODE) {
          if (previousBlock) add('\n',bold);
          add(node.data,bold);
          previousBlock = false;
          continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.tagName === 'BR') {
          if (node.nextSibling) add('\n',bold);
          continue;
        }
        const block = blockTags.has(node.tagName);
        if ((block || previousBlock) && index) add('\n',bold);
        const value = node.dataset.textBold;
        visit(node,value === undefined ? bold : value === 'true');
        previousBlock = block;
      }
    }
    visit(root,baseBold);
    return { text, boldRanges };
  }

  function selection(root, bold) {
    const selected = root.ownerDocument.getSelection();
    if (!selected?.rangeCount) return null;
    const range = selected.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
    const prefix = root.ownerDocument.createRange();
    prefix.selectNodeContents(root);
    const offset = (node,index) => {
      prefix.setEnd(node,index);
      return read(prefix.cloneContents(),bold).text.length;
    };
    return [offset(range.startContainer,range.startOffset),offset(range.endContainer,range.endOffset)];
  }

  function select(root, start, end = start) {
    const document = root.ownerDocument;
    const walker = document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let position = 0, anchor, focus;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = position + node.length;
      if (!anchor && next >= start) anchor = [node,Math.max(0,start-position)];
      if (next >= end) { focus = [node,Math.max(0,end-position)]; break; }
      position = next;
    }
    if (anchor && focus) { range.setStart(...anchor); range.setEnd(...focus); }
    else { range.selectNodeContents(root); range.collapse(false); }
    document.getSelection().removeAllRanges();
    document.getSelection().addRange(range);
  }

  function write(root, text, bold, ranges) {
    root.replaceChildren(...runs(text,bold,ranges).map(part => {
      if (part.bold === bold) return root.ownerDocument.createTextNode(part.text);
      const span = root.ownerDocument.createElement('span');
      span.dataset.textBold = String(part.bold);
      span.textContent = part.text;
      return span;
    }));
  }

  function withBold(text, format, start, end, value) {
    const original = format.boldRanges || [];
    const ranges = [];
    let offset = 0;
    const add = (from,to,bold) => {
      if (to <= from || bold === format.bold) return;
      const last = ranges.at(-1);
      if (last?.end === from && last.bold === bold) last.end = to;
      else ranges.push({start:from,end:to,bold});
    };
    for (const part of runs(text,format.bold,original)) {
      const next = offset + part.text.length;
      add(offset,Math.min(start,next),part.bold);
      add(Math.max(offset,start),Math.min(next,end),value);
      add(Math.max(end,offset),next,part.bold);
      offset = next;
    }
    return ranges;
  }

  function coversBold(format, start, end) {
    if (start === end) return format.bold;
    let offset = 0;
    for (const part of runs(format.text,format.bold,format.boldRanges)) {
      const next = offset + part.text.length;
      if (next > start && offset < end && !part.bold) return false;
      offset = next;
    }
    return true;
  }

  function layout(text, style, width, measure) {
    const weights = new Array(text.length);
    let position = 0;
    for (const part of runs(text,style.bold,style.boldRanges)) {
      weights.fill(part.bold,position,position + part.text.length);
      position += part.text.length;
    }
    const lines = [];
    let line = [];
    const append = (pieces) => {
      for (const piece of pieces) {
        const last = line.at(-1);
        if (last?.bold === piece.bold) last.text += piece.text;
        else line.push({...piece});
      }
    };
    const lineWidth = pieces => pieces.reduce((sum,piece) => sum + measure(piece),0);
    const parts = (segment, offset) => {
      const pieces = [];
      for (const {segment:character,index} of graphemes.segment(segment)) {
        const bold = weights[offset + index] ?? style.bold;
        const value = character === '\t' ? '    ' : character;
        const last = pieces.at(-1);
        if (last?.bold === bold) last.text += value;
        else pieces.push({text:value,bold});
      }
      return pieces;
    };
    const finishLine = () => {
      while (line.length && !line.at(-1).text.trim()) line.pop();
      if (line.length) line.at(-1).text = line.at(-1).text.trimEnd();
      lines.push(line);
      line = [];
    };
    let start = 0;
    for (const paragraph of text.split('\n')) {
      for (const {segment,index} of words.segment(paragraph)) {
        const chunks = parts(segment,start + index);
        if (line.length && lineWidth(line) + lineWidth(chunks) > width) {
          finishLine();
          if (!segment.trim()) continue;
        }
        if (lineWidth(chunks) <= width) append(chunks);
        else {
          for (const {segment:character,index:at} of graphemes.segment(segment)) {
            const glyph = parts(character,start + index + at);
            if (line.length && lineWidth(line) + lineWidth(glyph) > width) finishLine();
            append(glyph);
          }
        }
      }
      finishLine();
      start += paragraph.length + 1;
    }
    return lines;
  }

  window.lectureCanvasText = { limit, read, write, selection, select, withBold, coversBold, layout };
})();
