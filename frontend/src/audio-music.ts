/**
 * Generative background music. A look-ahead scheduler (`pump`, called ~every
 * 100 ms) schedules notes against the audio clock, so timing never depends on
 * JS timers. Randomness is seeded per session; melodies, rests and chords
 * evolve instead of looping.
 */
import { mulberry32, type Synth } from './audio-synth';

export type Mood = 'menu' | 'table' | 'tense';

interface Chord { r: number; iv: number[] }
interface MoodDef {
  bpm: number;
  root: number; // tonic in Hz (pad register)
  scale: number[];
  color: number[]; // occasional passing tones
  chords: Chord[];
  barsPerChord: number;
  padVol: number;
  padLp: number;
  melody: number; // base probability of a melody note on a strong step
  bell: number; // chance a note is a bell instead of a pluck
  meend: number; // chance of an Indian-style glide into a note
}

const MOODS: Record<Mood, MoodDef> = {
  menu: {
    bpm: 84, root: 146.83, scale: [0, 2, 4, 7, 9], color: [6], barsPerChord: 2,
    padVol: 0.028, padLp: 1400, melody: 0.55, bell: 0.3, meend: 0.14,
    chords: [
      { r: 0, iv: [0, 7, 11, 14, 16] },
      { r: -3, iv: [0, 7, 10, 15] },
      { r: 5, iv: [0, 7, 11, 14, 18] },
      { r: 7, iv: [0, 5, 7, 10, 14] },
    ],
  },
  table: {
    bpm: 96, root: 110, scale: [0, 3, 5, 7, 10], color: [], barsPerChord: 2,
    padVol: 0.024, padLp: 900, melody: 0.38, bell: 0.15, meend: 0.04,
    chords: [
      { r: 0, iv: [0, 7, 10, 14, 15] },
      { r: -4, iv: [0, 7, 11, 14, 16] },
      { r: 5, iv: [0, 7, 10, 15, 17] },
      { r: 7, iv: [0, 7, 10, 15] },
    ],
  },
  tense: {
    bpm: 120, root: 164.81, scale: [0, 1, 3, 7, 8], color: [], barsPerChord: 1,
    padVol: 0.026, padLp: 800, melody: 0.3, bell: 0.4, meend: 0,
    chords: [
      { r: 0, iv: [0, 7, 12, 15] },
      { r: 1, iv: [0, 7, 11, 16] },
      { r: 0, iv: [0, 7, 12, 15] },
      { r: 7, iv: [0, 6, 10, 15] },
    ],
  },
};

/** relative loudness of each mood (the table bed stays well under gameplay SFX) */
export const MOOD_LEVEL: Record<Mood, number> = { menu: 1, table: 0.62, tense: 0.85 };

// strong/weak step weights across one 16-step bar
const WEIGHTS = [1, 0.15, 0.4, 0.15, 0.7, 0.15, 0.4, 0.2, 0.85, 0.15, 0.45, 0.15, 0.6, 0.2, 0.5, 0.25];

export class Music {
  private mood: Mood = 'menu';
  private step = 0;
  private next = 0;
  private deg = 5;
  private density = 1;
  private readonly rng = mulberry32((Date.now() ^ 0x9e3779b9) >>> 0);

  constructor(
    private readonly synth: Synth,
    private readonly outs: Record<Mood, AudioNode>,
  ) {}

  start(at: number, mood: Mood) {
    this.mood = mood;
    this.step = 0;
    this.next = at;
    this.deg = MOODS[mood].scale.length;
  }

  setMood(mood: Mood, notBefore: number) {
    if (mood === this.mood) return;
    this.mood = mood;
    this.step = 0;
    this.next = Math.max(this.next, notBefore);
    this.deg = MOODS[mood].scale.length;
  }

  /** schedule everything that falls in the next ~0.4 s */
  pump() {
    const now = this.synth.ctx.currentTime;
    if (this.next < now - 0.5) this.next = now + 0.05; // timer was throttled: resync
    while (this.next < now + 0.4) {
      this.schedule(this.step, this.next);
      this.next += 60 / MOODS[this.mood].bpm / 4;
      this.step += 1;
    }
  }

  private schedule(step: number, t: number) {
    const d = MOODS[this.mood];
    const out = this.outs[this.mood];
    const sd = 60 / d.bpm / 4;
    const pos = step % 16;
    const chordSteps = d.barsPerChord * 16;
    const chord = d.chords[Math.floor(step / chordSteps) % d.chords.length];
    const rng = this.rng;
    const hz = (semis: number) => d.root * 2 ** (semis / 12);

    if (step % chordSteps === 0) this.pad(d, chord, t, chordSteps * sd, out, hz);
    if (pos === 0) this.density = rng() < 0.18 ? 0 : 0.45 + 0.55 * rng();

    // sub bass: fundamental plus quiet harmonics so phone speakers still hint at it
    const bassSteps = this.mood === 'menu' ? [0, 10] : this.mood === 'table' ? [0, 6, 8] : [0, 4, 8, 12];
    if (bassSteps.includes(pos) && (pos === 0 || pos === 8 || rng() < 0.55)) {
      const f = hz(chord.r) / 2;
      const len = (pos === 0 ? 6 : 3) * sd;
      const v = this.mood === 'tense' && pos % 8 ? 0.1 : 0.2;
      this.synth.osc(f, t, { vol: v, dur: len, a: 0.012, dest: out });
      this.synth.osc(f * 2, t, { vol: v * 0.3, dur: len * 0.7, a: 0.012, dest: out });
      this.synth.osc(f * 3, t, { vol: v * 0.12, dur: len * 0.5, a: 0.012, dest: out });
    }

    this.percussion(pos, t, out);

    // melody
    const w = WEIGHTS[pos] * d.melody * this.density;
    if (rng() < w) this.note(d, chord, t + (rng() - 0.5) * 0.016, sd, pos, out, hz);
  }

  private pad(d: MoodDef, chord: Chord, t: number, len: number, out: AudioNode, hz: (s: number) => number) {
    const ctx = this.synth.ctx;
    let filter: BiquadFilterNode;
    try {
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 0.4;
      const attack = Math.min(1.8, len * 0.35);
      filter.frequency.setValueAtTime(d.padLp * 0.55, t);
      filter.frequency.linearRampToValueAtTime(d.padLp, t + attack + 0.5);
      filter.connect(out);
      const attackT = attack;
      const release = 2;
      chord.iv.slice(0, 5).forEach((iv) => {
        const f = hz(chord.r + iv);
        const base = { a: attackT, hold: Math.max(0, len - attackT), dur: release, dest: filter } as const;
        this.synth.osc(f, t, { ...base, type: 'sawtooth', vol: d.padVol * 0.45, cents: -8 });
        this.synth.osc(f, t, { ...base, type: 'sawtooth', vol: d.padVol * 0.45, cents: 8 });
        this.synth.osc(f, t, { ...base, type: 'triangle', vol: d.padVol });
      });
      window.setTimeout(() => {
        try { filter.disconnect(); } catch { /* ignore */ }
      }, (len + attackT + release + 1) * 1000 + 1500);
    } catch { /* ignore */ }
  }

  private percussion(pos: number, t: number, out: AudioNode) {
    const rng = this.rng;
    const s = this.synth;
    if (this.mood === 'menu') {
      if (pos % 4 === 2 && rng() < 0.75) {
        s.noiseHit(t, { kind: 'highpass', f: 6500, vol: 0.02 + rng() * 0.012, dur: 0.05, a: 0.004, dest: out });
      }
      if ((pos === 4 || pos === 12) && rng() < 0.8) {
        s.noiseHit(t, { f: 2800, q: 0.7, vol: 0.03, dur: 0.14, a: 0.025, dest: out }); // brush swish
      }
    } else if (this.mood === 'table') {
      if (pos % 2 === 0) {
        s.noiseHit(t, {
          kind: 'highpass', f: 6000, vol: pos % 4 === 2 ? 0.026 : 0.014, dur: 0.045, a: 0.003, dest: out,
        });
      }
      if (pos === 8 && rng() < 0.7) s.noiseHit(t, { f: 2400, q: 0.7, vol: 0.026, dur: 0.12, a: 0.02, dest: out });
    } else {
      s.noiseHit(t, { kind: 'highpass', f: 7000, vol: pos % 4 === 0 ? 0.026 : 0.014, dur: 0.035, a: 0.002, dest: out });
      if (pos === 0 || pos === 3) {
        s.osc(72, t, { vol: pos === 0 ? 0.22 : 0.15, dur: 0.14, to: 44, a: 0.004, dest: out }); // heartbeat
      }
    }
  }

  private note(
    d: MoodDef, chord: Chord, t: number, sd: number, pos: number,
    out: AudioNode, hz: (s: number) => number,
  ) {
    const rng = this.rng;
    const L = d.scale.length;
    const semis = (deg: number) => d.scale[deg % L] + 12 * Math.floor(deg / L);
    const roll = rng();
    if (roll < 0.55) this.deg += rng() < 0.5 ? -1 : 1;
    else if (roll < 0.75) this.deg += rng() < 0.5 ? -2 : 2;
    else if (roll < 0.9) {
      // land on the nearest chord tone
      const tones = chord.iv.map((i) => (chord.r + i + 120) % 12);
      let best = this.deg;
      let dist = 99;
      for (let g = 0; g < 2 * L; g += 1) {
        if (tones.includes((semis(g) + 120) % 12) && Math.abs(g - this.deg) < dist && g !== this.deg) {
          best = g;
          dist = Math.abs(g - this.deg);
        }
      }
      this.deg = best;
    }
    this.deg = Math.max(0, Math.min(2 * L, this.deg));
    let s = semis(this.deg);
    if (d.color.length && rng() < 0.08) s = d.color[Math.floor(rng() * d.color.length)];
    const f = hz(s + 12);
    const len = (1 + Math.floor(rng() * 4)) * sd;
    const v = (pos % 4 === 0 ? 0.11 : 0.08) + rng() * 0.03;
    const glide = rng() < d.meend;
    const start = glide ? f * 2 ** (-2 / 12) : f;
    const sy = this.synth;
    const ring = len + 0.5;
    sy.osc(start, t, { vol: v, dur: ring, a: 0.006, to: glide ? f : undefined, glide: 0.09, dest: out });
    if (rng() < d.bell) {
      sy.osc(f * 2.76, t, { vol: v * 0.2, dur: ring * 0.5, a: 0.003, dest: out });
      sy.osc(f * 5.4, t, { vol: v * 0.06, dur: ring * 0.25, a: 0.003, dest: out });
    } else {
      sy.osc(f * 2, t, { type: 'triangle', vol: v * 0.22, dur: ring * 0.45, a: 0.004, dest: out });
    }
  }
}
