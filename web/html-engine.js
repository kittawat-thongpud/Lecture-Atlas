(() => {
  'use strict';
  function previewSource(source) {
    return source + '<style media="screen">html,*{scrollbar-width:none}::-webkit-scrollbar{display:none}</style>';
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
    frame.srcdoc = previewSource(source);
    return frame;
  }

  window.lectureHTML = { frame: htmlFrame, source: previewSource };
})();
