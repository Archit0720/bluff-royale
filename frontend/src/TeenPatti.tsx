import {
  useEffect, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { api, ApiError } from './api';
import type { UiSound } from './royale-audio';
import RoomInvitePanel from './RoomInvitePanel';
import SpectatorList from './SpectatorList';
import PlayerActionMenu from './PlayerActionMenu';
import QuickMatchLobby from './QuickMatchLobby';
import { haptic } from './haptics';
import './teen-patti.css';
import './teen-patti-v2.css';

type Props = {
  initialName: string;
  initialCode?: string;
  playSound: (sound?: UiSound) => void;
  onExit: () => void;
  /** Immediately join the hostless quick-match queue on mount. */
  autoQuickMatch?: boolean;
};
type TableSession = { gameId: string; playerId: string; spectating?: boolean; quick?: boolean };
type Toss = { key: string; id: string; dx: number; dy: number };

const emotes = [
  ['laugh', '😂'], ['wow', '😮'], ['clap', '👏'], ['heart', '❤️'],
  ['bluff', '🤥'], ['cool', '😎'], ['fire', '🔥'], ['crown', '👑'],
];
const tableTalk = [
  ['arre_bhai', 'Dimaag laga dost, confidence ko petrol pump pe chhod ke aaya kya?'],
  ['kya_scene', 'Kya scene hai? Love day ki planning ya next card ki guarantee?'],
  ['filmi_bluff', 'Aise bluff mat maro, plot bhi confused ho gaya.'],
  ['chai_break', 'Chai garam hai, lekin tera haal bilkul thanda.'],
  ['seedha_bol', 'Seedha bol dost, cards ne already de di hai secret.'],
  ['wah_ustad', 'Bhai, calculator bhi keh raha hai: yeh calculation suspicious hai.'],
];
const suits: Record<string, string> = { H: '♥', D: '♦', C: '♣', S: '♠' };
const TURN_LIMIT = 25;
const AUTO_NEXT_TOTAL = 9;
const LOW_SECONDS = 5;
const CONFETTI_COLORS = ['#e3b94f', '#f4ecd7', '#bd3d37', '#5fcf8a', '#7fb8ff', '#f08fc0'];

/* ------------------------------------------------------------------ helpers */

function readMotion(): boolean {
  try {
    if (localStorage.getItem('br_motion') === 'off') return false;
  } catch { /* storage blocked */ }
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  } catch { /* no matchMedia */ }
  return true;
}

function cardParts(card: string) {
  const suit = card.slice(-1);
  return { rank: card.slice(0, -1), symbol: suits[suit] || suit, red: suit === 'H' || suit === 'D' };
}

let scrollLocks = 0;
function lockScroll() {
  scrollLocks += 1;
  if (scrollLocks === 1) document.body.style.overflow = 'hidden';
  return () => {
    scrollLocks = Math.max(0, scrollLocks - 1);
    if (scrollLocks === 0) document.body.style.overflow = '';
  };
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Accessible modal: role=dialog, Esc, focus trap + restore, scroll lock, bottom sheet on phones. */
function Dialog({ labelledBy, onClose, children, className = '', wide = false }: {
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const unlock = lockScroll();
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>(FOCUSABLE);
    (first || node)?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((item) => item.offsetParent !== null);
      if (!items.length) { event.preventDefault(); return; }
      const head = items[0];
      const tail = items[items.length - 1];
      if (event.shiftKey && document.activeElement === head) { event.preventDefault(); tail.focus(); }
      else if (!event.shiftKey && document.activeElement === tail) { event.preventDefault(); head.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      unlock();
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      className="tpv-backdrop"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div
        ref={ref}
        className={`tpv-dialog${wide ? ' wide' : ''} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

function PlayingCard({ card, index = 0, flipped = true, small = false }: {
  card?: string; index?: number; flipped?: boolean; small?: boolean;
}) {
  const parts = card ? cardParts(card) : null;
  return (
    <span className={`tpv-card${flipped ? ' up' : ''}${small ? ' small' : ''}${parts?.red ? ' red' : ''}`} style={{ '--i': index } as CSSProperties}>
      <span className="tpv-card-inner">
        <span className="tpv-card-back" aria-hidden="true" />
        <span className="tpv-card-front">
          {parts && <><small>{parts.rank}</small><b>{parts.symbol}</b></>}
        </span>
      </span>
    </span>
  );
}

function Ring({ fraction, className = '' }: { fraction: number; className?: string }) {
  const c = 2 * Math.PI * 46;
  const f = Math.min(1, Math.max(0, fraction));
  return (
    <svg className={`tpv-ring ${className}`} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
      <circle className="bg" cx="50" cy="50" r="46" />
      <circle className="fg" cx="50" cy="50" r="46" strokeDasharray={c} strokeDashoffset={c * (1 - f)} />
    </svg>
  );
}

function PotDisplay({ value, motion, pulseKey }: { value: number; motion: boolean; pulseKey: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    if (!motion || value <= from.current) {
      from.current = value;
      setShown(value);
      return;
    }
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 700);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(Math.round(origin + (value - origin) * eased));
      if (t < 1) frame = requestAnimationFrame(step);
      else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); from.current = value; };
  }, [value, motion]);
  return <b key={pulseKey} className={`tpv-pot-value${motion && pulseKey ? ' pulse' : ''}`}>{shown}</b>;
}

function Confetti({ count = 36 }: { count?: number }) {
  const pieces = useMemo(() => Array.from({ length: count }, (_, i) => {
    const r = (n: number) => Math.abs(Math.sin((i + 1) * n)) ;
    return {
      key: i,
      style: {
        '--x': `${Math.round(r(12.9898) * 100)}%`,
        '--drift': `${Math.round((r(78.233) - .5) * 140)}px`,
        '--rot': `${Math.round(r(37.719) * 900 - 300)}deg`,
        '--delay': `${Math.round(r(4.1414) * 700)}ms`,
        '--dur': `${1800 + Math.round(r(9.1) * 1400)}ms`,
        '--c': CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      } as CSSProperties,
    };
  }), [count]);
  return (
    <div className="tpv-confetti" aria-hidden="true">
      {pieces.map((piece) => <i key={piece.key} style={piece.style} />)}
    </div>
  );
}

function CoinBurst() {
  return (
    <span className="tpv-burst" aria-hidden="true">
      {Array.from({ length: 14 }, (_, i) => (
        <i key={i} style={{ '--a': `${(360 / 14) * i}deg`, '--d': `${i % 2 ? 54 : 74}px`, '--delay': `${(i % 4) * 40}ms` } as CSSProperties} />
      ))}
    </span>
  );
}

/* ----------------------------------------------------------- showdown modal */

function ShowdownReveal({ result, onClose, selfId }: { result: any; onClose: () => void; selfId: string }) {
  if (!result) return null;
  const title = result.kind === 'declined'
    ? 'SHOW DECLINED'
    : `${result.players?.find((player: any) => player.id === result.winner_id)?.name || 'PLAYER'} WINS`;
  return (
    <Dialog labelledBy="tp-show-title" onClose={onClose} className="tpv-show">
      <button type="button" className="tpv-dialog-close" aria-label="Close showdown result" onClick={onClose}>×</button>
      <span className="eyebrow">{result.kind === 'final' ? 'FINAL SHOWDOWN' : result.kind === 'side' ? 'SIDE SHOW' : 'SHOW REQUEST'}</span>
      <h2 id="tp-show-title">{title}</h2>
      {result.winner_id === selfId && <Confetti count={30} />}
      <div className="tpv-show-players">
        {result.players?.map((player: any, index: number) => {
          const won = player.id === result.winner_id;
          const lost = player.id === result.loser_id;
          return (
            <article
              className={`tpv-show-player${won ? ' winner' : ''}${lost ? ' loser' : ''}`}
              key={player.id}
              style={{ '--p': index } as CSSProperties}
            >
              <b>{player.id === selfId ? `${player.name} (YOU)` : player.name}</b>
              {result.winner_id && <strong>{won ? 'WINNER' : 'LOST SHOWDOWN'}</strong>}
              <span className="tpv-show-cards">
                {(player.cards || []).map((card: string, cardIndex: number) => (
                  <PlayingCard key={`${card}-${cardIndex}`} card={card} index={cardIndex + index * 3} small />
                ))}
              </span>
              <small>{player.hand}</small>
            </article>
          );
        })}
      </div>
      {result.reason && <p className="tpv-show-reason">{result.reason}</p>}
      <button type="button" className="tpv-btn gold" onClick={onClose}>BACK TO TABLE</button>
    </Dialog>
  );
}

/* --------------------------------------------------------------- main view */

export default function TeenPatti({ initialName, initialCode = '', playSound, onExit, autoQuickMatch = false }: Props) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [session, setSession] = useState<TableSession | null>(null);
  const [room, setRoom] = useState<any>(null);
  const [game, setGame] = useState<any>(null);
  const [selectedHands, setSelectedHands] = useState<3 | 5 | 10>(5);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [customText, setCustomText] = useState('');
  const [popup, setPopup] = useState<{ key: string; name: string; text: string } | null>(null);
  const [showReveal, setShowReveal] = useState<any>(null);
  const [dealing, setDealing] = useState(false);
  const [dialog, setDialog] = useState<null | 'scores' | 'recharge' | 'topup' | 'talk'>(null);
  const [tosses, setTosses] = useState<Toss[]>([]);
  const [potPulse, setPotPulse] = useState(0);
  const [burst, setBurst] = useState<{ key: string; winnerId: string; mine: boolean } | null>(null);
  const [nextLeft, setNextLeft] = useState<number | null>(null);
  const [searching, setSearching] = useState(autoQuickMatch);
  const [leaving, setLeaving] = useState(false);

  const lastEmoteKey = useRef('');
  const lastShowKey = useRef('');
  const lastDealKey = useRef('');
  const lastGameEventKey = useRef<string | null>(null);
  const lastNeedsMe = useRef(false);
  const lastTickKey = useRef('');
  const lastHandKey = useRef('');
  const lastFinalKey = useRef('');
  const lastSeen = useRef<boolean | null>(null);
  const quickStarted = useRef(false);
  const tableRef = useRef<HTMLDivElement>(null);
  const potRef = useRef<HTMLDivElement>(null);
  const motion = readMotion();
  const sfx = (sound: string) => playSound(sound as UiSound);

  async function refresh(gameId = session?.gameId) {
    if (!gameId) return;
    const nextRoom = await api.teenPattiRoom(gameId);
    const nextGame = nextRoom.status !== 'waiting'
      ? await api.teenPattiState(gameId)
      : null;
    setRoom(nextRoom);
    setGame(nextGame);
  }

  useEffect(() => {
    if (!session) return;
    let alive = true;
    const load = (message: string) => refresh(session.gameId).catch((cause) => {
      if (alive) setError(cause instanceof Error ? cause.message : message);
    });
    void load('Could not load the Teen Patti room.');
    const timer = window.setInterval(() => { void load('Could not refresh the Teen Patti room.'); }, 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [session?.gameId]);

  /* quick match on mount */
  useEffect(() => {
    if (!autoQuickMatch || quickStarted.current) return;
    quickStarted.current = true;
    void startQuickMatch();
  }, []);

  async function startQuickMatch() {
    setSearching(true);
    setError('');
    haptic('confirm');
    try {
      const found = await api.teenPattiQuickMatch();
      setRoom(null);
      setGame(null);
      lastGameEventKey.current = null;
      lastDealKey.current = '';
      lastHandKey.current = '';
      lastFinalKey.current = '';
      setShowReveal(null);
      setSession({ gameId: found.game_id, playerId: found.player_id, quick: true });
    } catch (cause) {
      haptic('error');
      setError(cause instanceof Error ? cause.message : 'Could not find a table. Try again.');
    } finally {
      setSearching(false);
    }
  }

  /* chat / reaction popup */
  useEffect(() => {
    const newest = room?.recent_emotes?.[0];
    if (!newest) return;
    const key = `${newest.player_id}-${newest.created_at}`;
    if (lastEmoteKey.current === key) return;
    lastEmoteKey.current = key;
    const author = room?.players?.find((player: any) => player.id === newest.player_id)?.name || newest.player_name || 'Player';
    const text = newest.kind === 'report'
      ? `REPORT: ${newest.target_name} · ${newest.reason?.toUpperCase()}`
      : newest.kind === 'custom'
        ? newest.custom_text
        : newest.kind === 'dialogue'
          ? tableTalk.find(([k]) => k === newest.dialogue)?.[1]
          : newest.kind === 'system'
            ? 'LEFT THE TABLE'
            : emotes.find(([k]) => k === newest.emote)?.[1];
    setPopup({ key, name: newest.kind === 'report' ? 'MODERATION NOTICE' : author, text: text || 'Reacted' });
    const timer = window.setTimeout(() => setPopup(null), 3000);
    return () => window.clearTimeout(timer);
  }, [room?.recent_emotes]);

  /* showdown dialog */
  useEffect(() => {
    const result = game?.show_result;
    if (!result || lastShowKey.current === result.id) return;
    lastShowKey.current = result.id;
    setShowReveal(result);
    const timer = window.setTimeout(() => setShowReveal(null), 12000);
    return () => window.clearTimeout(timer);
  }, [game?.show_result?.id]);

  useEffect(() => {
    if (game?.status === 'playing' && !game.show_result) setShowReveal(null);
  }, [game?.status, game?.hands_played, game?.show_result?.id]);

  /* ---- derived state (null-safe so hooks can stay above early returns) --- */
  const selfId = session?.playerId ?? '';
  const isQuick = !!(room?.matchmaking || game?.matchmaking || session?.quick);
  const handComplete = game?.status === 'finished';
  const isSpectating = !!(room?.is_spectator || room?.is_eliminated || session?.spectating);
  const pending = game?.pending_show;
  const incomingShow = pending?.role === 'target';
  const waitingShow = pending?.role === 'requester';
  const isTurn = !!game && game.current_player_id === selfId;
  const canAct = isTurn && !isSpectating && !pending && !handComplete;
  const needsMe = !isSpectating && !handComplete && game?.status === 'playing' && (canAct || incomingShow);
  const secLeft: number | null = typeof game?.turn_seconds_left === 'number' && !handComplete ? game.turn_seconds_left : null;
  const turnLimit: number = game?.turn_limit_seconds || TURN_LIMIT;
  const lowClock = secLeft !== null && secLeft <= LOW_SECONDS;
  const canDealNext = !!room && (isQuick ? !isSpectating : !!room.is_host);

  /* ---- your turn begins ---- */
  useEffect(() => {
    if (needsMe && !lastNeedsMe.current) {
      sfx('turn');
      haptic('turn');
    }
    lastNeedsMe.current = !!needsMe;
  }, [needsMe, game?.current_player_id, pending?.opponent_name]);

  /* ---- last five seconds ---- */
  useEffect(() => {
    if (!needsMe || secLeft === null || secLeft > LOW_SECONDS || secLeft <= 0) return;
    const key = `${game?.hands_played}-${game?.current_player_id}-${secLeft}`;
    if (lastTickKey.current === key) return;
    lastTickKey.current = key;
    sfx('tick');
    haptic('tick');
  }, [needsMe, secLeft]);

  /* ---- deal animation ---- */
  useLayoutEffect(() => {
    if (game?.status !== 'playing') return;
    const dealKey = `${session?.gameId}-${game.hands_played ?? room?.hands_played ?? 0}`;
    if (lastDealKey.current === dealKey) return;
    lastDealKey.current = dealKey;
    if (!motion) { sfx('deal'); haptic('deal'); return; }
    const pot = potRef.current?.getBoundingClientRect();
    if (pot) {
      tableRef.current?.querySelectorAll<HTMLElement>('[data-seat-id]').forEach((seat) => {
        const box = seat.getBoundingClientRect();
        seat.style.setProperty('--cx', `${Math.round(pot.left + pot.width / 2 - (box.left + box.width / 2))}px`);
        seat.style.setProperty('--cy', `${Math.round(pot.top + pot.height / 2 - (box.top + box.height / 2))}px`);
      });
    }
    setDealing(true);
    sfx('deal');
    haptic('deal');
    const timer = window.setTimeout(() => setDealing(false), 2200);
    return () => window.clearTimeout(timer);
  }, [game?.status, game?.hands_played, room?.hands_played, session?.gameId]);

  /* ---- you looked at your cards ---- */
  useEffect(() => {
    if (!game) return;
    const seenNow = !!game.your_hand?.length;
    if (lastSeen.current !== null && seenNow && !lastSeen.current) {
      sfx('flip');
      haptic('reveal');
    }
    lastSeen.current = seenNow;
  }, [game?.your_hand?.length, game?.hands_played]);

  /* ---- table events: chips, folds, shows ---- */
  useEffect(() => {
    const events: any[] = game?.recent_events || [];
    if (!events.length) return;
    const keyOf = (event: any) => `${event.type}:${event.at}:${event.player_id || ''}`;
    const previousKey = lastGameEventKey.current;
    const previousIndex = previousKey ? events.findIndex((event) => keyOf(event) === previousKey) : -1;
    const unseen = previousIndex >= 0
      ? events.slice(previousIndex + 1)
      : previousKey ? events.slice(-1) : [];
    lastGameEventKey.current = keyOf(events[events.length - 1]);
    unseen.forEach((event) => {
      switch (event.type) {
        case 'chaal':
        case 'double': {
          sfx('chip');
          if (event.player_id !== selfId) haptic('chip');
          setPotPulse((n) => n + 1);
          if (motion && event.player_id) {
            const seat = tableRef.current?.querySelector<HTMLElement>(`[data-seat-id="${CSS.escape(event.player_id)}"]`);
            const pot = potRef.current?.getBoundingClientRect();
            if (seat && pot) {
              const box = seat.getBoundingClientRect();
              const toss: Toss = {
                key: keyOf(event),
                id: event.player_id,
                dx: Math.round(pot.left + pot.width / 2 - (box.left + box.width / 2)),
                dy: Math.round(pot.top + pot.height / 2 - (box.top + box.height / 2)),
              };
              setTosses((list) => [...list, toss]);
              window.setTimeout(() => setTosses((list) => list.filter((item) => item.key !== toss.key)), 1100);
            }
          }
          break;
        }
        case 'fold': sfx('fold'); if (event.player_id !== selfId) haptic('tap'); break;
        case 'see': if (event.player_id !== selfId) sfx('tap'); break;
        case 'show_requested': sfx('reveal'); haptic('warning'); break;
        case 'show_declined': sfx('fold'); break;
        case 'show_resolved': sfx('reveal'); haptic('reveal'); break;
        case 'top_up': sfx('coin'); haptic('chip'); break;
        default: break;
      }
    });
  }, [game?.recent_events]);

  /* ---- a hand ends: win / lose ---- */
  useEffect(() => {
    if (!handComplete || !game) return;
    const key = `${session?.gameId}-${room?.hands_played}-${game.winner_id}`;
    if (lastHandKey.current === key) return;
    lastHandKey.current = key;
    const mine = game.winner_id === selfId;
    const inHand = !isSpectating;
    if (mine) { sfx('win'); haptic('win'); window.setTimeout(() => haptic('success'), 700); }
    else if (inHand) { sfx('lose'); haptic('lose'); }
    else sfx('win');
    if (motion && game.winner_id) {
      setBurst({ key, winnerId: game.winner_id, mine });
      const timer = window.setTimeout(() => setBurst(null), 3600);
      return () => window.clearTimeout(timer);
    }
  }, [handComplete, game?.winner_id, room?.hands_played]);

  /* ---- auto-advance countdown ---- */
  const autoAt: number | null = (handComplete && isQuick && (game?.auto_next_hand_at ?? room?.auto_next_hand_at)) || null;
  useEffect(() => {
    if (!autoAt) { setNextLeft(null); return; }
    const seenAt = performance.now();
    const raw = autoAt - Date.now() / 1000;
    const base = raw > -2 && raw < AUTO_NEXT_TOTAL + 2 ? Math.min(AUTO_NEXT_TOTAL, Math.max(0, raw)) : AUTO_NEXT_TOTAL;
    const tick = () => setNextLeft(Math.max(0, base - (performance.now() - seenAt) / 1000));
    tick();
    const timer = window.setInterval(tick, 200);
    return () => window.clearInterval(timer);
  }, [autoAt]);

  /* ---- match finished ---- */
  const matchOver = game?.status === 'finished' && room?.status === 'finished';
  useEffect(() => {
    if (!matchOver) return;
    const key = `${session?.gameId}-${room?.hands_played}`;
    if (lastFinalKey.current === key) return;
    lastFinalKey.current = key;
    const top = (game?.match_standings || [])[0];
    if (top?.id === selfId) { sfx('win'); haptic('win'); }
    else { sfx('lose'); haptic('lose'); }
  }, [matchOver]);

  /* ----------------------------------------------------------------- actions */

  async function run(action: () => Promise<any>, refreshAfter = true) {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (refreshAfter) await refresh();
      return result;
    } catch (cause) {
      haptic('error');
      sfx('error');
      setError(cause instanceof ApiError || cause instanceof Error ? cause.message : 'The request failed.');
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function createRoom() {
    const created = await api.teenPattiCreate(name.trim());
    setSession({ gameId: created.game_id, playerId: created.player_id });
  }
  async function joinRoom() {
    const joined = await api.teenPattiJoin(code, name.trim());
    setSession({ gameId: joined.game_id, playerId: joined.player_id });
  }
  async function spectateRoom() {
    const joined = await api.teenPattiSpectate(code.trim());
    setSession({ gameId: joined.game_id, playerId: '', spectating: true });
  }

  async function act(action: 'see' | 'chaal' | 'double' | 'fold' | 'show' | 'accept_show' | 'decline_show' | 'top_up') {
    haptic(action === 'see' ? 'select' : action === 'fold' || action === 'decline_show' ? 'warning' : action === 'double' ? 'chip' : 'confirm');
    sfx(action === 'see' ? 'tap' : 'confirm');
    await run(() => api.teenPattiAction(session!.gameId, action));
  }

  async function sendEmote(emote: string) {
    if (!session) return;
    haptic('tap');
    await run(() => api.teenPattiEmote(session.gameId, emote), false);
  }

  async function sendDialogue(message: { dialogue: string } | { custom_text: string }) {
    if (!session) return;
    haptic('tap');
    const sent = await run(() => api.teenPattiDialogue(session.gameId, message), false);
    if (sent && 'custom_text' in message) setCustomText('');
  }

  async function leaveRoom() {
    haptic('tap');
    if (session?.spectating) {
      const result = await run(() => api.teenPattiLeaveSpectating(session.gameId), false);
      if (!result) return;
    }
    setSession(null);
    setRoom(null);
    setGame(null);
    setCode('');
    setError('');
    setDialog(null);
    if (autoQuickMatch) onExit();
  }

  async function cancelQueue() {
    if (leaving) return;
    setLeaving(true);
    haptic('tap');
    try {
      if (session) await api.teenPattiLeaveLobby(session.gameId);
    } catch { /* leaving anyway */ }
    setLeaving(false);
    setSession(null);
    setRoom(null);
    setGame(null);
    onExit();
  }

  async function nextHand() {
    haptic('confirm');
    sfx('confirm');
    await run(() => api.teenPattiNextHand(session!.gameId));
  }

  /* ----------------------------------------------------------------- screens */

  if (!session) {
    if (autoQuickMatch && (searching || !error)) {
      return (
        <main className="page casino tp-page">
          <button type="button" className="back" onClick={onExit}>← GAMES</button>
          <section className="tp-entry" aria-live="polite">
            <span className="eyebrow">QUICK MATCH · TEEN PATTI</span>
            <h2>FINDING A TABLE…</h2>
            <p>Hold tight while we seat you.</p>
          </section>
        </main>
      );
    }
    return (
      <main className="page tp-page">
        <button type="button" className="back" onClick={onExit}>← GAMES</button>
        <section className="tp-entry">
          <span className="eyebrow">PLAYADDA · VIRTUAL COINS ONLY</span>
          <h1>TEEN <b>PATTI</b></h1>
          <p>Three cards. One table. No real money, ever.</p>
          <button type="button" className="gold tpv-entry-btn" disabled={busy || searching} onClick={() => void startQuickMatch()}>{searching ? 'FINDING A TABLE…' : '⚡ QUICK MATCH'}</button>
          <div className="or">OR PLAY WITH FRIENDS</div>
          <label htmlFor="tp-name">PLAYER NAME<input id="tp-name" autoComplete="nickname" value={name} maxLength={30} onChange={(event) => setName(event.target.value)} placeholder="Your table name" /></label>
          <button type="button" className="gold tpv-entry-btn" disabled={!name.trim() || busy} onClick={() => void run(createRoom, false)}>CREATE TABLE</button>
          <div className="or">OR JOIN A TABLE</div>
          <input id="tp-code" aria-label="Room code" className="code" autoCapitalize="characters" value={code} maxLength={5} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ROOM CODE" />
          <button type="button" className="dark tpv-entry-btn" disabled={!name.trim() || code.length !== 5 || busy} onClick={() => void run(joinRoom, false)}>JOIN TABLE</button>
          <button type="button" className="spectate-button tpv-entry-btn" disabled={code.length !== 5 || busy} onClick={() => void run(spectateRoom, false)}>SPECTATE BY CODE</button>
          <small>2–8 players · match lengths of 3, 5, or 10 hands · 3 free top-ups per match</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!room) {
    return (
      <main className="page tp-page">
        <section className="tp-entry" aria-live="polite">
          <h2>JOINING TABLE…</h2>
          {error && <div className="err" role="alert">{error}</div>}
          <button type="button" className="dark tpv-entry-btn" onClick={() => void leaveRoom()}>BACK</button>
        </section>
      </main>
    );
  }

  if (room.status === 'waiting') {
    if (room.matchmaking || session.quick) {
      return (
        <QuickMatchLobby
          gameType="teen_patti"
          gameLabel="TEEN PATTI"
          icon="♛"
          roomCode={session.gameId}
          room={room}
          selfId={session.playerId}
          onCancel={cancelQueue}
          busy={leaving}
          playSound={(sound) => sfx(sound)}
          error={error}
        />
      );
    }
    return (
      <main className="page casino tp-page">
        <button type="button" className="back" onClick={() => void leaveRoom()}>← LEAVE TABLE</button>
        <section className="tp-lobby">
          <span className="eyebrow">TEEN PATTI · PRIVATE TABLE</span>
          <h2>{session.gameId}</h2>
          <p>Share this room code with your players.</p>
          {!room.is_spectator && <RoomInvitePanel gameType="teen_patti" roomCode={session.gameId} />}
          <SpectatorList names={room.spectators} className="tp-spectator-list" />
          {room.is_spectator && <p className="waiting-host">SPECTATING · PLAYERS’ HANDS STAY PRIVATE</p>}
          <div className="tp-lobby-seats">
            {room.players.map((player: any) => (
              <article key={player.id}>
                <PlayerActionMenu player={player} gameType="teen_patti" roomCode={room.game_id} isSelf={player.id === session.playerId} isBot={player.is_bot} picture={player.picture}>
                  {player.picture
                    ? <img className="tp-avatar" src={player.picture} alt="" referrerPolicy="no-referrer" />
                    : <span>{player.name.slice(0, 1).toUpperCase()}</span>}
                </PlayerActionMenu>
                <b>{player.name}</b>
                <small>{room.is_host && player.id === session.playerId ? 'HOST' : 'READY'} · {player.coins} COINS</small>
              </article>
            ))}
            {Array.from({ length: Math.max(0, 8 - room.players.length) }).map((_, index) => <article className="tp-open-seat" key={index}><span>+</span><b>OPEN SEAT</b><small>WAITING</small></article>)}
          </div>
          {room.is_host ? (
            <>
              <label className="tp-match-length" htmlFor="tp-hands">MATCH LENGTH
                <select id="tp-hands" value={selectedHands} disabled={busy} onChange={(event) => setSelectedHands(Number(event.target.value) as 3 | 5 | 10)}>
                  <option value={3}>3 HANDS</option>
                  <option value={5}>5 HANDS</option>
                  <option value={10}>10 HANDS</option>
                </select>
              </label>
              <button type="button" className="gold" disabled={room.players.length < 2 || busy} onClick={() => { haptic('confirm'); void run(() => api.teenPattiStart(session.gameId, selectedHands)); }}>START MATCH</button>
            </>
          ) : !room.is_spectator
            ? <p className="waiting-host">WAITING FOR THE HOST TO START</p>
            : null}
          <small>Three cards · 20 starting coins · 1-coin boot per hand · three free top-ups per match · no real-money play</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!game) {
    return (
      <main className="page tp-page">
        <section className="tp-entry" aria-live="polite">
          <h2>DEALING THE TABLE…</h2>
          <p>Loading the game. Please wait a moment.</p>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  /* ---- final standings with podium ---- */
  if (matchOver) {
    const results: any[] = game.match_standings || [];
    const podium = results.slice(0, 3);
    const order = podium.length === 3 ? [1, 0, 2] : podium.map((_, i) => i);
    const iWon = results[0]?.id === selfId;
    return (
      <main className="tpv-final">
        <ShowdownReveal result={showReveal} onClose={() => setShowReveal(null)} selfId={selfId} />
        {motion && iWon && <Confetti count={48} />}
        <section className="tpv-final-card" aria-labelledby="tp-final-title">
          <SpectatorList names={room.spectators} className="tp-spectator-list" />
          <span className="eyebrow">MATCH COMPLETE · {room.hands_played} HANDS</span>
          <h2 id="tp-final-title">{`${results[0]?.name || 'NO ONE'} WINS`}</h2>
          <ol className="tpv-podium" aria-label="Podium">
            {order.map((rank) => {
              const player = podium[rank];
              return (
                <li key={player.id} className={`tpv-step r${rank + 1}${player.id === selfId ? ' me' : ''}`} style={{ '--r': rank } as CSSProperties}>
                  <span className="tpv-step-crown" aria-hidden="true">{rank === 0 ? '♛' : rank === 1 ? '②' : '③'}</span>
                  <b>{player.id === selfId ? `${player.name} (YOU)` : player.name}</b>
                  <strong className={player.net >= 0 ? 'tp-positive' : 'tp-negative'}>{player.net > 0 ? '+' : ''}{player.net}</strong>
                  <span className="tpv-step-block" aria-hidden="true">{rank + 1}</span>
                </li>
              );
            })}
          </ol>
          <div className="tpv-final-list">
            {results.map((player: any, index: number) => (
              <article key={player.id} className={index === 0 ? 'lead' : ''}>
                <div>
                  <b>{index + 1}. {player.name}</b>
                  <small>{player.coins} coins left · {player.top_ups} top-ups · {player.contributed} staked · {player.payout} won</small>
                </div>
                <strong className={player.net >= 0 ? 'tp-positive' : 'tp-negative'}>{player.net > 0 ? '+' : ''}{player.net}</strong>
              </article>
            ))}
          </div>
          <p className="tpv-fine">Standings rank gameplay net. Free top-ups are tracked separately and have no cash value.</p>
          <div className="tpv-final-actions">
            {isQuick && !session.spectating && (
              <button type="button" className="tpv-btn gold" disabled={busy || searching} onClick={() => void startQuickMatch()}>{searching ? 'FINDING TABLE…' : 'PLAY AGAIN'}</button>
            )}
            {(isQuick ? !isSpectating : room.is_host) && (
              <div className="tpv-rematch">
                <label htmlFor="tp-rematch-hands">REMATCH LENGTH
                  <select id="tp-rematch-hands" value={selectedHands} disabled={busy} onChange={(event) => setSelectedHands(Number(event.target.value) as 3 | 5 | 10)}>
                    <option value={3}>3 HANDS</option>
                    <option value={5}>5 HANDS</option>
                    <option value={10}>10 HANDS</option>
                  </select>
                </label>
                <button type="button" className={`tpv-btn ${isQuick ? 'dark' : 'gold'}`} disabled={busy} onClick={() => { haptic('confirm'); void run(() => api.teenPattiRematch(session.gameId, selectedHands)); }}>{isQuick ? 'REMATCH THIS TABLE' : 'START REMATCH'}</button>
              </div>
            )}
            <button type="button" className="tpv-btn dark" onClick={() => void leaveRoom()}>{session.spectating ? 'LEAVE SPECTATING' : isQuick ? 'LEAVE' : 'BACK TO TEEN PATTI'}</button>
          </div>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  /* ---- the table ---- */
  const ownPlayer = game.players.find((player: any) => player.id === selfId);
  const handPlayers = new Map<string, any>((game.players || []).map((player: any) => [player.id, player]));
  const tablePlayers: any[] = room.players.map((player: any) => ({ ...player, ...handPlayers.get(player.id) }));
  const count = tablePlayers.length;
  const selfIndex = Math.max(0, tablePlayers.findIndex((player) => player.id === selfId));
  const activeId: string | null = incomingShow
    ? selfId
    : waitingShow
      ? tablePlayers.find((player) => player.name === pending.opponent_name)?.id ?? game.current_player_id
      : game.current_player_id;
  const activePlayer = tablePlayers.find((player) => player.id === activeId);
  const inHandCount = game.players.filter((player: any) => !player.folded && !player.eliminated).length;
  const recent = (game.recent_emotes || []).slice(0, 5).reverse();
  const hasCards = !!game.your_hand?.length;
  const displayHand: Array<string | undefined> = hasCards ? game.your_hand : [undefined, undefined, undefined];
  const handNo = room.hands_played + (handComplete ? 0 : 1);
  const winner = game.players.find((player: any) => player.id === game.winner_id);
  const turnLabel = incomingShow
    ? `${pending.opponent_name} REQUESTS A SHOW · ${pending.declines_left} DECLINES LEFT`
    : waitingShow
      ? `WAITING FOR ${pending.opponent_name} TO ANSWER`
      : isSpectating
        ? room.is_eliminated ? 'OUT OF COINS · SPECTATING' : 'SPECTATING TABLE'
        : handComplete
          ? 'HAND COMPLETE'
          : isTurn ? 'YOUR TURN' : `${activePlayer?.name || 'A player'} IS PLAYING`;
  const topUpsLeft = ownPlayer?.top_ups_left ?? 0;
  const canTopUp = game.available_actions.includes('top_up') && topUpsLeft > 0;

  const seatNodes = tablePlayers.map((player, index) => {
    const rel = (index - selfIndex + count) % count;
    const angle = Math.PI / 2 + (rel / count) * 2 * Math.PI;
    const left = 50 + 42 * Math.cos(angle);
    const top = 50 + 40 * Math.sin(angle);
    const isSelfSeat = player.id === selfId;
    const active = player.id === activeId && !handComplete && game.status === 'playing';
    const out = player.folded || player.eliminated;
    const isWinner = handComplete && player.id === game.winner_id;
    const status = player.eliminated ? 'OUT' : player.folded ? 'FOLDED' : player.seen ? 'SEEN' : 'BLIND';
    const seatTosses = tosses.filter((toss) => toss.id === player.id);
    return (
      <article
        key={player.id}
        data-seat-id={player.id}
        className={`tpv-seat${active ? ' active' : ''}${out ? ' folded' : ''}${isSelfSeat ? ' self' : ''}${isWinner ? ' winner' : ''}${active && lowClock ? ' low' : ''}`}
        style={{ '--sx': `${left.toFixed(2)}%`, '--sy': `${top.toFixed(2)}%`, '--i': rel, order: isSelfSeat ? 99 : rel } as CSSProperties}
      >
        <div className="tpv-avatar-wrap">
          {active && secLeft !== null && <Ring fraction={secLeft / turnLimit} className={lowClock ? 'low' : ''} />}
          <PlayerActionMenu
            className="tpv-avatar-menu"
            player={player}
            gameType="teen_patti"
            roomCode={session.gameId}
            isSelf={isSelfSeat}
            isBot={player.is_bot}
            picture={player.picture}
          >
            <span className="tpv-avatar">
              {player.picture
                ? <img src={player.picture} alt="" referrerPolicy="no-referrer" />
                : <em>{player.name.slice(0, 1).toUpperCase()}</em>}
            </span>
          </PlayerActionMenu>
          {isWinner && <span className="tpv-crown" aria-hidden="true">♛</span>}
        </div>
        <b className="tpv-name">{isSelfSeat ? 'YOU' : player.name}</b>
        <span className="tpv-coins">{player.coins}<small> coins</small></span>
        <small className="tpv-status">{status}{!out && player.contributed ? ` · IN ${player.contributed}` : ''}</small>
        {active && !isSelfSeat && !incomingShow && <span className="tpv-thinking" role="img" aria-label={`${player.name} is thinking`}><i /><i /><i /></span>}
        {!isSelfSeat && !player.eliminated && (
          <span className="tpv-minicards" aria-hidden="true">
            <i /><i /><i />
          </span>
        )}
        {seatTosses.map((toss) => (
          <span className="tpv-toss" key={toss.key} aria-hidden="true" style={{ '--tx': `${toss.dx}px`, '--ty': `${toss.dy}px` } as CSSProperties}>
            <i /><i /><i />
          </span>
        ))}
        {burst && burst.winnerId === player.id && <CoinBurst key={burst.key} />}
      </article>
    );
  });

  return (
    <main className={`tpv-game${motion ? '' : ' tpv-still'}`}>
      <header className="tpv-header">
        <button type="button" className="tpv-exit" onClick={() => void leaveRoom()}>← EXIT</button>
        <b>♛ TEEN PATTI</b>
        <span className="tpv-room">{isQuick ? 'QUICK MATCH' : <>ROOM <strong>{session.gameId}</strong></>}</span>
      </header>
      <div className="tpv-sr" role="status" aria-live="assertive">{needsMe ? (incomingShow ? 'A show was requested. Answer it.' : 'Your turn.') : ''}</div>
      <ShowdownReveal result={showReveal} onClose={() => setShowReveal(null)} selfId={selfId} />

      <div className="tpv-scroll">
        <div className="tpv-stage">
          <div className="tpv-main">
            <SpectatorList names={room.spectators} className="tp-spectator-list" />
            <section className="tpv-table-wrap" aria-label="Teen Patti table">
              <div ref={tableRef} className={`tpv-table${dealing ? ' dealing' : ''}${handComplete ? ' complete' : ''}`}>
                <div className="tpv-felt" aria-hidden="true" />
                <div className="tpv-seats">{seatNodes}</div>
                <div className="tpv-center" key={`hand-${handNo}`}>
                  <div className="tpv-pot" ref={potRef}>
                    <small>HAND {handNo} OF {room.hands_limit} · THE POT</small>
                    <PotDisplay value={game.pot ?? 0} motion={motion} pulseKey={potPulse} />
                    <span>COINS</span>
                  </div>
                  <div className="tpv-stake">CHAAL · {game.current_stake} SEEN / {Math.ceil(game.current_stake / 2)} BLIND</div>
                  {!isSpectating && (
                    <div className={`tpv-hand${hasCards ? ' seen' : ''}${dealing ? ' dealing' : ''}`} aria-label={hasCards ? 'Your cards' : 'Your cards, face down'}>
                      {displayHand.map((card, index) => <PlayingCard key={index} card={card} index={index} flipped={hasCards} />)}
                    </div>
                  )}
                  {isSpectating && <p className="tpv-hidden-note">Spectators cannot see private hands.</p>}
                </div>
                {popup && <div key={popup.key} className="tpv-popup" role="status"><span>{popup.text}</span><b>{popup.name}</b></div>}
                {burst && motion && <Confetti count={burst.mine ? 44 : 20} />}
              </div>
            </section>

            {handComplete && (
              <section className="tpv-result" aria-live="polite" aria-label={`Hand ${room.hands_played} complete`}>
                <span className="eyebrow">HAND {room.hands_played} COMPLETE</span>
                <div className="tpv-result-winner">
                  <span aria-hidden="true">♛</span>
                  <div>
                    <small>HAND WINNER</small>
                    <h2>{winner?.name || 'Winner'}</h2>
                    <p>Collected {game.pot} coins from the pot</p>
                  </div>
                </div>
                <div className="tpv-outcomes">
                  {game.players.map((player: any) => {
                    const won = player.id === game.winner_id;
                    return (
                      <article className={won ? 'won' : 'lost'} key={player.id}>
                        <b>{won ? 'WON' : 'LOST'} · {player.id === selfId ? 'YOU' : player.name}</b>
                        <strong className={player.net >= 0 ? 'tp-positive' : 'tp-negative'}>{player.net > 0 ? '+' : ''}{player.net}</strong>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}
          </div>

          <aside className="tpv-side" aria-label="Table information">
            {!isSpectating && !isQuick && <RoomInvitePanel gameType="teen_patti" roomCode={session.gameId} />}
            <div className="tpv-chips-row">
              <button type="button" className="tpv-pill" onClick={() => { haptic('tap'); setDialog('scores'); }}>TABLE SCORES <span>{room.hands_played}/{room.hands_limit}</span></button>
              {!isSpectating && <button type="button" className="tpv-pill" onClick={() => { haptic('tap'); setDialog('recharge'); }}>RECHARGE &amp; POT STATUS</button>}
              {!!room.spectators?.length && <span className="tpv-pill static">{room.spectators.length} WATCHING</span>}
            </div>
            <div className="tpv-emotes" role="group" aria-label="Send a table reaction">
              {emotes.map(([key, symbol]) => <button type="button" key={key} aria-label={`Send ${key}`} disabled={busy} onClick={() => void sendEmote(key)}>{symbol}</button>)}
            </div>
            <section className="tpv-chat" aria-label="Table chat">
              <div className="tpv-chat-head"><b>TABLE CHAT</b><span>LAST FIVE</span></div>
              <div className="tpv-chat-feed" role="log" aria-live="polite">
                {recent.length ? recent.map((item: any) => {
                  const author = room.players.find((player: any) => player.id === item.player_id)?.name || item.player_name || 'Player';
                  const text = item.kind === 'custom' ? item.custom_text
                    : item.kind === 'dialogue' ? tableTalk.find(([k]) => k === item.dialogue)?.[1]
                      : item.kind === 'system' ? 'LEFT THE TABLE'
                        : emotes.find(([k]) => k === item.emote)?.[1];
                  return <div key={`${item.player_id}-${item.created_at}`}><b>{author}</b><span>{text || 'Reacted'}</span></div>;
                }) : <small>No recent messages or reactions.</small>}
              </div>
              <button type="button" className="tpv-pill wide" onClick={() => { haptic('tap'); setDialog('talk'); }}>▤ TABLE TALK</button>
            </section>
          </aside>
        </div>
      </div>

      {/* sticky action bar */}
      <section className={`tpv-bar${needsMe ? ' mine' : ''}${needsMe && lowClock ? ' low' : ''}`} aria-label="Your actions">
        <div className="tpv-bar-top">
          <div className="tpv-turn">
            <span className="tpv-turn-label">{turnLabel}</span>
            {!isSpectating && (
              <span className="tpv-balance">BALANCE <b>{ownPlayer?.coins ?? 0}</b> · TOP-UPS <b>{topUpsLeft}</b> · BLIND PLAYS <b>{Math.max(0, 2 - (ownPlayer?.blind_plays || 0))}</b></span>
            )}
          </div>
          {secLeft !== null && game.status === 'playing' && !handComplete && (
            <div className={`tpv-clock${lowClock ? ' low' : ''}${needsMe ? ' mine' : ''}`} role="timer" aria-label={`${secLeft} seconds left for ${isTurn || incomingShow ? 'you' : activePlayer?.name || 'the player'}`}>
              <Ring fraction={secLeft / turnLimit} className={lowClock ? 'low' : ''} />
              <b>{secLeft}</b>
              <small>SEC</small>
            </div>
          )}
          {handComplete && canDealNext && isQuick && nextLeft !== null && (
            <div className="tpv-clock auto" role="timer" aria-label={`Next hand in ${Math.ceil(nextLeft)} seconds`}>
              <Ring fraction={nextLeft / AUTO_NEXT_TOTAL} />
              <b>{Math.ceil(nextLeft)}</b>
              <small>NEXT</small>
            </div>
          )}
        </div>

        {error && <div className="err tpv-err" role="alert">{error}</div>}

        {handComplete && (
          <div className="tpv-actions">
            {canDealNext
              ? <button type="button" className="tpv-btn gold" disabled={busy} onClick={() => void nextHand()}>{isQuick && nextLeft !== null ? `DEAL NEXT HAND · ${Math.ceil(nextLeft)}s` : 'DEAL NEXT HAND'}</button>
              : <p className="tpv-wait">{isSpectating ? 'Next hand starts shortly.' : 'Waiting for the host to deal the next hand.'}</p>}
          </div>
        )}

        {!handComplete && !isSpectating && !game.your_seen && game.available_actions.includes('see') && (
          <div className="tpv-actions single">
            <button type="button" className="tpv-btn see" disabled={busy} onClick={() => void act('see')}>👁 REVEAL MY CARDS</button>
          </div>
        )}

        {incomingShow && (
          <div className="tpv-actions">
            <button type="button" className="tpv-btn gold" disabled={busy} onClick={() => void act('accept_show')}>ACCEPT SHOW</button>
            {game.available_actions.includes('decline_show') && <button type="button" className="tpv-btn dark" disabled={busy} onClick={() => void act('decline_show')}>DECLINE SHOW</button>}
            {canTopUp && <button type="button" className="tpv-btn topup" disabled={busy} onClick={() => { haptic('select'); setDialog('topup'); }}>+20 FREE COINS</button>}
          </div>
        )}

        {canAct && (
          <div className="tpv-actions">
            {game.available_actions.includes('chaal') && <button type="button" className="tpv-btn gold big" disabled={busy} onClick={() => void act('chaal')}>CHAAL · {game.call_amount}</button>}
            {game.available_actions.includes('double') && <button type="button" className="tpv-btn double" disabled={busy} onClick={() => void act('double')}>DOUBLE TO {game.current_stake * 2} · {game.double_amount}</button>}
            {game.available_actions.includes('show') && <button type="button" className="tpv-btn show" disabled={busy} onClick={() => void act('show')}>{inHandCount === 2 ? 'FORCED SHOWDOWN' : `SHOW · ${game.next_show_target_name}`}</button>}
            {canTopUp && <button type="button" className="tpv-btn topup" disabled={busy} onClick={() => { haptic('select'); setDialog('topup'); }}>+20 FREE COINS</button>}
            {game.available_actions.includes('fold') && <button type="button" className="tpv-btn fold" disabled={busy} onClick={() => void act('fold')}>FOLD</button>}
          </div>
        )}
      </section>

      {/* dialogs */}
      {dialog === 'scores' && (
        <Dialog labelledBy="tp-scores-title" onClose={() => setDialog(null)} wide>
          <button type="button" className="tpv-dialog-close" aria-label="Close table scores" onClick={() => setDialog(null)}>×</button>
          <h2 id="tp-scores-title">TABLE SCORES</h2>
          <p className="tpv-fine">{room.hands_played} / {room.hands_limit} hands played</p>
          <h3>MATCH STANDINGS</h3>
          <div className="tpv-list">
            {(game.match_standings || []).map((player: any, index: number) => (
              <article key={player.id} className={index === 0 ? 'lead' : ''}>
                <b><span>{index + 1}</span>{player.id === selfId ? `${player.name} (YOU)` : player.name}</b>
                <small>{player.coins} coins · {player.contributed} staked · {player.payout} won</small>
                <strong className={player.net >= 0 ? 'tp-positive' : 'tp-negative'}>{player.net > 0 ? '+' : ''}{player.net}</strong>
              </article>
            ))}
          </div>
          <h3>HAND HISTORY</h3>
          <div className="tpv-list">
            {(room.hand_results || []).length ? [...room.hand_results].reverse().map((hand: any) => (
              <article className="hand" key={hand.hand_number}>
                <b>HAND {hand.hand_number}</b>
                <small>{hand.players.map((player: any) => `${player.name} ${player.net > 0 ? '+' : ''}${player.net}`).join(' · ')}</small>
              </article>
            )) : <small>No completed hands yet.</small>}
          </div>
          <button type="button" className="tpv-btn dark" onClick={() => setDialog(null)}>CLOSE</button>
        </Dialog>
      )}

      {dialog === 'recharge' && (
        <Dialog labelledBy="tp-recharge-title" onClose={() => setDialog(null)}>
          <button type="button" className="tpv-dialog-close" aria-label="Close recharge status" onClick={() => setDialog(null)}>×</button>
          <h2 id="tp-recharge-title">RECHARGE &amp; POT STATUS</h2>
          <div className="tpv-list">
            {game.players.map((player: any) => (
              <article key={player.id}>
                <b>{player.id === selfId ? 'YOU' : player.name}</b>
                <small>{player.top_ups} / 3 top-ups · {player.contributed} coins in pot</small>
              </article>
            ))}
          </div>
          <button type="button" className="tpv-btn dark" onClick={() => setDialog(null)}>CLOSE</button>
        </Dialog>
      )}

      {dialog === 'topup' && (
        <Dialog labelledBy="tp-topup-title" onClose={() => setDialog(null)}>
          <button type="button" className="tpv-dialog-close" aria-label="Cancel top-up" onClick={() => setDialog(null)}>×</button>
          <h2 id="tp-topup-title">+20 FREE COINS</h2>
          <p className="tpv-fine">Top up your stack with virtual coins. You have <b>{topUpsLeft}</b> free top-up{topUpsLeft === 1 ? '' : 's'} left this match. Coins have no cash value.</p>
          <div className="tpv-dialog-actions">
            <button type="button" className="tpv-btn gold" disabled={busy || !canTopUp} onClick={async () => { await act('top_up'); setDialog(null); }}>TAKE 20 COINS</button>
            <button type="button" className="tpv-btn dark" onClick={() => setDialog(null)}>NOT NOW</button>
          </div>
        </Dialog>
      )}

      {dialog === 'talk' && (
        <Dialog labelledBy="tp-talk-title" onClose={() => setDialog(null)} wide>
          <button type="button" className="tpv-dialog-close" aria-label="Close table talk" onClick={() => setDialog(null)}>×</button>
          <h2 id="tp-talk-title">TABLE TALK</h2>
          <div className="tpv-talk">
            {tableTalk.map(([key, line]) => <button type="button" key={key} disabled={busy} onClick={() => { void sendDialogue({ dialogue: key }); setDialog(null); }}>{line}</button>)}
          </div>
          <form className="tpv-talk-form" onSubmit={(event) => { event.preventDefault(); if (customText.trim()) { void sendDialogue({ custom_text: customText.trim() }); setDialog(null); } }}>
            <input aria-label="Custom message" value={customText} maxLength={120} placeholder="Say something to the table…" onChange={(event) => setCustomText(event.target.value)} />
            <button type="submit" className="tpv-btn gold" disabled={busy || !customText.trim()}>SEND</button>
          </form>
        </Dialog>
      )}
    </main>
  );
}
