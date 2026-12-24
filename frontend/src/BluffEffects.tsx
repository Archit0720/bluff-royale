import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { haptic } from './haptics';
import './bluff.css';

export const SUIT_SYMBOL: Record<string, string> = { H: '♥', D: '♦', C: '♣', S: '♠' };
const SUIT_NAME: Record<string, string> = { H: 'hearts', D: 'diamonds', C: 'clubs', S: 'spades' };
const RANK_NAME: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack' };

export function cardLabel(card: string) {
  const rank = card.slice(0, -1);
  const suit = card.slice(-1);
  return `${RANK_NAME[rank] || rank} of ${SUIT_NAME[suit] || suit}`;
}

export type Cue = (name: string) => void;

/** True when the OS asks for reduced motion. Re-evaluated on change. */
export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => (
    typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ));
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const listener = () => setReduced(query.matches);
    query.addEventListener?.('change', listener);
    return () => query.removeEventListener?.('change', listener);
  }, []);
  return reduced;
}

/* ------------------------------------------------------------------ */
/* In-app confirm dialog (replaces window.confirm)                     */
/* ------------------------------------------------------------------ */
export function ConfirmDialog({
  title,
  body,
  confirmLabel = 'CONFIRM',
  cancelLabel = 'CANCEL',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Tab') {
      const first = cancelRef.current;
      const last = confirmRef.current;
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  return (
    <div className="bl-confirm-scrim" onKeyDown={onKeyDown} onClick={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div className="bl-confirm" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`}>
        <h2 id={`${id}-t`}>{title}</h2>
        <p id={`${id}-d`}>{body}</p>
        <div className="bl-confirm-actions">
          <button type="button" className="dark" ref={cancelRef} onClick={onCancel}>{cancelLabel}</button>
          <button type="button" ref={confirmRef} className={danger ? 'bl-danger' : 'gold'} disabled={busy} onClick={onConfirm}>{busy ? 'PLEASE WAIT…' : confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Confetti                                                           */
/* ------------------------------------------------------------------ */
export function Confetti({ count = 54 }: { count?: number }) {
  const pieces = useMemo(() => Array.from({ length: count }, (_, i) => ({
    left: Math.random() * 100,
    delay: Math.random() * 0.9,
    dur: 2.2 + Math.random() * 1.8,
    drift: (Math.random() - 0.5) * 220,
    spin: 360 + Math.random() * 720,
    hue: ['#e3b94f', '#ffda82', '#f4ecd7', '#bd3d37', '#3fbf86'][i % 5],
    w: 6 + Math.random() * 6,
  })), [count]);
  return (
    <div className="bl-confetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <i key={i} style={{ left: `${p.left}%`, width: p.w, height: p.w * 1.6, background: p.hue, animationDelay: `${p.delay}s`, animationDuration: `${p.dur}s`, '--drift': `${p.drift}px`, '--spin': `${p.spin}deg` } as CSSProperties} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Dramatic bluff reveal                                               */
/* ------------------------------------------------------------------ */
export type RevealData = {
  key: string;
  challenger: string;
  challenged: string;
  loser: string;
  wasBluff: boolean;
  pile: number;
  cards: string[];
  claimRank: string | null;
  iAmChallenger: boolean;
  iAmChallenged: boolean;
  iLost: boolean;
};

export function BluffReveal({ data, fx, onCue, onDone }: { data: RevealData; fx: boolean; onCue: Cue; onDone: () => void }) {
  const [phase, setPhase] = useState<'call' | 'flip' | 'result'>(fx ? 'call' : 'result');
  const [flipped, setFlipped] = useState(fx ? 0 : data.cards.length);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useEffect(() => {
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    if (!fx) {
      haptic(data.wasBluff ? 'reveal' : 'tap');
      onCue(data.wasBluff ? 'reveal' : 'correct');
      at(3600, () => doneRef.current());
    } else {
      onCue('whoosh');
      haptic('warning');
      at(900, () => {
        setPhase('flip');
        haptic('reveal');
      });
      data.cards.forEach((_, index) => at(1100 + index * 420, () => {
        setFlipped(index + 1);
        onCue('flip');
        haptic('tick');
      }));
      const resultAt = 1100 + data.cards.length * 420 + 650;
      at(resultAt, () => {
        setPhase('result');
        onCue(data.wasBluff ? 'reveal' : 'correct');
        if (data.iLost) haptic('lose');
        else if (data.iAmChallenger || data.iAmChallenged) haptic('win');
        else haptic('reveal');
      });
      at(resultAt + 3000, () => doneRef.current());
    }
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [data.key]);

  const verdictTitle = data.wasBluff ? 'BLUFF CAUGHT!' : 'THE CLAIM WAS TRUE';
  return (
    <div className={`bl-reveal ${fx ? 'bl-fx' : ''} ${phase} ${data.wasBluff ? 'caught' : 'honest'}`} role="status" aria-live="assertive" onClick={() => doneRef.current()}>
      <div className="bl-reveal-card">
        {phase === 'call' && <h2 className="bl-reveal-call">{data.challenger} calls BLUFF!</h2>}
        {phase !== 'call' && (
          <>
            <p className="bl-reveal-sub">
              {data.challenged} claimed {data.claimRank ? <b>{data.claimRank}</b> : 'a rank'}
            </p>
            <div className="bl-reveal-cards" aria-label={`Revealed cards: ${data.cards.map(cardLabel).join(', ')}`}>
              {data.cards.map((card, index) => {
                const up = index < flipped;
                const suit = card.slice(-1);
                const match = data.claimRank ? card.slice(0, -1) === data.claimRank : true;
                return (
                  <span key={`${card}-${index}`} className={`bl-flip${up ? ' up' : ''}${up && !match ? ' wrong' : ''}${'HD'.includes(suit) ? ' red' : ''}`} style={{ '--i': index } as CSSProperties}>
                    <span className="bl-flip-inner">
                      <span className="bl-flip-back" aria-hidden="true">{SUIT_SYMBOL.S}</span>
                      <span className="bl-flip-front"><em>{card.slice(0, -1)}</em><b>{SUIT_SYMBOL[suit]}</b></span>
                    </span>
                  </span>
                );
              })}
            </div>
          </>
        )}
        {phase === 'result' && (
          <div className="bl-reveal-verdict">
            <strong>{verdictTitle}</strong>
            <span>{data.loser} picks up {data.pile} {data.pile === 1 ? 'card' : 'cards'}</span>
            {fx && data.wasBluff && <i className="bl-burst" aria-hidden="true" />}
          </div>
        )}
      </div>
      {fx && phase === 'result' && data.wasBluff && <Confetti count={26} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Table ready / deal intro                                           */
/* ------------------------------------------------------------------ */
export function DealIntro({ players, fx }: { players: number; fx: boolean }) {
  return (
    <div className={`bl-deal-intro${fx ? ' bl-fx' : ''}`} role="status" aria-live="polite">
      <div className="bl-deal-stack" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => <i key={i} style={{ '--i': i } as CSSProperties}>{SUIT_SYMBOL.S}</i>)}
      </div>
      <span className="eyebrow">{players} PLAYERS SEATED</span>
      <h2>TABLE READY</h2>
      <p>Dealing the cards · the A{SUIT_SYMBOL.S} opens</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Podium                                                             */
/* ------------------------------------------------------------------ */
export type PodiumEntry = { id: string; name: string; picture?: string | null };

function Face({ entry }: { entry: PodiumEntry }) {
  return entry.picture
    ? <img src={entry.picture} alt="" referrerPolicy="no-referrer" />
    : <span aria-hidden="true">{entry.name.slice(0, 1).toUpperCase() || '?'}</span>;
}

export function Podium({ entries, selfId, fx }: { entries: PodiumEntry[]; selfId: string; fx: boolean }) {
  const top = entries.slice(0, 3);
  const rest = entries.slice(3);
  const display = [top[1], top[0], top[2]].map((entry, slot) => ({ entry, place: [2, 1, 3][slot] })).filter((item) => item.entry);
  const ordinal = (n: number) => `${n}${n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
  return (
    <div className={`bl-podium-wrap${fx ? ' bl-fx' : ''}`}>
      <ol className="bl-podium" aria-label="Top finishers">
        {display.map(({ entry, place }) => (
          <li key={entry.id} className={`bl-pod place-${place}${entry.id === selfId ? ' me' : ''}`}>
            {place === 1 && <span className="bl-crown" aria-hidden="true">{'♛'}</span>}
            <span className="bl-pod-face"><Face entry={entry} /></span>
            <b title={entry.name}>{entry.id === selfId ? `${entry.name} (you)` : entry.name}</b>
            <span className="bl-pod-step"><strong>{ordinal(place)}</strong>{place === 1 && <small>CHAMPION</small>}</span>
          </li>
        ))}
      </ol>
      {rest.length > 0 && (
        <ol className="bl-rest" start={4}>
          {rest.map((entry, index) => (
            <li key={entry.id} className={entry.id === selfId ? 'me' : ''}>
              <b>{ordinal(index + 4)}</b>
              <span className="bl-rest-face"><Face entry={entry} /></span>
              <span className="bl-rest-name">{entry.name}{entry.id === selfId ? ' (you)' : ''}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
