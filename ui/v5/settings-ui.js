'use strict';
// MERIDIAN // SYSTEM — Localized Interactive Settings Drawer
// Automatically follows system language by default (10 languages supported) while allowing
// independent Settings/Tray language vs Dashboard HUD language selection.
const SettingsUI = (() => {
  let backdrop, drawer, bodyEl, triggerEl;
  let isOpen = false;
  let activeTab = 'overview'; // overview | stage | theme
  let getStateFn = null;
  let onChangeFn = null;
  let onPreviewThemeFn = null;
  let onCancelPreviewFn = null;
  let onResetFn = null;

  const ALL_CYCLE_KEYS = ['gpu', 'cpu', 'ram', 'tunnel', 'pulse', 'align', 'both', 'stand', 'game'];

  function mount(opts) {
    getStateFn = opts.getState;
    onChangeFn = opts.onChange;
    onPreviewThemeFn = opts.onPreviewTheme;
    onCancelPreviewFn = opts.onCancelPreview;
    onResetFn = opts.onReset;

    triggerEl = document.createElement('button');
    triggerEl.id = 'settings-trigger';
    triggerEl.type = 'button';
    triggerEl.textContent = I18N.hud('hudSettings');
    triggerEl.addEventListener('click', (e) => { e.stopPropagation(); open(); });
    document.body.appendChild(triggerEl);

    let hideTimer = null;
    window.addEventListener('mousemove', (e) => {
      if (isOpen) return;
      const nearCorner = e.clientX > window.innerWidth - 180 && e.clientY < 80;
      if (nearCorner) {
        triggerEl.textContent = I18N.hud('hudSettings');
        triggerEl.classList.add('visible');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(() => triggerEl.classList.remove('visible'), 2200);
      }
    });

    backdrop = document.createElement('div');
    backdrop.id = 'settings-backdrop';
    backdrop.addEventListener('click', close);
    document.body.appendChild(backdrop);

    drawer = document.createElement('aside');
    drawer.id = 'settings-drawer';
    drawer.innerHTML = `
      <div class="sd-head">
        <div class="sd-title" id="sd-title"></div>
        <button class="sd-close" type="button" id="sd-close-btn"></button>
      </div>
      <div class="sd-tabs">
        <button class="sd-tab active" type="button" data-tab="overview" id="sd-tab-overview"></button>
        <button class="sd-tab" type="button" data-tab="stage" id="sd-tab-stage"></button>
        <button class="sd-tab" type="button" data-tab="theme" id="sd-tab-theme"></button>
      </div>
      <div class="sd-body" id="sd-body"></div>
      <div class="sd-foot">
        <span class="sd-foot-note" id="sd-foot-note"></span>
        <button class="sd-btn" type="button" id="sd-reset-btn"></button>
      </div>
    `;
    document.body.appendChild(drawer);

    bodyEl = drawer.querySelector('#sd-body');
    drawer.querySelector('#sd-close-btn').addEventListener('click', close);
    drawer.querySelector('#sd-reset-btn').addEventListener('click', () => {
      if (onResetFn) onResetFn();
      render();
    });
    drawer.querySelectorAll('.sd-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        drawer.querySelectorAll('.sd-tab').forEach(b => b.classList.toggle('active', b === btn));
        render();
      });
    });
    syncChromeLabels();
  }

  function syncChromeLabels() {
    if (!drawer) return;
    drawer.querySelector('#sd-title').textContent = I18N.t('settingsTitle');
    drawer.querySelector('#sd-close-btn').textContent = I18N.t('closeEsc');
    drawer.querySelector('#sd-tab-overview').textContent = I18N.t('tabOverview');
    drawer.querySelector('#sd-tab-stage').textContent = I18N.t('tabStage');
    drawer.querySelector('#sd-tab-theme').textContent = I18N.t('tabTheme');
    drawer.querySelector('#sd-foot-note').textContent = I18N.t('footerNote');
    drawer.querySelector('#sd-reset-btn').textContent = I18N.t('resetDefault');
    if (triggerEl) triggerEl.textContent = I18N.hud('hudSettings');
  }

  function open() {
    isOpen = true;
    triggerEl?.classList.remove('visible');
    backdrop.classList.add('open');
    drawer.classList.add('open');
    render();
  }

  function close() {
    isOpen = false;
    backdrop.classList.remove('open');
    drawer.classList.remove('open');
    if (onCancelPreviewFn) onCancelPreviewFn();
  }

  function toggle() {
    if (isOpen) close(); else open();
  }

  function emit(patch) {
    if (onChangeFn) onChangeFn(patch);
    render();
  }

  function render() {
    if (!bodyEl || !getStateFn) return;
    syncChromeLabels();
    const st = getStateFn();
    bodyEl.innerHTML = '';

    if (activeTab === 'overview') renderOverviewTab(st);
    else if (activeTab === 'stage') renderStageTab(st);
    else renderThemeTab(st);
  }

  function renderOverviewTab(st) {
    const widgets = CustomOverview.sanitizeWidgets(st.widgets);

    const hint = document.createElement('p');
    hint.className = 'sd-hint';
    hint.textContent = I18N.t('overviewHint');
    bodyEl.appendChild(hint);

    if (st.stageMode !== 'overview') {
      const tip = document.createElement('div');
      tip.className = 'sd-field';
      tip.innerHTML = `
        <div class="sd-field-head">
          <span>${I18N.t('singleModeBanner')}</span>
          <button class="sd-btn primary-tag" type="button" id="sd-go-ovw">${I18N.t('backToOverview')}</button>
        </div>
      `;
      tip.querySelector('#sd-go-ovw').addEventListener('click', () => emit({ stageMode: 'overview' }));
      bodyEl.appendChild(tip);
    }

    const listEl = document.createElement('div');
    listEl.className = 'sd-list';

    widgets.forEach((w, idx) => {
      const spec = CustomOverview.CATALOG[w.id];
      const row = document.createElement('div');
      row.className = 'sd-row';

      const styleOptions = spec.styles.map(sk =>
        `<option value="${sk}" ${w.style === sk ? 'selected' : ''}>${I18N.t('style_' + sk)}</option>`
      ).join('');

      row.innerHTML = `
        <div class="sd-row-top">
          <label class="sd-row-left">
            <input type="checkbox" class="w-en" ${w.enabled ? 'checked' : ''}>
            <span class="sd-row-name">${I18N.t('w_' + w.id)}</span>
            <span class="sd-row-sub">${spec.label}</span>
          </label>
          <div class="sd-row-controls">
            <button type="button" class="sd-btn w-tier ${w.tier === 'primary' ? 'primary-tag' : ''}">${w.tier === 'primary' ? I18N.t('tierPrimary') : I18N.t('tierSecondary')}</button>
            <button type="button" class="sd-btn w-up" ${idx === 0 ? 'disabled' : ''}>${I18N.t('moveUp')}</button>
            <button type="button" class="sd-btn w-dn" ${idx === widgets.length - 1 ? 'disabled' : ''}>${I18N.t('moveDown')}</button>
          </div>
        </div>
        <select class="sd-select w-style">${styleOptions}</select>
      `;

      const commit = (nextList) => emit({ widgets: nextList });
      row.querySelector('.w-en').addEventListener('change', (e) => {
        commit(widgets.map((item, i) => i === idx ? { ...item, enabled: e.target.checked } : item));
      });
      row.querySelector('.w-tier').addEventListener('click', () => {
        commit(widgets.map((item, i) => i === idx ? { ...item, tier: item.tier === 'primary' ? 'secondary' : 'primary' } : item));
      });
      row.querySelector('.w-up').addEventListener('click', () => {
        if (idx <= 0) return;
        const next = widgets.slice();
        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
        commit(next);
      });
      row.querySelector('.w-dn').addEventListener('click', () => {
        if (idx >= widgets.length - 1) return;
        const next = widgets.slice();
        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
        commit(next);
      });
      row.querySelector('.w-style').addEventListener('change', (e) => {
        commit(widgets.map((item, i) => i === idx ? { ...item, style: e.target.value } : item));
      });

      listEl.appendChild(row);
    });

    bodyEl.appendChild(listEl);
  }

  function renderStageTab(st) {
    const modeField = document.createElement('div');
    modeField.className = 'sd-field';
    const modeKeys = ['overview', 'cycle', 'auto', 'gpu', 'cpu', 'ram', 'tunnel', 'pulse', 'align', 'both', 'stand', 'game'];
    modeField.innerHTML = `
      <div class="sd-section-title">${I18N.t('mainModeTitle')}</div>
      <select class="sd-select" id="sd-stage-sel">
        ${modeKeys.map(k => `<option value="${k}" ${st.stageMode === k ? 'selected' : ''}>${I18N.t('mode_' + k)}</option>`).join('')}
      </select>
    `;
    modeField.querySelector('#sd-stage-sel').addEventListener('change', (e) => emit({ stageMode: e.target.value }));
    bodyEl.appendChild(modeField);

    const secField = document.createElement('div');
    secField.className = 'sd-field';
    secField.innerHTML = `
      <div class="sd-field-head">
        <span>${I18N.t('cycleDuration')}</span>
        <span class="sd-field-val" id="sd-sec-val">${st.cycleSec}${I18N.t('secUnit')}</span>
      </div>
      <input class="sd-range" type="range" min="10" max="180" step="5" value="${st.cycleSec}">
    `;
    const secInput = secField.querySelector('input');
    secInput.addEventListener('input', () => {
      secField.querySelector('#sd-sec-val').textContent = secInput.value + I18N.t('secUnit');
    });
    secInput.addEventListener('change', () => emit({ cycleSec: Number(secInput.value) }));
    bodyEl.appendChild(secField);

    const thrField = document.createElement('div');
    thrField.className = 'sd-field';
    thrField.innerHTML = `
      <div class="sd-field-head">
        <span>${I18N.t('alertThreshold')}</span>
        <span class="sd-field-val" id="sd-thr-val">${st.alertThreshold}%</span>
      </div>
      <input class="sd-range" type="range" min="55" max="96" step="1" value="${st.alertThreshold}">
    `;
    const thrInput = thrField.querySelector('input');
    thrInput.addEventListener('input', () => {
      thrField.querySelector('#sd-thr-val').textContent = thrInput.value + '%';
    });
    thrInput.addEventListener('change', () => emit({ alertThreshold: Number(thrInput.value) }));
    bodyEl.appendChild(thrField);

    const orderBox = document.createElement('div');
    orderBox.innerHTML = `<div class="sd-section-title">${I18N.t('cycleOrderTitle')}</div>`;
    const listEl = document.createElement('div');
    listEl.className = 'sd-list';

    const activeSet = new Set(Array.isArray(st.cycleOrder) && st.cycleOrder.length ? st.cycleOrder : ALL_CYCLE_KEYS);
    const ordered = [
      ...(Array.isArray(st.cycleOrder) ? st.cycleOrder.filter(k => ALL_CYCLE_KEYS.includes(k)) : []),
      ...ALL_CYCLE_KEYS.filter(k => !activeSet.has(k))
    ];

    ordered.forEach((key, idx) => {
      const enabled = activeSet.has(key);
      const row = document.createElement('div');
      row.className = 'sd-row';
      row.innerHTML = `
        <div class="sd-row-top">
          <label class="sd-row-left">
            <input type="checkbox" class="c-en" ${enabled ? 'checked' : ''}>
            <span class="sd-row-name">${I18N.t('cyc_' + key)}</span>
          </label>
          <div class="sd-row-controls">
            <button type="button" class="sd-btn c-up" ${idx === 0 ? 'disabled' : ''}>${I18N.t('moveUp')}</button>
            <button type="button" class="sd-btn c-dn" ${idx === ordered.length - 1 ? 'disabled' : ''}>${I18N.t('moveDown')}</button>
          </div>
        </div>
      `;
      const saveOrder = (arr, set) => {
        const next = arr.filter(k => set.has(k));
        emit({ cycleOrder: next.length ? next : ['gpu'] });
      };
      row.querySelector('.c-en').addEventListener('change', (e) => {
        const nextSet = new Set(activeSet);
        if (e.target.checked) nextSet.add(key); else nextSet.delete(key);
        saveOrder(ordered, nextSet);
      });
      row.querySelector('.c-up').addEventListener('click', () => {
        if (idx <= 0) return;
        const arr = ordered.slice();
        [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
        saveOrder(arr, activeSet);
      });
      row.querySelector('.c-dn').addEventListener('click', () => {
        if (idx >= ordered.length - 1) return;
        const arr = ordered.slice();
        [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
        saveOrder(arr, activeSet);
      });
      listEl.appendChild(row);
    });
    orderBox.appendChild(listEl);
    bodyEl.appendChild(orderBox);
  }

  function renderThemeTab(st) {
    const presetWrap = document.createElement('div');
    presetWrap.innerHTML = `<div class="sd-section-title">${I18N.t('presetsTitle')}</div>`;
    const grid = document.createElement('div');
    grid.className = 'sd-presets';

    Object.entries(DisplayTheme.presets).forEach(([key, p]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sd-preset' + (st.theme === key && !st.customAccent && !st.customBg ? ' active' : '');
      btn.innerHTML = `
        <span class="sd-swatch" style="background:${p.BG}">
          <span class="sd-swatch-dot" style="background:${p.SIGNAL}"></span>
        </span>
        <span>${I18N.t('p_' + key)}</span>
      `;
      btn.addEventListener('click', () => emit({ theme: key, customAccent: '', customBg: '' }));
      grid.appendChild(btn);
    });
    presetWrap.appendChild(grid);
    bodyEl.appendChild(presetWrap);

    // Manual-confirm Custom Color Picker + Hex text input (NEVER destroys DOM while dragging/typing!)
    const colorField = document.createElement('div');
    colorField.className = 'sd-field';
    let draftAccent = (st.customAccent || SIGNAL || '#FF612D').toUpperCase();
    let draftBg = (st.customBg || BG || '#090B0D').toUpperCase();
    let accentDirty = false;
    let bgDirty = false;

    colorField.innerHTML = `
      <div class="sd-section-title">${I18N.t('customColorTitle')}</div>
      <div class="sd-color-row">
        <span>${I18N.t('accentColor')}</span>
        <div class="sd-row-controls">
          <input type="color" class="sd-color-input" id="sd-accent-pick" value="${draftAccent}">
          <input type="text" class="sd-hex-input" id="sd-accent-hex" maxlength="7" value="${draftAccent}">
          <button type="button" class="sd-btn" id="sd-accent-clr">${I18N.t('resetBtn')}</button>
        </div>
      </div>
      <div class="sd-color-row">
        <span>${I18N.t('bgColor')}</span>
        <div class="sd-row-controls">
          <input type="color" class="sd-color-input" id="sd-bg-pick" value="${draftBg}">
          <input type="text" class="sd-hex-input" id="sd-bg-hex" maxlength="7" value="${draftBg}">
          <button type="button" class="sd-btn" id="sd-bg-clr">${I18N.t('resetBtn')}</button>
        </div>
      </div>
      <div class="sd-color-actions">
        <span class="sd-foot-note" id="sd-color-status">${I18N.t('colorDraftHint')}</span>
        <div class="sd-row-controls">
          <button type="button" class="sd-btn" id="sd-color-cancel">${I18N.t('cancelBtn')}</button>
          <button type="button" class="sd-btn primary-tag" id="sd-color-apply">${I18N.t('applyColor')}</button>
        </div>
      </div>
    `;

    const accPick = colorField.querySelector('#sd-accent-pick');
    const accHex = colorField.querySelector('#sd-accent-hex');
    const bgPick = colorField.querySelector('#sd-bg-pick');
    const bgHex = colorField.querySelector('#sd-bg-hex');
    const statusEl = colorField.querySelector('#sd-color-status');
    const validHex = (v) => /^#[0-9A-F]{6}$/.test(v);

    const livePreview = () => {
      if (onPreviewThemeFn) {
        onPreviewThemeFn(accentDirty ? draftAccent : st.customAccent, bgDirty ? draftBg : st.customBg);
      }
      statusEl.textContent = I18N.t('colorPreviewPending');
    };

    accPick.addEventListener('input', () => {
      draftAccent = accPick.value.toUpperCase();
      accHex.value = draftAccent;
      accentDirty = true;
      livePreview();
    });
    accHex.addEventListener('input', () => {
      let v = accHex.value.trim().toUpperCase();
      if (v && !v.startsWith('#')) v = '#' + v;
      if (validHex(v)) {
        draftAccent = v;
        accPick.value = v;
        accentDirty = true;
        livePreview();
      }
    });
    colorField.querySelector('#sd-accent-clr').addEventListener('click', () => emit({ customAccent: '' }));

    bgPick.addEventListener('input', () => {
      draftBg = bgPick.value.toUpperCase();
      bgHex.value = draftBg;
      bgDirty = true;
      livePreview();
    });
    bgHex.addEventListener('input', () => {
      let v = bgHex.value.trim().toUpperCase();
      if (v && !v.startsWith('#')) v = '#' + v;
      if (validHex(v)) {
        draftBg = v;
        bgPick.value = v;
        bgDirty = true;
        livePreview();
      }
    });
    colorField.querySelector('#sd-bg-clr').addEventListener('click', () => emit({ customBg: '' }));

    colorField.querySelector('#sd-color-cancel').addEventListener('click', () => {
      if (onCancelPreviewFn) onCancelPreviewFn();
      render();
    });
    colorField.querySelector('#sd-color-apply').addEventListener('click', () => {
      const patch = {};
      if (accentDirty && validHex(draftAccent)) patch.customAccent = draftAccent;
      if (bgDirty && validHex(draftBg)) patch.customBg = draftBg;
      if (Object.keys(patch).length) emit(patch);
      else statusEl.textContent = I18N.t('colorSaved');
    });
    bodyEl.appendChild(colorField);

    const langOpts = (selected) => I18N.LANG_OPTIONS.map(o =>
      `<option value="${o.code}" ${selected === o.code ? 'selected' : ''}>${o.label}</option>`
    ).join('');

    const dispField = document.createElement('div');
    dispField.className = 'sd-field';
    dispField.innerHTML = `
      <div class="sd-section-title">${I18N.t('displayPerfTitle')}</div>
      <div class="sd-field-head"><span>${I18N.t('settingsLangLabel')}</span></div>
      <select class="sd-select" id="sd-slang-sel">${langOpts(st.settingsLang || 'auto')}</select>
      <div class="sd-field-head" style="margin-top:6px"><span>${I18N.t('uiLangLabel')}</span></div>
      <select class="sd-select" id="sd-ulang-sel">${langOpts(st.uiLang || 'en')}</select>
      <div class="sd-hint" style="margin:2px 0 4px">${I18N.t('hudLangHint')}</div>
      <div class="sd-field-head" style="margin-top:4px"><span>${I18N.t('netUnitLabel')}</span></div>
      <select class="sd-select" id="sd-netu-sel">
        <option value="bits" ${(st.netUnit || 'bits') === 'bits' ? 'selected' : ''}>${I18N.t('netUnitBits')}</option>
        <option value="bytes" ${st.netUnit === 'bytes' ? 'selected' : ''}>${I18N.t('netUnitBytes')}</option>
      </select>
      <div class="sd-field-head" style="margin-top:6px"><span>${I18N.t('deckLayoutLabel')}</span></div>
      <select class="sd-select" id="sd-lay-sel">
        <option value="auto" ${st.layout === 'auto' ? 'selected' : ''}>${I18N.t('lay_auto')}</option>
        <option value="full" ${st.layout === 'full' ? 'selected' : ''}>${I18N.t('lay_full')}</option>
        <option value="classic" ${st.layout === 'classic' ? 'selected' : ''}>${I18N.t('lay_classic')}</option>
      </select>
      <div class="sd-field-head" style="margin-top:6px"><span>${I18N.t('fpsCapLabel')}</span></div>
      <select class="sd-select" id="sd-fps-sel">
        <option value="60" ${st.fpsCap === 60 ? 'selected' : ''}>${I18N.t('fps60')}</option>
        <option value="30" ${st.fpsCap === 30 ? 'selected' : ''}>${I18N.t('fps30')}</option>
        <option value="24" ${st.fpsCap === 24 ? 'selected' : ''}>${I18N.t('fps24')}</option>
      </select>
      <label class="sd-row-left" style="margin-top:8px">
        <input type="checkbox" id="sd-rm-chk" ${st.reducedMotion ? 'checked' : ''}>
        <span>${I18N.t('reducedMotion')}</span>
      </label>
    `;
    dispField.querySelector('#sd-slang-sel').addEventListener('change', (e) => emit({ settingsLang: e.target.value }));
    dispField.querySelector('#sd-ulang-sel').addEventListener('change', (e) => emit({ uiLang: e.target.value }));
    dispField.querySelector('#sd-netu-sel').addEventListener('change', (e) => emit({ netUnit: e.target.value }));
    dispField.querySelector('#sd-lay-sel').addEventListener('change', (e) => emit({ layout: e.target.value }));
    dispField.querySelector('#sd-fps-sel').addEventListener('change', (e) => emit({ fpsCap: Number(e.target.value) }));
    dispField.querySelector('#sd-rm-chk').addEventListener('change', (e) => emit({ reducedMotion: e.target.checked }));
    bodyEl.appendChild(dispField);
  }

  return Object.freeze({
    mount,
    open,
    close,
    toggle,
    render,
    get isOpen() { return isOpen; }
  });
})();
