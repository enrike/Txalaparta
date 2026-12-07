# Decisions

Decisions taken while designing the new Interactive Txalaparta. The reasoning is in
[`DESIGN.md`](DESIGN.md). Newest at the end.

| # | Decision |
|---|----------|
| D1 | Only the Interactive Txalaparta is rewritten; the AutoTxalaparta is out of scope. |
| D2 | The many windows of the SuperCollider version become one app window (top bar, main area, side panel), following the ixi JUCE app guide. |
| D3 | When to answer: kept as in the original for now (the answer is decided at the start of the human phrase). |
| D4 | Memory is saved inside the session and can also be exported/imported on its own (to train a style and reuse it with another txalaparta or calibration). |
| D5 | Sample sets are shipped next to the app (in the release zip), not embedded in the binary. |
| D6 | Three languages: English, Spanish, Basque. |
| D7 | The machine ignores its own sound. Agreed first as "mute the input while it plays"; refined to "ignore only hits that match its own, using the measured latency". |
| D8 | MIDI in/out and score MIDI export where not complicated. |
| D9 | App name: **Txalaparta**. |
| D10 | The "percentage" answer mode (TxalaWChoose) is dropped; it was already disabled. |
| D11 | Single microphone is a requirement (phones, home users). Contact mics / one channel per plank are not assumed; at most a later research option. |
| D12 | The **web app is the main product** (works on phones without installing); the JUCE version comes later for desktop and DAWs. |
| D13 | Detection: one hit detector; phrases derived from hit gaps; predictive tempo follower; automatic latency measurement; automatic dynamics; unified plank calibration (samples + recognition). |
| D14 | Answer generation in three layers: perception (phrase features), variable-order memory, intention (follow / complement / propose, regulated by surprise, with an initiative control and proposals that are checked). Old modes (imitation, Markov 1/2/4) kept as options. |
| D15 | Roles (txakun / errena) can swap between human and machine. |
| D16 | Phrases have 1–4 hits (0 = hutsune); no grammar of named rhythms is built in. |
| D17 | Recordings of two players, if found, will be used for statistics, pre-loaded memory, tests and maybe a neural answer mode; the engine takes event streams so they can be added later. |
| D18 | Documentation for collaborators is written in English. |
| D19 | The engine works on the detector's timeline; answers are played at (planned time − measured round trip). The round trip starts from a quick measurement and is then measured from the machine's own hits (median of the first five, then small steps). |
| D20 | The tempo follower only starts when two bar intervals agree (or one is twice the other: a hutsune), and re-takes the period after two misses in a row whose intervals agree. |
| D21 | A machine phrase is compressed if needed so that it ends before the human's next phrase is due. |
| D22 | The machine's base figure (when it acts as txakun) is the human's most usual figure lately. |
| D23 | Proposals (figure, tempo, intensity) last about five bars and are judged against what the human did before (figures: adopted more often than by chance; tempo: period 2.5 % shorter; intensity: mean level moved 0.06). Initiative 0 means no proposals. |
| D24 | The tempo follower re-takes the period when three real intervals between phrase starts agree with each other but not with it. Twice the period is accepted as "a hutsune every other bar" only below 100 bars/min; faster than that it is taken as a period that is half the real one. |
| D25 | Rec WAV records stereo: microphone left, machine right (useful later for two-player event logs). |
| D26 | In the score the height of a hit is its level (0–1, relative to the player's range), as in the original. Until plank recognition exists (step 3) the machine alternates planks; planks will be shown in another way (e.g. shade). |
| D27 | Calibration records each plank in turn (about ten hits, soft to loud); the hits become the samples (up to six levels, one zone) and the examples for plank recognition. Zones are not recorded by the app (sets with zones can still be prepared by hand). |
| D28 | Plank recognition: band-energy fingerprint of the first 40 ms, level-independent, nearest neighbours with confidence. The default set does not recognise planks. |
| D29 | The recorded set is kept in the browser (IndexedDB) and exported as a ZIP folder of WAVs plus `planks.json`; sessions (step 4) will include it. |
| D30 | A session refers to its sound set by name instead of carrying the sounds (a recorded set is several MB). The default set and the set recorded in the browser are found by name; a folder set must be loaded again. This replaces the plan in D29. |
| D31 | Sessions hold the musical and detection settings, the memory and the sound set; settings of the computer (microphone, round trip, volume, MIDI ports) and Listen/Answer are left out. *new session* = default settings + empty memory, keeping the sounds; *reset to default* = settings only. |
| D32 | MIDI in replaces the microphone (pads); note 36 = first plank. MIDI out and the score export use the same mapping: human on channel 1, machine on channel 2, note 36 + plank. |
| D33 | The score export is a MIDI file at 120 beats/min (real seconds), as in the old version, with markers for phrases and hutsunes. |
| D34 | Following *Digitizing the Txalaparta* (Hurtado, Magnusson and Rekalde 2019, rule 10: players seek consensus on tempo, gap and dynamics and diverge in the number of strokes and the planks), the machine plays at the human's current level (the shape of the phrase is kept) and most of its proposals are figures or planks (about 80 %); tempo and intensity proposals are rare. A plank proposal puts a plank the human hardly uses on the last hit; it counts as taken up after two phrases that use it. The human's dynamic range is measured over the last 400 hits, so a slow crescendo is followed. |
| D35 | Two rests in a row mean the end (rule 4 of the same article): if the machine rests and the human rests right after it, the machine stops and waits for a new start. The machine never rests right after a human rest (in any mode). The long-term structure (start, speed up, plateau, abrupt end; rule 11) and repetition with small variations (rule 9) are not built in: not every player follows them. |
| D36 | The JUCE version (step 5) is on hold: the web app works on phones and desktops without installing anything, and a plugin for DAWs is not needed to play with a txalaparta. It may be taken up later. |
| D37 | From an analysis of txalaparta videos (timing measured from their audio): triples and quadruples are played in about the time of a pair (tukutun 0/79/156 ms, takataka 0/67/131/198 ms, pairs 130 ms). The engine keeps the human's gap for each number of hits; when it has not heard a figure yet it scales the pair gap (×0.6 for 3 hits, ×0.5 for 4). Before, a triple was stretched to the pair gap and lasted twice as long as a real one. |
| D38 | Until the tempo is known, hits less than 0.45 s apart (was 0.25 s) belong to one phrase. In lauko the two hits of a turn are a quarter of the bar apart (about 0.32 s): with 0.25 s every turn was split in two, the tempo locked at half the bar and never recovered. Once the tempo is known the limit is 0.35 of the bar, as before. |
| D39 | The virtual player has the rhythms of the videos as styles: txakun, hutsune (empty turns in a repeating cell, as played in the video: not every other bar), ttan (the single hit falls on the place of the second hit of a pair), tukutun, takataka (how often the figure comes, from the videos) and lauko (two hits a quarter of the bar apart). Not covered: papua (the hit at each change of turn is shared by both players) and vals (turns of one and two beats): the engine answers half a bar after the human and its turns are one phrase each. |
| D40 | The end of the piece is the human resting, the machine answering and the human resting again (two human rests in a row). This replaces the rule of D35 (machine rest, then human rest): in hutsune rhythms one player leaves turns empty in phrases while the other keeps playing, so the machine learned to rest and then stopped the piece. The machine still never rests right after a human rest. The virtual player never rests twice in a row by chance. |
| D41 | Phrases keep the limit of 0–4 hits. Some players play free numbers of hits, and fills of 5–6 hits appear in the videos, but the usual playing is 0–4. |
| D42 | Figures with empty places (`|x||`, `x||`, `x|`...): some players leave out a hit of a figure. A phrase is still counted by its sounding hits (0–4) and the memory keeps those numbers, but its shape travels with it: the gap of a phrase is its smallest gap (an empty place inside makes a double one), and empty places at the start are measured from the expected start of the turn (first hit later than 0.38 of the pair gap and earlier than 0.3 of the bar). The tempo follows the start of the turn, not the late first hit, and the machine plays the shapes back when it reuses the human's phrases. Not two in a row: a lead hides the timing error from the tempo follower, and a slightly fast tempo would make every phrase look later and later. Symbols for each shape (more faithful, but 15–20 symbols for the memory to learn) are left for later. |
| D43 | Hutsune detection is always on; the *Detect hutsunes* switch is gone. It was there because detection was hard to get right in the old version; here the tempo follower predicts the next start and the simulations find hutsunes reliably (no false ones with a steady player). The end of the piece (D40) depends on it. The engine keeps the `hutsune` setting for tests and old session files. If false hutsunes show up with a real txalaparta, the detection is to be fixed, not the switch brought back. |
