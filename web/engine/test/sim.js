// SPDX-License-Identifier: GPL-3.0-or-later
// Simulated room for engine tests: the engine plays against the virtual player.
const { Engine } = require('../engine.js');
const { VirtualPlayer, seeded } = require('../virtual-player.js');

// ---------------------------------------------------------------- simulation
function simulate ({ seconds = 120, seed: seed0 = 1, player = {}, params = {}, inLat = 0.05, outLat = 0.085,
  rtGuess = null, feedback = true, miss = 0, phone = false, tempoAt = null }) {
  const seed = seed0 + 1000 * (+process.env.SEED_OFFSET || 0);
  const rng = seeded(seed), prng = seeded(seed * 7 + 3), erng = seeded(seed * 13 + 5);
  const R = inLat + outLat;
  const vp = new VirtualPlayer(Object.assign({ rng: prng }, player));
  const log = { human: [], machine: [], events: [], latency: [] };
  const queue = [];       // detected hits waiting: {d, hit}
  const heard = [];       // machine phrases the player will hear: {r, n, vel}
  const machineByBar = new Map();
  const eng = new Engine({
    rng: erng,
    params: Object.assign({ roundTrip: rtGuess ?? R }, params),
    onPlay: (h) => {
      const real = h.playAt + outLat;
      let m = machineByBar.get(h.bar);
      if (!m) { m = { bar: h.bar, start: real, hits: [] }; machineByBar.set(h.bar, m); log.machine.push(m); heard.push(m); }
      m.hits.push({ real, vel: h.vel, plank: h.plank });
      if (feedback && !phone) queue.push({ d: h.playAt + R + (rng() - 0.5) * 0.002, hit: { amp: 0.2 * h.vel, plank: h.plank }, own: true });
      if (feedback && phone) {
        // phone: speaker next to the microphone, loud echo, jittery output, the ring re-triggers the detector
        const d = h.playAt + R + (rng() - 0.5) * 0.04, a = 0.25 * (0.15 + 0.85 * h.vel);
        queue.push({ d, hit: { amp: a, plank: h.plank }, own: true });
        for (const [dt, k] of [[0.08, 0.55], [0.17, 0.3], [0.33, 0.12]]) if (rng() < 0.7) queue.push({ d: d + dt + (rng() - 0.5) * 0.02, hit: { amp: a * k, plank: h.plank }, own: true });
      }
    },
    onEvent: (e) => { log.events.push(e); if (e.type === 'latency') log.latency.push(e.roundTrip); },
  });
  let phrase = vp.plan();
  for (let c = 0; c < seconds; c += 0.005) {
    while (phrase.start - 0.3 < c) {
      log.human.push({ start: phrase.start, n: phrase.n, detStart: phrase.n ? phrase.hits[0].t + inLat : null, P: vp.P });
      for (const h of phrase.hits) if (rng() >= miss) queue.push({ d: h.t + inLat + (rng() - 0.5) * 0.004, hit: { amp: h.amp, plank: h.plank } });
      if (tempoAt) vp.P = 60 / tempoAt(phrase.start);   // tempo changes chosen by the test
      phrase = vp.plan();
    }
    for (let i = heard.length - 1; i >= 0; i--) {
      const m = heard[i];
      if (m.start <= c && m.hits.length) {
        vp.hear(m.start, m.hits.length, m.hits.reduce((a, h) => a + h.vel, 0) / m.hits.length, m.hits.map(h => h.plank));
        heard.splice(i, 1);
      }
    }
    queue.sort((a, b) => a.d - b.d);
    while (queue.length && queue[0].d <= c) { const q = queue.shift(); eng.hit(Object.assign({ t: q.d }, q.hit)); }
    eng.tick(c);
  }
  return { log, eng, R, vp };
}

const evs = (log, type) => log.events.filter(e => e.type === type);
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

module.exports = { simulate, evs, median };
