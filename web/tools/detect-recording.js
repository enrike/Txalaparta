// SPDX-License-Identifier: GPL-3.0-or-later
// Runs the app's hit detector over a recording (any format ffmpeg reads) and writes the hits
// as JSON: [{t, amp, l, r, feat}] with l/r = peak of each stereo channel around the attack.
// Usage: node detect-recording.js input.mp3 output.json [delta] [floorDb]
const { execFileSync } = require('child_process');
const fs = require('fs');
const { Detector } = require('../audio/detector-worklet.js');

const [inp, outp, delta = '0.03', floorDb = '-50'] = process.argv.slice(2);
const SR = 44100;
const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', inp, '-ac', '2', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 2 ** 31 - 1 });
const st = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4), n = st.length / 2;
const mono = new Float32Array(n);
for (let i = 0; i < n; i++) mono[i] = 0.5 * (st[2 * i] + st[2 * i + 1]);
const d = new Detector(SR);
Object.assign(d.params, { delta: +delta, floorDb: +floorDb });
const hits = [];
for (let i = 0; i + 128 <= n; i += 128) {
  for (const e of d.process(mono.subarray(i, i + 128))) {
    let l = 0, r = 0;
    const a = e.frame, b = Math.min(n, a + Math.round(0.04 * SR));
    for (let k = a; k < b; k++) { l = Math.max(l, Math.abs(st[2 * k])); r = Math.max(r, Math.abs(st[2 * k + 1])); }
    hits.push({ t: +e.t.toFixed(4), amp: +e.amp.toFixed(4), l: +l.toFixed(4), r: +r.toFixed(4), feat: Array.from(e.feat, v => +v.toFixed(3)) });
  }
}
fs.writeFileSync(outp, JSON.stringify({ file: inp.split('/').pop(), sr: SR, seconds: n / SR, hits }));
console.log(inp.split('/').pop(), (n / SR).toFixed(0) + ' s', hits.length + ' hits');
