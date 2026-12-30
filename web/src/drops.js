// Drops and breakdowns from the bass level of each beat, using only the past.
//
// A drop is bass that comes in much louder than the bars before it ("jump"), or
// that returns after a cut of a few beats ("cut"), landing close to the loudest level
// heard so far.
//
// That last condition is the weak spot of doing this live: a track that builds
// up for minutes keeps reaching "the loudest so far" without dropping. Every
// drop therefore carries a `confidence`, measured against the bass level a
// mastered track is expected to reach (`expectedBass`), not only against what
// has already been heard.

const NOW = 2;            // beats that make up "now"
const PREV = 12;          // beats before them to compare against
const JUMP = 8;           // dB
const CUT = 10;           // dB below the reference that count as a cut
const CUT_BEATS = 4;      // the cut has to be this recent
const CUT_MIN = 3;        // beats without bass in the last 8: shorter ones are fills
const NEAR = 3;           // dB below the track's reference where a drop can land
const NEAR_TOP = 6;       // same, against the loudest level of the session
const TILT = -2;          // bass minus treble, dB: a drop is bass heavy
const LOW = 10;           // dB below the reference that count as a breakdown
const REFRACTORY = 32;    // beats: 8 bars, a drop is not followed by another
const HISTORY = 2048;     // beats remembered

export function percentile(values, q) {
  if (!values.length) return -160;
  const s = Float64Array.from(values).sort();
  const pos = ((s.length - 1) * q) / 100, lo = Math.floor(pos), hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const clamp = (x) => Math.max(0, Math.min(1, x));

export class DropDetector {
  /**
   * expectedBass: loudest bass level the source is expected to reach, in dBFS.
   * null when the gain is unknown (a microphone): then only the session counts.
   */
  constructor({ expectedBass = null } = {}) {
    this.expectedBass = expectedBass;
    this.reset();
  }

  reset() {
    this.session = [];
    this.newSong();
  }

  /** Forgets the song but keeps the level: the next one plays just as loud. */
  newSong() {
    this.beats = [];
    this.sinceDrop = Infinity;
    this.breakdownStart = null;
  }

  /**
   * One finished beat: its start time and its bass and treble levels in dB.
   * Returns { drop, breakdown }, each null unless something happened here.
   */
  push(time, bass, treble) {
    const { beats, session } = this;
    beats.push({ time, bass, treble });
    session.push(bass);
    if (beats.length > HISTORY) beats.shift();
    if (session.length > HISTORY) session.shift();
    this.sinceDrop++;
    const out = { drop: null, breakdown: null };
    if (beats.length <= NOW + PREV) return out;

    const past = beats.slice(0, -NOW).map((b) => b.bass);
    const current = beats.slice(-NOW);
    const start = current[0].time;
    const now = mean(current.map((b) => b.bass));
    const prev = mean(past.slice(-PREV));
    const lowest = Math.min(...past.slice(-CUT_BEATS));
    const ref = percentile(past, 95);
    const top = percentile(session, 95);

    const jump = now - prev >= JUMP;
    const empty = past.slice(-8).filter((b) => b <= ref - 6).length;
    const cut = lowest <= ref - CUT && now - lowest >= CUT && empty >= CUT_MIN;
    const bassHeavy = now - mean(current.map((b) => b.treble)) >= TILT;
    if ((jump || cut) && bassHeavy && now >= ref - NEAR && now >= top - NEAR_TOP && this.sinceDrop > REFRACTORY) {
      this.sinceDrop = 0;
      const rise = clamp((now - Math.min(prev, lowest)) / 30);
      const level = clamp((now - top + 12) / 12);
      const loudest = Math.max(top, this.expectedBass ?? -Infinity);
      out.drop = {
        time: start,
        intensity: Math.max(0.1, 0.5 * rise + 0.5 * level),
        confidence: clamp(1 - (loudest - now) / (2 * NEAR_TOP)),
        rule: jump ? "jump" : "cut",
      };
      if (this.breakdownStart !== null) out.breakdown = this._endBreakdown(start);
      return out;
    }
    if (this.breakdownStart === null && prev - now >= JUMP && now <= ref - LOW) {
      this.breakdownStart = start;
      out.breakdown = { active: true, time: start };
    } else if (this.breakdownStart !== null && now >= ref - NEAR - 4) {
      out.breakdown = this._endBreakdown(start);
    }
    return out;
  }

  _endBreakdown(time) {
    const start = this.breakdownStart;
    this.breakdownStart = null;
    return { active: false, time, duration: time - start };
  }
}
