// SPDX-License-Identifier: GPL-3.0-or-later
// Engine tests: the engine plays against the virtual player in a simulated room.
// The machine's sound reaches the microphone after the true round trip (so it hears
// itself), the engine starts with a wrong latency estimate, and detection has small
// timing errors. Run: node web/engine/test/engine-test.js
const { Engine } = require('../engine.js');
const { seeded } = require('../virtual-player.js');
const { SampleChooser, groupSampleNames, layoutOf } = require('../samples.js');
const { VariableOrderMemory, FixedOrderMemory } = require('../memory.js');
const { TempoFollower } = require('../tempo.js');
const { scoreToMidi, readMidiNotes } = require('../midifile.js');
const { makeSession, readSession, sessionFileName, SESSION_DEFAULTS } = require('../session.js');

let failures = 0;
function check (name, ok, info = '') {
  console.log((ok ? '[ok]   ' : '[FAIL] ') + name + (info ? '  — ' + info : ''));
  if (!ok) failures++;
}

const { simulate, evs, median } = require('./sim.js');

// ---------------------------------------------------------------- unit checks
{
  const t = new TempoFollower();
  let time = 0;
  for (let i = 0; i < 40; i++) { t.onStart(time); time += 60 / (60 + i); }   // 60 → 99 bars/min
  check('tempo follows an acceleration', Math.abs(60 / t.P - 99) < 4, (60 / t.P).toFixed(1) + ' bars/min (true 99)');
}
{
  const files = groupSampleNames(['plank000.wav', 'plank001.wav', 'plank020.wav', 'plank200.wav', 'plank201.wav', 'plank202.wav']);
  const c = new SampleChooser(layoutOf(files), seeded(3));
  let okZones = true;
  for (let i = 0; i < 200; i++) { const s = c.choose(0, Math.random()); if (!files[s.plank][s.zone] || !files[s.plank][s.zone][s.level]) okZones = false; }
  check('samples: zones with gaps are never empty (old bug #3)', okZones);
  check('samples: a plank without samples uses the nearest one (old bug #4)', c.choose(1, 0.5).plank !== 1 && c.choose(5, 0.5).plank === 2);
  check('samples: louder velocity, louder level', c.choose(2, 0.05).level === 0 && c.choose(2, 0.99).level === 2);
}
{
  const m = new FixedOrderMemory(2), seq = [];
  let ok = true;
  for (let i = 0; i < 200; i++) { seq.push(i % 5); m.learn(seq); const p = m.predict(seq); if (p.length !== 5 || Math.abs(p.reduce((a, b) => a + b) - 1) > 1e-9) ok = false; }
  check('old Markov memories give valid distributions', ok);
}

// ---------------------------------------------------------------- simulations
{ // phone: loud jittery echo whose ring re-triggers the detector (D45)
  const { log } = simulate({ seconds: 150, seed: 5, player: { bpm: 70 }, phone: true });
  const ends = evs(log, 'phraseEnd'), truthN = log.human.filter(h => h.n > 0).length;
  let same = 0, matched = 0;
  for (const e of ends) {
    const h = log.human.find(x => x.detStart !== null && Math.abs(x.detStart - e.t) < 0.03);
    if (h) { matched++; if (h.n === e.n) same++; }
  }
  check('phone echo: no phrases made of the machine sound', Math.abs(ends.length - truthN) <= 5, ends.length + ' detected / ' + truthN + ' played');
  check('phone echo: number of hits right', same >= matched * 0.93 && matched >= truthN * 0.93, same + ' / ' + matched);
}
{ // sudden slow-down, 100 → 80 bars/min: the answers are back at half the bar within a few bars (D47)
  const bpm = (t) => t < 30 ? 70 + 30 * t / 30 : t < 70 ? 80 : 100;
  const { log } = simulate({ seconds: 70, seed: 3, player: { bpm: 70 }, tempoAt: bpm });
  const H = evs(log, 'phraseStart').map(e => e.t), rs = [];
  for (const a of evs(log, 'answer')) {
    const i = H.findIndex((t, k) => k + 1 < H.length && t <= a.t && H[k + 1] > a.t);
    if (i >= 0 && H[i] > 40 && H[i + 1] - H[i] < 1) rs.push((a.t - H[i]) / (H[i + 1] - H[i]));   // not across hutsunes
  }
  const off = rs.filter(r => Math.abs(r - 0.5) > 0.08).length;
  check('tempo: after a sudden slow-down the answers are at half the bar', rs.length > 30 && off <= rs.length * 0.1, off + ' of ' + rs.length + ' off');
}
{ // slow tempo with a loose human: late phrases are not taken for empty first places (D52)
  let leads = 0, n = 0;
  for (const seed of [7, 8, 9]) {
    const { log } = simulate({ seconds: 240, seed, player: { bpm: 40, pattern: [4], jitter: 0.06 }, feedback: false });
    const ps = evs(log, 'phraseStart'); n += ps.length; leads += ps.filter(e => e.lead > 0).length;
  }
  check('slow and loose: late phrases are not empty first places', leads <= n * 0.12, leads + ' of ' + n);
}
{ // a figure the human has not played: built from the human's pairs (D52)
  const e = new Engine({ rng: seeded(1) });
  e.bank[2] = [{ n: 2, lead: 0, hits: [{ dt: 0, lvl: 0.9, plank: 2 }, { dt: 0.1, lvl: 0.4, plank: 0 }] }];
  const h = e.realise({ n: 4 });
  check('quadruple from the human\'s pairs: its planks and dynamics',
    h.map(x => x.plank).join('') === '2020' && h[0].vel > h[1].vel + 0.3 && h[2].vel > h[3].vel + 0.3, JSON.stringify(h.map(x => [x.plank, +x.vel.toFixed(2)])));
}
{ // the machine's own motif (D53): with a human repeating a cell of two phrases, the machine
  // also plays a cell of two phrases (the same figure two bars apart more than one bar apart)
  let a2 = 0, a1 = 0, n = 0;
  for (const seed of [1, 2, 3]) {
    const { log } = simulate({ seconds: 180, seed, player: { bpm: 70, pattern: [2, 3] }, feedback: false, params: { mode: 'intent' } });
    const A = evs(log, 'answer').filter(a => a.bar > 20);
    for (let i = 2; i < A.length; i++) { n++; if (A[i].n === A[i - 2].n) a2++; if (A[i].n === A[i - 1].n) a1++; }
  }
  check('motif: the machine repeats a cell of two phrases', a2 > a1 + 0.2 * n, 'same as 2 bars before ' + (a2 / n).toFixed(2) + ', as 1 bar before ' + (a1 / n).toFixed(2));
  const e = new Engine({ rng: seeded(2) });
  const h = e.realise({ n: 3, copy: { n: 3, lead: 0.1, hits: [{ dt: 0, lvl: 0.5 }, { dt: 0.1, lvl: 0.5 }, { dt: 0.2, lvl: 0.5 }] } });
  check('triples and quadruples have no empty first places', h[0].dt === 0, 'first hit at ' + h[0].dt);
}
{ // headphones (D54): the microphone does not hear the machine, and a player who listens to it
  // plays close to it. The human's hits near the machine's must neither move the latency estimate
  // (it grew bar after bar and the machine played earlier and earlier) nor be lost as its sound.
  let moved = 0, worst = 0, lost = 0, n = 0, det = 0, truth = 0;
  for (const [bpm, pattern] of [[90, [4]], [100, [3]], [110, [4]], [100, [2, 2, 3, 4]]]) {
    const { log, eng, R } = simulate({ seconds: 180, seed: 2, player: { bpm, pattern, coupling: 0.6 }, feedback: false });
    const d = Math.abs(eng.params.roundTrip - R); worst = Math.max(worst, d); if (d > 0.005) moved++;
    lost += evs(log, 'own').filter(e => e.t > 30).length; n++;
    det += evs(log, 'phraseEnd').filter(e => e.t > 30).length; truth += log.human.filter(h => h.n > 0 && h.start > 30).length;
  }
  check('headphones: the latency estimate stays', moved === 0, 'moved in ' + moved + ' of ' + n + ' runs, at most ' + Math.round(worst * 1000) + ' ms');
  check('headphones: no human hits lost as the machine\'s sound', lost === 0 && Math.abs(det - truth) <= truth * 0.02, lost + ' lost, ' + det + ' phrases / ' + truth);
}
{ // the engine's clock runs behind the audio clock (the detector reports hits late): answers are
  // still decided in time, so their first hit is not played late (D54)
  const { log } = simulate({ seconds: 120, seed: 3, player: { bpm: 80 } });
  check('answers decided in time: first hits not played late', log.clamped.length <= log.plays * 0.02, log.clamped.length + ' of ' + log.plays + ' hits played late');
}
{ // a player slowing down over a few bars (80 to 60 bars/min in 4 s): the answers follow at the
  // middle of the bar instead of coming early (late phrases were taken for empty starts, D55)
  const f = [];
  for (const seed of [1, 2, 3, 4, 5]) {
    const bpm = (t) => t < 30 ? 80 : t < 34 ? 80 - 20 * (t - 30) / 4 : 60;
    const { log } = simulate({ seconds: 50, seed, player: { bpm: 80, jitter: 0.012 }, tempoAt: bpm, feedback: false });
    const H = log.human.filter(h => h.n > 0);
    for (const m of log.machine) {
      const i = H.findIndex((h, k) => k + 1 < H.length && h.start <= m.start && H[k + 1].start > m.start);
      if (i >= 0 && H[i].start > 30 && H[i].start < 40 && H[i + 1].start - H[i].start < 1.6) f.push((m.hits[0].real - H[i].start) / (H[i + 1].start - H[i].start));
    }
  }
  f.sort((a, b) => a - b);
  check('slowing down: the answers follow', f.length > 30 && f[Math.floor(f.length * 0.1)] > 0.35, 'place in the bar p10 ' + f[Math.floor(f.length * 0.1)].toFixed(2) + ', median ' + f[f.length >> 1].toFixed(2));
}
{ // latency estimate far off (laptop: 100 ms too long, 80 ms too short): the machine finds its own sound (D50)
  for (const d of [0.1, -0.08]) {
    const { log, eng, R } = simulate({ seconds: 120, seed: 4, player: { bpm: 70 }, rtGuess: 0.135 + d, phone: true });
    const ends = evs(log, 'phraseEnd').length, truthN = log.human.filter(h => h.n > 0).length;
    check('latency ' + (d > 0 ? 'too long' : 'too short') + ' by ' + Math.abs(d * 1000) + ' ms: found, no phrases of its own sound',
      Math.abs(eng.params.roundTrip - R) < 0.012 && ends <= truthN * 1.1, (eng.params.roundTrip * 1000).toFixed(0) + ' ms (true ' + (R * 1000).toFixed(0) + '), ' + ends + ' phrases / ' + truthN);
  }
}
{ // fast phrases of four hits: not joined in twos before the tempo is known (D51)
  const { log, eng } = simulate({ seconds: 60, seed: 2, player: { bpm: 110, pattern: [4, 3, 4, 4] }, feedback: false, rtGuess: 0.1 });
  check('fast quadruples: the tempo is the bar, not two', eng.P && Math.abs(eng.P - 60 / 110) < 0.02, eng.P && eng.P.toFixed(3) + ' s (true ' + (60 / 110).toFixed(3) + ')');
}
{ // steady player, machine hears itself, latency guess 30 ms wrong
  const { log, eng, R } = simulate({ seconds: 150, seed: 2, player: { bpm: 70 }, rtGuess: 0.135 + 0.03, inLat: 0.05, outLat: 0.085 });
  const ends = evs(log, 'phraseEnd'), truthN = log.human.filter(h => h.n > 0).length;
  check('phrases: as many human phrases as played (own sound ignored)', Math.abs(ends.length - truthN) <= 2, ends.length + ' detected / ' + truthN + ' played');
  // compare sizes phrase by phrase, matched by start time
  let same = 0, matched = 0;
  for (const e of ends) {
    const h = log.human.find(x => x.detStart !== null && Math.abs(x.detStart - e.t) < 0.03);
    if (h) { matched++; if (h.n === e.n) same++; }
  }
  check('phrases: number of hits right', same >= matched * 0.97 && matched >= truthN * 0.95, same + ' / ' + matched);
  check('latency: measured from its own hits', Math.abs(eng.params.roundTrip - R) < 0.004, (eng.params.roundTrip * 1000).toFixed(1) + ' ms (true ' + (R * 1000).toFixed(1) + ', start ' + ((R + 0.03) * 1000).toFixed(0) + ')');
  // answer timing: machine phrase start vs human phrase start + timing·P (real time)
  const errs = [];
  for (const m of log.machine) {
    const h = log.human.filter(x => x.start < m.start).pop();
    if (h && m.bar > 12) errs.push(m.start - (h.start + 0.5 * h.P));
  }
  const med = median(errs.map(Math.abs));
  check('answers land half a bar after the human phrase', med < 0.015, 'median error ' + (med * 1000).toFixed(1) + ' ms over ' + errs.length + ' answers');
  check('no false hutsunes with a steady player', evs(log, 'hutsune').length <= log.human.filter(h => h.n === 0).length + 1,
    evs(log, 'hutsune').length + ' detected / ' + log.human.filter(h => h.n === 0).length + ' played');
}
{ // hutsunes
  const { log } = simulate({ seconds: 150, seed: 4, player: { bpm: 75, style: [0.15, 0.1, 0.6, 0.15, 0] } });
  const truth = log.human.filter((h, i) => h.n === 0 && i > 4).length;
  const found = evs(log, 'hutsune').length;
  check('hutsunes found', found >= truth * 0.8 && found <= truth * 1.2 + 1, found + ' detected / ' + truth + ' played');
}
{ // accelerating player
  const { log, eng } = simulate({ seconds: 120, seed: 5, player: { bpm: 60, accel: 25 } });
  const trueBpm = 60 / log.human[log.human.length - 3].P;
  check('tempo follows an accelerating player', Math.abs(60 / eng.P - trueBpm) < 4, (60 / eng.P).toFixed(1) + ' vs ' + trueBpm.toFixed(1) + ' bars/min');
}
{ // imitation mode repeats the human phrase it answers: the one of this bar when there is time
  // to hear it, else the previous one (D44)
  const { log } = simulate({ seconds: 90, seed: 6, params: { mode: 'imitation' }, player: { style: [0, 0.3, 0.4, 0.3, 0] } });
  const ans = evs(log, 'answer').filter(a => a.bar > 3), ends = evs(log, 'phraseEnd');
  let ok = 0;
  for (const a of ans) { const src = ends.filter(e => e.bar === (a.to === 'previous' ? a.bar - 1 : a.bar))[0]; if (src && src.n === a.n) ok++; }
  const cur = ans.filter(a => a.to !== 'previous').length;
  check('imitation repeats the human phrase it answers', ok >= ans.length * 0.9, ok + ' / ' + ans.length);
  check('the machine answers the phrase of this bar when there is time', cur >= ans.length * 0.8, cur + ' / ' + ans.length);
}
{ // memory: the human always answers with a fixed rule; the machine learns to answer the same way
  const rule = { 1: 3, 2: 2, 3: 1, 4: 2, 0: 2 };
  const { log } = simulate({ seconds: 300, seed: 7, params: { mode: 'intent', initiative: 0 }, player: { respond: (m) => rule[m] } });
  const ans = evs(log, 'answer').filter(a => a.bar > 120 && a.mode === 'follow'), ends = evs(log, 'phraseEnd');
  let ok = 0, n = 0;
  for (const a of ans) { const prev = ends.filter(e => e.bar === a.bar - 1)[0]; if (prev) { n++; if (rule[prev.n] === a.n) ok++; } }
  check('memory learns how the player answers', ok >= n * 0.7, ok + ' / ' + n + ' answers follow the learnt rule');
}
{ // intention: stable player → proposals; follower accepts some, stubborn one rejects
  const follower = simulate({ seconds: 300, seed: 8, params: { initiative: 0.8 }, player: { follow: 0.9, coupling: 0.6, style: [0, 0.05, 0.9, 0.05, 0] } });
  const stubborn = simulate({ seconds: 300, seed: 8, params: { initiative: 0.8 }, player: { follow: 0, coupling: 0, style: [0, 0.05, 0.9, 0.05, 0] } });
  const pf = evs(follower.log, 'proposal'), ps = evs(stubborn.log, 'proposal');
  const acc = (p) => p.filter(e => e.state === 'accepted').length, starts = (p) => p.filter(e => e.state === 'start').length;
  check('a stable player gets proposals', starts(pf) >= 5 && starts(ps) >= 5, starts(pf) + ' and ' + starts(ps) + ' proposals in 5 min');
  const rate = (p) => acc(p) / Math.max(1, starts(p));
  check('a following player accepts more proposals than a stubborn one', rate(pf) > rate(ps) + 0.2, acc(pf) + '/' + starts(pf) + ' vs ' + acc(ps) + '/' + starts(ps));
  const quiet = simulate({ seconds: 300, seed: 8, params: { initiative: 0 }, player: { style: [0, 0.05, 0.9, 0.05, 0] } });
  check('initiative 0: no proposals', starts(evs(quiet.log, 'proposal')) === 0);
}
{ // proposals look for divergence in figures and planks, not in tempo or dynamics (D34)
  const opts = (follow, seed = 8) => ({ seconds: 300, seed, params: { initiative: 0.8, numPlanks: 3 }, player: { follow, coupling: follow ? 0.6 : 0, style: [0, 0.05, 0.9, 0.05, 0], planks: [1, 1, 0.03] } });
  const runs = (follow) => [8, 11, 12].flatMap(seed => evs(simulate(opts(follow, seed)).log, 'proposal'));
  const f = runs(0.9), s = runs(0);
  const starts = f.concat(s).filter(e => e.state === 'start');
  const fp = starts.filter(e => e.kind === 'figure' || e.kind === 'planks').length / starts.length;
  check('proposals: mostly figures and planks', fp >= 0.7, Math.round(100 * fp) + ' % of ' + starts.length);
  const pl = (p, st) => p.filter(e => e.kind === 'planks' && e.state === st).length;
  check('plank proposals: a following player takes them up, a stubborn one does not',
    pl(f, 'start') >= 2 && pl(f, 'accepted') / pl(f, 'start') > 0.5 && pl(s, 'accepted') / Math.max(1, pl(s, 'start')) < 0.2,
    pl(f, 'accepted') + '/' + pl(f, 'start') + ' vs ' + pl(s, 'accepted') + '/' + pl(s, 'start'));
}
{ // dynamics: the machine follows a slow crescendo of the player (consensus, D34)
  const r = simulate({ seconds: 180, seed: 3, params: { initiative: 0.3 }, player: { level: 0.2, levelRamp: 0.25, style: [0, 0.05, 0.9, 0.05, 0] } });
  const v = r.log.machine.filter(m => m.start > 30).map(m => m.hits.reduce((a, x) => a + x.vel, 0) / m.hits.length);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length, a = mean(v.slice(0, 20)), b = mean(v.slice(-20));
  check('dynamics: the machine follows a crescendo', b > a + 0.12, a.toFixed(2) + ' → ' + b.toFixed(2));
}
{ // the end: the human rests, the machine answers, the human rests again → stop (D40);
  // a rest of the machine followed by one of the human is not the end
  const P = 0.8;
  const run = (bars, restAt) => {
    const played = [], events = [];
    const e = new Engine({ rng: seeded(4), params: { roundTrip: 0, selfFilter: false, autoLatency: false }, onPlay: (h) => played.push(h), onEvent: (x) => events.push(x) });
    let t = 1, c = 0, forced = false;
    for (let bar = 0; bar < bars; bar++, t += P) {
      if (bar === restAt) continue;   // a human rest in the middle
      for (const dt of [0, 0.12]) {
        while (c < t + dt) { e.tick(c); c += 0.005; }
        e.hit({ t: t + dt, amp: 0.2 });
        if (restAt !== null && bar === restAt - 1 && !forced) { forced = true; const d = e.decide.bind(e); e.decide = () => { e.decide = d; return { n: 0, mode: 'test', surprise: 0 }; }; }
      }
    }
    return { played, events, stop: t, e, c };
  };
  const r = run(14, null);
  let c = r.c;
  for (; c < r.stop + 4 * P; c += 0.005) r.e.tick(c);
  const end = r.events.find(x => x.type === 'reset');
  const after = r.played.filter(h => h.t > r.stop - 0.2);
  check('the end: human rest, machine answer, human rest stop the play',
    end && end.reason === 'end' && end.t > r.stop + 0.5 * P && end.t < r.stop + 1.5 * P && after.length && after.every(h => h.t < r.stop + P),
    end ? end.reason + ' at +' + (end.t - r.stop).toFixed(2) + ' s, ' + after.length + ' machine hits after the stop' : 'no end');
  const r2 = run(20, 14);
  check('the end: a machine rest and then a human rest do not stop the play',
    !r2.events.some(x => x.type === 'reset') && r2.events.some(x => x.type === 'hutsune'),
    r2.events.filter(x => x.type === 'reset').map(x => x.reason).join(',') || 'no reset');
  const im = simulate({ seconds: 120, seed: 5, params: { mode: 'imitation' }, player: { style: [0.3, 0.1, 0.5, 0.1, 0] } });
  const seq = im.eng.seq; let rr = 0; for (let i = 1; i < seq.length; i++) if (seq[i] === 0 && seq[i - 1] === 0) rr++;
  check('imitation never answers a rest with a rest', rr === 0, rr + ' double rests');
}
{ // roles: stable player → machine is errena; improvising player → machine keeps the base (txakun)
  const roles = (log) => { const a = evs(log, 'answer').filter(x => x.bar > 30); return a.filter(x => x.role === 'txakun').length / a.length; };
  const stable = simulate({ seconds: 240, seed: 9, params: { initiative: 0.7 }, player: { style: [0, 0.05, 0.9, 0.05, 0] } });
  const wild = simulate({ seconds: 240, seed: 9, params: { initiative: 0.7 }, player: { improvise: 0.8 } });
  check('roles: with a steady player the machine is mostly errena', roles(stable.log) < 0.5, Math.round(100 * roles(stable.log)) + ' % txakun');
  check('roles: with an improvising player the machine is mostly txakun', roles(wild.log) > 0.5, Math.round(100 * roles(wild.log)) + ' % txakun');
}
{ // long silence resets the playing but keeps the memory
  const e = new Engine({ params: {} });
  let t = 0; for (let i = 0; i < 10; i++) { e.hit({ t, amp: 0.1 }); e.hit({ t: t + 0.1, amp: 0.1 }); for (let c = t; c < t + 0.8; c += 0.01) e.tick(c); t += 0.8; }
  const learnt = e.vom.counts.size;
  e.tick(t + 5);
  check('long silence resets tempo, keeps memory', e.P === null && e.vom.counts.size >= learnt && learnt > 0);
}
{ // a wrong tempo learnt at the start (e.g. other sounds) is corrected, false hutsunes stop
  const e = new Engine({ rng: seeded(3), params: { answer: false } });
  const hits = [], P0 = 0.857, hut = [];
  for (let i = 0; i < 6; i++) hits.push(1 + 0.5 * i);                     // beeps every 0.5 s
  for (let i = 0; i < 24; i++) hits.push(4.3 + P0 * i, 4.42 + P0 * i);   // then 2-hit phrases
  e.onEvent = (x) => { if (x.type === 'hutsune') hut.push(x.t); };
  let k = 0;
  for (let c = 0; c < 4.3 + 24 * P0; c += 0.005) { while (k < hits.length && hits[k] <= c) e.hit({ t: hits[k++], amp: 0.1 }); e.tick(c); }
  const late = hut.filter(x => x > 4.3 + 14 * P0).length;
  check('a wrong starting tempo is corrected', Math.abs(e.P - P0) < 0.05 && late === 0, 'P ' + e.P.toFixed(3) + ', hutsunes in the last 10 bars: ' + late);
}
{ // sample names in other formats; WAV preferred when a sample comes twice
  const f = groupSampleNames(['plank000.mp3', 'plank000.wav', 'plank001.ogg', 'plank012.MP3', 'notes.txt', 'plank010.flac']);
  check('samples: any audio format, WAV preferred over the same sample in MP3',
    JSON.stringify(f) === JSON.stringify([[['plank000.wav', 'plank001.ogg'], ['plank010.flac', 'plank012.MP3']]]));
}
{ // memory export / import
  const { eng } = simulate({ seconds: 60, seed: 10 });
  const data = JSON.parse(JSON.stringify(eng.exportMemory()));
  const e2 = new Engine({}); e2.importMemory(data);
  check('memory export/import', JSON.stringify(e2.exportMemory()) === JSON.stringify(eng.exportMemory()));
  let threw = false; try { e2.importMemory({ app: 'Lauki' }); } catch (err) { threw = true; }
  check('memory of another app is refused', threw);
}

// ---------------------------------------------------------------- rhythms of the txalaparta videos
// (analysis of the txalamusic clips: figures, gaps and hutsune phrases measured there)
const gapsOf = (m) => m.hits.slice(1).map((h, i) => h.real - m.hits[i].real);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
{ // tukutun: triples are played in about the time of a pair, and the machine plays them so
  const { log } = simulate({ seconds: 150, seed: 21, player: { bpm: 70, style: [0, 0, 0.7, 0.3, 0] }, params: { mode: 'markov1' } });
  const g2 = log.machine.filter(m => m.hits.length === 2 && m.bar > 10).flatMap(gapsOf);
  const g3 = log.machine.filter(m => m.hits.length === 3 && m.bar > 10).flatMap(gapsOf);
  const r = mean(g3) / mean(g2);
  check('tukutun: the machine plays triples denser than pairs', g3.length >= 6 && r > 0.5 && r < 0.72,
    'gap ratio ' + r.toFixed(2) + ' (videos 0.6) over ' + g3.length / 2 + ' triples');
}
{ // lauko: two hits spread over the turn (a quarter of the bar apart)
  const { log } = simulate({ seconds: 150, seed: 22, player: { bpm: 47, pattern: [2], gap: 0.25, jitter: 0.004 } });
  const ends = evs(log, 'phraseEnd').filter(e => e.bar > 3);
  check('lauko: human turns are read as 2 hits', ends.filter(e => e.n === 2).length >= ends.length * 0.95, ends.filter(e => e.n === 2).length + ' / ' + ends.length);
  const g = log.machine.filter(m => m.hits.length === 2 && m.bar > 10).flatMap(gapsOf);
  const P = 60 / 47;
  check('lauko: the machine answers with the same spread', Math.abs(mean(g) / P - 0.25) < 0.03, 'gap ' + (mean(g) / P).toFixed(3) + ' of the bar');
}
{ // hutsune: empty turns in phrases (1 0 1 0 1 0 0 0 in the video). It starts with two full turns,
  // as in the video: a start of 0 2 0 2 cannot be told from a bar twice as long.
  const { log } = simulate({ seconds: 150, seed: 23, player: { bpm: 72, pattern: [2, 2, 0, 2, 0, 2, 0, 2], jitter: 0.004 } });
  const truth = log.human.filter((h, i) => h.n === 0 && i > 4).length, found = evs(log, 'hutsune').length;
  check('hutsune phrases: empty turns found', found >= truth * 0.9 && found <= truth + 1, found + ' detected / ' + truth + ' played');
  check('hutsune phrases: the machine never stops', !evs(log, 'reset').length, evs(log, 'reset').map(e => e.reason).join(',') || 'no reset');
}
{ // ttan: the single hit falls on the place of the second hit of a pair
  const { log } = simulate({ seconds: 150, seed: 24, player: { bpm: 70, style: [0, 0.4, 0.6, 0, 0], lateSingle: true } });
  const ends = evs(log, 'phraseEnd').filter(e => e.bar > 3);
  let same = 0, matched = 0;
  for (const e of ends) {
    const h = log.human.find(x => x.detStart !== null && Math.abs(x.detStart - e.t) < 0.03);
    if (h) { matched++; if (h.n === e.n) same++; }
  }
  check('ttan: late single hits are read as 1 hit', same >= matched * 0.97 && matched >= ends.length * 0.95, same + ' / ' + matched);
  // late singles pull single bars a little: the median over the last 40 bars
  const Pm = median(evs(log, 'phraseStart').slice(-40).map(e => e.P));
  check('ttan: the tempo is kept', Math.abs(Pm * 70 / 60 - 1) < 0.03, (60 / Pm).toFixed(1) + ' bars/min (true 70)');
}

{ // figures with empty places (D42): |x||, x||, x| ... counted by their sounding hits, the tempo
  // follows the turn and not the late first hit, and the machine plays the shapes back
  const { log } = simulate({ seconds: 400, seed: 25, player: { bpm: 70, style: [0, 0, 0.4, 0.3, 0.3], holes: 0.4, jitter: 0.004 }, params: { mode: 'imitation' } });
  const ends = evs(log, 'phraseEnd').filter(e => e.bar > 3);
  let same = 0, matched = 0, leadOk = 0, leadN = 0;
  const lateH = (x) => x && x.detStart !== null && x.detStart - 0.05 - x.start > 0.04;   // first place left empty
  for (const e of ends) {
    const i = log.human.findIndex(x => x.detStart !== null && Math.abs(x.detStart - e.t) < 0.03);
    if (i < 0) continue;
    const h = log.human[i];
    matched++; if (h.n === e.n) same++;
    if (lateH(log.human[i - 1])) continue;   // the second of two in a row is not looked for (D42)
    if (lateH(h)) { leadN++; if (e.lead > 0.03) leadOk++; } else if (e.lead > 0.03) leadN++;
  }
  check('holes: phrases counted by their sounding hits', same >= matched * 0.97 && matched >= ends.length * 0.95, same + ' / ' + matched);
  check('holes: empty first places are recognised', leadN > 10 && leadOk >= leadN * 0.85, leadOk + ' / ' + leadN);
  const Pm = median(evs(log, 'phraseStart').slice(-40).map(e => e.P));
  check('holes: the tempo is kept', Math.abs(Pm * 70 / 60 - 1) < 0.03, (60 / Pm).toFixed(1) + ' bars/min (true 70)');
  // the machine copies the shape: its late answers follow human phrases with an empty first place
  const endsAll = evs(log, 'phraseEnd'), ansAll = evs(log, 'answer');
  let lateM = 0, lateMok = 0;
  for (const m of log.machine.filter(x => x.bar > 6)) {
    const hs = log.human.filter(x => x.start < m.start), h = hs[hs.length - 1];
    const a = ansAll.find(x => x.bar === m.bar);
    if (!h || !a) continue;
    const src = endsAll.find(e => e.bar === (a.to === 'previous' ? m.bar - 1 : m.bar));
    const off = m.start - (h.start + 0.5 * h.P);
    // a late first hit not taken as an empty place (the second of two in a row) delays the turn
    if (h.detStart !== null && h.detStart - 0.05 - h.start > 0.04 && !(src && src.lead > 0.03)) continue;
    if (off > 0.06) { lateM++; if (src && src.n === m.hits.length && src.lead > 0.03) lateMok++; }
  }
  check('holes: the machine plays empty first places back', lateM >= 4 && lateMok >= lateM * 0.8, lateMok + ' / ' + lateM + ' late answers copy a human phrase with an empty first place');
}

{ // score export: MIDI file with one track per player, times kept in seconds
  const score = { human: [{ t: 10, lvl: 0.5, plank: 0 }, { t: 10.25, lvl: 1, plank: 2 }],
    machine: [{ t: 11, lvl: 0, plank: 1 }, { t: 1000.5, lvl: 0.7, plank: 0 }], marks: [{ t: 10, text: '1' }, { t: 12, text: 'hutsune' }] };
  const f = scoreToMidi(score);
  const r = readMidiNotes(f);
  const hn = r.notes.filter(n => n.track === 1), mn = r.notes.filter(n => n.track === 2);
  check('MIDI file: header, 3 tracks', String.fromCharCode(...f.slice(0, 4)) === 'MThd' && f[11] === 3);
  check('MIDI file: human notes on channel 1, at real times, note 36 + plank',
    hn.length === 2 && hn[0].t === 0 && Math.abs(hn[1].t - 0.25) < 1e-3 && hn[1].note === 38 && hn[1].vel === 127 && hn.every(n => n.ch === 0));
  check('MIDI file: machine notes on channel 2', mn.length === 2 && mn[0].note === 37 && mn[0].vel === 1 && Math.abs(mn[1].t - 990.5) < 1e-3 && mn.every(n => n.ch === 1));
  check('MIDI file: markers', r.marks.length === 2 && r.marks[1].text === 'hutsune' && Math.abs(r.marks[1].t - 2) < 1e-3);
  check('MIDI file: an empty score is still a valid file', readMidiNotes(scoreToMidi({ human: [], machine: [] })).notes.length === 0);
}
{ // sessions
  const s = makeSession(Object.assign({}, SESSION_DEFAULTS, { mode: 'imitation', initiative: 0.8, device: 'x', vol: 0.3 }), { app: 'Txalaparta', vom: {} }, 'my set');
  const r = readSession(JSON.parse(JSON.stringify(s)));
  check('session: settings, memory and sound set round trip', r.settings.mode === 'imitation' && r.settings.initiative === 0.8 && r.planks === 'my set' && r.memory.app === 'Txalaparta');
  check('session: computer settings are not saved', !('device' in s.settings) && !('vol' in s.settings));
  const old = readSession({ settings: { mode: 'markov2', initiative: 'x' } });
  check('session: missing or wrong values get the defaults', old.settings.mode === 'markov2' && old.settings.initiative === SESSION_DEFAULTS.initiative && old.settings.hutsune === true);
  let threw = 0; for (const d of [{ app: 'Lauki', settings: {} }, { app: 'Txalaparta', type: 'memory', vom: {} }, null, []]) { try { readSession(d); } catch (e) { threw++; } }
  check('session: other apps and memory files are refused', threw === 4);
  check('session: suggested file name', sessionFileName('0Salazar 4', new Date(2026, 11, 6, 9, 5)) === 'txalaparta-0salazar-4-20261206-0905.json');
}

console.log(failures ? failures + ' FAILED' : 'all passed');
process.exit(failures ? 1 : 0);
