(() => {
  'use strict';
  function previewSource(source) {
    return source + '<style media="screen">html,*{scrollbar-width:none}::-webkit-scrollbar{display:none}</style>';
  }

  // Runs inside the opaque preview. The reply contains document content only.
  function captureListener() {
    window.addEventListener('message', event => {
      if (event.source !== parent || event.data !== 'lecture-print-copy' || !event.ports[0]) return;
      const reply = event.ports[0];
      try {
        const copy = document.documentElement.cloneNode(true);
        const selector = 'input, textarea, select, canvas';
        const originals = document.querySelectorAll(selector);
        copy.querySelectorAll(selector).forEach((node, index) => {
          const original = originals[index];
          if (node.localName === 'textarea') node.textContent = original.value;
          else if (node.localName === 'select') Array.from(node.options).forEach((option, i) => option.toggleAttribute('selected', original.options[i].selected));
          else if (node.localName === 'input') {
            if (['file','password'].includes(original.type)) node.removeAttribute('value');
            else node.setAttribute('value', original.value);
            node.toggleAttribute('checked', original.checked);
          } else {
            try {
              const image = document.createElement('img');
              for (const attr of node.attributes) image.setAttribute(attr.name, attr.value);
              image.src = original.toDataURL();
              node.replaceWith(image);
            } catch { /* A protected canvas cannot be copied. */ }
          }
        });
        reply.postMessage(copy.outerHTML);
      } finally { reply.close(); }
    });
  }
  function editorSource(source) {
    return previewSource(source) + '<script>(' + captureListener.toString() + ')()</script>';
  }
  async function printCopy(frame, source, title) {
    let markup = source;
    if (frame?.srcdoc === editorSource(source)) {
      const {port1, port2} = new MessageChannel();
      const timeoutMs = 1500; // Authored CSP or navigation can disable the snapshot listener.
      try {
        const snapshot = await new Promise(resolve => {
          const timer = setTimeout(() => resolve(null), timeoutMs);
          port1.onmessage = ({data}) => { clearTimeout(timer); resolve(data); };
          frame.contentWindow.postMessage('lecture-print-copy', '*', [port2]);
        });
        if (typeof snapshot === 'string') markup = snapshot;
      } finally { port1.close(); }
    }
    return window.lectureOutput.staticHTML(markup, title);
  }
  function htmlFrame(source, interactive) {
    // Give the browser the original document, including its doctype, head, base URL and script order.
    // An opaque document origin keeps a lecture's scripts separate from the workspace Library.
    const frame = document.createElement('iframe');
    frame.title = 'HTML preview';
    frame.className = interactive ? 'lm-preview' : 'lb-html';
    frame.setAttribute('sandbox', interactive ? 'allow-scripts allow-forms allow-modals allow-popups allow-downloads' : '');
    if (!interactive) {
      frame.tabIndex = -1;
      frame.inert = true;
    }
    frame.srcdoc = interactive ? editorSource(source) : previewSource(source);
    return frame;
  }

  window.lectureHTML = { frame: htmlFrame, source: previewSource, editorSource, printCopy };
})();
