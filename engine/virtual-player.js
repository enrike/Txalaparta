// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — a virtual human player, for trying the app without a txalaparta and for
// tests. It plays one phrase per bar with its own style and tempo, listens to the
// machine and, depending on its settings, follows its tempo and adopts its proposals.
{ // block scope: in the browser these files share one global scope

class VirtualPlayer {
  constructor (opts = {}) {
    this.rng = opts.rng || Math.random;
    this.o = Object.assign({
      bpm: 70,              // bars per minute
      accel: 0,             // bpm change per minute
      jitter: 0.008,        // s, timing imprecision of phrase starts
      style: [0.03, 0.12, 0.65, 0.15, 0.05],   // chance of 0–4 hits
      pattern: null,        // optional repeating cell of hits per phrase, e.g. [0, 2, 0, 2, 0, 2, 2, 2]; replaces style
      gap: null,            // gap between the hits of a pair, as a fraction of the bar (default about 0.14, max 0.13 s)
      lateSingle: false,    // a single hit falls on the place of the second hit of a pair (ttan)
      holes: 0,             // chance of leaving one place of a figure of 2–4 empty (|x||, x||, |x|...)
      respond: null,        // optional (machineN) => n: a deterministic way of answering
      improvise: 0,         // chance of playing a random number of hits
      follow: 0,            // chance of adopting the machine's figures / intensity
      coupling: 0,          // 0–1, how much it follows the machine's timing
      numPlanks: 3,
      level: 0.55,          // 0–1 loudness
      levelRamp: 0,         // level change per minute (a crescendo or diminuendo)
      planks: null,         // how much it likes each plank (default: all the same)
    }, opts);
    this.style = this.o.style.slice();
    this.P = 60 / this.o.bpm;
    this.level = this.o.level;
    this.next = opts.start ?? 0.5;   // start of the next phrase (real time)
    this.lastStart = null;
    this.starts = [];
    this.machineN = null; this.machineRun = 0;
    this.plankW = (this.o.planks || new Array(this.o.numPlanks).fill(1)).slice();   // how much it likes each plank
    this.machinePlank = null; this.plankRun = 0;
    this.cell = 0;          // position in the pattern
    this.lastN = null;      // hits of its last phrase
  }

  // plans the next phrase: {start, n, hits:[{t, amp, plank}]}; call when its start is near
  plan () {
    // adopted habits fade slowly back to the player's own style
    this.style = this.style.map((v, i) => 0.95 * v + 0.05 * this.o.style[i]);
    this.plankW = this.plankW.map((v, i) => 0.95 * v + 0.05 * (this.o.planks ? this.o.planks[i] : 1));
    this.level = Math.max(0.05, Math.min(1, this.level + this.o.levelRamp * this.P / 60));
    const o = this.o, start = this.next + (this.rng() - 0.5) * 2 * o.jitter;
    let n;
    if (this.rng() < o.improvise) n = Math.floor(this.rng() * 5);
    else if (o.respond && this.machineN !== null) n = o.respond(this.machineN);
    else if (o.pattern && o.pattern.length) n = o.pattern[this.cell++ % o.pattern.length];
    else n = pick(this.style, this.rng);
    // two rests in a row are the end of the piece (D40): a player does not do it by chance
    if (n === 0 && this.lastN === 0 && !(o.pattern && o.pattern.length)) n = 1 + pick(this.style.slice(1), this.rng);
    this.lastN = n;
    const pairGap = (o.gap ? o.gap * this.P : Math.min(0.13, this.P * 0.14)) * (0.85 + 0.3 * this.rng());
    const gap = pairGap * (GAP_RATIO[n] || 0.5);
    // the places of the figure that sound; a hole empties one of them, but never the last one
    let places = Array.from({ length: n }, (_, i) => i);
    if (n === 1 && o.lateSingle) places = [1];
    let hole = null;
    if (n >= 2 && o.holes > 0 && this.rng() < o.holes) { hole = Math.floor(this.rng() * (n - 1)); places.splice(hole, 1); }
    const hits = [];
    for (const i of places) {
      const lvl = Math.max(0.05, Math.min(1, this.level + (hits.length === 0 ? 0.12 : 0) + (this.rng() - 0.5) * 0.15));
      hits.push({ t: start + i * (n === 1 ? pairGap : gap) + (this.rng() - 0.5) * 0.006, amp: Math.pow(10, (-36 + 30 * lvl) / 20), plank: pick(this.plankW, this.rng) });
    }
    n = hits.length;
    this.lastStart = this.next;
    this.starts.push(this.next); if (this.starts.length > 4) this.starts.shift();
    this.P = 60 / Math.max(20, 60 / this.P + o.accel * this.P / 60);
    this.next += this.P;
    return { start, n, hits, hole };
  }

  // the machine played a phrase of n hits starting at `start` (real time), mean velocity vel
  hear (start, n, vel, planks) {
    const o = this.o;
    // compare with the phrase of its own that this answer follows (later ones may be planned already)
    const mine = this.starts.filter(x => x <= start).pop();
    if (mine !== undefined && o.coupling > 0) {
      const expected = mine + this.P / 2, d = start - expected;
      if (Math.abs(d) < this.P * 0.25) { this.next += o.coupling * d; this.P += o.coupling * 0.5 * d; }
    }
    this.machineRun = n === this.machineN ? this.machineRun + 1 : 1;
    this.machineN = n;
    if (o.follow > 0 && n > 0) {
      const usual = this.style.indexOf(Math.max(...this.style));
      if (this.machineRun >= 2 && n !== usual && this.rng() < o.follow) {
        // it settles into the new figure (its old habits fade)
        this.style = this.style.map((v, i) => 0.3 * v + (i === n ? 0.7 : 0));
      }
      if (vel !== undefined && Math.abs(vel - this.level) > 0.12 && this.rng() < o.follow) this.level += 0.5 * (vel - this.level);
      // a plank the machine keeps playing that it hardly uses: it takes it up
      const last = planks && planks.length ? planks[planks.length - 1] : null;
      if (last !== null && last < this.plankW.length) {
        this.plankRun = last === this.machinePlank ? this.plankRun + 1 : 1; this.machinePlank = last;
        const share = this.plankW[last] / this.plankW.reduce((a, b) => a + b, 0);
        if (this.plankRun >= 2 && share < 0.2 && this.rng() < o.follow) this.plankW[last] += 3 * Math.max(...this.plankW);
      }
    }
  }
}

// gap between hits by number of hits, relative to the gap of a pair: triples and
// quadruples are played faster, in about the time of a pair (txalaparta videos,
// tukutun 0/79/156 ms and takataka 0/67/131/198 ms against pairs of 130 ms)
const GAP_RATIO = [1, 1, 1, 0.6, 0.5];

function pick (w, rng) {
  let r = rng() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < w.length; i++) { r -= w[i]; if (r < 0) return i; }
  return w.length - 1;
}

// deterministic random numbers for tests
function seeded (seed = 1) {
  let s = seed % 2147483647; if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

if (typeof module !== 'undefined') module.exports = { VirtualPlayer, seeded, GAP_RATIO };
else Object.assign((globalThis.Txala = globalThis.Txala || {}), { VirtualPlayer, seeded, GAP_RATIO });
}
