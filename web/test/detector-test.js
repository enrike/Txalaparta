// SPDX-License-Identifier: GPL-3.0-or-later
// Offline test of the hit detector: synthetic one-player txalaparta phrases made
// from the real plank samples, with noise and room reverb. Run: node detector-test.js
const fs = require('fs');
const path = require('path');
const { Detector } = require('../audio/detector-worklet.js');

function readWav (file) {
  const b = fs.readFileSync(file);
  let p = 12, fmt, data;
  while (p < b.length) {
    const id = b.toString('ascii', p, p + 4), size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12), bits: b.readUInt16LE(p + 22) };
    if (id === 'data') data = b.subarray(p + 8, p + 8 + size);
    p += 8 + size + (size & 1);
  }
  const n = data.length / 2 / fmt.ch, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = data.readInt16LE(i * 2 * fmt.ch) / 32768;
  return { sr: fmt.sr, x: out };
}

let seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

const dir = path.join(__dirname, '../../interactive_txalaparta/sounds/0salazar4');
const samples = fs.readdirSync(dir).filter(f => /^plank[0-2]/.test(f)).map(f => {
  const x = readWav(path.join(dir, f)).x;
  let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
  let a = 0; while (Math.abs(x[a]) < 0.1 * pk) a++;   // attack = first sample above 10 % of the peak
  return { x, attack: a };
});
const SR = 44100;

function scenario ({ bpm, seconds, noiseDb, reverb, hitsW = [0.05, 0.15, 0.6, 0.2] }) {
  const n = Math.round(seconds * SR), x = new Float32Array(n), truth = [];
  const bar = 60 / bpm;
  for (let t = 0.5; t < seconds - 1; t += bar) {
    let r = rnd(), hits = 0, acc = 0;
    for (let i = 0; i < hitsW.length; i++) { acc += hitsW[i]; if (r < acc) { hits = i; break; } }
    const gap = Math.min(0.13, bar * 0.18) * (0.8 + 0.4 * rnd());
    for (let h = 0; h < hits; h++) {
      const ht = t + h * gap + (rnd() - 0.5) * 0.01, amp = 0.15 + 0.85 * rnd();
      const smp = samples[Math.floor(rnd() * samples.length)], s = smp.x;
      const o = Math.round(ht * SR);
      for (let i = 0; i < s.length && o + i < n; i++) x[o + i] += s[i] * amp;
      truth.push((o + smp.attack) / SR);
    }
  }
  if (reverb) { // two feedback combs: crude small-room tail
    for (const [d, g] of [[1557, 0.5], [1913, 0.45], [2311, 0.4]]) for (let i = d; i < n; i++) x[i] += g * x[i - d] * 0.6;
  }
  const na = Math.pow(10, noiseDb / 20);
  for (let i = 0; i < n; i++) x[i] += (rnd() * 2 - 1) * na;
  return { x, truth };
}

function run (x, params) {
  const d = new Detector(SR);
  Object.assign(d.params, params);
  const found = [];
  for (let i = 0; i + 128 <= x.length; i += 128) for (const e of d.process(x.subarray(i, i + 128))) found.push(e.t);
  return found;
}

function score (truth, found, tol = 0.03) {
  const used = new Set(); let hit = 0; const errs = [];
  for (const t of truth) {
    let best = -1, bd = tol;
    found.forEach((f, i) => { if (!used.has(i) && Math.abs(f - t) < bd) { bd = Math.abs(f - t); best = i; } });
    if (best >= 0) { used.add(best); hit++; errs.push(found[best] - t); }
  }
  const mean = errs.reduce((a, b) => a + b, 0) / (errs.length || 1);
  const abs = errs.map(Math.abs).sort((a, b) => a - b);
  const p95 = abs[Math.floor(abs.length * 0.95)] || 0;
  return { truth: truth.length, hit, missed: truth.length - hit, extra: found.length - hit, meanErrMs: +(mean * 1000).toFixed(2), p95ErrMs: +(p95 * 1000).toFixed(2), maxErrMs: +(abs[abs.length - 1] * 1000).toFixed(2) };
}

const cases = [
  { name: 'clean 60', bpm: 60, seconds: 40, noiseDb: -70, reverb: false },
  { name: 'noise -45 dB, 80', bpm: 80, seconds: 40, noiseDb: -45, reverb: false },
  { name: 'reverb, 90', bpm: 90, seconds: 40, noiseDb: -60, reverb: true },
  { name: 'fast 120 reverb', bpm: 120, seconds: 40, noiseDb: -55, reverb: true },
];
const params = JSON.parse(process.argv[2] || '{}');
let ok = true;
for (const c of cases) {
  const { x, truth } = scenario(c);
  const r = score(truth, run(x, params));
  const pass = r.missed <= truth.length * 0.03 && r.extra <= truth.length * 0.03 && r.p95ErrMs < 10 && Math.abs(r.meanErrMs) < 2;
  ok = ok && pass;
  console.log(pass ? '[ok]  ' : '[FAIL]', c.name.padEnd(18), JSON.stringify(r));
}
process.exit(ok ? 0 : 1);
