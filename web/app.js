import { createListener } from "./src/browser.js";
import { Dancer, MOVES } from "./src/dance.js";

const CIRCUMFERENCE = 2 * Math.PI * 98;
const els = {
  status: document.getElementById("status"),
  statusText: document.getElementById("statusText"),
  ringWrap: document.getElementById("ringWrap"),
  ringProgress: document.getElementById("ringProgress"),
  ringPulse: document.getElementById("ringPulse"),
  bpm: document.getElementById("bpm"),
  nextBeat: document.getElementById("nextBeat"),
  steps: document.getElementById("steps"),
  activation: document.getElementById("activation"),
  cpu: document.getElementById("cpu"),
  downbeat: document.getElementById("downbeat"),
  confidenceLabel: document.getElementById("confidenceLabel"),
  confidenceBar: document.getElementById("confidenceBar"),
  startBtn: document.getElementById("startBtn"),
  tabBtn: document.getElementById("tabBtn"),
  tabBtn2: document.getElementById("tabBtn2"),
  nudgeBtn: document.getElementById("nudgeBtn"),
  resetBtn: document.getElementById("resetBtn"),
  deviceSelect: document.getElementById("deviceSelect"),
  meterSelect: document.getElementById("meterSelect"),
  dancer: document.getElementById("dancer"),
  danceSelect: document.getElementById("danceSelect"),
  onboarding: document.getElementById("onboarding"),
  sourcebar: document.getElementById("sourcebar"),
  stage: document.getElementById("stage"),
  mood: document.getElementById("mood"),
  moodLabel: document.getElementById("moodLabel"),
  bassBars: document.getElementById("bassBars"),
};

let listener = null;
let listening = false;
let lastBeatAt = null;   // performance.now() of the last beat, for the countdown
let barStartAt = null;   // performance.now() of the last "1", for the ring
let dropUntil = null;    // beat index at which the drop light goes off

function setStatus(text, cls) {
  els.statusText.textContent = text;
  els.status.className = `status ${cls ?? ""}`;
}

function renderSteps(active, intensity = 1, predicted = false) {
  const meter = listener?.grid.meter ?? 4;
  if (els.steps.childElementCount !== meter) {
    els.steps.style.gridTemplateColumns = `repeat(${meter}, minmax(0, 1fr))`;
    els.steps.replaceChildren(
      ...Array.from({ length: meter }, (_, i) => {
        const step = document.createElement("div");
        step.className = "step";
        step.textContent = String(i + 1);
        return step;
      })
    );
  }
  [...els.steps.children].forEach((el, i) => {
    const isActive = i === active - 1;
    el.classList.toggle("active", isActive);
    el.classList.toggle("downbeat", i === 0);
    el.classList.toggle("predicted", isActive && predicted);
    // only the box that lights up carries intensity: proportional to the energy
    // that actually sounded on that hit (1 = strong, near 0 = almost nothing)
    if (isActive) el.style.setProperty("--accent", intensity.toFixed(3));
  });
}

const dancer = new Dancer(els.dancer);

for (const m of MOVES) {
  const o = document.createElement("option");
  o.value = m.id;
  o.textContent = m.label;
  els.danceSelect.appendChild(o);
}
{
  const o = document.createElement("option");
  o.value = "";
  o.textContent = "Auto (every 4 bars)";
  els.danceSelect.prepend(o);
  els.danceSelect.value = "swing";
}

function onBeat({ index, inBar, predicted, late, accent, confidence }) {
  // a predicted beat is noticed a quarter period late; subtracting it here keeps
  // the phase ring in place even though the flash arrives late
  lastBeatAt = performance.now() - late * 1000;
  els.activation.textContent = `${listener.tracker.activation.toFixed(2)} / e${accent.toFixed(2)}`;
  if (inBar === 1) barStartAt = lastBeatAt;
  renderSteps(inBar, accent, predicted);
  // the accent of the beat sets how hard the next ticks land; the ticks
  // themselves are driven from the continuous position in frame()
  dancer.onBeat(accent);
  dancer.setDownbeat(inBar === 1);
  // the CSS defines .ring-wrap.hit .ring-pulse and .ring-progress.downbeat
  els.ringProgress.classList.toggle("downbeat", inBar === 1);
  els.ringWrap.classList.remove("hit");
  void els.ringWrap.offsetWidth;
  els.ringWrap.classList.add("hit");
  window.setTimeout(() => els.ringWrap.classList.remove("hit"), 150);

  if (dropUntil !== null && index >= dropUntil) setMood(null);
  els.confidenceLabel.textContent = `${Math.round(confidence * 100)}%`;
  els.confidenceBar.style.width = `${confidence * 100}%`;
  setStatus(confidence > 0.58 ? "locked" : "listening", confidence > 0.58 ? "locked" : "");
}

/** The light behind the robot: dim in a breakdown, bright for 8 beats on a drop. */
function setMood(mood, strength = 1) {
  dropUntil = mood === "drop" ? listener.grid.index + 8 : null;
  els.stage.dataset.mood = mood ?? "";
  els.stage.style.setProperty("--drop", strength.toFixed(2));
  els.moodLabel.textContent = mood ?? "";
}

// --- bass of the last beats: what the drop detector looks at
const BARS = 64;
const BASS_RANGE = 30;   // dB from an empty bar to a full one
let bass = [];           // [{ time, level, el }], one per finished beat
const liveBar = document.createElement("i");

function barHeight(level) {
  // against the loudest beat on screen: a microphone has no absolute level
  const top = Math.max(...bass.map((b) => b.level), level);
  return `${Math.max(3, 100 * (1 - (top - level) / BASS_RANGE))}%`;
}

function onEnergy({ time, bass: level }) {
  const el = document.createElement("i");
  if (els.stage.dataset.mood === "breakdown") el.className = "breakdown";
  bass.push({ time, level, el });
  bass = bass.slice(-BARS);
  for (const b of bass) b.el.style.height = barHeight(b.level);
  els.bassBars.replaceChildren(...bass.map((b) => b.el), liveBar);
}

/** Colours the beats from `time` on, which were already drawn when it was noticed. */
function markBars(time, name) {
  for (const b of bass) if (b.time >= time) b.el.className = name;
}

function clearBars() {
  bass = [];
  els.bassBars.replaceChildren();
}

function onBreakdown({ active, time }) {
  markBars(time, active ? "breakdown" : "");
  if (active) setMood("breakdown");
  else if (els.stage.dataset.mood === "breakdown") setMood(null);
  els.mood.textContent = active ? "breakdown" : "--";
}

function onDrop({ time, intensity, confidence }) {
  markBars(time, "drop");
  // a doubtful drop still lights up, only less
  setMood("drop", intensity * confidence);
  if (confidence < 0.5) els.moodLabel.textContent = "drop?";
  els.mood.textContent = `drop ${Math.round(intensity * 10)}/10 (${Math.round(confidence * 100)}%)`;
}

function onSilence({ silent }) {
  if (!silent) return;
  // the last BPM would hang on screen and look like it is still measuring
  setStatus("silence", "");
  els.bpm.textContent = "--.-";
  els.ringProgress.style.strokeDashoffset = String(CIRCUMFERENCE);
  renderSteps(0);
  dancer.idle();
  setMood(null);
  // without this, when audio comes back the ring starts with the old tempo
  // before a single new beat has arrived
  lastBeatAt = null;
  barStartAt = null;
}

function onBar({ origin, margin }) {
  els.downbeat.textContent = origin === null ? "--" : `pos ${origin + 1} (${Math.round(margin * 100)}%)`;
}

function frame() {
  const silent = listening && listener.silent;
  if (silent) {
    els.nextBeat.textContent = "---";
    els.cpu.textContent = listener.cpu.toFixed(2);
    requestAnimationFrame(frame);
    return;
  }
  const grid = listener?.grid;
  if (grid?.period && lastBeatAt !== null) {
    const now = performance.now();
    // the ring sweeps a whole bar and closes on the 1: at 120 BPM that is one
    // turn every 2 s instead of every 0.5 s. The beat-level pulse is already
    // carried by the flash, the step boxes and the dancer's arms.
    if (barStartAt !== null) {
      const bar = grid.meter * grid.period;
      const phase = Math.min(1, (now - barStartAt) / 1000 / bar);
      els.ringProgress.style.strokeDashoffset = String(CIRCUMFERENCE * (1 - phase));
    }
    els.bpm.textContent = grid.bpm.toFixed(1);
    const sinceBeat = (now - lastBeatAt) / 1000;
    els.nextBeat.textContent = String(Math.max(0, Math.round((grid.period - sinceBeat) * 1000)));

    // A subdivision below the beat has no event to hang off, so the dancer runs
    // off a continuous position instead: whole beats from the grid plus the
    // fraction elapsed since the last one.
    const beatPos = grid.index + Math.min(1.2, sinceBeat / grid.period);
    const barPos = (beatPos - grid.barOrigin) / grid.meter;
    dancer.update(beatPos, barPos, grid.meter, grid.period * 1000);
  }
  if (bass.length) liveBar.style.height = barHeight(listener.level.bass);
  if (listener) els.cpu.textContent = listener.cpu.toFixed(2);
  requestAnimationFrame(frame);
}

async function ensureEngine() {
  if (listener) return;
  setStatus("loading model", "");
  listener = await createListener();
  listener.on("beat", onBeat);
  listener.on("silence", onSilence);
  listener.on("energy", onEnergy);
  listener.on("breakdown", onBreakdown);
  listener.on("drop", onDrop);
  listener.on("bar", onBar);
  listener.on("meter", () => {
    showMeter();
    renderSteps(1, 1);
  });
  const pinned = els.meterSelect.value;
  if (pinned) listener.setMeter(Number(pinned));
  showMeter();
}

// the notation people actually write for each bar length; nobody writes "6/4"
const METER_LABEL = { 2: "2/4", 3: "3/4", 4: "4/4", 5: "5/4", 6: "6/8" };

/** In auto mode the selector doubles as the readout: "Auto (4/4)". */
function showMeter() {
  const auto = els.meterSelect.options[0];
  auto.textContent = listener && listener.pinnedMeter === null
    ? `Auto (${METER_LABEL[listener.grid.meter] ?? listener.grid.meter})`
    : "Auto";
}

/** Hooks a MediaStream into the listener, replacing the previous one if any. */
async function attach(stream, label, mic) {
  await listener.listen(stream, { mic });
  listening = true;
  clearScreen();
  els.onboarding.hidden = true;
  els.sourcebar.hidden = false;
  setStatus(`listening: ${label}`, "");
}

/** Fills the selector. PipeWire/PulseAudio monitors show up here. */
async function refreshDevices(selectedId) {
  const devices = (await navigator.mediaDevices.enumerateDevices())
    .filter((d) => d.kind === "audioinput");
  els.deviceSelect.innerHTML = "";
  for (const d of devices) {
    const opt = document.createElement("option");
    opt.value = d.deviceId;
    // on Linux the monitors are named "Monitor of <sink>"
    const isMonitor = /monitor/i.test(d.label);
    opt.textContent = (isMonitor ? "🔊 " : "🎤 ") + (d.label || d.deviceId);
    els.deviceSelect.appendChild(opt);
  }
  els.deviceSelect.disabled = devices.length === 0;
  if (selectedId) els.deviceSelect.value = selectedId;
  const monitors = devices.filter((d) => /monitor/i.test(d.label)).length;
  if (monitors === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.disabled = true;
    opt.textContent = "— no monitors found; try \"Tab audio\" —";
    els.deviceSelect.appendChild(opt);
  }
  return devices;
}

async function useInput(deviceId) {
  await ensureEngine();
  setStatus("asking for audio permission", "");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  const label = stream.getAudioTracks()[0]?.label ?? "input";
  await refreshDevices(stream.getAudioTracks()[0]?.getSettings().deviceId);
  // a system monitor is the track itself; only a real microphone has unknown gain
  await attach(stream, label, !/monitor/i.test(label));
}

async function useTabAudio() {
  await ensureEngine();
  setStatus("pick a tab and tick \"share audio\"", "");
  // Chrome requires asking for video even when only audio is wanted.
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });
  if (stream.getAudioTracks().length === 0) {
    for (const t of stream.getTracks()) t.stop();
    throw new Error("that tab was shared without audio: try again and tick \"share audio\"");
  }
  for (const t of stream.getVideoTracks()) t.stop();  // the video is unused
  await attach(stream, "shared tab", false);
}

// The browser's own errors here are famously unhelpful ("Permission denied by
// user" is the same message whether you clicked Block, dismissed the dialog, or
// blocked the site months ago), so they get translated into what to actually do.
function explain(err) {
  switch (err.name) {
    case "NotAllowedError":
      return "permission denied — click the icon on the left of the address bar, allow the microphone, and reload (cancelling the tab picker gives this too)";
    case "NotFoundError":
      return "no audio input found: check that some capture device exists";
    case "NotReadableError":
      return "the device is busy: another app is holding the microphone";
    case "OverconstrainedError":
      return "that device is no longer available; pick another source";
    default:
      return err.message ?? "error";
  }
}

const guard = (fn) => () => {
  fn().catch((err) => {
    console.error(err);
    setStatus(explain(err), "error");
  });
};

els.startBtn.addEventListener("click", guard(() => useInput(els.deviceSelect.value || null)));
els.tabBtn.addEventListener("click", guard(useTabAudio));
els.tabBtn2.addEventListener("click", guard(useTabAudio));
els.deviceSelect.addEventListener("change", guard(() => useInput(els.deviceSelect.value)));

els.meterSelect.addEventListener("change", () => {
  const v = els.meterSelect.value;
  listener?.setMeter(v ? Number(v) : null);
  showMeter();
});

els.nudgeBtn.addEventListener("click", () => {
  if (!listener) return;
  listener.nudge();
  els.downbeat.textContent = "manual";
});

function clearScreen() {
  lastBeatAt = null;
  barStartAt = null;
  els.downbeat.textContent = "--";
  els.mood.textContent = "--";
  showMeter();
  els.confidenceBar.style.width = "0%";
  els.confidenceLabel.textContent = "0%";
  els.bpm.textContent = "--.-";
  setMood(null);
  clearBars();
  dancer.idle();
}

els.danceSelect.addEventListener("change", () => {
  dancer.setMove(els.danceSelect.value || null);
});

els.resetBtn.addEventListener("click", () => {
  listener?.reset();
  clearScreen();
});

els.ringProgress.style.strokeDasharray = String(CIRCUMFERENCE);
dancer.idle();
renderSteps(1);
requestAnimationFrame(frame);
