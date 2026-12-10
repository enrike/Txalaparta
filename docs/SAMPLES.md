# Recording your own txalaparta sounds

*(Versión en castellano: [SAMPLES.es.md](SAMPLES.es.md) · Euskarazko bertsioa: [SAMPLES.eu.md](SAMPLES.eu.md))*

The machine plays recorded hits of a real txalaparta. The app comes with one set
(`0salazar4`), but it sounds much better with your own txalaparta.

The easy way is **Record my txalaparta…** (under the circle) in the app: hit each plank about ten
times, soft to loud, and the app cuts the hits, uses them and learns to recognise your planks.
**Download (.zip)** saves that set as a folder you can load again or edit.

This guide is for preparing a set by hand (for example with several zones per plank, or
from better recordings) and loading it with **PLANKS → Load folder…**.

## What a set is

One folder with one file per hit, named `plankPZL.wav`:

| Digit | Meaning | Values |
|---|---|---|
| **P** | plank | 0–9, in the order you like (e.g. 0 = lowest or the one nearest to you), but always the same |
| **Z** | zone (where along the plank the hit falls) | 0–4, from the end of the plank towards the centre |
| **L** | level, from the softest hit to the loudest | 0–9 |

Examples: `plank000.wav` is plank 0, zone 0, softest hit; `plank213.wav` is plank 2, zone 1,
fourth level.

- You do not need every zone or every level. One zone per plank is enough; 3 to 5 levels per
  zone sound good. Gaps are fine: if a zone has levels 0, 1 and 3, they are used as soft,
  medium and loud.
- With 1 zone every hit uses it; with 2 zones both are used equally; with 3 zones the middle
  one (Z = 1) is used most (65 %); with 4 or 5 zones the middle ones are used most.
- If the machine wants a plank that has no sounds, it uses the nearest plank that has them.
- Other formats work too (`.mp3`, `.ogg`, `.flac`, `.opus`, `.m4a`, `.aac`). If the same hit
  is in two formats, the WAV is used.
- Sets made with the SuperCollider version (its "plank set recorder") use the same names and
  load as they are.
- A `planks.json` in the folder (written by *Download (.zip)*) holds the examples for plank
  recognition. Without it, the samples themselves are used as examples.

## How the app uses the files

For each hit the machine picks a zone (with the weights above) and the level that matches
the hit's intensity, then plays it with a volume that follows the intensity as well. So:

- the **level** files give the *timbre* of soft and loud hits (a soft hit is not just a
  quieter loud hit);
- the **volume** comes from the app. Normalise every file (peak at about −1 dB), as the
  SuperCollider recorder did. If you prefer to keep the natural differences, normalise the
  whole set together instead, never file by file in different amounts.

## Recording

- **Room and microphone**: a quiet room with little echo, the microphone 30–60 cm from the
  plank. A phone works; a better microphone is better. Turn off any noise suppression or
  automatic gain if your recorder has them.
- **Sticks**: the *makilak* you play with.
- **Format**: mono, 44.1 or 48 kHz, 16 or 24 bit WAV. If you record in stereo, mix to mono.
- **Per zone**: hit the same spot several times from very soft to very loud, letting each hit
  ring out completely before the next one (about 1–2 s between hits). Record a few more hits
  than you need and keep the cleanest ones.
- Keep the gain the same for the whole set and make sure the loudest hits do not clip.

## Cutting the hits

Any audio editor will do.

1. Open the recording of one zone.
2. For each hit, select from **a few milliseconds before the attack** (2–5 ms; do not cut the
   attack itself) to the point where the sound has died out (usually 0.3–1 s).
3. Add a short fade-out (20–50 ms) at the end so it does not click. Do **not** fade in.
4. Normalise to −1 dB.
5. Export as WAV with the right name. (Many editors can detect the hits, mark them and export
   each one as a separate file in one go; rename the files afterwards.)

Silence before the attack is not a problem for the timing (the app finds the attack and
schedules it), but it wastes space; long tails make the machine's phrases blur.

## Loading and checking

1. Put all the files in one folder (subfolders are read too).
2. In the app: **PLANKS → Load folder…** and choose the folder. The card shows the number of
   planks and sounds found.
3. Start the virtual player or play: the machine now answers with your sounds.

A set loaded from a folder is not kept when the page is reloaded yet (a set recorded in the app is); sessions (step 4) will remember it.

## Smaller files for the web

For a set that is going to be downloaded (e.g. a default set on the web site), make an MP3
copy, about a quarter of the size, and keep the WAVs as the master copy:

```bash
cd web/sounds && sh make-mp3.sh mysetname     # → mysetname-mp3/ with index.json
```
