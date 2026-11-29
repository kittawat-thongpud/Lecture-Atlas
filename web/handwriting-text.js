(() => {
  const dialog = document.querySelector('.lui-handwriting-dialog');
  const language = dialog.querySelector('select');
  const result = dialog.querySelector('textarea');
  const status = dialog.querySelector('[role=status]');
  const confirm = dialog.querySelector('[type=submit]');
  const preference = 'lecture-atlas.handwriting-language';
  const deadlineMs = 90000;
  let edit, worker, timer;

  function stop() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
  }

  function updateButton() {
    confirm.disabled = Boolean(worker) || !result.value.trim() || result.value.length > result.maxLength;
  }

  function readSelection() {
    stop();
    result.value = '';
    result.readOnly = true;
    status.textContent = 'Reading handwriting on this device…';
    confirm.disabled = true;
    function finish(text, message) {
      stop();
      result.value = text;
      result.readOnly = false;
      status.textContent = text.length > result.maxLength ? 'Shorten the text to fit the text box.' : message;
      updateButton();
    }
    try {
      const current = new Worker('./paddleocr/worker.js');
      worker = current;
      current.onmessage = ({data}) => {
        if (current !== worker || !dialog.open) return;
        finish(data.text || '', data.error || (!data.text ? 'No text recognized. Try another language or enter the text.'
          : data.incomplete ? 'Some lines could not be read. Check the text before replacing the ink.'
          : 'Review the text before replacing the ink.'));
      };
      current.onerror = () => {
        if (current === worker) finish('', 'PaddleOCR could not start. Reopen to retry or enter the text.');
      };
      timer = setTimeout(() => finish('', 'Reading timed out. Try a smaller selection or enter the text.'), deadlineMs);
      current.postMessage({language:language.value, paths:edit.paths});
    } catch {
      finish('', 'PaddleOCR is unavailable. Reopen to retry or enter the text.');
    }
  }

  language.addEventListener('change', () => {
    if (!edit) return;
    try { localStorage.setItem(preference, language.value); } catch {}
    readSelection();
  });
  result.addEventListener('input', updateButton);
  dialog.querySelector('[data-ocr-cancel]').onclick = () => dialog.close();
  dialog.addEventListener('submit', event => {
    event.preventDefault();
    if (!edit || confirm.disabled) return;
    edit.apply(result.value.trim());
    dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) { stop(); edit = null; }
  });

  window.lectureHandwriting = {open(paths, maxLength, apply) {
    if (dialog.open) return;
    edit = {paths, apply};
    let preferred = navigator.language.split('-')[0];
    if (preferred === 'zh') preferred = 'ch';
    try { preferred = localStorage.getItem(preference) || preferred; } catch {}
    language.value = [...language.options].some(o => o.value === preferred) ? preferred : 'en';
    result.maxLength = maxLength;
    window.lecturePanels.showDialog(dialog);
    readSelection();
  }};
})();
