import { useCallback, useEffect, useRef } from 'react';

export type UiSound =
  | 'tap'
  | 'confirm'
  | 'deal'
  | 'bet'
  | 'fold'
  | 'win'
  | 'turn'
  | 'reveal';

export function useRoyaleAudio(
  enabled: boolean,
  atTable: boolean,
  pileSize: number,
  eventSignature = '',
) {
  const context = useRef<AudioContext | null>(null);
  const previous = useRef(-1);

  const playUiSound = useCallback((sound: UiSound = 'tap') => {
    if (!enabled) return;
    if (!context.current || context.current.state === 'closed') {
      context.current = new AudioContext();
    }
    const audio = context.current;
    const sounds: Record<UiSound, number[]> = {
      tap: [659.25, 880],
      confirm: [261.63, 329.63, 392, 523.25],
      deal: [587.33, 440],
      bet: [392, 311.13],
      fold: [246.94, 196],
      win: [523.25, 659.25, 783.99, 1046.5],
      turn: [880, 659.25],
      reveal: [659.25, 783.99, 987.77],
    };
    const notes = sounds[sound];
    const play = () => notes.forEach((note, index) => {
      window.setTimeout(() => {
        if (context.current === audio && audio.state === 'running') {
          tone(
            audio,
            note,
            sound === 'deal' || sound === 'fold' ? .045 : .055,
            sound === 'deal' ? .075 : .14,
            sound === 'deal' ? 'triangle' : 'sine',
          );
        }
      }, index * (sound === 'confirm' || sound === 'win' ? 65 : 35));
    });

    if (audio.state === 'running') {
      play();
    } else {
      void audio.resume().then(play, (error) => {
        console.warn('Could not resume interface audio.', error);
      });
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let beat = 0;
    const unlock = () => {
      if (!context.current || context.current.state === 'closed') {
        context.current = new AudioContext();
      }
      void context.current.resume().catch((error) => {
        console.warn('Could not resume background audio.', error);
      });
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    const interval = window.setInterval(() => {
      const audio = context.current;
      if (!audio || audio.state !== 'running' || document.hidden) return;
      const menuNotes = [261.63, 329.63, 392, 523.25, 392, 329.63, 293.66, 440, 261.63, 392, 493.88, 587.33];
      const tableNotes = [110, 146.83, 130.81, 164.81, 110, 146.83, 123.47, 164.81];
      const note = (atTable ? tableNotes : menuNotes)[beat % 8];
      beat += 1;
      tone(audio, note, atTable ? .018 : .012, atTable ? .34 : .52, 'sine');
      if (atTable && beat % 4 === 0) {
        tone(audio, beat % 8 === 0 ? 82.41 : 98, .018, .16, 'triangle');
        tone(audio, note / 2, .006, .28, 'sine');
      } else if (!atTable && beat % 4 === 0) {
        tone(audio, note * 1.5, .006, .26, 'triangle');
        tone(audio, note / 2, .004, .44, 'sine');
      }
    }, atTable ? 440 : 720);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, [enabled, atTable]);

  useEffect(() => {
    const audio = context.current;
    if (enabled && atTable && previous.current >= 0 && pileSize > previous.current && audio?.state === 'running') {
      tone(audio, 310, .075, .09, 'triangle');
    }
    previous.current = atTable ? pileSize : -1;
  }, [enabled, atTable, pileSize]);

  useEffect(() => {
    if (!enabled || !atTable || !eventSignature) return;
    const audio = context.current;
    if (!audio || audio.state !== 'running') return;
    const [type, variant] = eventSignature.split(':');
    const sounds: Record<string, number[]> = {
      play: [392],
      skip: [294],
      challenge_bluff: [523, 392, 262],
      challenge_truth: [392, 523, 659],
      pause: [330, 247],
      timeout_pause: [330, 247],
      resume: [392, 523],
      leave: [262, 220],
      finished: [523, 659, 784],
      close_round: [440, 554],
    };
    const notes = sounds[type === 'challenge' ? `challenge_${variant}` : type];
    if (!notes) return;
    notes.forEach((note, index) => {
      window.setTimeout(() => {
        if (context.current?.state === 'running') {
          tone(context.current, note, .055, .16, 'triangle');
        }
      }, index * 105);
    });
  }, [enabled, atTable, eventSignature]);

  useEffect(() => () => {
    const audio = context.current;
    context.current = null;
    if (audio && audio.state !== 'closed') {
      void audio.close().catch((error) => {
        console.warn('Could not close the audio context.', error);
      });
    }
  }, []);

  return playUiSound;
}

function tone(
  audio: AudioContext,
  hz: number,
  volume: number,
  duration: number,
  type: OscillatorType,
) {
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const now = audio.currentTime;
  oscillator.type = type;
  oscillator.frequency.value = hz;
  gain.gain.setValueAtTime(.0001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + .03);
  gain.gain.exponentialRampToValueAtTime(.0001, now + duration);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start(now);
  oscillator.stop(now + duration + .01);
  oscillator.onended = () => {
    oscillator.disconnect();
    gain.disconnect();
  };
}
