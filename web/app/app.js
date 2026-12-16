// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — the web app: audio graph, engine wiring and UI.
//
// Clocks: the detector stamps hits with the AudioContext clock (the "detected timeline").
// The engine plans hits to be heard at X and asks for them to be played at X − roundTrip;
// here a sample is started so that its attack, not its first sample, falls at playAt.
(function () {
  'use strict';
  const VERSION = '0.1.0';
  const { Engine, SampleChooser, groupSampleNames, layoutOf, isSampleName, VirtualPlayer, PlankClassifier, chooseLevels,
    makeSession, readSession, sessionFileName, SESSION_DEFAULTS, scoreToMidi } = globalThis.Txala;
  const { drawCircle, drawScore } = globalThis.TxalaViews;
  const t = (s) => I18N.t(s);
  const $ = (id) => document.getElementById(id);
  const EMBED = globalThis.TXALA_EMBED || null;   // single-file build: worklet and sounds inside the page
  const DET_LAG = 0.06;      // s, how late the detector reports a hit (40 ms level window + FFT hop)

  // ---------------------------------------------------------------- settings
  const LS = {
    get (k, d) { try { const v = localStorage.getItem('txala-' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set (k, v) { try { localStorage.setItem('txala-' + k, JSON.stringify(v)); } catch (e) {} },
  };
  // the session settings (engine/session.js) plus those of this computer
  const S = Object.assign({}, SESSION_DEFAULTS, {
    roundTrip: 0.12, vDirect: false, device: '', vol: 1, answer: true, wake: false, showVP: false,
    midi: false, midiIn: '', midiOut: '',
  }, LS.get('settings', {}));
  const save = () => LS.set('settings', S);
  let liveRT = S.roundTrip;   // the latency the engine uses now: S.roundTrip as measured or set, then learnt while playing

  // ---------------------------------------------------------------- toasts
  function toast (msg, ms = 2600) {
    const d = document.createElement('div'); d.className = 'toast'; d.textContent = msg;
    $('toasts').appendChild(d); setTimeout(() => d.remove(), ms);
  }

  // ---------------------------------------------------------------- model for the views
  const M = { human: [], machine: [], phrases: [], hutsunes: [], groups: { human: [], machine: [] },
    env: [], P: null, barStart: null };
  function trim (now) {
    const old = now - 120;
    for (const k of ['human', 'machine', 'phrases']) while (M[k].length && M[k][0].t < old) M[k].shift();
    while (M.hutsunes.length && M.hutsunes[0] < old) M.hutsunes.shift();
    for (const k of ['human', 'machine']) while (M.groups[k].length && M.groups[k][0].t1 < old) M.groups[k].shift();
    const cut = now - 40; while (M.env.length && M.env[0][0] < cut) M.env.shift();
  }

  // the whole score since the start (or Reset), for the MIDI export
  const LOG = { human: [], machine: [], marks: [] };
  const logPush = (k, e) => { const a = LOG[k]; a.push(e); if (a.length > 50000) a.splice(0, 10000); };

  // ---------------------------------------------------------------- engine
  let eng, chooser = null, buffers = [], numPlanks = 3, setName = '';
  const machineBars = new Map();   // bar → {first playAt, n, vel sum, group}
  let pendingProposal = null;

  function engParams () {
    // timing: half a bar, no longer a setting; hutsune detection always on (D43); the self
    // filter and auto latency always on with a microphone (D48)
    return { mode: S.mode, initiative: S.initiative, timing: 0.5, hutsune: true,
      learning: S.learning,
      selfFilter: !noMic(), autoLatency: !noMic(), roundTrip: noMic() ? 0.002 : liveRT, lag: DET_LAG,
      answer: S.answer, numPlanks };
  }
  function makeEngine () {
    eng = new Engine({ params: engParams(), onPlay, onEvent });
    const mem = LS.get('memory', null);
    if (mem) try { eng.importMemory(mem); } catch (e) {}
  }

  function onPlay (h) {
    const env = playSample(h.plank, h.vel, h.playAt, master);
    const amp = Math.pow(10, (-36 + 30 * h.vel) / 20);
    M.machine.push({ t: h.t, amp, lvl: h.vel, plank: h.plank, bar: h.bar });
    logPush('machine', { t: h.t, lvl: h.vel, plank: h.plank });
    midiNote(1, h.plank, h.vel, h.playAt);
    let mb = machineBars.get(h.bar);
    if (!mb) {
      mb = { first: h.playAt, n: 0, vel: 0, planks: [], heard: false, group: { t0: h.t, t1: h.t, label: pendingProposal } };
      pendingProposal = null;
      machineBars.set(h.bar, mb); M.groups.machine.push(mb.group);
      if (machineBars.size > 32) machineBars.delete(machineBars.keys().next().value);
    }
    mb.n++; mb.vel += h.vel; mb.planks.push(h.plank); mb.group.t1 = Math.max(mb.group.t1, h.t);
    return env;
  }

  let curGroup = null, lastHitN = null, memDirty = false;
  function onEvent (e) {
    switch (e.type) {
      case 'phraseStart':
        M.P = eng.P; M.barStart = e.t;
        M.phrases.push({ t: e.t, bar: e.bar }); logPush('marks', { t: e.t, text: String(e.bar) });
        curGroup = { t0: e.t, t1: e.t }; M.groups.human.push(curGroup);
        $('sBar').textContent = e.bar;
        if (eng.P) $('sTempo').textContent = (60 / eng.P).toFixed(1);
        flash('lPhr', 220);
        break;
      case 'hit':
        M.human.push({ t: e.t, amp: e.amp, lvl: eng.norm(e.amp), plank: e.plank, bar: e.bar });
        logPush('human', { t: e.t, lvl: eng.norm(e.amp), plank: e.plank });
        if (!midiInPort) midiNote(0, e.plank || 0, eng.norm(e.amp), null);
        if (curGroup) curGroup.t1 = e.t;
        $('sHits').textContent = e.n; flash('lHit', 90);
        break;
      case 'phraseEnd':
        $('sHits').textContent = e.n; memDirty = true;
        break;
      case 'hutsune':
        M.hutsunes.push(e.t); M.barStart = e.t; M.phrases.push({ t: e.t, bar: e.bar }); logPush('marks', { t: e.t, text: 'hutsune' });
        $('sBar').textContent = e.bar; $('sHits').textContent = '0';
        flash('lHut', 400);
        break;
      case 'latency':
        // what the machine learns while playing is not saved: each session starts from the
        // measured (or set) latency, so a wrong estimate does not carry over (D54)
        liveRT = e.roundTrip; $('pRT').value = e.roundTrip; showRT();
        break;
      case 'answer': showMachine(e); break;
      case 'proposal': showProposal(e); break;
      case 'reset':
        machineBars.clear();   // bar numbers start again
        M.P = null; M.barStart = null; $('sTempo').textContent = '–'; $('sBar').textContent = '0';
        $('mWhat').textContent = ''; $('mProp').textContent = ''; $('mRole').textContent = '–';
        toast(t(e.reason === 'end' ? 'End: two rests in a row' : 'Silence: tempo reset'));
        break;
    }
  }
  const flashTimers = {};
  function flash (id, ms) {
    const el = $(id); el.classList.add('lit');
    clearTimeout(flashTimers[id]); flashTimers[id] = setTimeout(() => el.classList.remove('lit'), ms);
  }

  const MODE_TEXT = { follow: 'following', base: 'keeping the base', propose: 'proposing', imitation: 'imitating', markov1: 'memory', markov2: 'memory', markov4: 'memory' };
  function propText (p) {
    if (!p) return '';
    if (p.kind === 'figure') return t('figure') + ' ' + p.target;
    if (p.kind === 'tempo') return t('speed up');
    if (p.kind === 'intensity') return p.target > 1 ? t('louder') : t('softer');
    return p.kind;
  }
  function showMachine (e) {
    const r = $('mRole'); r.textContent = e.role; r.className = 'role ' + e.role;
    { // a late answer (had to be played later than planned) shows a clock; the tooltip says it in words
      const w = t(MODE_TEXT[e.mode] || e.mode) + ' · ' + e.n + ' ' + t('hits');
      $('mWhat').textContent = w + (e.late ? ' ⏱' : ''); $('mWhat').title = w + (e.late ? ' · ' + t('late') : '');
    }
  }
  function showProposal (e) {
    const p = $('mProp');
    if (e.state === 'start') { p.textContent = t('Proposal') + ': ' + propText(e); pendingProposal = propText(e); }
    else {
      p.textContent = t('Proposal') + ' ' + propText(e) + ': ' + t(e.state);
      toast(t('Proposal') + ' ' + propText(e) + ': ' + t(e.state));
      const g = M.groups.machine[M.groups.machine.length - 1];
      if (g) g.label = (g.label ? g.label + ' ' : '') + (e.state === 'accepted' ? '✓' : '✗');
    }
  }

  // ---------------------------------------------------------------- audio graph
  let ctx, det, rec, inputBus, master, micSrc, micStream, anIn, anOut, vpBus;
  async function startAudio () {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    const url = EMBED ? 'data:text/javascript;base64,' + EMBED.worklet : '../audio/detector-worklet.js' + (globalThis.TXALA_V ? '?v=' + globalThis.TXALA_V : '');
    await ctx.audioWorklet.addModule(url);
    // the worklets get a (silent) path to the output: some browsers (Firefox) do not run
    // nodes that do not end at the destination
    const sink = ctx.createGain(); sink.gain.value = 0; sink.connect(ctx.destination);
    det = new AudioWorkletNode(ctx, 'txala-detector', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
    det.connect(sink);
    det.port.onmessage = onDet;
    inputBus = ctx.createGain(); inputBus.connect(det);
    master = ctx.createGain(); master.gain.value = S.vol; master.connect(ctx.destination);
    vpBus = ctx.createGain(); vpBus.connect(ctx.destination);   // the virtual player is not affected by Vol
    anIn = ctx.createAnalyser(); anIn.fftSize = 1024; inputBus.connect(anIn);
    anOut = ctx.createAnalyser(); anOut.fftSize = 1024; master.connect(anOut);
    // recorder: left = what the microphone hears, right = what the machine plays
    rec = new AudioWorkletNode(ctx, 'txala-recorder', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
    rec.connect(sink);
    const merge = ctx.createChannelMerger(2); merge.connect(rec);
    inputBus.connect(merge, 0, 0); master.connect(merge, 0, 1);
    rec.port.onmessage = onRec;
    sendDetParams();
    makeEngine();
    // the sounds may still be downloading: listening starts now, the machine plays once they are in
    loadDefaultSet().then(async () => { const own = await IDB.get('ownSet'); if (own) useOwnSet(own, false); if (wantedPlanks) usePlanksNamed(wantedPlanks); })
      .catch(e => toast(t('Could not load the sounds') + ': ' + (e.message || e), 6000));
    if (S.midi) enableMidi();
    if (!noMic()) await openMic(S.device).catch(micError);
    await ctx.resume();
    setInterval(tick, 10);
    requestAnimationFrame(draw);
  }

  async function openMic (deviceId) {
    closeMic();
    const ask = (id) => navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: id ? { exact: id } : undefined,
      echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    try { micStream = await ask(deviceId); } catch (e) {
      // the microphone chosen last time is gone (or the browser gave it a new id): use the default one
      if (!deviceId || !/NotFound|Overconstrained/.test(e.name)) throw e;
      micStream = await ask(null);
      S.device = ''; save();
    }
    micSrc = ctx.createMediaStreamSource(micStream);
    micSrc.connect(inputBus);
    const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
    const sel = $('pDev'), cur = micStream.getAudioTracks()[0].getSettings().deviceId;
    sel.innerHTML = '';
    devs.forEach((d, i) => { const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || 'mic ' + (i + 1); sel.appendChild(o); });
    if (cur) sel.value = cur;
    micStatus();
  }
  function micError (e) {
    micErr = (e.name ? e.name + ': ' : '') + (e.message || '');
    if (!window.isSecureContext || /^(file|content):/.test(location.protocol)) micErr += ' — ' + t('open the app from an https:// address');
    toast(t('Microphone not available') + ': ' + micErr, 7000);
    micStatus();
  }
  let micErr = '';
  function micStatus () {   // always visible in INPUT: is the microphone really delivering sound?
    const el = $('micInfo');
    if (directMode()) { el.textContent = t('virtual player direct: microphone off'); el.className = 'muted'; return; }
    if (midiInPort) { el.textContent = t('MIDI in: microphone off') + ' · ' + midiInPort.name; el.className = 'muted'; return; }
    if (!micStream) { el.textContent = t('Microphone not available') + (micErr ? ': ' + micErr : ''); el.className = 'warn'; return; }
    const tr = micStream.getAudioTracks()[0], st = tr ? tr.getSettings() : {};
    const live = tr && tr.readyState === 'live' && !tr.muted;
    el.textContent = (live ? '● ' : '○ ') + (tr ? tr.label || 'mic' : '') + (st.sampleRate ? ' · ' + st.sampleRate + ' Hz' : '') + ' · ' + ctx.sampleRate + ' Hz' + (ctx.state !== 'running' ? ' · ' + ctx.state : '');
    el.className = live && ctx.state === 'running' ? 'ok' : 'warn';
  }
  function closeMic () {
    if (micStream) micStream.getTracks().forEach(tr => tr.stop());
    if (micSrc) micSrc.disconnect();
    micStream = micSrc = null;
    micErr = '';
    if (ctx) micStatus();
  }
  // in the background (another app, the phone locked, the app closed but kept alive by the
  // browser) the microphone is released, so the system's microphone indicator goes off, and the
  // audio stops; back in front, both come back and the machine starts listening afresh
  let away = false;
  async function goAway () {
    if (!ctx || away) return;
    away = true;
    closeMic();
    if (recording) { $('bRec').click(); await new Promise(r => setTimeout(r, 300)); }   // the recording is saved
    await ctx.suspend().catch(() => {});
  }
  async function comeBack () {
    if (!ctx || !away) return;
    away = false;
    await ctx.resume().catch(() => {});
    if (eng) { eng.reset(); machineBars.clear(); midiQ.length = 0; }
    if (!noMic()) await openMic(S.device).catch(micError);
  }
  // keep the screen on while the app is in front (setting of this device)
  let wakeLock = null;
  async function keepAwake () {
    if (!S.wake) { if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; } return; }
    if (wakeLock || document.hidden || !navigator.wakeLock) return;
    try { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } catch (e) {}
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });
  document.addEventListener('visibilitychange', () => document.hidden ? goAway() : comeBack());
  window.addEventListener('pagehide', goAway);
  window.addEventListener('pageshow', () => { if (!document.hidden) comeBack(); });
  // Firefox for Android opens an installed app after an empty page, so the first Back showed a
  // black screen and only the second one left. In an installed app with a page before ours, Back
  // first lands on an entry of our own and the app tries to close its window; if the browser
  // does not allow it, it goes back as before (no extra press).
  {
    const installed = ['standalone', 'fullscreen', 'minimal-ui'].some(m => matchMedia('(display-mode: ' + m + ')').matches);
    if (installed && !EMBED && history.length > 1) {
      history.pushState({ txalaGuard: true }, '');
      window.addEventListener('popstate', () => { window.close(); setTimeout(() => history.back(), 150); }, { once: true });
    }
  }
  const sendDetParams = () => det && det.port.postMessage({ type: 'params', params: { delta: S.delta, floorDb: S.floorDb } });

  // ---------------------------------------------------------------- samples
  function attackOf (buf) {   // offset of the attack in a sample: first value above 10 % of the peak
    if (buf._att !== undefined) return buf._att;
    const d = buf.getChannelData(0); let pk = 0; for (let i = 0; i < d.length; i++) pk = Math.max(pk, Math.abs(d[i]));
    let a = 0; while (a < d.length && Math.abs(d[a]) < 0.1 * pk) a++;
    return (buf._att = a / buf.sampleRate);
  }
  function envOf (buf) {      // peaks of 10 ms steps from the attack, for the self filter (D45)
    if (buf._env) return buf._env;
    const d = buf.getChannelData(0), st = Math.round(0.01 * buf.sampleRate), a0 = Math.round(attackOf(buf) * buf.sampleRate);
    const n = Math.min(80, Math.ceil((d.length - a0) / st)), env = new Float32Array(Math.max(n, 1));
    for (let k = 0; k < n; k++) { let m = 0; for (let i = a0 + k * st; i < Math.min(d.length, a0 + (k + 1) * st); i++) m = Math.max(m, Math.abs(d[i])); env[k] = m; }
    return (buf._env = env);
  }
  function playSample (plank, vel, when, dest, extraDest) {
    if (!chooser) return;
    const c = chooser.choose(plank, vel);
    if (!c) return;
    const buf = buffers[c.plank][c.zone][c.level];
    const s = ctx.createBufferSource(); s.buffer = buf;
    s.detune.value = (Math.random() - 0.5) * 10;     // ±5 cents, so repeats are not identical
    const g = ctx.createGain(); g.gain.value = 0.15 + 0.85 * vel;
    s.connect(g); g.connect(dest); if (extraDest) g.connect(extraDest);
    s.start(Math.max(ctx.currentTime, when - attackOf(buf)));
    const k = g.gain.value * (dest === master ? S.vol : 1);
    return Array.from(envOf(buf), v => v * k);
  }
  async function decodeSet (names, getBytes) {
    const files = groupSampleNames(names);
    if (!files.length) throw new Error('empty');
    // all files at once: one after the other was slow on phones
    const bufs = await Promise.all(files.map(zones => Promise.all(zones.map(list =>
      Promise.all(list.map(async n => ctx.decodeAudioData(await getBytes(n))))))));
    return bufs;
  }
  // makes a set the one the machine plays; clf (or null) recognises the human's planks
  function useSet (name, bufs, clf) {
    setName = name; buffers = bufs; classifier = clf && clf.ready ? clf : null;
    chooser = new SampleChooser(buffers.map(zones => zones.map(l => l.length)));
    numPlanks = chooser.numPlanks;
    showSet();
    if (eng) eng.set({ numPlanks: Math.max(numPlanks, classifier ? classifier.planks.length : 0) });
  }
  function showSet () {
    if (!chooser) return;
    $('setInfo').textContent = setName + ' · ' + numPlanks + ' ' + t('planks') + ' · ' + buffers.flat(2).length + ' ' + t('sounds');
    $('recInfo').textContent = classifier ? t('Plank recognition') + ': ' + classifier.planks.length + ' ' + t('planks') : t('Plank recognition') + ': ' + t('off');
    $('recInfo').className = classifier ? 'ok' : 'muted';
    $('bDefault').style.display = setName === '0salazar4' ? 'none' : '';
  }
  // examples for recognising planks taken from the samples themselves (a folder without
  // planks.json): each sample is one hit, cut at its attack
  function classifierFromBuffers (bufs) {
    const clf = new PlankClassifier();
    bufs.forEach((zones, p) => zones.forEach(list => list.forEach(b => {
      const d = b.getChannelData(0), a = Math.round(attackOf(b) * b.sampleRate), hf = new HitFeatures(b.sampleRate);
      clf.add(p, hf.compute(i => d[a + i] || 0, Math.min(hf.N, Math.round(0.04 * b.sampleRate))));
    })));
    return clf;
  }
  let classifier = null;
  // the default set starts downloading as soon as the page opens, before "Start audio"
  const prefetch = EMBED ? null : (async () => {
    const base = '../sounds/0salazar4-mp3/';   // MP3 copy of the set: a quarter of the download
    const names = await (await fetch(base + 'index.json')).json();
    let done = 0;
    const bytes = await Promise.all(names.map(async n => {
      const b = await (await fetch(base + n)).arrayBuffer();
      done++;
      const msg = t('Loading sounds') + ' ' + done + '/' + names.length;
      $('startMsg').textContent = msg; $('setInfo').textContent = msg;
      return [n, b];
    }));
    return Object.fromEntries(bytes);
  })();
  if (prefetch) prefetch.catch(() => {});
  async function loadDefaultSet () {
    setName = '0salazar4';
    const b64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer;
    let bufs;
    if (EMBED) bufs = await decodeSet(Object.keys(EMBED.sounds), async n => b64(EMBED.sounds[n]));
    else { const bytes = await prefetch; bufs = await decodeSet(Object.keys(bytes), async n => bytes[n].slice(0)); }
    defaultBufs = bufs;
    // the default set does not come from this txalaparta: no plank recognition
    useSet('0salazar4', bufs, null);
  }
  let defaultBufs = null;
  $('bDefault').onclick = () => { if (defaultBufs) { useSet('0salazar4', defaultBufs, null); IDB.set('ownSet', null); toast(t('Sample set loaded')); } };
  $('bFolder').onclick = () => $('fFolder').click();
  $('fFolder').onchange = async (ev) => {
    const fl = [...ev.target.files].filter(f => isSampleName(f.name));
    if (!fl.length) { toast(t('No plankPZL sound files (.wav, .mp3…) in that folder')); return; }
    const byName = Object.fromEntries(fl.map(f => [f.name, f]));
    const name = (fl[0].webkitRelativePath || '').split('/')[0] || 'folder';
    const pj = [...ev.target.files].find(f => f.name === 'planks.json');
    ev.target.value = '';
    try {
      const bufs = await decodeSet(Object.keys(byName), async n => byName[n].arrayBuffer());
      let clf = null;
      if (pj) { try { clf = new PlankClassifier(); clf.load(JSON.parse(await pj.text())); } catch (e) { clf = null; } }
      useSet(name, bufs, clf && clf.ready ? clf : classifierFromBuffers(bufs));
      IDB.set('ownSet', null);
      toast(t('Sample set loaded'));
    } catch (e) { toast(String(e.message || e)); }
  };

  // ---------------------------------------------------------------- detector input
  let measuring = null;
  function onDet (ev) {
    const m = ev.data;
    if (m.type === 'env') {
      for (let i = 0; i < m.peaks.length; i++) M.env.push([m.t + i * m.dt, m.peaks[i]]);
      if (calHook) calHook(m);
    } else if (m.type === 'onset') {
      if (calHook) { calHook(m); return; }
      if (measuring) { measuring.onset(m.t); return; }
      if (!eng) return;
      const r = classifier ? classifier.classify(m.feat) : null;
      eng.hit({ t: m.t, amp: m.amp, plank: r ? r.plank : undefined });
    } else if (calHook) calHook(m);
  }
  let calHook = null;   // the calibration takes the detector's messages while it records

  // ---------------------------------------------------------------- own set (calibration)
  // set = {name, sr, planks: [{plank, hits: [{pcm, amp, feat}]}]}
  function useOwnSet (set, keep = true) {
    const bufs = [], clf = new PlankClassifier();
    for (const pl of set.planks) {
      if (!pl.hits.length) continue;
      bufs[pl.plank] = [chooseLevels(pl.hits, 6).map(h => {
        const b = ctx.createBuffer(1, h.pcm.length, set.sr); b.copyToChannel(h.pcm, 0); return b;
      })];
      for (const h of pl.hits) if (h.feat) clf.add(pl.plank, h.feat);
    }
    for (let p = 0; p < bufs.length; p++) bufs[p] = bufs[p] || [];
    useSet(set.name, bufs, clf);
    if (keep) IDB.set('ownSet', set);
  }
  // a tiny IndexedDB key/value store (the recorded set is too big for localStorage)
  const IDB = {
    db: null,
    open () {
      if (this.db) return this.db;
      return (this.db = new Promise((ok, ko) => {
        const r = indexedDB.open('txalaparta', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error);
      }));
    },
    async get (k) { try { const db = await this.open(); return await new Promise((ok, ko) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => ko(q.error); }); } catch (e) { return null; } },
    async set (k, v) { try { const db = await this.open(); await new Promise((ok, ko) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = ok; tx.onerror = () => ko(tx.error); }); } catch (e) {} },
  };
  if (globalThis.TxalaCalib) TxalaCalib.init({
    get ctx () { return ctx; }, get det () { return det; }, t, toast,
    hook (fn) { calHook = fn; }, useOwnSet,
    getOwnSet: () => IDB.get('ownSet'),
    get started () { return !!ctx; },
  });

  // ---------------------------------------------------------------- clock
  function tick () {
    if (!ctx || !eng) return;
    const now = ctx.currentTime;
    // MIDI hits go in once the engine's clock (DET_LAG behind) has reached them
    while (midiQ.length && midiQ[0].t <= now - DET_LAG) { const h = midiQ.shift(); if (!measuring) eng.hit(h); }
    if (!measuring) eng.tick(now - DET_LAG);
    vpTick(now);
    // the virtual player hears the machine's phrases when they start
    for (const mb of machineBars.values()) {
      if (!mb.heard && mb.first <= now) { mb.heard = true; if (vp) vp.hear(mb.first, mb.n, mb.vel / mb.n, mb.planks); }
    }
    if (memDirty && S.learning && now - lastMemSave > 5) { memDirty = false; lastMemSave = now; LS.set('memory', eng.exportMemory()); showMem(); }
  }
  let lastMemSave = 0;

  // ---------------------------------------------------------------- virtual player
  const STYLES = {
    steady: { style: [0.01, 0.06, 0.85, 0.06, 0.02], improvise: 0 },
    varied: { style: [0.04, 0.18, 0.5, 0.2, 0.08], improvise: 0.04 },
    wild: { style: [0.1, 0.2, 0.3, 0.25, 0.15], improvise: 0.35 },
    // rhythms measured in the txalaparta videos (figures and how often they come)
    txakun: { pattern: [2] },
    hutsune: { pattern: [2, 2, 0, 2, 0, 2, 0, 2] },
    ttan: { style: [0, 0.4, 0.6, 0, 0], lateSingle: true },
    tukutun: { style: [0, 0, 0.74, 0.26, 0] },
    takataka: { style: [0, 0, 0.6, 0, 0.4] },
    lauko: { pattern: [2], gap: 0.25 },
  };
  // the options of a style for the virtual player
  const styleOpts = (st) => ({ style: st.style || [0, 0, 1, 0, 0], improvise: st.improvise || 0,
    pattern: st.pattern || null, gap: st.gap || null, lateSingle: !!st.lateSingle });
  let vp = null, vpNext = null;
  const directMode = () => !!(vp && S.vDirect);
  function vpStart () {
    const st = STYLES[S.vStyle] || STYLES.varied;
    vp = new VirtualPlayer(Object.assign(styleOpts(st), { bpm: S.vBpm, follow: S.vFollow,
      coupling: 0.5 * S.vFollow, numPlanks, start: ctx.currentTime + 0.6 }));
    vpNext = vp.plan();
    $('bVP').textContent = t('Stop'); $('bVP').className = 'btn small on';
    applyRouting();
  }
  function vpStop () {
    vp = null; vpNext = null;
    $('bVP').textContent = t('Play'); $('bVP').className = 'btn small dark';
    applyRouting();
  }
  function vpTick (now) {
    if (!vp) return;
    while (vpNext && vpNext.start - 0.25 < now) {
      for (const h of vpNext.hits) {
        const vel = Math.max(0, Math.min(1, (20 * Math.log10(h.amp) + 36) / 30));
        // direct: straight into the detector (and to the speakers, to hear it)
        playSample(h.plank, vel, h.t, vpBus, S.vDirect ? inputBus : null);
      }
      vpNext = vp.plan();
    }
  }
  // in direct mode and with MIDI in the microphone is closed and the machine is not heard by
  // the input, so the round trip is only the detector's own (≈ 0)
  const noMic = () => directMode() || !!midiInPort;
  const source = () => directMode() ? 'direct' : midiInPort ? 'midi' : 'mic';
  let wasSource = 'mic';
  async function applyRouting () {
    if (!ctx) return;
    // another input: what was learnt about tempo and latency does not apply to it
    if (source() !== wasSource && eng) { eng.reset(); eng.resetSelf(); liveRT = S.roundTrip; machineBars.clear(); midiQ.length = 0; wasSource = source(); }
    if (noMic()) { closeMic(); micStatus(); }
    else if (!micStream) await openMic(S.device).catch(micError);
    if (eng) eng.set(engParams());
  }
  $('bVP').onclick = () => { if (!ctx) return; vp ? vpStop() : vpStart(); };
  // the virtual player is a testing tool: hidden unless asked for (Shift+V, or five taps on the version)
  function showVP (on) {
    S.showVP = on; save();
    $('vpCard').hidden = !on;
    if (!on && vp) vpStop();
  }
  $('vpCard').hidden = !S.showVP;
  const toggleVP = () => { showVP(!S.showVP); toast(t(S.showVP ? 'Virtual player shown' : 'Virtual player hidden')); };
  document.addEventListener('keydown', (e) => {
    if (e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'v' && !/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) toggleVP();
  });
  let verTaps = [];
  $('ver').addEventListener('click', () => {
    const now = performance.now(); verTaps = verTaps.filter(x => now - x < 2500); verTaps.push(now);
    if (verTaps.length >= 5) { verTaps = []; toggleVP(); }
  });

  // ---------------------------------------------------------------- latency measurement
  function measureLatency () {
    if (!ctx || measuring || !chooser) return;
    if (noMic()) return;
    toast(t('Measuring latency… keep quiet'), 5000);
    const times = [], t0 = ctx.currentTime + 0.4, found = [];
    for (let i = 0; i < 8; i++) { const w = t0 + i * 0.6; times.push(w); playSample(0, 0.8, w, master); }
    measuring = { onset (x) { for (let i = 0; i < 8; i++) if (found[i] === undefined && x > times[i] - 0.005 && x < times[i] + 0.45) { found[i] = x - times[i]; break; } } };
    $('bMeasure').disabled = true;
    setTimeout(() => {
      measuring = null; $('bMeasure').disabled = false;
      const v = found.filter(x => x !== undefined).sort((a, b) => a - b);
      if (v.length < 3) { toast(t('Latency: no hits heard. Turn the volume up.'), 4000); return; }
      S.roundTrip = liveRT = v[Math.floor(v.length / 2)]; save();
      $('pRT').value = S.roundTrip; showRT();
      if (eng) { eng.set({ roundTrip: S.roundTrip }); eng.resetSelf(); }
      toast(t('Round trip measured') + ': ' + Math.round(S.roundTrip * 1000) + ' ms (' + v.length + '/8)');
    }, 400 + 8 * 600 + 500);
  }
  $('bMeasure').onclick = measureLatency;

  // ---------------------------------------------------------------- recording (24-bit stereo WAV)
  let recording = false, recL = [], recR = [];
  function onRec (ev) {
    const m = ev.data;
    if (m.type === 'recdata') { recL.push(m.l); recR.push(m.r); }
    if (m.type === 'recdone') finishRec();
  }
  const recLabel = () => { $('recFull').textContent = t(recording ? 'Stop rec' : 'Rec WAV'); $('recShort').textContent = recording ? '■ WAV' : '● WAV'; $('bRec').dataset.tt = recording ? 'Stop rec' : 'Rec WAV'; };
  $('bRec').onclick = () => {
    if (!ctx) return;
    recording = !recording;
    if (recording) { recL = []; recR = []; }
    rec.port.postMessage({ type: 'rec', on: recording });
    $('bRec').classList.toggle('on', recording);
    recLabel();
  };
  function finishRec () {
    const n = recL.reduce((a, b) => a + b.length, 0);
    if (!n) return;
    const sr = ctx.sampleRate, bytes = n * 2 * 3, b = new ArrayBuffer(44 + bytes), v = new DataView(b);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 6, true);
    v.setUint16(32, 6, true); v.setUint16(34, 24, true); str(36, 'data'); v.setUint32(40, bytes, true);
    let o = 44;
    const put = (x) => { const s = Math.max(-8388608, Math.min(8388607, Math.round(x * 8388607))); v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); o += 3; };
    for (let c = 0; c < recL.length; c++) for (let i = 0; i < recL[c].length; i++) { put(recL[c][i]); put(recR[c][i]); }
    download(new Blob([b], { type: 'audio/wav' }), 'txalaparta-' + stamp() + '.wav');
    recL = []; recR = [];
    toast(t('Recording saved'));
  }
  function stamp () {
    const d = new Date(), p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }
  function download (blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // ---------------------------------------------------------------- memory card
  function showMem () {
    if (!eng) return;
    const c = eng.vom.counts.get('');
    const n = c ? Math.round(c.reduce((a, b) => a + b, 0)) : 0;
    $('memInfo').textContent = n + ' ' + t('phrases learnt');
  }
  let clearArmed = null;
  $('bClear').onclick = () => {
    const b = $('bClear');
    if (!clearArmed) {
      b.classList.add('armed'); b.textContent = t('Sure?');
      clearArmed = setTimeout(() => { clearArmed = null; b.classList.remove('armed'); b.textContent = t('Clear'); }, 3000);
      return;
    }
    clearTimeout(clearArmed); clearArmed = null; b.classList.remove('armed'); b.textContent = t('Clear');
    if (eng) { eng.clearMemory(); LS.set('memory', null); showMem(); toast(t('Memory cleared')); }
  };
  $('bExport').onclick = () => {
    if (!eng) return;
    download(new Blob([JSON.stringify(eng.exportMemory())], { type: 'application/json' }), 'txalaparta-memory-' + stamp() + '.json');
    toast(t('Memory exported'));
  };
  $('bImport').onclick = () => $('fImport').click();
  $('fImport').onchange = async (ev) => {
    const f = ev.target.files[0]; ev.target.value = '';
    if (!f || !eng) return;
    try { const d = JSON.parse(await f.text()); if (d.type && d.type !== 'memory') throw new Error(); eng.importMemory(d); LS.set('memory', eng.exportMemory()); showMem(); toast(t('Memory imported')); }
    catch (e) { toast(t('Not a Txalaparta memory file')); }
  };

  // ---------------------------------------------------------------- controls
  const fmt = { initiative: v => (+v).toFixed(2), timing: v => Math.round(v * 100) + ' %', delta: v => (+v).toFixed(3),
    floorDb: v => v + ' dB', vBpm: v => v, vFollow: v => (+v).toFixed(2) };
  const syncers = [];   // put every control back in step with S (after loading a session)
  const bindSlider = (id, key, out, after) => {
    const el = $(id);
    const show = () => { el.value = S[key]; if (out) $(out).textContent = fmt[key](el.value); };
    el.addEventListener('input', () => { S[key] = +el.value; if (out) $(out).textContent = fmt[key](el.value); save(); after && after(); });
    show(); syncers.push(show);
  };
  const bindCheck = (id, key, after) => {
    const el = $(id), show = () => { el.checked = S[key]; };
    el.onchange = () => { S[key] = el.checked; save(); after && after(); };
    show(); syncers.push(show);
  };
  const toEngine = () => eng && eng.set(engParams());

  syncers.push(() => { $('pMode').value = S.mode; $('vStyle').value = S.vStyle; showInit(); });
  $('pMode').value = S.mode;
  $('pMode').onchange = () => { S.mode = $('pMode').value; save(); toEngine(); showInit(); };
  const showInit = () => { $('rowInit').style.opacity = S.mode === 'intent' ? 1 : 0.4; };
  bindSlider('pInit', 'initiative', 'oInit', toEngine);
  bindCheck('pLearn', 'learning', toEngine);
  bindSlider('pDelta', 'delta', 'oDelta', sendDetParams);
  bindSlider('pFloor', 'floorDb', 'oFloor', sendDetParams);
  const showRT = () => { $('oRT').textContent = Math.round(liveRT * 1000) + ' ms'; };
  $('pRT').value = liveRT; showRT();
  $('pRT').addEventListener('input', () => { S.roundTrip = liveRT = +$('pRT').value; showRT(); save(); toEngine(); });
  $('pDev').onchange = () => { S.device = $('pDev').value; save(); if (!noMic()) openMic(S.device).catch(micError); };
  bindSlider('vBpm', 'vBpm', 'oBpm', () => { if (vp) vp.P = 60 / S.vBpm; });
  $('vStyle').value = S.vStyle;
  const vpStyle = () => { if (vp) { const st = STYLES[S.vStyle] || STYLES.varied; Object.assign(vp.o, styleOpts(st)); vp.style = vp.o.style.slice(); vp.cell = 0; } };
  const vpFollow = () => { if (vp) { vp.o.follow = S.vFollow; vp.o.coupling = 0.5 * S.vFollow; } };
  $('vStyle').onchange = () => { S.vStyle = $('vStyle').value; save(); vpStyle(); };
  bindSlider('vFollow', 'vFollow', 'oFollow', vpFollow);
  bindCheck('vDirect', 'vDirect', applyRouting);
  $('vol').value = S.vol;
  $('vol').oninput = () => { S.vol = +$('vol').value; if (master) master.gain.value = S.vol; save(); };

  const toggleBtn = (id, key, after) => {
    const b = $(id), show = () => b.classList.toggle('on', S[key]);
    b.onclick = () => { S[key] = !S[key]; show(); save(); after && after(); }; show();
  };
  toggleBtn('bAnswer', 'answer', toEngine);
  toggleBtn('bWake', 'wake', keepAwake); keepAwake();
  $('bReset').onclick = () => {
    if (!eng) return;
    eng.reset(); machineBars.clear(); midiQ.length = 0;
    for (const k in LOG) LOG[k].length = 0;
    for (const k of ['human', 'machine', 'phrases', 'hutsunes']) M[k].length = 0;
    M.groups.human.length = 0; M.groups.machine.length = 0; M.P = null; M.barStart = null;
    $('sBar').textContent = '0'; $('sTempo').textContent = '–'; $('sHits').textContent = '–';
    $('mWhat').textContent = ''; $('mProp').textContent = ''; $('mRole').textContent = '–';
  };
  bindCheck('scAudio', 'scAudio'); bindCheck('scGroups', 'scGroups');
  bindSlider('scZoom', 'scZoom');


  // ---------------------------------------------------------------- sessions (ixi guide §5)
  // The list keeps the content of each session (a web page cannot open a file again by its path).
  let sessions = LS.get('sessions', []), selSession = LS.get('session', null);
  const saveSessions = () => { LS.set('sessions', sessions); LS.set('session', selSession); };
  const sessSel = $('pSess');
  function showSessions () {
    sessSel.innerHTML = '';
    // a hidden empty choice: while the list is open nothing is selected, so picking the
    // selected session again also fires "change" and reloads it
    const o0 = document.createElement('option'); o0.value = ''; o0.hidden = true; o0.disabled = true;
    o0.textContent = t(sessions.length ? 'None selected' : 'No sessions'); sessSel.appendChild(o0);
    for (const x of sessions) { const o = document.createElement('option'); o.value = x.name; o.textContent = x.name; sessSel.appendChild(o); }
    sessSel.value = sessions.some(x => x.name === selSession) ? selSession : '';
    $('bSessDel').disabled = !sessSel.value;
  }
  sessSel.addEventListener('pointerdown', () => { sessSel.value = ''; });
  sessSel.addEventListener('blur', () => { if (!sessSel.value) showSessions(); });
  sessSel.onchange = () => {
    const x = sessions.find(s => s.name === sessSel.value);
    if (!x) return;
    selSession = x.name; saveSessions(); showSessions();
    applySession(x.data);
    toast(t('Session loaded') + ': ' + x.name);
  };
  // applies a session; switching never starts or stops listening, answering or the virtual player
  function applySession (data) {
    const r = readSession(data);
    applySettings(r.settings);
    LS.set('memory', r.memory);
    if (eng) { eng.clearMemory(); if (r.memory) try { eng.importMemory(r.memory); } catch (e) {} showMem(); }
    if (r.planks) usePlanksNamed(r.planks);
  }
  function applySettings (st) {
    Object.assign(S, st); save();
    syncers.forEach(f => f());
    sendDetParams(); toEngine(); vpStyle(); vpFollow(); if (vp) vp.P = 60 / S.vBpm;
  }
  // the sound set of a session: the default one, or the recorded one if it is the same; a set
  // loaded from a folder has to be loaded again by hand
  let wantedPlanks = null;
  async function usePlanksNamed (name) {
    if (name === setName) return;
    if (!chooser) { wantedPlanks = name; return; }   // still loading: decided when the sounds are in
    wantedPlanks = null;
    if (name === '0salazar4' && defaultBufs) { useSet('0salazar4', defaultBufs, null); IDB.set('ownSet', null); return; }
    const own = await IDB.get('ownSet');
    if (own && own.name === name) { useOwnSet(own, false); return; }
    toast(t('Sound set not found') + ': ' + name + ' — ' + t('load its folder'), 6000);
  }
  $('bSessDel').onclick = () => {
    sessions = sessions.filter(x => x.name !== selSession); selSession = null;
    saveSessions(); showSessions();
  };
  $('bSessSave').onclick = async () => {
    const data = makeSession(S, eng ? eng.exportMemory() : LS.get('memory', null), setName || null);
    const text = JSON.stringify(data, null, 1), suggested = sessionFileName(setName);
    let name = suggested;
    if (window.showSaveFilePicker) {   // lets the person choose the name (Chrome, Edge)
      try {
        const h = await window.showSaveFilePicker({ suggestedName: suggested, types: [{ description: 'Txalaparta session', accept: { 'application/json': ['.json'] } }] });
        const w = await h.createWritable(); await w.write(text); await w.close(); name = h.name;
      } catch (e) { if (e.name === 'AbortError') return; download(new Blob([text], { type: 'application/json' }), suggested); }
    } else download(new Blob([text], { type: 'application/json' }), suggested);
    name = name.replace(/\.json$/i, '');
    sessions = sessions.filter(x => x.name !== name).concat([{ name, data }]);
    selSession = name; saveSessions(); showSessions();
    toast(t('Session saved') + ': ' + name);
  };
  $('bSessImp').onclick = () => $('fSess').click();
  $('fSess').onchange = async (ev) => {
    const files = [...ev.target.files]; ev.target.value = '';
    const bad = [], added = [];
    for (const f of files) {
      try { const data = JSON.parse(await f.text()); readSession(data); added.push({ name: f.name.replace(/\.json$/i, ''), data }); }
      catch (e) { bad.push(f.name); }
    }
    for (const x of added) sessions = sessions.filter(y => y.name !== x.name).concat([x]);
    if (added.length) { selSession = added[0].name; saveSessions(); showSessions(); applySession(added[0].data); toast(t('Session loaded') + ': ' + added[0].name); }
    if (bad.length) toast(t('Not a Txalaparta session') + ': ' + bad.join(', '), 6000);
  };
  // two-click buttons (the first click arms them for 3 s)
  function confirmButton (b, label, action) {
    let armed = null;
    b.onclick = () => {
      if (!armed) { b.classList.add('armed'); b.textContent = t('Sure?'); armed = setTimeout(() => { armed = null; b.classList.remove('armed'); b.textContent = t(label); }, 3000); return; }
      clearTimeout(armed); armed = null; b.classList.remove('armed'); b.textContent = t(label);
      action();
    };
  }
  confirmButton($('bSessNew'), 'new session', () => {
    applySettings(SESSION_DEFAULTS);
    LS.set('memory', null); if (eng) { eng.clearMemory(); showMem(); }
    selSession = null; saveSessions(); showSessions();
    toast(t('New session'));
  });
  confirmButton($('bSessReset'), 'reset to default', () => { applySettings(SESSION_DEFAULTS); toast(t('Default settings')); });

  // ---------------------------------------------------------------- MIDI
  // In: pads instead of the microphone, note 36 = plank 0 upwards. Out: the hits as notes,
  // human on channel 1, machine on channel 2 (as in the score export).
  let midiAccess = null, midiInPort = null, midiOutPort = null;
  const midiQ = [];
  // the AudioContext time whose sound is at the speaker at performance time p (and back):
  // with this clock a pad hit and the machine's sound are on the same timeline
  function clockPair () {
    const o = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null;
    if (o && o.performanceTime > 0) return { c: o.contextTime, p: o.performanceTime };
    return { c: ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0), p: performance.now() };
  }
  const ctxTimeOf = (p) => { const k = clockPair(); return k.c + (p - k.p) / 1000; };
  const perfTimeOf = (c) => { const k = clockPair(); return k.p + (c - k.c) * 1000; };
  async function enableMidi () {
    if (!navigator.requestMIDIAccess) { $('midiMsg').textContent = t('MIDI is not available in this browser'); return; }
    try { midiAccess = await navigator.requestMIDIAccess(); }
    catch (e) { $('midiMsg').textContent = t('MIDI not allowed'); S.midi = false; save(); return; }
    S.midi = true; save();
    $('midiMsg').textContent = ''; $('midiOn').hidden = false;
    midiAccess.onstatechange = () => { fillMidi(); connectMidi(); };
    fillMidi(); connectMidi();
  }
  function fillMidi () {
    if (!midiAccess) return;
    for (const [id, ports, key] of [['pMidiIn', midiAccess.inputs, 'midiIn'], ['pMidiOut', midiAccess.outputs, 'midiOut']]) {
      const sel = $(id); sel.innerHTML = '';
      const o0 = document.createElement('option'); o0.value = ''; o0.textContent = t('off'); sel.appendChild(o0);
      for (const p of ports.values()) { const o = document.createElement('option'); o.value = p.id; o.textContent = p.name; sel.appendChild(o); }
      sel.value = [...ports.keys()].includes(S[key]) ? S[key] : '';
    }
  }
  function connectMidi () {
    const inp = (S.midiIn && midiAccess.inputs.get(S.midiIn)) || null;
    if (midiInPort && midiInPort !== inp) midiInPort.onmidimessage = null;
    midiInPort = inp; if (inp) inp.onmidimessage = onMidiIn;
    midiOutPort = (S.midiOut && midiAccess.outputs.get(S.midiOut)) || null;
    showMidiOn();
    applyRouting();
  }
  // the MIDI button in the top bar opens a small panel; the first time it asks for MIDI
  $('bMidi').onclick = (ev) => {
    ev.stopPropagation();
    const pop = $('midiPop'), show = pop.hidden;
    pop.hidden = !show;
    if (show && !midiAccess) enableMidi();
  };
  $('bMidi2').onclick = $('bMidi').onclick;   // phones: the button is in the panel, below the score; the menu floats
  $('midiPop').onclick = (ev) => ev.stopPropagation();
  document.addEventListener('click', () => { $('midiPop').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('midiPop').hidden = true; });
  const showMidiOn = () => $('bMidi').classList.toggle('on', !!(midiInPort || midiOutPort));
  $('pMidiIn').onchange = () => { S.midiIn = $('pMidiIn').value; save(); connectMidi(); };
  $('pMidiOut').onchange = () => { S.midiOut = $('pMidiOut').value; save(); connectMidi(); };
  function onMidiIn (ev) {
    const [st, n, v] = ev.data;
    if (!ctx || (st & 0xf0) !== 0x90 || !v) return;   // note-ons only
    const vel = v / 127, amp = Math.pow(10, (-36 + 30 * vel) / 20);   // as the machine's own levels
    const tt = ev.timeStamp ? ctxTimeOf(ev.timeStamp) : ctx.currentTime;
    midiQ.push({ t: tt, amp, plank: Math.max(0, Math.min(9, n - 36)) });
    midiQ.sort((a, b) => a.t - b.t);
  }
  // ch 0 = human, 1 = machine; at = AudioContext time the hit is played (null = now)
  function midiNote (ch, plank, vel, at) {
    if (!midiOutPort) return;
    const n = Math.max(0, Math.min(127, 36 + (plank || 0))), v = Math.max(1, Math.min(127, Math.round(1 + 126 * vel)));
    const when = at === null ? performance.now() : Math.max(performance.now(), perfTimeOf(at));
    try { midiOutPort.send([0x90 | ch, n, v], when); midiOutPort.send([0x80 | ch, n, 0], when + 100); } catch (e) {}
  }

  // ---------------------------------------------------------------- score export (MIDI file)
  $('bScoreMidi').onclick = () => {
    if (!LOG.human.length && !LOG.machine.length) { toast(t('Nothing to export yet')); return; }
    const now = ctx ? ctx.currentTime : Infinity;
    const f = scoreToMidi({ human: LOG.human, machine: LOG.machine.filter(h => h.t <= now), marks: LOG.marks },
      { human: t('human'), machine: t('machine') });
    download(new Blob([f], { type: 'audio/midi' }), 'txalaparta-score-' + stamp() + '.mid');
    toast(t('Score exported'));
  };

  // language
  const langSel = $('pLang');
  const narrow = window.matchMedia('(max-width: 560px)').matches;   // phones: language codes
  for (const [k, name] of I18N.langs) { const o = document.createElement('option'); o.value = k; o.textContent = narrow ? k.toUpperCase() : name; langSel.appendChild(o); }
  langSel.value = I18N.lang;
  langSel.onchange = () => { I18N.setLang(langSel.value); relabel(); };
  function relabel () {
    $('bVP').textContent = t(vp ? 'Stop' : 'Play');
    recLabel();
    showMem(); renderHelp();
    showSet(); if (globalThis.TxalaCalib) TxalaCalib.relabel();
    showSessions(); fillMidi();
  }

  // ---------------------------------------------------------------- help
  const HELP = {
    en: `<h1>Txalaparta</h1><p class="muted">ixi audio · v${VERSION}</p>
<p>Play the txalaparta near your device: the app listens through the microphone and plays the second player's part, answering half a bar after each of your phrases. It learns how you play while you play.</p>
<h2>Getting started</h2><ol><li>Press <b>Measure latency</b> (INPUT) once, in silence, <b>without headphones</b>: it plays eight hits through the speaker and measures the delay until the microphone hears them.</li>
<li>Headphones are fine after that, but then the app cannot hear itself and keeps the last measure: wired headphones have about the same delay as the speaker. <b>Bluetooth</b> headphones and speakers add a lot of delay (often 150–300 ms), and it varies: a Bluetooth speaker can still be measured, Bluetooth headphones cannot, and the answers come late.</li>
<li>Play steady phrases (for example two hits per phrase). After two bars the machine starts answering.</li></ol>
<h2>What you see</h2><p>The small <b>circle</b> is one bar: your hits (red) at the top, the machine's (blue) at the bottom, the hand is now. The <b>score</b> shows the last seconds: your hits on top (red), the machine's below (blue); the height of a hit is how loud it was. Boxes are phrases, green rings are hutsunes (empty phrases), violet labels are the machine's proposals (✓ accepted, ✗ rejected). Behind them, in grey, is what the microphone hears (it hears the machine too); the dashed lines are the <b>Min. level</b>.</p>
<p><b>Machine</b> shows its role (<i>txakun</i> keeps the base, <i>errena</i> varies) and what it is doing: following you, keeping the base when you improvise, or proposing a figure, a faster tempo or another intensity. If you take up a proposal it counts as accepted. It follows your tempo and dynamics and proposes mostly other figures and other planks. If you rest, the machine answers and you rest again, the piece ends and the machine stops.</p>
<h2>ANSWER</h2><p><b>Intention</b> is the new behaviour; <b>Initiative</b> goes from only following (0) to leading (1). <b>Imitation</b> repeats your last phrase; the <b>Memory</b> modes are the Markov chains of the old version.</p>
<h2>MEMORY</h2><p>What the machine has learnt is kept in this browser and can be exported to a file and imported again (to reuse a style).</p>
<h2>INPUT</h2><p>The line under the microphone says whether it is really delivering sound. Raise <b>Threshold</b> if it detects hits that are not there, lower it if it misses some. <b>Min. level</b> ignores quieter sounds.</p>
<h2>VIRTUAL PLAYER</h2><p>A simulated player for testing the app without a txalaparta; it is not needed to play. It is hidden: show or hide it with <b>Shift+V</b>, or by tapping the version number five times. <b>Direct</b> sends it straight to the detector, without speaker and microphone. <b>Follows the machine</b> is how readily it takes up the machine's proposals and timing.</p>
<h2 id="hPlanks">PLANKS: your own sounds</h2><p><b>Record my txalaparta…</b> is the easy way: hit each plank about ten times, soft to loud, and the app cuts the hits, uses them as the machine's sounds and learns to recognise which plank you hit (your hits then show one shade per plank in the score, and the machine answers with the planks you use). <b>Test recognition</b> shows which plank it hears. The set is kept in this browser; <b>Download (.zip)</b> saves it as a folder of WAV files.</p><p>You can also prepare the sounds yourself: put one file per hit in a folder and load it with <b>Load folder…</b>. Names: <code>plankPZL.wav</code> (or .mp3…), where <b>P</b> = plank (0–9), <b>Z</b> = zone along the plank, from the end towards the centre (0–4), <b>L</b> = level from the softest hit to the loudest (0–9). One zone per plank and 3–5 levels are enough.</p>
<p>Record in a quiet room, mono, with your own sticks: several hits per spot, soft to loud, letting each one ring out. Cut each hit from just before the attack until it dies out, add a short fade-out, and normalise every file (the app sets the volume). <a href="https://github.com/enrike/Txalaparta/blob/web-audio-test/docs/SAMPLES.md" target="_blank" rel="noopener">Full guide</a>.</p>
<h2>SETTINGS: sessions</h2><p>A session keeps the settings, what the machine has learnt and the sound set. <b>Save</b> writes it to a JSON file and adds it to the list; <b>Import</b> adds session files; picking one in the list applies it (picking it again reloads it); <b>×</b> removes it from the list (the file is kept). <b>new session</b> starts from scratch (default settings, empty memory) and <b>reset to default</b> only resets the settings; both need two clicks. The microphone, the round trip, the volume and MIDI belong to this computer and are not saved in sessions. A sound set loaded from a folder has to be loaded again.</p>
<h2>MIDI</h2><p>The <b>MIDI</b> button in the top bar opens the MIDI settings (the first time the browser asks for permission; not available on iPhone/iPad). <b>MIDI in</b> lets you play with pads instead of the microphone: note 36 = plank 1, 37 = plank 2… <b>MIDI out</b> sends the hits as notes: you on channel 1, the machine on channel 2. <b>⤓ MIDI</b>, above the score, saves everything played since the start (or <b>Reset</b>) as a MIDI file, with the same notes and channels.</p>
<h2>Rec WAV</h2><p>Records a stereo WAV: left = microphone, right = the machine.</p>
<h2>Install</h2><p>The app can be installed like any other: on a phone, <b>Add to Home screen</b> (or <b>Install app</b>) in the browser menu; on a computer, the install icon in the address bar. Once it has been opened with a connection, it also works offline.</p>`,
    es: `<h1>Txalaparta</h1><p class="muted">ixi audio · v${VERSION}</p>
<p>Toca la txalaparta cerca del dispositivo: la app escucha por el micrófono y toca la parte del segundo intérprete, respondiendo medio compás después de cada una de tus frases. Aprende cómo tocas mientras tocas.</p>
<h2>Para empezar</h2><ol><li>Pulsa <b>Medir latencia</b> (ENTRADA) una vez, en silencio y <b>sin auriculares</b>: esto toca ocho golpes por el altavoz y mide el retraso hasta que el micrófono los oye.</li>
<li>Después puedes usar auriculares, pero entonces la app no se oye a sí misma y se queda con la última medida: los de cable tienen más o menos el mismo retraso que el altavoz. Los auriculares y altavoces <b>Bluetooth</b> añaden mucho retraso (a menudo 150–300 ms), y varía: un altavoz Bluetooth aún se puede medir, unos auriculares Bluetooth no, y las respuestas llegan tarde.</li>
<li>Toca frases estables (por ejemplo dos golpes por frase). A los dos compases la máquina empieza a responder.</li></ol>
<h2>Qué se ve</h2><p>El <b>círculo</b> pequeño es un compás: tus golpes (rojo) arriba, los de la máquina (azul) abajo; la aguja es el ahora. La <b>partitura</b> muestra los últimos segundos: tus golpes arriba (rojo) y los de la máquina abajo (azul); la altura de cada golpe es su volumen. Las cajas son frases, los anillos verdes son hutsunes (frases vacías) y las etiquetas violetas las propuestas de la máquina (✓ aceptada, ✗ rechazada). Detrás, en gris, está lo que oye el micrófono (que también oye a la máquina); las líneas discontinuas son el <b>Nivel mínimo</b>.</p>
<p><b>Máquina</b> muestra su papel (<i>txakun</i> mantiene la base, <i>errena</i> varía) y qué está haciendo: seguirte, mantener la base cuando improvisas o proponer una figura, un tempo más rápido u otra intensidad. Si recoges una propuesta cuenta como aceptada. Sigue tu tempo y tu dinámica, y propone sobre todo otras figuras y otras tablas. Si descansas, la máquina responde y vuelves a descansar, la pieza termina y la máquina se para.</p>
<h2>RESPUESTA</h2><p><b>Intención</b> es el comportamiento nuevo; <b>Iniciativa</b> va de solo seguir (0) a llevar la iniciativa (1). <b>Imitación</b> repite tu última frase; los modos <b>Memoria</b> son las cadenas de Markov de la versión antigua.</p>
<h2>MEMORIA</h2><p>Lo que ha aprendido la máquina se guarda en este navegador y se puede exportar a un archivo e importar de nuevo (para reutilizar un estilo).</p>
<h2>ENTRADA</h2><p>La línea bajo el micrófono dice si de verdad está llegando sonido. Sube el <b>Umbral</b> si detecta golpes que no existen y bájalo si se le escapan. <b>Nivel mínimo</b> ignora los sonidos más débiles.</p>
<h2>INTÉRPRETE VIRTUAL</h2><p>Un intérprete simulado para probar la app sin txalaparta; no hace falta para tocar. Está oculto: se muestra o se oculta con <b>Mayús+V</b>, o tocando cinco veces el número de versión. <b>Directo</b> lo manda directamente al detector, sin altavoz ni micrófono. <b>Sigue a la máquina</b> es cuánto acepta las propuestas y el tempo de la máquina.</p>
<h2 id="hPlanks">TABLAS: tus propios sonidos</h2><p><b>Grabar mi txalaparta…</b> es lo más fácil: golpea cada tabla unas diez veces, de suave a fuerte, y la app corta los golpes, los usa como sonidos de la máquina y aprende a reconocer qué tabla tocas (en la partitura tus golpes salen con un tono por tabla y la máquina responde con las tablas que usas). <b>Probar reconocimiento</b> muestra qué tabla oye. El juego se guarda en este navegador; <b>Descargar (.zip)</b> lo guarda como una carpeta de WAV.</p><p>También puedes preparar los sonidos tú: pon un archivo por golpe en una carpeta y cárgala con <b>Cargar carpeta…</b>. Nombres: <code>plankPZL.wav</code> (o .mp3…), donde <b>P</b> = tabla (0–9), <b>Z</b> = zona de la tabla, del extremo hacia el centro (0–4), <b>L</b> = nivel, del golpe más suave al más fuerte (0–9). Con una zona por tabla y 3–5 niveles basta.</p>
<p>Graba en una habitación silenciosa, en mono y con tus makilas: varios golpes en cada sitio, de suave a fuerte, dejando que cada uno suene hasta el final. Corta cada golpe desde justo antes del ataque hasta que se apaga, ponle un fade-out corto y normaliza cada archivo (el volumen lo pone la app). <a href="https://github.com/enrike/Txalaparta/blob/web-audio-test/docs/SAMPLES.es.md" target="_blank" rel="noopener">Guía completa</a>.</p>
<h2>AJUSTES: sesiones</h2><p>Una sesión guarda los ajustes, lo que ha aprendido la máquina y el juego de sonidos. <b>Guardar</b> la escribe en un archivo JSON y la añade a la lista; <b>Importar</b> añade archivos de sesión; al elegir una en la lista se aplica (si la eliges otra vez, se recarga); <b>×</b> la quita de la lista (el archivo no se borra). <b>nueva sesión</b> empieza de cero (ajustes por defecto, memoria vacía) y <b>valores por defecto</b> solo reinicia los ajustes; los dos necesitan dos clics. El micrófono, el ida y vuelta, el volumen y el MIDI son de este ordenador y no se guardan en las sesiones. Un juego de sonidos cargado de una carpeta hay que volver a cargarlo.</p>
<h2>MIDI</h2><p>El botón <b>MIDI</b> de la barra de arriba abre los ajustes MIDI (la primera vez el navegador pide permiso; no funciona en iPhone/iPad). <b>Entrada MIDI</b> permite tocar con pads en lugar del micrófono: nota 36 = tabla 1, 37 = tabla 2… <b>Salida MIDI</b> envía los golpes como notas: tú en el canal 1 y la máquina en el canal 2. <b>⤓ MIDI</b>, encima de la partitura, guarda todo lo tocado desde el principio (o desde <b>Reiniciar</b>) como archivo MIDI, con las mismas notas y canales.</p>
<h2>Grabar WAV</h2><p>Graba un WAV estéreo: izquierda = micrófono, derecha = la máquina.</p>
<h2>Instalar</h2><p>La app se puede instalar como cualquier otra: en el móvil, <b>Añadir a pantalla de inicio</b> (o <b>Instalar aplicación</b>) en el menú del navegador; en el ordenador, el icono de instalar de la barra de direcciones. Después de abrirla una vez con conexión, también funciona sin conexión.</p>`,
    eu: `<h1>Txalaparta</h1><p class="muted">ixi audio · v${VERSION}</p>
<p>Jo txalaparta gailuaren ondoan: aplikazioak mikrofonoz entzuten du eta bigarren txalapartariaren zatia jotzen du, zure esaldi bakoitzaren ondoren buelta erdira erantzunez. Jotzen duzun bitartean ikasten du nola jotzen duzun.</p>
<h2>Hasteko</h2><ol><li>Sakatu <b>Neurtu latentzia</b> (SARRERA) behin, isiltasunean eta <b>entzungailurik gabe</b>: zortzi kolpe jotzen ditu bozgorailutik eta mikrofonoak entzun arteko atzerapena neurtzen du.</li>
<li>Gero entzungailuak erabil ditzakezu, baina orduan aplikazioak ez du bere burua entzuten eta azken neurriarekin geratzen da: kabledunek bozgorailuaren atzerapen bera dute gutxi gorabehera. <b>Bluetooth</b> entzungailu eta bozgorailuek atzerapen handia gehitzen dute (askotan 150–300 ms), eta aldakorra da: Bluetooth bozgorailu bat neur daiteke oraindik, Bluetooth entzungailuak ez, eta erantzunak berandu iristen dira.</li>
<li>Jo esaldi egonkorrak (adibidez, bi kolpe esaldiko). Bi bueltaren ondoren makina erantzuten hasten da.</li></ol>
<h2>Zer ikusten da</h2><p><b>Zirkulu</b> txikia buelta bat da: zure kolpeak (gorriz) goian, makinarenak (urdinez) behean; orratza oraina da. <b>Partiturak</b> azken segundoak erakusten ditu: zure kolpeak goian (gorriz) eta makinarenak behean (urdinez); kolpe bakoitzaren altuera bere bolumena da. Kutxak esaldiak dira, eraztun berdeak hutsuneak (esaldi hutsak) eta etiketa moreak makinaren proposamenak (✓ onartua, ✗ baztertua). Atzean, grisez, mikrofonoak entzuten duena dago (makina ere entzuten du); marra etenak <b>Gutxieneko maila</b> dira.</p>
<p><b>Makina</b>k bere rola erakusten du (<i>txakun</i>ak oinarriari eusten dio, <i>errena</i>k aldatzen du) eta zer egiten ari den: zuri jarraitzen, oinarriari eusten zuk inprobisatzen duzunean, edo figura bat, tempo azkarrago bat edo beste intentsitate bat proposatzen. Proposamen bat hartzen baduzu, onartutzat hartzen da. Zure tempoari eta dinamikari jarraitzen die, eta batez ere beste figura eta beste ohol batzuk proposatzen ditu. Atseden hartzen baduzu, makinak erantzuten du eta zuk berriro atseden hartzen baduzu, pieza amaitzen da eta makina gelditzen da.</p>
<h2>ERANTZUNA</h2><p><b>Asmoa</b> portaera berria da; <b>Ekimena</b> jarraitze hutsetik (0) gidatzera (1) doa. <b>Imitazioa</b>k zure azken esaldia errepikatzen du; <b>Memoria</b> moduak bertsio zaharreko Markov kateak dira.</p>
<h2>MEMORIA</h2><p>Makinak ikasitakoa nabigatzaile honetan gordetzen da, eta fitxategi batera esportatu eta berriro inportatu daiteke (estilo bat berrerabiltzeko).</p>
<h2>SARRERA</h2><p>Mikrofonoaren azpiko lerroak esaten du benetan soinua iristen ari den. Igo <b>Atalasea</b> ez dauden kolpeak hautematen baditu, eta jaitsi kolperen bat galtzen badu. <b>Gutxieneko maila</b>k soinu ahulenak alde batera uzten ditu.</p>
<h2>TXALAPARTARI BIRTUALA</h2><p>Txalapartari simulatu bat, aplikazioa txalapartarik gabe probatzeko; ez da behar jotzeko. Ezkutatuta dago: <b>Maius+V</b> sakatuta erakusten edo ezkutatzen da, edo bertsio-zenbakia bost aldiz ukituta. <b>Zuzenean</b> aukerak hautemaileari zuzenean bidaltzen dio, bozgorailurik eta mikrofonorik gabe. <b>Makinari jarraitzen dio</b>: makinaren proposamenak eta tempoa zenbat onartzen dituen.</p>
<h2 id="hPlanks">OHOLAK: zure soinuak</h2><p><b>Grabatu nire txalaparta…</b> da modurik errazena: jo ohol bakoitza hamar bat aldiz, leunetik gogorrera, eta aplikazioak kolpeak mozten ditu, makinaren soinu gisa erabiltzen ditu eta zein ohol jotzen duzun ezagutzen ikasten du (partituran zure kolpeak ohol bakoitzeko tonu batekin agertzen dira, eta makinak zuk erabiltzen dituzun oholekin erantzuten du). <b>Probatu ezagutza</b>k zein ohol entzuten duen erakusten du. Multzoa nabigatzaile honetan gordetzen da; <b>Deskargatu (.zip)</b> aukerak WAV karpeta gisa gordetzen du.</p><p>Soinuak zuk zeuk ere presta ditzakezu: jarri kolpe bakoitzeko fitxategi bat karpeta batean eta kargatu <b>Kargatu karpeta…</b> botoiarekin. Izenak: <code>plankPZL.wav</code> (edo .mp3…), non <b>P</b> = ohola (0–9), <b>Z</b> = oholaren gunea, muturretik erdirantz (0–4), <b>L</b> = maila, kolperik leunenetik gogorrenera (0–9). Ohol bakoitzeko gune bat eta 3–5 maila nahikoak dira.</p>
<p>Grabatu gela isil batean, mono-n eta zure makilekin: hainbat kolpe leku bakoitzean, leunetik gogorrera, bakoitza amaitu arte jotzen utzita. Moztu kolpe bakoitza erasoaren aurretik apur bat hasita, itzali arte; jarri fade-out labur bat eta normalizatu fitxategi bakoitza (bolumena aplikazioak jartzen du). <a href="https://github.com/enrike/Txalaparta/blob/web-audio-test/docs/SAMPLES.eu.md" target="_blank" rel="noopener">Gida osoa</a>.</p>
<h2>EZARPENAK: saioak</h2><p>Saio batek ezarpenak, makinak ikasitakoa eta soinu multzoa gordetzen ditu. <b>Gorde</b> aukerak JSON fitxategi batean idazten du eta zerrendara gehitzen du; <b>Inportatu</b> aukerak saio fitxategiak gehitzen ditu; zerrendan bat aukeratzean aplikatzen da (berriro aukeratzen baduzu, berriz kargatzen da); <b>×</b> zerrendatik kentzen du (fitxategia ez da ezabatzen). <b>saio berria</b> hutsetik hasten da (ezarpen lehenetsiak, memoria hutsa) eta <b>balio lehenetsiak</b> ezarpenak bakarrik berrezartzen ditu; biek bi klik behar dituzte. Mikrofonoa, joan-etorria, bolumena eta MIDIa ordenagailu honenak dira eta ez dira saioetan gordetzen. Karpeta batetik kargatutako soinu multzoa berriro kargatu behar da.</p>
<h2>MIDI</h2><p>Goiko barrako <b>MIDI</b> botoiak MIDI ezarpenak irekitzen ditu (lehen aldian nabigatzaileak baimena eskatzen du; ez dabil iPhone/iPad-en). <b>MIDI sarrera</b>k padekin jotzeko aukera ematen du mikrofonoaren ordez: 36 nota = 1. ohola, 37 = 2. ohola… <b>MIDI irteera</b>k kolpeak nota gisa bidaltzen ditu: zu 1. kanalean eta makina 2. kanalean. <b>⤓ MIDI</b> botoiak, partituraren gainean, hasieratik (edo <b>Berrabiarazi</b>-tik) jotako guztia MIDI fitxategi gisa gordetzen du, nota eta kanal berberekin.</p>
<h2>Grabatu WAV</h2><p>WAV estereo bat grabatzen du: ezkerrean mikrofonoa, eskuinean makina.</p>
<h2>Instalatu</h2><p>Aplikazioa beste edozein bezala instala daiteke: mugikorrean, nabigatzailearen menuko <b>Gehitu hasierako pantailan</b> (edo <b>Instalatu aplikazioa</b>); ordenagailuan, helbide-barrako instalatzeko ikonoa. Konexioarekin behin ireki ondoren, konexiorik gabe ere badabil.</p>`,
  };
  function renderHelp () { $('helpIn').innerHTML = (HELP[I18N.lang] || HELP.en) + `<p><button class="btn" id="bHelpClose">OK</button></p>`; $('bHelpClose').onclick = () => $('help').classList.remove('show'); }
  $('bHelp').onclick = () => { $('help').classList.add('show'); $('help').scrollTop = 0; };
  $('bHowTo').onclick = () => { $('help').classList.add('show'); document.getElementById('hPlanks').scrollIntoView(); };
  $('help').onclick = (e) => { if (e.target.id === 'help') $('help').classList.remove('show'); };
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('help').classList.remove('show'); });

  // ---------------------------------------------------------------- drawing
  const peakOf = (an, buf) => { an.getFloatTimeDomainData(buf); let p = 0; for (let i = 0; i < buf.length; i++) p = Math.max(p, Math.abs(buf[i])); return p; };
  const meterW = (p) => Math.max(0, Math.min(100, (20 * Math.log10(p + 1e-9) + 60) / 60 * 100)) + '%';
  let abuf;
  function draw () {
    requestAnimationFrame(draw);
    if (!ctx || !eng) return;
    const now = ctx.currentTime - DET_LAG;
    trim(now);
    abuf = abuf || new Float32Array(1024);
    $('mIn').style.width = meterW(peakOf(anIn, abuf));
    $('mOut').style.width = meterW(peakOf(anOut, abuf));
    if (eng.P) M.P = eng.P;
    const labels = { human: t('human'), machine: t('machine') };
    drawCircle($('circle'), { now, P: M.P, barStart: M.barStart, human: M.human, machine: M.machine, labels });
    drawScore($('score'), { now, human: M.human, machine: M.machine, phrases: M.phrases, hutsunes: M.hutsunes, groups: M.groups, env: M.env },
      { zoom: S.scZoom, groups: S.scGroups, audio: S.scAudio, floorDb: S.floorDb, numPlanks, labels });
    if (++frames % 60 === 0) micStatus();
  }
  let frames = 0;
  document.addEventListener('pointerdown', () => { if (ctx && ctx.state !== 'running') ctx.resume(); });

  // ---------------------------------------------------------------- start
  $('ver').textContent = 'v' + VERSION;
  I18N.apply(); relabel(); showInit();
  $('bStart').onclick = async () => {
    $('bStart').disabled = true;
    $('startMsg').textContent = t('Starting…');
    try { await startAudio(); $('start').classList.add('hide'); showMem(); }
    catch (e) {
      $('bStart').disabled = false;
      $('startMsg').textContent = (e.name ? e.name + ': ' : '') + (e.message || e) +
        (window.isSecureContext ? '' : ' — the page must be opened over https or localhost');
    }
  };
  // installable app that also works offline (not in the single-file build)
  if (!EMBED && 'serviceWorker' in navigator && /^https?:$/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(() => {});

  globalThis.TxalaApp = { get eng () { return eng; }, get ctx () { return ctx; }, M, S,   // for tests and the console
    get classifier () { return classifier; }, get setName () { return setName; },
    LOG, test: { playIn: (plank, vel, when) => playSample(plank, vel, when, inputBus), closeMic,
      midiMessage: (data, timeStamp) => onMidiIn({ data, timeStamp }), useMidiInput: (port) => { midiInPort = port; applyRouting(); },
      midiOutput: (port) => { midiOutPort = port; } } };
})();
