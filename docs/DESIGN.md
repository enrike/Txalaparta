# Interactive Txalaparta — new version: analysis and design

Status: design agreed; steps 1 (engine with tests), 2 (playable web app, `web/app/`) and 3 (calibration and plank recognition) done (December 2026). Decisions are logged in
[`DECISIONS.md`](DECISIONS.md). Comments and collaboration are welcome.

## 1. What this is

The **Interactive Txalaparta** listens through a single microphone to one person playing the
[txalaparta](https://en.wikipedia.org/wiki/Txalaparta) and plays the second player's part,
learning from what it hears. It was written in SuperCollider as part of Enrike Hurtado's
doctoral research (`interactive_txalaparta/` in this repository). This document describes a new
version:

- a **web app** (desktop and phone browsers, nothing to install), which is the main product;
- later a **native app / plugin** built with JUCE, following the
  [ixi audio JUCE app guide](https://github.com/enrike/ixi-juce-guide).

The AutoTxalaparta (the generative program that plays both parts) is out of scope.

Txalaparta vocabulary used below: a **bar** (*buelta*, "compass" in the old code) is one phrase of
each player; a **phrase** (group) is 0–4 hits by one player; **hutsune** is an empty phrase (0
hits); **txakun** keeps the base pattern, **errena** improvises over it.

## 2. How the SuperCollider version works

Two analysers run on the microphone at the same time:

- **Group detection** (`TxalaSilenceDetection`): high-pass 180 Hz → compander → `DetectSilence`.
  Signal start = phrase start, `falltime` of silence = phrase end. Each phrase start counts a bar
  and updates the tempo (`TempoCalculator`: mean of the last 2 bar intervals).
- **Hit detection** (`TxalaOnsetDetection`): `Onsets` (rcomplex) on an FFT; 40 ms after each onset
  it stores the amplitude (`WAmp`) and a 12-bin `Chromagram`. The plank is the calibrated plank
  with the nearest chroma (L1). Phrases longer than 4 hits are truncated.

When a phrase ends it is stored in a **pattern bank** (by number of hits). The answer's number of
hits comes from the **answer mode**: *imitation*, or a Markov chain of order 1, 2 or 4 over the
alternating sequence of phrase sizes (human, machine, human…), values 0–4. A phrase with that
number of hits is taken at random from the bank, stretched to the player's mean gap between hits,
scaled to the player's mean amplitude, and played half a bar (`timedivision` = 50 %) after the
start of the human phrase, minus a latency correction. Each hit picks a plank zone at random
(weighted) and a sample in that zone according to amplitude. Samples are files
`plankPZA.wav` (plank, zone, amplitude index).

Other windows: rhythmic calibration (6 sliders + presets), chroma calibration (one hit per
plank), plank set recorder (10 s per zone, cut into WAVs), score (timeline, red = human, blue =
machine, MIDI export), circle animation. Hutsune: if no phrase starts within 1.45 beats, the
machine answers a "0".

### Problems found in the old code

| # | Problem |
|---|---------|
| 1 | The machine hears itself through the speakers; self-cancellation code is commented out. |
| 2 | With `answerpriority=false` (fixed; its button is commented out) the answer is computed at the *start* of the human phrase from the *previous* phrase. Kept at first (D3); now the answer follows the phrase of the same bar when there is time (D44). |
| 3 | `playhit` picks a zone among the non-empty ones but indexes the unfiltered list: wrong/empty zone when there are gaps. |
| 4 | A detected plank with no samples (e.g. plank 4 with a 3-plank set) fails. |
| 5 | `matchplank` skips empty calibration slots, so plank indices shift. |
| 6 | Volume 0–50 is multiplied by the input amplitude and clipped to 1: it mixes sample choice and loudness. |
| 7 | The circle animation uses `~tempo` (never updated, 120) instead of `~bpm`. |
| 8 | Synth argument names do not match (`\checktime` vs `checkrate`, `\threshold` vs `thresh`): never applied. |
| 9 | The tempo average starts with zeros; the long-silence reset is commented out: tempo goes wild after a pause. |
| 10 | Only the active Markov chain learns; the bank learns even with "learn" off and grows without limit. |
| 11 | Only one hutsune in a row can be detected. |
| 12 | The plank set recorder pairs onsets and silences by index (can misalign). |
| 13 | OSC is sent to sclang itself (loopback): no effect. |
| 14 | A hit used for chroma calibration is also added to the phrase as plank 0. |

The Markov chains are consistent, though: order *k* over the alternating sequence, learning
"after this context the human played X" and predicting "after this context (ending with the
human's phrase) the machine plays Y". The 0→0 case is forced to 2.

## 3. New design

### 3.1 Audio input and detection

- **One microphone only.** Contact mics or multichannel interfaces are not assumed: the app must
  work with a phone's built-in microphone.
- **Single hit detector** (AudioWorklet in the web version, audio thread in JUCE): spectral flux
  of log-compressed magnitudes (FFT 1024, hop 128), adaptive threshold, then the exact attack
  sample is found in the waveform. Amplitude = peak over 40 ms after the attack.
- **Phrases are derived from the hits** (gap between hits larger than a tempo-relative threshold),
  replacing the separate silence detector and its three hard-to-tune parameters.
- **Predictive tempo follower** (an oscillator that predicts the next phrase start and corrects
  itself) for hutsune detection ("the phrase should have started X ms ago") and empty first
  places; it does not go wild after a pause. The answer itself is placed as in the original
  version: half of the mean of the last two real intervals after the human phrase start (D55),
  so it follows a player who slows down or speeds up from the next bar.
- **The machine recognises its own sound**: it knows what it played and when, so hits that match
  its own (plus the measured latency) are ignored, instead of muting the input. The round-trip
  latency is corrected while playing from whole machine phrases heard back with their own gaps
  (D54), never from single hits, so with headphones a human hit close to a machine hit does not
  move it. It also learns how loud its own hits reach the microphone, so hits quieter than its
  expected echo while its sound rings are ignored too (D45: phone speakers next to the
  microphone). When its last phrases are not heard back (headphones), it ignores nothing. Only
  the measured latency is saved; what is learnt while playing lasts for the session.
- **Unified calibration**: recording hits of each plank produces both the sample set and the
  examples used to recognise planks (several examples per plank, spectral features instead of
  chroma, nearest neighbour with a confidence value).
- **Automatic dynamics**: the player's range of intensities is learnt during the session and
  mapped to 0–1, so no volume/sensitivity tuning.

### 3.2 Answer generation

The old system has no *intention*: novelty only comes from chance, and only the number of hits
is modelled. The new one has three layers:

1. **Perception** — each phrase becomes a feature vector: number of hits (0–4), position in the
   bar, gaps between hits, planks, accent position, intensity, tempo.
2. **Memory** — a variable-order model over whole phrases (Factor Oracle / Continuator style):
   it uses the longest context it has seen and falls back to shorter ones, learns the player's
   style and recombines it. It starts from a neutral base (mostly 2-hit phrases) so it can play
   before learning anything.
3. **Intention** — modes *follow / complement / propose*:
   - **Novelty regulated by surprise**: the machine measures how predictable the player is (with
     its own memory). When the player has been stable for a while it raises its own variation and
     proposes; when the player surprises, it lowers it and follows. An **initiative** control
     (0 = only follows, 1 = leads) moves that balance.
   - **Propose and check**: a proposal changes one feature (e.g. a 3-hit phrase, playing earlier,
     other planks, louder). If the player adopts it (their features move towards it), the machine
     insists and consolidates; if not, it goes back to following.
   - **Proposals in time**: the machine can play a few ms early each bar (proposing to speed up)
     and see whether the player follows.
   - **Roles can swap**: a stable player is the *txakun* and the machine becomes *errena*
     (varies, proposes); a player who improvises makes the machine take the *txakun* role and
     keep the base. Roles emerge from the surprise measure, biased by the initiative control.
   - The app **shows what the machine is doing** (following / proposing, accepted / rejected,
     txakun / errena), which matters for research use.

The old answer modes (imitation, Markov order 1/2/4) are kept as options for comparison.
The "percentage" mode (`TxalaWChoose`, disabled in the old menu) is dropped.

**Rules from the literature.** *Digitizing the Txalaparta* (Hurtado, Magnusson and Rekalde,
Computer Music Journal 43:2/3, 2019) lists the tacit rules of improvised txalaparta. Two of them
are built into the engine: players look for consensus on tempo, gap and dynamics and diverge in
the number of strokes and the planks, so the machine follows the human's tempo and dynamics and
proposes mostly figures and planks (D34); and two rests in a row of the human (with the machine's answer in between) end the piece (D35, D40). The same
article found that players thought the old Interactive Txalaparta was "too docile": it followed
the human too closely, which is what the intention layer (proposals, roles, initiative) is for.

### 3.3 Data from real players (future)

Hours of recordings of **two players** existed from the research and may be found again. The
engine is designed so they can be used later without changes to its structure:

- the engine consumes a stream of hit events (time, amplitude, plank, player), so recordings can
  be turned offline into event logs and fed to it;
- **statistics** of how one player answers the other (who proposes, when a proposal is accepted,
  how tempo builds up) to tune the intention layer from data;
- **pre-loading the memory** so the machine starts "knowing how to play" (memory files can be
  imported);
- **tests**: feed one player to the system and compare its answers with the real second player;
- later, with enough material, training a small **neural model** as another answer mode.

Separate microphones per player are ideal; a mixed recording can probably be split by the
alternation of phrases.

### 3.4 App structure (one window instead of many)

- Top bar: Txalaparta + version, Answer, Reset, Screen on, input/output meters, Vol, Rec WAV, language, Help.
- Main area: status (bars, tempo, hits, HIT / PHRASE / HUTSUNE lights, what the machine is
  doing) with a small circle, and the score, which takes most of the space, also on phones
  (hit height = level, input audio behind; zoom, groups and audio on/off, MIDI export).
- Side panel (cards): ANSWER (mode, initiative, timing, latency, hutsune), MEMORY (learn, clear,
  export/import), PLANKS (sample set; record/calibrate), INPUT (device, detection settings,
  detector view), SETTINGS (sessions).
- **Sessions** (JSON, as in the ixi guide) replace the four preset types of the old version
  (listen, chroma, matrix, sample set); the memory is saved in the session and can also be
  exported/imported on its own.
- Languages: English, Spanish, Basque. MIDI in (pads instead of the microphone) and MIDI out (the
  machine's hits as notes) if not complicated.
- A **virtual player** (synthetic phrases with the real samples) for trying the app without a
  txalaparta and for automated tests; it can be set to follow or ignore the machine's proposals.

### 3.5 Engine (step 1)

`web/engine/` holds the engine with no audio and no UI. Tests play it against the virtual
player in a simulated room: the machine's sound comes back through the "microphone" after the
real round trip, and the engine starts with a 30 ms wrong latency. With ten random seeds:
the human phrases and their number of hits are recognised (own sound ignored), the round trip
converges to within 0.5 ms, answers land half a bar after the human phrase (median error about
2 ms), hutsunes are found without false ones, tempo follows accelerations, the memory learns a
player's way of answering, a following player accepts about 70 % of the proposals and a
stubborn one about 10 %, and roles swap as described (txakun with an improvising player,
errena with a steady one).

### 3.6 Web app (step 2)

`web/app/` is the playable app with the layout of 3.4, in English, Spanish and Basque (sessions, MIDI and score
export come in step 4). The detector stamps hits with the AudioContext clock, which is the engine's
detected timeline; samples are started so that their attack, not their first sample, falls at
the planned time. The engine is ticked 60 ms behind the clock, the time the detector needs to
report a hit. The recorder writes a 24-bit stereo WAV with the microphone on the left and the
machine on the right, so takes can later be turned into event logs for both players. The
memory is kept in the browser (localStorage) and can be exported and imported.

Trying it against the virtual player showed that a wrong starting tempo could keep itself
alive through false hutsunes (each one moves the prediction a whole bar). The tempo follower
now also re-takes the period when three real intervals in a row agree with each other but not
with it (D24).

### 3.7 Calibration and plank recognition (step 3)

**Record my txalaparta** (PLANKS card; a floating panel, a bottom sheet on phones, so the circle and the score stay in sight) records each plank in turn: the player hits it about
ten times, soft to loud, and the take stops by itself after 12 hits. The detector records the
raw input with the frame of its first sample, so each detected hit is cut out of the
recording (from 3 ms before the attack until it has decayed by 45 dB or the next hit comes,
30 ms fade-out, normalised to −1 dB). Up to six hits per plank, spread from the softest to the
loudest, become its levels (`plankP0L`).

Every hit the detector reports carries a **fingerprint**: log energy in 36 log-spaced bands
(120 Hz–8 kHz) over the first ~40 ms after the attack, minus its mean, so it does not depend on
loudness (`HitFeatures`, in the worklet). The calibration hits are the examples of a
nearest-neighbour classifier (`engine/planks.js`, k = 3, with a confidence value); while
playing, each hit is given the nearest plank. The engine already keeps planks in its phrases,
so the machine answers with the planks the human uses, and the score shows one shade per
plank.

Offline test (`web/test/plank-test.js`, real samples, simulated calibration of 8 hits per
plank, then phrases on any plank, zone and level): 90–96 % of hits right with 3 planks
(89–93 % with noise and reverb), 93–96 % with 6 planks; hits with a confidence above 0.2
(50–90 % of them) are right 99–100 % of the time. In the browser, three planks recorded from
the default samples played into the detector: 12 test hits out of 12 right.

The recorded set is kept in the browser (IndexedDB) and can be downloaded as a ZIP: one
folder with the WAV files and `planks.json` (the examples). Loading a folder uses its
`planks.json`, or otherwise the samples themselves as examples. The default set has no plank
recognition (it is not the player's txalaparta).

### 3.8 Sessions, MIDI and score export (step 4)

**Sessions** follow the ixi guide (§5): a JSON file (`"app": "Txalaparta"`, `"type": "session"`,
a version) with the settings of the ANSWER, MEMORY, INPUT detection, VIRTUAL PLAYER and score
controls, the memory, and the name of the sound set (`engine/session.js`). Settings that belong
to the computer (microphone, round trip, volume, MIDI ports, screen on) and the Answer switch are
not saved, so switching sessions never starts or stops anything. The SETTINGS card has the
guide's layout: session list, `×`, Save, Import, *new session* (default settings and empty
memory, keeps the sounds) and *reset to default* (settings only); both need two clicks.
Picking the selected session again reloads it. A web page cannot open a file again by its path,
so the list keeps the content of each session (in localStorage). The sound set is found by
name: the default set and the set recorded in this browser are loaded at once; a set from a
folder is reported missing and has to be loaded again with *Load folder…*. Files of other
apps, and memory files, are refused when importing.

**MIDI** (Web MIDI; Chrome, Edge, Firefox on desktop; not on iOS) is enabled from its card,
as the browser asks for permission. *MIDI in* takes pads instead of the microphone: note 36 =
plank 0 upwards, velocity as level. The microphone is closed, as with the direct virtual
player. Pad times are moved to the AudioContext clock at the moment the sound reaches the
speaker (`getOutputTimestamp`), so pads and the machine's sound share one timeline and no
round trip is needed. *MIDI out* sends the hits as notes (100 ms long), human on channel 1 and
machine on channel 2, timestamped so that each machine note sounds when its sample is heard.

**Score export** (`⤓ MIDI` in the score bar) writes a Standard MIDI File as the old *save
MIDI* did (`engine/midifile.js`): 120 beats/min so that times stay in real seconds, one track
per player (human on channel 1, machine on channel 2), note 36 + plank, velocity from the hit's
level, markers for phrase starts (bar number) and hutsunes. It holds everything since the app
started or since *Reset*.

### 3.9 Plan

1. Engine without UI, with tests against the virtual player.
2. Playable web app (top bar, circle, score, panel) with the `0salazar4` set and the virtual
   player.
3. Unified calibration (record plank hits → samples + plank recognition).
4. Sessions, three languages, help, MIDI, score export.
5. JUCE version (desktop standalone + VST3/AU/LV2): **on hold** (D36). The web app may be all
   that is needed.

## 4. Feasibility test results (web/test)

A test page (`web/test/`) checks the microphone, measures round-trip latency and tries the hit
detector, both in the browser and offline (`node web/test/detector-test.js`).

- Offline, synthetic one-player phrases from the real samples with noise and room reverb,
  60–120 bars/min: 98–100 % of hits detected, almost no false detections, 95 % of hits within
  9 ms.
- Desktop (Linux, Chrome): voice processing off; round trip 135 ms, deviation 0.0 ms over 8 hits.
- Phone (Android, Firefox): voice processing off; round trip 109.5 ms, deviation 0.0 ms; the
  virtual player (phone speaker → phone microphone) is detected correctly.

Conclusion: latency is high but completely stable, so it can be compensated; the machine plans
its answer half a bar ahead, which leaves enough margin even at fast tempos.
