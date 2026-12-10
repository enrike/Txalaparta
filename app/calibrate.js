// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — calibration: record a few hits on each plank of your txalaparta. They become
// the machine's sounds and the examples used to recognise which plank you hit.
(function () {
  'use strict';
  const { cutHits, encodeWav, makeZip, chooseLevels, PlankClassifier } = globalThis.Txala;
  const $ = (id) => document.getElementById(id);
  const MAX_HITS = 12, MAX_SECONDS = 30;
  let api = null, t = (s) => s;
  let n = 3;                 // planks of this txalaparta
  let takes = [];            // per plank: [{pcm, amp, feat}] or null
  let sr = 48000;
  let rec = null;            // the take being recorded
  let testing = false, testClf = null;

  function init (a) {
    api = a; t = a.t;
    $('bCalib').onclick = open;
  }

  async function open () {
    if (!api.started) { api.toast(t('Start audio first')); return; }
    if (!takes.length) {   // start from the set recorded last time, if any
      const own = await api.getOwnSet();
      if (own && own.planks) {
        sr = own.sr; n = Math.max(2, own.planks.length);
        takes = own.planks.map(p => p.hits.length ? p.hits : null);
      }
    }
    $('calib').classList.add('show');
    render();
  }
  function close () {
    stopTest(); if (rec) stop(true);
    $('calib').classList.remove('show');
  }

  // ---------------------------------------------------------------- recording one plank
  function record (p) {
    if (rec) return;
    stopTest();
    rec = { p, onsets: [], chunks: [], t0: performance.now() };
    api.hook(onMsg);
    api.det.port.postMessage({ type: 'rec', on: true });
    rec.timer = setInterval(() => {
      if (performance.now() - rec.t0 > MAX_SECONDS * 1000) stop();
      else render();
    }, 250);
    render();
  }
  function onMsg (m) {
    if (testing) return onTest(m);
    if (!rec) return;
    if (m.type === 'onset') {
      rec.onsets.push({ frame: m.frame, amp: m.amp, feat: m.feat });
      render();
      // the last hit needs time to ring out before stopping
      if (rec.onsets.length >= MAX_HITS && !rec.ending) { rec.ending = true; setTimeout(() => stop(), 1300); }
    } else if (m.type === 'recdata') rec.chunks.push({ start: m.start, data: m.data });
    else if (m.type === 'recdone' && rec.stopping) finish();
  }
  function stop (cancel = false) {
    if (!rec || rec.stopping) return;
    rec.stopping = true; rec.cancel = cancel;
    clearInterval(rec.timer);
    api.det.port.postMessage({ type: 'rec', on: false });
  }
  function finish () {
    const r = rec; rec = null; api.hook(null);
    if (r.cancel) { render(); return; }
    sr = api.ctx.sampleRate;
    if (!r.chunks.length) { render(); return; }
    // the chunks are consecutive: join them from the first one's frame
    const start = r.chunks[0].start, len = r.chunks.reduce((a, c) => Math.max(a, c.start - start + c.data.length), 0);
    const audio = new Float32Array(len);
    for (const c of r.chunks) audio.set(c.data, c.start - start);
    const hits = cutHits(audio, start, r.onsets, sr);
    if (hits.length < 3) api.toast(t('Only %n hits: record this plank again').replace('%n', hits.length), 4000);
    takes[r.p] = hits.length ? hits : null;
    render();
  }

  // ---------------------------------------------------------------- testing the recognition
  function classifier () {
    const clf = new PlankClassifier();
    takes.forEach((h, p) => { if (h && p < n) for (const x of h) if (x.feat) clf.add(p, x.feat); });
    return clf;
  }
  function startTest () {
    testClf = classifier();
    if (!testClf.ready) { api.toast(t('Record at least two planks first')); return; }
    testing = true; api.hook(onMsg); render();
  }
  function stopTest () { if (testing) { testing = false; api.hook(null); } }
  function onTest (m) {
    if (m.type !== 'onset') return;
    const r = testClf.classify(m.feat);
    if (!r) return;
    const el = $('calTest');
    el.textContent = t('Plank') + ' ' + (r.plank + 1) + ' · ' + Math.round(r.conf * 100) + ' %';
    el.className = 'caltest ' + (r.conf > 0.2 ? 'ok' : 'warn');
    document.querySelectorAll('.calrow').forEach(row => row.classList.toggle('hit', +row.dataset.p === r.plank));
    clearTimeout(onTest.tm); onTest.tm = setTimeout(() => document.querySelectorAll('.calrow').forEach(row => row.classList.remove('hit')), 400);
  }

  // ---------------------------------------------------------------- using and saving
  function currentSet () {
    return { name: t('my txalaparta'), sr, planks: Array.from({ length: n }, (_, p) => ({ plank: p, hits: takes[p] || [] })) };
  }
  function use () {
    const done = takes.slice(0, n).filter(Boolean).length;
    if (!done) { api.toast(t('Record at least one plank first')); return; }
    api.useOwnSet(currentSet());
    api.toast(t('Sample set loaded'));
    close();
  }
  function download () {
    const set = currentSet(), files = [], examples = [];
    for (const pl of set.planks) {
      chooseLevels(pl.hits, 6).forEach((h, l) => files.push({ name: 'plank' + pl.plank + '0' + l + '.wav', data: encodeWav(h.pcm, sr, 24) }));
      for (const h of pl.hits) if (h.feat) examples.push({ plank: pl.plank, f: h.feat });
    }
    if (!files.length) { api.toast(t('Record at least one plank first')); return; }
    const json = JSON.stringify({ app: 'Txalaparta', type: 'planks', version: 1, sr, examples });
    files.push({ name: 'planks.json', data: Uint8Array.from(unescape(encodeURIComponent(json)), c => c.charCodeAt(0)) });
    const d = new Date(), z = (x) => String(x).padStart(2, '0');
    const name = `txalaparta-set-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}`;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([makeZip(files.map(f => ({ name: name + '/' + f.name, data: f.data })))], { type: 'application/zip' }));
    a.download = name + '.zip'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---------------------------------------------------------------- UI
  function bars (hits) {   // the recorded levels, softest to loudest
    if (!hits) return '';
    const s = hits.map(h => h.amp).sort((a, b) => a - b), mx = s[s.length - 1] || 1;
    return '<span class="calbars">' + s.map(a => `<i style="height:${Math.max(2, Math.round(14 * a / mx))}px"></i>`).join('') + '</span>';
  }
  function render () {
    const box = $('calIn');
    if (!box || !$('calib').classList.contains('show')) return;
    const rows = [];
    for (let p = 0; p < n; p++) {
      const h = takes[p], now = rec && rec.p === p;
      const status = now ? `<b class="warn">● ${rec.onsets.length} ${t('hits')} · ${Math.max(0, Math.ceil(MAX_SECONDS - (performance.now() - rec.t0) / 1000))} s</b>`
        : h ? `<span class="ok">✓ ${h.length} ${t('hits')}</span> ${bars(h)}` : `<span class="muted">${t('not recorded')}</span>`;
      const btn = now ? `<button class="btn small rec on" data-stop="1">${t('Stop')}</button>`
        : `<button class="btn small" data-rec="${p}" ${rec ? 'disabled' : ''}>${h ? t('Again') : t('Record')}</button>`
          + (h ? ` <button class="btn small" data-clr="${p}" ${rec ? 'disabled' : ''}>${t('Clear')}</button>` : '');
      rows.push(`<div class="calrow" data-p="${p}"><b>${t('Plank')} ${p + 1}</b>${btn}<span class="calst">${status}</span></div>`);
    }
    const ready = takes.slice(0, n).filter(Boolean).length;
    box.innerHTML = `<h1>${t('Record my txalaparta')}</h1>
<p>${t('calib-intro')}</p>
<div class="row"><label>${t('Planks')}</label><button class="btn small" data-n="-1" ${rec ? 'disabled' : ''}>−</button><b class="mono">${n}</b><button class="btn small" data-n="1" ${rec ? 'disabled' : ''}>+</button></div>
${rows.join('')}
<div class="row" style="margin-top:12px"><button class="btn small ${testing ? 'on' : ''}" id="calTestB" ${rec || ready < 2 ? 'disabled' : ''}>${t('Test recognition')}</button><span id="calTest" class="caltest muted">${testing ? t('Hit any plank') : ''}</span></div>
<div class="row" style="margin-top:12px;gap:8px"><button class="btn dark" id="calUse" ${rec || !ready ? 'disabled' : ''}>${t('Use these sounds')}</button>
<button class="btn" id="calZip" ${rec || !ready ? 'disabled' : ''}>${t('Download (.zip)')}</button><span style="flex:1"></span><button class="btn" id="calClose">${t('Close')}</button></div>`;
    box.querySelectorAll('[data-rec]').forEach(b => { b.onclick = () => record(+b.dataset.rec); });
    box.querySelectorAll('[data-clr]').forEach(b => { b.onclick = () => { takes[+b.dataset.clr] = null; stopTest(); render(); }; });
    box.querySelectorAll('[data-stop]').forEach(b => { b.onclick = () => stop(); });
    box.querySelectorAll('[data-n]').forEach(b => { b.onclick = () => { n = Math.max(2, Math.min(6, n + +b.dataset.n)); stopTest(); render(); }; });
    $('calTestB').onclick = () => { testing ? stopTest() : startTest(); render(); };
    $('calUse').onclick = use; $('calZip').onclick = download; $('calClose').onclick = close;
  }

  globalThis.TxalaCalib = { init, relabel: render };
})();
