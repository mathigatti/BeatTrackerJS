// Live drop detection against hand-marked songs.
//   node test/drops.mjs <audio folder> [min confidence]
// The folder holds one audio file per id in drops_reference.json (any format
// ffmpeg reads). The level of each beat is cached in <folder>/.drops, so changing
// drops.js is instant to evaluate; delete the cache after touching anything else.
//
// Only songs marked in full (`complete`, or by the `model`) can tell false alarms: in the rest, a detection
// far from every mark may be a real drop nobody wrote down.

import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, parse } from "node:path";
import { cpus } from "node:os";
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads";
import { MusicListener, LINE_BASS } from "../web/src/listener.js";
import { DropDetector } from "../web/src/drops.js";

const TOLERANCE = 3;   // seconds

function listen(file) {
  const raw = execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-i", file, "-f", "f32le", "-ac", "1", "-ar", "44100", "-"], { maxBuffer: 2 ** 30 });
  const audio = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length & ~3)));
  const manifest = JSON.parse(readFileSync("web/public/models/madmom-beats.json", "utf8"));
  const bin = readFileSync("web/public/models/madmom-beats.bin");
  const listener = new MusicListener(manifest, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length));
  const out = { duration: audio.length / 44100, energy: [], drops: [], breakdowns: [] };
  listener.on("energy", (e) => out.energy.push([e.time, e.bass, e.treble]));
  listener.on("drop", (d) => out.drops.push({ ...d, noticed: listener.time }));
  listener.on("breakdown", (b) => out.breakdowns.push(b));
  listener.push(audio);
  return out;
}

if (!isMainThread) {
  parentPort.on("message", ({ file, cache }) => {
    writeFileSync(cache, JSON.stringify(listen(file)));
    parentPort.postMessage(null);
  });
} else {
  const [folder, minConfidence = "0.5"] = process.argv.slice(2);
  const { songs } = JSON.parse(readFileSync("test/drops_reference.json", "utf8"));
  mkdirSync(join(folder, ".drops"), { recursive: true });
  const files = new Map(readdirSync(folder).map((f) => [parse(f).name, join(folder, f)]));
  const cache = (id) => join(folder, ".drops", `${id}.json`);
  const ids = Object.keys(songs).filter((id) => files.has(id));
  const queue = ids.filter((id) => !existsSync(cache(id)));
  await Promise.all(Array.from({ length: Math.min(queue.length, Math.ceil(cpus().length / 2)) }, () =>
    new Promise((done, fail) => {
      const w = new Worker(new URL(import.meta.url));
      const next = () => {
        const id = queue.shift();
        if (id) w.postMessage({ file: files.get(id), cache: cache(id) });
        else w.terminate().then(done);
      };
      w.on("message", () => { console.error(`${ids.length - queue.length}/${ids.length}`); next(); }).on("error", fail);
      next();
    })));

  const near = (t, marks) => marks.some((m) => Math.abs(m - t) <= TOLERANCE);
  let hits = 0, total = 0, falseAlarms = 0, unverified = 0;
  for (const id of ids) {
    const { no = [], model } = songs[id];
    // hand marks win; the model's fill in the rest of the song
    const drops = [...songs[id].drops], minor = [...(songs[id].minor ?? [])];
    for (const t of model?.drops ?? []) if (!near(t, [...drops, ...minor, ...no])) drops.push(t);
    for (const t of model?.minor ?? []) if (!near(t, drops)) minor.push(t);
    const complete = songs[id].complete || model;
    const detector = new DropDetector({ expectedBass: LINE_BASS });
    const found = JSON.parse(readFileSync(cache(id), "utf8")).energy
      .map((beat) => detector.push(...beat).drop)
      .filter((d) => d && d.confidence >= Number(minConfidence)).map((d) => d.time);
    const missed = drops.filter((m) => !near(m, found));
    const extra = found.filter((t) => !near(t, [...drops, ...minor]));
    const wrong = extra.filter((t) => complete || near(t, no));
    hits += drops.length - missed.length;
    total += drops.length;
    falseAlarms += wrong.length;
    unverified += extra.length - wrong.length;
    const list = (xs) => xs.map((x) => Math.round(x)).join(" ") || "-";
    console.log(`${id.slice(0, 40).padEnd(41)}${songs[id].complete ? "*" : model ? "m" : " "} missed ${list(missed).padEnd(12)} false ${list(wrong).padEnd(26)} unverified ${list(extra.filter((t) => !wrong.includes(t)))}`);
  }
  console.log(`\nhits ${hits}/${total}   false ${falseAlarms}   unverified ${unverified}   (${ids.length} songs, ${ids.filter((id) => songs[id].complete || songs[id].model).length} complete: * by hand, m by model; confidence >= ${minConfidence})`);
}
