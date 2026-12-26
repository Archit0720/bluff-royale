import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import PlayerActionMenu from './PlayerActionMenu';

export type Pos = 'bottom' | 'left' | 'top' | 'right';

/** True unless the OS asks for reduced motion or the in-app toggle is off. */
export function motionAllowed() {
  try {
    if (window.localStorage.getItem('br_motion') === 'off') return false;
  } catch { /* storage blocked: keep motion on */ }
  return !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

export function useMedia(query: string) {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const onChange = () => setMatches(list.matches);
    onChange();
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** Animated number that eases to its new value (instant when motion is off). */
export function CountUp({ value, motion }: { value: number; motion: boolean }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (!motion || from.current === value) {
      from.current = value;
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / 750);
      const eased = 1 - Math.pow(1 - p, 3);
      setShown(Math.round(a + (value - a) * eased));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      from.current = value;
    };
  }, [value, motion]);
  return <>{shown}</>;
}

/** Accessible modal / bottom sheet: role=dialog, Esc, focus trap + restore, scroll lock. */
export function Sheet({ title, onClose, children, className = '' }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const body = document.body;
    const oldOverflow = body.style.overflow;
    body.style.overflow = 'hidden';
    const node = ref.current;
    const focusables = () => Array.from(node?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])') || []);
    const first = node?.querySelector<HTMLElement>('[data-autofocus]') || focusables()[0] || node;
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const list = focusables();
      if (!list.length) {
        event.preventDefault();
        return;
      }
      const head = list[0];
      const tail = list[list.length - 1];
      if (event.shiftKey && document.activeElement === head) {
        event.preventDefault();
        tail.focus();
      } else if (!event.shiftKey && document.activeElement === tail) {
        event.preventDefault();
        head.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      body.style.overflow = oldOverflow;
      previous?.focus?.();
    };
  }, []);
  return (
    <div className="seep-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`seep-sheet ${className}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={ref}>
        <div className="seep-sheet-grip" aria-hidden="true" />
        <header className="seep-sheet-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="seep-sheet-close" aria-label="Close" onClick={onClose}>✕</button>
        </header>
        <div className="seep-sheet-body">{children}</div>
      </div>
    </div>
  );
}

const RING = 2 * Math.PI * 20;

/** A seat: avatar button (opens the profile menu) with a live clock ring and thinking dots. */
export function Seat({
  player, pos, isSelf, ownTeam, gameId, active, frac, urgent, motion,
}: {
  player: any; pos: Pos; isSelf: boolean; gameId: string; active: boolean; frac: number; urgent: boolean; motion: boolean;
  ownTeam?: number;
}) {
  const style = { '--frac': frac } as CSSProperties;
  const side = ownTeam == null
    ? `seep-side-${player.team === 0 ? 'blue' : 'red'}`
    : player.team === ownTeam ? 'seep-side-own' : 'seep-side-opponent';
  return (
    <div className={`seep-seat seep-seat-${pos} seep-team-${player.team === 0 ? 'one' : 'two'} ${side}${active ? ' seep-seat-active' : ''}${urgent ? ' seep-seat-urgent' : ''}${isSelf ? ' seep-seat-self' : ''}`} style={style}>
      <PlayerActionMenu player={player} gameType="seep" roomCode={gameId} isSelf={isSelf} isBot={player.is_bot} picture={player.picture} className="seep-seat-menu">
        <span className="seep-avatar">
          <svg viewBox="0 0 48 48" aria-hidden="true">
            <circle className="seep-ring-bg" cx="24" cy="24" r="20" />
            <circle className="seep-ring" cx="24" cy="24" r="20" strokeDasharray={RING} strokeDashoffset={active ? RING * (1 - frac) : RING} />
          </svg>
          {player.picture
            ? <img src={player.picture} alt="" referrerPolicy="no-referrer" />
            : <em>{String(player.name || '?').slice(0, 1).toUpperCase()}</em>}
        </span>
      </PlayerActionMenu>
      <div className="seep-seat-info">
        <b>{isSelf ? 'YOU' : player.name}</b>
        <small>TEAM {player.team + 1}</small>
        {active && !isSelf && (
          <span className="seep-thinking" role="img" aria-label={`${player.name} is thinking`}>
            <i /><i /><i />
          </span>
        )}
      </div>
      {motion && active && <span className="seep-seat-glow" aria-hidden="true" />}
    </div>
  );
}

/** Auto next-deal countdown ring (quick match). */
export function DealRing({ at, total = 9 }: { at: number; total?: number }) {
  const [left, setLeft] = useState(total);
  const skew = useRef<number | null>(null);
  useEffect(() => {
    const read = () => {
      const raw = at - Date.now() / 1000;
      if (skew.current === null) skew.current = raw > total + 2 || raw < -2 ? raw - total : 0;
      setLeft(Math.max(0, Math.min(total, raw - skew.current)));
    };
    read();
    const timer = window.setInterval(read, 200);
    return () => window.clearInterval(timer);
  }, [at, total]);
  const r = 22;
  const c = 2 * Math.PI * r;
  return (
    <div className="seep-deal-ring" role="timer" aria-label={`Next deal in ${Math.ceil(left)} seconds`}>
      <svg viewBox="0 0 52 52" aria-hidden="true">
        <circle className="seep-ring-bg" cx="26" cy="26" r={r} />
        <circle className="seep-ring" cx="26" cy="26" r={r} strokeDasharray={c} strokeDashoffset={c * (1 - left / total)} />
      </svg>
      <b>{Math.ceil(left)}</b>
    </div>
  );
}

export function Confetti({ count = 36 }: { count?: number }) {
  return (
    <div className="seep-confetti" aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <i
          key={i}
          className={`seep-confetti-${i % 5}`}
          style={{
            left: `${(i * 37) % 100}%`,
            animationDelay: `${(i % 9) * 0.13}s`,
            animationDuration: `${2.6 + (i % 5) * 0.35}s`,
            '--drift': `${((i * 53) % 90) - 45}px`,
            '--spin': `${360 + (i % 4) * 180}deg`,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}
