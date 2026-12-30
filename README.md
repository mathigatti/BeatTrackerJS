# BeatTrackerJS

Live music perception that runs **entirely in the browser**: it listens to audio
while it plays and tells you the beat, the position in the bar, how hard each hit
was accented, and when the music breaks down and drops — and a little robot
dances to it.

No backend, no WASM, no dependencies. [madmom](https://github.com/CPJKU/madmom)'s
neural model is ported to plain JavaScript and produces **exactly the same beats
as the original**, down to float32 rounding noise.

**▶ [Try it](https://dance.labsensacional.com)** — hit "Listen to input" (microphone
or system monitor) or "Tab audio" to pick up whatever is playing in another tab.

---

## Use it

It is written as an npm package, but **not published yet**: for now install it
from GitHub.

```bash
npm install github:mathigatti/BeatTrackerJS
```

```js
import { createListener } from "beattrackerjs";

button.onclick = async () => {
  const music = await createListener();
  music.on("beat", ({ inBar, accent, bpm }) => light.flash(accent));
  music.on("breakdown", ({ active }) => light.dim(active));
  music.on("drop", ({ intensity, confidence }) => {
    if (confidence > 0.5) light.explode(intensity);
  });

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  await music.listen(stream, { mic: true });   // or any AudioNode, without `mic`
};
```

| Event | Payload |
|---|---|
| `beat`, `downbeat` | `time`, `index`, `inBar` (1 is the downbeat), `accent` 0-1, `bpm`, `confidence`, `predicted`, `late` |
| `energy` | `time`, `bass`, `treble` in dBFS, once per finished beat |
| `breakdown` | `active`, `time`, and `duration` when it ends |
| `drop` | `time`, `intensity` 0-1, `confidence` 0-1, `rule` |
| `meter`, `bar`, `silence` | changes of meter, of where the "1" is, of the silence gate |

Outside the browser, `MusicListener` takes 44.1 kHz mono samples with `push()` and
emits the same events; the downbeat model is not wired up there. Types are in
[web/src/index.d.ts](web/src/index.d.ts).

## What it does

- **Tempo and phase** from madmom's online tracker (BLSTM + HMM), 1.9 ms per
  10 ms hop: 19% of a core.
- **Automatic meter** among 3, 4 and 6, or pinned by hand from 2 to 6. It is
  built to survive a playlist: the meter is re-decided as tracks change instead
  of latching onto the first one it saw.
- **Position inside the bar**, with the 1 located by the downbeat model.
- **Per-hit accent**: each beat lights up in proportion to the energy that
  actually sounded there, so the accent pattern becomes visible.
- **A dancing robot** with twelve moves, or auto-rotation every 4 bars. A move
  separates its *look* from its *timing*, so the same step runs at half time, on
  the beat or on eighths — the arms can be on eighths while the hips follow the
  bar, which is what makes the meter readable at a glance. Some moves are
  continuous instead of stepped: the hips roll across a whole bar, or the body
  walks away for one bar and back the next.
- **Breakdowns and drops** from the bass of each beat, using only the past. A drop
  is announced about a second after it starts, once its second beat is over. See
  [how well it works](#drops-how-well-it-works).
- **Silence gate**, so it does not invent a tempo when there is no music.

## How it works

```
audio ─▶ AudioWorklet ─▶ features ─▶ 8x LSTM ensemble ─▶ HMM ─▶ beats
   │      (441 hops)     (FFT +       (with peepholes)  (forward)   │
   │                      filterbank                                ▼
   │                      + log + diff)                          grid
   │                                                       (tempo, meter)
   └─▶ rolling 6 s window ─▶ bidirectional BLSTM ─▶ phase vote ─▶ the "1"
             (in a Web Worker)     (downbeat model)
```

The beat tracker is causal and runs in real time. The downbeat model is
bidirectional — it cannot run in streaming — so it lives in a Web Worker over a
6 s window, and every beat votes for its position in the bar.

## Run locally

```bash
python3 serve.py 8090      # serves web/, no caching
```

It has to be over HTTP: ES modules and `AudioWorklet` do not work from `file://`.
In production HTTPS is required (the microphone demands it); Netlify handles that
for you.

## Tests

```bash
npm test                   # parity against madmom, stage by stage
node test/silence.mjs      # the gate: noise vs music
node test/gapfill.mjs      # filling in skipped beats
node test/meter.mjs a.f32  # meter on songs of known meter
node test/playlist.mjs a.f32   # meter recovery when the track changes
node test/dance.mjs        # dance subdivisions, without a browser
node test/listener.mjs     # events end to end, on synthetic audio
node test/drops.mjs dir/   # drops against hand-marked songs (bring your audio)
```

The parity tests need fixtures that are not versioned (~11 MB). Regenerate them
with the exporters:

```bash
AUDIO_E2E=/path/to/a/song.mp3 python tools/export_madmom.py
python tools/export_downbeats.py 3
```

That needs `madmom==0.16.1` in Python (see
[docs/MIGRATION.md](docs/MIGRATION.md#7-how-to-regenerate)).

## Deploy

Static site, no build. `netlify.toml` already sets `publish = "web"`.

```bash
netlify deploy --prod
```

Or connect the repo from the Netlify dashboard: it picks up `netlify.toml` and
there is nothing to configure.

## Drops: how well it works

Good enough for lights, not for anything that must not misfire. On 17 songs, at
`confidence >= 0.5`:

| | |
|---|---|
| drops found | 22 of 43 |
| false alarms, in the 12 songs marked in full | 5 |

- **What it finds**: bass that disappears and comes back, as in most EDM.
- **What it misses**: rock (every drop of Thunderstruck and Seven Nation Army), drops in the first seconds of a song, and a second drop within 8
  bars of the last one.
- **Read these numbers with care**: 9 of the songs were marked in full only by an
  audio language model, and the rules were chosen on these same songs. Leaving
  out the song being judged, the gain over the previous rules is much smaller
  (F1 0.53 to 0.56).
- **It needs to know how loud the source gets.** With a line input or tab audio it
  assumes mastered music at full volume; if yours plays lower, pass
  `expectedBass` in dBFS. With a microphone that is unknown, so a long build-up
  can look like several drops until the session has heard something loud.

The marks are in [test/drops_reference.json](test/drops_reference.json); the audio
is not included.
## Read more

- **[docs/MIGRATION.md](docs/MIGRATION.md)** — how madmom was ported to
  JavaScript: what was exported as data instead of translated, how it was
  verified stage by stage, and the three times the test failed while being right.
- **[docs/EXPERIMENTS.md](docs/EXPERIMENTS.md)** — which other trackers were
  tried before settling on madmom (BeatNet, BeatNet+, BEAST, a classic tracker
  with no ML), what metrics they were compared with, and what came out.

## Layout

```
web/                 what gets published
├── index.html, app.js, styles.css
├── worklet.js       collects 441-sample hops
├── downbeat-worker.js
├── src/             the package: listener, drops, and the port of madmom
└── public/models/   exported weights (2.7 MB)
tools/               exporters from madmom (Python)
test/                parity and behaviour (Node)
docs/                the two long documents
serve.py             development server with caching disabled
```

## References

**Beat tracking models**

- [madmom](https://github.com/CPJKU/madmom) ([paper](https://arxiv.org/abs/1605.07008)):
  the library whose beat and downbeat models are ported here.
- [BeatNet](https://github.com/mjhydri/BeatNet)
  ([paper](https://arxiv.org/abs/2108.03576)) and
  [BeatNet+](https://github.com/mjhydri/BeatNet-Plus): online beat, downbeat and
  meter tracking with a CRNN and particle filtering.
- [BEAST](https://arxiv.org/abs/2312.17156): online beat and downbeat tracking
  with a streaming transformer.
- [Beat This!](https://github.com/CPJKU/beat_this)
  ([paper](https://arxiv.org/abs/2407.21658)): beat tracking without DBN
  postprocessing. It looks at the whole context, so it does not run live.

**Related software**

- [@jgorset/beatnet](https://github.com/jgorset/beatnet): BeatNet in the browser
  as an npm package. It analyzes complete recordings.
- [Toaster](https://github.com/StopBanning/toaster): a visualizer that detects
  drums, tempo, bass, chords and drops live, and writes them as Strudel code.
- [BTrack](https://github.com/adamstark/BTrack): a real-time beat tracker in C++.
- [Essentia.js](https://mtg.github.io/essentia.js/): general music analysis in the
  browser, through WebAssembly.
- [ADTOF](https://github.com/MZehren/ADTOF): automatic drum transcription.

**Pulse and expectation**

- [PIPPET](https://github.com/joncannon/PIPPET)
  ([Python version](https://github.com/Kappers/pyPIPPET)): infers phase and tempo
  from event times, with their uncertainty.
- [THT](https://github.com/m2march/tht), from
  [From beat tracking to beat expectation](https://pubmed.ncbi.nlm.nih.gov/33206697/):
  tactus inference and how clear the pulse is over time.
- [Pulse clarity metrics developed from a deep learning beat tracking model](https://archives.ismir.net/ismir2021/paper/000065.pdf)
  (ISMIR 2021).

## Credits

The beat and downbeat models are [madmom](https://github.com/CPJKU/madmom)'s
(Böck et al.); this repo ports them.

Three licenses apply, spelled out in [LICENSE](LICENSE): this code is MIT, what is
ported from madmom is BSD 2-Clause, and **the model weights are CC BY-NC-SA 4.0,
so not for commercial use**.
