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
