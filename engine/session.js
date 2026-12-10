// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — sessions (ixi guide §5): the whole state of the app in one JSON file.
// A session holds the settings below, the memory and the name of the sound set. Settings of
// this computer (microphone, round trip, volume, MIDI ports, screen on) and the Answer switch
// are not part of it: switching sessions never starts or stops anything.
{ // block scope: in the browser these files share one global scope

const SESSION_DEFAULTS = {
  mode: 'intent', initiative: 0.5, timing: 0.5, hutsune: true, learning: true,   // ANSWER, MEMORY
  delta: 0.03, floorDb: -50, selfFilter: true, autoLatency: true,               // INPUT
  vBpm: 70, vStyle: 'varied', vFollow: 0.6,                                       // VIRTUAL PLAYER
  scGroups: true, scAudio: true, scZoom: 6,                                       // score
};
const SESSION_VERSION = 1;

// settings: the app's settings object (only the session keys are taken); memory: the
// engine's exportMemory(); planks: the name of the sound set
function makeSession (settings, memory, planks) {
  const s = {};
  for (const k in SESSION_DEFAULTS) s[k] = settings[k] ?? SESSION_DEFAULTS[k];
  return { app: 'Txalaparta', type: 'session', version: SESSION_VERSION, settings: s, planks: planks || null, memory: memory || null };
}

// → {settings (complete, with defaults for anything missing or of the wrong type), memory, planks}
// throws if the data is not a Txalaparta session (files without "app" are accepted)
function readSession (d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('not a session');
  if (d.app && d.app !== 'Txalaparta') throw new Error('session of another app: ' + d.app);
  if (d.type && d.type !== 'session') throw new Error('not a session: ' + d.type);
  if (!d.settings || typeof d.settings !== 'object') throw new Error('not a session');
  const settings = {};
  for (const k in SESSION_DEFAULTS) {
    const v = d.settings[k];
    settings[k] = (v !== undefined && typeof v === typeof SESSION_DEFAULTS[k]) ? v : SESSION_DEFAULTS[k];
  }
  return { settings, memory: d.memory || null, planks: typeof d.planks === 'string' ? d.planks : null };
}

// suggested file name: <app>-<sound set>-<date>.json
function sessionFileName (planks, date = new Date()) {
  const p = (x) => String(x).padStart(2, '0');
  const set = String(planks || 'session').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'session';
  return `txalaparta-${set}-${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}.json`;
}

const api = { SESSION_DEFAULTS, makeSession, readSession, sessionFileName };
if (typeof module !== 'undefined') module.exports = api;
else Object.assign((globalThis.Txala = globalThis.Txala || {}), api);
}
