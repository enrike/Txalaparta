// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — recognising which plank was hit, from the hit's fingerprint (see
// HitFeatures in audio/detector-worklet.js). The examples come from the calibration: a few
// hits recorded on each plank. Nearest neighbours, with a confidence value.
{ // block scope: in the browser these files share one global scope

class PlankClassifier {
  constructor (opts = {}) {
    this.k = opts.k || 3;
    this.examples = [];          // {plank, f}
  }

  get planks () { return [...new Set(this.examples.map(e => e.plank))].sort((a, b) => a - b); }
  get ready () { return this.planks.length >= 2; }

  add (plank, f) { this.examples.push({ plank, f: Array.from(f) }); }
  removePlank (plank) { this.examples = this.examples.filter(e => e.plank !== plank); }
  clear () { this.examples = []; }

  static dist (a, b) {
    let d = 0;
    for (let i = 0; i < a.length; i++) { const x = a[i] - b[i]; d += x * x; }
    return Math.sqrt(d / a.length);
  }

  // → {plank, conf (0–1), dist} or null with fewer than two planks
  classify (f) {
    if (!this.ready || !f) return null;
    const ds = this.examples.map(e => ({ plank: e.plank, d: PlankClassifier.dist(f, e.f) })).sort((a, b) => a.d - b.d);
    // vote among the k nearest, weighted by closeness
    const votes = new Map();
    for (const e of ds.slice(0, this.k)) votes.set(e.plank, (votes.get(e.plank) || 0) + 1 / (e.d + 0.1));
    let plank = ds[0].plank, best = -1;
    for (const [p, v] of votes) if (v > best) { best = v; plank = p; }
    // confidence: how much nearer the chosen plank is than the nearest other plank
    const d1 = ds.find(e => e.plank === plank).d, d2 = (ds.find(e => e.plank !== plank) || { d: d1 * 2 }).d;
    return { plank, conf: Math.max(0, Math.min(1, (d2 - d1) / (d2 + 1e-9))), dist: d1 };
  }

  toJSON () { return { k: this.k, examples: this.examples }; }
  load (d) { this.examples = (d && d.examples ? d.examples : []).map(e => ({ plank: e.plank, f: e.f.slice() })); }
}

if (typeof module !== 'undefined') module.exports = { PlankClassifier };
else Object.assign((globalThis.Txala = globalThis.Txala || {}), { PlankClassifier });
}
