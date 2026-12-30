// Hooks a MusicListener to live audio: models, AudioWorklet and downbeat worker.

import { MusicListener, LINE_BASS } from "./listener.js";

const BEATS_JSON = new URL("../public/models/madmom-beats.json", import.meta.url);
const BEATS_BIN = new URL("../public/models/madmom-beats.bin", import.meta.url);
const DOWNBEATS_JSON = new URL("../public/models/madmom-downbeats.json", import.meta.url);
const DOWNBEATS_BIN = new URL("../public/models/madmom-downbeats.bin", import.meta.url);

async function get(url, kind) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} loading ${url}`);
  return r[kind]();
}

/**
 * Loads the models and returns a listener with three extra methods:
 *   listen(source, { mic })  source: MediaStream or AudioNode, replacing the previous one
 *   stop()
 *   close()
 * mic: the source is a microphone, so its level is unknown and probably low.
 * Call it from a click: browsers only start audio after a gesture.
 */
export async function createListener({ context, downbeats = true, ...options } = {}) {
  const [manifest, weights] = await Promise.all([get(BEATS_JSON, "json"), get(BEATS_BIN, "arrayBuffer")]);
  const listener = new MusicListener(manifest, weights, options);

  // hops of 441 samples are exactly 10 ms only at 44100 Hz; at any other rate
  // the whole grid shifts
  const ctx = context ?? new AudioContext({ sampleRate: manifest.sample_rate });
  if (ctx.sampleRate !== manifest.sample_rate) {
    throw new Error(`the browser opened audio at ${ctx.sampleRate} Hz and the model needs ${manifest.sample_rate}`);
  }
  await ctx.audioWorklet.addModule(new URL("../worklet.js", import.meta.url));
  listener.context = ctx;
  listener.cpu = 0;   // ms per 10 ms hop

  let worker = null;
  let generation = 0;   // a window sent before a reset must not vote after it
  if (downbeats) {
    worker = new Worker(new URL("../downbeat-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      if (data.type === "ready") {
        listener.onWindow = (audio, startFrame) =>
          worker.postMessage({ type: "window", audio: audio.buffer, startFrame, generation }, [audio.buffer]);
      } else if (data.type === "error") {
        console.error("downbeat worker:", data.message);
      } else if (data.type === "activations" && data.generation === generation) {
        listener.pushDownbeats(new Float32Array(data.activations), data.numFrames, data.startFrame);
      }
    };
    worker.postMessage({ type: "init", manifest: DOWNBEATS_JSON.href, weights: DOWNBEATS_BIN.href });
  }

  const reset = listener.reset.bind(listener);
  listener.reset = () => {
    generation++;
    reset();
  };

  let source = null;
  let ownSource = false;
  let node = null;
  listener.stop = () => {
    if (node) {
      node.port.onmessage = null;
      node.disconnect();
      source.disconnect(node);
      if (ownSource) for (const t of source.mediaStream.getTracks()) t.stop();
    }
    source = node = null;
  };

  listener.listen = async (input, { mic = false } = {}) => {
    listener.stop();
    listener.autoGain = mic;
    listener.drops.expectedBass = mic ? null : "expectedBass" in options ? options.expectedBass : LINE_BASS;
    listener.reset();
    ownSource = !(input instanceof AudioNode);
    source = ownSource ? ctx.createMediaStreamSource(input) : input;
    node = new AudioWorkletNode(ctx, "hop-collector");
    node.port.onmessage = ({ data }) => {
      const t0 = performance.now();
      listener.push(data);
      listener.cpu = 0.95 * listener.cpu + 0.05 * (performance.now() - t0);
    };
    source.connect(node);
    // the worklet emits silence, but connecting it to the output keeps it running
    node.connect(ctx.destination);
    await ctx.resume();
  };

  listener.close = async () => {
    listener.stop();
    worker?.terminate();
    if (!context) await ctx.close();
  };
  return listener;
}
