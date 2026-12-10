(() => {
  'use strict';
  const actions = [
    ['front', 'Bring to front'],
    ['forward', 'Bring forward'],
    ['backward', 'Send backward'],
    ['back', 'Send to back']
  ];

  function arrange(items, selected, direction) {
    if (direction === 'front' || direction === 'back') {
      const moving = items.filter(item => selected.has(item));
      const others = items.filter(item => !selected.has(item));
      return direction === 'front' ? [...others, ...moving] : [...moving, ...others];
    }
    const ordered = [...items];
    const forward = direction === 'forward';
    const step = forward ? -1 : 1;
    for (let i = forward ? ordered.length - 2 : 1; i >= 0 && i < ordered.length; i += step) {
      const other = i - step;
      if (selected.has(ordered[i]) && !selected.has(ordered[other])) {
        [ordered[i], ordered[other]] = [ordered[other], ordered[i]];
      }
    }
    return ordered;
  }

  function changes(items, ordered) {
    return ordered.some((item, index) => item !== items[index]);
  }

  function open(getOrder, apply) {
    const { modal, action } = window.lectureLinks;
    const dialog = modal('Layer order');
    for (const [direction, label] of actions) {
      const order = getOrder(direction);
      const button = action(label, () => {
        dialog.close();
        apply(order);
      });
      button.disabled = !order;
      dialog.append(button);
    }
    dialog.querySelector('button:not([aria-label="Close"]):not(:disabled)')?.focus();
  }

  window.lectureLayers = { arrange, changes, open };
})();
