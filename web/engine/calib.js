// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — calibration helpers with no audio API: cutting the recorded hits of a plank
// into samples, choosing the levels, and writing WAV and ZIP files.
{ // block scope: in the browser these files share one global scope

// audio: Float32Array recorded from absolute frame `start`; onsets: [{frame, amp, feat}]
// → [{pcm, amp, feat}] one sample per usable hit, cut from just before the attack until it
// dies out (or the next hit), with a short fade-out, normalised to −1 dB
function cutHits (audio, start, onsets, sr, opts = {}) {
  const pre = Math.round((opts.pre ?? 0.003) * sr), maxLen = Math.round((opts.maxLen ?? 1.2) * sr);
  const minLen = Math.round(0.04 * sr), fade = Math.round(0.03 * sr), gap = Math.round(0.005 * sr);
  const tailDb = opts.tailDb ?? -45;
  const loud = Math.max(0, ...onsets.map(o => o.amp));
  const out = [];
  onsets.forEach((o, i) => {
    if (o.amp < 0.08 * loud) return;                       // too soft: noise or a touch
    const s = o.frame - start - pre;
    if (s < 0) return;
    let e = Math.min(audio.length, s + maxLen);
    if (onsets[i + 1]) e = Math.min(e, onsets[i + 1].frame - start - gap);
    if (e - s < minLen) return;
    let peak = 0;
    for (let k = s; k < e; k++) peak = Math.max(peak, Math.abs(audio[k]));
    if (peak <= 0) return;
    // end where the sound has died out
    const thr = peak * Math.pow(10, tailDb / 20);
    let last = s;
    for (let k = s; k < e; k++) if (Math.abs(audio[k]) > thr) last = k;
    e = Math.min(e, last + fade);
    if (e - s < minLen) return;
    const pcm = audio.slice(s, e), g = 0.89 / peak, n = pcm.length, f = Math.min(fade, n >> 2);
    for (let k = 0; k < n; k++) pcm[k] *= g * (k >= n - f ? (n - k) / f : 1);
    out.push({ pcm, amp: o.amp, feat: o.feat });
  });
  return out;
}

// up to `max` hits spread from the softest to the loudest (they become levels 0, 1, …)
function chooseLevels (hits, max = 6) {
  const s = hits.slice().sort((a, b) => a.amp - b.amp);
  if (s.length <= max) return s;
  return Array.from({ length: max }, (_, i) => s[Math.round(i * (s.length - 1) / (max - 1))]);
}

// mono WAV, 16 or 24 bit
function encodeWav (pcm, sr, bits = 24) {
  const bps = bits / 8, n = pcm.length, b = new Uint8Array(44 + n * bps), v = new DataView(b.buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * bps, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * bps, true);
  v.setUint16(32, bps, true); v.setUint16(34, bits, true); str(36, 'data'); v.setUint32(40, n * bps, true);
  const max = Math.pow(2, bits - 1) - 1;
  for (let i = 0, o = 44; i < n; i++, o += bps) {
    const x = Math.round(Math.max(-1, Math.min(1, pcm[i])) * max);
    if (bits === 16) v.setInt16(o, x, true);
    else { b[o] = x & 255; b[o + 1] = (x >> 8) & 255; b[o + 2] = (x >> 16) & 255; }
  }
  return b;
}

// a ZIP archive without compression: files [{name, data: Uint8Array}] → Uint8Array
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32 (d) { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function makeZip (files) {
  const enc = (s) => Uint8Array.from(unescape(encodeURIComponent(s)), ch => ch.charCodeAt(0));
  const parts = [], central = [], now = new Date();
  const dtime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const ddate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let off = 0;
  for (const f of files) {
    const name = enc(f.name), crc = crc32(f.data), size = f.data.length;
    const h = new Uint8Array(30 + name.length), v = new DataView(h.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(8, 0, true);
    v.setUint16(10, dtime, true); v.setUint16(12, ddate, true);
    v.setUint32(14, crc, true); v.setUint32(18, size, true); v.setUint32(22, size, true); v.setUint16(26, name.length, true);
    h.set(name, 30);
    const c = new Uint8Array(46 + name.length), w = new DataView(c.buffer);
    w.setUint32(0, 0x02014b50, true); w.setUint16(4, 20, true); w.setUint16(6, 20, true);
    w.setUint16(12, dtime, true); w.setUint16(14, ddate, true);
    w.setUint32(16, crc, true); w.setUint32(20, size, true); w.setUint32(24, size, true); w.setUint16(28, name.length, true);
    w.setUint32(42, off, true); c.set(name, 46);
    parts.push(h, f.data); central.push(c); off += h.length + size;
  }
  const csize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, csize, true); e.setUint32(16, off, true);
  const all = [...parts, ...central, end], out = new Uint8Array(all.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of all) { out.set(p, o); o += p.length; }
  return out;
}

if (typeof module !== 'undefined') module.exports = { cutHits, chooseLevels, encodeWav, makeZip, crc32 };
else Object.assign((globalThis.Txala = globalThis.Txala || {}), { cutHits, chooseLevels, encodeWav, makeZip, crc32 });
}
