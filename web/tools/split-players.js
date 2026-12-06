// SPDX-License-Identifier: GPL-3.0-or-later
// Splits the hits of a two-player txalaparta recording into the two players.
// Txalaparta players take turns: each half bar belongs to one of them. So:
//  1. hits closer than a gap threshold (from the track's own interval histogram) form a phrase;
//  2. a local half-bar period T follows the phrase starts (running median);
//  3. each phrase gets the next slot (or skips slots: the other player's hutsunes and own
//     hutsunes); the slot's parity is the player.
// Usage: node split-players.js hits.json out.json [skipSeconds]
const fs = require('fs');

function split (hits, opts = {}) {
  const skip = opts.skip || 0;
  hits = hits.filter(h => h.t >= skip);
  // 1. gap threshold: first valley after the main peak of the interval histogram (10 ms bins)
  const hist = new Float64Array(60);
  for (let i = 1; i < hits.length; i++) { const b = Math.round((hits[i].t - hits[i - 1].t) * 100); if (b < 60) hist[b]++; }
  const sm = hist.map((_, i) => (hist[i - 1] || 0) + 2 * hist[i] + (hist[i + 1] || 0));
  let pk = 3; for (let i = 3; i < 25; i++) if (sm[i] > sm[pk]) pk = i;
  // the histogram has one peak (hits inside a phrase) and a long tail, without a clear valley
  const gap = opts.gap || Math.max(0.12, Math.min(0.3, 1.7 * (pk + 0.5) / 100));
  const phrases = [];
  for (const h of hits) {
    const last = phrases[phrases.length - 1];
    if (last && h.t - last.hits[last.hits.length - 1].t < gap && last.hits.length < 6) last.hits.push(h);
    else phrases.push({ t: h.t, hits: [h] });
  }
  // 2. local half-bar period: median of the plausible start intervals around each phrase
  const dts = phrases.map((p, i) => i ? p.t - phrases[i - 1].t : null);
  const W = 12;
  const T = phrases.map((_, i) => {
    const v = [];
    for (let k = Math.max(1, i - W); k <= Math.min(phrases.length - 1, i + W); k++) if (dts[k] > gap && dts[k] < 1.5) v.push(dts[k]);
    v.sort((a, b) => a - b);
    return v.length ? v[v.length >> 1] : null;
  });
  // 3. slots
  let slot = 0, fit = 0, nfit = 0;
  const out = [];
  phrases.forEach((p, i) => {
    if (i) {
      const r = T[i] ? dts[i] / T[i] : 1, k = Math.max(1, Math.round(r));
      slot += k;
      nfit++; if (Math.abs(r - k) < 0.25) fit++;
      p.err = +(r - k).toFixed(3);
    }
    p.slot = slot; p.player = slot % 2; p.T = T[i] && +T[i].toFixed(3);
    out.push(p);
  });
  return { gap, phrases: out, fit: nfit ? fit / nfit : 0 };
}

if (require.main === module) {
  const [inp, outp, skip, gapArg] = process.argv.slice(2);
  const d = JSON.parse(fs.readFileSync(inp, 'utf8'));
  const r = split(d.hits, { skip: +(skip || 0), gap: gapArg ? +gapArg : 0 });
  fs.writeFileSync(outp, JSON.stringify({ file: d.file, skip: +(skip || 0), gap: r.gap, fit: r.fit,
    phrases: r.phrases.map(p => ({ t: p.t, slot: p.slot, player: p.player, T: p.T, err: p.err, hits: p.hits.map(h => ({ t: h.t, amp: h.amp })) })) }));
  console.log(d.file, 'gap', (r.gap * 1000).toFixed(0) + ' ms', 'phrases', r.phrases.length, 'slot fit', (100 * r.fit).toFixed(0) + ' %');
}
module.exports = { split };
