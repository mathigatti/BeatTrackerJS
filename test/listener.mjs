// The listener end to end, without audio files: synthetic kicks and bass with a
// breakdown and a drop, silence, and the detector's confidence.

import assert from "node:assert";
import { readFileSync } from "node:fs";
import { MusicListener, DropDetector, BandEnergy } from "../web/src/index.js";

const manifest = JSON.parse(readFileSync("web/public/models/madmom-beats.json", "utf8"));
const bin = readFileSync("web/public/models/madmom-beats.bin");
const make = (o) => new MusicListener(manifest, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length), o);

const SR = 44100, BEAT = SR / 2;   // 120 BPM
function song(seconds, bassless) {
  const x = new Float32Array(seconds * SR);
  for (let i = 0; i < x.length; i++) {
    const t = i / SR, p = i % BEAT, h = (i % (BEAT / 2)) / SR, quiet = bassless(t);
    if (!quiet) x[i] += 0.8 * Math.sin(2 * Math.PI * (50 * (p / SR) + 6 * (1 - Math.exp((-30 * p) / SR)))) * Math.exp((-7 * p) / SR);
    x[i] += 0.12 * (Math.random() * 2 - 1) * Math.exp(-60 * h);
  }
  return x;
}

{
  const band = new BandEnergy();
  let level;
  for (let h = 0; h < 20; h++) level = band.push(Float32Array.from({ length: 441 }, (_, i) => Math.sin((2 * Math.PI * 80 * (h * 441 + i)) / SR)));
  assert(Math.abs(level[0]) < 0.5, `a full-scale sine reads ${level[0]} dBFS`);
}
{
  const l = make();
  const got = { beat: [], drop: [], breakdown: [], silence: [] };
  for (const k in got) l.on(k, (e) => got[k].push(e));
  const x = song(50, (t) => t >= 24 && t < 34);
  for (let i = 0; i < x.length; i += 1000) l.push(x.subarray(i, i + 1000));   // odd-sized chunks
  const late = got.beat.filter((b) => b.time > 10);
  assert(late.length > 60 && Math.abs(late.at(-1).bpm - 120) < 3, `tempo ${late.at(-1)?.bpm}`);
  assert(got.breakdown.some((b) => b.active && Math.abs(b.time - 24) < 1.5), "breakdown at 24 s");
  assert(got.drop.some((d) => Math.abs(d.time - 34) < 1.5), "drop at 34 s");
  assert(!got.drop.some((d) => d.time > 10 && Math.abs(d.time - 34) >= 1.5), "no other drop");

  const off = l.on("beat", () => assert.fail("beat after reset on silence"));
  l.reset();
  l.push(new Float32Array(5 * SR));
  assert(l.silent);
  off();
}
{
  // the same rise is a sure drop near the expected level and a doubtful one far below it
  const rise = (base, expectedBass) => {
    const d = new DropDetector({ expectedBass });
    let drop = null;
    for (let i = 0; i < 20; i++) drop = d.push(i / 2, base + (i < 16 ? -20 : 0), base - 5).drop ?? drop;
    return drop.confidence;
  };
  assert(rise(-2, -1) > 0.9);
  assert(rise(-14, -1) < 0.1);
  assert(rise(-14, null) > 0.9);
}
console.log("listener OK");
