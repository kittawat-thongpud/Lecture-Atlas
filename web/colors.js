(() => {
  'use strict';
  const black = [0, 0, 0], white = [255, 255, 255];
  const darkPaper = [39, 38, 50];
  function validHexColor(value) {
    return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : '';
  }
  function rgb(hex) {
    return hex.slice(1).match(/../g).map(channel => parseInt(channel, 16));
  }
  function hexFromRgb(channels) {
    return '#' + channels.map(channel => Number(channel).toString(16).padStart(2, '0')).join('');
  }
  function luminance(channels) {
    const [r, g, b] = channels.map(value => {
      const channel = value / 255;
      return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    });
    return .2126 * r + .7152 * g + .0722 * b;
  }
  function mix(from, to, amount) {
    return from.map((channel, i) => Math.round(channel + (to[i] - channel) * amount));
  }
  function accentPalette(hex, dark) {
    const source = rgb(hex);
    const paper = dark ? darkPaper : white;
    const wash = mix(paper, source, .12);
    const cover = mix(paper, source, .22);
    const surfaces = [luminance(paper), luminance(cover)];
    const background = dark ? Math.max(...surfaces) : Math.min(...surfaces);
    // Keep the exact accent whenever its text is readable on both plain and tinted surfaces.
    let tone = source;
    for (let step = 1; step <= 32; step++) {
      const ink = luminance(tone);
      const contrast = dark ? (ink + .05) / (background + .05) : (background + .05) / (ink + .05);
      if (contrast >= 4.5) break;
      tone = mix(source, dark ? white : black, step / 32);
    }
    return { tone: hexFromRgb(tone), wash: hexFromRgb(wash), cover: hexFromRgb(cover) };
  }
  window.lectureColors = {
    validHexColor, hexFromRgb, accentPalette,
    isDarkColor: hex => luminance(rgb(hex)) < .179
  };
})();
