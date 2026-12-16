// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — the interactive engine. No audio and no UI: hits go in, planned hits come out.
//
// Clock: every time is in seconds on the *detected* timeline, the one the hit detector
// stamps its hits with. A sound the engine wants to be heard (detected) at time X is
// played at X − roundTrip; the round trip is measured all the time from the machine's
// own hits coming back through the microphone.
//
// Input : hit({t, amp, plank}) for every detected hit; tick(now) often (every ~10 ms).
// Output: onPlay({t, playAt, plank, vel, bar}) for every hit to play;
//         onEvent({type, …}) for the UI and logs (see emit calls).
{ // block scope: in the browser these files share one global scope

const Mem = typeof require !== 'undefined' ? require('./memory.js') : globalThis.Txala;
const { TempoFollower } = typeof require !== 'undefined' ? require('./tempo.js') : globalThis.Txala;
const { GAP_RATIO } = typeof require !== 'undefined' ? require('./virtual-player.js') : globalThis.Txala;
const { VariableOrderMemory, FixedOrderMemory, sample, withTemperature } = Mem;

const MODES = ['intent', 'imitation', 'markov1', 'markov2', 'markov4'];

class Engine {
  constructor (opts = {}) {
    this.rng = opts.rng || Math.random;
    this.onPlay = opts.onPlay || (() => {});
    this.onEvent = opts.onEvent || (() => {});
    this.params = Object.assign({
      mode: 'intent',        // see MODES
      answer: true,          // play answers
      learning: true,
      initiative: 0.5,       // 0 = only follows, 1 = leads
      timing: 0.5,           // where the answer starts, as a fraction of the bar after the human phrase start
      hutsune: true,         // detect empty phrases of the human
      selfFilter: true,      // ignore the machine's own hits heard through the microphone
      echoMargin: 2.5,       // a hit quieter than this times the machine's expected echo is its echo (D45)
      autoLatency: true,     // measure the round trip from those hits
      roundTrip: 0.1,        // s, speaker → microphone (initial value, then measured)
      lag: 0,                // s, how far the engine's clock (now) runs behind the clock hits are played on
      numPlanks: 3,
    }, opts.params || {});
    this.vom = new VariableOrderMemory();
    this.fixed = { markov1: new FixedOrderMemory(1), markov2: new FixedOrderMemory(2), markov4: new FixedOrderMemory(4) };
    this.bank = [[], [], [], [], []];      // human phrases by number of hits (realisations to reuse)
    this.reset();
    this.resetSelf();
  }

  // forgets what was learnt about the machine's own sound (another input, a new latency
  // measurement); a pause in the playing does not change it
  resetSelf () {
    this.own = [];                         // machine hits that may still be heard: {p (played at), vel, env, ph, matched, checked}
    this.ph = 0;                           // machine phrase counter
    this.heardHits = [];                   // every hit heard lately, own or not: {t, amp}
    this.echoR = [];                       // microphone level / output level of the machine's hits heard back
    this.ownMatches = 0;
    this.latOff = [];                      // offsets of the last machine phrases heard back (D54)
    this.latFixed = false;
    this.hearHist = [];                    // last machine phrases (2+ hits): heard back or not (D54)
  }

  // ---------------------------------------------------------------- state
  reset () {                               // forgets the current playing, keeps the memory
    this.tempo = new TempoFollower();
    this.cur = null;                       // open human phrase
    this.lastHuman = null;                 // last closed human phrase
    this.seq = [];                         // alternating symbols h, m, h, m…
    this.bar = 0;
    this.lastActivity = null;
    this.gapByN = [null, null, null, null, null];   // human gap between hits, by number of hits
    this.pairGap = null;                   // the same, as the gap of a pair (all phrases)
    this.dbs = [];                         // recent human hit levels (dB)
    this.levels = [];                      // recent human phrase levels (0–1)
    this.plankPhrases = [];                // planks of the recent human phrases (when they are recognised)
    this.plankTarget = null;               // plank used by a plank proposal
    this.lastAnswer = null;                // number of hits of the machine's last answer
    this.hs = 0.8; this.ms = 0.8;          // surprise (bits, smoothed) of human / machine phrases
    this.pend = null;                      // answer waiting to be decided: {bar, X}
    this.mPending = null;                  // answer decided before its human phrase closed: {bar, n}
    this.machine = { base: 2, lastByN: {}, recent: [] };
    this.intent = { mode: 'follow', proposal: null, cooldown: 4, barsSince: 0 };
    this.motif = null;                     // the machine's own motif: two phrases it repeats (D53)
    this.motifs = [];                      // earlier motifs it may come back to
    this.offs = [];                        // how late the last phrase starts came, against the prediction (s)
    this.tErrs = [];                       // recent timing errors of the human's phrase starts (s)
    this.tdOffset = 0;                     // timing shift used by tempo proposals
    this.velScale = 1;                     // intensity shift used by intensity proposals
  }

  clearMemory () {
    this.vom.reset();
    for (const k in this.fixed) this.fixed[k].reset();
    this.bank = [[], [], [], [], []];
  }

  set (p) { Object.assign(this.params, p); }

  emit (type, data = {}) { this.onEvent(Object.assign({ type }, data)); }

  get P () { return this.tempo.P; }

  phraseGap () {      // gap between hits that separates phrases
    return this.P ? Math.min(0.45, Math.max(0.12, 0.35 * this.P)) : 0.45;
  }

  // ---------------------------------------------------------------- input
  hit (h) {
    const t = h.t;
    this.heardHits.push({ t, amp: h.amp });
    if (this.params.selfFilter && this.matchOwn(t, h.amp)) return;
    this.lastActivity = t;
    this.trackLevel(h.amp);
    if (this.cur && t - this.cur.hits[this.cur.hits.length - 1].t <= this.phraseGap() && !this.gapSplits(t)) {
      this.cur.hits.push(h);
      this.emit('hit', { t, amp: h.amp, plank: h.plank, n: this.cur.hits.length, bar: this.bar });
      return;
    }
    if (this.cur) this.closePhrase();
    this.startPhrase(h);
  }

  // A gap much longer than the gaps already in the open phrase starts a new phrase, even under the
  // phrase limit: before the tempo is known the limit is long (D38), and fast phrases of three or
  // four hits were joined in twos, which locked the tempo at twice the bar (D51)
  gapSplits (t) {
    const hs = this.cur.hits;
    if (hs.length < 2) return false;
    let g = Infinity;
    for (let i = 1; i < hs.length; i++) g = Math.min(g, hs[i].t - hs[i - 1].t);
    return t - hs[hs.length - 1].t > Math.max(0.15, 3 * g);
  }

  tick (now) {
    this.now = now;
    if (this.cur && now - this.cur.hits[this.cur.hits.length - 1].t > this.phraseGap()) this.closePhrase();
    // the engine's clock runs behind the clock the hits are played on (the detector reports hits
    // late): decide in time on that clock (D54)
    if (this.pend && now >= this.pend.X - this.params.roundTrip - DECIDE_MARGIN - this.params.lag) this.fire();
    const exp = this.tempo.expected();
    // a player slowing down comes later and later: when the last two phrases both came late, wait
    // longer by that, so the slow-down is not taken for an empty turn (D55)
    const o2 = this.offs.slice(-2), late = o2.length === 2 ? Math.min(...o2) : 0;
    const slow = late > Math.max(0.03, 2 * this.usualErr()) ? Math.min(0.2 * this.P, 1.5 * late) : 0;
    if (this.params.hutsune && exp !== null && !this.cur && this.bar >= 3 && now > exp + 0.35 * this.P + slow) this.hutsune(exp, now);
    if (this.lastActivity !== null && now - this.lastActivity > Math.max(3 * (this.P || 1), 3)) {
      this.reset();
      this.emit('reset', { reason: 'silence' });
    }
    this.checkOwnPhrases(now);
    this.own = this.own.filter(o => this.xOf(o) > now - ECHO_SPAN);
    while (this.heardHits.length && this.heardHits[0].t < now - 2) this.heardHits.shift();
  }

  // when a machine hit should be heard, with the current latency estimate
  xOf (o) { return o.p + this.params.roundTrip; }

  // Is this hit one of the machine's own, coming back through the microphone? (D45)
  // Timing: each machine hit is matched once, near the moment it should be heard. Level: the
  // microphone level of the machine's hits is learned (echo gain); while a machine hit rings,
  // any hit quieter than its expected echo (times echoMargin) is taken as its echo, and a hit at
  // the matching moment far louder than the echo is the human's. Only while the machine hears
  // itself (D54): with headphones a human hit near a machine hit was taken for it and lost.
  matchOwn (t, amp) {
    if (!this.hearsItself()) return false;
    const sure = this.latFixed;
    const lo = sure ? 0.03 : 0.07, hi = sure ? 0.07 : 0.12;
    const g = this.echoGain();
    let best = null, bx = 0;
    for (const o of this.own) {
      if (o.matched) continue;
      // in playing order: with a latency estimate too short, the echo of the first hit of a pair
      // arrives near the second one, and the nearest match would lock onto a wrong latency (D50)
      const x = this.xOf(o);
      if (t >= x - lo && t <= x + hi && (!best || x < bx)) { best = o; bx = x; }
    }
    if (best && g && amp > ECHO_LOUD * g * this.echoRef(best, t - bx)) best = null;
    if (!best) {
      let echo;
      if (g && amp !== undefined) {
        let E = 0;
        for (const o of this.own) { const x = this.xOf(o); if (t > x - lo && t < x + ECHO_SPAN) E = Math.max(E, g * this.echoRef(o, t - x)); }
        echo = amp < this.params.echoMargin * E;
      } else echo = this.own.some(o => o.matched && t >= o.at && t <= o.at + 0.04);
      if (echo) this.emit('own', { t, tail: true });
      return echo;
    }
    best.matched = true; best.at = t;
    this.ownMatches++;
    this.emit('own', { t });
    return true;
  }

  // the machine hears itself unless its last four phrases of two or more hits were not heard back
  // (headphones, or the volume too low for the microphone)
  hearsItself () { return this.hearHist.length < 4 || this.hearHist.some(Boolean); }

  // What the machine learns about its own sound comes from whole phrases (D54): a machine phrase
  // of two or more hits heard back with its own gaps, at one offset from where it was expected.
  // A human hit near a machine hit (with headphones, or playing close to the machine) does not
  // look like that, so it neither moves the latency estimate nor teaches the echo level. Before,
  // single hits did both: with headphones the estimate grew bar after bar and the machine played
  // earlier and earlier.
  checkOwnPhrases (now) {
    // not limited by the tempo: the machine's own sound taken for the human's makes the tempo
    // look much faster than it is
    const W = EVID_WIN, groups = new Map();
    for (const o of this.own) if (!o.checked) { if (!groups.has(o.ph)) groups.set(o.ph, []); groups.get(o.ph).push(o); }
    for (const os of groups.values()) {
      if (this.xOf(os[os.length - 1]) > now - W - 0.05) continue;   // its last hit may still come
      for (const o of os) o.checked = true;
      if (os.length < 2) continue;
      const fit = this.heardAs(os, W);
      this.hearHist.push(!!fit); if (this.hearHist.length > 4) this.hearHist.shift();
      if (!fit) continue;
      for (const f of fit) if (f.h.amp > 0) { this.echoR.push(f.h.amp / this.echoRef(f.o, f.e)); if (this.echoR.length > 9) this.echoR.shift(); }
      this.learnLatency(fit.reduce((a, f) => a + f.e, 0) / fit.length);
    }
  }

  // the heard hits that are machine phrase os, all at one offset from where its hits were
  // expected (the earliest such offset within W: later ones are the ring of the sound), or null.
  // A hit heard before the machine hit was played (plus 10 ms) cannot be it: at fast tempos the
  // ring of the machine's previous phrase, with the same gaps, comes just before.
  heardAs (os, W) {
    const tol = 0.03, hs = this.heardHits;
    const x0 = this.xOf(os[0]);
    for (const h0 of hs) {
      const d = h0.t - x0;
      if (d < -W || d > W || h0.t < os[0].p + MIN_RT) continue;
      const fit = [{ o: os[0], h: h0, e: d }];
      for (let i = 1; i < os.length; i++) {
        const x = this.xOf(os[i]);
        let k = null;
        for (const h of hs) if (Math.abs(h.t - x - d) <= tol && h.t >= os[i].p + MIN_RT && (!k || Math.abs(h.t - x - d) < Math.abs(k.t - x - d))) k = h;
        if (!k) break;
        fit.push({ o: os[i], h: k, e: k.t - x });
      }
      if (fit.length === os.length) return fit;
    }
    return null;
  }

  // auto latency from the offsets of whole phrases: three in a row that agree. A first estimate,
  // or one far off (more than 30 ms: the matching window may miss it, D50), is taken at once;
  // then small steps.
  learnLatency (d) {
    if (!this.params.autoLatency) return;
    this.latOff.push(d); if (this.latOff.length > 3) this.latOff.shift();
    if (this.latOff.length < 3) return;
    const s = this.latOff.slice().sort((a, b) => a - b), m = s[1];
    if (s[2] - s[0] > 0.03) return;
    const far = Math.abs(m) > 0.03;
    const step = !this.latFixed || far ? m : Math.max(-0.005, Math.min(0.005, 0.5 * m));
    this.params.roundTrip = Math.min(0.6, Math.max(0, this.params.roundTrip + step));
    this.latOff = [];
    this.emit('latency', { t: this.now, roundTrip: this.params.roundTrip, error: m, relocated: this.latFixed && far });
    this.latFixed = true;
  }


  // microphone level per unit of output level (median of the last matched machine hits)
  echoGain () {
    if (this.echoR.length < 3) return 0;
    const s = this.echoR.slice().sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  // output level of machine hit o, tau s after it should be heard, as the detector measures it
  // (peak over its 40 ms window); env: the played sample's envelope, 10 ms steps from the attack
  echoRef (o, tau) {
    tau = Math.max(0, tau);
    if (o.env) {
      const k = Math.floor(tau / 0.01);
      let m = 0;
      for (let j = k; j < k + 5 && j < o.env.length; j++) m = Math.max(m, o.env[j]);
      return Math.max(m, 1e-6);
    }
    const p = 0.15 + 0.85 * o.vel;
    return tau <= 0.04 ? p : p * Math.exp(-(tau - 0.04) / 0.15);
  }

  trackLevel (amp) {
    this.dbs.push(20 * Math.log10(Math.max(amp || 0, 1e-6)));
    if (this.dbs.length > 400) this.dbs.shift();   // a few minutes: a slow crescendo is not absorbed
  }

  // level 0–1 of a hit relative to the player's own range (automatic dynamics)
  norm (amp) {
    if (this.dbs.length < 4) return 0.6;
    const s = this.dbs.slice().sort((a, b) => a - b);
    const lo = s[Math.floor(s.length * 0.1)], hi = s[Math.floor(s.length * 0.95)];
    const db = 20 * Math.log10(Math.max(amp || 0, 1e-6));
    return Math.max(0, Math.min(1, (db - lo + 3) / (hi - lo + 6)));
  }

  // ---------------------------------------------------------------- phrases
  startPhrase (h) {
    const after = this.lastHuman && this.lastHuman.lead > 0;   // a second empty start is not looked for
    const lead = this.leadOf(h.t), start = h.t - lead;
    const exp0 = this.tempo.expected();
    this.offs.push(exp0 === null ? 0 : h.t - exp0); if (this.offs.length > 3) this.offs.shift();
    this.cur = { start, lead, hits: [h] };
    const err = this.tempo.onStart(start, h.t);
    // how far off the human's phrase starts usually are (phrases with no empty first places)
    if (err !== null && !lead && !after) { this.tErrs.push(Math.abs(err)); if (this.tErrs.length > 9) this.tErrs.shift(); }
    if (this.pend) this.fire();   // the previous bar's answer is still waiting: decide it now
    this.bar++;
    this.emit('phraseStart', { t: h.t, bar: this.bar, P: this.P, error: err, lead });
    this.emit('hit', { t: h.t, amp: h.amp, plank: h.plank, n: 1, bar: this.bar });
    this.answerTo(start);
  }

  // empty places at the start of a phrase (D42): the first hit comes clearly after the
  // expected start of the turn, by about the gap of a figure or more (x|, x||; a quadruple gap is
  // half the pair gap), but not so
  // late that it is just a late phrase. Returns that time (s), or 0.
  // Not two in a row: a lead hides the timing error from the tempo follower, and a tempo a
  // little too fast would make every phrase look later and later.
  leadOf (t) {
    const exp = this.tempo.expected();
    const last = this.lastHuman ? this.lastHuman.lead || 0 : 0;
    if (exp === null || this.pairGap === null || this.bar < 6 || last > 0) return 0;
    const off = t - exp;
    // and clearly later than the human's usual timing error: at slow tempos a phrase that is
    // only late would otherwise move the answer earlier (D52)
    const min = Math.max(0.38 * this.pairGap, 2.5 * this.usualErr());
    // and not after a late phrase: a player slowing down comes later and later, and every
    // other late phrase taken as an empty start hid the slow-down and moved the answer early (D55)
    const prev = this.offs[this.offs.length - 1];
    if (prev === undefined || prev > Math.max(0.03, 2 * this.usualErr())) return 0;
    // an empty first place is one place of the figure (about a pair's gap at most), not more
    return off > min && off < Math.min(0.3 * this.P, 1.7 * this.pairGap) ? off : 0;
  }

  usualErr () {   // median of the recent timing errors (s)
    if (this.tErrs.length < 5) return 0;
    const s = this.tErrs.slice().sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  closePhrase () {
    const ph = this.cur; this.cur = null;
    const hits = ph.hits.slice(0, 4);
    const n = hits.length;
    if (n > 1) {
      // the smallest gap: a phrase with an empty place inside (|x||) has a double one
      const g = minGap(hits.map(x => x.t)), pg = g / GAP_RATIO[n];
      this.gapByN[n] = this.gapByN[n] === null ? g : 0.7 * this.gapByN[n] + 0.3 * g;
      this.pairGap = this.pairGap === null ? pg : 0.7 * this.pairGap + 0.3 * pg;
    }
    const t0 = hits[0].t;
    const phrase = this.phraseOf(ph);
    this.humanSymbol(n, phrase);
    this.emit('phraseEnd', { t: t0, bar: this.bar, n, extra: ph.hits.length - n, level: phrase.level, lead: phrase.lead });
  }

  // a phrase object from the hits of an open or closed phrase
  phraseOf (ph) {
    const hits = ph.hits.slice(0, 4), n = hits.length, t0 = hits[0].t;
    const phrase = {
      start: ph.start, n, lead: ph.lead || 0,   // lead: empty places before the first hit (s)
      hits: hits.map(x => ({ dt: x.t - t0, lvl: this.norm(x.amp), plank: x.plank })),
    };
    phrase.level = phrase.hits.reduce((a, x) => a + x.lvl, 0) / n;
    return phrase;
  }

  hutsune (exp, now) {
    // the end of the piece (Hurtado, Magnusson and Rekalde 2019, rule 4): the human rests,
    // the machine answers and the human rests again (D35, D40). A rest of the machine
    // followed by one of the human is not the end: in hutsune rhythms one player leaves
    // turns empty while the other keeps playing.
    if (this.lastHuman && this.lastHuman.n === 0) {
      this.reset();
      this.emit('reset', { reason: 'end', t: exp });
      return;
    }
    this.tempo.onHutsune();
    if (this.pend) this.fire();
    this.bar++;
    this.emit('hutsune', { t: exp, bar: this.bar });
    this.humanSymbol(0, { start: exp, n: 0, hits: [], level: null });
    this.answerTo(exp);
  }

  // the base figure (txakun): the human's most usual number of hits lately
  updateBase () {
    const c = [0, 0, 0, 0, 0];
    this.seq.forEach((x, i) => { if (i % 2 === 0 && x > 0 && x < 5 && i >= this.seq.length - 64) c[x]++; });
    const m = Math.max(...c);
    if (m > 0) this.machine.base = c.indexOf(m);
  }

  // a human phrase is complete: surprise, learning, bank, proposals
  humanSymbol (n, phrase) {
    if (this.seq.length % 2 === 1) this.seq.push(5);   // the machine did not answer the previous one
    const ctx = this.seq.slice();
    const s = this.vom.surprise(ctx, n);
    this.hs = 0.75 * this.hs + 0.25 * s;
    this.seq.push(n);
    if (this.seq.length > 64) this.seq.splice(0, 2);
    if (this.params.learning) {
      this.vom.learn(this.seq);   // the sequence ends with the human symbol it learns
      for (const k in this.fixed) this.fixed[k].learn(this.seq);
      if (n > 0) {
        const b = this.bank[n];
        b.push(phrase);
        if (b.length > 30) b.shift();
      }
    }
    // an answer of this bar decided before the phrase closed goes right after it
    if (this.mPending && this.mPending.bar === this.bar) this.seq.push(this.mPending.n);
    this.mPending = null;
    this.lastHuman = phrase;
    this.updateBase();
    if (phrase.level !== null) { this.levels.push(phrase.level); if (this.levels.length > 16) this.levels.shift(); }
    const pl = phrase.hits.map(h => h.plank).filter(x => x !== undefined && x !== null);
    if (pl.length) { this.plankPhrases.push(pl); if (this.plankPhrases.length > 16) this.plankPhrases.shift(); }
    this.checkProposal(phrase);
    if (this.pend && this.pend.bar === this.bar) this.fire();   // in time to answer this phrase
  }

  // ---------------------------------------------------------------- answers
  // Called when a human phrase starts (or a hutsune is found): the answer of this bar will
  // be played at start + timing·P. It is decided as late as possible (D44): when the human
  // phrase closes, or at the last moment before it has to be played. If the phrase has not
  // closed by then but has been quiet for a while, its hits so far are taken as the phrase;
  // otherwise the answer follows the phrases before this one (as in the old version, D3).
  answerTo (start) {
    if (!this.params.answer || !this.P || this.lastHuman === null) { this.lastAnswer = null; this.pend = null; return; }
    this.pend = { bar: this.bar, X: start + (this.params.timing + this.tdOffset) * (this.tempo.answerPeriod() || this.P) };
    // a hutsune is already in the sequence: answer it now
    if (this.seq.length % 2 === 1 && !this.cur) this.fire();
  }

  // Has an open phrase reached the last place of its figure? Its own gap tells the figure
  // (pair gap: 2 places, 0.6 of it: 3, 0.5: 4; GAP_RATIO); an empty place inside is a double
  // gap. A single hit is complete when a pair's second hit is clearly overdue.
  looksComplete (cur, now) {
    const pg = this.pairGap ?? 0.12, ts = cur.hits.slice(0, 4).map(h => h.t), n = ts.length;
    const quiet = now - ts[n - 1];
    if (n === 1) return quiet >= 1.3 * pg;
    if (n === 4) return true;
    const g = minGap(ts), r = g / pg;
    const places = r > 0.8 ? 2 : r > 0.55 ? 3 : 4;
    const span = (ts[n - 1] - ts[0]) / g;
    return span >= places - 1 - 0.3 || quiet >= 2.3 * g;
  }

  fire () {
    const pd = this.pend; this.pend = null;
    const now = this.now ?? pd.X;
    let X = pd.X;
    const soonest = now + this.params.lag + 0.015;   // on the playing clock
    const late = X - this.params.roundTrip < soonest;
    if (late) X = soonest + this.params.roundTrip;
    // what the answer follows
    let ctx, lh, to;
    const cur = this.cur;
    if (!cur && this.seq.length % 2 === 1) { ctx = this.seq.slice(); lh = this.lastHuman; to = 'current'; }
    else if (cur && pd.bar === this.bar && this.looksComplete(cur, now)) {
      const ph = this.phraseOf(cur);
      ctx = this.seq.slice(); if (ctx.length % 2 === 1) ctx.push(5); ctx.push(ph.n);
      lh = ph; to = 'partial';
    } else { ctx = this.context(); lh = this.lastHuman; to = 'previous'; }
    const d = this.motifStep(this.decide(ctx, lh), ctx);
    // the sequence alternates human (even index), machine (odd index): the answer of a bar
    // goes right after that bar's human phrase
    if (to === 'current') this.seq.push(d.n); else this.mPending = { bar: pd.bar, n: d.n };
    // the machine's own variation: how unexpected this answer is after its recent answers
    const rc = [0, 0, 0, 0, 0]; for (const x of this.machine.recent) rc[x]++;
    const own = -Math.log2((rc[d.n] + 0.25) / (this.machine.recent.length + 1.25));
    this.ms = 0.75 * this.ms + 0.25 * own;
    this.machine.recent.push(d.n); if (this.machine.recent.length > 8) this.machine.recent.shift();
    const role = this.ms > this.hs ? 'errena' : 'txakun';
    this.lastAnswer = d.n;   // what the machine plays in this bar, just before the human's next turn
    const hits = d.n ? this.realise(d) : [];
    this.motifPlayed(d);
    const ph = ++this.ph;
    for (const h of hits) {
      const t = X + h.dt, p = t - this.params.roundTrip;
      const env = this.onPlay({ t, playAt: p, plank: h.plank, vel: h.vel, bar: pd.bar });
      this.own.push({ p, vel: h.vel, env: env && env.length ? env : null, ph, matched: false });
    }
    this.emit('answer', { t: X, bar: pd.bar, n: d.n, mode: d.mode, role, late, to,
      proposal: this.intent.proposal ? { kind: this.intent.proposal.type, target: this.intent.proposal.target, bar: this.intent.proposal.bars } : null,
      hs: this.hs, ms: this.ms });
  }

  context () {   // sequence ending with the last human symbol
    const s = this.seq.slice();
    if (s.length % 2 === 0) s.pop();   // drop a pending machine symbol
    return s;
  }

  decide (ctx = this.context(), lh = this.lastHuman) {
    const mode = this.params.mode, lastH = ctx[ctx.length - 1];
    this.tdOffset = 0; this.velScale = 1; this.plankTarget = null;
    const fix00 = (n) => (n === 0 && lastH === 0 ? 2 : n);
    const surprise = (n) => this.vom.surprise(ctx, n);
    if (mode === 'imitation') {
      const n = fix00(lh ? lh.n : 2);   // never two rests in a row
      return { n, mode, copy: n === (lh && lh.n) ? lh : null, surprise: surprise(n) };
    }
    if (this.fixed[mode]) {
      const n = fix00(sample(this.fixed[mode].predict(ctx), this.rng));
      return { n, mode, surprise: surprise(n) };
    }
    return this.intention(ctx, lastH, fix00, surprise);
  }

  // follow / base / propose, regulated by how surprising the human is (D14)
  intention (ctx, lastH, fix00, surprise) {
    const I = this.params.initiative, it = this.intent;
    const target = 0.6 + 1.4 * I;                 // total novelty wanted (bits)
    const budget = target - this.hs;              // what is left for the machine
    const p = this.vom.predict(ctx);
    it.barsSince++;

    if (it.proposal) {
      const pr = it.proposal;
      pr.bars++;
      if (pr.type === 'tempo') this.tdOffset = pr.bars <= 4 ? -0.03 * Math.min(pr.bars, 3) : 0;
      if (pr.type === 'intensity') this.velScale = pr.target;
      if (pr.type === 'planks') this.plankTarget = pr.target;
      const n = pr.type === 'figure' ? pr.target : this.machine.base;
      return { n, mode: 'propose', surprise: surprise(n) };
    }
    if (this.hs > target + 0.4 && this.bar > 6) {   // the human is improvising: keep the base
      it.mode = 'base';
      return { n: fix00(this.machine.base), mode: 'base', surprise: surprise(this.machine.base) };
    }
    if (budget > 0.4 && it.barsSince >= it.cooldown && this.bar > 8 && this.rng() < I * (0.2 + 0.4 * Math.min(1, budget))) {
      const pr = this.newProposal(p);
      if (pr) {
        it.proposal = pr; it.barsSince = 0;
        this.emit('proposal', { state: 'start', kind: pr.type, target: pr.target, bar: this.bar });
        return this.intention(ctx, lastH, fix00, surprise);
      }
    }
    it.mode = 'follow';
    const tau = Math.max(0.5, Math.min(3, 0.7 + 1.2 * budget));
    const n = fix00(sample(withTemperature(p, tau), this.rng));
    return { n, mode: 'follow', surprise: surprise(n) };
  }

  // Players look for consensus on tempo, gap and dynamics, and diverge in the number of hits
  // and the planks (Hurtado, Magnusson and Rekalde 2019, rule 10): so most proposals are
  // figures or planks, few are tempo or intensity (D34).
  newProposal (p) {
    let r = this.rng();
    const human = this.lastHuman ? this.lastHuman.n : 2;
    if (r >= 0.55 && r < 0.8) {   // planks: one the human hardly uses lately
      const pr = this.plankProposal();
      if (pr) return pr;
      r = 0;                       // planks not known: a figure instead
    }
    if (r < 0.8) {   // a figure: a number of hits that is possible but not the usual one
      const opts = [1, 2, 3, 4].filter(n => n !== this.machine.base && n !== human && p[n] < 0.35);
      if (!opts.length) return null;
      const target = opts[Math.floor(this.rng() * opts.length)];
      // how often the human already played it, to tell adoption from chance
      const hum = this.seq.filter((x, i) => i % 2 === 0 && x < 5).slice(-16);
      const rate = hum.length ? hum.filter(x => x === target).length / hum.length : 0;
      return { type: 'figure', target, bars: 0, rate, adopted: 0, seen: 0 };
    }
    if (r < 0.9) return { type: 'tempo', target: -0.03, bars: 0, startP: this.P, seen: 0 };
    const lvl = this.levelEMA();
    return { type: 'intensity', target: lvl !== null && lvl > 0.6 ? 0.7 : 1.35, bars: 0, startLevel: lvl, seen: 0 };
  }

  plankProposal () {
    const np = this.params.numPlanks, ph = this.plankPhrases.slice(-12);
    if (np < 2 || ph.length < 6) return null;
    const share = (k) => ph.filter(x => x.includes(k)).length / ph.length;   // phrases that use plank k
    const opts = Array.from({ length: Math.min(np, 6) }, (_, k) => k).filter(k => share(k) < 0.25);
    if (!opts.length) return null;
    const target = opts[Math.floor(this.rng() * opts.length)];
    return { type: 'planks', target, bars: 0, rate: share(target), adopted: 0, seen: 0 };
  }

  levelEMA () {   // mean level of the last 4 human phrases
    const l = this.levels.slice(-4);
    return l.length ? l.reduce((a, b) => a + b, 0) / l.length : null;
  }

  // a human phrase arrived while a proposal is running: did the human take it?
  checkProposal (phrase) {
    const pr = this.intent.proposal;
    if (!pr || pr.bars === 0) return;
    pr.seen++;
    if (pr.type === 'figure' && phrase.n === pr.target) pr.adopted++;
    if (pr.type === 'planks' && phrase.hits.some(h => h.plank === pr.target)) pr.adopted++;
    if (pr.type === 'intensity' && phrase.level !== null) (pr.during = pr.during || []).push(phrase.level);
    if (pr.seen < (pr.type === 'tempo' ? 6 : 5)) return;
    let accepted = false;
    if (pr.type === 'figure') accepted = pr.adopted >= 1 && pr.adopted / pr.seen >= pr.rate + 0.2;
    // one stray hit on a plank is easily chance (or a bit of the machine's own sound): two phrases
    if (pr.type === 'planks') accepted = pr.adopted >= 2 && pr.adopted / pr.seen >= pr.rate + 0.2;
    if (pr.type === 'tempo') accepted = this.P < pr.startP * 0.975;
    if (pr.type === 'intensity' && pr.startLevel !== null && pr.during && pr.during.length >= 2) {
      const late = pr.during.slice(-2), m = (late[0] + late[1]) / 2;
      accepted = Math.sign(pr.target - 1) * (m - pr.startLevel) > 0.06;
    }
    this.intent.proposal = null;
    this.intent.cooldown = accepted ? 3 : 8;
    this.emit('proposal', { state: accepted ? 'accepted' : 'rejected', kind: pr.type, target: pr.target, bar: this.bar });
  }

  // The machine's own motif (D53): as a player does, it repeats a cell of two phrases of its own
  // (| | then |||, again and again) with small variations, now and then changes one of them
  // (the motif mutates) and sometimes comes back to an earlier motif. It repeats more when the
  // human repeats and less with more initiative; when it does not repeat, the decision of the
  // memory is played and takes that place of the motif. Not in base or the fixed modes.
  motifStep (d, ctx) {
    if (!this.motifOn(d) || this.bar <= 8) return d;   // not before the memory knows the human
    const m = this.motif;
    if (!m || m.ph.length < 2) {   // still building it
      if (!m) this.motif = { ph: [], pos: 0, laps: 0 };
      return Object.assign(d, { motifNew: true });
    }
    if (m.pos === 0 && this.motifs.length && this.rng() < 0.06) {   // back to an earlier motif
      const old = this.motifs.splice(Math.floor(this.rng() * this.motifs.length), 1)[0];
      if (m.laps >= 2) this.motifs.push(m);
      this.motif = old; old.pos = 0; old.laps = 0;
      return this.motifStep(d, ctx);
    }
    const cand = m.ph[m.pos], lastH = ctx[ctx.length - 1];
    const pr = this.intent.proposal;
    if (d.mode === 'propose' && pr.type === 'figure') {
      // a new figure is played twice to be heard, then it goes into the second place of the
      // motif and the first one comes back: the cell changes instead of the same figure bar
      // after bar
      if (pr.bars <= 2) return Object.assign(d, { motifSkip: true });
      if (m.pos === 0 && !(cand.n === 0 && lastH === 0)) return Object.assign(d, { n: cand.n, src: this.vary(cand), motif: 0 });
      if (m.pos === 1 && cand.n === d.n) return Object.assign(d, { src: this.vary(cand), motif: 1 });
      return Object.assign(d, { motifNew: true });
    }
    const h = this.seq.filter((x, i) => i % 2 === 0).slice(-4);   // the human's last phrases
    const hRep = h.length === 4 && ((h[3] === h[1] && h[2] === h[0]) || h[3] === h[2]);
    const pRep = Math.min(0.9, (hRep ? 0.85 : 0.65) - 0.3 * (this.params.initiative - 0.5));
    // what the memory expects here wins when it is clearly more likely than the motif's phrase
    // (the human answers the machine in a set way, or has moved on)
    const p = this.vom.predict(ctx), sure = (p[d.n] || 0) - (p[cand.n] || 0) > 0.3 || (p[cand.n] || 0) < 0.1;
    const keep = cand.n === d.n ? this.rng() < 0.92 : !sure && this.rng() < pRep;
    if (keep && !(cand.n === 0 && lastH === 0)) return Object.assign(d, { n: cand.n, copy: null, src: this.vary(cand), motif: m.pos });
    return Object.assign(d, { motifNew: true, src: null });   // it mutates: this place gets a new phrase
  }

  // when following and in proposals (a new figure takes one place of the motif)
  motifOn (d) {
    const pr = this.intent.proposal;
    return d.mode === 'follow' || (d.mode === 'propose' && !!pr);
  }

  // after realise: the phrase played takes its place in the motif
  motifPlayed (d) {
    const m = this.motif;
    if (!m || !this.motifOn(d) || d.motifSkip) return;
    const ph = d.n ? d.used : { n: 0, lead: 0, hits: [] };
    if (m.ph.length < 2) { m.ph.push(ph); m.pos = m.ph.length % 2; return; }
    if (d.motifNew) {
      if (m.laps >= 2) { this.motifs.push({ ph: m.ph.slice(), pos: 0, laps: m.laps }); if (this.motifs.length > 4) this.motifs.shift(); }
      m.ph[m.pos] = ph; m.laps = 0;
    }
    m.pos = 1 - m.pos;
    if (m.pos === 0) m.laps++;
  }

  // a small variation of a phrase: timing, dynamics and now and then a plank
  vary (src) {
    const g = src.n > 1 ? minGap(src.hits.map(h => h.dt)) : 0.1;
    const hits = src.hits.map(h => ({ dt: h.dt, lvl: Math.max(0.05, Math.min(1, h.lvl + (this.rng() - 0.5) * 0.16)), plank: h.plank }));
    for (let i = 1; i < hits.length; i++) hits[i].dt = Math.max(hits[i - 1].dt + 0.6 * g, hits[i].dt + (this.rng() - 0.5) * 0.16 * g);
    const np = this.params.numPlanks;
    if (hits.length && np > 1 && this.rng() < 0.15) {
      const x = hits[Math.floor(this.rng() * hits.length)];
      if (x.plank !== undefined && x.plank !== null) x.plank = (x.plank + 1 + Math.floor(this.rng() * (np - 1))) % np;
    }
    return { n: src.n, lead: src.lead, hits };
  }

  // turn a decision into hits: a phrase the human played with that number of hits,
  // stretched to the human's current gap and played at the human's dynamics
  realise (d) {
    const n = d.n;
    let src = d.src && d.src.n === n ? d.src : d.copy && d.copy.n === n ? d.copy : null;
    if (!src) src = this.pickRecent(this.bank[n]);
    // triples and quadruples are denser than pairs: the human's own gap for this number of
    // hits, or the pair gap scaled as players do (GAP_RATIO)
    const gap = this.gapByN[n] ?? (this.pairGap ?? Math.min(0.13, (this.P || 1) * 0.12)) * GAP_RATIO[n];
    let hits;
    if (src) {
      // the human's shape is kept: empty places inside and at the start (D42)
      const own = n > 1 ? minGap(src.hits.map(h => h.dt)) : (this.pairGap ?? gap);
      const k = d.copy ? 1 : (own > 0.005 ? gap / own : 1);
      // empty places at the start only before single hits and pairs: triples and quadruples
      // keep their empty places inside only
      const lead = n >= 3 ? 0 : (src.lead || 0) * (n > 1 ? k : 1);
      hits = src.hits.map(h => ({ dt: lead + h.dt * k, vel: h.lvl, plank: h.plank }));
    } else if (n >= 3 && this.bank[2].length) {
      // a figure the human has not played yet: built from the human's pairs (a quadruple is two
      // pairs, a triple a pair and one more hit), so it keeps their dynamics and planks and does
      // not sound like even, flat hits (D52)
      const a = this.pickRecent(this.bank[2]), b = this.pickRecent(this.bank[2]);
      const parts = n === 4 ? [...a.hits, ...b.hits] : [...a.hits, b.hits[0]];
      hits = parts.map((h, i) => ({ dt: i * gap, vel: h.lvl, plank: h.plank }));
    } else {
      hits = Array.from({ length: n }, (_, i) => ({ dt: i * gap, vel: i === 0 ? 0.75 : 0.6, plank: undefined }));
    }
    // the shape played, for the motif (D53)
    d.used = { n, lead: 0, hits: hits.map(h => ({ dt: h.dt, lvl: h.vel, plank: h.plank })) };
    // dynamics: the shape of the phrase, at the human's current level (consensus, D34)
    const lvl = this.levelEMA();
    if (lvl !== null && n > 0) {
      const mean = hits.reduce((a, h) => a + h.vel, 0) / n;
      for (const h of hits) h.vel += lvl - mean;
    }
    // a plank proposal: the new plank on the last hit (and the only one of a single hit)
    if (this.plankTarget !== null && n > 0) hits[n - 1].plank = this.plankTarget;
    // the phrase must end before the human's next phrase is due (leave 15 % of the bar)
    if (n > 1 && this.P) {
      const room = (1 - this.params.timing - this.tdOffset - 0.15) * this.P, span = hits[n - 1].dt;
      if (span > room && span > 0) { const k = Math.max(0.3, room / span); for (const h of hits) h.dt *= k; }
    }
    const np = Math.max(1, this.params.numPlanks);
    return hits.map((h, i) => ({
      dt: h.dt,
      vel: Math.max(0.05, Math.min(1, h.vel * this.velScale)),
      plank: h.plank === undefined || h.plank === null ? (i % 2 === 0 ? 0 : Math.min(1, np - 1)) : Math.min(h.plank, np - 1),
    }));
  }

  pickRecent (b) {   // a phrase of a bank, recent ones more likely
    if (!b.length) return null;
    let r = this.rng() * b.length * (b.length + 1) / 2, i = 0;
    for (; i < b.length - 1; i++) { r -= i + 1; if (r < 0) break; }
    return b[i];
  }

  // ---------------------------------------------------------------- memory files
  exportMemory () {
    return { app: 'Txalaparta', type: 'memory', version: 1, vom: this.vom.toJSON(),
      fixed: Object.fromEntries(Object.entries(this.fixed).map(([k, m]) => [k, m.toJSON()])), bank: this.bank };
  }

  importMemory (d) {
    if (!d || (d.app && d.app !== 'Txalaparta')) throw new Error('not a Txalaparta memory');
    this.vom.load(d.vom);
    for (const k in this.fixed) this.fixed[k].load(d.fixed && d.fixed[k]);
    this.bank = [0, 1, 2, 3, 4].map(i => (d.bank && d.bank[i]) ? d.bank[i].slice(-30) : []);
  }
}

// s before an answer is played (detected timeline, minus the round trip) when it is decided
const DECIDE_MARGIN = 0.03;
const ECHO_SPAN = 0.8;    // s a machine hit is followed after it should be heard
const ECHO_LOUD = 4;
const EVID_WIN = 0.15;    // s around a machine phrase where it is looked for when heard back (D54)
const MIN_RT = 0.01;      // s, the shortest possible round trip (output, air, input)      // at the matching moment, louder than this times the echo: the human's

// smallest gap between consecutive times
function minGap (ts) { let m = Infinity; for (let i = 1; i < ts.length; i++) m = Math.min(m, ts[i] - ts[i - 1]); return m; }

if (typeof module !== 'undefined') module.exports = { Engine, MODES };
else Object.assign((globalThis.Txala = globalThis.Txala || {}), { Engine, MODES });
}
