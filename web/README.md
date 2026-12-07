# Txalaparta — web version

The web version of the Interactive Txalaparta (see [`../docs/DESIGN.md`](../docs/DESIGN.md)).
Plain JavaScript, no build step and no dependencies.

- `engine/` — the interactive engine, with no audio and no UI: phrases, tempo follower,
  hutsunes, the machine's own sound and latency, memories, intention layer, sample choice,
  plank recognition (`planks.js`), calibration helpers (`calib.js`: cutting hits, WAV, ZIP),
  sessions (`session.js`), the score as a MIDI file (`midifile.js`) and a virtual player. Runs in browsers and in Node.
- `audio/` — the AudioWorklet processors: hit detector (with the hit fingerprint used to
  recognise planks) and stereo recorder.
- `app/` — the app (`index.html`): top bar, circle, score and side panel; `app.js` wires the
  audio graph to the engine, `views.js` draws, `calibrate.js` is the plank recording,
  `i18n.js` holds the translations.
- `sounds/0salazar4/` — the default sample set (`plankPZL.wav`; `index.json` lists the files);
  `sounds/0salazar4-mp3/` is the MP3 copy the web loads (`make-mp3.sh`). How to record your own
  set: [`../docs/SAMPLES.md`](../docs/SAMPLES.md).
- `test/` — the audio test page (microphone, latency, hit detector).

## Running the app

Browsers only allow the microphone on `https://` or `http://localhost`, and AudioWorklets
are not loaded from `file://`. Either serve this folder:

```bash
cd web && python3 -m http.server 8000     # then open http://localhost:8000/app/
```

or build one self-contained HTML file (scripts, worklet and samples inside), which can be
opened from disk on a desktop or uploaded anywhere:

```bash
node web/app/build-single.js txalaparta.html
```

The virtual player (side panel) plays a simulated human; with *Direct* it goes straight into
the detector, so the app can be tried without a txalaparta or a microphone.

The published app (`publish.sh`) is installable (`app/manifest.webmanifest`, icons in
`app/icons/`) and works offline once opened: `app/sw.js` keeps the page, scripts and sounds
(network first for the page, cache first for the rest; a new cache for every publication).

## Tests

```bash
node web/engine/test/engine-test.js     # engine against the virtual player in a simulated room, sessions, MIDI file
node web/test/detector-test.js          # hit detector on synthetic phrases from the real samples
node web/test/plank-test.js             # calibration cuts and plank recognition
```

`SEED_OFFSET=<n>` runs the engine tests with other random seeds.
