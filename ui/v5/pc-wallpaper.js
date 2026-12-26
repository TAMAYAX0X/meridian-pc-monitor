'use strict';
// MERIDIAN // SYSTEM — Unified Native WebView2 & Multi-Aspect Controller
// Default mode: Customizable Multi-Tier Overview (primary Hero + secondary Grid + baseline).
// Also supports ordered Scene Cycle (user-editable order & dwell time) and locked 3D views.
(() => {
  const S = SystemDisplay;
  const splash = document.getElementById('loading');
  const nativeBridge = window.chrome?.webview || null;
  const isNativeHost = !!nativeBridge;

  const STORAGE_KEY = 'meridian_system_ui_v2';
  const qs = new URLSearchParams(window.location.search);

  function defaultPrefs() {
    return {
      theme: 'dark',
      customAccent: '',
      customBg: '',
      layout: 'auto',
      stageMode: 'overview', // Default to the customizable multi-tier overview!
      cycleSec: 35,
      cycleOrder: ['gpu', 'cpu', 'ram', 'tunnel', 'pulse', 'align', 'both', 'stand', 'game'],
      alertThreshold: 85,
      reducedMotion: false,
      fpsCap: 60,
      netUnit: 'bits',
      settingsLang: 'auto', // auto = follow OS language
      uiLang: 'en',         // default English for authentic HUD aesthetics
      port: 17890,
      fallbackDemo: true,
      forceDemo: false,
      widgets: CustomOverview.defaultWidgets()
    };
  }

  function loadLocalPrefs() {
    const base = defaultPrefs();
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (saved && typeof saved === 'object') Object.assign(base, saved);
    } catch {}
    if (qs.get('theme')) base.theme = qs.get('theme');
    if (qs.get('layout')) base.layout = qs.get('layout');
    if (qs.get('stage')) base.stageMode = qs.get('stage');
    if (qs.get('cycle')) base.cycleSec = Number(qs.get('cycle')) || base.cycleSec;
    if (qs.get('demo') === 'force') base.forceDemo = true;
    base.widgets = CustomOverview.sanitizeWidgets(base.widgets);
    return base;
  }

  let prefs = loadLocalPrefs();
  let paused = false;
  let loaded = false;
  let rafId = 0;
  let timebase = null;
  let lastFrameAt = -Infinity;
  let lastLiveAt = -Infinity;
  let lastDemoTick = -Infinity;
  let latestData = null;
  let hoverSettings = false;

  function saveLocalPrefs() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs)); } catch {}
  }

  function notifyNative(msg) {
    if (nativeBridge) {
      try { nativeBridge.postMessage(msg); } catch {}
    }
  }

  function syncAllToNative() {
    saveLocalPrefs();
    if (!nativeBridge) return;
    notifyNative('sync:' + JSON.stringify({
      theme: prefs.theme,
      customAccent: prefs.customAccent,
      customBg: prefs.customBg,
      layout: prefs.layout,
      stageMode: prefs.stageMode,
      cycleSec: prefs.cycleSec,
      cycleOrder: prefs.cycleOrder,
      alertThreshold: prefs.alertThreshold,
      fpsCap: prefs.fpsCap,
      netUnit: prefs.netUnit,
      settingsLang: prefs.settingsLang,
      uiLang: prefs.uiLang,
      reducedMotion: prefs.reducedMotion,
      widgets: prefs.widgets
    }));
  }

  const FX_SCENES = new Set(['tunnel', 'pulse', 'align']);
  let fxCycleIdx = 0;
  let fxCycleStart = 0;

  function applyPrefs() {
    DisplayTheme.setCustom({
      preset: prefs.theme,
      accent: prefs.customAccent,
      bg: prefs.customBg
    });
    quiet = prefs.reducedMotion || !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    noFlash = prefs.reducedMotion;
    window.__netUnit = prefs.netUnit === 'bytes' ? 'bytes' : 'bits';
    I18N.setConfig({ settingsLang: prefs.settingsLang, uiLang: prefs.uiLang });
    const nativeScenes = (prefs.cycleOrder || []).filter(k => !FX_SCENES.has(k));
    const engineMode = (prefs.stageMode === 'overview' || FX_SCENES.has(prefs.stageMode)) ? 'game' : prefs.stageMode;
    S.config({
      suite: 'system',
      pin: engineMode !== 'auto',
      stageMode: engineMode,
      cycleSec: prefs.cycleSec,
      cycleOrder: nativeScenes.length ? nativeScenes : ['gpu', 'cpu', 'ram', 'both', 'stand'],
      alertThreshold: prefs.alertThreshold
    });
  }

  function patchPrefs(patch, persist = true) {
    const prevStage = prefs.stageMode;
    Object.assign(prefs, patch);
    if (patch.widgets) prefs.widgets = CustomOverview.sanitizeWidgets(patch.widgets);
    if (patch.stageMode === 'cycle' && prevStage !== 'cycle') {
      fxCycleIdx = 0;
      fxCycleStart = performance.now() / 1000;
    }
    applyPrefs();
    if (patch.stageMode && patch.stageMode !== prevStage &&
        patch.stageMode !== 'overview' && patch.stageMode !== 'cycle' && patch.stageMode !== 'auto' && !FX_SCENES.has(patch.stageMode)) {
      S.jumpTo(patch.stageMode);
    }
    if (persist) syncAllToNative();
  }

  // Live preview without saving or triggering drawer DOM rebuild (fixes color picker auto-close!)
  function previewTheme(accentHex, bgHex) {
    DisplayTheme.setCustom({
      preset: prefs.theme,
      accent: accentHex !== undefined ? accentHex : prefs.customAccent,
      bg: bgHex !== undefined ? bgHex : prefs.customBg
    });
  }

  applyPrefs();
  rect(0, 0, c.width, c.height, BG);
  if (splash) splash.hidden = true;

  function ingestPacket(pkt) {
    if (!pkt) return;
    const nowSec = performance.now() / 1000;
    latestData = pkt;
    window.__pcTelemetry = pkt;
    sampleHardware(pkt, nowSec);
    S.sample(pkt);
    PCDeck.pushTelemetry(pkt, nowSec);
    CustomOverview.pushData(pkt, nowSec);
  }

  // Native WebView2 in-process host bridge
  if (nativeBridge) {
    nativeBridge.addEventListener('message', (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'telemetry' && msg.data) {
        lastLiveAt = performance.now();
        ingestPacket(msg.data);
      } else if (msg.type === 'config') {
        const incoming = {};
        if (msg.theme) incoming.theme = String(msg.theme);
        if (typeof msg.customAccent === 'string') incoming.customAccent = msg.customAccent;
        if (typeof msg.customBg === 'string') incoming.customBg = msg.customBg;
        if (msg.layout) incoming.layout = String(msg.layout);
        if (msg.stageMode) incoming.stageMode = String(msg.stageMode);
        if (Number.isFinite(msg.cycleSec)) incoming.cycleSec = cl(msg.cycleSec, 6, 300);
        if (Array.isArray(msg.cycleOrder) && msg.cycleOrder.length) incoming.cycleOrder = msg.cycleOrder;
        if (Number.isFinite(msg.alertThreshold)) incoming.alertThreshold = cl(msg.alertThreshold, 50, 98);
        if (Number.isFinite(msg.fpsCap)) incoming.fpsCap = clampFps(msg.fpsCap);
        if (msg.netUnit === 'bits' || msg.netUnit === 'bytes') incoming.netUnit = msg.netUnit;
        if (typeof msg.systemLang === 'string' && msg.systemLang) I18N.setConfig({ systemLang: msg.systemLang });
        if (typeof msg.settingsLang === 'string' && msg.settingsLang) incoming.settingsLang = msg.settingsLang;
        if (typeof msg.uiLang === 'string' && msg.uiLang) incoming.uiLang = msg.uiLang;
        if (typeof msg.reducedMotion === 'boolean') incoming.reducedMotion = msg.reducedMotion;
        if (Array.isArray(msg.widgets) && msg.widgets.length) incoming.widgets = msg.widgets;
        patchPrefs(incoming, false);
        saveLocalPrefs();
        if (SettingsUI.isOpen) SettingsUI.render();
      } else if (msg.type === 'open-settings') {
        SettingsUI.open();
      } else if (msg.type === 'pause') {
        setPausedState(!!msg.value);
      }
    });
  }

  function setPausedState(nextPaused) {
    paused = !!nextPaused;
    if (paused) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    } else {
      lastFrameAt = -Infinity;
      schedule();
    }
  }

  function generateDemoPacket(sec) {
    const cpuLoad = cl(34 + 18 * sin(sec * 0.23) + 12 * sin(sec * 0.67 + 1.1), 8, 95);
    const gpuLoad = cl(58 + 24 * sin(sec * 0.19 - 0.8) + 10 * sin(sec * 0.51 + 2.0), 12, 96);
    const memTotal = 47.6, memUsed = cl(31.2 + 3.6 * sin(sec * 0.11 + 0.4), 18, 44);
    const vramTotalMB = 16384, vramUsedMB = cl(8600 + 2400 * (0.5 + 0.5 * sin(sec * 0.17 - 0.5)), 2400, 14800);
    const cores = Array.from({ length: 16 }, (_, i) =>
      cl(cpuLoad * (0.78 + 0.44 * (0.5 + 0.5 * sin(sec * (0.7 + (i % 5) * 0.21) + i * 0.9))), 3, 100));
    const upSec = floor(14820 + sec);
    return {
      at: Date.now(), cpuLoadPct: cpuLoad, gpuLoadPct: gpuLoad,
      mem: memUsed / memTotal, memUsedGB: memUsed, memTotalGB: memTotal,
      cpuMHz: 3200 + cpuLoad * 18, gpuMHz: 1450 + gpuLoad * 12,
      gpuMemoryUsedMB: vramUsedMB, gpuMemoryTotalMB: vramTotalMB, gpuSharedUsedMB: 1480, gpuSharedGB: 1.45,
      swapUsedGB: 0.4, swapTotalGB: 16.0, cpuPerCore: cores, cpuCores: '16C / 32T', gpuName: 'Radeon 8060S',
      disks: [
        { mount: 'C:', usedGB: 170, totalGB: 200, pct: 85.0 },
        { mount: 'D:', usedGB: 701, totalGB: 725, pct: 96.7 }
      ],
      diskReadMBs: max(0, 12 * pow(0.5 + 0.5 * sin(sec * 0.63), 3)),
      diskWriteMBs: max(0, 8 * pow(0.5 + 0.5 * cos(sec * 0.47 + 0.8), 3)),
      netIface: 'WLAN',
      netDownMBs: max(0.05, 8.4 * pow(0.5 + 0.5 * sin(sec * 0.37 + 0.3), 2)),
      netUpMBs: max(0.02, 1.6 * pow(0.5 + 0.5 * cos(sec * 0.41), 2)),
      hasBattery: true, batteryPct: 100, powerPlugged: true,
      uptimeShort: `${pad(floor(upSec / 3600))}H ${pad(floor((upSec % 3600) / 60))}M`,
      procCount: 254, threadCount: 3940, refreshHz: 165
    };
  }

  function schedule() {
    if (!paused && loaded && !rafId) rafId = requestAnimationFrame(render);
  }

  function clampFps(v) {
    return Number.isFinite(v) ? cl(round(v), 15, 60) : 60;
  }

  function render() {
    rafId = 0;
    if (paused) return;

    const ms = performance.now();
    const targetFps = clampFps(prefs.fpsCap);
    if (ms - lastFrameAt < (1000 / targetFps) - 1.1) {
      schedule();
      return;
    }
    lastFrameAt = ms;
    timebase ??= ms;

    const sec = ms / 1000;
    const liveFresh = ms - lastLiveAt < 3500;
    if (!liveFresh && !isNativeHost && (prefs.fallbackDemo || prefs.forceDemo)) {
      if (ms - lastDemoTick >= 450) {
        lastDemoTick = ms;
        ingestPacket(generateDemoPacket(sec));
      }
    }

    try {
      localClock();
      viewport();
      const cw = c.width, ch = c.height;
      const ar = cw / max(1, ch);
      const cssW = window.innerWidth || 960;

      rect(0, 0, cw, ch, BG);

      const deckMeta = {
        source: liveFresh ? 'live' : 'demo',
        stageMode: prefs.stageMode,
        activePage: S.currentPage,
        hoverSettings
      };

      // Support FX full scenes (tunnel / pulse / align) both directly and inside ordered cycle
      let activeFxScene = FX_SCENES.has(prefs.stageMode) ? prefs.stageMode : null;
      if (prefs.stageMode === 'cycle' && Array.isArray(prefs.cycleOrder) && prefs.cycleOrder.some(k => FX_SCENES.has(k))) {
        if (!fxCycleStart) fxCycleStart = sec;
        const stepDur = max(6, prefs.cycleSec);
        const idx = floor((sec - fxCycleStart) / stepDur) % prefs.cycleOrder.length;
        const curKey = prefs.cycleOrder[idx];
        if (FX_SCENES.has(curKey)) {
          activeFxScene = curKey;
        } else if (S.currentPage !== curKey && idx !== fxCycleIdx) {
          fxCycleIdx = idx;
          S.jumpTo(curKey);
        }
      }

      if (prefs.stageMode === 'overview') {
        startedInClock = false;
        ctx.save();
        try {
          CustomOverview.draw(latestData, cw, ch, signals.time, sec, prefs, deckMeta);
        } finally {
          ctx.restore();
        }
      } else if (activeFxScene) {
        startedInClock = false;
        const isClassic = prefs.layout === 'classic' || activeFxScene === 'tunnel';
        ctx.save();
        try {
          if (isClassic) {
            MeridianFX.drawFullScene(activeFxScene, latestData, 0, 0, cw, ch, signals.time, sec);
          } else if (ar >= 2.15) {
            const mainW = round(cl(ch * 1.78, cw * 0.46, cw * 0.62));
            MeridianFX.drawFullScene(activeFxScene, latestData, 0, 0, mainW, ch, signals.time, sec);
            PCDeck.drawUltrawide(latestData, mainW, 0, cw - mainW, ch, sec, deckMeta);
          } else if (ar >= 1.42) {
            const deckW = round(cl(cw * 0.275, cw * 0.24, cw * 0.31));
            MeridianFX.drawFullScene(activeFxScene, latestData, 0, 0, cw - deckW, ch, signals.time, sec);
            PCDeck.drawLandscape(latestData, cw - deckW, 0, deckW, ch, sec, deckMeta);
          } else {
            const deckH = round(cl(ch * 0.25, ch * 0.20, ch * 0.28));
            MeridianFX.drawFullScene(activeFxScene, latestData, 0, 0, cw, ch - deckH, signals.time, sec);
            PCDeck.drawPortrait(latestData, 0, ch - deckH, cw, deckH, sec, deckMeta);
          }
        } finally {
          ctx.restore();
        }
      } else {
        const pose = S.select(ms, 'clock', false, false, 0);
        const face = S.resolve(ms, pose, { study: false, age: 0, base: timebase }, false, 'clock', null, false);
        const scene = S.nameOfPose(face);
        const isClassic = prefs.layout === 'classic' || (prefs.layout === 'auto' && cssW < 640 && ar < 2.15 && ar >= 1.07);
        if (ar < 1.07) startedInClock = false;
        const landing = startedInClock ? {} : null;

        ctx.save();
        try {
          if (isClassic) {
            S.draw(face, cw, ch, landing);
          } else if (ar >= 2.15) {
            const mainW = round(cl(ch * 1.78, cw * 0.46, cw * 0.62));
            S.drawIn(face, 0, 0, mainW, ch, landing);
            PCDeck.drawUltrawide(latestData, mainW, 0, cw - mainW, ch, sec, deckMeta);
          } else if (ar >= 1.42) {
            const deckW = round(cl(cw * 0.275, cw * 0.24, cw * 0.31));
            S.drawIn(face, 0, 0, cw - deckW, ch, landing);
            PCDeck.drawLandscape(latestData, cw - deckW, 0, deckW, ch, sec, deckMeta);
          } else if (ar >= 1.07) {
            const deckH = round(cl(ch * 0.26, ch * 0.22, ch * 0.30));
            S.drawIn(face, 0, 0, cw, ch - deckH, landing);
            PCDeck.drawPortrait(latestData, 0, ch - deckH, cw, deckH, sec, deckMeta);
          } else {
            const deckH = round(cl(ch * 0.23, ch * 0.19, ch * 0.26));
            S.drawIn(face, 0, 0, cw, ch - deckH, null);
            PCDeck.drawPortrait(latestData, 0, ch - deckH, cw, deckH, sec, deckMeta);
          }
          if (landing) launchTitle((ms - timebase) / 1000, scene, landing);
        } finally {
          ctx.restore();
        }
      }

      window.__meridianWallpaper = {
        mode: prefs.stageMode,
        page: prefs.stageMode === 'overview' ? 'overview' : S.currentPage,
        theme: prefs.theme,
        source: liveFresh ? 'live' : 'demo',
        host: isNativeHost ? 'native-exe' : 'web',
        width: cw, height: ch
      };
    } catch (err) {
      console.error('MERIDIAN render error:', err);
    }

    schedule();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(rafId); rafId = 0; }
    else if (!paused) { lastFrameAt = -Infinity; schedule(); }
  });

  window.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
    if (e.key === 'F11') { e.preventDefault(); notifyNative('toggle-fullscreen'); return; }
    if (e.key === 'Escape') {
      if (SettingsUI.isOpen) { SettingsUI.close(); return; }
      notifyNative('exit-fullscreen');
      return;
    }
    const k = e.key.toLowerCase();
    if (k === 's' || k === ',') { SettingsUI.toggle(); return; }
    const map = { '0': 'overview', '1': 'cycle', '2': 'gpu', '3': 'cpu', '4': 'ram', '5': 'both', '6': 'stand', '7': 'tunnel', '8': 'pulse', '9': 'align' };
    if (map[k]) {
      patchPrefs({ stageMode: map[k] });
    } else if (k === 't') {
      patchPrefs({ theme: prefs.theme === 'dark' ? 'light' : 'dark', customAccent: '', customBg: '' });
    } else if (k === 'l') {
      patchPrefs({ layout: prefs.layout === 'classic' ? 'auto' : 'classic' });
    }
  });

  function canvasCoords(e) {
    const r = c.getBoundingClientRect();
    return [
      (e.clientX - r.left) * (c.width / max(1, r.width)),
      (e.clientY - r.top) * (c.height / max(1, r.height))
    ];
  }

  c.addEventListener('mousemove', (e) => {
    if (prefs.stageMode !== 'overview') { hoverSettings = false; return; }
    const [cx, cy] = canvasCoords(e);
    let overSet = false, overAny = false;
    for (const box of CustomOverview.getHitboxes()) {
      if (cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h) {
        overAny = true;
        if (box.action === 'settings') overSet = true;
      }
    }
    hoverSettings = overSet;
    c.style.cursor = overAny ? 'pointer' : 'default';
  });

  c.addEventListener('click', (e) => {
    if (SettingsUI.isOpen) return;
    const [cx, cy] = canvasCoords(e);
    if (prefs.stageMode === 'overview') {
      for (const box of CustomOverview.getHitboxes()) {
        if (cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h) {
          if (box.action === 'settings') SettingsUI.open();
          else if (box.action === 'stage') patchPrefs({ stageMode: box.id });
          return;
        }
      }
      return;
    }
    for (const box of PCDeck.getHitboxes()) {
      if (cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h) {
        const target = box.id === 'game' ? 'overview' : box.id;
        patchPrefs({ stageMode: target });
        return;
      }
    }
  });

  SettingsUI.mount({
    getState: () => prefs,
    onChange: (patch) => patchPrefs(patch, true),
    onPreviewTheme: (accent, bg) => previewTheme(accent, bg),
    onCancelPreview: () => applyPrefs(),
    onReset: () => {
      prefs = defaultPrefs();
      applyPrefs();
      syncAllToNative();
    }
  });

  Promise.allSettled([
    '500 30px B', '600 30px B', '400 50px M', '400 88px I', '600 64px C'
  ].map(f => document.fonts.load(f))).then(() => {
    loaded = true;
    if (!isNativeHost && (prefs.fallbackDemo || prefs.forceDemo)) {
      ingestPacket(generateDemoPacket(performance.now() / 1000));
    }
    schedule();
  });
})();
