/**
 * PlayAdda audio engine: 100% procedural (Web Audio), no samples, no network.
 *
 * Graph:  music moods -> lowpass -> musicBus ─┐
 *         sfx voices  ->            sfxBus  ─┼-> master -> compressor -> out
 *         both buses feed a shared synthetic reverb ─┘
 */
import { useCallback, useEffect, useRef } from 'react';
import { Music, MOOD_LEVEL, type Mood } from './audio-music';
import { playSfx, type SfxName } from './audio-sfx';
import {
  Synth, audioContextCtor, makeNoiseBuffer, makeReverbImpulse,
} from './audio-synth';

export type UiSound = SfxName;

const MUSIC_KEY = 'br_music_vol';
const SFX_KEY = 'br_sfx_vol';
const MOODS: Mood[] = ['menu', 'table', 'tense'];

function readVol(key: string, fallback: number) {
  try {
    const raw = localStorage.getItem(key);
    if (raw !== null) {
      const n = Number(raw);
      if (Number.isFinite(n)) return Math.max(0, Math.min(100, n));
    }
  } catch { /* storage blocked */ }
  return fallback;
}

// music is deliberately capped well below the SFX bus
const musicGain = (v: number) => (v / 100) ** 1.6 * 0.38;
const sfxGain = (v: number) => (v / 100) ** 1.3 * 0.9;

class Engine {
  enabled = false;
  atTable = false;
  tension = false;
  private boostUntil = 0;
  private boostTimer = 0;
  private ctx: AudioContext | null = null;
  private broken = false;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private moodGains = {} as Record<Mood, GainNode>;
  private sfx: Synth | null = null;
  private music: Music | null = null;
  private timer = 0;
  private mood: Mood | null = null;
  private musicVol = readVol(MUSIC_KEY, 60);
  private sfxVol = readVol(SFX_KEY, 80);
  private last = new Map<string, number>();

  private build(): AudioContext | null {
    if (this.ctx && this.ctx.state !== 'closed') return this.ctx;
    const Ctor = audioContextCtor();
    if (!Ctor || this.broken) return null;
    try {
      const ctx = new Ctor();
      const noise = makeNoiseBuffer(ctx);
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 6;
      comp.attack.value = 0.004;
      comp.release.value = 0.22;
      const master = ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(comp);
      comp.connect(ctx.destination);

      const reverb = ctx.createConvolver();
      reverb.buffer = makeReverbImpulse(ctx);
      const reverbOut = ctx.createGain();
      reverbOut.gain.value = 0.9;
      reverb.connect(reverbOut);
      reverbOut.connect(master);

      const musicLp = ctx.createBiquadFilter();
      musicLp.type = 'lowpass';
      musicLp.frequency.value = 5200;
      const musicBus = ctx.createGain();
      musicBus.gain.value = musicGain(this.musicVol);
      musicLp.connect(musicBus);
      musicBus.connect(master);
      const musicSend = ctx.createGain();
      musicSend.gain.value = 0.4;
      musicBus.connect(musicSend);
      musicSend.connect(reverb);

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = sfxGain(this.sfxVol);
      sfxBus.connect(master);
      const sfxSend = ctx.createGain();
      sfxSend.gain.value = 0.14;
      sfxBus.connect(sfxSend);
      sfxSend.connect(reverb);

      const gains = {} as Record<Mood, GainNode>;
      MOODS.forEach((m) => {
        const g = ctx.createGain();
        g.gain.value = 0;
        g.connect(musicLp);
        gains[m] = g;
      });

      this.ctx = ctx;
      this.master = master;
      this.musicBus = musicBus;
      this.sfxBus = sfxBus;
      this.moodGains = gains;
      this.sfx = new Synth(ctx, noise, sfxBus, 16);
      this.music = new Music(new Synth(ctx, noise, musicLp, 64), gains);
      this.mood = null;
      ctx.onstatechange = () => this.sync();
      master.gain.setTargetAtTime(0.85, ctx.currentTime, 0.05);
      return ctx;
    } catch (error) {
      this.broken = true;
      console.warn('Audio is unavailable.', error);
      return null;
    }
  }

  setEnabled(on: boolean) {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) this.sync();
    else this.dispose();
  }

  setAtTable(v: boolean) {
    this.atTable = v;
    this.sync();
  }

  setTension(v: boolean) {
    this.tension = v;
    this.sync();
  }

  /** briefly raise tension (e.g. a challenge was called) */
  boost(ms: number) {
    this.boostUntil = performance.now() + ms;
    window.clearTimeout(this.boostTimer);
    this.boostTimer = window.setTimeout(() => this.sync(), ms + 50);
    this.sync();
  }

  setVolumes(music?: number, sfx?: number) {
    if (typeof music === 'number' && Number.isFinite(music)) this.musicVol = Math.max(0, Math.min(100, music));
    if (typeof sfx === 'number' && Number.isFinite(sfx)) this.sfxVol = Math.max(0, Math.min(100, sfx));
    try {
      if (this.ctx && this.musicBus && this.sfxBus) {
        const now = this.ctx.currentTime;
        this.musicBus.gain.setTargetAtTime(musicGain(this.musicVol), now, 0.06);
        this.sfxBus.gain.setTargetAtTime(sfxGain(this.sfxVol), now, 0.06);
      }
    } catch { /* ignore */ }
  }

  /** called from a user gesture: create / resume the context */
  unlock() {
    if (!this.enabled) return;
    const ctx = this.build();
    if (!ctx) return;
    if (ctx.state !== 'running') {
      try { void ctx.resume().then(() => this.sync(), () => undefined); } catch { /* ignore */ }
    }
    this.sync();
  }

  visibility() {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;
    try {
      if (document.hidden) {
        this.stopTimer();
        void ctx.suspend().catch(() => undefined);
      } else if (this.enabled) {
        void ctx.resume().then(() => this.sync(), () => undefined);
      }
    } catch { /* ignore */ }
  }

  private wantMood(): Mood {
    if (!this.atTable) return 'menu';
    return this.tension || performance.now() < this.boostUntil ? 'tense' : 'table';
  }

  private stopTimer() {
    if (this.timer) window.clearInterval(this.timer);
    this.timer = 0;
  }

  private sync() {
    const ctx = this.ctx;
    const music = this.music;
    if (!this.enabled || !ctx || !music || ctx.state === 'closed') return;
    const running = ctx.state === 'running' && !document.hidden;
    if (!running) {
      this.stopTimer();
      return;
    }
    const want = this.wantMood();
    const now = ctx.currentTime;
    if (this.mood !== want) {
      const first = this.mood === null;
      try {
        MOODS.forEach((m) => {
          const p = this.moodGains[m].gain;
          p.cancelScheduledValues(now);
          p.setTargetAtTime(m === want ? MOOD_LEVEL[m] : 0, now, m === want ? (first ? 1.2 : 0.7) : 0.45);
        });
      } catch { /* ignore */ }
      if (first) music.start(now + 0.1, want);
      else music.setMood(want, now + 0.1);
      this.mood = want;
    }
    if (!this.timer) {
      this.timer = window.setInterval(() => {
        try { music.pump(); } catch { /* never throw from a timer */ }
      }, 100);
    }
  }

  play(sound: SfxName | 'hit') {
    if (!this.enabled) return;
    const ctx = this.build();
    if (!ctx) return;
    const nowMs = performance.now();
    if (nowMs - (this.last.get(sound) ?? -1e9) < 40) return; // no machine-gunning
    this.last.set(sound, nowMs);
    const fire = () => {
      if (!this.enabled || !this.sfx || ctx.state !== 'running') return;
      const cents = (Math.random() - 0.5) * 16;
      try {
        playSfx(this.sfx, sound, ctx.currentTime + 0.004 + Math.random() * 0.004, 2 ** (cents / 1200));
      } catch { /* ignore */ }
    };
    if (ctx.state === 'running') fire();
    else {
      try { void ctx.resume().then(fire, () => undefined); } catch { /* ignore */ }
    }
  }

  /** silence everything and release every node */
  dispose() {
    this.stopTimer();
    window.clearTimeout(this.boostTimer);
    const ctx = this.ctx;
    const master = this.master;
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.sfx = null;
    this.music = null;
    this.mood = null;
    if (!ctx || ctx.state === 'closed') return;
    ctx.onstatechange = null;
    try { master?.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.02); } catch { /* ignore */ }
    window.setTimeout(() => {
      try { void ctx.close().catch(() => undefined); } catch { /* ignore */ }
    }, 160);
  }
}

const engine = new Engine();

export function useRoyaleAudio(
  enabled: boolean,
  atTable: boolean,
  pileSize: number,
  eventSignature = '',
) {
  const previous = useRef(-1);
  const lastSignature = useRef('');

  const playUiSound = useCallback((sound: UiSound = 'tap') => engine.play(sound), []);

  useEffect(() => {
    engine.setEnabled(enabled);
    if (!enabled) return undefined;
    const unlock = () => engine.unlock();
    const visibility = () => engine.visibility();
    const settings = (event: Event) => {
      const detail = (event as CustomEvent<{ music?: number; sfx?: number }>).detail;
      if (detail) engine.setVolumes(detail.music, detail.sfx);
    };
    const options = { passive: true } as const;
    window.addEventListener('pointerdown', unlock, options);
    window.addEventListener('touchend', unlock, options);
    window.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('br-audio-settings', settings);
    engine.unlock();
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('touchend', unlock);
      window.removeEventListener('keydown', unlock);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('br-audio-settings', settings);
    };
  }, [enabled]);

  useEffect(() => {
    engine.setAtTable(atTable);
  }, [atTable, enabled]);

  useEffect(() => {
    if (enabled && atTable && previous.current >= 0 && pileSize > previous.current) engine.play('card');
    previous.current = atTable ? pileSize : -1;
  }, [enabled, atTable, pileSize]);

  useEffect(() => {
    if (!atTable) {
      lastSignature.current = eventSignature;
      return;
    }
    if (!enabled || !eventSignature || eventSignature === lastSignature.current) return;
    lastSignature.current = eventSignature;
    const [type, variant] = eventSignature.split(':');
    switch (type) {
      case 'play': engine.play('card'); break;
      case 'skip': engine.play('pop'); break;
      case 'challenge':
        engine.boost(7000);
        engine.play('reveal');
        window.setTimeout(() => engine.play(variant === 'bluff' ? 'hit' : 'correct'), 430);
        break;
      case 'pause': engine.play('whoosh'); break;
      case 'timeout_pause': engine.play('error'); break;
      case 'resume': engine.play('confirm'); break;
      case 'leave': engine.play('fold'); break;
      case 'finished': engine.play(variant === 'lose' ? 'lose' : 'win'); break;
      case 'close_round': engine.play('sweep'); break;
      default: break;
    }
  }, [enabled, atTable, eventSignature]);

  useEffect(() => () => engine.setEnabled(false), []);

  return playUiSound;
}

/** Raise the music tension (last seconds, critical moments) while `active`. */
export function useTension(active: boolean) {
  useEffect(() => {
    engine.setTension(active);
    return () => engine.setTension(false);
  }, [active]);
}
