// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — canvas views: the circle (one turn per bar) and the score (timeline).
// Both read a shared model: {human:[{t, amp, plank, bar}], machine:[...], phrases, hutsunes, marks}
// with times on the detected timeline (seconds).
(function () {
  const C = { human: '#be123c', machine: '#2563eb', ink: '#1f242d', muted: '#64748b', faint: '#94a3b8', grid: '#eef0f3', lb: '#e2e8f0', hut: '#059669', prop: '#7c3aed' };

  function fit (cv) {   // size the canvas backing store to its CSS box
    const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const g = cv.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0);
    return { g, w: r.width, h: r.height };
  }
  const radius = (amp) => 3 + 7 * Math.max(0, Math.min(1, (20 * Math.log10(amp + 1e-9) + 50) / 44));

  // ---------------------------------------------------------------- circle
  // The bar is a turn of the circle: the human phrase starts at the top, the machine's
  // answer is expected at the bottom. The hand shows "now" relative to the current bar.
  function drawCircle (cv, m) {
    const { g, w, h } = fit(cv);
    g.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, R = Math.max(30, Math.min(w, h) / 2 - 18);
    g.lineWidth = 1; g.strokeStyle = C.lb;
    g.beginPath(); g.arc(cx, cy, R, 0, 2 * Math.PI); g.stroke();
    g.strokeStyle = C.grid;
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 - Math.PI / 2;
      g.beginPath(); g.moveTo(cx + Math.cos(a) * (R - 8), cy + Math.sin(a) * (R - 8)); g.lineTo(cx + Math.cos(a) * (R + 8), cy + Math.sin(a) * (R + 8)); g.stroke();
    }
    const P = m.P, ref = m.barStart;
    if (!P || ref === null || ref === undefined) {
      g.fillStyle = C.faint; g.font = '13px system-ui'; g.textAlign = 'center';
      g.fillText(m.waitText || '', cx, cy + 4);
      return;
    }
    const ang = (t) => ((t - ref) / P) * 2 * Math.PI - Math.PI / 2;
    // hits of the last ~1.5 bars, fading with age
    const since = m.now - 1.5 * P;
    const dot = (e, col, rr) => {
      const age = Math.max(0, (m.now - e.t) / (1.5 * P));
      const a = ang(e.t);
      g.globalAlpha = Math.max(0.1, 1 - age);
      g.fillStyle = col;
      g.beginPath(); g.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, radius(e.amp), 0, 2 * Math.PI); g.fill();
    };
    for (const e of m.human) if (e.t > since) dot(e, C.human, R);
    for (const e of m.machine) if (e.t > since && e.t < m.now + 0.02) dot(e, C.machine, R - 16);
    g.globalAlpha = 1;
    // hand
    const a = ang(m.now);
    g.strokeStyle = C.ink; g.lineWidth = 2;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * (R - 26), cy + Math.sin(a) * (R - 26)); g.stroke();
    g.fillStyle = C.ink; g.beginPath(); g.arc(cx, cy, 3, 0, 2 * Math.PI); g.fill();
    // labels
    g.font = '11px system-ui'; g.textAlign = 'center'; g.fillStyle = C.human;
    g.fillText(m.labels.human, cx, cy - R - 6 < 10 ? 10 : cy - R - 6);
    g.fillStyle = C.machine; g.fillText(m.labels.machine, cx, Math.min(h - 3, cy + R + 14));
  }

  // ---------------------------------------------------------------- score
  // Two lanes: human (top, red) and machine (bottom, blue). With "planks" each lane is
  // split in one row per plank. Phrases are boxed; hutsunes drawn as a green ring.
  function drawScore (cv, m, o) {
    const { g, w, h } = fit(cv);
    g.clearRect(0, 0, w, h);
    const pxs = 15 * o.zoom;                  // pixels per second
    const span = w / pxs, t1 = m.now + span * 0.08, t0 = t1 - span;
    const X = (t) => (t - t0) * pxs;
    const lanes = [{ key: 'human', y0: 8, y1: h / 2 - 4, col: C.human }, { key: 'machine', y0: h / 2 + 4, y1: h - 16, col: C.machine }];
    for (const L of lanes) { g.fillStyle = '#fafbfc'; g.fillRect(0, L.y0, w, L.y1 - L.y0); }
    // what the microphone hears (it hears the machine too): peak level per pixel column,
    // drawn around the middle line, behind everything else
    if (o.audio && m.env && m.env.length) {
      const mid = h / 2 - 2, half = (h - 16) / 2, col = new Float32Array(Math.ceil(w) + 1);
      for (const [te, p] of m.env) {
        if (te < t0 || te > m.now) continue;
        const i = Math.floor(X(te)); if (p > col[i]) col[i] = p;
      }
      const lvl = (p) => Math.max(0, Math.min(1, (20 * Math.log10(p + 1e-9) + 55) / 55));
      g.fillStyle = '#94a3b840';
      g.beginPath(); g.moveTo(0, mid);
      for (let i = 0; i < col.length; i++) g.lineTo(i, mid - lvl(col[i]) * half);
      for (let i = col.length - 1; i >= 0; i--) g.lineTo(i, mid + lvl(col[i]) * half);
      g.closePath(); g.fill();
      if (o.floorDb !== undefined) {   // the detector's minimum level
        const y = lvl(Math.pow(10, o.floorDb / 20)) * half;
        g.strokeStyle = '#94a3b8aa'; g.setLineDash([3, 4]); g.lineWidth = 1;
        g.beginPath(); g.moveTo(0, Math.round(mid - y) + 0.5); g.lineTo(w, Math.round(mid - y) + 0.5);
        g.moveTo(0, Math.round(mid + y) + 0.5); g.lineTo(w, Math.round(mid + y) + 0.5); g.stroke(); g.setLineDash([]);
      }
    }
    // bar lines from the phrase starts
    g.strokeStyle = C.grid; g.lineWidth = 1; g.fillStyle = C.faint; g.font = '10px ui-monospace,monospace'; g.textAlign = 'left';
    for (const p of m.phrases) {
      if (p.t < t0 - 5 || p.t > t1) continue;
      const x = Math.round(X(p.t)) + 0.5;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h - 12); g.stroke();
      g.fillText(String(p.bar), x + 2, h - 3);
    }
    // seconds ruler
    g.fillStyle = C.lb;
    for (let s = Math.ceil(t0); s < t1; s++) g.fillRect(Math.round(X(s)), h - 12, 1, 4);
    for (const L of lanes) {
      // height = level of the hit (0–1, relative to the player's range), as in the original score
      const top = L.y0 + 10, bot = L.y1 - 7;
      const yOf = (e) => bot - Math.max(0, Math.min(1, e.lvl ?? 0.5)) * (bot - top);
      // phrase boxes
      if (o.groups) {
        g.strokeStyle = L.col + '55'; g.lineWidth = 1;
        for (const ph of m.groups[L.key]) {
          if (ph.t1 < t0 || ph.t0 > t1) continue;
          const x0 = X(ph.t0) - 7, x1 = X(ph.t1) + 7;
          g.strokeRect(Math.round(x0) + 0.5, L.y0 + 2.5, Math.max(4, x1 - x0), L.y1 - L.y0 - 5);
          if (ph.label) { g.fillStyle = C.prop; g.font = '10px system-ui'; g.fillText(ph.label, x0 + 2, L.y0 + 12); }
        }
      }
      g.fillStyle = L.col;
      for (const e of m[L.key]) {
        if (e.t < t0 - 1 || e.t > t1) continue;
        g.globalAlpha = e.t > m.now ? 0.35 : 1;   // planned but not yet heard
        const x = X(e.t), y = yOf(e);
        g.fillRect(Math.round(x) - 0.5, y, 1, L.y1 - y);   // stem, so the height reads easily
        g.beginPath(); g.arc(x, y, 5, 0, 2 * Math.PI); g.fill();
      }
      g.globalAlpha = 1;
    }
    // hutsunes
    g.strokeStyle = C.hut; g.lineWidth = 2;
    for (const t of m.hutsunes) {
      if (t < t0 || t > t1) continue;
      g.beginPath(); g.arc(X(t), (lanes[0].y0 + lanes[0].y1) / 2, 7, 0, 2 * Math.PI); g.stroke();
    }
    // now line
    g.strokeStyle = C.ink; g.lineWidth = 1;
    const xn = Math.round(X(m.now)) + 0.5;
    g.beginPath(); g.moveTo(xn, 0); g.lineTo(xn, h - 12); g.stroke();
    g.font = '10px system-ui'; g.textAlign = 'left';
    for (const [L, txt] of [[lanes[0], o.labels.human], [lanes[1], o.labels.machine]]) {
      const tw = g.measureText(txt).width;
      g.fillStyle = '#ffffffd0'; g.fillRect(2, L.y0 + 1, tw + 6, 13);
      g.fillStyle = C.muted; g.fillText(txt, 5, L.y0 + 11);
    }
  }

  // ---------------------------------------------------------------- input scope
  function drawScope (cv, env, onsets, now, floorDb) {
    const { g, w, h } = fit(cv);
    g.clearRect(0, 0, w, h);
    const span = 4, t0 = now - span, X = (t) => (t - t0) / span * w;
    const Y = (db) => h - Math.max(0, Math.min(1, (db + 80) / 80)) * h;
    g.strokeStyle = C.lb; g.setLineDash([3, 3]);
    g.beginPath(); g.moveTo(0, Y(floorDb) + 0.5); g.lineTo(w, Y(floorDb) + 0.5); g.stroke(); g.setLineDash([]);
    g.strokeStyle = C.muted; g.lineWidth = 1; g.beginPath();
    let first = true;
    for (const [t, p] of env) {
      if (t < t0) continue;
      const x = X(t), y = Y(20 * Math.log10(p + 1e-9));
      if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y);
    }
    g.stroke();
    for (const o of onsets) {
      if (o.t < t0) continue;
      g.fillStyle = o.own ? C.machine : C.human;
      g.fillRect(Math.round(X(o.t)), 0, 2, h);
    }
  }

  globalThis.TxalaViews = { drawCircle, drawScore, drawScope };
})();
