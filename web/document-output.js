(() => {
  'use strict';
  const formats = { canvas: ['pdf', 'png'], map: ['html'], pdf: ['pdf'], note: ['txt'], html: ['html'] };
  const mime = { pdf: 'application/pdf', png: 'image/png', html: 'text/html', txt: 'text/plain' };
  const labels = { pdf: 'PDF document', png: 'PNG image · current page', html: 'HTML document', txt: 'Plain text' };
  const chunkSize = 96 * 1024;
  let port, transfer, pdfLibrary, printFrame;
  const dialog = document.querySelector('#document-output');
  const form = dialog.querySelector('form');
  const {format, pages, first, last} = form.elements;
  const submit = form.querySelector('[type=submit]');
  const status = form.querySelector('[role=status]');
  let source, printing, job;

  function asDataURL(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  function fileName(title, ext) {
    const base = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/, '').slice(0, 140) || 'Untitled';
    return base.toLowerCase().endsWith('.' + ext) ? base : base + '.' + ext;
  }
  function escape(text) {
    const el = document.createElement('span');
    el.textContent = text;
    return el.innerHTML;
  }
  function documentHTML(title, body, style = '') {
    return '<!doctype html><html><head><meta charset="utf-8"><title>' + escape(title) +
      '</title><style>*{print-color-adjust:exact;-webkit-print-color-adjust:exact}' + style +
      '</style></head><body>' + body + '</body></html>';
  }
  // Bound peak bitmap memory on tablets while preserving the configured physical paper size.
  const maxRasterEdge = 4096, maxRasterPixels = 12 * 1024 * 1024;
  function rasterScale(width, height, requested = 1) {
    return Math.min(requested, maxRasterEdge / Math.max(width, height), Math.sqrt(maxRasterPixels / (width * height)));
  }
  function paperPoints(size, page) {
    const paperPpi = ['a3','a4','a5','legal','letter'].includes(page?.profile) ? 300 : 96;
    return {width:size.width * 72 / paperPpi, height:size.height * 72 / paperPpi};
  }
  function staticHTML(source, title) {
    const html = new DOMParser().parseFromString(source, 'text/html');
    html.querySelectorAll('script, object, embed, meta[http-equiv="refresh" i]').forEach(node => node.remove());
    html.title = title;
    return '<!doctype html>' + html.documentElement.outerHTML;
  }
  function loadPdfWriter() {
    if (!pdfLibrary) pdfLibrary = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'export/pdf-lib-1.17.1.min.js';
      script.onload = () => resolve(window.PDFLib);
      script.onerror = () => { pdfLibrary = null; script.remove(); reject(Error('Could not load the PDF writer.')); };
      document.head.append(script);
    });
    return pdfLibrary;
  }
  // Only the trusted top-level WebView receives this private native port.
  window.addEventListener('message', event => {
    if (event.source !== null || event.data !== 'lecture-output' || event.ports.length !== 1) return;
    transfer?.reject(Error('The Android export connection was reset.'));
    transfer = null;
    port?.close();
    port = event.ports[0];
    port.onmessage = async ({data}) => {
      const task = transfer;
      if (!task) return;
      try {
        const msg = JSON.parse(data);
        if (msg.id !== task.id) return;
        if (msg.action === 'read') {
          const end = Math.min(task.blob.size, task.offset + chunkSize);
          const dataURL = await asDataURL(task.blob.slice(task.offset, end));
          if (transfer !== task) return;
          task.offset = end;
          port.postMessage(JSON.stringify({id:task.id, action:'chunk', data:dataURL.slice(dataURL.indexOf(',') + 1)}));
        } else {
          transfer = null;
          if (msg.action === 'error') task.reject(Error(msg.message || 'Could not finish the output.'));
          else task.resolve(msg.action);
        }
      } catch (err) {
        if (transfer === task) { transfer = null; port.postMessage(JSON.stringify({id:task.id, action:'cancel'})); task.reject(err); }
      }
    };
  });
  function sendNative(action, name, blob, signal, paper) {
    if (!port || transfer) throw Error('Android output is unavailable. Reopen the document and try again.');
    const id = crypto.randomUUID();
    return new Promise((resolve,reject) => {
      const cancel = () => {
        if (transfer?.id !== id) return;
        transfer = null;
        port.postMessage(JSON.stringify({id, action:'cancel'}));
        reject(new DOMException('Cancelled', 'AbortError'));
      };
      signal.addEventListener('abort', cancel, {once:true});
      const settle = callback => value => { signal.removeEventListener('abort', cancel); callback(value); };
      transfer = {id, blob, offset:0, resolve:settle(resolve), reject:settle(reject)};
      port.postMessage(JSON.stringify({id, action, name, type:blob.type, size:blob.size, paper}));
    });
  }
  function download(blob, name, parent = dialog) {
    const link = document.createElement('a');
    link.download = name;
    const url = URL.createObjectURL(blob);
    link.href = url;
    // The modal owns the user action. Its input gate also applies to programmatic clicks.
    parent.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  async function browserPrint(html, signal) {
    printFrame?.remove();
    const frame = document.createElement('iframe');
    printFrame = frame;
    frame.className = 'lo-print-frame';
    frame.title = 'Print document';
    frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
    const loaded = new Promise((resolve, reject) => {
      frame.onload = resolve;
      signal.addEventListener('abort', () => {
        frame.remove();
        reject(new DOMException('Cancelled', 'AbortError'));
      }, {once:true});
    });
    frame.srcdoc = html;
    document.body.append(frame);
    await loaded;
    signal.throwIfAborted();
    await frame.contentDocument.fonts.ready;
    await Promise.all(Array.from(frame.contentDocument.images, img => img.decode().catch(() => {})));
    signal.throwIfAborted();
    frame.contentWindow.addEventListener('afterprint', () => frame.remove(), {once:true});
    frame.contentWindow.print();
  }
  async function output(doc, ext, range, print, signal) {
    const native = !!port || location.hostname === 'appassets.androidplatform.net';
    let html, blob, pdf, paper;
    const visual = doc.kind === 'canvas' || doc.kind === 'pdf';
    if (print && !visual) html = await doc.printHTML();
    else if (!print && doc.kind === 'pdf') {
      blob = await doc.file();
      if (range.length !== doc.count) {
        const {PDFDocument} = await loadPdfWriter();
        const original = await PDFDocument.load(await blob.arrayBuffer());
        pdf = await PDFDocument.create();
        for (const page of await pdf.copyPages(original, range.map(n => n - 1))) pdf.addPage(page);
      }
    } else if (!print && doc.kind !== 'canvas') blob = await doc.file();
    else {
      if (!print && ext === 'pdf') pdf = await (await loadPdfWriter()).PDFDocument.create();
      const sections = [], sizes = [];
      try {
        for (const n of range) {
          signal.throwIfAborted();
          status.textContent = 'Preparing page ' + n + ' of ' + doc.count + '…';
          const image = await doc.page(n);
          if (!paper) paper = [image.width, image.height];
          if (print) {
            const id = 'sheet' + n;
            sizes.push('@page ' + id + '{size:' + image.width + 'pt ' + image.height + 'pt;margin:0}.' + id + '{page:' + id + '}');
            sections.push('<section class="' + id + '"><img alt="" src="' + await asDataURL(image.blob) + '"></section>');
          } else if (pdf) {
            const page = pdf.addPage([image.width, image.height]);
            page.drawImage(await pdf.embedPng(await image.blob.arrayBuffer()), {x:0,y:0,width:image.width,height:image.height});
          } else blob = image.blob;
        }
      } finally { await doc.release?.(); }
      if (print) html = documentHTML(doc.title, sections.join(''), sizes.join('') +
        'html,body{margin:0}section{break-after:page;break-inside:avoid}section:last-child{break-after:auto}img{display:block;width:100%;max-height:100vh;object-fit:contain}');
    }
    if (pdf) { pdf.setTitle(doc.title); blob = new Blob([await pdf.save()], {type:mime.pdf}); }
    signal.throwIfAborted();
    if (print) {
      if (native) return sendNative('print', doc.title, new Blob([html], {type:mime.html}), signal, paper || doc.paper);
      return browserPrint(html, signal);
    }
    const name = fileName(doc.title + (ext === 'png' && doc.count > 1 ? ' - Page ' + range[0] : ''), ext);
    return saveFile(blob, name, signal, dialog);
  }
  function saveFile(blob, name, signal, parent) {
    if (port || location.hostname === 'appassets.androidplatform.net') return sendNative('save', name, blob, signal);
    download(blob, name, parent);
  }
  function options() {
    const selectPages = source.count > 1 && (printing || format.value === 'pdf');
    pages.parentElement.hidden = !selectPages;
    const custom = selectPages && pages.value === 'range';
    form.querySelector('.lo-range').hidden = !custom;
    first.disabled = last.disabled = !custom;
    last.min = custom ? first.value || 1 : 1;
  }
  function open(getSource, print) {
    if (dialog.open) return;
    source = getSource();
    printing = print;
    form.reset();
    status.textContent = '';
    const heading = print ? 'Print' : 'Export';
    dialog.querySelector('h2').textContent = heading;
    dialog.querySelector('.lo-title').textContent = source.title;
    submit.textContent = heading;
    submit.disabled = false;
    format.replaceChildren(...formats[source.kind].map(id => new Option(labels[id], id)));
    format.parentElement.hidden = print;
    pages.value = 'all';
    pages.querySelector('[value=current]').textContent = 'Current page (' + (source.current || 1) + ')';
    first.value = first.min = 1;
    last.value = first.max = last.max = source.count || 1;
    options();
    window.lecturePanels.showDialog(dialog);
  }
  form.onchange = options;
  first.oninput = options;
  dialog.querySelector('[data-output-cancel]').onclick = () => dialog.close();
  dialog.onclose = () => { if (!dialog.open) { job?.abort(); job = null; } };
  form.onsubmit = async event => {
    event.preventDefault();
    if (job) return;
    const task = job = new AbortController();
    const count = source.count || 1;
    const current = source.current || 1;
    let a = 1, b = count;
    if ((!printing && format.value === 'png') || pages.value === 'current') a = b = current;
    else if (pages.value === 'range') { a = first.valueAsNumber; b = last.valueAsNumber; }
    const range = Array.from({length:b-a+1}, (_,i) => a+i);
    submit.disabled = true;
    status.textContent = 'Preparing document…';
    try {
      await output(source, format.value, range, printing, task.signal);
      if (job === task) { job = null; dialog.close(); }
    } catch (err) {
      if (job === task && !task.signal.aborted) status.textContent = err.message || 'Could not prepare this document.';
    } finally {
      if (job === task) job = null;
      submit.disabled = false;
    }
  };
  function buttons(getSource, close) {
    return ['Export', 'Print'].map((label,i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'lui-quiet';
      b.dataset.output = label.toLowerCase();
      b.append(window.lectureUI.art(i ? 'print' : 'save'), label + '…');
      b.onclick = () => { close(); open(getSource, Boolean(i)); };
      return b;
    });
  }
  window.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'p') return;
    const active = document.querySelector('#lecture-app-ui').dataset.activeScreen;
    const page = document.querySelector('main[data-screen="' + active + '"]');
    const button = page?.querySelector('[data-output=print]');
    if (button) {
      e.preventDefault();
      if (!e.repeat && window.lecturePanels.allows(page)) button.click();
    }
  });
  window.lectureOutput = {loadPdfWriter, buttons, asDataURL, documentHTML, staticHTML, rasterScale, paperPoints, escape, saveFile};
})();
