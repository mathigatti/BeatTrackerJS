/** Times are seconds of audio since the start. */
export interface Beat {
  time: number;
  index: number;
  /** Position in the bar, 1 is the downbeat. */
  inBar: number;
  /** The tracker skipped it and the grid filled it in. */
  predicted: boolean;
  /** Seconds between the beat and this event. */
  late: number;
  /** How hard it landed against the last beats, 0 to 1. */
  accent: number;
  bpm: number;
  confidence: number;
}
export interface Drop {
  time: number;
  intensity: number;
  /** Low while the song is far from as loud as the source is expected to get. */
  confidence: number;
  rule: "jump" | "cut";
}
export interface MusicEvents {
  beat: Beat;
  downbeat: Beat;
  /** dBFS, once per finished beat. */
  energy: { time: number; bass: number; treble: number };
  breakdown: { active: boolean; time: number; duration?: number };
  drop: Drop;
  meter: { meter: number };
  bar: { origin: number | null; margin: number };
  silence: { silent: boolean };
}
export interface ListenerOptions {
  meter?: number;
  /** Loudest bass the source should reach, in dBFS. null: unknown gain. Default -1. */
  expectedBass?: number | null;
  /** Lift a quiet microphone before the networks. */
  autoGain?: boolean;
}

export const LINE_BASS: number;

export class MusicListener {
  constructor(manifest: object, weights: ArrayBuffer, options?: ListenerOptions);
  readonly sampleRate: number;
  readonly time: number;
  readonly silent: boolean;
  /** Bass and treble right now, in dBFS. */
  readonly level: { bass: number; treble: number };
  on<K extends keyof MusicEvents>(type: K, fn: (event: MusicEvents[K]) => void): () => void;
  /** Mono samples at `sampleRate`, any amount. */
  push(samples: Float32Array): void;
  reset(): void;
  /** Beats per bar, or null for automatic. */
  setMeter(meter: number | null): void;
  /** The last beat was the "1". */
  nudge(): void;
  onWindow: ((audio: Float32Array, startFrame: number) => void) | null;
  pushDownbeats(activations: Float32Array, numFrames: number, startFrame: number): void;
}

export interface LiveListener extends MusicListener {
  readonly context: AudioContext;
  /** Average milliseconds per 10 ms of audio. */
  readonly cpu: number;
  listen(source: MediaStream | AudioNode, options?: { mic?: boolean }): Promise<void>;
  stop(): void;
  close(): Promise<void>;
}

/** Browser only. Call it from a user gesture. */
export function createListener(
  options?: Omit<ListenerOptions, "autoGain"> & { context?: AudioContext; downbeats?: boolean }
): Promise<LiveListener>;

export class DropDetector {
  constructor(options?: { expectedBass?: number | null });
  push(time: number, bass: number, treble: number): {
    drop: Drop | null;
    breakdown: { active: boolean; time: number; duration?: number } | null;
  };
  newSong(): void;
  reset(): void;
}
export class BandEnergy {
  constructor(sampleRate?: number, size?: number, bands?: [number, number][]);
  push(hop: Float32Array): number[];
  reset(): void;
}
export class BeatTracker {
  constructor(model: object, manifest: object, weights: ArrayBuffer);
  pushHop(hop: Float32Array): number | null;
  readonly silent: boolean;
  reset(): void;
}
