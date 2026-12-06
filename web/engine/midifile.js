// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — the score as a Standard MIDI File (type 1), as the old "save MIDI" did:
// 120 beats/min so that times stay in real seconds (one beat = 0.5 s), one track per player
// (human = channel 1, machine = channel 2), note = 36 + plank, velocity from the hit level.
// Phrase starts and hutsunes become markers.
{ // block scope: in the browser these files share one global scope

const PPQ = 480, SEC = 2 * PPQ;          // ticks per second at 120 beats/min

// score = {human: [{t, lvl, plank}], machine: [...], marks: [{t, text}]}, times in seconds
function scoreToMidi (score, opts = {}) {
  const dur = opts.dur ?? 0.1, t0 = opts.t0 ?? Math.min(...['human', 'machine', 'marks']
    .map(k => (score[k] && score[k].length) ? score[k][0].t : Infinity));
  const start = Number.isFinite(t0) ? t0 : 0;
  const tick = (t) => Math.max(0, Math.round((t - start) * SEC));
  const vel = (l) => Math.max(1, Math.min(127, Math.round(1 + 126 * Math.max(0, Math.min(1, l ?? 0.5)))));
  const note = (p) => Math.max(0, Math.min(127, 36 + (p ?? 0)));
  const text = (s) => Array.from(unescape(encodeURIComponent(s)), c => c.charCodeAt(0));

  // events: [tick, order, bytes]; note-offs sort before note-ons at the same tick
  const track = (name, evs) => {
    evs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const out = [0, 0xff, 0x03, ...vlq(text(name).length), ...text(name)];
    let last = 0;
    for (const [tk, , bytes] of evs) { out.push(...vlq(tk - last), ...bytes); last = tk; }
    out.push(0, 0xff, 0x2f, 0);
    return chunk('MTrk', out);
  };
  const notes = (hits, ch) => {
    const evs = [];
    for (const h of hits || []) {
      const a = tick(h.t), n = note(h.plank);
      evs.push([a, 1, [0x90 | ch, n, vel(h.lvl)]], [a + Math.max(1, Math.round(dur * SEC)), 0, [0x80 | ch, n, 0]]);
    }
    return evs;
  };
  const meta = [[0, 0, [0xff, 0x51, 3, 0x07, 0xa1, 0x20]],          // 500000 µs per beat = 120 bpm
    [0, 0, [0xff, 0x58, 4, 4, 2, 24, 8]]];                          // 4/4
  for (const m of score.marks || []) { const s = text(m.text); meta.push([tick(m.t), 1, [0xff, 0x06, ...vlq(s.length), ...s]]); }
  const head = chunk('MThd', [0, 1, 0, 3, PPQ >> 8, PPQ & 255]);
  const parts = [head, track(opts.title || 'Txalaparta', meta),
    track(opts.human || 'human', notes(score.human, 0)), track(opts.machine || 'machine', notes(score.machine, 1))];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function vlq (n) {
  const b = [n & 0x7f]; n >>= 7;
  while (n > 0) { b.unshift((n & 0x7f) | 0x80); n >>= 7; }
  return b;
}
function chunk (id, data) {
  const n = data.length;
  return Uint8Array.from([...id].map(c => c.charCodeAt(0)).concat([n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255], data));
}

// reads back the notes of a file written by scoreToMidi (for tests): [{track, t, note, vel, ch}]
function readMidiNotes (bytes) {
  const v = (o) => (bytes[o] << 24 | bytes[o + 1] << 16 | bytes[o + 2] << 8 | bytes[o + 3]) >>> 0;
  const ppq = (bytes[12] << 8) | bytes[13], out = [], marks = [];
  let o = 14, tr = 0;
  while (o < bytes.length) {
    const len = v(o + 4); let p = o + 8, end = p + len, tk = 0, run = 0;
    while (p < end) {
      let d = 0, b; do { b = bytes[p++]; d = (d << 7) | (b & 0x7f); } while (b & 0x80);
      tk += d;
      let st = bytes[p];
      if (st === 0xff) { const ty = bytes[p + 1]; p += 2; let l = 0; do { b = bytes[p++]; l = (l << 7) | (b & 0x7f); } while (b & 0x80);
        if (ty === 0x06) marks.push({ t: tk / ppq / 2, text: String.fromCharCode(...bytes.slice(p, p + l)) });
        p += l; continue; }
      if (st & 0x80) { run = st; p++; } else st = run;
      const a = bytes[p], c = bytes[p + 1]; p += 2;
      if ((st & 0xf0) === 0x90 && c > 0) out.push({ track: tr, t: tk / ppq / 2, note: a, vel: c, ch: st & 15 });
    }
    o = end; tr++;
  }
  return { notes: out, marks };
}

if (typeof module !== 'undefined') module.exports = { scoreToMidi, readMidiNotes };
else Object.assign((globalThis.Txala = globalThis.Txala || {}), { scoreToMidi, readMidiNotes });
}
