// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — choosing the sample for a hit.
// A sample set is indexed [plank][zone][level]: files plankPZL.wav/.mp3/… (plank, zone along the
// plank, level from soft to loud). Fixes of the old version: zones with gaps are handled
// (old bug #3) and a plank without samples falls back to the nearest one (old bug #4).
{ // block scope: in the browser these files share one global scope

// chance of each zone being used, by number of available zones (as in the old version)
const ZONE_WEIGHTS = [[1], [0.5, 0.5], [0.2, 0.65, 0.15], [0.15, 0.35, 0.35, 0.15], [0.15, 0.15, 0.3, 0.3, 0.1]];

class SampleChooser {
  // layout[plank][zone] = number of levels (0 or missing = no samples)
  constructor (layout, rng = Math.random) {
    this.layout = layout || [];
    this.rng = rng;
    this.planks = [];
    this.layout.forEach((zones, p) => { if ((zones || []).some(n => n > 0)) this.planks.push(p); });
  }

  get numPlanks () { return this.planks.length; }

  // nearest plank that has samples
  plankFor (plank) {
    if (!this.planks.length) return -1;
    let best = this.planks[0];
    for (const p of this.planks) if (Math.abs(p - plank) < Math.abs(best - plank)) best = p;
    return best;
  }

  // velocity 0–1 → {plank, zone, level} or null if the set is empty
  choose (plank, velocity) {
    const p = this.plankFor(plank);
    if (p < 0) return null;
    const zones = [];
    this.layout[p].forEach((n, z) => { if (n > 0) zones.push(z); });
    const w = ZONE_WEIGHTS[Math.min(zones.length, ZONE_WEIGHTS.length) - 1].slice(0, zones.length);
    let r = this.rng() * w.reduce((a, b) => a + b, 0), zi = 0;
    for (; zi < w.length - 1; zi++) { r -= w[zi]; if (r < 0) break; }
    const zone = zones[zi], levels = this.layout[p][zone];
    const v = Math.max(0, Math.min(1, velocity));
    const level = Math.min(levels - 1, Math.floor(v * levels));
    return { plank: p, zone, level };
  }
}

// audio formats browsers decode; when one sample comes in several, the first one here wins
const SAMPLE_EXT = ['wav', 'flac', 'mp3', 'ogg', 'opus', 'm4a', 'aac'];
const SAMPLE_RE = new RegExp('plank(\\d)(\\d)(\\d)\\.(' + SAMPLE_EXT.join('|') + ')$', 'i');
const isSampleName = (n) => SAMPLE_RE.test(n);

// groups file names like plank132.wav (or .mp3, …) into files[plank][zone] = [names sorted
// soft → loud] (gaps in the level numbers are allowed: the level is the position in that list)
function groupSampleNames (names) {
  const best = new Map();   // "132" → [name, rank of its format]
  for (const n of names) {
    const m = SAMPLE_RE.exec(n);
    if (!m) continue;
    const key = m[1] + m[2] + m[3], rank = SAMPLE_EXT.indexOf(m[4].toLowerCase());
    if (!best.has(key) || rank < best.get(key)[1]) best.set(key, [n, rank]);
  }
  const files = [];
  for (const key of [...best.keys()].sort()) {
    const [p, z] = [+key[0], +key[1]];
    files[p] = files[p] || [];
    (files[p][z] = files[p][z] || []).push(best.get(key)[0]);
  }
  for (let p = 0; p < files.length; p++) {
    files[p] = files[p] || [];
    for (let z = 0; z < files[p].length; z++) files[p][z] = files[p][z] || [];
  }
  return files;
}

const layoutOf = (files) => files.map(zones => zones.map(list => list.length));

if (typeof module !== 'undefined') module.exports = { SampleChooser, groupSampleNames, layoutOf, isSampleName };
else Object.assign((globalThis.Txala = globalThis.Txala || {}), { SampleChooser, groupSampleNames, layoutOf, isSampleName });
}
