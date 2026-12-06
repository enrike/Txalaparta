// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — hit (onset) detector running in an AudioWorklet.
// The Detector class has no Web Audio dependency so it can be tested offline in Node.

// in-place radix-2 FFT of re/im (length a power of two)
function fftInPlace (re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = -2 * Math.PI / size;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(step * k), wi = Math.sin(step * k);
      for (let i = k; i < n; i += size) {
        const j = i + half;
        const tr = re[j] * wr - im[j] * wi, ti = re[j] * wi + im[j] * wr;
        re[j] = re[i] - tr; im[j] = im[i] - ti;
        re[i] += tr; im[i] += ti;
      }
    }
  }
}

// The "fingerprint" of a hit, used to tell the planks apart: log energy in log-spaced bands
// over the first ~40 ms after the attack, minus its mean (so it does not depend on loudness).
class HitFeatures {
  constructor (sampleRate, opts = {}) {
    this.sr = sampleRate;
    this.N = opts.N || 2048;
    this.bands = opts.bands || 36;
    this.lo = opts.lo || 120; this.hi = opts.hi || 8000;
    this.re = new Float32Array(this.N); this.im = new Float32Array(this.N);
    // band edges in FFT bins
    this.edges = [];
    for (let b = 0; b <= this.bands; b++) {
      const f = this.lo * Math.pow(this.hi / this.lo, b / this.bands);
      this.edges.push(Math.max(1, Math.round(f * this.N / this.sr)));
    }
  }

  // x(i) gives sample i of the hit (0 = attack); len = samples to analyse (≤ N)
  compute (x, len) {
    const N = this.N, re = this.re, im = this.im;
    for (let i = 0; i < N; i++) {
      // short fade-in so a cut at the attack does not add a click; Hann-like fade-out
      const w = i < len ? Math.min(1, i / 16) * (0.5 + 0.5 * Math.cos(Math.PI * i / len)) : 0;
      re[i] = i < len ? x(i) * w : 0; im[i] = 0;
    }
    fftInPlace(re, im);
    const out = new Array(this.bands);
    let mean = 0;
    for (let b = 0; b < this.bands; b++) {
      let e = 1e-12;
      const k1 = Math.max(this.edges[b + 1], this.edges[b] + 1);
      for (let k = this.edges[b]; k < k1; k++) e += re[k] * re[k] + im[k] * im[k];
      out[b] = 10 * Math.log10(e / (k1 - this.edges[b]));
      mean += out[b];
    }
    mean /= this.bands;
    for (let b = 0; b < this.bands; b++) out[b] = +(out[b] - mean).toFixed(2);
    return out;
  }
}

class Detector {
  constructor (sampleRate) {
    this.sr = sampleRate;
    this.N = 1024;            // FFT size
    this.hop = 128;           // one render quantum
    this.ringSize = 16384;
    this.ring = new Float32Array(this.ringSize);
    this.written = 0;         // absolute index of the next sample to write
    this.win = new Float32Array(this.N);
    for (let i = 0; i < this.N; i++) this.win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / this.N);
    this.re = new Float32Array(this.N);
    this.im = new Float32Array(this.N);
    this.prevL = new Float32Array(this.N / 2);
    this.flux = [0, 0, 0];    // last three flux values (n-2, n-1, n)
    this.hist = [];           // recent flux values for the adaptive threshold
    this.lastOnset = -1e9;
    this.pending = [];        // onsets waiting for their amplitude window
    this.params = { delta: 0.03, floorDb: -50, minGap: 0.05, ampWin: 0.04 };
    this.feat = new HitFeatures(sampleRate);
    this.kLo = Math.max(1, Math.round(80 * this.N / this.sr));   // ignore < 80 Hz
    this.kHi = Math.min(this.N / 2 - 1, Math.round(12000 * this.N / this.sr));
    // bit reversal table
    this.rev = new Uint32Array(this.N);
    const bits = Math.log2(this.N);
    for (let i = 0; i < this.N; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.rev[i] = r;
    }
  }

  at (abs) { return this.ring[abs & (this.ringSize - 1)]; }

  fft () {
    const n = this.N, re = this.re, im = this.im;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = -2 * Math.PI / size;
      for (let k = 0; k < half; k++) {
        const wr = Math.cos(step * k), wi = Math.sin(step * k);
        for (let i = k; i < n; i += size) {
          const j = i + half;
          const tr = re[j] * wr - im[j] * wi, ti = re[j] * wi + im[j] * wr;
          re[j] = re[i] - tr; im[j] = im[i] - ti;
          re[i] += tr; im[i] += ti;
        }
      }
    }
  }

  // Feeds one block; returns an array of events: {type:'onset', t, amp, strength}
  process (block) {
    const out = [];
    const start = this.written;
    for (let i = 0; i < block.length; i++) this.ring[(start + i) & (this.ringSize - 1)] = block[i];
    this.written += block.length;
    const end = this.written;

    // amplitudes of pending onsets
    while (this.pending.length && end >= this.pending[0].ampEnd) {
      const p = this.pending.shift();
      let a = 0;
      for (let s = p.frame; s < p.ampEnd; s++) a = Math.max(a, Math.abs(this.at(s)));
      const len = Math.min(this.feat.N, p.ampEnd - p.frame);
      const feat = this.feat.compute(i => this.at(p.frame + i), len);
      out.push({ type: 'onset', t: p.frame / this.sr, frame: p.frame, amp: a, strength: p.strength, feat });
    }

    if (end < this.N) return out;

    // spectral flux of log-compressed magnitudes on the last N samples
    let peak = 0;
    for (let i = 0; i < this.N; i++) {
      const x = this.at(end - this.N + i);
      const ax = Math.abs(x); if (ax > peak) peak = ax;
      this.re[i] = x * this.win[i]; this.im[i] = 0;
    }
    this.fft();
    let f = 0;
    const scale = 4 / this.N;
    for (let k = this.kLo; k <= this.kHi; k++) {
      const m = Math.hypot(this.re[k], this.im[k]) * scale;
      const L = Math.log1p(1000 * m);
      const d = L - this.prevL[k];
      if (d > 0) f += d;
      this.prevL[k] = L;
    }
    f /= (this.kHi - this.kLo + 1);

    this.flux.shift(); this.flux.push(f);
    const [f0, f1, f2] = this.flux;
    // adaptive threshold: mean of older flux values (excluding the last three)
    let mean = 0;
    if (this.hist.length) { for (const v of this.hist) mean += v; mean /= this.hist.length; }
    const floorLin = Math.pow(10, this.params.floorDb / 20);
    const prevEnd = end - this.hop;   // end of the window that produced f1
    if (f1 > f0 && f1 >= f2 && f1 - mean > this.params.delta && peak > floorLin &&
        (prevEnd - this.lastOnset) > this.params.minGap * this.sr) {
      const frame = this.refine(end);
      if (frame - this.lastOnset > this.params.minGap * this.sr) {
        this.lastOnset = frame;
        this.pending.push({ frame, ampEnd: frame + Math.round(this.params.ampWin * this.sr), strength: f1 - mean });
      }
    }
    this.hist.push(f0);
    if (this.hist.length > 16) this.hist.shift();
    return out;
  }

  // finds the attack sample near the end of the analysed window
  refine (end) {
    const lo = end - this.N - this.hop;
    let max = 0, maxPos = end - 1;
    for (let s = end - 640; s < end; s++) {
      const a = Math.abs(this.at(s));
      if (a > max) { max = a; maxPos = s; }
    }
    // peaks of 16-sample chunks up to the maximum; the attack is the chunk with the
    // biggest jump over the chunks just before it (robust against a previous hit's tail)
    const C = 16, nc = Math.floor((maxPos - lo) / C) + 1, c = new Float32Array(nc);
    for (let j = 0; j < nc; j++) {
      let m = 0;
      for (let s = lo + j * C; s < lo + (j + 1) * C; s++) m = Math.max(m, Math.abs(this.at(s)));
      c[j] = m;
    }
    let best = nc - 1, bestR = 0;
    for (let j = 3; j < nc; j++) {
      if (c[j] < 0.2 * max) continue;
      const before = Math.max(c[j - 1], c[j - 2], c[j - 3]);
      const r = c[j] / (before + 1e-4);
      if (r > bestR) { bestR = r; best = j; }
    }
    const before = best >= 3 ? Math.max(c[best - 1], c[best - 2], c[best - 3]) : 0;
    const thr = Math.max(before * 1.5, 0.05 * max);
    const s0 = lo + best * C;
    for (let s = s0 - C; s < s0 + C; s++) if (Math.abs(this.at(s)) >= thr) return s;
    return s0;
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  class DetectorProcessor extends AudioWorkletProcessor {
    constructor () {
      super();
      this.det = new Detector(sampleRate);
      this.det.written = currentFrame;
      this.recording = false;
      this.recBuf = []; this.recLen = 0;
      this.envPeaks = []; this.envStart = currentFrame;
      this.port.onmessage = (e) => {
        const m = e.data;
        if (m.type === 'params') Object.assign(this.det.params, m.params);
        if (m.type === 'rec') {
          if (m.on) { this.recording = true; }
          else { this.recording = false; this.flushRec(); this.port.postMessage({ type: 'recdone' }); }
        }
      };
    }

    // sends the recorded chunk with the absolute frame of its first sample (same clock as
    // the onsets' frames), so hits can be cut out of it
    flushRec () {
      if (!this.recLen) return;
      const buf = new Float32Array(this.recLen);
      let o = 0;
      for (const b of this.recBuf) { buf.set(b, o); o += b.length; }
      this.recBuf = []; this.recLen = 0;
      this.port.postMessage({ type: 'recdata', data: buf, start: this.recStart }, [buf.buffer]);
      this.recStart = null;
    }

    process (inputs) {
      const inp = inputs[0];
      let block;
      if (inp && inp.length) {
        if (inp.length === 1) block = inp[0];
        else { block = new Float32Array(inp[0].length); for (const ch of inp) for (let i = 0; i < block.length; i++) block[i] += ch[i] / inp.length; }
      } else block = new Float32Array(128);

      // keep the detector's clock aligned with the context clock
      if (this.det.written !== currentFrame) this.det.written = currentFrame;
      const ev = this.det.process(block);
      for (const e of ev) this.port.postMessage(e);

      let pk = 0;
      for (let i = 0; i < block.length; i++) pk = Math.max(pk, Math.abs(block[i]));
      this.envPeaks.push(pk);
      if (this.envPeaks.length >= 8) {
        this.port.postMessage({ type: 'env', t: this.envStart / sampleRate, dt: 128 / sampleRate, peaks: this.envPeaks });
        this.envPeaks = []; this.envStart = currentFrame + 128;
      }

      if (this.recording) {
        if (this.recStart === null || this.recStart === undefined) this.recStart = currentFrame;
        this.recBuf.push(block.slice()); this.recLen += block.length;
        if (this.recLen >= sampleRate) this.flushRec();
      }
      return true;
    }
  }
  registerProcessor('txala-detector', DetectorProcessor);

  // records its (stereo) input while on; sends chunks of interleaved-free channel data
  class RecorderProcessor extends AudioWorkletProcessor {
    constructor () {
      super();
      this.on = false; this.l = []; this.r = []; this.len = 0;
      this.port.onmessage = (e) => {
        if (e.data.type !== 'rec') return;
        this.on = e.data.on;
        if (!this.on) { this.flush(); this.port.postMessage({ type: 'recdone' }); }
      };
    }
    flush () {
      if (!this.len) return;
      const L = new Float32Array(this.len), R = new Float32Array(this.len);
      let o = 0;
      for (let i = 0; i < this.l.length; i++) { L.set(this.l[i], o); R.set(this.r[i], o); o += this.l[i].length; }
      this.l = []; this.r = []; this.len = 0;
      this.port.postMessage({ type: 'recdata', l: L, r: R }, [L.buffer, R.buffer]);
    }
    process (inputs) {
      if (!this.on) return true;
      const inp = inputs[0];
      const a = inp && inp[0] ? inp[0] : new Float32Array(128), b = inp && inp[1] ? inp[1] : a;
      this.l.push(a.slice()); this.r.push(b.slice()); this.len += a.length;
      if (this.len >= sampleRate) this.flush();
      return true;
    }
  }
  registerProcessor('txala-recorder', RecorderProcessor);
}

if (typeof module !== 'undefined') module.exports = { Detector, HitFeatures, fftInPlace };
