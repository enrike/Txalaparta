// SPDX-License-Identifier: GPL-3.0-or-later
// Offline test of plank recognition: a simulated calibration (a few isolated hits on each
// plank) and then phrases with hits on any plank, zone and level, with noise and room
// reverb, all made from the real samples. Run: node plank-test.js
const fs = require('fs');
const path = require('path');
const { Detector } = require('../audio/detector-worklet.js');
const { PlankClassifier } = require('../engine/planks.js');
const { cutHits, chooseLevels, encodeWav, makeZip } = require('../engine/calib.js');

function readWav (file) {
  const b = fs.readFileSync(file);
  let p = 12, fmt, data;
  while (p < b.length) {
    const id = b.toString('ascii', p, p + 4), size = b.readUInt32LE(p + 4);
    if (id === 'fmt ') fmt = { ch: b.readUInt16LE(p + 10), sr: b.readUInt32LE(p + 12) };
    if (id === 'data') data = b.subarray(p + 8, p + 8 + size);
    p += 8 + size + (size & 1);
  }
  const n = data.length / 2 / fmt.ch, out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = data.readInt16LE(i * 2 * fmt.ch) / 32768;
  return out;
}
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const SR = 44100;
// the SuperCollider set: it still has planks 3–5 (one sound each), which the web set dropped
const dir = path.join(__dirname, '../../interactive_txalaparta/sounds/0salazar4');
const S = [];   // {plank, zone, level, x, attack}
for (const f of fs.readdirSync(dir).filter(f => /^plank\d{3}\.wav$/.test(f))) {
  const x = readWav(path.join(dir, f));
  let pk = 0; for (const v of x) pk = Math.max(pk, Math.abs(v));
  let a = 0; while (Math.abs(x[a]) < 0.1 * pk) a++;
  S.push({ plank: +f[5], zone: +f[6], level: +f[7], x, attack: a });
}

function render (hits, seconds, { noiseDb = -60, reverb = false } = {}) {
  const n = Math.round(seconds * SR), x = new Float32Array(n), truth = [];
  for (const h of hits) {
    const o = Math.round(h.t * SR);
    for (let i = 0; i < h.s.x.length && o + i < n; i++) x[o + i] += h.s.x[i] * h.amp;
    truth.push({ t: (o + h.s.attack) / SR, plank: h.s.plank });
  }
  if (reverb) for (const [d, g] of [[1557, 0.5], [1913, 0.45], [2311, 0.4]]) for (let i = d; i < n; i++) x[i] += g * x[i - d] * 0.6;
  const na = Math.pow(10, noiseDb / 20);
  for (let i = 0; i < n; i++) x[i] += (rnd() * 2 - 1) * na;
  return { x, truth };
}
function detect (x) {
  const d = new Detector(SR), found = [];
  for (let i = 0; i + 128 <= x.length; i += 128) for (const e of d.process(x.subarray(i, i + 128))) found.push(e);
  return found;
}
const match = (truth, found) => truth.map(tr => ({ tr, f: found.find(f => Math.abs(f.t - tr.t) < 0.02) })).filter(m => m.f);

function run (name, planks, calZones, opts) {
  // calibration: 8 isolated hits per plank, levels soft → loud, on the zones given
  const cal = [];
  let t = 0.5;
  for (const p of planks) for (let i = 0; i < 8; i++) {
    const c = S.filter(s => s.plank === p && (calZones === null || calZones.includes(s.zone) || p >= 3));
    cal.push({ t, s: c[Math.floor(rnd() * c.length)], amp: 0.2 + 0.8 * i / 7 }); t += 1.0;
  }
  const C = render(cal, t + 1, opts);
  const clf = new PlankClassifier();
  for (const m of match(C.truth, detect(C.x))) clf.add(m.tr.plank, m.f.feat);
  // playing: phrases of 1–4 hits on random planks, zones and levels
  const play = []; t = 0.5;
  while (t < 60) {
    const n = 1 + Math.floor(rnd() * 4);
    for (let i = 0; i < n; i++) {
      const p = planks[Math.floor(rnd() * planks.length)], c = S.filter(s => s.plank === p);
      play.push({ t: t + i * 0.11, s: c[Math.floor(rnd() * c.length)], amp: 0.15 + 0.85 * rnd() });
    }
    t += 0.8;
  }
  const P = render(play, t + 1, opts);
  const m = match(P.truth, detect(P.x));
  let ok = 0, sure = 0, sureOk = 0;
  const conf = {};
  for (const { tr, f } of m) {
    const r = clf.classify(f.feat);
    if (r.plank === tr.plank) ok++;
    if (r.conf > 0.2) { sure++; if (r.plank === tr.plank) sureOk++; }
    const k = tr.plank + '→' + r.plank; conf[k] = (conf[k] || 0) + 1;
  }
  const acc = ok / m.length;
  console.log(name.padEnd(34), 'examples', clf.examples.length, 'hits', m.length, 'correct', (100 * acc).toFixed(1) + '%',
    ' confident', (100 * sure / m.length).toFixed(0) + '% of hits,', (100 * sureOk / Math.max(1, sure)).toFixed(1) + '% correct');
  return acc;
}

// calibration recording of one plank → samples
function cutCheck () {
  const hits = []; let t = 0.4;
  for (let i = 0; i < 10; i++) { hits.push({ t, s: S.filter(x => x.plank === 1)[i % 20], amp: 0.1 + 0.09 * i }); t += 0.9 + 0.4 * rnd(); }
  const R = render(hits, t + 1, { noiseDb: -55, reverb: true });
  const found = detect(R.x);
  const cut = cutHits(R.x, 0, found, SR);
  const peaksOk = cut.every(c => Math.abs(Math.max(...c.pcm.map(Math.abs)) - 0.89) < 0.01);
  const lens = cut.map(c => c.pcm.length / SR);
  const lv = chooseLevels(cut, 6);
  const zip = makeZip(lv.map((h, i) => ({ name: 'plank10' + i + '.wav', data: encodeWav(h.pcm, SR) })));
  fs.writeFileSync(path.join(require('os').tmpdir(), 'txala-cut-test.zip'), zip);
  const ok = cut.length === 10 && peaksOk && lens.every(l => l > 0.1 && l <= 1.2) && lv.length === 6 &&
    lv.every((h, i) => i === 0 || h.amp >= lv[i - 1].amp);
  console.log((ok ? '[ok]   ' : '[FAIL] ') + 'calibration cut: ' + cut.length + '/10 hits, lengths ' + lens.map(l => l.toFixed(2)).join(' ') + ' s, 6 levels in a zip of ' + zip.length + ' bytes');
  return ok;
}
const cutOk = cutCheck();

const results = [
  run('3 planks, calibrated on all zones', [0, 1, 2], null, {}),
  run('3 planks, calibrated on one zone', [0, 1, 2], [2], {}),
  run('3 planks, one zone, noise + reverb', [0, 1, 2], [2], { noiseDb: -45, reverb: true }),
  run('6 planks, all zones, noise + reverb', [0, 1, 2, 3, 4, 5], null, { noiseDb: -45, reverb: true }),
];
process.exit(cutOk && results.every(a => a > 0.85) ? 0 : 1);
