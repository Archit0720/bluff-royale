import {
  useCallback, useEffect, useId, useMemo, useRef, useState,
  type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode,
} from 'react';
import { api, ApiError } from './api';
import { haptic } from './haptics';
import RoomInvitePanel from './RoomInvitePanel';
import SpectatorList from './SpectatorList';
import PlayerActionMenu from './PlayerActionMenu';
import QuickMatchLobby from './QuickMatchLobby';
import './drawing-guess.css';

type Props = {
  initialName: string;
  initialCode?: string;
  /** Accepts the shared audio names (tap, pop, correct, ...). */
  playSound: (sound?: any) => void;
  onExit: () => void;
  /** Jump straight into a hostless quick-match search on mount. */
  autoQuickMatch?: boolean;
};
type Point = { x: number; y: number };
type Stroke = { points: Point[]; color: string; width: number };
type Session = { gameId: string; playerId: string; spectating?: boolean };

const PLAY_SECONDS = 60;
const CHOOSE_SECONDS = 7;
const RATE_SECONDS = 7;
const MAX_POINTS_PER_STROKE = 150;
const RING = 2 * Math.PI * 22;

const colors = [
  { value: '#16212b', name: 'Ink' },
  { value: '#ef476f', name: 'Rose' },
  { value: '#f78c6b', name: 'Orange' },
  { value: '#ffd166', name: 'Sun' },
  { value: '#06d6a0', name: 'Mint' },
  { value: '#118ab2', name: 'Ocean' },
  { value: '#5b5fef', name: 'Indigo' },
  { value: '#9b5de5', name: 'Violet' },
  { value: '#f15bb5', name: 'Pink' },
  { value: '#ffffff', name: 'Eraser (white)' },
];
const brushSizes = [
  { width: 3, label: 'Fine' },
  { width: 7, label: 'Medium' },
  { width: 14, label: 'Bold' },
];
const quickReactions = ['😂', '😮', '👏', '🔥'];

function motionOn(): boolean {
  try {
    if (localStorage.getItem('br_motion') === 'off') return false;
  } catch { /* storage blocked: keep motion on */ }
  return !(typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function clock(seconds: number) {
  const safe = Math.max(0, seconds || 0);
  return `${String(Math.floor(safe / 60)).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

function errorText(cause: unknown, fallback = 'The request failed.') {
  return cause instanceof ApiError || cause instanceof Error ? cause.message : fallback;
}

/* ───────────────────────── canvas ───────────────────────── */

function drawStroke(
  context: CanvasRenderingContext2D,
  stroke: Stroke,
  width: number,
  height: number,
  limit = stroke.points.length,
) {
  const points = stroke.points;
  const pointCount = Math.min(points.length, limit);
  if (!pointCount) return;
  const scale = Math.max(.55, width / 600);
  context.beginPath();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = stroke.color;
  context.lineWidth = Math.max(1, stroke.width * scale);
  const px = (point: Point) => [point.x * width, point.y * height] as const;
  const [x0, y0] = px(points[0]);
  context.moveTo(x0, y0);
  if (pointCount === 1) {
    context.lineTo(x0 + .1, y0 + .1);
  } else if (pointCount === 2) {
    const [x1, y1] = px(points[1]);
    context.lineTo(x1 + (x1 === x0 && y1 === y0 ? .1 : 0), y1);
  } else {
    for (let index = 1; index < pointCount - 1; index += 1) {
      const [cx, cy] = px(points[index]);
      const [nx, ny] = px(points[index + 1]);
      context.quadraticCurveTo(cx, cy, (cx + nx) / 2, (cy + ny) / 2);
    }
    const [lx, ly] = px(points[pointCount - 1]);
    context.lineTo(lx, ly);
  }
  context.stroke();
}

type Pending = { stroke: Stroke; target: number; failed?: boolean; at: number };

function DrawingCanvas({
  strokes,
  enabled,
  color,
  width,
  animate,
  clearTick,
  label,
  onStroke,
}: {
  strokes: Stroke[];
  enabled: boolean;
  color: string;
  width: number;
  animate: boolean;
  clearTick: number;
  label: string;
  onStroke: (stroke: Stroke) => Promise<boolean>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const size = useRef({ w: 0, h: 0 });
  const live = useRef<Point[]>([]);
  const drawing = useRef<number | null>(null);
  const pending = useRef<Pending[]>([]);
  const anim = useRef<{ from: number; t0: number } | null>(null);
  const seen = useRef(strokes.length);
  const baseCount = useRef(0);
  const baseDirty = useRef(true);
  const frame = useRef(0);
  const latest = useRef({ strokes, color, width, enabled });
  latest.current = { strokes, color, width, enabled };

  const paint = useCallback(() => {
    frame.current = 0;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const { w, h } = size.current;
    if (!w || !h) return;
    const ratio = window.devicePixelRatio || 1;
    const { strokes: all } = latest.current;
    let base = baseCanvasRef.current;
    if (!base) {
      base = document.createElement('canvas');
      baseCanvasRef.current = base;
      baseDirty.current = true;
    }
    const pixelWidth = Math.round(w * ratio);
    const pixelHeight = Math.round(h * ratio);
    if (base.width !== pixelWidth || base.height !== pixelHeight) {
      base.width = pixelWidth;
      base.height = pixelHeight;
      baseDirty.current = true;
    }
    const baseContext = base.getContext('2d');
    if (!baseContext) return;
    if (baseDirty.current) {
      baseContext.setTransform(ratio, 0, 0, ratio, 0, 0);
      baseContext.clearRect(0, 0, w, h);
      all.forEach((stroke) => drawStroke(baseContext, stroke, w, h));
      baseCount.current = all.length;
      baseDirty.current = false;
      anim.current = null;
    }
    const running = anim.current;
    if (!running && baseCount.current < all.length) {
      baseContext.setTransform(ratio, 0, 0, ratio, 0, 0);
      for (let index = baseCount.current; index < all.length; index += 1) {
        drawStroke(baseContext, all[index], w, h);
      }
      baseCount.current = all.length;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, w, h);
    context.drawImage(base, 0, 0, base.width, base.height, 0, 0, w, h);
    const now = performance.now();
    let more = false;
    let offset = 0;
    if (running) {
      for (let index = running.from; index < all.length; index += 1) {
        const stroke = all[index];
        const duration = Math.min(420, 70 + stroke.points.length * 7);
        const progress = (now - running.t0 - offset) / duration;
        offset += duration;
        if (progress >= 1) {
          drawStroke(context, stroke, w, h);
        } else {
          more = true;
          if (progress > 0) {
            drawStroke(context, stroke, w, h, Math.max(2, Math.ceil(progress * stroke.points.length)));
          }
        }
      }
      if (!more) {
        baseContext.setTransform(ratio, 0, 0, ratio, 0, 0);
        for (let index = running.from; index < all.length; index += 1) {
          drawStroke(baseContext, all[index], w, h);
        }
        baseCount.current = all.length;
        anim.current = null;
      }
    }
    pending.current.forEach((item) => {
      if (!item.failed) drawStroke(context, item.stroke, w, h);
    });
    if (live.current.length) {
      drawStroke(context, { points: live.current, color: latest.current.color, width: latest.current.width }, w, h);
    }
    if (more) schedule();
  }, []);

  const schedule = useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(paint);
  }, [paint]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const fit = () => {
      const bounds = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      const w = Math.max(1, bounds.width);
      const h = Math.max(1, bounds.height);
      size.current = { w, h };
      const pw = Math.round(w * ratio);
      const ph = Math.round(h * ratio);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
        baseDirty.current = true;
      }
      schedule();
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [schedule]);

  useEffect(() => {
    const count = strokes.length;
    if (count < baseCount.current) {
      baseDirty.current = true;
      baseCount.current = 0;
      seen.current = count;
      anim.current = null;
      pending.current = [];
    } else if (count < seen.current) {
      seen.current = count;
      anim.current = null;
      pending.current = [];
    } else if (count > seen.current) {
      if (animate && motionOn() && !anim.current) anim.current = { from: baseCount.current, t0: performance.now() };
      seen.current = count;
    }
    const now = performance.now();
    pending.current = pending.current.filter((item) => !item.failed
      && count < item.target && now - item.at < 6000);
    schedule();
  }, [strokes, animate, schedule]);

  useEffect(() => {
    pending.current = [];
    live.current = [];
    baseCount.current = 0;
    baseDirty.current = true;
    anim.current = null;
    schedule();
  }, [clearTick, schedule]);

  useEffect(() => {
    schedule();
  }, [color, width, schedule]);

  function pointFrom(clientX: number, clientY: number, bounds: DOMRect): Point {
    return {
      x: Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (clientY - bounds.top) / bounds.height)),
    };
  }

  function commit(points: Point[]) {
    const stroke: Stroke = {
      points: points.length === 1 ? [points[0], { x: points[0].x, y: points[0].y }] : points,
      color: latest.current.color,
      width: latest.current.width,
    };
    const entry: Pending = {
      stroke,
      target: latest.current.strokes.length + pending.current.length + 1,
      at: performance.now(),
    };
    pending.current.push(entry);
    void onStroke(stroke).then((ok) => {
      if (!ok) entry.failed = true;
      schedule();
    });
  }

  function onPointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (!latest.current.enabled || drawing.current !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* not capturable */ }
    drawing.current = event.pointerId;
    live.current = [pointFrom(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())];
    haptic('tap');
    schedule();
  }

  function onPointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (drawing.current !== event.pointerId) return;
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    const native = event.nativeEvent;
    const batch = typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    const samples = batch.length ? batch : [native];
    samples.forEach((sample) => {
      const next = pointFrom(sample.clientX, sample.clientY, bounds);
      const previous = live.current[live.current.length - 1];
      if (previous && Math.hypot((next.x - previous.x) * bounds.width, (next.y - previous.y) * bounds.height) < 1.5) return;
      live.current.push(next);
      if (live.current.length >= MAX_POINTS_PER_STROKE) {
        const chunk = live.current;
        live.current = [chunk[chunk.length - 1]];
        commit(chunk);
      }
    });
    schedule();
  }

  function finish(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (drawing.current !== event.pointerId) return;
    drawing.current = null;
    const points = live.current;
    live.current = [];
    if (points.length) commit(points);
    schedule();
  }

  return (
    <canvas
      ref={canvasRef}
      className={`dg-canvas${enabled ? ' dg-canvas-active' : ''}`}
      role="img"
      aria-label={label}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
    />
  );
}

/* ───────────────────────── small pieces ───────────────────────── */

function ConfirmDialog({
  title, body, confirmLabel, cancelLabel = 'STAY', onConfirm, onCancel,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      } else if (event.key === 'Tab' && ref.current) {
        const items = Array.from(ref.current.querySelectorAll<HTMLElement>('button:not(:disabled)'));
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
      opener?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="dg-dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
      <div ref={ref} className="dg-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}>
        <h2 id={titleId}>{title}</h2>
        <p id={bodyId}>{body}</p>
        <div className="dg-dialog-actions">
          <button type="button" className="gold" data-autofocus onClick={onCancel}>{cancelLabel}</button>
          <button type="button" className="dark" onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

function Avatar({ player, mark }: { player: { name: string; picture?: string | null }; mark?: ReactNode }) {
  return (
    <span className="dg-avatar">
      {player.picture
        ? <img src={player.picture} alt="" referrerPolicy="no-referrer" />
        : <em>{(player.name || '?').slice(0, 1).toUpperCase()}</em>}
      {mark ? <i className="dg-mark">{mark}</i> : null}
    </span>
  );
}

function Confetti({ count = 46 }: { count?: number }) {
  const bits = useMemo(() => Array.from({ length: count }, (_, index) => ({
    left: (index * 37 + (index % 7) * 11) % 100,
    delay: (index % 12) * 0.12,
    duration: 2.6 + (index % 5) * 0.45,
    drift: ((index * 53) % 80) - 40,
    hue: ['#e3b94f', '#f4ecd7', '#43d5b3', '#f06b58', '#9b5de5', '#118ab2'][index % 6],
    spin: 240 + (index % 6) * 90,
  })), [count]);
  if (!motionOn()) return null;
  return (
    <div className="dg-confetti" aria-hidden="true">
      {bits.map((bit, index) => (
        <i
          key={index}
          style={{
            left: `${bit.left}%`,
            background: bit.hue,
            animationDelay: `${bit.delay}s`,
            animationDuration: `${bit.duration}s`,
            ['--drift' as string]: `${bit.drift}px`,
            ['--spin' as string]: `${bit.spin}deg`,
          }}
        />
      ))}
    </div>
  );
}

function StarRating({
  disabled, value, onRate,
}: { disabled: boolean; value: number | null; onRate: (rating: number) => void }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value || 0;
  return (
    <div className="dg-stars" role="radiogroup" aria-label="Rate this drawing from one to five stars" onPointerLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((rating) => (
        <button
          key={rating}
          type="button"
          role="radio"
          aria-checked={value === rating}
          aria-label={`${rating} star${rating === 1 ? '' : 's'}`}
          className={rating <= shown ? 'on' : ''}
          disabled={disabled || value !== null}
          onPointerEnter={() => setHover(rating)}
          onFocus={() => setHover(rating)}
          onBlur={() => setHover(0)}
          onClick={() => onRate(rating)}
        >★</button>
      ))}
    </div>
  );
}

/* ───────────────────────── main component ───────────────────────── */

export default function DrawingGuess({
  initialName, initialCode = '', playSound, onExit, autoQuickMatch = false,
}: Props) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [session, setSession] = useState<Session | null>(null);
  const [room, setRoom] = useState<any>(null);
  const [game, setGame] = useState<any>(null);
  const [input, setInput] = useState('');
  const [color, setColor] = useState(colors[0].value);
  const [brushWidth, setBrushWidth] = useState(7);
  const [busy, setBusy] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [error, setError] = useState('');
  const [confirmExit, setConfirmExit] = useState(false);
  const [clearArmed, setClearArmed] = useState(false);
  const [clearTick, setClearTick] = useState(0);
  const [gains, setGains] = useState<{ key: number; id: string; delta: number }[]>([]);
  const [burst, setBurst] = useState<{ key: number; name: string; mine: boolean } | null>(null);
  const [unread, setUnread] = useState(0);
  const [calm, setCalm] = useState(!motionOn());

  const pollInFlight = useRef(false);
  const previousPhase = useRef('');
  const feedRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const seenMessages = useRef<Set<string> | null>(null);
  const prevScores = useRef<Record<string, number>>({});
  const prevHint = useRef('');
  const strokeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const autoStarted = useRef(false);
  const gainKey = useRef(0);
  const clearTimer = useRef(0);

  const sfx = useCallback((sound: string) => {
    try { playSound(sound); } catch { /* audio unavailable */ }
  }, [playSound]);

  const resetLocal = useCallback(() => {
    previousPhase.current = '';
    seenMessages.current = null;
    prevScores.current = {};
    prevHint.current = '';
    stick.current = true;
    setUnread(0);
    setGains([]);
    setBurst(null);
    setChatOpen(false);
    setRoom(null);
    setGame(null);
    setInput('');
    setError('');
  }, []);

  const refresh = useCallback(async () => {
    if (!session || pollInFlight.current) return;
    pollInFlight.current = true;
    try {
      const nextRoom = await api.drawingRoom(session.gameId);
      const nextGame = nextRoom.status === 'waiting'
        ? null
        : await api.drawingState(session.gameId);
      setRoom(nextRoom);
      setGame(nextGame);
      setError('');
    } finally {
      pollInFlight.current = false;
    }
  }, [session]);

  const fastPoll = game?.status === 'playing';
  useEffect(() => {
    if (!session) return;
    let active = true;
    const poll = () => {
      refresh().catch((cause) => {
        if (active) setError(errorText(cause, 'Could not refresh the drawing room.'));
      });
    };
    poll();
    const timer = window.setInterval(poll, fastPoll ? 700 : 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [session?.gameId, refresh, fastPoll]);

  /* derived state (safe before the early returns below) */
  const players: any[] = game?.players ?? [];
  const isSpectating = !!(room?.is_spectator || session?.spectating);
  const isDrawer = !isSpectating && !!game?.is_drawer;
  const me = players.find((player) => player.id === session?.playerId);
  const status: string | undefined = game?.status;
  const timeLeft: number = status === 'choosing'
    ? game.selection_time_left
    : status === 'playing' ? game.time_left : status === 'rating' ? game.rating_time_left : 0;
  const totalTime = status === 'choosing' ? CHOOSE_SECONDS : status === 'rating' ? RATE_SECONDS : PLAY_SECONDS;
  const quick = !!(room?.matchmaking || game?.matchmaking);
  const messages: any[] = game?.messages ?? [];

  /* keyboard-aware docking for the phone chat bar */
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    if (!viewport) return;
    const update = () => {
      const covered = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
      root.style.setProperty('--dg-kb', `${covered}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      root.style.removeProperty('--dg-kb');
    };
  }, []);

  /* motion preference can change while the page is open */
  useEffect(() => {
    const sync = () => setCalm(!motionOn());
    window.addEventListener('storage', sync);
    window.addEventListener('focus', sync);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('focus', sync);
    };
  }, []);

  /* phase changes: sounds + haptics */
  useEffect(() => {
    if (!game) return;
    const key = `${game.status}:${game.rounds_played}:${game.drawer_id}`;
    const previous = previousPhase.current;
    previousPhase.current = key;
    if (previous === key) return;
    if (game.status === 'choosing') {
      if (isDrawer) { haptic('turn'); sfx('turn'); } else if (previous) sfx('deal');
    } else if (!previous) {
      return;
    } else if (game.status === 'playing') {
      sfx('whoosh');
      if (isDrawer) haptic('confirm');
    } else if (game.status === 'rating') {
      sfx('reveal');
      haptic('reveal');
    } else if (game.status === 'finished') {
      sfx('win');
      haptic('win');
    }
  }, [game?.status, game?.rounds_played, game?.drawer_id, isDrawer, sfx]);

  /* urgent countdown */
  useEffect(() => {
    if (status === 'playing' && timeLeft > 0 && timeLeft <= 5) {
      haptic('tick');
      sfx('tick');
    }
  }, [timeLeft, status, sfx]);

  /* hint reveal */
  useEffect(() => {
    const hint: string = game?.status === 'playing' ? game.hint || '' : '';
    if (hint && prevHint.current !== hint) {
      if (prevHint.current || (game?.time_left ?? PLAY_SECONDS) < PLAY_SECONDS - 3) {
        sfx('pop');
        haptic('select');
      }
    }
    prevHint.current = hint;
  }, [game?.hint, game?.status, sfx]);

  /* floating score gains */
  useEffect(() => {
    if (!players.length) return;
    const next: Record<string, number> = {};
    const fresh: { key: number; id: string; delta: number }[] = [];
    players.forEach((player) => {
      next[player.id] = player.score;
      const before = prevScores.current[player.id];
      if (before !== undefined && player.score > before) {
        gainKey.current += 1;
        fresh.push({ key: gainKey.current, id: player.id, delta: player.score - before });
      }
    });
    prevScores.current = next;
    if (!fresh.length) return;
    setGains((items) => [...items, ...fresh]);
    const timer = window.setTimeout(() => {
      setGains((items) => items.filter((item) => !fresh.some((added) => added.key === item.key)));
    }, 1900);
    return () => window.clearTimeout(timer);
  }, [players.map((player) => `${player.id}:${player.score}`).join('|')]);

  /* new chat messages: celebration, haptics, scroll handling */
  useEffect(() => {
    if (!game) return;
    if (seenMessages.current === null) {
      seenMessages.current = new Set(messages.map((message) => String(message.id)));
      return;
    }
    const seen = seenMessages.current;
    const fresh = messages.filter((message) => !seen.has(String(message.id)));
    if (!fresh.length) return;
    fresh.forEach((message) => seen.add(String(message.id)));
    const myName = me?.name;
    const correct = fresh.find((message) => message.type === 'correct');
    if (correct) {
      const mine = !!myName && correct.player_name === myName;
      sfx('correct');
      haptic(mine ? 'success' : 'tap');
      if (motionOn()) setBurst({ key: Date.now(), name: correct.player_name, mine });
    }
    if (myName && fresh.some((message) => message.type === 'guess' && message.player_name === myName)) {
      haptic('warning');
    }
    const incoming = fresh.filter((message) => message.player_name !== myName).length;
    if (stick.current) {
      requestAnimationFrame(() => {
        const feed = feedRef.current;
        if (feed) feed.scrollTo({ top: feed.scrollHeight, behavior: motionOn() ? 'smooth' : 'auto' });
      });
    } else if (incoming) {
      setUnread((count) => count + incoming);
    }
  }, [messages.length, messages[messages.length - 1]?.id]);

  useEffect(() => {
    if (!burst) return;
    const timer = window.setTimeout(() => setBurst(null), 1700);
    return () => window.clearTimeout(timer);
  }, [burst?.key]);

  useEffect(() => () => window.clearTimeout(clearTimer.current), []);

  /* chat sheet: Esc closes on phones */
  useEffect(() => {
    if (!chatOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setChatOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [chatOpen]);

  async function run<T>(action: () => Promise<T>, refreshAfter = true): Promise<T | undefined> {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (refreshAfter) await refresh();
      return result;
    } catch (cause) {
      haptic('error');
      setError(errorText(cause));
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function createRoom() {
    const created = await api.drawingCreate(name.trim());
    setSession({ gameId: created.game_id, playerId: created.player_id });
  }

  async function joinRoom() {
    const joined = await api.drawingJoin(code.trim(), name.trim());
    setSession({ gameId: joined.game_id, playerId: joined.player_id });
  }

  async function spectateRoom() {
    const joined = await api.drawingSpectate(code.trim());
    setSession({ gameId: joined.game_id, playerId: '', spectating: true });
  }

  const startQuickMatch = useCallback(async () => {
    resetLocal();
    const matched = await api.drawingQuickMatch();
    setSession({ gameId: matched.game_id, playerId: matched.player_id });
  }, [resetLocal]);

  useEffect(() => {
    if (!autoQuickMatch || autoStarted.current) return;
    autoStarted.current = true;
    void run(startQuickMatch, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoQuickMatch]);

  async function leaveRoom() {
    setConfirmExit(false);
    if (session?.spectating) {
      const left = await run(() => api.drawingLeaveSpectating(session.gameId), false);
      if (!left) return;
    }
    const wasQuick = quick || autoQuickMatch;
    setSession(null);
    resetLocal();
    setCode('');
    if (wasQuick) onExit();
  }

  async function cancelSearch() {
    if (session) {
      setBusy(true);
      try { await api.drawingLeaveLobby(session.gameId); } catch { /* already gone */ }
      setBusy(false);
    }
    setSession(null);
    resetLocal();
    onExit();
  }

  function requestExit() {
    haptic('tap');
    if (status === 'choosing' || status === 'playing' || status === 'rating') setConfirmExit(true);
    else void leaveRoom();
  }

  async function sendGuess(event?: FormEvent<HTMLFormElement>, text = input) {
    event?.preventDefault();
    if (!session || !text.trim() || busy) return;
    haptic('tap');
    stick.current = true;
    const result = await run(() => session.spectating
      ? api.drawingChat(session.gameId, text.trim())
      : api.drawingGuess(session.gameId, text.trim()));
    if (result !== undefined && text === input) setInput('');
  }

  function sendStroke(stroke: Stroke): Promise<boolean> {
    if (!session) return Promise.resolve(false);
    const task = strokeQueue.current.then(async () => {
      try {
        await api.drawingStroke(session.gameId, stroke);
        await refresh();
        return true;
      } catch (cause) {
        setError(errorText(cause));
        return false;
      }
    });
    strokeQueue.current = task;
    return task;
  }

  function clearCanvas() {
    if (!session) return;
    if (!clearArmed) {
      haptic('warning');
      setClearArmed(true);
      window.clearTimeout(clearTimer.current);
      clearTimer.current = window.setTimeout(() => setClearArmed(false), 2600);
      return;
    }
    window.clearTimeout(clearTimer.current);
    setClearArmed(false);
    haptic('confirm');
    sfx('whoosh');
    setClearTick((tick) => tick + 1);
    void run(() => api.drawingClear(session.gameId));
  }

  async function submitRating(rating: number) {
    if (!session) return;
    haptic('select');
    sfx(rating >= 4 ? 'success' : 'pop');
    await run(() => api.drawingRate(session.gameId, rating));
  }

  async function chooseWord(word: string) {
    if (!session) return;
    haptic('confirm');
    sfx('confirm');
    await run(() => api.drawingChooseWord(session.gameId, word));
  }

  function onFeedScroll() {
    const feed = feedRef.current;
    if (!feed) return;
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 48;
    stick.current = atBottom;
    if (atBottom) setUnread(0);
  }

  function jumpToLatest() {
    const feed = feedRef.current;
    stick.current = true;
    setUnread(0);
    haptic('tap');
    feed?.scrollTo({ top: feed.scrollHeight, behavior: motionOn() ? 'smooth' : 'auto' });
  }

  async function playAgain() {
    haptic('confirm');
    sfx('confirm');
    setSession(null);
    await run(startQuickMatch, false);
  }

  const shellClass = calm ? ' dg-calm' : '';

  /* ───────── entry ───────── */
  if (!session) {
    if (autoQuickMatch) {
      return (
        <main className={`page dg-page${shellClass}`}>
          <button type="button" className="back" onClick={onExit}>← GAMES</button>
          <section className="dg-entry" aria-live="polite">
            <span className="eyebrow">PLAYADDA · QUICK MATCH</span>
            <h2>{error ? 'COULD NOT FIND A TABLE' : 'FINDING YOUR CANVAS…'}</h2>
            {error && <div className="err" role="alert">{error}</div>}
            {error && <button type="button" className="gold" disabled={busy} onClick={() => void run(startQuickMatch, false)}>TRY AGAIN</button>}
          </section>
        </main>
      );
    }
    return (
      <main className={`page dg-page${shellClass}`}>
        <button type="button" className="back" onClick={onExit}>← GAMES</button>
        <section className="dg-entry">
          <span className="eyebrow">PLAYADDA · PARTY CANVAS</span>
          <h1>DRAW <b>&amp;</b> GUESS</h1>
          <p>One secret word. One sketch. A whole table of wild guesses.</p>
          <button type="button" className="gold" disabled={busy} onClick={() => { haptic('confirm'); void run(startQuickMatch, false); }}>QUICK MATCH</button>
          <div className="dg-or">OR PLAY WITH FRIENDS</div>
          <label>PLAYER NAME<input value={name} maxLength={30} autoComplete="nickname" onChange={(event) => setName(event.target.value)} placeholder="Your artist name" /></label>
          <button type="button" className="dark" disabled={!name.trim() || busy} onClick={() => void run(createRoom, false)}>CREATE A ROOM</button>
          <label>ROOM CODE<input className="code" value={code} maxLength={5} autoCapitalize="characters" autoComplete="off" onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ABCDE" /></label>
          <button type="button" className="dark" disabled={!name.trim() || code.length !== 5 || busy} onClick={() => void run(joinRoom, false)}>JOIN ROOM</button>
          <button type="button" className="spectate-button" disabled={code.length !== 5 || busy} onClick={() => void run(spectateRoom, false)}>WATCH AS SPECTATOR</button>
          <small>2–8 players · 1,600+ real words and concepts · 7 seconds to choose</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!room) {
    return (
      <main className={`page dg-page${shellClass}`}>
        <section className="dg-entry" aria-live="polite">
          <h2>FINDING YOUR CANVAS…</h2>
          {error && <div className="err" role="alert">{error}</div>}
          <button type="button" className="dark" onClick={() => void cancelSearch()}>CANCEL</button>
        </section>
      </main>
    );
  }

  /* ───────── lobby ───────── */
  if (room.status === 'waiting') {
    if (room.matchmaking) {
      return (
        <QuickMatchLobby
          gameType="drawing_guess"
          gameLabel="DRAW & GUESS"
          icon="✎"
          roomCode={session.gameId}
          room={room}
          selfId={session.playerId}
          onCancel={cancelSearch}
          busy={busy}
          playSound={(sound) => sfx(sound)}
          error={error}
        />
      );
    }
    return (
      <main className={`page dg-page dg-lobby-page${shellClass}`}>
        <button type="button" className="back" onClick={() => void leaveRoom()}>← LEAVE ROOM</button>
        <section className="dg-lobby">
          <span className="eyebrow">DRAW &amp; GUESS · PRIVATE CANVAS</span>
          <h2>{room.game_id}</h2>
          <p>Invite your friends, then let the doodle chaos begin.</p>
          {!room.is_spectator && <RoomInvitePanel gameType="drawing_guess" roomCode={room.game_id} />}
          <SpectatorList names={room.spectators} className="dg-spectator-list" />
          <div className="dg-lobby-players">
            {room.players.map((player: any) => (
              <article key={player.id}>
                <PlayerActionMenu player={player} gameType="drawing_guess" roomCode={room.game_id} isSelf={player.id === session.playerId} isBot={player.is_bot} picture={player.picture}>
                  <Avatar player={player} />
                </PlayerActionMenu>
                <b>{player.name}</b>
                <small>{room.is_host && player.id === session.playerId ? 'HOST' : 'READY'}</small>
              </article>
            ))}
            {Array.from({ length: Math.max(0, 8 - room.players.length) }).map((_, index) => (
              <article className="dg-open-seat" key={`open-${index}`}><span className="dg-avatar"><em>+</em></span><b>OPEN SEAT</b><small>JOINING SOON</small></article>
            ))}
          </div>
          {room.is_spectator
            ? <p className="dg-waiting" role="status">SPECTATING · WAITING FOR THE HOST TO START</p>
            : room.is_host
              ? <button type="button" className="gold dg-start" disabled={busy || room.players.length < 2} onClick={() => { haptic('confirm'); void run(() => api.drawingStart(session.gameId)); }}>START THE GAME</button>
              : <p className="dg-waiting" role="status">WAITING FOR THE HOST TO START</p>}
          <small>Everyone draws once · 60 seconds per sketch · rate each doodle after its turn</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!game) {
    return (
      <main className={`dg-page dg-game-page dg-status-${status}${shellClass}`}>
        <div className="dg-loading" role="status">PREPARING YOUR CANVAS…</div>
      </main>
    );
  }

  /* ───────── finished: podium ───────── */
  if (game.status === 'finished') {
    const sorted = [...players].sort((a: any, b: any) => b.score - a.score);
    const podium = [sorted[1], sorted[0], sorted[2]].filter(Boolean);
    const rest = sorted.slice(3);
    const place = (player: any) => sorted.indexOf(player) + 1;
    return (
      <main className={`dg-page dg-finished-page${shellClass}`}>
        <Confetti />
        <section className="dg-finished" aria-labelledby="dg-final-title">
          <SpectatorList names={room.spectators} className="dg-spectator-list" />
          <span className="eyebrow">THE CANVAS IS COMPLETE</span>
          <h1 id="dg-final-title">MASTERPIECES<br /><b>&amp; MISCHIEF</b></h1>
          <ol className={`dg-podium dg-podium-${podium.length}`} aria-label="Final standings">
            {podium.map((player: any) => (
              <li key={player.id} className={`dg-pod dg-pod-${place(player)}`}>
                <PlayerActionMenu player={player} gameType="drawing_guess" roomCode={session.gameId} isSelf={player.id === session.playerId} isBot={player.is_bot} picture={player.picture}>
                  <Avatar player={player} mark={place(player) === 1 ? '👑' : undefined} />
                </PlayerActionMenu>
                <b>{player.id === session.playerId ? 'YOU' : player.name}</b>
                <strong>{player.score} pts</strong>
                <span className="dg-pod-block"><em>{place(player)}</em></span>
              </li>
            ))}
          </ol>
          {rest.length > 0 && (
            <ol className="dg-standings" start={4}>
              {rest.map((player: any, index: number) => (
                <li key={player.id}>
                  <span>{index + 4}</span>
                  <PlayerActionMenu player={player} gameType="drawing_guess" roomCode={session.gameId} isSelf={player.id === session.playerId} isBot={player.is_bot} picture={player.picture}>
                    <Avatar player={player} />
                  </PlayerActionMenu>
                  <b>{player.id === session.playerId ? 'YOU' : player.name}</b>
                  <strong>{player.score} pts</strong>
                </li>
              ))}
            </ol>
          )}
          <p className="dg-final-note">
            {sorted[0] ? `${sorted[0].name} takes the crown` : 'Game over'}
            {sorted[0]?.average_rating ? ` · ${sorted[0].average_rating} ★ average drawing` : ''}
          </p>
          <div className="dg-final-actions">
            {quick && !session.spectating && (
              <button type="button" className="gold" disabled={busy} onClick={() => void playAgain()}>PLAY AGAIN</button>
            )}
            <button type="button" className={quick && !session.spectating ? 'dark' : 'gold'} disabled={busy} onClick={() => void leaveRoom()}>
              {session.spectating ? 'LEAVE SPECTATING' : quick ? 'LEAVE' : 'BACK TO DRAW & GUESS'}
            </button>
          </div>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  /* ───────── live game ───────── */
  const canGuess = status === 'playing' && !isDrawer && !isSpectating && !me?.guessed;
  const canChat = !isDrawer && (isSpectating
    ? ['choosing', 'playing', 'rating'].includes(status as string)
    : status === 'playing');
  const drawer = players.find((player) => player.id === game.drawer_id);
  const drawing = !isSpectating && isDrawer && status === 'playing';
  const lastMessage = messages[messages.length - 1];
  const urgent = status === 'playing' && timeLeft <= 10;
  const roundLabel = `ROUND ${Math.min(game.rounds_total, (game.rounds_played || 0) + (status === 'rating' ? 0 : 1))} / ${game.rounds_total}`;

  return (
    <main className={`dg-page dg-game-page${shellClass}`}>
      <header className="dg-header">
        <button type="button" onClick={requestExit}>← EXIT</button>
        <b><span aria-hidden="true">✎</span> DRAW &amp; GUESS</b>
        <span>{quick ? roundLabel : <>ROOM <strong>{session.gameId}</strong></>}</span>
      </header>
      <SpectatorList names={room.spectators} className="dg-spectator-list" />

      <section className="dg-game-layout">
        <div className="dg-main-column">
          <div className={`dg-round-banner${status === 'rating' ? ' dg-rating-banner' : ''}${urgent ? ' dg-banner-urgent' : ''}`}>
            <div>
              <small>{status === 'choosing'
                ? isDrawer ? 'CHOOSE YOUR SECRET WORD' : 'THE ARTIST IS CHOOSING'
                : status === 'rating' ? 'RATE THIS MASTERPIECE' : isDrawer ? 'YOUR SECRET WORD' : 'GUESS THE SKETCH'}{quick ? '' : ` · ${roundLabel}`}</small>
              <b>{status === 'choosing'
                ? isDrawer ? 'Pick one of four words to draw' : 'Get ready to guess'
                : status === 'rating'
                  ? `${game.rounds_played} / ${game.rounds_total} DRAWINGS`
                  : isDrawer ? game.word : game.hint || 'A fresh clue is coming at 20 seconds…'}</b>
            </div>
            <div className="dg-timer" role="timer" aria-label={`${timeLeft} seconds left`}>
              <svg viewBox="0 0 52 52" aria-hidden="true">
                <circle className="dg-timer-bg" cx="26" cy="26" r="22" />
                <circle
                  className="dg-timer-arc"
                  cx="26"
                  cy="26"
                  r="22"
                  strokeDasharray={RING}
                  strokeDashoffset={RING * (1 - Math.max(0, Math.min(1, timeLeft / totalTime)))}
                />
              </svg>
              <strong className={urgent ? 'dg-urgent' : ''}>{status === 'playing' ? clock(timeLeft) : `${timeLeft}s`}</strong>
            </div>
          </div>

          {status === 'choosing' && (
            <section className="dg-word-picker" aria-live="polite">
              {isDrawer ? (
                <>
                  <span className="eyebrow">YOUR WORD · ONLY YOU CAN SEE THESE</span>
                  <h2>Choose one to draw</h2>
                  <p>Your 60-second turn starts as soon as you choose.</p>
                  <div className="dg-countdown" aria-hidden="true">
                    <i style={{ transform: `scaleX(${Math.max(0, (timeLeft - 1) / CHOOSE_SECONDS)})` }} />
                  </div>
                  <div className="dg-word-options">
                    {(game.word_choices || []).map((word: string, index: number) => (
                      <button type="button" key={word} disabled={busy} style={{ animationDelay: `${index * 70}ms` }} onClick={() => void chooseWord(word)}>
                        <span>DRAW THIS</span>{word}
                      </button>
                    ))}
                  </div>
                  <small>No choice? A word is selected automatically when the timer ends.</small>
                </>
              ) : (
                <>
                  <span className="eyebrow">SECRET WORD SELECTION</span>
                  <h2>{drawer?.name || 'The artist'} is picking a word…</h2>
                  <p>Their 60-second drawing turn begins when they choose. The word stays secret from everyone else.</p>
                  <div className="dg-word-wait" aria-hidden="true"><i /><i /><i /></div>
                </>
              )}
            </section>
          )}

          {status === 'playing' && !isDrawer && game.hint && (
            <div key={game.hint} className="dg-hint" role="status">💡 CLUE · {game.hint}</div>
          )}
          {status === 'playing' && !isDrawer && !game.hint && (
            <div className="dg-hint dg-hint-quiet">The drawer has {game.time_left}s. First hint arrives in 20 seconds.</div>
          )}
          {status === 'rating' && (
            <div className="dg-rating-prompt">
              <div className="dg-rating-copy">
                <b>{drawer?.name}</b>
                <span> drew <strong>{game.round_result?.word}</strong></span>
                <p>{isDrawer || game.my_rating ? 'Next artist starts shortly.' : `Give the drawing a quick rating. Next artist starts in ${timeLeft}s.`}</p>
              </div>
              {!isDrawer && !isSpectating
                ? <StarRating disabled={busy} value={game.my_rating ?? null} onRate={(rating) => void submitRating(rating)} />
                : <small>{isDrawer ? 'The other players are rating your art.' : 'Players are rating this drawing.'}</small>}
            </div>
          )}

          <div className="dg-board-shell">
            <div className="dg-board-heading"><span>THE SHARED DOODLE PAD</span><small>{drawing ? 'DRAW CLEARLY… OR DON’T 😉' : `${drawer?.name || 'ARTIST'} IS ON THE BRUSH`}</small></div>
            <div className="dg-stage-wrap">
              <div className="dg-stage">
                <DrawingCanvas
                  strokes={game.strokes || []}
                  enabled={drawing}
                  color={color}
                  width={brushWidth}
                  animate={!isDrawer}
                  clearTick={clearTick}
                  label={drawing ? 'Drawing canvas. Draw with your finger, pen or mouse.' : `Shared drawing by ${drawer?.name || 'the artist'}`}
                  onStroke={sendStroke}
                />
                {status === 'rating' && game.round_result?.word && (
                  <div className="dg-reveal" aria-hidden="true">
                    <small>THE WORD WAS</small>
                    <b>{game.round_result.word}</b>
                  </div>
                )}
                {burst && (
                  <div key={burst.key} className="dg-burst" aria-hidden="true">
                    {Array.from({ length: 16 }).map((_, index) => <i key={index} style={{ ['--a' as string]: `${index * 22.5}deg`, ['--d' as string]: `${70 + (index % 4) * 18}px` }} />)}
                    <span>{burst.mine ? '✓ YOU GOT IT!' : `✓ ${burst.name} GOT IT!`}</span>
                  </div>
                )}
              </div>
            </div>
            {drawing && (
              <div className="dg-tools">
                <div className="dg-tool-group dg-colors" role="radiogroup" aria-label="Brush colour">
                  {colors.map((option) => (
                    <button
                      type="button"
                      key={option.value}
                      role="radio"
                      aria-checked={color === option.value}
                      aria-label={option.name}
                      title={option.name}
                      className={color === option.value ? 'dg-color-selected' : ''}
                      onClick={() => { setColor(option.value); haptic('select'); sfx('tap'); }}
                    ><i style={{ backgroundColor: option.value }} /></button>
                  ))}
                </div>
                <div className="dg-tool-group dg-brush-sizes" role="radiogroup" aria-label="Brush size">
                  {brushSizes.map((brush) => (
                    <button
                      type="button"
                      key={brush.width}
                      role="radio"
                      aria-checked={brushWidth === brush.width}
                      className={brushWidth === brush.width ? 'dg-brush-selected' : ''}
                      onClick={() => { setBrushWidth(brush.width); haptic('select'); sfx('tap'); }}
                    ><i style={{ width: Math.max(5, brush.width), height: Math.max(5, brush.width) }} />{brush.label}</button>
                  ))}
                </div>
                <button type="button" className={`dg-clear${clearArmed ? ' dg-clear-armed' : ''}`} disabled={busy} onClick={clearCanvas}>
                  {clearArmed ? 'TAP AGAIN TO CLEAR' : 'CLEAR'}
                </button>
              </div>
            )}
          </div>

          <ul className="dg-player-strip" aria-label="Players">
            {players.map((player) => {
              const gain = gains.filter((item) => item.id === player.id);
              const self = player.id === session.playerId;
              return (
                <li
                  key={player.id}
                  className={`${player.id === game.drawer_id ? 'dg-current-drawer' : ''}${player.guessed ? ' dg-guessed' : ''}${self ? ' dg-self' : ''}`}
                >
                  <PlayerActionMenu player={player} gameType="drawing_guess" roomCode={session.gameId} isSelf={self} isBot={player.is_bot} picture={player.picture}>
                    <Avatar player={player} mark={player.guessed ? '✓' : player.id === game.drawer_id ? '✎' : undefined} />
                  </PlayerActionMenu>
                  <b>{self ? 'YOU' : player.name}</b>
                  <small>{player.score} PTS{player.guessed ? ' · GUESSED' : ''}</small>
                  {gain.map((item) => <span key={item.key} className="dg-gain" aria-hidden="true">+{item.delta}</span>)}
                </li>
              );
            })}
          </ul>
        </div>

        <aside className={`dg-chat-panel${chatOpen ? ' dg-chat-open' : ' dg-chat-closed'}`} aria-label="Guess chat">
          <div className="dg-chat-header">
            <div><b>GUESS CHAT</b><small>Talk, tease, take a guess.</small></div>
            <div className="dg-chat-header-actions">
              {isSpectating && <span>SPECTATING</span>}
              <span>LIVE</span>
              <button
                type="button"
                className="dg-chat-toggle"
                aria-expanded={chatOpen}
                aria-controls="dg-chat-feed"
                aria-label={chatOpen ? 'Collapse chat' : 'Expand chat'}
                onClick={() => { setChatOpen((open) => !open); haptic('tap'); }}
              >{chatOpen ? '×' : '💬'}{!chatOpen && messages.length > 0 ? <em>{messages.length > 9 ? '9+' : messages.length}</em> : null}</button>
            </div>
          </div>
          {!chatOpen && lastMessage && (
            <p className="dg-chat-peek">{lastMessage.type !== 'system' && <b>{lastMessage.player_name}: </b>}{lastMessage.text}</p>
          )}
          <div className="dg-chat-body">
            <div
              id="dg-chat-feed"
              ref={feedRef}
              className="dg-chat-feed"
              role="log"
              aria-live="polite"
              aria-label="Guesses and chat"
              tabIndex={0}
              onScroll={onFeedScroll}
            >
              {messages.map((message: any) => (
                <article key={message.id} className={`dg-message dg-message-${message.type}`}>
                  {message.type !== 'system' && <b>{message.player_name}</b>}
                  <span className={message.player_name === 'MODERATION NOTICE' ? 'dg-report-notice' : ''}>{message.text}</span>
                </article>
              ))}
            </div>
            {unread > 0 && (
              <button type="button" className="dg-jump" onClick={jumpToLatest}>↓ {unread} new</button>
            )}
            <div className="dg-quick-reactions" role="group" aria-label="Quick reactions">
              {quickReactions.map((reaction) => (
                <button type="button" key={reaction} aria-label={`Send ${reaction}`} disabled={!canChat || busy} onClick={() => void sendGuess(undefined, reaction)}>{reaction}</button>
              ))}
            </div>
          </div>
          <form className="dg-chat-form" onSubmit={(event) => void sendGuess(event)}>
            <input
              value={input}
              maxLength={100}
              disabled={!canChat}
              enterKeyHint="send"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              onChange={(event) => setInput(event.target.value)}
              onFocus={() => { setChatOpen(true); }}
              placeholder={isSpectating ? 'Chat with the table…' : isDrawer ? 'Your word is secret—watch the guesses!' : canGuess ? 'Type your guess or a message…' : 'You got it! Cheer the drawer on…'}
              aria-label="Guess or chat message"
            />
            <button type="submit" className="gold" disabled={!canChat || busy || !input.trim()}>SEND</button>
          </form>
          <p className="dg-chat-note">
            {isSpectating
              ? 'You are watching live. Messages do not count as guesses.'
              : isDrawer
                ? 'Your word stays secret. Draw without letters or numbers.'
                : canGuess
                  ? 'Correct guesses turn green. Keep trying!'
                  : 'Correct guess locked in — keep cheering!'}
          </p>
          {error && <div className="err dg-error" role="alert">{error}</div>}
        </aside>
      </section>

      {confirmExit && (
        <ConfirmDialog
          title="Leave this game?"
          body="The round carries on without you and your score for this game is lost."
          confirmLabel="LEAVE GAME"
          onCancel={() => setConfirmExit(false)}
          onConfirm={() => void leaveRoom()}
        />
      )}
    </main>
  );
}
