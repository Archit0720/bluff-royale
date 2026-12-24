/**
 * Tiny Web Audio synthesis toolkit shared by the SFX and music modules.
 * Everything is generated at runtime: no samples, no network, no licensing.
 * Every Web Audio call is guarded because Safari throws on odd parameter values.
 */

export type FilterKind = 'lowpass' | 'highpass' | 'bandpass';

export interface OscOpts {
  type?: OscillatorType;
  vol: number;
  /** exponential decay time after the attack (and optional hold) */
  dur: number;
  a?: number;
  hold?: number;
  /** glide the pitch to this frequency */
  to?: number;
  /** glide time in seconds (defaults to the whole note) */
  glide?: number;
  cents?: number;
  lp?: number;
  dest?: AudioNode;
}

export interface NoiseOpts {
  kind?: FilterKind;
  f: number;
  to?: number;
  q?: number;
  vol: number;
  dur: number;
  a?: number;
  dest?: AudioNode;
}

const SILENCE = 0.0001;

export function audioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Two seconds of white noise, created once and reused by every noise voice. */
export function makeNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 2);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/** Synthetic hall: decaying noise that also gets darker as it fades. */
export function makeReverbImpulse(ctx: AudioContext, seconds = 2.4): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let y = 0;
    for (let i = 0; i < length; i += 1) {
      const p = i / length;
      const decay = (1 - p) ** 3.4;
      const coeff = 0.62 - 0.5 * p;
      y += coeff * ((Math.random() * 2 - 1) * decay - y);
      data[i] = y * 1.6 * (i < 400 ? i / 400 : 1);
    }
  }
  return buffer;
}

export class Synth {
  private active = 0;

  constructor(
    readonly ctx: AudioContext,
    private readonly noise: AudioBuffer,
    private readonly dest: AudioNode,
    private readonly cap: number,
  ) {}

  osc(freq: number, t: number, o: OscOpts) {
    if (this.active >= this.cap || !(freq > 0)) return;
    try {
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = o.type ?? 'sine';
      osc.frequency.setValueAtTime(freq, t);
      const end = shape(gain.gain, t, o.a ?? 0.004, o.hold ?? 0, o.dur, o.vol);
      if (o.to && o.to > 0) {
        osc.frequency.exponentialRampToValueAtTime(o.to, o.glide ? t + o.glide : end);
      }
      if (o.cents) osc.detune.value = o.cents;
      let tail: AudioNode = gain;
      osc.connect(gain);
      let filter: BiquadFilterNode | null = null;
      if (o.lp) {
        filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = o.lp;
        gain.connect(filter);
        tail = filter;
      }
      tail.connect(o.dest ?? this.dest);
      this.active += 1;
      osc.onended = () => {
        this.active -= 1;
        try {
          osc.disconnect();
          gain.disconnect();
          filter?.disconnect();
        } catch { /* already gone */ }
      };
      osc.start(t);
      osc.stop(end + 0.03);
    } catch { /* never let audio break the game */ }
  }

  noiseHit(t: number, o: NoiseOpts) {
    if (this.active >= this.cap) return;
    try {
      const ctx = this.ctx;
      const src = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      src.buffer = this.noise;
      filter.type = o.kind ?? 'bandpass';
      filter.Q.value = o.q ?? 0.8;
      filter.frequency.setValueAtTime(o.f, t);
      const end = shape(gain.gain, t, o.a ?? 0.003, 0, o.dur, o.vol);
      if (o.to && o.to > 0) filter.frequency.exponentialRampToValueAtTime(o.to, end);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(o.dest ?? this.dest);
      this.active += 1;
      src.onended = () => {
        this.active -= 1;
        try {
          src.disconnect();
          filter.disconnect();
          gain.disconnect();
        } catch { /* already gone */ }
      };
      const offset = Math.random() * Math.max(0.05, this.noise.duration - (end - t) - 0.1);
      src.start(t, offset, end - t + 0.03);
    } catch { /* ignore */ }
  }
}

/** attack (linear) -> optional hold -> exponential release. Returns the end time. */
function shape(p: AudioParam, t: number, a: number, hold: number, dur: number, vol: number) {
  p.setValueAtTime(SILENCE, t);
  p.linearRampToValueAtTime(Math.max(vol, SILENCE), t + a);
  const end = t + a + hold;
  if (hold > 0) p.setValueAtTime(Math.max(vol, SILENCE), end);
  p.exponentialRampToValueAtTime(SILENCE, end + dur);
  return end + dur;
}
