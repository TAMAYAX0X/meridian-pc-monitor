'use strict';
// MERIDIAN // SYSTEM — Original Flight Signature FX Ported for PC Telemetry
// Ported faithfully from NoctiluxM5/MERIDIAN v1.6 (Apache 2.0):
//  1) Pulse Ribbon  (forms.js `pulse` — 48-strand 3D flowing organic ribbon)
//  2) Align Rings   (forms.js `align` + dials.js `launchRings` — concentric reticle rings)
//  3) Quantum Tunnel (dials.js `fly` + `dialFace` — 400-star warp tunnel + depth rings + center HUD)
const MeridianFX = (() => {
  // Deterministic 400-star field identical to original MERIDIAN dials.js
  const stars = Array.from({ length: 400 }, (_, i) => {
    const a = (i + sample(51 + i) * 0.85) * TAU / 400;
    return {
      u: cos(a),
      v: sin(a),
      z: sample(201 + i * 3.1),
      f: sample(i + 1414),
      rho: 55 + 77 * sample(i + 4.3),
      amber: i % 7 === 0
    };
  });

  // =========================================================================
  // 1. ORIGINAL PULSE 3D FLOWING RIBBON (forms.js lines 46-59)
  // =========================================================================
  function drawPulseRibbon(x, y, w, h, loadRatio, wallSec, opts = {}) {
    const ratio = cl(loadRatio || 0, 0, 1);
    const rate = 0.55 + ratio * 1.15; // gentle organic pulse at idle, energetic at load
    const beats = wallSec * rate;
    const energy = 0.42 + 0.58 * ratio;
    const baseTone = themeColor('#4C525A', '#BBC4CE');

    // Original coordinate box: x in [458..902] (width 444), y in [263-194 .. 263+194] (height 388)
    const sx = w / 460;
    const sy = h / 370;
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const segs = opts.compact ? 64 : 104;
    const strandStep = opts.compact ? 2 : 1; // 24 or 48 strands for smooth 60fps even in small tiles

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    for (let k = 0; k < 48; k += strandStep) {
      const wf = k / 47;
      const z = wf - 0.5;
      const pulse = bell(ang(TAU * (beats - 0.48 * (1 - wf)), 0.45), 0.95)
                  + 0.54 * bell(ang(TAU * (beats - 0.48 * (1 - wf)), 2.2), 0.81);
      const col = color(color(baseTone, INK, soft(wf, 0, 0.85)), SIGNAL, soft(wf, 0.65, 0.99));

      ctx.strokeStyle = col;
      ctx.lineWidth = max(0.85, (k > 43 ? 2.45 : 1.52) * min(sx, sy) * 1.15);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'butt';
      ctx.beginPath();
      for (let s = 0; s <= segs; s++) {
        const j = s / segs;
        const r = j - 0.48 - 0.176 * z - 0.045 * sin(wallSec * 1.62 + wf * 3.5);
        const env = pow(max(0, sin(PI * j)), 1.45);
        const freq = sin((r + 0.04) * 12.3 - 2.1 * z + wallSec * 0.63) * Math.exp(-pow(r * 3.13, 2));
        const hh = 194 * Math.tanh((129 * z + (95 + 120 * energy * (0.45 + 0.65 * pulse)) * freq * env + cos(r * 10 + z * 6.6 + wallSec * 1.4) * 29 * env) / 193);
        const px = cx + ((j - 0.5) * 444 + 23 * z) * sx;
        const py = cy + hh * sy;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // =========================================================================
  // 2. ORIGINAL ALIGN CONCENTRIC RETICLE RINGS (forms.js 99-109 + dials.js 52-65)
  // =========================================================================
  function drawAlignRings(cx, cy, radius, ratio, wallSec, opts = {}) {
    const scale = radius / 155;
    const p = cl(ratio || 0, 0, 1);
    const lockMode = opts.alwaysConcentric !== false;
    const breathe = quiet ? 0 : sin(wallSec * 1.35);
    // Smoothly blend between crisp concentric 7-ring reticle (screenshot 1) and gentle orbital breathing
    const lock = lockMode ? (0.86 + 0.14 * cl(p + 0.25)) : soft(p, 0.35, 0.92);
    const spin = quiet ? 0 : wallSec * 0.47 + 0.22 * sin(wallSec * 1.5);

    ctx.save();
    // Subtle outer orbital calibration contours when ratio is low/medium
    const ringCount = 32;
    for (let j = 0; j < ringCount; j++) {
      const keep = j % 6 === 0 || j === 1;
      const alpha = keep ? 1 : (1 - lock) * 0.85;
      if (alpha <= 0.015) continue;
      const u = j / 31;
      const r0 = (150 - 2.12 * j + (keep ? 1.8 * sin(wallSec * 1.6 - j * 0.22) : 0)) * scale;
      const rx = mix((152 - 30 * sin(PI * u)) * scale, r0, lock);
      const ry = mix((38 + 53 * sin(PI * u) + 38 * p) * scale, r0, lock);
      const tilt = mix((u - 0.5) * PI * (1.1 - 0.6 * p) + spin, PI * 1.5, lock);
      const baseTint = j < 5 ? SIGNAL : color(themeColor('#414649', '#B2B9C1'), INK, 0.59 + 0.41 * cos(TAU * u + 1.65 * spin));
      const col = color(baseTint, j === 1 ? SIGNAL : INK, lock);
      const lw = max(1.0, (j === 0 ? 2.7 : j === 1 ? 2.2 : 1.45) * scale);

      isolate(alpha, () => {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.ellipse(cx, cy, max(1, rx), max(1, ry), tilt, 0, TAU);
        ctx.stroke();
      });
    }

    // Active progress arc accent on outermost ring
    if (p > 0.01 && !opts.hideProgressArc) {
      arc(cx, cy, 150 * scale, -PI / 2, -PI / 2 + TAU * p, SIGNAL, max(1.8, 3.0 * scale), 'butt');
    }

    // 4 cardinal SIGNAL ticks outside the outer ring (signature screenshot 1 detail!)
    const tickIn = 143 * scale, tickOut = 165 * scale;
    const tickW = max(1.6, 2.9 * scale);
    for (let k = 0; k < 4; k++) {
      const a = k * PI / 2;
      ln(cx + sin(a) * tickIn, cy - cos(a) * tickIn, cx + sin(a) * tickOut, cy - cos(a) * tickOut, SIGNAL, tickW);
    }

    // Center reticle or center numeric readout
    if (opts.centerText != null) {
      const innerSafeR = radius * 0.42;
      const maxInnerW = innerSafeR * 1.72;
      const str = String(opts.centerText);
      const hasUnit = !!opts.centerUnit;
      const baseH = min(innerSafeR * (hasUnit ? 0.72 : 0.92), 44 * scale);
      const numH = max(10, baseH * min(1, maxInnerW / max(1, numw(str, baseH, 8.5))));
      const unitPx = hasUnit ? cl(numH * 0.42, 7.5, 13) : 0;
      const gapY = hasUnit ? max(3, numH * 0.14) : 0;
      const totalH = numH + (hasUnit ? gapY + unitPx : 0);
      const topY = cy - totalH * 0.5;
      dot(cx, cy, innerSafeR * 1.05, BG);
      nums(str, cx, topY, numH, INK, 'center', 10.2, 8.5);
      if (hasUnit) {
        type(opts.centerUnit, cx, topY + numH + gapY + unitPx * 0.85, unitPx, SIGNAL, 'center', 0.8, 600, 'B', maxInnerW * 0.92);
      }
    } else {
      // Exact original crosshair + SIGNAL core dot (screenshot 1!)
      const cr = 26 * scale;
      const lw = max(1.4, 2.7 * scale);
      ln(cx - cr, cy, cx + cr, cy, INK, lw);
      ln(cx, cy - cr, cx, cy + cr, INK, lw);
      dot(cx, cy, max(4, 10 * scale), BG);
      dot(cx, cy, max(2.5, (5.8 + 0.6 * breathe) * scale), SIGNAL);
    }
    ctx.restore();
  }

  // =========================================================================
  // 3. ORIGINAL QUANTUM TUNNEL WARP STARS + DEPTH RINGS + CENTER HUD (dials.js 9-51)
  // =========================================================================
  let tunnelDist = 0;
  let lastTunnelT = -1;

  function drawQuantumTunnel(x, y, w, h, wallSec, opts = {}) {
    const speed = cl(opts.speedRatio ?? 0.35, 0.08, 1.0);
    if (lastTunnelT < 0 || wallSec < lastTunnelT || wallSec - lastTunnelT > 1.5) {
      lastTunnelT = wallSec;
    }
    const dt = wallSec - lastTunnelT;
    lastTunnelT = wallSec;
    const motionScale = quiet ? 0.18 : (0.35 + speed * 0.95);
    tunnelDist += dt * motionScale * 0.62;

    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const refScale = min(w / 960, h / 560);
    const hubR = max(28, (opts.hubRadius || 168) * refScale);
    const from = hubR * 0.92;
    const exposure = (0.045 + 0.115 * speed) * (quiet ? 0.3 : 1);

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    // 4 depth-advancing 12-tick warp rings (original dials.js lines 19-33)
    for (let j = 0; j < 4; j++) {
      const z = 1 - frac(tunnelDist * 0.68 + j / 4);
      const r = (110 * refScale) / (z + 0.075);
      const alpha = soft(r, from * 0.9, from * 1.48) * (1 - soft(r, max(w, h) * 0.48, max(w, h) * 0.72));
      if (alpha <= 0.002) continue;
      isolate(alpha, () => {
        const k = cl((r - from) / max(1, max(w, h) * 0.38));
        const tint = j % 3 === 0 ? SIGNAL : METAL;
        isolate(0.25 + 0.25 * k, () => arc(cx, cy, r, 0, TAU, tint, max(0.9, (1.1 + 1.65 * k) * refScale)));
        for (let l = 0; l < 12; l++) {
          const a = l * TAU / 12;
          isolate(0.73, () => arc(cx, cy, r, a - 0.12, a + 0.12, tint, max(1.0, (1.2 + k * 2) * refScale)));
          const r2 = r + (7 + 9 * k) * refScale;
          ln(cx + sin(a) * (r + 2 * refScale), cy - cos(a) * (r + 2 * refScale),
             cx + sin(a) * r2, cy - cos(a) * r2, tint, max(1.0, (1.6 + k) * refScale));
        }
      });
    }

    // 400 forward-projected star streaks (original dials.js lines 34-49)
    const maxR = Math.hypot(w, h) * 0.62;
    const count = opts.compact ? 180 : 400;
    for (let i = 0; i < count; i++) {
      const star = stars[i];
      const z = 1 - frac(star.z + tunnelDist * (0.8 + 0.25 * star.f));
      const r = (star.rho * refScale) / (z + 0.004);
      if (r < from || r > maxR) continue;
      const inner = max(from, (star.rho * refScale) / (z + 0.004 + exposure * (0.28 + 0.88 * star.f)));
      const head = cl((r - from) / max(1, 240 * refScale));
      const hot = star.amber ? SIGNAL : INK;
      const amp = (0.22 + 0.76 * star.f) * soft(r, from, from + 70 * refScale) * (1 - soft(inner, maxR * 0.62, maxR));
      const width = max(0.7, (0.7 + 2.2 * star.f * head) * refScale);
      const x1 = cx + star.u * inner, y1 = cy + star.v * inner;
      const x2 = cx + star.u * r, y2 = cy + star.v * r;
      if (r - inner < 2.5) {
        isolate(amp, () => dot(x2, y2, width * 0.8, hot));
        continue;
      }
      const xm = x1 * 0.44 + x2 * 0.56, ym = y1 * 0.44 + y2 * 0.56;
      isolate(amp * 0.44, () => ln(x1, y1, xm, ym, hot, width * 0.7));
      isolate(amp, () => ln(xm, ym, x2, y2, hot, width));
    }

    // Center circular HUD ring (screenshot 2!)
    dot(cx, cy, hubR, BG);
    arc(cx, cy, hubR + 0.8, 0, TAU, MID, max(1.1, 1.65 * refScale));

    const maxTextW = hubR * 1.56;
    if (opts.topLabel) {
      type(opts.topLabel, cx, cy - hubR * 0.42, cl(hubR * 0.14, 9, 22), METAL, 'center', 2.0, 600, 'B', maxTextW);
    }
    if (opts.centerText != null) {
      const str = String(opts.centerText);
      const rawH = hubR * 0.46;
      const numH = max(12, rawH * min(1, maxTextW / max(1, numw(str, rawH, 9.2))));
      if (opts.prevText && opts.rollPhase != null && opts.prevText.length === str.length) {
        roll(opts.prevText, str, opts.rollPhase, cx - numw(str, numH, 9.2) / 2, cy - numH * 0.5, numH, INK, 9.8, 9.2, SIGNAL);
      } else {
        nums(str, cx, cy - numH * 0.5, numH, INK, 'center', 9.8, 9.2, SIGNAL);
      }
    }
    if (opts.bottomLabel) {
      type(opts.bottomLabel, cx, cy + hubR * 0.56, cl(hubR * 0.145, 9, 21), SIGNAL, 'center', 2.2, 600, 'B', maxTextW);
    }
    ctx.restore();
  }

  // =========================================================================
  // FULL-STAGE IMMERSIVE SCENES (Screenshot 1, 2, 3 PC Editions!)
  // =========================================================================
  function drawFullScene(sceneKey, data, x, y, w, h, worldSec, wallSec) {
    const d = data || {};
    const cpu = cl(d.cpuLoadPct ?? 0, 0, 100);
    const gpu = cl(d.gpuLoadPct ?? 0, 0, 100);
    const mem = cl((d.mem ?? 0) * 100, 0, 100);
    const vU = Number.isFinite(d.gpuMemoryUsedMB) ? (d.gpuMemoryUsedMB / 1024).toFixed(1) : '--';
    const vT = Number.isFinite(d.gpuMemoryTotalMB) ? Math.round(d.gpuMemoryTotalMB / 1024) : '--';

    const LW = 1120, LH = 630;
    const scale = min(w / LW, h / LH);
    const ox = x + (w - LW * scale) * 0.5;
    const oy = y + (h - LH * scale) * 0.5;

    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();

    if (sceneKey === 'tunnel') {
      // Full-bleed warp tunnel fills the entire viewport (no letterbox bars!)
      const minute = floor(worldSec / 60);
      const hm = n => pad(mod(floor(n / 60), 24)) + ':' + pad(mod(n, 60));
      const str = hm(minute), prev = hm(minute - 1);
      const speedRatio = cl(max(cpu, gpu) / 100, 0.15, 1.0);
      drawQuantumTunnel(x, y, w, h, wallSec, {
        speedRatio,
        hubRadius: 178,
        topLabel: signals.date || 'LOCAL',
        centerText: str,
        prevText: prev,
        rollPhase: quiet ? 1 : cl(mod(worldSec, 60) / 0.52),
        bottomLabel: `CPU ${round(cpu)}%  ·  GPU ${round(gpu)}%`
      });

      // Top & bottom gradient shade + clean MERIDIAN telemetry strips (Screenshot 2 fidelity!)
      const gTop = ctx.createLinearGradient(0, y, 0, y + 110 * scale);
      gTop.addColorStop(0, BG); gTop.addColorStop(0.65, BG); gTop.addColorStop(1, BG + '00');
      rect(x, y, w, 110 * scale, gTop);
      const gBot = ctx.createLinearGradient(0, y + h - 115 * scale, 0, y + h);
      gBot.addColorStop(0, BG + '00'); gBot.addColorStop(0.5, BG); gBot.addColorStop(1, BG);
      rect(x, y + h - 115 * scale, w, 115 * scale, gBot);

      ctx.translate(ox, oy);
      ctx.scale(scale, scale);
      Meridian.emblem(ctx, 71, 56, 18, SIGNAL);
      pageTitle('QUANTUM SYNC', 106, 65, INK, 300);

      // Top right load summary bar (like Q-FUEL / EST. BURN / ARRIVAL in screenshot 2!)
      label('CPU', 530, 56, DIM, 'left', 17, 1.8);
      type(`${round(cpu)}%`, 584, 56, 21, INK, 'left', 0.5, 600, 'B', 70);
      label('GPU', 686, 56, DIM, 'left', 17, 1.8);
      type(`${round(gpu)}%`, 742, 56, 21, SIGNAL, 'left', 0.5, 600, 'B', 70);
      label('MEMORY', 848, 56, DIM, 'left', 17, 1.8);
      type(`${round(mem)}%`, 950, 56, 21, INK, 'left', 0.5, 600, 'B', 80);
      rect(530, 68, 535, 3, HAIR);
      rect(530, 68, 535 * (gpu / 100), 3, SIGNAL);

      // Bottom cruise progress rail
      const secRatio = mod(worldSec, 60) / 60;
      label('VRAM', 55, 558, DIM, 'left', 18, 1.8);
      type(`${vU} / ${vT} GB`, 140, 558, 22, INK, 'left', 0.6, 500, 'B', 220);
      label('UPTIME', 1065, 558, DIM, 'right', 18, 1.8);
      type(d.uptimeShort || '--', 975, 558, 22, METAL, 'right', 0.6, 500, 'B', 160);
      rect(55, 578, 1010, 3, HAIR);
      rect(55, 578, 1010 * secRatio, 3, SIGNAL);
      dot(55 + 1010 * secRatio, 579.5, 5.5, SIGNAL);
      label(gpu >= 80 ? 'HIGH LOAD' : cpu >= 80 ? 'COMPUTE' : 'CRUISE', 560, 610, METAL, 'center', 17, 2.4);
      ctx.restore();
      return;
    }

    // Logical 1120x630 canvas for `pulse` (Screenshot 3) and `align` (Screenshot 1)
    ctx.translate(ox, oy);
    ctx.scale(scale, scale);

    Meridian.emblem(ctx, 71, 60, 18, SIGNAL);
    const minute = floor(worldSec / 60);
    const hm = n => pad(mod(floor(n / 60), 24)) + ':' + pad(mod(n, 60));
    label(signals.date || '', 930, 69, DIM, 'right', 20, 2.0);
    nums(hm(minute), 1065, 42, 28, INK, 'right', 10.2, 9.5, SIGNAL);

    if (sceneKey === 'pulse') {
      // Exact Screenshot 3 composition: Big primary % on left, 48-strand 3D ribbon on right, 4 metrics below!
      pageTitle('SYSTEM PULSE', 106, 69, INK, 320);
      const sysLoad = max(cpu, gpu);
      const mainTag = gpu >= cpu ? 'GPU LOAD' : 'CPU LOAD';
      label(mainTag, 55, 168, METAL, 'left', 22, 2.2);
      const bigW = nums(String(round(sysLoad)), 50, 198, 152, INK, 'left', 8.8, 9.5);
      type('%', 50 + bigW + 18, 348, 64, SIGNAL, 'left', 0, 500, 'B', 70);

      // Right: Full-size 48-strand original 3D flowing ribbon!
      drawPulseRibbon(450, 105, 620, 340, sysLoad / 100, wallSec, { compact: false });

      // Bottom 4-column hairline telemetry shelf (matching HEART RATE / BLOOD O2 / EXT TEMP / PRESSURE!)
      rect(55, 468, 1010, 1.5, HAIR);
      const cols = [
        { k: 'CPU LOAD', v: String(round(cpu)), u: '%' },
        { k: 'GPU LOAD', v: String(round(gpu)), u: '%' },
        { k: 'MEMORY',   v: String(round(mem)), u: '%' },
        { k: 'VRAM',     v: String(vU),         u: 'GB' }
      ];
      cols.forEach((c, i) => {
        const cx = 55 + i * 260;
        label(c.k, cx, 508, DIM, 'left', 19, 1.8);
        const nw = nums(c.v, cx, 530, 44, INK, 'left', 10.2, 9);
        type(c.u, cx + nw + 8, 573, 24, METAL, 'left', 0.2, 500, 'B', 60);
      });
    } else if (sceneKey === 'align') {
      // Exact Screenshot 1 composition: Top bar + large concentric reticle rings + crosshair + PC telemetry
      pageTitle('CORE ALIGNMENT', 106, 69, INK, 340);
      const sysLoad = max(cpu, gpu);
      label('PEAK LOAD', 55, 168, METAL, 'left', 22, 2.2);
      const bigW = nums(String(round(sysLoad)), 50, 198, 148, INK, 'left', 8.8, 9.5);
      type('%', 50 + bigW + 16, 344, 62, SIGNAL, 'left', 0, 500, 'B', 70);
      const freqStr = Number.isFinite(d.cpuMHz) ? `${(d.cpuMHz / 1000).toFixed(2)} GHz` : (d.cpuCores || '');
      type(`${freqStr}   /   VRAM ${vU} GB`, 55, 396, 22, METAL, 'left', 1.2, 500, 'B', 420);

      // Right: Large crisp concentric reticle rings + 4 SIGNAL outer ticks + crosshair!
      drawAlignRings(780, 276, 166, sysLoad / 100, wallSec, { alwaysConcentric: true });

      rect(55, 476, 1010, 1.5, HAIR);
      const items = [
        { k: 'CPU', v: `${round(cpu)}%` },
        { k: 'GPU', v: `${round(gpu)}%` },
        { k: 'MEMORY', v: `${round(mem)}%` },
        { k: 'UPTIME', v: d.uptimeShort || '--' }
      ];
      items.forEach((it, i) => {
        const cx = 55 + i * 260;
        label(it.k, cx, 514, DIM, 'left', 18, 1.8);
        type(it.v, cx, 558, 34, INK, 'left', 0.8, 600, 'B', 220);
      });
    }

    ctx.restore();
  }

  return Object.freeze({
    drawPulseRibbon,
    drawAlignRings,
    drawQuantumTunnel,
    drawFullScene
  });
})();
