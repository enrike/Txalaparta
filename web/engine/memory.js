// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — memories over the alternating sequence of phrase sizes
// (human, machine, human, …). Values 0–4 hits (0 = hutsune); 5 in a context means
// "the machine did not answer" (answer switched off).
//
// They learn "after this context the human played X" and are asked "after this context
// (ending with the human's phrase) what does the machine play?": the machine answers the
// way the human answers it.
{ // block scope: in the browser these files share one global scope

const NSYM = 5;

// Neutral starting knowledge: mostly 2-hit phrases, some tendency to answer with the
// same number of hits as the other player.
function priorFor (last) {
  const base = [0.03, 0.15, 0.6, 0.17, 0.05];
  const p = base.map(v => 0.6 * v);
  if (last >= 0 && last < NSYM) p[last] += 0.4; else for (let i = 0; i < NSYM; i++) p[i] += 0.4 * base[i];
  return p;
}

// Variable-order model (PPM-like blend): every context length from 0 to maxOrder is
// counted; longer contexts dominate when they have enough data.
class VariableOrderMemory {
  constructor (opts = {}) {
    this.maxOrder = opts.maxOrder ?? 6;
    this.conf = opts.conf ?? 2;     // pseudo-count: how much data a context needs to be trusted
    this.counts = new Map();
  }

  reset () { this.counts.clear(); }

  // seq ends with the target symbol (a human phrase size)
  learn (seq) {
    const x = seq[seq.length - 1];
    if (!(x >= 0 && x < NSYM)) return;
    for (let k = 0; k <= this.maxOrder && k < seq.length; k++) {
      const key = seq.slice(seq.length - 1 - k, seq.length - 1).join(',');
      let c = this.counts.get(key);
      if (!c) { c = new Array(NSYM).fill(0); this.counts.set(key, c); }
      c[x] += 1;
    }
  }

  // distribution of the next symbol after ctx (array of symbols)
  predict (ctx) {
    let p = priorFor(ctx.length ? ctx[ctx.length - 1] : -1);
    for (let k = 0; k <= this.maxOrder && k <= ctx.length; k++) {
      const c = this.counts.get(ctx.slice(ctx.length - k).join(','));
      if (!c) break;            // longer contexts cannot exist either
      const n = c.reduce((a, b) => a + b, 0);
      const w = n / (n + this.conf);
      p = p.map((v, i) => (1 - w) * v + w * c[i] / n);
    }
    return p;
  }

  surprise (ctx, x) { return -Math.log2(Math.max(1e-6, this.predict(ctx)[x])); }

  toJSON () { return { maxOrder: this.maxOrder, counts: Object.fromEntries(this.counts) }; }
  load (d) { this.reset(); if (d && d.counts) for (const k in d.counts) this.counts.set(k, d.counts[k].slice()); }
}

// The Markov chains of the SuperCollider version (order 1, 2 or 4). Same semantics:
// counts start as an identity on the last context symbol; a 0 answer to a 0 becomes 2.
class FixedOrderMemory {
  constructor (order) { this.order = order; this.counts = new Map(); }
  reset () { this.counts.clear(); }
  ctxKey (ctx) {
    const c = ctx.slice(-this.order);
    while (c.length < this.order) c.unshift(c.length ? c[0] : 2);
    return c.join(',');
  }
  row (key) {
    let r = this.counts.get(key);
    if (!r) {
      const last = +key.split(',').pop();
      r = new Array(NSYM).fill(0); if (last < NSYM) r[last] = 1; else r[2] = 1;
      this.counts.set(key, r);
    }
    return r;
  }
  learn (seq) {
    const x = seq[seq.length - 1];
    if (!(x >= 0 && x < NSYM)) return;
    this.row(this.ctxKey(seq.slice(0, -1)))[x] += 1;
  }
  predict (ctx) {
    const r = this.row(this.ctxKey(ctx)), n = r.reduce((a, b) => a + b, 0);
    return r.map(v => v / n);
  }
  toJSON () { return { order: this.order, counts: Object.fromEntries(this.counts) }; }
  load (d) { this.reset(); if (d && d.counts) for (const k in d.counts) this.counts.set(k, d.counts[k].slice()); }
}

function sample (p, rng) {
  const s = p.reduce((a, b) => a + b, 0);
  let r = rng() * s;
  for (let i = 0; i < p.length; i++) { r -= p[i]; if (r < 0) return i; }
  return p.length - 1;
}

function withTemperature (p, tau) {
  const q = p.map(v => Math.pow(Math.max(v, 1e-9), 1 / tau));
  const s = q.reduce((a, b) => a + b, 0);
  return q.map(v => v / s);
}

if (typeof module !== 'undefined') module.exports = { VariableOrderMemory, FixedOrderMemory, sample, withTemperature, priorFor, NSYM };
else Object.assign((globalThis.Txala = globalThis.Txala || {}), { VariableOrderMemory, FixedOrderMemory, sample, withTemperature, priorFor, NSYM });
}
