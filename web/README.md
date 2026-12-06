# Txalaparta — web version

The web version of the Interactive Txalaparta (see [`../docs/DESIGN.md`](../docs/DESIGN.md)).
Plain JavaScript, no build step and no dependencies.

- `engine/` — the interactive engine, with no audio and no UI: phrases, tempo follower,
  hutsunes, the machine's own sound and latency, memories, intention layer, sample choice,
  and a virtual player. Runs in browsers and in Node.
- `test/` — the audio test page (microphone, latency, hit detector in an AudioWorklet).

## Tests

```bash
node web/engine/test/engine-test.js     # engine against the virtual player in a simulated room
node web/test/detector-test.js          # hit detector on synthetic phrases from the real samples
```

`SEED_OFFSET=<n>` runs the engine tests with other random seeds.
