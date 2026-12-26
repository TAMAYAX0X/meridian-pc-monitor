'use strict';
// MERIDIAN // SYSTEM — Auxiliary PC Telemetry Deck
// Drawn on the same 2D Canvas with original MERIDIAN kit primitives,
// vector tabular numerals, DisplayTheme palette, and 8px structural rhythm.
const PCDeck = (() => {
  const smooth = {
    cores: new Array(16).fill(0),
    vramPct: 0,
    vramSharedPct: 0,
    swapPct: 0,
    diskRead: 0,
    diskWrite: 0,
    netDown: 0,
    netUp: 0,
    battery: 100,
    disks: []
  };

  const netHist = [];
  const MAX_NET_POINTS = 72; // ~24-36s depending on sample rate

  function pushTelemetry(data, nowSec) {
    if (!data) return;
    const lerp = (cur, next, rate) => !Number.isFinite(next) ? cur : cur + (next - cur) * rate;

    if (Array.isArray(data.cpuPerCore) && data.cpuPerCore.length) {
      const grouped = groupCores(data.cpuPerCore, 16);
      for (let i = 0; i < 16; i++) {
        smooth.cores[i] = lerp(smooth.cores[i], cl(grouped[i], 0, 100), 0.28);
      }
    } else if (Number.isFinite(data.cpuLoadPct)) {
      for (let i = 0; i < 16; i++) {
        const wave = 0.85 + 0.3 * sin(nowSec * 1.4 + i * 0.7);
        smooth.cores[i] = lerp(smooth.cores[i], cl(data.cpuLoadPct * wave, 0, 100), 0.2);
      }
    }

    const vTot = data.gpuMemoryTotalMB > 0 ? data.gpuMemoryTotalMB : 0;
    const vUsed = data.gpuMemoryUsedMB >= 0 ? data.gpuMemoryUsedMB : 0;
    const vShr = data.gpuSharedUsedMB >= 0 ? data.gpuSharedUsedMB : 0;
    const vPct = vTot > 0 ? cl((vUsed / vTot) * 100, 0, 100) : 0;
    const vShrPct = vTot > 0 ? cl((vShr / vTot) * 100, 0, 100 - vPct) : 0;
    smooth.vramPct = lerp(smooth.vramPct, vPct, 0.25);
    smooth.vramSharedPct = lerp(smooth.vramSharedPct, vShrPct, 0.25);

    const swapPct = data.swapTotalGB > 0 ? cl((data.swapUsedGB / data.swapTotalGB) * 100, 0, 100) : 0;
    smooth.swapPct = lerp(smooth.swapPct, swapPct, 0.22);

    smooth.diskRead = lerp(smooth.diskRead, max(0, data.diskReadMBs || 0), 0.3);
    smooth.diskWrite = lerp(smooth.diskWrite, max(0, data.diskWriteMBs || 0), 0.3);
    smooth.netDown = lerp(smooth.netDown, max(0, data.netDownMBs || 0), 0.32);
    smooth.netUp = lerp(smooth.netUp, max(0, data.netUpMBs || 0), 0.32);
    if (Number.isFinite(data.batteryPct)) {
      smooth.battery = lerp(smooth.battery, cl(data.batteryPct, 0, 100), 0.2);
    }

    if (Array.isArray(data.disks)) {
      smooth.disks = data.disks.slice(0, 3).map((d, i) => {
        const prev = smooth.disks[i]?.pct ?? d.pct ?? 0;
        return {
          ...d,
          pct: lerp(prev, cl(d.pct || 0, 0, 100), 0.22)
        };
      });
    }

    const last = netHist.at(-1);
    if (!last || nowSec - last.t >= 0.4) {
      netHist.push({
        t: nowSec,
        down: max(0, data.netDownMBs || 0),
        up: max(0, data.netUpMBs || 0)
      });
      while (netHist.length > MAX_NET_POINTS) netHist.shift();
    }
  }

  function groupCores(list, target) {
    if (list.length === target) return list;
    const out = new Array(target).fill(0);
    if (list.length > target) {
      const per = list.length / target;
      for (let i = 0; i < target; i++) {
        const a = floor(i * per), b = max(a + 1, floor((i + 1) * per));
        let sum = 0;
        for (let j = a; j < b; j++) sum += list[j] || 0;
        out[i] = sum / (b - a);
      }
    } else {
      for (let i = 0; i < target; i++) {
        out[i] = list[floor((i / target) * list.length)] || 0;
      }
    }
    return out;
  }

  function fmtRate(mbs, forceBytes = false) {
    const mode = forceBytes ? 'bytes' : (window.__netUnit || 'bits');
    const safe = Number.isFinite(mbs) && mbs > 0 ? mbs : 0;
    if (mode === 'bits') {
      const bps = safe * 1048576 * 8;
      const kbps = bps / 1000;
      if (kbps < 1000) return { num: kbps.toFixed(1), unit: 'KBPS' };
      const mbps = kbps / 1000;
      if (mbps < 1000) return { num: mbps.toFixed(1), unit: 'MBPS' };
      return { num: (mbps / 1000).toFixed(1), unit: 'GBPS' };
    }
    if (safe < 1) return { num: (safe * 1024).toFixed(1), unit: 'KB/S' };
    if (safe < 1024) return { num: safe.toFixed(1), unit: 'MB/S' };
    return { num: (safe / 1024).toFixed(1), unit: 'GB/S' };
  }

  function logScale(val, maxRef) {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return cl(Math.log10(1 + val * 9) / Math.log10(1 + maxRef * 9), 0, 1);
  }

  // Segmented precision instrument bar (zero rounded pills, zero borders)
  function segmentedBar(x, y, w, h, ratio, segments, alertAt = 0.85, secondaryRatio = 0) {
    const gap = 2.5;
    const cellW = (w - gap * (segments - 1)) / segments;
    const filled = cl(ratio, 0, 1) * segments;
    const secEnd = cl(ratio + secondaryRatio, 0, 1) * segments;
    const hot = ratio >= alertAt;

    for (let i = 0; i < segments; i++) {
      const cx = x + i * (cellW + gap);
      const u = cl(filled - i, 0, 1);
      const s = cl(secEnd - i, 0, 1);
      rect(cx, y, cellW, h, GHOST);
      if (u > 0.02) {
        const isTip = i >= floor(filled) - 1 && hot;
        const baseCol = hot && i >= floor(segments * alertAt)
          ? color(METAL, SIGNAL, cl((i - segments * alertAt) / max(1, segments * (1 - alertAt)) * 0.8 + 0.35))
          : color(MID, METAL, 0.45 + 0.55 * (i / max(1, segments - 1)));
        rect(cx, y, cellW * u, h, isTip ? SIGNAL : baseCol);
      } else if (s > 0.02) {
        rect(cx, y, cellW * s, h, color(GHOST, DIM, 0.55));
      }
    }
  }

  // Fine track bar with glowing terminal dot (matches MERIDIAN JourneyStrip aesthetic)
  function railBar(x, y, w, ratio, hot = false) {
    const p = cl(ratio, 0, 1);
    rect(x, y, w, 2.2, HAIR);
    if (p > 0.004) {
      rect(x, y - 0.3, w * p, 2.8, hot ? SIGNAL : METAL);
      dot(x + w * p, y + 1.1, hot ? 3.2 : 2.5, hot ? SIGNAL : INK);
    }
  }

  // Horizontal section divider with subtle technical tick
  function divider(x, y, w) {
    ln(x, y, x + w, y, HAIR, 1.1);
    ln(x, y - 2.5, x, y + 2.5, MID, 1.2);
    ln(x + w, y - 2.5, x + w, y + 2.5, MID, 1.2);
  }

  // Hitboxes for subtle interactive stage switching at bottom of deck
  let stageHitboxes = [];
  function getHitboxes() { return stageHitboxes; }

  function drawLandscape(data, x, y, w, h, nowSec, meta) {
    stageHitboxes = [];
    // Logical coordinate space for the auxiliary deck: 380 x 630
    const DW = 380, DH = 630;
    const scale = min(w / DW, h / DH);
    const ox = x + (w - DW * scale) * 0.5;
    const oy = y + (h - DH * scale) * 0.5;

    ctx.save();
    // Subtle vertical separation rail between primary stage and auxiliary deck
    ln(x + 0.5, oy + 26 * scale, x + 0.5, oy + (DH - 26) * scale, HAIR, 1.25);

    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    const PAD = 24;
    const IW = DW - PAD * 2; // 332px inner width

    // =========================================================================
    // HEADER: AUXILIARY TELEMETRY + SOURCE INDICATOR
    // =========================================================================
    const isLive = meta?.source === 'live';
    const pulse = 0.55 + 0.45 * sin(nowSec * 3.0);
    dot(PAD + 4, 44, 3.4, isLive ? color(SIGNAL, INK, 0.15 * pulse) : DIM);
    label(I18N.hud('hudSubsystems'), PAD + 16, 50, METAL, 'left', 17, 2.2);
    label(isLive ? 'LIVE' : 'DEMO', PAD + IW, 50, isLive ? SIGNAL : DIM, 'right', 14, 1.8);
    ln(PAD, 64, PAD + IW, 64, HAIR, 1.1);

    // =========================================================================
    // SECTION 1: CPU TOPOLOGY (16-CHANNEL CORE MATRIX) & VRAM / SWAP
    // =========================================================================
    let cy = 92;
    label('CORE TOPOLOGY', PAD, cy, DIM, 'left', 13, 1.8);
    const coreText = data?.cpuCores || '16C / 32T';
    type(coreText, PAD + IW, cy, 13, METAL, 'right', 0.8, 500, 'B', 130);

    // 16 precision vertical bars
    const barTop = cy + 14;
    const barH = 44;
    const nCores = 16;
    const cGap = 4;
    const cW = (IW - cGap * (nCores - 1)) / nCores;
    ln(PAD, barTop + barH, PAD + IW, barTop + barH, HAIR, 1.0);
    for (let i = 0; i < nCores; i++) {
      const v = cl(smooth.cores[i] / 100, 0, 1);
      const bx = PAD + i * (cW + cGap);
      const bh = max(2, barH * v);
      rect(bx, barTop, cW, barH, GHOST);
      const col = v >= 0.82 ? SIGNAL : color(MID, METAL, 0.35 + 0.65 * v);
      rect(bx, barTop + barH - bh, cW, bh, col);
      // Crisp top cap
      rect(bx, barTop + barH - bh, cW, 1.8, v >= 0.82 ? INK : color(METAL, INK, v));
    }

    // VRAM bar (Dedicated + Shared)
    const vrY = barTop + barH + 26;
    const vUsedGB = Number.isFinite(data?.gpuMemoryUsedMB) ? data.gpuMemoryUsedMB / 1024 : null;
    const vTotGB = Number.isFinite(data?.gpuMemoryTotalMB) && data.gpuMemoryTotalMB > 0 ? data.gpuMemoryTotalMB / 1024 : null;
    const vShrGB = Number.isFinite(data?.gpuSharedUsedMB) ? data.gpuSharedUsedMB / 1024 : 0;
    label('VRAM', PAD, vrY, smooth.vramPct >= 85 ? SIGNAL : DIM, 'left', 13, 1.8);
    const vStr = vUsedGB != null
      ? (vTotGB != null ? `${vUsedGB.toFixed(1)} / ${vTotGB.toFixed(0)} GB` : `${vUsedGB.toFixed(1)} GB`)
      : '-- GB';
    type(vStr, PAD + IW, vrY, 13.5, INK, 'right', 0.3, 500, 'B', 180);
    segmentedBar(PAD, vrY + 8, IW, 6.5, smooth.vramPct / 100, 28, 0.85, smooth.vramSharedPct / 100);

    // SWAP bar
    const swY = vrY + 34;
    label('PAGE / SWAP', PAD, swY, DIM, 'left', 12, 1.5);
    const swStr = Number.isFinite(data?.swapUsedGB) && Number.isFinite(data?.swapTotalGB)
      ? `${data.swapUsedGB.toFixed(1)} / ${data.swapTotalGB.toFixed(0)} GB`
      : '--';
    type(swStr, PAD + IW, swY, 12.5, METAL, 'right', 0.3, 500, 'B', 150);
    railBar(PAD, swY + 8, IW, smooth.swapPct / 100, smooth.swapPct >= 85);

    // =========================================================================
    // SECTION 2: STORAGE ARRAY (DRIVE BARS + REALTIME DISK I/O)
    // =========================================================================
    const stDiv = swY + 24;
    divider(PAD, stDiv, IW);

    let sy = stDiv + 24;
    label('STORAGE', PAD, sy, DIM, 'left', 13, 1.8);
    const diskCount = smooth.disks.length;
    type(diskCount ? `${diskCount} VOL` : '--', PAD + IW, sy, 12.5, MID, 'right', 1.0, 500, 'B', 80);

    const disks = smooth.disks.length ? smooth.disks : [
      { mount: 'C:', usedGB: 0, totalGB: 1, pct: 0 }
    ];
    let dy = sy + 20;
    const rowStep = disks.length >= 3 ? 28 : 34;
    for (let i = 0; i < disks.length; i++) {
      const d = disks[i];
      const hot = d.pct >= 88;
      type(d.mount, PAD, dy, 13.5, hot ? SIGNAL : INK, 'left', 0.8, 600, 'B', 42);
      const capStr = `${Math.round(d.usedGB)} / ${Math.round(d.totalGB)} GB`;
      type(capStr, PAD + IW - 42, dy, 12.5, METAL, 'right', 0.2, 500, 'B', 150);
      type(`${Math.round(d.pct)}%`, PAD + IW, dy, 13, hot ? SIGNAL : INK, 'right', 0.2, 600, 'B', 40);
      segmentedBar(PAD, dy + 6, IW, 5.5, d.pct / 100, 24, 0.88);
      dy += rowStep;
    }

    // Disk R/W throughput mini bars (always Byte/s)
    const ioY = dy + 4;
    const halfW = (IW - 16) / 2;
    const rFmt = fmtRate(smooth.diskRead, true);
    const wFmt = fmtRate(smooth.diskWrite, true);
    label('DISK R', PAD, ioY, DIM, 'left', 11.5, 1.4);
    type(`${rFmt.num} ${rFmt.unit}`, PAD + halfW, ioY, 12, smooth.diskRead > 5 ? INK : METAL, 'right', 0.2, 500, 'B', 96);
    railBar(PAD, ioY + 7, halfW, logScale(smooth.diskRead, 600), smooth.diskRead > 40);

    const wx = PAD + halfW + 16;
    label('DISK W', wx, ioY, DIM, 'left', 11.5, 1.4);
    type(`${wFmt.num} ${wFmt.unit}`, wx + halfW, ioY, 12, smooth.diskWrite > 5 ? INK : METAL, 'right', 0.2, 500, 'B', 96);
    railBar(wx, ioY + 7, halfW, logScale(smooth.diskWrite, 600), smooth.diskWrite > 40);

    // =========================================================================
    // SECTION 3: NETWORK TELEMETRY (DOWN/UP + 24s WAVEFORM)
    // =========================================================================
    const netDiv = ioY + 22;
    divider(PAD, netDiv, IW);

    let ny = netDiv + 24;
    label('NETWORK', PAD, ny, DIM, 'left', 13, 1.8);
    const iface = (data?.netIface || 'LINK').toUpperCase();
    type(iface, PAD + IW, ny, 12.5, METAL, 'right', 1.2, 600, 'B', 150);

    const dn = fmtRate(smooth.netDown);
    const up = fmtRate(smooth.netUp);
    const rateY = ny + 28;
    // Left column: RX / 接收 (primary)
    label(I18N.hud('hudRx'), PAD, rateY - 12, DIM, 'left', 11, 1.0);
    const dnW = nums(dn.num, PAD, rateY - 2, 22, INK, 'left', 10.5, 8);
    type(dn.unit, PAD + dnW + 6, rateY + 19, 12, smooth.netDown > 0.5 ? SIGNAL : METAL, 'left', 0.4, 500, 'B', 50);

    // Right column: TX / 发送 (secondary)
    const upX = PAD + halfW + 16;
    label(I18N.hud('hudTx'), upX, rateY - 12, DIM, 'left', 11, 1.0);
    const upW = nums(up.num, upX, rateY - 2, 22, METAL, 'left', 10.5, 8);
    type(up.unit, upX + upW + 6, rateY + 19, 12, DIM, 'left', 0.4, 500, 'B', 50);

    // Waveform box (MERIDIAN style shaded verticals + crisp trace + SIGNAL dot)
    const chartTop = rateY + 30;
    const chartH = 44;
    const chartBase = chartTop + chartH;
    ln(PAD, chartBase, PAD + IW, chartBase, HAIR, 1.1);
    if (netHist.length >= 2) {
      let peak = 1.0; // min 1 MB/s scale floor so idle noise stays calm
      for (const pt of netHist) peak = max(peak, pt.down, pt.up);
      peak = max(peak * 1.15, 0.25);

      const weak = themeColor('#252B2F', '#E3E8EE');
      const strong = themeColor('#6E787D', '#9CA6AF');
      const downPts = [];
      const upPts = [];
      for (let i = 0; i < netHist.length; i++) {
        const u = i / max(1, netHist.length - 1);
        const px = PAD + IW * u;
        const vd = cl(netHist[i].down / peak, 0, 1);
        const vu = cl(netHist[i].up / peak, 0, 1);
        const yd = chartBase - chartH * vd;
        const yu = chartBase - chartH * vu;
        if (i % 2 === 0 && vd > 0.01) {
          ln(px, chartBase, px, yd, color(weak, strong, 0.25 * u + 0.5 * vd), 2.0);
        }
        downPts.push([px, yd]);
        upPts.push([px, yu]);
      }
      // Up trace (dim secondary)
      ctx.save();
      ctx.beginPath();
      upPts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
      ctx.strokeStyle = DIM;
      ctx.lineWidth = 1.25;
      ctx.setLineDash([3, 4]);
      ctx.stroke();
      ctx.restore();

      // Down trace (primary METAL + SIGNAL tip)
      ctx.save();
      ctx.beginPath();
      downPts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
      ctx.strokeStyle = METAL;
      ctx.lineWidth = 1.9;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();

      const lastPt = downPts.at(-1);
      dot(lastPt[0], lastPt[1], 3.4, SIGNAL);
    }

    // =========================================================================
    // SECTION 4: POWER / BATTERY & SYSTEM BASELINE (TERTIARY LOW-CONTRAST)
    // =========================================================================
    const pwDiv = chartBase + 16;
    divider(PAD, pwDiv, IW);

    let py = pwDiv + 22;
    const hasBat = data?.hasBattery === true && Number.isFinite(data?.batteryPct);
    if (hasBat) {
      const plugged = data.powerPlugged !== false;
      const lowBat = !plugged && smooth.battery <= 20;
      label('POWER', PAD, py, lowBat ? SIGNAL : DIM, 'left', 12.5, 1.6);
      const pLabel = plugged ? (smooth.battery >= 99 ? 'AC LINE' : 'CHARGING') : 'BATTERY';
      type(`${pLabel}   ${round(smooth.battery)}%`, PAD + IW, py, 12.5, lowBat ? SIGNAL : INK, 'right', 0.8, 600, 'B', 170);
      // 16-segment battery light bar
      const cells = 16, gap = 3, cw = (IW - gap * (cells - 1)) / cells;
      const lit = (smooth.battery / 100) * cells;
      for (let i = 0; i < cells; i++) {
        const bx = PAD + i * (cw + gap);
        const on = cl(lit - i, 0, 1);
        rect(bx, py + 8, cw, 5, GHOST);
        if (on > 0.05) {
          const col = lowBat ? SIGNAL : (plugged && i === floor(lit - 0.01) ? SIGNAL : METAL);
          rect(bx, py + 8, cw * on, 5, col);
        }
      }
      py += 30;
    } else {
      label('POWER', PAD, py, DIM, 'left', 12.5, 1.6);
      type('AC LINE  /  DESKTOP', PAD + IW, py, 12.5, METAL, 'right', 0.8, 500, 'B', 180);
      py += 20;
    }

    // Tertiary baseline telemetry strip (UPTIME / PROC / DISPLAY or FAN)
    const metaY = min(DH - 42, py + 12);
    const col3 = IW / 3;
    const drawMeta = (idx, k, val) => {
      const mx = PAD + idx * col3;
      label(k, mx, metaY, MID, 'left', 10.5, 1.3);
      type(val, mx, metaY + 15, 12.5, METAL, 'left', 0.3, 500, 'B', col3 - 6);
    };
    drawMeta(0, 'UPTIME', data?.uptimeShort || '--:--');
    drawMeta(1, 'PROC / THR', data?.procCount ? `${data.procCount} / ${data.threadCount || '--'}` : '--');
    const rightMetaK = Number.isFinite(data?.cpuFanRpm) ? 'FAN RPM' : 'DISPLAY';
    const rightMetaV = Number.isFinite(data?.cpuFanRpm)
      ? `${round(data.cpuFanRpm)} RPM`
      : (data?.refreshHz ? `${data.refreshHz} HZ` : 'NOMINAL');
    drawMeta(2, rightMetaK, rightMetaV);

    // Subtle interactive stage dots (bottom-right of deck, ultra low contrast unless active)
    const stages = [
      { id: 'cycle', tag: 'AUTO' },
      { id: 'game', tag: 'OVW' },
      { id: 'gpu', tag: 'GPU' },
      { id: 'cpu', tag: 'CPU' },
      { id: 'ram', tag: 'RAM' },
      { id: 'both', tag: 'DUAL' },
      { id: 'stand', tag: 'CLK' }
    ];
    const barY = DH - 12;
    const itemW = IW / stages.length;
    for (let i = 0; i < stages.length; i++) {
      const st = stages[i];
      const sx = PAD + i * itemW;
      const isMode = meta?.stageMode === st.id;
      const isActivePage = meta?.activePage === st.id;
      const ink = isMode ? SIGNAL : (isActivePage ? INK : MID);
      type(st.tag, sx + itemW * 0.5, barY, 10, ink, 'center', 1.1, 600, 'B', itemW - 2);
      if (isMode || isActivePage) {
        rect(sx + itemW * 0.28, barY + 4, itemW * 0.44, 1.6, isMode ? SIGNAL : METAL);
      }
      stageHitboxes.push({
        id: st.id,
        x: ox + sx * scale,
        y: oy + (barY - 14) * scale,
        w: itemW * scale,
        h: 22 * scale
      });
    }

    ctx.restore();
  }

  // Ultrawide / long-bar secondary display layout (21:9, 32:9, 1920x480 etc.)
  // Two crisp side-by-side columns with zero wasted horizontal void.
  function drawUltrawide(data, x, y, w, h, nowSec, meta) {
    stageHitboxes = [];
    const DW = 640, DH = 630;
    const scale = min(w / DW, h / DH);
    const ox = x + (w - DW * scale) * 0.5;
    const oy = y + (h - DH * scale) * 0.5;

    ctx.save();
    ln(x + 0.5, oy + 26 * scale, x + 0.5, oy + (DH - 26) * scale, HAIR, 1.25);

    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    const PAD = 24;
    const GAP = 28;
    const COLW = (DW - PAD * 2 - GAP) / 2; // 282px per column
    const RCOL = PAD + COLW + GAP;

    // Header spanning both columns
    const isLive = meta?.source === 'live';
    const pulse = 0.55 + 0.45 * sin(nowSec * 3.0);
    dot(PAD + 4, 44, 3.4, isLive ? color(SIGNAL, INK, 0.15 * pulse) : DIM);
    label(I18N.hud('hudSubsystems'), PAD + 16, 50, METAL, 'left', 17, 2.2);
    label(isLive ? 'LIVE TELEMETRY' : 'DEMO', DW - PAD, 50, isLive ? SIGNAL : DIM, 'right', 14, 1.8);
    ln(PAD, 64, DW - PAD, 64, HAIR, 1.1);

    // ---- LEFT COLUMN: CORE TOPOLOGY + VRAM/SWAP + STORAGE ----
    let ly = 94;
    label('CORE TOPOLOGY', PAD, ly, DIM, 'left', 13, 1.8);
    type(data?.cpuCores || '16C / 32T', PAD + COLW, ly, 13, METAL, 'right', 0.8, 500, 'B', 110);

    const barTop = ly + 14, barH = 54, nCores = 16, cGap = 3.5;
    const cW = (COLW - cGap * (nCores - 1)) / nCores;
    ln(PAD, barTop + barH, PAD + COLW, barTop + barH, HAIR, 1.0);
    for (let i = 0; i < nCores; i++) {
      const v = cl(smooth.cores[i] / 100, 0, 1);
      const bx = PAD + i * (cW + cGap), bh = max(2, barH * v);
      rect(bx, barTop, cW, barH, GHOST);
      const col = v >= 0.82 ? SIGNAL : color(MID, METAL, 0.35 + 0.65 * v);
      rect(bx, barTop + barH - bh, cW, bh, col);
      rect(bx, barTop + barH - bh, cW, 1.8, v >= 0.82 ? INK : color(METAL, INK, v));
    }

    const vrY = barTop + barH + 30;
    const vUsedGB = Number.isFinite(data?.gpuMemoryUsedMB) ? data.gpuMemoryUsedMB / 1024 : null;
    const vTotGB = Number.isFinite(data?.gpuMemoryTotalMB) && data.gpuMemoryTotalMB > 0 ? data.gpuMemoryTotalMB / 1024 : null;
    label('VRAM', PAD, vrY, smooth.vramPct >= 85 ? SIGNAL : DIM, 'left', 13, 1.8);
    type(vUsedGB != null ? (vTotGB != null ? `${vUsedGB.toFixed(1)} / ${vTotGB.toFixed(0)} GB` : `${vUsedGB.toFixed(1)} GB`) : '-- GB',
      PAD + COLW, vrY, 13.5, INK, 'right', 0.3, 500, 'B', 150);
    segmentedBar(PAD, vrY + 8, COLW, 7, smooth.vramPct / 100, 24, 0.85, smooth.vramSharedPct / 100);

    const swY = vrY + 36;
    label('PAGE / SWAP', PAD, swY, DIM, 'left', 12, 1.5);
    type(Number.isFinite(data?.swapUsedGB) && Number.isFinite(data?.swapTotalGB)
      ? `${data.swapUsedGB.toFixed(1)} / ${data.swapTotalGB.toFixed(0)} GB` : '--',
      PAD + COLW, swY, 12.5, METAL, 'right', 0.3, 500, 'B', 130);
    railBar(PAD, swY + 8, COLW, smooth.swapPct / 100, smooth.swapPct >= 85);

    const stDiv = swY + 28;
    divider(PAD, stDiv, COLW);
    let sy = stDiv + 24;
    label('STORAGE', PAD, sy, DIM, 'left', 13, 1.8);
    const disks = (Array.isArray(data?.disks) && data.disks.length ? data.disks.slice(0, 4) : smooth.disks);
    type(disks.length ? `${disks.length} VOL` : '--', PAD + COLW, sy, 12.5, MID, 'right', 1.0, 500, 'B', 70);

    let dy = sy + 22;
    const step = disks.length >= 4 ? 34 : 40;
    for (let i = 0; i < disks.length; i++) {
      const d = disks[i], hot = d.pct >= 88;
      type(d.mount, PAD, dy, 13.5, hot ? SIGNAL : INK, 'left', 0.8, 600, 'B', 40);
      type(`${Math.round(d.usedGB)} / ${Math.round(d.totalGB)} GB`, PAD + COLW - 42, dy, 12.5, METAL, 'right', 0.2, 500, 'B', 135);
      type(`${Math.round(d.pct)}%`, PAD + COLW, dy, 13, hot ? SIGNAL : INK, 'right', 0.2, 600, 'B', 38);
      segmentedBar(PAD, dy + 6, COLW, 6, d.pct / 100, 22, 0.88);
      dy += step;
    }

    const ioY = min(DH - 48, dy + 10);
    const halfL = (COLW - 14) / 2;
    const rFmt = fmtRate(smooth.diskRead, true), wFmt = fmtRate(smooth.diskWrite, true);
    label('DISK R', PAD, ioY, DIM, 'left', 11.5, 1.3);
    type(`${rFmt.num} ${rFmt.unit}`, PAD + halfL, ioY, 12, smooth.diskRead > 5 ? INK : METAL, 'right', 0.2, 500, 'B', 82);
    railBar(PAD, ioY + 7, halfL, logScale(smooth.diskRead, 600), smooth.diskRead > 40);
    label('DISK W', PAD + halfL + 14, ioY, DIM, 'left', 11.5, 1.3);
    type(`${wFmt.num} ${wFmt.unit}`, PAD + COLW, ioY, 12, smooth.diskWrite > 5 ? INK : METAL, 'right', 0.2, 500, 'B', 82);
    railBar(PAD + halfL + 14, ioY + 7, halfL, logScale(smooth.diskWrite, 600), smooth.diskWrite > 40);

    // Subtle vertical divider between right columns
    ln(PAD + COLW + GAP * 0.5, 80, PAD + COLW + GAP * 0.5, DH - 40, HAIR, 1.0);

    // ---- RIGHT COLUMN: NETWORK WAVEFORM + POWER + SYSTEM BASELINE ----
    let ry = 94;
    label('NETWORK', RCOL, ry, DIM, 'left', 13, 1.8);
    type((data?.netIface || 'LINK').toUpperCase(), RCOL + COLW, ry, 12.5, METAL, 'right', 1.2, 600, 'B', 130);

    const dn = fmtRate(smooth.netDown), up = fmtRate(smooth.netUp);
    const rateY = ry + 32;
    label(I18N.hud('hudRx'), RCOL, rateY - 12, DIM, 'left', 11, 1.0);
    const dnW = nums(dn.num, RCOL, rateY - 2, 24, INK, 'left', 10.5, 8);
    type(dn.unit, RCOL + dnW + 6, rateY + 21, 12, smooth.netDown > 0.5 ? SIGNAL : METAL, 'left', 0.4, 500, 'B', 50);

    const upX = RCOL + COLW * 0.52;
    label(I18N.hud('hudTx'), upX, rateY - 12, DIM, 'left', 11, 1.0);
    const upW = nums(up.num, upX, rateY - 2, 24, METAL, 'left', 10.5, 8);
    type(up.unit, upX + upW + 6, rateY + 21, 12, DIM, 'left', 0.4, 500, 'B', 50);

    const chartTop = rateY + 38, chartH = 92, chartBase = chartTop + chartH;
    ln(RCOL, chartBase, RCOL + COLW, chartBase, HAIR, 1.1);
    if (netHist.length >= 2) {
      let peak = 1.0;
      for (const pt of netHist) peak = max(peak, pt.down, pt.up);
      peak = max(peak * 1.15, 0.25);
      const weak = themeColor('#252B2F', '#E3E8EE'), strong = themeColor('#6E787D', '#9CA6AF');
      const downPts = [], upPts = [];
      for (let i = 0; i < netHist.length; i++) {
        const u = i / max(1, netHist.length - 1), px = RCOL + COLW * u;
        const vd = cl(netHist[i].down / peak, 0, 1), vu = cl(netHist[i].up / peak, 0, 1);
        const yd = chartBase - chartH * vd, yu = chartBase - chartH * vu;
        if (i % 2 === 0 && vd > 0.01) ln(px, chartBase, px, yd, color(weak, strong, 0.25 * u + 0.5 * vd), 2.0);
        downPts.push([px, yd]); upPts.push([px, yu]);
      }
      ctx.save(); ctx.beginPath();
      upPts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
      ctx.strokeStyle = DIM; ctx.lineWidth = 1.3; ctx.setLineDash([3, 4]); ctx.stroke(); ctx.restore();
      ctx.save(); ctx.beginPath();
      downPts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
      ctx.strokeStyle = METAL; ctx.lineWidth = 2.0; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore();
      dot(...downPts.at(-1), 3.6, SIGNAL);
    }

    const pwDiv = chartBase + 26;
    divider(RCOL, pwDiv, COLW);
    let py = pwDiv + 26;
    const hasBat = data?.hasBattery === true && Number.isFinite(data?.batteryPct);
    if (hasBat) {
      const plugged = data.powerPlugged !== false;
      const lowBat = !plugged && smooth.battery <= 20;
      label('POWER', RCOL, py, lowBat ? SIGNAL : DIM, 'left', 13, 1.6);
      const pLabel = plugged ? (smooth.battery >= 99 ? 'AC LINE' : 'CHARGING') : 'BATTERY';
      type(`${pLabel}   ${round(smooth.battery)}%`, RCOL + COLW, py, 13, lowBat ? SIGNAL : INK, 'right', 0.8, 600, 'B', 160);
      const cells = 16, gap = 3, cw = (COLW - gap * (cells - 1)) / cells;
      const lit = (smooth.battery / 100) * cells;
      for (let i = 0; i < cells; i++) {
        const bx = RCOL + i * (cw + gap), on = cl(lit - i, 0, 1);
        rect(bx, py + 10, cw, 6, GHOST);
        if (on > 0.05) rect(bx, py + 10, cw * on, 6, lowBat ? SIGNAL : (plugged && i === floor(lit - 0.01) ? SIGNAL : METAL));
      }
      py += 44;
    } else {
      label('POWER', RCOL, py, DIM, 'left', 13, 1.6);
      type('AC LINE  /  DESKTOP', RCOL + COLW, py, 13, METAL, 'right', 0.8, 500, 'B', 170);
      py += 30;
    }

    // System baseline grid
    const col2 = COLW / 2;
    const drawCell = (cx, cy, k, v) => {
      label(k, cx, cy, MID, 'left', 11, 1.4);
      type(v, cx, cy + 18, 14, METAL, 'left', 0.4, 500, 'B', col2 - 8);
    };
    drawCell(RCOL, py + 8, 'UPTIME', data?.uptimeShort || '--:--');
    drawCell(RCOL + col2, py + 8, 'PROC / THR', data?.procCount ? `${data.procCount} / ${data.threadCount || '--'}` : '--');
    drawCell(RCOL, py + 58, Number.isFinite(data?.cpuFanRpm) ? 'FAN RPM' : 'DISPLAY',
      Number.isFinite(data?.cpuFanRpm) ? `${round(data.cpuFanRpm)} RPM` : (data?.refreshHz ? `${data.refreshHz} HZ` : 'NOMINAL'));
    drawCell(RCOL + col2, py + 58, 'ADAPTER', (data?.gpuName || 'GPU').replace(/\(TM\)|\(R\)/gi, '').slice(0, 14).toUpperCase());

    // Stage switcher along bottom right column
    const stages = [
      { id: 'cycle', tag: 'AUTO' }, { id: 'game', tag: 'OVW' }, { id: 'gpu', tag: 'GPU' },
      { id: 'cpu', tag: 'CPU' }, { id: 'ram', tag: 'RAM' }, { id: 'both', tag: 'DUAL' }, { id: 'stand', tag: 'CLK' }
    ];
    const barY = DH - 14, itemW = COLW / stages.length;
    for (let i = 0; i < stages.length; i++) {
      const st = stages[i], sx = RCOL + i * itemW;
      const isMode = meta?.stageMode === st.id, isAct = meta?.activePage === st.id;
      type(st.tag, sx + itemW * 0.5, barY, 10.5, isMode ? SIGNAL : (isAct ? INK : MID), 'center', 1.0, 600, 'B', itemW - 2);
      if (isMode || isAct) rect(sx + itemW * 0.25, barY + 4, itemW * 0.5, 1.6, isMode ? SIGNAL : METAL);
      stageHitboxes.push({ id: st.id, x: ox + sx * scale, y: oy + (barY - 14) * scale, w: itemW * scale, h: 22 * scale });
    }

    ctx.restore();
  }

  // Compact horizontal auxiliary bar for portrait & 4:3 / 5:4 square-ish displays
  function drawPortrait(data, x, y, w, h, nowSec, meta) {
    stageHitboxes = [];
    const PW = 780, PH = 210;
    const scale = min(w / PW, h / PH);
    const ox = x + (w - PW * scale) * 0.5;
    const oy = y + (h - PH * scale) * 0.5;

    ctx.save();
    ln(ox + 28 * scale, y + 0.5, ox + (PW - 28) * scale, y + 0.5, HAIR, 1.2);
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    const PAD = 32;
    const colW = (PW - PAD * 2 - 48) / 3;

    // Col 1: Core Matrix + Storage
    label('CORES & STORAGE', PAD, 30, DIM, 'left', 13, 1.7);
    const nC = 16, cg = 2.5, cw = (colW - cg * (nC - 1)) / nC;
    for (let i = 0; i < nC; i++) {
      const v = cl(smooth.cores[i] / 100, 0, 1), bh = max(2, 24 * v);
      rect(PAD + i * (cw + cg), 40, cw, 24, GHOST);
      rect(PAD + i * (cw + cg), 40 + 24 - bh, cw, bh, v >= 0.82 ? SIGNAL : METAL);
    }
    const d0 = smooth.disks[0] || { mount: 'C:', usedGB: 0, totalGB: 1, pct: 0 };
    const d1 = smooth.disks[1];
    type(`${d0.mount}  ${round(d0.pct)}%`, PAD, 92, 13.5, d0.pct >= 88 ? SIGNAL : INK, 'left', 0.6, 600, 'B', 100);
    type(`${round(d0.usedGB)}/${round(d0.totalGB)}G`, PAD + colW, 92, 12.5, METAL, 'right', 0.2, 500, 'B', 110);
    segmentedBar(PAD, 99, colW, 5.5, d0.pct / 100, 18, 0.88);
    if (d1) {
      type(`${d1.mount}  ${round(d1.pct)}%`, PAD, 134, 13.5, d1.pct >= 88 ? SIGNAL : INK, 'left', 0.6, 600, 'B', 100);
      type(`${round(d1.usedGB)}/${round(d1.totalGB)}G`, PAD + colW, 134, 12.5, METAL, 'right', 0.2, 500, 'B', 110);
      segmentedBar(PAD, 141, colW, 5.5, d1.pct / 100, 18, 0.88);
    }

    // Col 2: Network & Disk IO
    const x2 = PAD + colW + 24;
    label('NETWORK', x2, 30, DIM, 'left', 13, 1.7);
    type((data?.netIface || 'LINK').toUpperCase(), x2 + colW, 30, 12, METAL, 'right', 1.0, 600, 'B', 90);
    const dn = fmtRate(smooth.netDown), up = fmtRate(smooth.netUp);
    label('DOWN', x2, 58, DIM, 'left', 11.5, 1.2);
    type(`${dn.num} ${dn.unit}`, x2 + colW, 58, 13.5, INK, 'right', 0.3, 600, 'B', 120);
    railBar(x2, 66, colW, logScale(smooth.netDown, 120), smooth.netDown > 5);
    label('UP', x2, 98, DIM, 'left', 11.5, 1.2);
    type(`${up.num} ${up.unit}`, x2 + colW, 98, 13.5, METAL, 'right', 0.3, 500, 'B', 120);
    railBar(x2, 106, colW, logScale(smooth.netUp, 120), false);
    const rF = fmtRate(smooth.diskRead, true), wF = fmtRate(smooth.diskWrite, true);
    label('DISK IO', x2, 138, MID, 'left', 11, 1.2);
    type(`R ${rF.num}  W ${wF.num}`, x2 + colW, 138, 12, METAL, 'right', 0.2, 500, 'B', 145);

    // Col 3: Power, VRAM & Baseline
    const x3 = x2 + colW + 24;
    label('SYSTEM', x3, 30, DIM, 'left', 13, 1.7);
    const isLive = meta?.source === 'live';
    type(isLive ? 'LIVE' : 'DEMO', x3 + colW, 30, 12.5, isLive ? SIGNAL : DIM, 'right', 1.5, 600, 'B', 70);
    const vU = Number.isFinite(data?.gpuMemoryUsedMB) ? data.gpuMemoryUsedMB / 1024 : null;
    const vT = Number.isFinite(data?.gpuMemoryTotalMB) && data.gpuMemoryTotalMB > 0 ? data.gpuMemoryTotalMB / 1024 : null;
    label('VRAM', x3, 58, smooth.vramPct >= 85 ? SIGNAL : DIM, 'left', 11.5, 1.2);
    type(vU != null ? (vT != null ? `${vU.toFixed(1)}/${vT.toFixed(0)}G` : `${vU.toFixed(1)}G`) : '--', x3 + colW, 58, 13, INK, 'right', 0.2, 500, 'B', 110);
    segmentedBar(x3, 66, colW, 5.5, smooth.vramPct / 100, 16, 0.85, smooth.vramSharedPct / 100);
    if (data?.hasBattery) {
      label('POWER', x3, 98, MID, 'left', 11.5, 1.2);
      type(`${round(smooth.battery)}%`, x3 + colW, 98, 13, INK, 'right', 0.4, 600, 'B', 90);
      segmentedBar(x3, 106, colW, 5.5, smooth.battery / 100, 14, 1.1);
    } else {
      label('PROC', x3, 98, MID, 'left', 11.5, 1.2);
      type(`${data?.procCount || '--'}`, x3 + colW, 98, 13, METAL, 'right', 0.4, 500, 'B', 90);
    }
    label('UPTIME', x3, 138, MID, 'left', 11, 1.2);
    type(data?.uptimeShort || '--:--', x3 + colW, 138, 12.5, METAL, 'right', 0.4, 500, 'B', 110);

    // Compact bottom stage switcher
    const stages = [
      { id: 'cycle', tag: 'AUTO' }, { id: 'game', tag: 'OVW' }, { id: 'gpu', tag: 'GPU' },
      { id: 'cpu', tag: 'CPU' }, { id: 'ram', tag: 'RAM' }, { id: 'both', tag: 'DUAL' }, { id: 'stand', tag: 'CLK' }
    ];
    const barY = PH - 16, span = PW - PAD * 2, itemW = span / stages.length;
    for (let i = 0; i < stages.length; i++) {
      const st = stages[i], sx = PAD + i * itemW;
      const isMode = meta?.stageMode === st.id, isAct = meta?.activePage === st.id;
      type(st.tag, sx + itemW * 0.5, barY, 11.5, isMode ? SIGNAL : (isAct ? INK : MID), 'center', 1.2, 600, 'B', itemW - 4);
      if (isMode || isAct) rect(sx + itemW * 0.3, barY + 4, itemW * 0.4, 1.8, isMode ? SIGNAL : METAL);
      stageHitboxes.push({ id: st.id, x: ox + sx * scale, y: oy + (barY - 14) * scale, w: itemW * scale, h: 24 * scale });
    }

    ctx.restore();
  }

  return Object.freeze({
    pushTelemetry,
    drawLandscape,
    drawUltrawide,
    drawPortrait,
    getHitboxes
  });
})();
