// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — predictive tempo follower.
// Follows the period P between the starts of the human's phrases (one bar). It predicts
// the next start, measures the error and corrects phase and period (an adaptive
// oscillator), so it follows accelerations and is not thrown by single late/early phrases.
{ // block scope: in the browser these files share one global scope

class TempoFollower {
  constructor (opts = {}) {
    this.alpha = opts.alpha ?? 0.6;    // phase correction
    this.beta = opts.beta ?? 0.25;     // period correction
    this.minP = opts.minP ?? 0.25;     // 240 bars/min
    this.maxP = opts.maxP ?? 3.0;      // 20 bars/min
    this.reset();
  }

  reset () {
    this.P = null;        // period (s)
    this.ref = null;      // smoothed time of the last phrase start
    this.prev = null;     // previous interval while starting
    this.last = null;     // time of the last real phrase start
    this.miss = null;     // real interval of the last phrase that missed the prediction
    this.raws = [];       // last real intervals between phrase starts
  }

  get ready () { return this.P !== null; }

  // predicted start of the next phrase (null until the tempo is known)
  expected () { return this.ready ? this.ref + this.P : null; }

  // a phrase started at t; returns the timing error (s) against the prediction, or null.
  // real: time of its first hit when t was moved back for empty first places (D42)
  onStart (t, real = t) {
    if (this.ref === null) { this.ref = t; this.last = t; return null; }
    if (this.P === null) {
      this.last = t;
      // not ready until two intervals agree (an interval twice as long as the other one
      // means a hutsune in between)
      const d = t - this.ref;
      this.ref = t;
      if (d < this.minP || d > 2 * this.maxP) { this.prev = null; return null; }
      const q = this.prev;
      this.prev = d;
      if (!q) return null;
      for (const [a, b] of [[d, q], [d, q / 2], [d / 2, q]]) {
        if (Math.abs(a - b) < 0.2 * Math.max(a, b) && a <= this.maxP) { this.P = (a + b) / 2; return null; }
      }
      return null;
    }
    const pred = this.ref + this.P, e = t - pred;
    // real intervals between phrases, with neither empty first places nor hutsunes taken into
    // account: a slower tempo can look like either of them, and then the error is hidden (D47)
    const raw = this.last !== null ? real - this.last : null;
    this.last = real;
    if (raw !== null) { this.raws.push(raw); if (this.raws.length > 3) this.raws.shift(); }
    // three real intervals in a row that agree but not with P (by more than 10 %): the tempo is
    // wrong and false hutsunes or empty first places may be keeping it wrong, so take those
    // intervals (D47). 2P is a hutsune every other bar: believable at slow tempos, but above
    // 100 bars/min it is much more likely that P is half the real period.
    if (this.raws.length === 3) {
      const m = (this.raws[0] + this.raws[1] + this.raws[2]) / 3, r = m / this.P;
      if (Math.max(...this.raws) - Math.min(...this.raws) < 0.15 * m && m >= this.minP && m <= this.maxP &&
          (r < 0.9 || r > 1.11) && !(r > 1.75 && r < 2.3 && this.P >= 0.6)) {
        this.P = m; this.ref = t; this.miss = null; this.raws = [];
        return e;
      }
    }
    if (Math.abs(e) > 0.45 * this.P) {   // too far off to be a correction: re-sync the phase
      this.ref = t;
      // two misses in a row whose real intervals agree: the tempo is wrong (e.g. locked at
      // twice the real period), take those intervals
      if (this.miss && raw !== null && Math.abs(raw - this.miss) < 0.2 * Math.max(raw, this.miss) &&
          raw >= this.minP && raw <= this.maxP) { this.P = (raw + this.miss) / 2; this.miss = null; }
      else this.miss = raw;
      return e;
    }
    this.miss = null;
    this.ref = pred + this.alpha * e;
    this.P = Math.min(this.maxP, Math.max(this.minP, this.P + this.beta * e));
    return e;
  }

  // The period the answer is placed with (D55): the mean of the last two real intervals between
  // phrase starts, as the original Txalaparta did, so the answer follows a player who slows down
  // or speeds up from the next bar. P (the predictor) corrects only part of each error and lagged
  // behind: when the player slowed down the answers came early and seemed to push the tempo.
  // Intervals across a hutsune (about 2P) or far off are left out.
  answerPeriod () {
    if (!this.ready) return null;
    const v = this.raws.slice(-2).filter(r => r > 0.6 * this.P && r < 1.6 * this.P);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : this.P;
  }

  // the expected phrase did not come (hutsune): advance one bar without correcting
  onHutsune () { if (this.ready) this.ref += this.P; }
}

if (typeof module !== 'undefined') module.exports = { TempoFollower };
else (globalThis.Txala = globalThis.Txala || {}).TempoFollower = TempoFollower;
}
