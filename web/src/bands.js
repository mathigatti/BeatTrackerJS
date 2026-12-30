// Band energy of the last N samples, computed on the same samples the beat
// tracker receives (an AnalyserNode looks at the audio of "right now" and drifts
// whenever processing lags behind).
//
// In dBFS: a full-scale sine inside the band reads 0. That makes the bass level
// comparable across sources, which the drop detector relies on.

export class BandEnergy {
  constructor(sampleRate = 44100, size = 4096, bands = [[30, 150], [150, 11025]]) {
    this.size = size;
    this.delay = size / 2 / sampleRate;   // the window is centred this far back
    this.buf = new Float32Array(size);
    this.pos = 0;
    const hz = sampleRate / size;
    this.bins = bands.map(([a, b]) => [Math.ceil(a / hz), Math.floor(b / hz)]);
    this.re = new Float64Array(size);
    this.im = new Float64Array(size);
    this.window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
    this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float64Array.from({ length: size / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / size));
    const bits = Math.log2(size);
    this.rev = Uint32Array.from({ length: size }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      return r;
    });
    this.fullScale = 10 * Math.log10((size * size * 3) / 32);  // sine through a Hann window
  }

  reset() {
    this.buf.fill(0);
    this.pos = 0;
  }

  /** Feeds one hop and returns the level of each band, in dBFS. */
  push(hop) {
    const { size, buf, re, im, cos, sin } = this;
    for (const x of hop) {
      buf[this.pos] = x;
      this.pos = (this.pos + 1) % size;
    }
    for (let i = 0; i < size; i++) {
      const j = this.rev[i];
      re[j] = buf[(this.pos + i) % size] * this.window[i];
      im[j] = 0;
    }
    for (let half = 1; half < size; half *= 2) {
      const stride = size / (2 * half);
      for (let s = 0; s < size; s += 2 * half) {
        for (let k = 0; k < half; k++) {
          const wr = cos[k * stride], wi = sin[k * stride], a = s + k, b = a + half;
          const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }
    return this.bins.map(([a, b]) => {
      let sum = 0;
      for (let i = a; i <= b; i++) sum += re[i] * re[i] + im[i] * im[i];
      return 10 * Math.log10(sum + 1e-12) - this.fullScale;
    });
  }
}
