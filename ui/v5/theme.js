'use strict';
// Shared paint roles + dynamic physical luminance ramp (SIG) derived from SIGNAL.
// Changing preset or custom accent color re-tints EVERY 2D gauge AND every 3D hardware model.
let BG, INK, METAL, DIM, MID, HAIR, GHOST, SIGNAL, WARN, ON_SIGNAL;
let SIG = {};

const DisplayTheme = (() => {
  const presets = {
    dark: {
      name: 'MERIDIAN 琥珀橙', light: false,
      BG: '#090B0D', INK: '#F5F4EF', METAL: '#BAC1C4', DIM: '#A0A8AE', MID: '#6C767C',
      HAIR: '#34393D', GHOST: '#202529', SIGNAL: '#FF612D', WARN: '#FF533B', ON_SIGNAL: '#090B0D'
    },
    light: {
      name: '地平线浅灰', light: true,
      BG: '#EFF1F5', INK: '#161C23', METAL: '#485460', DIM: '#56616D', MID: '#737F8D',
      HAIR: '#BCC5CD', GHOST: '#DADFE5', SIGNAL: '#E95420', WARN: '#C5281E', ON_SIGNAL: '#10151B'
    },
    cyan: {
      name: '航电冷青', light: false,
      BG: '#080B0E', INK: '#F1F5F8', METAL: '#B2C0C8', DIM: '#8A9CA6', MID: '#596A75',
      HAIR: '#2B3740', GHOST: '#182128', SIGNAL: '#22D3EE', WARN: '#FF533B', ON_SIGNAL: '#080B0E'
    },
    emerald: {
      name: '示波器翠绿', light: false,
      BG: '#080C0A', INK: '#F1F6F3', METAL: '#B2C2B9', DIM: '#889B90', MID: '#586B61',
      HAIR: '#293830', GHOST: '#17221C', SIGNAL: '#10B981', WARN: '#F59E0B', ON_SIGNAL: '#080C0A'
    },
    titanium: {
      name: '钛银极简单色', light: false,
      BG: '#0A0B0D', INK: '#F5F4EF', METAL: '#C2C6CA', DIM: '#92989E', MID: '#646A70',
      HAIR: '#32363B', GHOST: '#1E2125', SIGNAL: '#E4E7EB', WARN: '#FF533B', ON_SIGNAL: '#0A0B0D'
    },
    crimson: {
      name: '仪表绯红', light: false,
      BG: '#0B090A', INK: '#F6F2F3', METAL: '#C4B8BC', DIM: '#9C8D92', MID: '#6B5D62',
      HAIR: '#3A2E33', GHOST: '#241B1F', SIGNAL: '#F43F5E', WARN: '#FF3B30', ON_SIGNAL: '#0B090A'
    }
  };

  let active = '';
  let isLight = false;
  let customAccent = '';
  let customBg = '';
  const listeners = [];
  const root = document.documentElement;

  function validHex(h) {
    return typeof h === 'string' && /^#[0-9a-fA-F]{6}$/.test(h.trim());
  }

  function hexMix(a, b, p) {
    const t = Math.max(0, Math.min(1, p));
    const ia = parseInt(a.slice(1), 16), ib = parseInt(b.slice(1), 16);
    const r = Math.round(((ia >> 16) & 255) * (1 - t) + ((ib >> 16) & 255) * t);
    const g = Math.round(((ia >> 8) & 255) * (1 - t) + ((ib >> 8) & 255) * t);
    const bl = Math.round((ia & 255) * (1 - t) + (ib & 255) * t);
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1).toUpperCase();
  }

  function buildSignalRamp(sig) {
    return {
      dark4:   hexMix('#090B0D', sig, 0.20), // deep bay tint (#361607 equiv)
      dark3:   hexMix('#090B0D', sig, 0.34), // dark recessed heat (#57200F equiv)
      dark2:   hexMix('#090B0D', sig, 0.48), // shaded wall (#76371F / #6A2E18 equiv)
      dark1:   hexMix('#090B0D', sig, 0.65), // mid-dark glow (#9D3B1D / #9B381C equiv)
      mid:     hexMix('#090B0D', sig, 0.86), // rich body (#DE5D28 / #DB481B equiv)
      main:    sig,                          // primary signal (#FF612D)
      bright1: hexMix(sig, '#FFFFFF', 0.22), // bright core (#FF7934 / #FF995C equiv)
      bright2: hexMix(sig, '#FFFFFF', 0.48), // hot edge (#FFCA90 / #EBAA84 equiv)
      hot:     hexMix(sig, '#FFFFFF', 0.78), // incandescent pearl (#FFE7B3 / #FFF2C5 equiv)
      pearl:   hexMix(sig, '#FFFFFF', 0.82), // pearl highlight (#FFE5D8 equiv)
      areaTop: sig + '6B',
      areaBot: sig + '05',
      lineMid: hexMix('#30373C', sig, 0.42)  // warm-tinted trace base
    };
  }

  function applyPalette(presetName, accentHex, bgHex) {
    const key = presets[presetName] ? presetName : 'dark';
    const p = presets[key];
    active = key;
    isLight = !!p.light;
    customAccent = validHex(accentHex) ? accentHex.trim().toUpperCase() : '';
    customBg = validHex(bgHex) ? bgHex.trim().toUpperCase() : '';

    ({ BG, INK, METAL, DIM, MID, HAIR, GHOST, SIGNAL, WARN, ON_SIGNAL } = p);
    if (customAccent) SIGNAL = customAccent;
    if (customBg) BG = customBg;
    SIG = buildSignalRamp(SIGNAL);

    if (root?.dataset) {
      root.dataset.theme = isLight ? 'light' : 'dark';
      root.style.setProperty('--m-bg', BG);
      root.style.setProperty('--m-ink', INK);
      root.style.setProperty('--m-metal', METAL);
      root.style.setProperty('--m-dim', DIM);
      root.style.setProperty('--m-hair', HAIR);
      root.style.setProperty('--m-ghost', GHOST);
      root.style.setProperty('--m-signal', SIGNAL);
    }
    if (document.body) {
      document.body.style.background = BG;
      document.body.style.color = INK;
    }
    for (const update of listeners) update();
  }

  function set(value) { applyPalette(value, customAccent, customBg); }

  function setCustom(opts = {}) {
    const nextPreset = opts.preset || active || 'dark';
    const nextAccent = opts.accent !== undefined ? opts.accent : customAccent;
    const nextBg = opts.bg !== undefined ? opts.bg : customBg;
    applyPalette(nextPreset, nextAccent, nextBg);
  }

  applyPalette(window.monitor?.initialTheme || 'dark', '', '');

  return Object.freeze({
    get light() { return isLight; },
    get preset() { return active; },
    get customAccent() { return customAccent; },
    get customBg() { return customBg; },
    presets,
    set,
    setCustom,
    watch(update) { listeners.push(update); update(); }
  });
})();

function themeColor(dark, light) { return DisplayTheme.light ? light : dark; }
