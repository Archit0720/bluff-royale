/** Original, fully synthesised UI / game sound effects. */
import type { Synth } from './audio-synth';

export type SfxName =
  | 'tap' | 'confirm' | 'deal' | 'bet' | 'fold' | 'win' | 'turn' | 'reveal'
  | 'card' | 'flip' | 'shuffle' | 'chip' | 'coin' | 'success' | 'error' | 'lose'
  | 'tick' | 'pop' | 'capture' | 'sweep' | 'draw' | 'guess' | 'correct'
  | 'whoosh' | 'join';

/** pv = per-call pitch humanisation factor (about +-8 cents). */
type Recipe = (s: Synth, t: number, pv: number) => void;

const r = Math.random;
const semi = (n: number) => 2 ** (n / 12);

/** warm note: sine plus a faint octave triangle */
function soft(s: Synth, f: number, t: number, vol: number, dur: number) {
  s.osc(f, t, { vol, dur, a: 0.006 });
  s.osc(f * 2, t, { type: 'triangle', vol: vol * 0.22, dur: dur * 0.6, a: 0.006 });
}

/** glassy bell with inharmonic partials */
function bell(s: Synth, f: number, t: number, vol: number, dur: number) {
  s.osc(f, t, { vol, dur, a: 0.003 });
  s.osc(f * 2.76, t, { vol: vol * 0.22, dur: dur * 0.5, a: 0.002 });
  s.osc(f * 5.4, t, { vol: vol * 0.07, dur: dur * 0.25, a: 0.002 });
}

/** metallic coin / chip ping */
function ping(s: Synth, f: number, t: number, vol: number, dur: number) {
  const partials: Array<[number, number]> = [[1, 1], [2.76, 0.55], [5.4, 0.3], [8.93, 0.14]];
  partials.forEach(([ratio, v], i) => {
    s.osc(f * ratio, t, { type: 'sine', vol: vol * v, dur: dur / (1 + i * 0.9), a: 0.001 });
  });
}

function flick(s: Synth, t: number, vol: number, pv: number) {
  s.noiseHit(t, { f: 3800 * pv, to: 1400, q: 0.9, vol: vol * 0.6, dur: 0.07, a: 0.002 });
  s.osc(150 * pv, t, { vol: vol * 0.45, dur: 0.045, to: 70, a: 0.002 });
}

function thud(s: Synth, t: number, vol: number, f: number) {
  s.osc(f, t, { vol, dur: 0.1, to: f * 0.5, lp: 600, a: 0.003 });
  s.noiseHit(t, { kind: 'lowpass', f: 500, to: 150, vol: vol * 0.5, dur: 0.06, a: 0.002 });
}

const RECIPES: Record<SfxName | 'hit', Recipe> = {
  tap: (s, t, pv) => {
    s.osc(1000 * pv, t, { vol: 0.28, dur: 0.03, to: 620 * pv, a: 0.001 });
    s.noiseHit(t, { f: 2400, q: 2, vol: 0.1, dur: 0.012, a: 0.0005 });
  },
  confirm: (s, t, pv) => {
    soft(s, 523.25 * pv, t, 0.22, 0.22);
    soft(s, 783.99 * pv, t + 0.085, 0.24, 0.32);
  },
  deal: (s, t, pv) => {
    flick(s, t, 0.55, pv);
  },
  card: (s, t, pv) => {
    flick(s, t, 0.4, pv * 1.08);
  },
  flip: (s, t, pv) => {
    s.noiseHit(t, { f: 700 * pv, to: 4200, q: 0.7, vol: 0.34, dur: 0.12, a: 0.04 });
    s.osc(1800 * pv, t + 0.15, { vol: 0.08, dur: 0.015, a: 0.001 });
  },
  shuffle: (s, t) => {
    for (let i = 0; i < 14; i += 1) {
      const at = t + i * 0.026 + (r() - 0.5) * 0.008;
      s.noiseHit(at, { f: 2000 + r() * 2600, q: 1.1, vol: 0.12 + r() * 0.08, dur: 0.03, a: 0.002 });
    }
    s.noiseHit(t, { kind: 'lowpass', f: 700, vol: 0.12, dur: 0.38, a: 0.05 });
  },
  chip: (s, t, pv) => {
    [0, 0.04, 0.078].forEach((at, i) => {
      ping(s, (2100 + r() * 500) * pv * (1 + i * 0.03), t + at + (r() - 0.5) * 0.006, 0.075, 0.16);
    });
  },
  coin: (s, t, pv) => {
    ping(s, 1568 * pv, t, 0.1, 0.12);
    ping(s, 2093 * pv, t + 0.07, 0.11, 0.4);
  },
  bet: (s, t, pv) => {
    thud(s, t, 0.2, 200 * pv);
    [0.03, 0.07].forEach((at) => ping(s, (2000 + r() * 400) * pv, t + at, 0.07, 0.15));
  },
  fold: (s, t, pv) => {
    s.noiseHit(t, { kind: 'lowpass', f: 1200, to: 180, q: 0.5, vol: 0.3, dur: 0.3, a: 0.02 });
    s.osc(230 * pv, t, { vol: 0.17, dur: 0.3, to: 90, a: 0.01 });
  },
  win: (s, t, pv) => {
    [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i, all) => {
      soft(s, f * pv, t + i * 0.075, 0.2, i === all.length - 1 ? 0.9 : 0.35);
    });
    for (let i = 0; i < 5; i += 1) {
      s.osc((2093 + r() * 2000) * pv, t + 0.3 + i * 0.06 + r() * 0.03, { vol: 0.04, dur: 0.25, a: 0.002 });
    }
  },
  lose: (s, t, pv) => {
    [392, 349.23, 311.13, 261.63].forEach((f, i) => {
      s.osc(f * pv, t + i * 0.17, { vol: 0.2, dur: i === 3 ? 0.7 : 0.4, a: 0.01, lp: 1300 });
      s.osc(f * pv * 2, t + i * 0.17, { type: 'triangle', vol: 0.04, dur: 0.3, a: 0.01, lp: 1300 });
    });
  },
  turn: (s, t, pv) => {
    bell(s, 880 * pv, t, 0.2, 0.45);
    bell(s, 1174.66 * pv, t + 0.11, 0.2, 0.6);
  },
  reveal: (s, t, pv) => {
    s.noiseHit(t, { f: 300, to: 3200, q: 0.8, vol: 0.32, dur: 0.05, a: 0.38 });
    s.osc(220 * pv, t, { type: 'triangle', vol: 0.1, dur: 0.05, a: 0.38, to: 660 * pv, glide: 0.4 });
    const hit = t + 0.42;
    s.osc(120, hit, { vol: 0.45, dur: 0.35, to: 45, a: 0.003 });
    s.noiseHit(hit, { kind: 'lowpass', f: 900, to: 200, vol: 0.25, dur: 0.2, a: 0.002 });
    bell(s, 659.25 * pv, hit, 0.12, 0.7);
    bell(s, 987.77 * pv, hit + 0.02, 0.09, 0.7);
  },
  hit: (s, t) => {
    s.osc(100, t, { vol: 0.5, dur: 0.4, to: 40, a: 0.003 });
    s.noiseHit(t, { kind: 'lowpass', f: 600, to: 100, vol: 0.3, dur: 0.25, a: 0.002 });
  },
  tick: (s, t, pv) => {
    s.osc(1700 * pv, t, { vol: 0.24, dur: 0.012, to: 1500, a: 0.0005 });
    s.noiseHit(t, { kind: 'highpass', f: 5000, vol: 0.08, dur: 0.006, a: 0.0005 });
  },
  pop: (s, t, pv) => {
    s.osc(320 * pv, t, { vol: 0.32, dur: 0.07, to: 1000 * pv, a: 0.002 });
    s.noiseHit(t, { f: 3000, vol: 0.05, dur: 0.01, a: 0.001 });
  },
  success: (s, t, pv) => {
    [659.25, 783.99, 1046.5].forEach((f, i) => soft(s, f * pv, t + i * 0.07, 0.2, i === 2 ? 0.6 : 0.25));
    s.osc(3136 * pv, t + 0.2, { vol: 0.05, dur: 0.3, a: 0.002 });
  },
  error: (s, t, pv) => {
    thud(s, t, 0.38, 140 * pv);
    thud(s, t + 0.12, 0.34, 115 * pv);
  },
  capture: (s, t, pv) => {
    thud(s, t, 0.4, 180 * pv);
    s.noiseHit(t, { f: 3000, to: 1200, vol: 0.2, dur: 0.06, a: 0.002 });
    ping(s, 1800 * pv, t + 0.045, 0.09, 0.3);
  },
  sweep: (s, t, pv) => {
    [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26].forEach((n, i, all) => {
      const last = i === all.length - 1;
      bell(s, 659.25 * semi(n) * pv, t + i * 0.038, last ? 0.12 : 0.08, last ? 0.8 : 0.25);
    });
  },
  draw: (s, t) => {
    for (let i = 0; i < 5; i += 1) {
      s.noiseHit(t + i * 0.022 + r() * 0.008, {
        f: 4500 + r() * 1500, q: 1.2, vol: 0.07 + r() * 0.06, dur: 0.03, a: 0.004,
      });
    }
  },
  guess: (s, t, pv) => {
    s.osc(620 * pv, t, { type: 'triangle', vol: 0.28, dur: 0.08, to: 760 * pv, lp: 2500, a: 0.003 });
  },
  correct: (s, t, pv) => {
    bell(s, 987.77 * pv, t, 0.22, 0.4);
    bell(s, 1318.51 * pv, t + 0.12, 0.24, 0.7);
  },
  whoosh: (s, t, pv) => {
    s.noiseHit(t, { f: 250 * pv, to: 2600, q: 0.8, vol: 0.33, dur: 0.2, a: 0.15 });
  },
  join: (s, t, pv) => {
    soft(s, 587.33 * pv, t, 0.2, 0.9);
    soft(s, 880 * pv, t + 0.09, 0.18, 1.0);
  },
};

export function playSfx(s: Synth, name: SfxName | 'hit', t: number, pv: number) {
  const recipe = RECIPES[name];
  if (recipe) recipe(s, t, pv);
}
