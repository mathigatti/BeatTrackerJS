# BeatTrackerJS

Detect beats, bars, breakdowns and drops in live audio, in the browser. No backend, no WASM, no dependencies.

**[Try it](https://dance.labsensacional.com)** with your microphone or the audio of another tab: a little robot dances to whatever is playing.

## Demo

[![Watch the demo](docs/demo.png)](https://youtu.be/ti0fGCJxhLQ)

## Hello world

```sh
npm install beattrackerjs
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

All the fields are in the [types](web/src/index.d.ts). Outside the browser, feed 44.1 kHz mono samples to `MusicListener` with `push()`; it emits the same events, but does not locate the "1" of the bar.

To run the demo on your computer: `python3 serve.py 8090`, then open `localhost:8090`.

## How it works

- **Beats:** [madmom](https://github.com/CPJKU/madmom)'s online neural model, ported to plain JavaScript. It gives the same beats as the original and uses about 19% of a CPU core.
- **Bars:** a second madmom model finds the "1" from the last 6 seconds. The meter is chosen among 3, 4 and 6, or you can pin it.
- **Breakdowns and drops:** rules over the bass of each beat. A drop is announced about a second after it starts.

Drops are good enough for lights, not for anything that must not misfire: in our tests it found 22 of 43, and none in Thunderstruck or Seven Nation Army. [How it was measured](docs/DROPS.md).

More: [development and tests](docs/DEVELOPMENT.md) · [how madmom was ported](docs/MIGRATION.md) · [other trackers tried](docs/EXPERIMENTS.md)

## References

- **Beat tracking:** [madmom](https://arxiv.org/abs/1605.07008), [BeatNet](https://github.com/mjhydri/BeatNet), [BeatNet+](https://github.com/mjhydri/BeatNet-Plus), [BEAST](https://arxiv.org/abs/2312.17156) and [Beat This!](https://github.com/CPJKU/beat_this)
- **Related software:** [@jgorset/beatnet](https://github.com/jgorset/beatnet) (BeatNet as an npm package, for complete recordings), [Toaster](https://github.com/StopBanning/toaster) (live visuals and Strudel code), [BTrack](https://github.com/adamstark/BTrack) (C++), [Essentia.js](https://mtg.github.io/essentia.js/) and [ADTOF](https://github.com/MZehren/ADTOF) (drum transcription)
- **Pulse and expectation:** [PIPPET](https://github.com/joncannon/PIPPET), [THT](https://github.com/m2march/tht) and [pulse clarity metrics](https://archives.ismir.net/ismir2021/paper/000065.pdf)

## Credits

Made by [Mathias Gatti](https://mathigatti.com). The beat and downbeat models are by Böck et al., from madmom.

The code is MIT and the parts ported from madmom are BSD 2-Clause. **The model weights are CC BY-NC-SA 4.0, so not for commercial use.** Details in [LICENSE](LICENSE).
