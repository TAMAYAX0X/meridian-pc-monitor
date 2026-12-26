'use strict';
// MERIDIAN // SYSTEM — Customizable Multi-Tier Overview Engine
// Strictly follows MERIDIAN optical geometry, original 96-blade radial dials,
// original 3D GPU/CPU/RAM renderers, tabular vector numerals, and hairline rails.
const CustomOverview = (() => {
  const CATALOG = {
    clock:   { label: 'CLOCK',   zh: '时钟',     styles: ['radial', 'tunnel', 'numeric'] },
    gpu:     { label: 'GPU',     zh: '显卡',     styles: ['model3d', 'radial', 'ribbon', 'rings', 'tunnel', 'wave', 'bar', 'numeric'] },
    cpu:     { label: 'CPU',     zh: '处理器',   styles: ['radial', 'model3d', 'ribbon', 'rings', 'tunnel', 'wave', 'bar', 'numeric'] },
    memory:  { label: 'MEMORY',  zh: '内存',     styles: ['wave', 'model3d', 'ribbon', 'rings', 'radial', 'bar', 'numeric'] },
    vram:    { label: 'VRAM',    zh: '显存',     styles: ['bar', 'rings', 'radial', 'numeric'] },
    storage: { label: 'STORAGE', zh: '存储磁盘', styles: ['bar', 'rings', 'radial', 'ribbon', 'numeric'] },
    network: { label: 'NETWORK', zh: '网络流量', styles: ['wave', 'ribbon', 'radial', 'rings', 'tunnel', 'bar', 'numeric'] },
    cores:   { label: 'CORES',   zh: '多核拓扑', styles: ['bar', 'rings', 'radial', 'numeric'] },
    power:   { label: 'POWER',   zh: '电源电池', styles: ['bar', 'ribbon', 'rings', 'radial', 'numeric'] }
  };

  const STYLE_LABELS = {
    radial:  '类圆形仪表盘 (96线动效)',
    model3d: '3D 硬件模型动画',
    ribbon:  '3D 立体丝带波形 (原版 Pulse)',
    rings:   '同心准星脉冲环 (原版 Align)',
    tunnel:  '量子星流隧道 (原版 Quantum)',
    wave:    '实时波形曲线',
    bar:     '精密分段进度条',
    numeric: '极简矢量纯数字'
  };

  function defaultWidgets() {
    return [
      { id: 'clock',   enabled: true,  tier: 'primary',   style: 'radial'  },
      { id: 'gpu',     enabled: true,  tier: 'primary',   style: 'model3d' },
      { id: 'cpu',     enabled: true,  tier: 'primary',   style: 'radial'  },
      { id: 'memory',  enabled: true,  tier: 'secondary', style: 'wave'    },
      { id: 'storage', enabled: true,  tier: 'secondary', style: 'bar'     },
      { id: 'network', enabled: true,  tier: 'secondary', style: 'wave'    },
      { id: 'vram',    enabled: true,  tier: 'secondary', style: 'bar'     },
      { id: 'cores',   enabled: true,  tier: 'secondary', style: 'bar'     },
      { id: 'power',   enabled: true,  tier: 'secondary', style: 'bar'     }
    ];
  }

  function sanitizeWidgets(list) {
    const def = defaultWidgets();
    if (!Array.isArray(list) || !list.length) return def;
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (!item || !CATALOG[item.id] || seen.has(item.id)) continue;
      seen.add(item.id);
      const spec = CATALOG[item.id];
      const style = spec.styles.includes(item.style) ? item.style : spec.styles[0];
      const tier = item.tier === 'primary' ? 'primary' : 'secondary';
      out.push({ id: item.id, enabled: item.enabled !== false, tier, style });
    }
    for (const d of def) {
      if (!seen.has(d.id)) out.push({ ...d });
    }
    return out;
  }

  // Smooth display state & histories (never mutate telemetry)
  const sm = {
    cpu: 0, gpu: 0, mem: 0, vram: 0, vramShr: 0, swap: 0,
    diskPct: 0, diskR: 0, diskW: 0, netDn: 0, netUp: 0, bat: 100,
    cores: new Array(16).fill(0)
  };
  const hist = { cpu: [], gpu: [], mem: [], netDn: [], netUp: [] };
  const MAX_HIST = 76;

  function pushData(data, nowSec) {
    if (!data) return;
    const lp = (cur, nxt, k) => Number.isFinite(nxt) ? cur + (nxt - cur) * k : cur;
    sm.cpu = lp(sm.cpu, cl(data.cpuLoadPct ?? 0, 0, 100), 0.22);
    sm.gpu = lp(sm.gpu, cl(data.gpuLoadPct ?? 0, 0, 100), 0.22);
    sm.mem = lp(sm.mem, cl((data.mem ?? 0) * 100, 0, 100), 0.20);

    const vt = data.gpuMemoryTotalMB > 0 ? data.gpuMemoryTotalMB : 0;
    const vu = data.gpuMemoryUsedMB >= 0 ? data.gpuMemoryUsedMB : 0;
    const vs = data.gpuSharedUsedMB >= 0 ? data.gpuSharedUsedMB : 0;
    const vp = vt > 0 ? cl(vu / vt * 100, 0, 100) : 0;
    const vsp = vt > 0 ? cl(vs / vt * 100, 0, 100 - vp) : 0;
    sm.vram = lp(sm.vram, vp, 0.22);
    sm.vramShr = lp(sm.vramShr, vsp, 0.22);
    sm.swap = lp(sm.swap, data.swapTotalGB > 0 ? cl(data.swapUsedGB / data.swapTotalGB * 100, 0, 100) : 0, 0.2);

    let diskPct = 0;
    if (Array.isArray(data.disks) && data.disks.length) {
      let sumU = 0, sumT = 0;
      for (const dk of data.disks) { sumU += max(0, dk.usedGB || 0); sumT += max(0, dk.totalGB || 0); }
      diskPct = sumT > 0 ? (sumU / sumT * 100) : (data.disks[0].pct || 0);
    }
    sm.diskPct = lp(sm.diskPct, cl(diskPct, 0, 100), 0.2);
    sm.diskR = lp(sm.diskR, max(0, data.diskReadMBs || 0), 0.28);
    sm.diskW = lp(sm.diskW, max(0, data.diskWriteMBs || 0), 0.28);
    sm.netDn = lp(sm.netDn, max(0, data.netDownMBs || 0), 0.30);
    sm.netUp = lp(sm.netUp, max(0, data.netUpMBs || 0), 0.30);
    if (Number.isFinite(data.batteryPct)) sm.bat = lp(sm.bat, cl(data.batteryPct, 0, 100), 0.2);

    if (Array.isArray(data.cpuPerCore) && data.cpuPerCore.length) {
      const list = data.cpuPerCore;
      const per = list.length / 16;
      for (let i = 0; i < 16; i++) {
        const a = floor(i * per), b = max(a + 1, floor((i + 1) * per));
        let sum = 0;
        for (let j = a; j < b; j++) sum += list[j] || 0;
        sm.cores[i] = lp(sm.cores[i], cl(sum / (b - a), 0, 100), 0.26);
      }
    }

    const lastT = hist.cpu.length ? hist.cpu[hist.cpu.length - 1].t : -99;
    if (nowSec - lastT >= 0.38) {
      const push = (arr, v) => { arr.push({ t: nowSec, v }); while (arr.length > MAX_HIST) arr.shift(); };
      push(hist.cpu, data.cpuLoadPct ?? 0);
      push(hist.gpu, data.gpuLoadPct ?? 0);
      push(hist.mem, (data.mem ?? 0) * 100);
      push(hist.netDn, max(0, data.netDownMBs || 0));
      push(hist.netUp, max(0, data.netUpMBs || 0));
    }
  }

  function fmtRate(mbs, unitMode) {
    const mode = unitMode || window.__netUnit || 'bits';
    const safe = Number.isFinite(mbs) && mbs > 0 ? mbs : 0;
    if (mode === 'bits') {
      // 8x bit-rate (bps / Kbps / Mbps / Gbps, Windows Task Manager convention, 1 decimal)
      const bps = safe * 1048576 * 8;
      if (bps < 1000) return { num: (bps / 1000).toFixed(1), unit: 'KBPS' };
      const kbps = bps / 1000;
      if (kbps < 1000) return { num: kbps.toFixed(1), unit: 'KBPS' };
      const mbps = kbps / 1000;
      if (mbps < 1000) return { num: mbps.toFixed(1), unit: 'MBPS' };
      return { num: (mbps / 1000).toFixed(1), unit: 'GBPS' };
    }
    // 1024-based byte-rate (KB/S / MB/S / GB/S, 1 decimal)
    if (safe < 1) {
      const kb = safe * 1024;
      return { num: kb.toFixed(1), unit: 'KB/S' };
    }
    if (safe < 1024) {
      return { num: safe.toFixed(1), unit: 'MB/S' };
    }
    return { num: (safe / 1024).toFixed(1), unit: 'GB/S' };
  }

  function fmtDiskRate(mbs) {
    return fmtRate(mbs, 'bytes');
  }

  function logScale(v, maxRef) {
    if (!Number.isFinite(v) || v <= 0) return 0;
    return cl(Math.log10(1 + v * 9) / Math.log10(1 + maxRef * 9), 0, 1);
  }

  // =========================================================================
  // AUTHENTIC MERIDIAN 96-BLADE RADIAL DIAL (CLK-style living animation!)
  // =========================================================================
  function drawRadialDial(cx, cy, radius, ratio, wallTime, opts = {}) {
    const COUNT = 96;
    const isClock = !!opts.isClock;
    const phi = isClock ? (mod(opts.worldSec, 60) * TAU / 60) : (cl(ratio, 0, 1) * TAU);
    const scale = radius / 150;
    const headR = 168 * scale;
    const head = [cx + sin(phi) * headR, cy - cos(phi) * headR];

    // Calculate blade clearance using original Meridian physics
    const blade = isClock
      ? (() => {
          const b = Meridian.secondsBlade(cx, cy, [cx + sin(phi) * 168, cy - cos(phi) * 168], wallTime);
          // Scale blade from 150-unit canonical radius to target radius
          return {
            a: b.a,
            head,
            inner: [cx + (b.inner[0] - cx) * scale, cy + (b.inner[1] - cy) * scale]
          };
        })()
      : {
          a: phi,
          head,
          inner: [cx + sin(phi) * radius * 0.56, cy - cos(phi) * radius * 0.56]
        };

    const dimBase = themeColor('#3C4448', '#B8C1C9');
    const idleTone = themeColor('#555F64', '#97A3AE');

    for (let i = 0; i < COUNT; i++) {
      const a = i * TAU / COUNT;
      const h = sin(a * 3 - wallTime * 0.91);
      const tilt = 0.44 + 0.12 * cos(a * 3.0 + wallTime * 0.82);
      const major = i % 8 === 0;
      const indexBump = bell(ang(a, phi), 0.22);
      const rOuter = (149 + indexBump * 7 - (major ? 0 : 6)) * scale;
      const rInner = (149 + indexBump * 7) * (0.60 - 0.08 * h) * scale;

      let col;
      if (isClock) {
        const dist = mod(phi - a, TAU);
        const active = 1 - soft(dist, 0.04, 1.2);
        const baseCol = major ? INK : color(idleTone, METAL, 0.6 + 0.4 * h);
        col = color(baseCol, SIGNAL, active);
      } else {
        // Gauge mode: 0..phi filled with crisp metallic gradient + glowing SIGNAL tip
        const filled = a <= phi + 0.015;
        const nearTip = filled ? (1 - soft(max(0, phi - a), 0.02, 1.05)) : 0;
        const hot = ratio >= (opts.alertAt ?? 0.85);
        if (filled) {
          const fillCol = major ? INK : color(idleTone, METAL, 0.55 + 0.45 * h);
          col = color(fillCol, SIGNAL, hot ? cl(0.45 + 0.55 * nearTip) : nearTip);
        } else {
          col = major ? color(dimBase, METAL, 0.35) : color(GHOST, dimBase, 0.55 + 0.3 * h);
        }
      }

      const alpha = Meridian.secondsClearance(a, blade);
      const p1x = cx + sin(a - tilt) * rInner;
      const p1y = cy - cos(a - tilt) * rInner;
      const p2x = cx + sin(a) * rOuter;
      const p2y = cy - cos(a) * rOuter;
      const lw = max(1.15, (major ? 3.2 : 2.2) * scale);

      if (alpha < 0.999) {
        isolate(alpha, () => ln(p1x, p1y, p2x, p2y, col, lw));
      } else {
        ln(p1x, p1y, p2x, p2y, col, lw);
      }
    }

    // Sweeping indicator needle + glowing dot (original Meridian language)
    if (isClock || ratio > 0.005) {
      ln(blade.inner[0], blade.inner[1], blade.head[0], blade.head[1], SIGNAL, max(1.8, 2.9 * scale));
      dot(blade.head[0], blade.head[1], max(3.0, 6.2 * scale), SIGNAL);
    }

    // Center readout — strictly constrained inside inner safe radius so long text NEVER touches the 96 blades!
    const innerSafeR = radius * 0.49;
    const maxInnerW = innerSafeR * 1.66;
    if (isClock) {
      const sec = mod(opts.worldSec, 60), n = floor(sec);
      const rawH = max(14, 44 * scale);
      const fitW = maxInnerW / max(1, numw('00', rawH, 10));
      const numH = rawH * min(1, fitW, (innerSafeR * 1.25) / rawH);
      const sW = numw('00', numH, 10);
      roll(pad(mod(n - 1, 60)), pad(n), quiet ? 1 : cl((sec - n) / 0.235),
        cx - sW / 2, cy - numH * 0.5, numH, INK, 10.4, 10);
    } else if (opts.centerText != null) {
      const str = String(opts.centerText);
      const hasUnit = !!opts.centerUnit;
      const baseH = min(innerSafeR * (hasUnit ? 0.72 : 0.92), 50 * scale);
      const rawW = numw(str, baseH, 8.5);
      const numH = max(10, baseH * min(1, maxInnerW / max(1, rawW)));
      const unitPxRaw = hasUnit ? cl(numH * 0.42, 7.5, 13.5) : 0;
      const gapY = hasUnit ? max(3, numH * 0.16) : 0;
      const totalH = numH + (hasUnit ? gapY + unitPxRaw : 0);
      const topY = cy - totalH * 0.5;
      nums(str, cx, topY, numH, INK, 'center', 10.2, 8.5);
      if (hasUnit) {
        type(opts.centerUnit, cx, topY + numH + gapY + unitPxRaw * 0.85, unitPxRaw, SIGNAL, 'center', 0.8, 600, 'B', maxInnerW * 0.92);
      }
    }
  }

  // Segmented precision bar (shared visual language)
  function drawSegBar(x, y, w, h, ratio, segments, alertAt = 0.85, secRatio = 0) {
    const gap = max(2, min(3.2, w / segments * 0.22));
    const cw = (w - gap * (segments - 1)) / segments;
    const filled = cl(ratio, 0, 1) * segments;
    const secEnd = cl(ratio + secRatio, 0, 1) * segments;
    const hot = ratio >= alertAt;
    for (let i = 0; i < segments; i++) {
      const bx = x + i * (cw + gap);
      const u = cl(filled - i, 0, 1);
      const s = cl(secEnd - i, 0, 1);
      rect(bx, y, cw, h, GHOST);
      if (u > 0.02) {
        const isHotCell = hot && i >= floor(segments * alertAt);
        const col = isHotCell ? SIGNAL : color(MID, METAL, 0.45 + 0.55 * (i / max(1, segments - 1)));
        rect(bx, y, cw * u, h, col);
      } else if (s > 0.02) {
        rect(bx, y, cw * s, h, color(GHOST, DIM, 0.55));
      }
    }
  }

  function drawRailBar(x, y, w, ratio, hot = false) {
    const p = cl(ratio, 0, 1);
    rect(x, y, w, 2.2, HAIR);
    if (p > 0.004) {
      rect(x, y - 0.3, w * p, 2.8, hot ? SIGNAL : METAL);
      dot(x + w * p, y + 1.1, hot ? 3.2 : 2.4, hot ? SIGNAL : INK);
    }
  }

  // Multi-drive compact industrial list for left column alongside animated dials/rings/ribbons
  function drawStorageLeftList(x, topY, w, availH, disks, isPrimary) {
    const maxCount = isPrimary ? 5 : (availH >= 92 ? 4 : 3);
    const list = (disks && disks.length ? disks : [{ mount: 'C:', usedGB: 0, totalGB: 1, pct: 0 }]).slice(0, maxCount);
    const count = list.length;
    const rowH = cl(availH / max(1, count), 20, isPrimary ? 40 : 32);
    const totalH = rowH * count;
    const startY = topY + max(0, (availH - totalH) * 0.5);
    const showCap = w >= 145;
    const mountPx = cl(rowH * 0.44, 10.5, isPrimary ? 15 : 13);
    const capPx = cl(rowH * 0.38, 9.5, isPrimary ? 13 : 11.5);
    const pctPx = cl(rowH * 0.44, 10.5, isPrimary ? 15 : 13);

    for (let i = 0; i < count; i++) {
      const dk = list[i];
      const hot = dk.pct >= 88;
      const ry = startY + i * rowH + mountPx + 1;
      type(dk.mount, x, ry, mountPx, hot ? SIGNAL : INK, 'left', 0.5, 600, 'B', 36);
      if (showCap) {
        type(`${round(dk.usedGB)}/${round(dk.totalGB)}G`, x + w - 40, ry, capPx, METAL, 'right', 0.2, 500, 'B', max(48, w - 76));
      }
      type(`${round(dk.pct)}%`, x + w, ry, pctPx, hot ? SIGNAL : INK, 'right', 0.2, 600, 'B', 38);
      drawRailBar(x, ry + cl(rowH * 0.20, 4, 7), w, cl(dk.pct / 100, 0, 1), hot);
    }
  }

  // MERIDIAN signature shaded vertical-hatch + smooth curve waveform
  function drawWaveChart(x, y, w, h, seriesArr, maxVal, secondaryArr = null) {
    const base = y + h;
    ln(x, base, x + w, base, HAIR, 1.1);
    if (!seriesArr || seriesArr.length < 2) return;
    const weak = themeColor('#252B2F', '#E3E8EE');
    const strong = themeColor('#707A7E', '#9CA6AF');
    const pts = [];
    for (let i = 0; i < seriesArr.length; i++) {
      const u = i / max(1, seriesArr.length - 1);
      const px = x + w * u;
      const v = cl(seriesArr[i].v / max(0.001, maxVal), 0, 1);
      const py = base - h * v;
      if (i % 2 === 0 && v > 0.01) {
        ln(px, base, px, py, color(weak, strong, 0.25 * u + 0.48 * v), 2.1);
      }
      pts.push([px, py]);
    }
    if (secondaryArr && secondaryArr.length >= 2) {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < secondaryArr.length; i++) {
        const u = i / max(1, secondaryArr.length - 1);
        const px = x + w * u;
        const py = base - h * cl(secondaryArr[i].v / max(0.001, maxVal), 0, 1);
        if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = DIM;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 4]);
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.beginPath();
    pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
    ctx.strokeStyle = METAL;
    ctx.lineWidth = 2.0;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
    const last = pts[pts.length - 1];
    dot(last[0], last[1], 3.8, SIGNAL);
  }

  // =========================================================================
  // METRIC EXTRACTOR — Unified data view for any widget in any style
  // =========================================================================
  function getMetric(id, data, worldSec) {
    const d = data || {};
    switch (id) {
      case 'clock': {
        const base = floor(worldSec / 60);
        const hm = n => pad(mod(floor(n / 60), 24)) + ':' + pad(mod(n, 60));
        return {
          title: I18N.hud('hudClock'), valueNum: hm(base), prevNum: hm(base - 1),
          unit: '', ratio: mod(worldSec, 60) / 60, isClock: true,
          subLeft: signals.date || '', subRight: '24H SYNC', hot: false
        };
      }
      case 'gpu': {
        const vU = Number.isFinite(d.gpuMemoryUsedMB) ? (d.gpuMemoryUsedMB / 1024).toFixed(1) : null;
        const vT = Number.isFinite(d.gpuMemoryTotalMB) ? Math.round(d.gpuMemoryTotalMB / 1024) : null;
        const sub1 = Number.isFinite(d.gpuTempC) ? `${round(d.gpuTempC)}°C` : (vU ? `VRAM ${vU}G` : 'GPU');
        const sub2 = Number.isFinite(d.gpuPowerW) ? `${round(d.gpuPowerW)}W` : (vT ? `/ ${vT} GB` : (d.gpuName || '').replace(/\(TM\)|\(R\)/gi, '').slice(0, 12));
        return {
          title: I18N.hud('hudGpu'), valueNum: String(round(sm.gpu)), unit: '%', ratio: sm.gpu / 100,
          subLeft: sub1, subRight: sub2, hot: sm.gpu >= 85, hist: hist.gpu, histMax: 100
        };
      }
      case 'cpu': {
        const freq = Number.isFinite(d.cpuMHz) ? `${(d.cpuMHz / 1000).toFixed(2)} GHZ` : (d.cpuCores || 'CPU');
        const sub2 = Number.isFinite(d.cpuTempC) ? `${round(d.cpuTempC)}°C` : (d.cpuCores || '');
        return {
          title: I18N.hud('hudCpu'), valueNum: String(round(sm.cpu)), unit: '%', ratio: sm.cpu / 100,
          subLeft: freq, subRight: sub2, hot: sm.cpu >= 85, hist: hist.cpu, histMax: 100
        };
      }
      case 'memory': {
        const u = Number.isFinite(d.memUsedGB) ? d.memUsedGB.toFixed(1) : '--';
        const t = Number.isFinite(d.memTotalGB) ? Math.round(d.memTotalGB) : '--';
        return {
          title: I18N.hud('hudMemory'), valueNum: String(round(sm.mem)), unit: '%', ratio: sm.mem / 100,
          subLeft: `${u} GB`, subRight: `/ ${t} GB`, hot: sm.mem >= 85, hist: hist.mem, histMax: 100
        };
      }
      case 'vram': {
        const u = Number.isFinite(d.gpuMemoryUsedMB) ? (d.gpuMemoryUsedMB / 1024).toFixed(1) : '--';
        const t = Number.isFinite(d.gpuMemoryTotalMB) ? Math.round(d.gpuMemoryTotalMB / 1024) : '--';
        return {
          title: I18N.hud('hudVram'), valueNum: String(round(sm.vram)), unit: '%', ratio: sm.vram / 100,
          secRatio: sm.vramShr / 100,
          subLeft: `${u} / ${t} GB`, subRight: Number.isFinite(d.gpuSharedGB) ? `SHR ${d.gpuSharedGB.toFixed(1)}G` : '',
          hot: sm.vram >= 85
        };
      }
      case 'storage': {
        const disks = Array.isArray(d.disks) ? d.disks : [];
        const d0 = disks[0] || { mount: 'C:', usedGB: 0, totalGB: 1, pct: 0 };
        const rf = fmtDiskRate(sm.diskR), wf = fmtDiskRate(sm.diskW);
        const anyHot = disks.some(dk => dk.pct >= 88);
        const compactSummary = disks.length > 1
          ? disks.slice(0, 4).map(dk => `${dk.mount}${round(dk.pct)}%`).join('  ')
          : `${d0.mount} ${round(d0.usedGB)}/${round(d0.totalGB)}G`;
        return {
          title: I18N.hud('hudStorage'), valueNum: String(round(sm.diskPct)), unit: '%', ratio: sm.diskPct / 100,
          disks, subLeft: compactSummary,
          subRight: `R ${rf.num}  W ${wf.num}`, hot: anyHot || sm.diskPct >= 88
        };
      }
      case 'network': {
        const dn = fmtRate(sm.netDn), up = fmtRate(sm.netUp);
        const total = fmtRate(sm.netDn + sm.netUp);
        let peak = 1.0;
        for (const pt of hist.netDn) peak = max(peak, pt.v);
        for (const pt of hist.netUp) peak = max(peak, pt.v);
        return {
          title: I18N.hud('hudNetwork'), valueNum: dn.num, unit: dn.unit, ratio: logScale(sm.netDn + sm.netUp, 100),
          subLeft: (d.netIface || 'LINK').toUpperCase(), subRight: `${I18N.hud('hudTx')} ${up.num} ${up.unit}`,
          hot: sm.netDn > 20, hist: hist.netDn, histSec: hist.netUp, histMax: max(peak * 1.15, 0.25),
          dnFmt: dn, upFmt: up, totalFmt: total
        };
      }
      case 'cores': {
        return {
          title: I18N.hud('hudCores'), valueNum: String(round(sm.cpu)), unit: '%', ratio: sm.cpu / 100,
          subLeft: d.cpuCores || '16C / 32T', subRight: '16-CH MATRIX', hot: sm.cpu >= 85
        };
      }
      case 'power': {
        const hasBat = d.hasBattery === true && Number.isFinite(d.batteryPct);
        const plugged = d.powerPlugged !== false;
        return {
          title: I18N.hud('hudPower'), valueNum: hasBat ? String(round(sm.bat)) : 'AC', unit: hasBat ? '%' : '',
          ratio: hasBat ? sm.bat / 100 : 1,
          subLeft: hasBat ? (plugged ? (sm.bat >= 99 ? I18N.hud('hudAcLine') : I18N.hud('hudCharging')) : I18N.hud('hudBattery')) : I18N.hud('hudAcLine'),
          subRight: d.uptimeShort ? `UP ${d.uptimeShort}` : '',
          hot: hasBat && !plugged && sm.bat <= 20, hasBat, plugged
        };
      }
      default:
        return { title: id.toUpperCase(), valueNum: '--', unit: '', ratio: 0, subLeft: '', subRight: '' };
    }
  }

  // =========================================================================
  // UNIVERSAL WIDGET SLOT PAINTER (Primary Hero or Secondary Compact)
  // =========================================================================
  function paintWidget(widget, x, y, w, h, data, worldSec, wallSec) {
    const m = getMetric(widget.id, data, worldSec);
    const isPrimary = widget.tier === 'primary';
    const padX = isPrimary ? 22 : 18;
    const padY = isPrimary ? 18 : 14;
    const ix = x + padX, iy = y + padY, iw = max(40, w - padX * 2), ih = max(40, h - padY * 2);

    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();

    // Header row inside slot
    const titlePx = isPrimary ? 18 : 14;
    const bodyY = iy + titlePx + (isPrimary ? 14 : 10);
    const bodyH = max(28, ih - titlePx - (isPrimary ? 18 : 12));
    label(m.title, ix, iy + titlePx, m.hot ? SIGNAL : DIM, 'left', titlePx, 2.0);
    const hideTopSubRight = widget.style === 'bar' || (widget.id === 'network' && ['radial', 'rings', 'ribbon'].includes(widget.style) && iw >= bodyH * 1.35);
    if (m.subRight && !hideTopSubRight) {
      const topR = widget.id === 'network' ? m.subLeft : m.subRight;
      type(topR, ix + iw, iy + titlePx, isPrimary ? 15 : 12.5, METAL, 'right', 0.6, 500, 'B', iw * 0.55);
    } else if (widget.id === 'network' && ['radial', 'rings', 'ribbon'].includes(widget.style)) {
      type(m.subLeft, ix + iw, iy + titlePx, isPrimary ? 14 : 12, METAL, 'right', 1.0, 600, 'B', iw * 0.45);
    }

    // ---- STYLE 1: RADIAL (Original 96-blade Meridian dial!) ----
    if (widget.style === 'radial') {
      if (widget.id === 'clock' && iw >= bodyH * 1.45 && iw >= 330) {
        // Side-by-side: Big rolling HH:MM on left + 96-blade seconds dial on right (classic Meridian layout!)
        const dialR = min(bodyH * 0.44, iw * 0.26);
        const dialCx = ix + iw - dialR - 14;
        const dialCy = bodyY + bodyH * 0.50;
        drawRadialDial(dialCx, dialCy, dialR, m.ratio, wallSec, { isClock: true, worldSec });

        const leftW = max(80, dialCx - dialR - ix - 20);
        const clkH = cl(min(bodyH * 0.42, leftW * 0.30), 34, 86);
        const rollP = quiet ? 1 : cl(mod(worldSec, 60) / 0.49);
        roll(m.prevNum, m.valueNum, rollP, ix, dialCy - clkH * 0.55, clkH, INK, 8.8, 9.6, SIGNAL);
        label(m.subLeft, ix, dialCy + clkH * 0.55 + 22, METAL, 'left', cl(clkH * 0.24, 12, 18), 1.8);
      } else if (iw >= bodyH * 1.35) {
        // Horizontal wide tile (works for BOTH Primary AND Secondary small wide cards!):
        // Text on left + 96-blade radial animation on right (center text preserved & auto-fitted!)
        const dialR = min(bodyH * 0.45, iw * 0.27);
        const dialCx = ix + iw - dialR - 10;
        const dialCy = bodyY + bodyH * 0.50;
        drawRadialDial(dialCx, dialCy, dialR, m.ratio, wallSec, {
          isClock: widget.id === 'clock', worldSec,
          centerText: widget.id === 'clock' ? null : m.valueNum,
          centerUnit: m.unit,
          alertAt: 0.85
        });

        const leftW = max(68, dialCx - dialR - ix - 16);
        if (widget.id === 'network') {
          // Dedicated dual-channel RX (Receive) & TX (Send) readout like Windows Task Manager
          const rowH = min(bodyH * 0.46, 48);
          const topR = dialCy - rowH * 0.92;
          const botR = dialCy + rowH * 0.08;
          const numH = cl(rowH * 0.52, 14, isPrimary ? 30 : 21);
          const lblPx = cl(numH * 0.58, 10, 13);

          // RX (solid signal bar)
          ln(ix + 1.5, topR + 2, ix + 1.5, topR + rowH * 0.78, SIGNAL, 2.4);
          label(I18N.hud('hudRx'), ix + 10, topR + lblPx, DIM, 'left', lblPx, 0.8);
          const rxW = nums(m.dnFmt.num, ix + 10, topR + lblPx + 5, numH, INK, 'left', 10.2, 8);
          type(m.dnFmt.unit, ix + 10 + rxW + 5, topR + lblPx + 5 + numH - 1, cl(numH * 0.58, 10, 14), SIGNAL, 'left', 0.4, 600, 'B', max(30, leftW - rxW - 18));

          // TX (dashed metal bar)
          ctx.save();
          ctx.setLineDash([3, 3]);
          ln(ix + 1.5, botR + 2, ix + 1.5, botR + rowH * 0.78, METAL, 2.2);
          ctx.restore();
          label(I18N.hud('hudTx'), ix + 10, botR + lblPx, DIM, 'left', lblPx, 0.8);
          const txW = nums(m.upFmt.num, ix + 10, botR + lblPx + 5, numH, METAL, 'left', 10.2, 8);
          type(m.upFmt.unit, ix + 10 + txW + 5, botR + lblPx + 5 + numH - 1, cl(numH * 0.58, 10, 14), DIM, 'left', 0.4, 500, 'B', max(30, leftW - txW - 18));
        } else if (widget.id === 'storage' && m.disks && m.disks.length > 1) {
          drawStorageLeftList(ix, bodyY + 2, leftW, bodyH - 4, m.disks, isPrimary);
        } else {
          const bigH = cl(min(bodyH * 0.42, leftW * 0.34), 22, isPrimary ? 72 : 38);
          const fit = min(1, (leftW - 36) / max(1, numw(m.valueNum, bigH, 9)));
          const fh = bigH * fit;
          const numY = dialCy - fh * 0.62;
          const nw = nums(m.valueNum, ix, numY, fh, INK, 'left', 9.2, 9);
          if (m.unit) type(m.unit, ix + nw + 6, numY + fh - 1, cl(fh * 0.46, 11, 28), SIGNAL, 'left', 0, 500, 'B', 56);
          type(m.subLeft, ix, numY + fh + cl(bodyH * 0.16, 16, 24), isPrimary ? 15 : 12.5, METAL, 'left', 0.6, 500, 'B', leftW);
        }
      } else {
        // Compact square / tall tile: centered 96-blade dial
        const dialR = min(bodyH * 0.40, iw * 0.40);
        const dialCx = ix + iw * 0.5;
        const dialCy = bodyY + bodyH * 0.45;
        drawRadialDial(dialCx, dialCy, dialR, m.ratio, wallSec, {
          isClock: widget.id === 'clock', worldSec,
          centerText: widget.id === 'clock' ? null : m.valueNum,
          centerUnit: m.unit
        });
        const cap = widget.id === 'clock'
          ? m.valueNum + '   ' + m.subLeft
          : (widget.id === 'network' ? `RX ${m.dnFmt.num}${m.dnFmt.unit}  ·  TX ${m.upFmt.num}${m.upFmt.unit}` : m.subLeft);
        type(cap, dialCx, bodyY + bodyH - 2, isPrimary ? 14 : 11.5, METAL, 'center', 0.6, 500, 'B', iw);
      }
    }

    // ---- STYLE 2: 3D HARDWARE MODEL (Original SystemDisplay 3D GPU / CPU / RAM!) ----
    else if (widget.style === 'model3d' && (widget.id === 'gpu' || widget.id === 'cpu' || widget.id === 'memory')) {
      const sideBySide = iw >= bodyH * 1.28;
      if (sideBySide) {
        const leftW = iw * 0.40;
        const bigH = cl(min(bodyH * 0.42, leftW * 0.42), 30, 82);
        const numY = bodyY + bodyH * 0.46 - bigH * 0.55;
        const nw = nums(m.valueNum, ix, numY, bigH, INK, 'left', 8.9, 9.5);
        type(m.unit, ix + nw + 8, numY + bigH - 1, bigH * 0.44, SIGNAL, 'left', 0, 500, 'B', 44);
        type(m.subLeft, ix, numY + bigH + 26, isPrimary ? 15.5 : 13, METAL, 'left', 0.6, 500, 'B', leftW);

        const artW = iw - leftW, artH = bodyH;
        const artCx = ix + leftW + artW * 0.50;
        const artCy = bodyY + artH * 0.52;
        if (widget.id === 'gpu') {
          const sc = min(artW / 440, artH / 250) * 1.02;
          SystemDisplay.renderGpu3D(artCx, artCy, sc, sm.gpu, wallSec);
        } else if (widget.id === 'cpu') {
          const sc = min(artW / 320, artH / 240) * 0.96;
          SystemDisplay.renderCpu3D(artCx, artCy, sc, sm.cpu, wallSec);
        } else {
          const sc = min(artW / 320, artH / 250) * 0.92;
          SystemDisplay.renderRam3D(artCx, artCy, sc, sm.mem, wallSec);
        }
      } else {
        const artCx = ix + iw * 0.52;
        const artCy = bodyY + bodyH * 0.42;
        if (widget.id === 'gpu') {
          const sc = min(iw / 430, bodyH * 0.72 / 240);
          SystemDisplay.renderGpu3D(artCx, artCy, sc, sm.gpu, wallSec);
        } else if (widget.id === 'cpu') {
          const sc = min(iw / 310, bodyH * 0.72 / 230);
          SystemDisplay.renderCpu3D(artCx, artCy, sc, sm.cpu, wallSec);
        } else {
          const sc = min(iw / 310, bodyH * 0.72 / 240);
          SystemDisplay.renderRam3D(artCx, artCy, sc, sm.mem, wallSec);
        }
        const numH = cl(bodyH * 0.22, 20, 36);
        const nw = nums(m.valueNum, ix, bodyY + bodyH - numH - 2, numH, INK, 'left', 10, 9);
        type(m.unit, ix + nw + 5, bodyY + bodyH - 3, numH * 0.55, SIGNAL, 'left', 0, 500, 'B', 36);
        type(m.subLeft, ix + iw, bodyY + bodyH - 4, 13, METAL, 'right', 0.4, 500, 'B', iw * 0.55);
      }
    }

    // ---- STYLE 2B: ORIGINAL PULSE 3D FLOWING RIBBON (Screenshot 3!) ----
    else if (widget.style === 'ribbon') {
      if (iw >= bodyH * 1.35) {
        const leftW = iw * (isPrimary ? 0.36 : 0.40);
        const rx = ix + leftW + 8, rw = iw - leftW - 8;
        if (widget.id === 'network') {
          const rowH = min(bodyH * 0.46, 48);
          const topR = bodyY + bodyH * 0.5 - rowH * 0.92;
          const botR = bodyY + bodyH * 0.5 + rowH * 0.08;
          const numH = cl(rowH * 0.52, 14, isPrimary ? 28 : 20);
          const lblPx = cl(numH * 0.58, 10, 13);
          ln(ix + 1.5, topR + 2, ix + 1.5, topR + rowH * 0.78, SIGNAL, 2.4);
          label(I18N.hud('hudRx'), ix + 10, topR + lblPx, DIM, 'left', lblPx, 0.8);
          const rxW = nums(m.dnFmt.num, ix + 10, topR + lblPx + 5, numH, INK, 'left', 10.2, 8);
          type(m.dnFmt.unit, ix + 10 + rxW + 5, topR + lblPx + 5 + numH - 1, cl(numH * 0.58, 10, 14), SIGNAL, 'left', 0.4, 600, 'B', max(28, leftW - rxW - 18));
          ctx.save(); ctx.setLineDash([3, 3]);
          ln(ix + 1.5, botR + 2, ix + 1.5, botR + rowH * 0.78, METAL, 2.2); ctx.restore();
          label(I18N.hud('hudTx'), ix + 10, botR + lblPx, DIM, 'left', lblPx, 0.8);
          const txW = nums(m.upFmt.num, ix + 10, botR + lblPx + 5, numH, METAL, 'left', 10.2, 8);
          type(m.upFmt.unit, ix + 10 + txW + 5, botR + lblPx + 5 + numH - 1, cl(numH * 0.58, 10, 14), DIM, 'left', 0.4, 500, 'B', max(28, leftW - txW - 18));
        } else if (widget.id === 'storage' && m.disks && m.disks.length > 1) {
          drawStorageLeftList(ix, bodyY + 2, leftW, bodyH - 4, m.disks, isPrimary);
        } else {
          const bigH = cl(min(bodyH * 0.42, leftW * 0.42), 22, isPrimary ? 74 : 38);
          const fh = bigH * min(1, (leftW - 32) / max(1, numw(m.valueNum, bigH, 9)));
          const numY = bodyY + bodyH * 0.48 - fh * 0.58;
          const nw = nums(m.valueNum, ix, numY, fh, INK, 'left', 9.0, 9);
          if (m.unit) type(m.unit, ix + nw + 6, numY + fh - 1, cl(fh * 0.46, 11, 28), SIGNAL, 'left', 0, 500, 'B', 44);
          type(m.subLeft, ix, numY + fh + cl(bodyH * 0.16, 16, 24), isPrimary ? 15 : 12.5, METAL, 'left', 0.6, 500, 'B', leftW);
        }
        MeridianFX.drawPulseRibbon(rx, bodyY, rw, bodyH, m.ratio, wallSec, { compact: !isPrimary });
      } else {
        MeridianFX.drawPulseRibbon(ix, bodyY, iw, bodyH * 0.70, m.ratio, wallSec, { compact: !isPrimary });
        const numH = cl(bodyH * 0.22, 18, 34);
        const nw = nums(m.valueNum, ix, bodyY + bodyH - numH - 2, numH, INK, 'left', 10, 9);
        if (m.unit) type(m.unit, ix + nw + 5, bodyY + bodyH - 3, numH * 0.55, SIGNAL, 'left', 0, 500, 'B', 38);
        type(m.subLeft, ix + iw, bodyY + bodyH - 4, 12.5, METAL, 'right', 0.4, 500, 'B', iw * 0.55);
      }
    }

    // ---- STYLE 2C: ORIGINAL ALIGN CONCENTRIC RETICLE RINGS (Screenshot 1!) ----
    else if (widget.style === 'rings') {
      if (iw >= bodyH * 1.35) {
        const dialR = min(bodyH * 0.45, iw * 0.27);
        const dialCx = ix + iw - dialR - 10;
        const dialCy = bodyY + bodyH * 0.50;
        MeridianFX.drawAlignRings(dialCx, dialCy, dialR, m.ratio, wallSec, {
          alwaysConcentric: true,
          centerText: null // Keep iconic crisp crosshair + SIGNAL dot when text is on left!
        });
        const leftW = max(68, dialCx - dialR - ix - 16);
        if (widget.id === 'network') {
          const rowH = min(bodyH * 0.46, 48);
          const topR = dialCy - rowH * 0.92, botR = dialCy + rowH * 0.08;
          const numH = cl(rowH * 0.52, 14, isPrimary ? 28 : 20), lblPx = cl(numH * 0.58, 10, 13);
          ln(ix + 1.5, topR + 2, ix + 1.5, topR + rowH * 0.78, SIGNAL, 2.4);
          label(I18N.hud('hudRx'), ix + 10, topR + lblPx, DIM, 'left', lblPx, 0.8);
          const rxW = nums(m.dnFmt.num, ix + 10, topR + lblPx + 5, numH, INK, 'left', 10.2, 8);
          type(m.dnFmt.unit, ix + 10 + rxW + 5, topR + lblPx + 5 + numH - 1, cl(numH * 0.58, 10, 14), SIGNAL, 'left', 0.4, 600, 'B', max(28, leftW - rxW - 18));
          ctx.save(); ctx.setLineDash([3, 3]);
          ln(ix + 1.5, botR + 2, ix + 1.5, botR + rowH * 0.78, METAL, 2.2); ctx.restore();
          label(I18N.hud('hudTx'), ix + 10, botR + lblPx, DIM, 'left', lblPx, 0.8);
          const txW = nums(m.upFmt.num, ix + 10, botR + lblPx + 5, numH, METAL, 'left', 10.2, 8);
          type(m.upFmt.unit, ix + 10 + txW + 5, botR + lblPx + 5 + numH - 1, cl(numH * 0.58, 10, 14), DIM, 'left', 0.4, 500, 'B', max(28, leftW - txW - 18));
        } else if (widget.id === 'storage' && m.disks && m.disks.length > 1) {
          drawStorageLeftList(ix, bodyY + 2, leftW, bodyH - 4, m.disks, isPrimary);
        } else {
          const bigH = cl(min(bodyH * 0.42, leftW * 0.34), 22, isPrimary ? 72 : 38);
          const fh = bigH * min(1, (leftW - 36) / max(1, numw(m.valueNum, bigH, 9)));
          const numY = dialCy - fh * 0.62;
          const nw = nums(m.valueNum, ix, numY, fh, INK, 'left', 9.2, 9);
          if (m.unit) type(m.unit, ix + nw + 6, numY + fh - 1, cl(fh * 0.46, 11, 28), SIGNAL, 'left', 0, 500, 'B', 56);
          type(m.subLeft, ix, numY + fh + cl(bodyH * 0.16, 16, 24), isPrimary ? 15 : 12.5, METAL, 'left', 0.6, 500, 'B', leftW);
        }
      } else {
        const dialR = min(bodyH * 0.40, iw * 0.40);
        const dialCx = ix + iw * 0.5, dialCy = bodyY + bodyH * 0.45;
        MeridianFX.drawAlignRings(dialCx, dialCy, dialR, m.ratio, wallSec, {
          alwaysConcentric: true, centerText: m.valueNum, centerUnit: m.unit
        });
        type(m.subLeft, dialCx, bodyY + bodyH - 2, isPrimary ? 14 : 11.5, METAL, 'center', 0.6, 500, 'B', iw);
      }
    }

    // ---- STYLE 2D: ORIGINAL QUANTUM WARP TUNNEL (Screenshot 2!) ----
    else if (widget.style === 'tunnel') {
      MeridianFX.drawQuantumTunnel(ix, bodyY, iw, bodyH, wallSec, {
        compact: !isPrimary,
        speedRatio: widget.id === 'clock' ? cl(max(sm.cpu, sm.gpu) / 100, 0.18, 1) : cl(m.ratio, 0.15, 1),
        hubRadius: isPrimary ? 185 : 195,
        topLabel: widget.id === 'clock' ? (signals.date || 'LOCAL') : m.title,
        centerText: m.valueNum,
        prevText: widget.id === 'clock' ? m.prevNum : null,
        rollPhase: widget.id === 'clock' ? (quiet ? 1 : cl(mod(worldSec, 60) / 0.52)) : null,
        bottomLabel: widget.id === 'clock' ? 'QUANTUM' : (m.unit || m.subLeft)
      });
    }

    // ---- STYLE 3: LIVE WAVEFORM CURVE (MERIDIAN shaded hatch + trace) ----
    else if (widget.style === 'wave') {
      const numH = cl(bodyH * (isPrimary ? 0.30 : 0.27), 22, isPrimary ? 54 : 32);
      if (widget.id === 'network') {
        // Show both RX (Receive) and TX (Send) cleanly above dual-trace waveform
        ln(ix + 1.5, bodyY + 3, ix + 1.5, bodyY + numH, SIGNAL, 2.2);
        const rxW = nums(m.dnFmt.num, ix + 9, bodyY + 2, numH, INK, 'left', 9.8, 8.5);
        type(m.dnFmt.unit, ix + 9 + rxW + 5, bodyY + numH + 1, cl(numH * 0.48, 11, 20), SIGNAL, 'left', 0.2, 600, 'B', 58);

        const txX = ix + iw * 0.54;
        ctx.save(); ctx.setLineDash([3, 3]);
        ln(txX, bodyY + 3, txX, bodyY + numH, METAL, 2.0);
        ctx.restore();
        const txH = numH * 0.86;
        const txW = nums(m.upFmt.num, txX + 8, bodyY + 2 + (numH - txH) * 0.6, txH, METAL, 'left', 9.8, 8.5);
        type(m.upFmt.unit, txX + 8 + txW + 5, bodyY + numH + 1, cl(txH * 0.50, 10, 18), DIM, 'left', 0.2, 500, 'B', 56);
      } else {
        const nw = nums(m.valueNum, ix, bodyY + 2, numH, INK, 'left', 9.8, 9);
        type(m.unit, ix + nw + 7, bodyY + numH + 1, numH * 0.48, SIGNAL, 'left', 0.2, 500, 'B', 64);
        type(m.subLeft, ix + iw, bodyY + numH, isPrimary ? 15 : 12.5, METAL, 'right', 0.4, 500, 'B', iw * 0.48);
      }

      const chartY = bodyY + numH + (isPrimary ? 18 : 12);
      const chartH = max(24, bodyY + bodyH - chartY - 4);
      drawWaveChart(ix, chartY, iw, chartH, m.hist || hist.cpu, m.histMax || 100, m.histSec || null);
    }

    // ---- STYLE 4: PRECISION SEGMENTED BAR / CORE MATRIX / DRIVES ----
    else if (widget.style === 'bar') {
      if (widget.id === 'cores') {
        type(m.subLeft, ix + iw, iy + titlePx, isPrimary ? 14 : 12, METAL, 'right', 0.6, 500, 'B', iw * 0.55);
        const nC = 16, gap = max(2.5, iw * 0.012);
        const cw = (iw - gap * (nC - 1)) / nC;
        const barH = max(26, bodyH - 18);
        ln(ix, bodyY + barH, ix + iw, bodyY + barH, HAIR, 1.0);
        for (let i = 0; i < nC; i++) {
          const v = cl(sm.cores[i] / 100, 0, 1);
          const bx = ix + i * (cw + gap), bh = max(2, barH * v);
          rect(bx, bodyY, cw, barH, GHOST);
          rect(bx, bodyY + barH - bh, cw, bh, v >= 0.82 ? SIGNAL : color(MID, METAL, 0.35 + 0.65 * v));
          rect(bx, bodyY + barH - bh, cw, 1.8, v >= 0.82 ? INK : color(METAL, INK, v));
        }
        type(`AVG ${round(sm.cpu)}%`, ix, bodyY + barH + 16, 12, METAL, 'left', 0.8, 500, 'B', 90);
        type('16-CH TOPOLOGY', ix + iw, bodyY + barH + 16, 11.5, MID, 'right', 1.0, 500, 'B', 130);
      } else if (widget.id === 'storage') {
        const disks = (m.disks && m.disks.length ? m.disks : [{ mount: 'C:', usedGB: 0, totalGB: 1, pct: 0 }]).slice(0, isPrimary ? 4 : 3);
        type(`${disks.length} VOL`, ix + iw, iy + titlePx, 12, MID, 'right', 0.8, 500, 'B', 70);
        const rowH = min(36, (bodyH - 24) / max(1, disks.length));
        let dy = bodyY + 12;
        for (const d of disks) {
          const hot = d.pct >= 88;
          type(d.mount, ix, dy, 13, hot ? SIGNAL : INK, 'left', 0.6, 600, 'B', 38);
          type(`${round(d.usedGB)}/${round(d.totalGB)} GB`, ix + iw - 38, dy, 12, METAL, 'right', 0.2, 500, 'B', 120);
          type(`${round(d.pct)}%`, ix + iw, dy, 12.5, hot ? SIGNAL : INK, 'right', 0.2, 600, 'B', 36);
          drawSegBar(ix, dy + 6, iw, 5.5, d.pct / 100, 22, 0.88);
          dy += rowH;
        }
        const ioY = bodyY + bodyH - 8;
        const hw = (iw - 14) / 2;
        const rf = fmtDiskRate(sm.diskR), wf = fmtDiskRate(sm.diskW);
        label('R', ix, ioY - 5, DIM, 'left', 11, 1);
        type(`${rf.num} ${rf.unit}`, ix + hw, ioY - 5, 11.5, METAL, 'right', 0.2, 500, 'B', hw - 14);
        drawRailBar(ix, ioY + 1, hw, logScale(sm.diskR, 600), sm.diskR > 40);
        label('W', ix + hw + 14, ioY - 5, DIM, 'left', 11, 1);
        type(`${wf.num} ${wf.unit}`, ix + iw, ioY - 5, 11.5, METAL, 'right', 0.2, 500, 'B', hw - 14);
        drawRailBar(ix + hw + 14, ioY + 1, hw, logScale(sm.diskW, 600), sm.diskW > 40);
      } else if (widget.id === 'network') {
        type(m.subLeft, ix + iw, iy + titlePx, 12, METAL, 'right', 1.0, 600, 'B', 100);
        const midY = bodyY + bodyH * 0.45;
        label(I18N.hud('hudRx'), ix, bodyY + 14, DIM, 'left', 11.5, 1.0);
        type(`${m.dnFmt.num} ${m.dnFmt.unit}`, ix + iw, bodyY + 14, 14, INK, 'right', 0.3, 600, 'B', 140);
        drawSegBar(ix, bodyY + 22, iw, 7, logScale(sm.netDn, 120), 22, 0.85);

        label(I18N.hud('hudTx'), ix, midY + 16, DIM, 'left', 11.5, 1.0);
        type(`${m.upFmt.num} ${m.upFmt.unit}`, ix + iw, midY + 16, 13.5, METAL, 'right', 0.3, 500, 'B', 140);
        drawRailBar(ix, midY + 25, iw, logScale(sm.netUp, 120), false);
      } else {
        // Generic segmented bar (VRAM, POWER, CPU, GPU, MEMORY)
        type(m.subLeft, ix + iw, iy + titlePx, isPrimary ? 14 : 12, METAL, 'right', 0.4, 500, 'B', iw * 0.58);
        const numH = cl(bodyH * 0.34, 24, isPrimary ? 54 : 34);
        const nw = nums(m.valueNum, ix, bodyY + 4, numH, INK, 'left', 9.8, 9);
        if (m.unit) type(m.unit, ix + nw + 7, bodyY + numH + 3, numH * 0.48, SIGNAL, 'left', 0, 500, 'B', 44);
        if (m.subRight) type(m.subRight, ix + iw, bodyY + numH + 2, 12, DIM, 'right', 0.4, 500, 'B', iw * 0.45);

        const barY = bodyY + numH + (isPrimary ? 24 : 16);
        const barH = isPrimary ? 12 : 8;
        drawSegBar(ix, barY, iw, barH, m.ratio, isPrimary ? 28 : 20, widget.id === 'power' ? 1.1 : 0.85, m.secRatio || 0);
        if (widget.id === 'vram' && Number.isFinite(data?.swapTotalGB)) {
          const swY = barY + barH + 18;
          if (swY + 10 <= bodyY + bodyH) {
            label('SWAP', ix, swY, MID, 'left', 11, 1.3);
            type(`${(data.swapUsedGB || 0).toFixed(1)} / ${Math.round(data.swapTotalGB)} GB`, ix + iw, swY, 11.5, METAL, 'right', 0.2, 500, 'B', 130);
            drawRailBar(ix, swY + 6, iw, sm.swap / 100, sm.swap >= 85);
          }
        }
      }
    }

    // ---- STYLE 5: MINIMAL NUMERIC ROLLER (Pure MERIDIAN typography) ----
    else {
      if (widget.id === 'network') {
        const halfH = bodyH * 0.48;
        const numH = cl(halfH * 0.54, 16, isPrimary ? 44 : 26);
        const lblPx = cl(numH * 0.48, 10, 14);
        ln(ix + 1.5, bodyY + 4, ix + 1.5, bodyY + halfH - 4, SIGNAL, 2.4);
        label(I18N.hud('hudRx'), ix + 10, bodyY + lblPx + 2, DIM, 'left', lblPx, 0.8);
        const rxW = nums(m.dnFmt.num, ix + 10, bodyY + lblPx + 8, numH, INK, 'left', 9.6, 8.5);
        type(m.dnFmt.unit, ix + 10 + rxW + 6, bodyY + lblPx + 8 + numH - 1, cl(numH * 0.52, 11, 20), SIGNAL, 'left', 0.3, 600, 'B', 64);

        const y2 = bodyY + halfH + 4;
        ctx.save(); ctx.setLineDash([3, 3]);
        ln(ix + 1.5, y2 + 2, ix + 1.5, y2 + halfH - 6, METAL, 2.2);
        ctx.restore();
        label(I18N.hud('hudTx'), ix + 10, y2 + lblPx + 2, DIM, 'left', lblPx, 0.8);
        const txW = nums(m.upFmt.num, ix + 10, y2 + lblPx + 8, numH, METAL, 'left', 9.6, 8.5);
        type(m.upFmt.unit, ix + 10 + txW + 6, y2 + lblPx + 8 + numH - 1, cl(numH * 0.52, 11, 20), DIM, 'left', 0.3, 500, 'B', 64);
      } else if (widget.id === 'storage' && m.disks && m.disks.length > 1) {
        const list = m.disks.slice(0, isPrimary ? 4 : 3);
        const cols = iw >= 260 ? list.length : min(2, list.length);
        const rows = Math.ceil(list.length / cols);
        const cellW = (iw - (cols - 1) * 14) / cols;
        const cellH = bodyH / rows;
        const numH = cl(min(cellH * 0.42, cellW * 0.34), 18, isPrimary ? 44 : 28);
        for (let i = 0; i < list.length; i++) {
          const dk = list[i];
          const hot = dk.pct >= 88;
          const col = i % cols, row = floor(i / cols);
          const cx = ix + col * (cellW + 14);
          const cy = bodyY + row * cellH + max(2, (cellH - numH - 28) * 0.5);
          type(dk.mount, cx, cy + 12, 12, hot ? SIGNAL : DIM, 'left', 0.8, 600, 'B', 38);
          const nw = nums(String(round(dk.pct)), cx, cy + 18, numH, hot ? SIGNAL : INK, 'left', 9.5, 9);
          type('%', cx + nw + 4, cy + 18 + numH - 1, cl(numH * 0.48, 10, 18), SIGNAL, 'left', 0, 500, 'B', 22);
          type(`${round(dk.usedGB)}/${round(dk.totalGB)}G`, cx, cy + 18 + numH + 14, 11, METAL, 'left', 0.2, 500, 'B', cellW);
        }
      } else {
        const bigH = cl(min(bodyH * 0.52, iw * (widget.id === 'clock' ? 0.24 : 0.30)), 28, isPrimary ? 88 : 50);
        const cy = bodyY + bodyH * 0.46 - bigH * 0.5;
        if (widget.id === 'clock') {
          const rollP = quiet ? 1 : cl(mod(worldSec, 60) / 0.49);
          roll(m.prevNum, m.valueNum, rollP, ix, cy, bigH, INK, 8.8, 9.5, SIGNAL);
        } else {
          const nw = nums(m.valueNum, ix, cy, bigH, INK, 'left', 9.0, 9.5);
          if (m.unit) type(m.unit, ix + nw + 8, cy + bigH - 1, bigH * 0.44, SIGNAL, 'left', 0, 500, 'B', 64);
        }
        type(m.subLeft, ix, cy + bigH + 22, isPrimary ? 15 : 12.5, METAL, 'left', 0.7, 500, 'B', iw);
      }
    }

    ctx.restore();
  }

  // Interactive hitboxes (bottom stage rail + top-right settings button)
  let hitboxes = [];
  function getHitboxes() { return hitboxes; }

  // =========================================================================
  // MAIN RESPONSIVE OVERVIEW RENDERER (4 aspect tiers: ultrawide/wide/square/portrait)
  // =========================================================================
  function draw(data, cw, ch, worldSec, wallSec, config, meta) {
    hitboxes = [];
    const ar = cw / max(1, ch);
    const widgets = sanitizeWidgets(config?.widgets).filter(w => w.enabled);
    const primaries = widgets.filter(w => w.tier === 'primary');
    const secondaries = widgets.filter(w => w.tier === 'secondary');

    // Logical artboard adapts smoothly to aspect ratio without stretching
    let LW, LH;
    if (ar >= 2.15) { LW = round(680 * cl(ar, 2.15, 3.3)); LH = 680; }
    else if (ar >= 1.42) { LW = 1280; LH = round(1280 / ar); }
    else if (ar >= 1.07) { LW = 1040; LH = round(1040 / ar); }
    else { LW = 720; LH = round(720 / max(0.45, ar)); }

    const scale = min(cw / LW, ch / LH);
    const ox = (cw - LW * scale) * 0.5;
    const oy = (ch - LH * scale) * 0.5;

    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    const PAD = 28;
    const IW = LW - PAD * 2;
    const HEAD_H = 62;
    const FOOT_H = 38;

    // 1. HEADER RAIL
    Meridian.emblem(ctx, PAD + 14, 34, 15, SIGNAL);
    pageTitle(I18N.hud('hudOverview'), PAD + 42, 42, INK, 340);

    const isLive = meta?.source === 'live';
    const liveX = PAD + 378;
    if (LW >= 880) {
      dot(liveX, 34, 3.2, isLive ? SIGNAL : DIM);
      label(isLive ? 'LIVE' : 'DEMO', liveX + 10, 40, isLive ? SIGNAL : DIM, 'left', 13, 1.8);
    }

    // Right side of header: subtle SETTINGS trigger + local clock
    const setW = 92;
    const setX = LW - PAD - setW;
    label(I18N.hud('hudSettings'), LW - PAD, 40, meta?.hoverSettings ? SIGNAL : METAL, 'right', 13.5, 1.8);
    if (meta?.hoverSettings) ln(setX + 12, 46, LW - PAD, 46, SIGNAL, 1.5);
    hitboxes.push({
      action: 'settings',
      x: ox + setX * scale, y: oy + 16 * scale, w: setW * scale, h: 36 * scale
    });

    const minute = floor(worldSec / 60);
    const hm = n => pad(mod(floor(n / 60), 24)) + ':' + pad(mod(n, 60));
    const clkRight = setX - 24;
    const clkStr = hm(minute);
    const clkW = numw(clkStr, 22, 9.5);
    roll(hm(minute - 1), clkStr, quiet ? 1 : cl(mod(worldSec, 60) / 0.55),
      clkRight - clkW, 20, 22, INK, 10.2, 9.5, SIGNAL);
    if (LW >= 960 && signals.date) {
      label(signals.date, clkRight - clkW - 18, 40, DIM, 'right', 13.5, 1.6);
    }

    ln(PAD, HEAD_H, LW - PAD, HEAD_H, HAIR, 1.15);

    // 2. COMPUTE TIER 1 (PRIMARY HERO) & TIER 2 (SECONDARY GRID) RECTANGLES
    const contentTop = HEAD_H + 8;
    const contentH = max(200, LH - HEAD_H - FOOT_H - 16);
    const hasPri = primaries.length > 0;
    const hasSec = secondaries.length > 0;

    let priH = 0, secH = 0;
    if (hasPri && hasSec) {
      priH = round(contentH * (ar < 1.07 ? 0.48 : 0.54));
      secH = contentH - priH - 12;
    } else if (hasPri) {
      priH = contentH;
    } else if (hasSec) {
      secH = contentH;
    }

    // Paint Tier 1 Primary Hero Row(s)
    if (hasPri) {
      const pCols = ar < 1.07
        ? min(primaries.length, 2)
        : ar < 1.42
          ? min(primaries.length, 2)
          : min(primaries.length, ar >= 2.15 ? 4 : 3);
      const pRows = Math.ceil(primaries.length / pCols);
      const cellH = priH / pRows;
      for (let r = 0; r < pRows; r++) {
        const rowItems = primaries.slice(r * pCols, (r + 1) * pCols);
        const cellW = IW / rowItems.length;
        const ry = contentTop + r * cellH;
        if (r > 0) ln(PAD, ry, LW - PAD, ry, HAIR, 1.0);
        for (let i = 0; i < rowItems.length; i++) {
          const rx = PAD + i * cellW;
          if (i > 0) ln(rx, ry + 14, rx, ry + cellH - 14, HAIR, 1.0);
          paintWidget(rowItems[i], rx, ry, cellW, cellH, data, worldSec, wallSec);
        }
      }
    }

    // Horizontal hairline rail separating Primary Hero from Secondary Telemetry
    if (hasPri && hasSec) {
      const sepY = contentTop + priH + 6;
      ln(PAD, sepY, LW - PAD, sepY, HAIR, 1.2);
      ln(PAD, sepY - 3, PAD, sepY + 3, MID, 1.3);
      ln(LW - PAD, sepY - 3, LW - PAD, sepY + 3, MID, 1.3);
    }

    // Paint Tier 2 Secondary Grid
    if (hasSec) {
      const secTop = hasPri ? contentTop + priH + 12 : contentTop;
      const sCols = ar >= 2.15
        ? min(secondaries.length, 6)
        : ar >= 1.42
          ? min(secondaries.length, secondaries.length <= 4 ? secondaries.length : 3)
          : ar >= 1.07
            ? min(secondaries.length, 3)
            : min(secondaries.length, 2);
      const sRows = Math.ceil(secondaries.length / sCols);
      const cellH = secH / sRows;
      for (let r = 0; r < sRows; r++) {
        const rowItems = secondaries.slice(r * sCols, (r + 1) * sCols);
        const cellW = IW / rowItems.length;
        const ry = secTop + r * cellH;
        if (r > 0) ln(PAD, ry, LW - PAD, ry, HAIR, 1.0);
        for (let i = 0; i < rowItems.length; i++) {
          const rx = PAD + i * cellW;
          if (i > 0) ln(rx, ry + 10, rx, ry + cellH - 10, HAIR, 1.0);
          paintWidget(rowItems[i], rx, ry, cellW, cellH, data, worldSec, wallSec);
        }
      }
    }

    // 3. TIER 3 FOOTER BASELINE RAIL (Low-contrast system info + scene switcher)
    const footY = LH - FOOT_H;
    ln(PAD, footY, LW - PAD, footY, HAIR, 1.0);
    const metaBaseY = footY + 24;
    const baseItems = [
      `${I18N.hud('hudUptime')} ${data?.uptimeShort || '--'}`,
      `${I18N.hud('hudProc')} ${data?.procCount || '--'} / ${I18N.hud('hudThr')} ${data?.threadCount || '--'}`,
      Number.isFinite(data?.cpuFanRpm) ? `${I18N.hud('hudFan')} ${round(data.cpuFanRpm)} RPM` : `${data?.refreshHz || 60} HZ`
    ];
    if (LW >= 780) {
      type(baseItems.join('   ·   '), PAD, metaBaseY, 12, MID, 'left', 0.8, 500, 'B', IW * 0.48);
    }

    const stages = [
      { id: 'overview', tag: 'OVW' },
      { id: 'cycle',    tag: 'CYCLE' },
      { id: 'gpu',      tag: 'GPU' },
      { id: 'cpu',      tag: 'CPU' },
      { id: 'ram',      tag: 'RAM' },
      { id: 'tunnel',   tag: 'QT' },
      { id: 'pulse',    tag: 'PLS' },
      { id: 'align',    tag: 'ALG' },
      { id: 'stand',    tag: 'CLK' }
    ];
    const navW = min(440, IW * (LW < 780 ? 1 : 0.52));
    const navX = LW - PAD - navW;
    const itemW = navW / stages.length;
    for (let i = 0; i < stages.length; i++) {
      const st = stages[i], sx = navX + i * itemW;
      const isAct = meta?.stageMode === st.id;
      type(st.tag, sx + itemW * 0.5, metaBaseY, 11, isAct ? SIGNAL : DIM, 'center', 1.1, 600, 'B', itemW - 2);
      if (isAct) rect(sx + itemW * 0.28, metaBaseY + 5, itemW * 0.44, 1.8, SIGNAL);
      hitboxes.push({
        action: 'stage', id: st.id,
        x: ox + sx * scale, y: oy + (footY + 4) * scale, w: itemW * scale, h: (FOOT_H - 4) * scale
      });
    }

    ctx.restore();
  }

  return Object.freeze({
    CATALOG,
    STYLE_LABELS,
    defaultWidgets,
    sanitizeWidgets,
    pushData,
    draw,
    getHitboxes
  });
})();
