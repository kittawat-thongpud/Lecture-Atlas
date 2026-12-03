(() => {
  'use strict';
  const storageKey = 'lecture.appearance.v1';
  const modes = ['system', 'light', 'dark'];
  const accents = { violet: 'Violet', blue: 'Blue', teal: 'Teal', rose: 'Rose', amber: 'Amber' };
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const { validHexColor, isDarkColor, accentPalette, hexFromRgb } = window.lectureColors;
  let preference = { mode: 'system', accent: 'violet', customColor: '' };
  let dialog;
  let customButton;

  function readPreference() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey));
      const customColor = validHexColor(saved?.customColor);
      return {
        mode: modes.includes(saved?.mode) ? saved.mode : 'system',
        accent: Object.hasOwn(accents, saved?.accent) || (saved?.accent === 'custom' && customColor) ? saved.accent : 'violet',
        customColor
      };
    } catch {
      return preference;
    }
  }

  function apply() {
    const previous = root.dataset.scheme;
    root.dataset.scheme = preference.mode === 'system' ? (systemDark.matches ? 'dark' : 'light') : preference.mode;
    root.dataset.accent = preference.accent;
    const custom = preference.accent === 'custom';
    if (custom) {
      const palette = accentPalette(preference.customColor, root.dataset.scheme === 'dark');
      root.style.setProperty('--custom-tone', palette.tone);
      root.style.setProperty('--custom-wash', palette.wash);
      root.style.setProperty('--custom-cover', palette.cover);
    }
    if (dialog) {
      dialog.querySelector(`[name="color-mode"][value="${preference.mode}"]`).checked = true;
      for (const radio of dialog.querySelectorAll('[name="accent"]')) radio.checked = radio.value === preference.accent;
      customButton.setAttribute('aria-pressed', String(custom));
      customButton.style.setProperty('--custom-swatch', preference.customColor);
      if (preference.customColor) {
        customButton.style.setProperty('--custom-check', isDarkColor(preference.customColor) ? '#fff' : '#000');
        customButton.title = 'Edit custom color ' + preference.customColor.toUpperCase();
      } else customButton.title = 'Choose a custom color';
    }
    if (previous && previous !== root.dataset.scheme) window.dispatchEvent(new Event('lecture-scheme-change'));
  }

  function save(changes) {
    preference = { ...preference, ...changes };
    try { localStorage.setItem(storageKey, JSON.stringify(preference)); } catch { /* Use the setting for this session. */ }
    apply();
  }

  // Resolve the theme before the workspace or its first Canvas is painted.
  preference = readPreference();
  apply();
  systemDark.addEventListener('change', apply);
  window.addEventListener('storage', event => {
    if (event.key === storageKey || event.key === null) {
      preference = readPreference();
      apply();
    }
  });

  document.addEventListener('DOMContentLoaded', () => {
    dialog = document.getElementById('app-settings');
    const colors = dialog.querySelector('.settings-accents');
    customButton = colors.querySelector('.settings-custom-accent');
    for (const [value, name] of Object.entries(accents)) {
      const label = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'accent';
      radio.value = value;
      const swatch = document.createElement('span');
      swatch.className = 'accent-swatch';
      swatch.dataset.accent = value;
      swatch.setAttribute('aria-hidden', 'true');
      label.append(radio, swatch, name);
      colors.insertBefore(label, customButton);
    }
    customButton.addEventListener('click', () => {
      const selectedSwatch = colors.querySelector(':checked + .accent-swatch');
      const seed = preference.customColor || hexFromRgb(getComputedStyle(selectedSwatch).backgroundColor.match(/\d+/g).slice(0, 3));
      window.lectureUI.chooseColor(customButton, seed, color => save({ accent: 'custom', customColor: color }), 'Custom accent color');
    });
    apply();
    dialog.addEventListener('change', event => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || !input.checked) return;
      const key = input.name === 'color-mode' ? 'mode' : 'accent';
      save({ [key]: input.value });
    });
    const trigger = document.getElementById('open-app-settings');
    trigger.addEventListener('click', () => {
      window.lecturePanels.showDialog(dialog);
      const section = dialog.querySelector('.settings-section[aria-pressed="true"]');
      const focus = section.dataset.settingsSection === 'appearance'
        ? dialog.querySelector('[name="color-mode"]:checked')
        : section;
      focus.focus({ preventScroll: true });
    });
    trigger.disabled = false;
  });
})();
