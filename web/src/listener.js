// Audio in, musical events out. No DOM and no Web Audio: feed it samples from
// anywhere (browser.js hooks it to a live source).
//
// Events, with times in seconds of audio since the start:
//   beat       { time, index, inBar, predicted, late, accent, bpm, confidence }
//   downbeat   same payload, only when inBar is 1
//   energy     { time, bass, treble }  dBFS, once per finished beat
//   breakdown  { active, time, duration? }
//   drop       { time, intensity, confidence, rule }  intensity and confidence 0-1
//   meter      { meter }
//   bar        { origin, margin }  the "1" was located (null when unknown)
//   silence    { silent }

import { loadModel } from "./model.js";
import { BeatTracker } from "./tracker.js";
import { BeatGrid } from "./grid.js";
import { AccentProfile } from "./accent.js";
import { BandEnergy } from "./bands.js";
import { DropDetector, percentile } from "./drops.js";
import { estimateBar, MeterTally, CANDIDATES } from "./downbeat_decode.js";

/** Bass level mastered music peaks at (median of 16 tracks: -0.8 dBFS). */
export const LINE_BASS = -1;

const WINDOW_HOPS = 600;     // 6 s of context for the downbeat model
const EVERY_HOPS = 600;      // one window every 6 s (~23% of a core)
const MIN_MARGIN = 0.25;
const FRAMES = 6000;         // the grid can fill in beats from many seconds back
const GAP_HOPS = 300;        // 3 s of true silence separate two songs
const GAP_LEVEL = 1e-3;      // -60 dBFS
const MIC_TARGET = 0.1;      // -20 dBFS, what the networks expect
const MIC_MAX_GAIN = 100;

export class MusicListener {
  /**
   * manifest, weights: madmom-beats.json (parsed) and madmom-beats.bin (ArrayBuffer).
   * expectedBass: see DropDetector. autoGain: lift a quiet microphone for the networks.
   */
  constructor(manifest, weights, { meter = 4, expectedBass = LINE_BASS, autoGain = false } = {}) {
    const model = loadModel(manifest, weights);
    this.sampleRate = manifest.sample_rate;
    this.hopSize = manifest.hop_size;
    this.autoGain = autoGain;
    this.tracker = new BeatTracker(model, manifest, weights);
    this.grid = new BeatGrid(meter);
    this.accent = new AccentProfile(model, meter);
    this.bands = new BandEnergy(this.sampleRate);
    this.drops = new DropDetector({ expectedBass });
    this.tally = new MeterTally(meter);
    this.pinnedMeter = null;
    /** Set by whoever can run the downbeat model: (audio, startFrame) => void. */
    this.onWindow = null;
    this.handlers = new Map();
    this.pending = new Float32Array(this.hopSize);
    this.ring = new Float32Array(WINDOW_HOPS * this.hopSize);
    this.scaled = new Float32Array(this.hopSize);
    this.reset();
  }

  /** Subscribes to an event; returns the function that unsubscribes. */
  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type).delete(fn);
  }

  _emit(type, detail) {
    for (const fn of this.handlers.get(type) ?? []) fn(detail);
  }

  /** Starts over, as if nothing had been heard. */
  reset() {
    this.tracker.reset();
    this.grid.reset();
    this.grid.barOrigin = 0;
    this.accent.reset();
    this.bands.reset();
    this.drops.reset();
    this.tally.reset(this.grid.meter);
    this.ring.fill(0);
    this.hops = 0;
    this.filled = 0;
    this.beatLog = [];
    this.frames = [];
    this.lastBeat = null;
    this.quietHops = 0;
    this.micLevel = 0.01;
    this.nudgedAt = -Infinity;
    this.wasSilent = null;
  }

  get time() {
    return this.hops * this.hopSize / this.sampleRate;
  }

  /** Bass and treble right now, in dBFS. */
  get level() {
    const { bass, treble } = this.frames.at(-1) ?? { bass: -160, treble: -160 };
    return { bass, treble };
  }

  get silent() {
    return this.tracker.silent;
  }

  /** Pins the bar length by hand; null goes back to automatic. */
  setMeter(meter) {
    this.pinnedMeter = meter;
    if (meter !== null) this._applyMeter(meter);
    this._forgetMeter();
  }

  /** Declares that the last beat was the "1"; the model stays quiet for 20 s. */
  nudge() {
    this.grid.barOrigin = this.grid.index;
    this.nudgedAt = this.time;
  }

  /** Mono samples at `sampleRate`, any amount. */
  push(samples) {
    let read = 0;
    while (read < samples.length) {
      const take = Math.min(this.hopSize - this.filled, samples.length - read);
      this.pending.set(samples.subarray(read, read + take), this.filled);
      this.filled += take;
      read += take;
      if (this.filled === this.hopSize) {
        this.filled = 0;
        this._hop(this.pending);
      }
    }
  }

  _hop(hop) {
    let sum = 0;
    for (const x of hop) sum += x * x;
    const rms = Math.sqrt(sum / hop.length);
    const now = this.hops / 100;
    const heard = this.autoGain ? this._lift(hop, rms) : hop;

    const detected = this.tracker.pushHop(heard) !== null;
    this.accent.pushFrame(this.tracker.features.specLinear);
    // the untouched hop: with a gain that moves, levels would stop being comparable
    const [bass, treble] = this.bands.push(hop);
    this.frames.push({ time: now - this.bands.delay, bass, treble });
    if (this.frames.length > FRAMES) this.frames.shift();

    this.quietHops = rms < GAP_LEVEL ? this.quietHops + 1 : 0;
    if (this.quietHops === GAP_HOPS) this.drops.newSong();
    if (this.silent !== this.wasSilent) {
      this.wasSilent = this.silent;
      // a gap between tracks is the cleanest song-change signal there is
      if (this.silent) this._forgetMeter();
      this._emit("silence", { silent: this.silent });
    }

    const beats = this.grid.step(now, detected, this.silent);
    // the meter learned from the previous track says nothing about this one
    if (this.grid.songChanged) this._forgetMeter();
    for (const beat of beats) this._beat(beat, now);

    this.ring.set(heard, (this.hops % WINDOW_HOPS) * this.hopSize);
    this.hops++;
    if (this.onWindow && !this.silent && this.hops % EVERY_HOPS === 0) {
      // the ring holds a whole number of windows, so it is already in time order
      this.onWindow(this.ring.slice(), this.hops - WINDOW_HOPS);
    }
  }

  _lift(hop, rms) {
    this.micLevel = 0.997 * this.micLevel + 0.003 * rms;   // ~3 s
    const gain = Math.min(MIC_MAX_GAIN, Math.max(1, MIC_TARGET / Math.max(this.micLevel, 1e-5)));
    for (let i = 0; i < hop.length; i++) this.scaled[i] = Math.max(-1, Math.min(1, hop[i] * gain));
    return this.scaled;
  }

  _beat({ index, inBar, predicted, time }, now) {
    // the frame comes from the beat's own time: a filled beat belongs to its
    // hop, not to the hop where it was noticed missing
    this.beatLog.push({ index, frame: Math.round(time * 100) });
    if (this.beatLog.length > 200) this.beatLog.shift();
    const beat = {
      time, index, inBar, predicted,
      late: now - time,
      accent: this.accent.onBeat(inBar).intensity,
      bpm: this.grid.bpm,
      confidence: this.grid.confidence,
    };
    this._emit("beat", beat);
    if (inBar === 1) this._emit("downbeat", beat);
    this._closeBeat(time);
  }

  /** The beat that starts at `time` ends the previous one: measure and judge it. */
  _closeBeat(time) {
    const start = this.lastBeat;
    this.lastBeat = time;
    if (start === null || time - start > 2 || time <= start) return;
    const inside = this.frames.filter((f) => f.time >= start && f.time < time);
    this.frames = this.frames.filter((f) => f.time >= time - 0.1);
    if (!inside.length) return;
    const bass = percentile(inside.map((f) => f.bass), 90);
    const treble = percentile(inside.map((f) => f.treble), 90);
    this._emit("energy", { time: start, bass, treble });
    const { drop, breakdown } = this.drops.push(start, bass, treble);
    if (breakdown) this._emit("breakdown", breakdown);
    if (drop) this._emit("drop", drop);
  }

  /** Output of the downbeat model for a window handed to `onWindow`. */
  pushDownbeats(activations, numFrames, startFrame) {
    const beats = this.beatLog.filter((b) => b.frame >= startFrame && b.frame < startFrame + numFrames);
    const pinned = this.pinnedMeter;
    const candidates = pinned && !CANDIDATES.includes(pinned) ? [...CANDIDATES, pinned] : CANDIDATES;
    const est = estimateBar(activations, numFrames, startFrame, beats, candidates);
    if (!est) {
      this._emit("bar", { origin: null, margin: 0 });
      return;
    }
    if (pinned === null) this._applyMeter(this.tally.push(est.ranking));
    // the phase comes from the candidate matching the meter in effect
    const entry = est.ranking.find((r) => r.meter === this.grid.meter);
    if (!entry || entry.margin < MIN_MARGIN || this.time - this.nudgedAt < 20) return;
    this.grid.barOrigin = entry.origin;
    this._emit("bar", { origin: entry.origin, margin: entry.margin });
  }

  _applyMeter(meter) {
    if (meter === this.grid.meter) return;
    this.grid.meter = meter;
    this.accent.setMeter(meter);
    this._emit("meter", { meter });
  }

  _forgetMeter() {
    this.tally.reset(this.grid.meter);
    this.beatLog = [];
    this.accent.reset();
    this._emit("bar", { origin: null, margin: 0 });
  }
}
