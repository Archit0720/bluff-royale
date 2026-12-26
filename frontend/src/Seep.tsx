import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { api, ApiError } from './api';
import type { UiSound } from './royale-audio';
import { haptic, type HapticName } from './haptics';
import RoomInvitePanel from './RoomInvitePanel';
import DraggableChatLauncher from './DraggableChatLauncher';
import SpectatorList from './SpectatorList';
import PlayerActionMenu from './PlayerActionMenu';
import QuickMatchLobby from './QuickMatchLobby';
import {
  cardName, cardPoints, completeBuildFloorIds, floorCards, legalMovesForCard, rankValue, showCard, suggestionKind, suits,
  type FloorItem, type SeepMove, type SeepMoves,
} from './seep-rules';
import { Confetti, CountUp, DealRing, Seat, Sheet, motionAllowed, useMedia, type Pos } from './seep-ui';
import './seep.css';

type Props = {
  initialName: string;
  initialCode?: string;
  playSound: (sound?: UiSound) => void;
  onExit: () => void;
  /** Show hostless quick-match setup instead of the private-room entry form. */
  autoQuickMatch?: boolean;
};
type Session = { gameId: string; playerId: string; spectating?: boolean };
type Ghost = { item: FloorItem; index: number; dir: Pos | 'merge' };
type MoveFx = { key: number; pos: Pos; kind: string; card?: string; pts: number };

const handRankOrder = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const reactions: [string, string][] = [['😂', 'Laugh'], ['😮', 'Wow'], ['👏', 'Clap'], ['🔥', 'Fire'], ['👑', 'Crown']];
const talkLines = [
  ['waah_ustad', 'Ustaad, yeh capture pehle se plan tha ya floor ne khud cards de diye?'],
  ['balle_balle', 'Bhai, seep maar di! Ab score dekho.'],
  ['seedha_bol', 'Bid sambhal ke dost, matching card abhi haath mein hai na?'],
  ['kya_baat', 'Kya house banaya… ab matching card se pakka bhi karo!'],
];

const SESSION_KEY = 'playadda-seep-session';
const MUTE_KEY = 'playadda-seep-muted';
const DEFAULT_TURN = 25;

function loadSession(): Session | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function storeSession(session: Session | null) {
  try {
    if (session) window.localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage can be unavailable (private mode); rejoin simply will not work.
  }
}

function loadMuted() {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

function useSlow(active: boolean, ms: number) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), ms);
    return () => window.clearTimeout(timer);
  }, [active, ms]);
  return slow;
}

function Card({ card, selected, disabled, dim, suggestion, index, onClick }: { card: string; selected: boolean; disabled: boolean; dim?: boolean; suggestion?: 'capture' | 'seep' | 'build' | 'break'; index: number; onClick: () => void }) {
  const red = ['H', 'D'].includes(card.slice(-1));
  return (
    <button
      type="button"
      style={{ '--i': index } as CSSProperties}
      aria-label={cardName(card)}
      aria-pressed={selected}
      className={`seep-card${red ? ' seep-red' : ''}${selected ? ' seep-card-selected' : ''}${suggestion ? ` seep-card-suggested-${suggestion}` : ''}${dim ? ' seep-card-dim' : ''}`}
      disabled={disabled}
      onClick={onClick}
    >
      <small>{card.slice(0, -1)}</small><b>{suits[card.slice(-1)]}</b>
    </button>
  );
}

function labelFor(item: string) {
  return item.startsWith('house') ? item : showCard(item);
}

function describeMove(move: any, meId: string) {
  const mine = move.player_id === meId;
  const who = mine ? 'You' : move.player_name;
  const floor = (move.floor || []).map(labelFor).join(' + ');
  const card = move.card ? showCard(move.card) : '';
  let text = '';
  if (move.kind === 'bid') text = `${who} bid ${move.house_value}`;
  else if (move.kind === 'capture') text = `${who} captured ${floor} with ${card}`;
  else if (move.kind === 'build') text = `${who} built a house of ${move.house_value} with ${card}${floor ? ` + ${floor}` : ''}`;
  else if (move.kind === 'break') text = `${who} raised ${floor} to ${move.house_value} with ${card}`;
  else text = `${who} discarded ${card}`;
  return move.auto && mine ? `${text} (auto-played, time ran out)` : text;
}

function seatLayout(players: any[], meId: string): (any & { pos: Pos })[] {
  const n = players.length;
  const found = players.findIndex((player) => player.id === meId);
  const me = found < 0 ? 0 : found;
  return players.map((player, index) => {
    const rel = (index - me + n) % n;
    const pos: Pos = n <= 2 ? (rel === 0 ? 'bottom' : 'top') : (['bottom', 'left', 'top', 'right'] as Pos[])[rel];
    return { ...player, pos };
  });
}

function errorText(cause: unknown, fallback: string) {
  return cause instanceof ApiError || cause instanceof Error ? cause.message : fallback;
}

export default function Seep({ initialName, initialCode = '', playSound: rawPlaySound, onExit, autoQuickMatch = false }: Props) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [quickMode, setQuickMode] = useState<'1v1' | '2v2'>('2v2');
  const [session, setSession] = useState<Session | null>(() => (initialCode || autoQuickMatch ? null : loadSession()));
  const [room, setRoom] = useState<any>(null);
  const [game, setGame] = useState<any>(null);
  const [mode, setMode] = useState<'1v1' | '2v2'>('1v1');
  const [selectedCard, setSelectedCard] = useState('');
  const [dealerCandidate, setDealerCandidate] = useState('');
  const [focusMove, setFocusMove] = useState<SeepMove | null>(null);
  const [chatText, setChatText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dealing, setDealing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [muted, setMuted] = useState(loadMuted);
  const [armed, setArmed] = useState<SeepMove | null>(null);
  const [pickedFloor, setPickedFloor] = useState<string[]>([]);
  const [ghosts, setGhosts] = useState<Ghost[]>([]);
  const [fx, setFx] = useState<MoveFx | null>(null);
  const [floorFx, setFloorFx] = useState<Record<string, string>>({});
  const [bidFx, setBidFx] = useState<{ key: number; value: number; name: string } | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatPopup, setChatPopup] = useState<{ key: string; name: string; text: string } | null>(null);
  const [seenChat, setSeenChat] = useState(0);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [tick, setTick] = useState(0);
  const [expired, setExpired] = useState(false);
  const [seepCelebration, setSeepCelebration] = useState<any>(null);
  const prevFloorItems = useRef<FloorItem[]>([]);
  const fetchedAt = useRef(Date.now());
  const refreshing = useRef(false);
  const failures = useRef(0);
  const roomRef = useRef<any>(null);
  const roomFetchedAt = useRef(0);
  const lastMoveSeq = useRef<number | null>(null);
  const lastChatPopupKey = useRef<string | null>(null);
  const chatPopupInitialized = useRef(false);
  const lastDealKey = useRef('');
  const lastTurnKey = useRef('');
  const lastSeepKey = useRef('');
  const lastPhase = useRef('');
  const lastEndKey = useRef('');
  const initializedSeepEvents = useRef(false);
  const timers = useRef<number[]>([]);
  const chatEnd = useRef<HTMLDivElement>(null);
  const coarsePointer = useMemo(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
    [],
  );
  const wide = useMedia('(min-width: 900px)');
  const chatInputId = useId();
  const nameId = useId();
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const motion = motionAllowed();
  const playSound = useCallback((sound?: UiSound) => {
    if (!mutedRef.current) rawPlaySound(sound);
  }, [rawPlaySound]);
  const hap = useCallback((pattern: HapticName) => {
    if (!mutedRef.current) haptic(pattern);
  }, []);
  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);
  useEffect(() => () => timers.current.forEach((timer) => window.clearTimeout(timer)), []);

  const updateSession = useCallback((next: Session | null) => {
    storeSession(next);
    setSession(next);
  }, []);
  const toggleMuted = () => {
    setMuted((current) => {
      try { window.localStorage.setItem(MUTE_KEY, current ? '0' : '1'); } catch { /* ignore */ }
      return !current;
    });
  };

  const resetLocal = useCallback(() => {
    roomRef.current = null;
    roomFetchedAt.current = 0;
    lastMoveSeq.current = null;
    lastDealKey.current = '';
    lastTurnKey.current = '';
    lastSeepKey.current = '';
    lastPhase.current = '';
    lastEndKey.current = '';
    initializedSeepEvents.current = false;
    prevFloorItems.current = [];
    setRoom(null);
    setGame(null);
    setGhosts([]);
    setFx(null);
    setFloorFx({});
    setBidFx(null);
    setSelectedCard('');
    setArmed(null);
    setFocusMove(null);
    setSeepCelebration(null);
    setChatOpen(false);
    setSeenChat(0);
    setExpired(false);
    setError('');
  }, []);

  const refresh = useCallback(async (force = false) => {
    if (!session || (refreshing.current && !force)) return;
    refreshing.current = true;
    try {
      let nextRoom = roomRef.current;
      if (!nextRoom || nextRoom.status === 'waiting' || force || Date.now() - roomFetchedAt.current > 5000) {
        nextRoom = await api.seepRoom(session.gameId);
        roomFetchedAt.current = Date.now();
        roomRef.current = nextRoom;
      }
      const nextGame = nextRoom.status === 'waiting' ? null : await api.seepState(session.gameId);
      fetchedAt.current = Date.now();
      failures.current = 0;
      setRoom(nextRoom);
      setGame(nextGame);
      setOffline(false);
      setError('');
    } finally {
      refreshing.current = false;
    }
  }, [session]);

  useEffect(() => {
    if (!session) return;
    const onFail = (cause: unknown) => {
      if (cause instanceof ApiError && (cause.status === 404 || cause.status === 403)) {
        setExpired(true);
        return;
      }
      if (cause instanceof ApiError && cause.status < 500) {
        setError(cause.message);
        return;
      }
      failures.current += 1;
      if (failures.current >= 2) setOffline(true);
    };
    refresh().catch(onFail);
    const timer = window.setInterval(() => refresh().catch(onFail), 1000);
    return () => window.clearInterval(timer);
  }, [session?.gameId, refresh]);

  // ---- derived values every hook below needs ----
  const isSpectating = Boolean(room?.is_spectator || session?.spectating);
  const isTurn = Boolean(game && session && !isSpectating && game.current_player_id === session.playerId);
  const ownTeam: number | undefined = game?.players?.find((player: any) => player.id === session?.playerId)?.team;
  const totalSeconds: number = game?.turn_seconds || DEFAULT_TURN;
  void tick;
  const secondsLeft: number | null = !game || game.turn_seconds_left == null
    ? null
    : Math.max(0, Math.ceil(game.turn_seconds_left - (Date.now() - fetchedAt.current) / 1000));
  const quick = Boolean(room?.matchmaking || game?.matchmaking);
  const chatCount: number = (game?.recent_emotes || []).length;

  // ---- hostless quick match ----
  const startQuickMatch = useCallback(async (targetMode: '1v1' | '2v2') => {
    setQuickMode(targetMode);
    setBusy(true);
    setError('');
    try {
      const result = await api.seepQuickMatch(targetMode);
      resetLocal();
      updateSession({ gameId: result.game_id, playerId: result.player_id });
    } catch (cause) {
      setError(errorText(cause, 'Could not find a table. Please try again.'));
    } finally {
      setBusy(false);
    }
  }, [resetLocal, updateSession]);

  // ---- phase sounds / haptics ----
  useEffect(() => {
    if (!game) return;
    const phase = `${game.status}:${game.hand_number}`;
    if (lastPhase.current && phase !== lastPhase.current && ['hand_complete', 'baazi_complete'].includes(game.status)) {
      playSound('success');
      hap('success');
    }
    lastPhase.current = phase;
  }, [game?.status, game?.hand_number, playSound, hap]);

  useEffect(() => {
    if (!game || !['baazi_complete', 'finished'].includes(game.status)) return;
    const key = `${session?.gameId}:${game.hand_number}`;
    if (lastEndKey.current === key) return;
    lastEndKey.current = key;
    const won = isSpectating || ownTeam === game.winner_team;
    playSound(won ? 'win' : 'lose');
    hap(won ? 'win' : 'lose');
  }, [game?.status, game?.hand_number, game?.winner_team, ownTeam, isSpectating, session?.gameId, playSound, hap]);

  useEffect(() => {
    const selection = game?.dealer_selection;
    const options: string[] = selection?.options || [];
    if (!selection || !options.length) {
      setDealerCandidate('');
      return;
    }
    const currentVote = ownTeam == null ? undefined : selection.votes?.[ownTeam];
    setDealerCandidate((current) => (
      currentVote && options.includes(currentVote)
        ? currentVote
        : options.includes(current)
          ? current
          : options[0]
    ));
  }, [
    game?.status,
    game?.hand_number,
    game?.dealer_selection?.kind,
    game?.dealer_selection?.started_at,
    game?.dealer_selection?.options?.join(','),
    game?.dealer_selection?.votes?.[ownTeam as number],
    ownTeam,
  ]);

  useEffect(() => {
    if (!game || !session) return;
    const key = `${session.gameId}:${game.hand_number}`;
    if (lastDealKey.current === key) return;
    lastDealKey.current = key;
    setDealing(true);
    playSound('deal');
    hap('deal');
    const timer = window.setTimeout(() => setDealing(false), 2100);
    return () => window.clearTimeout(timer);
  }, [game?.hand_number, session?.gameId, playSound, hap]);

  useEffect(() => {
    if (!game || !session) return;
    const key = `${game.hand_number}:${game.status}:${game.current_player_id || ''}`;
    if (key !== lastTurnKey.current && isTurn) {
      hap('turn');
      playSound('turn');
    }
    lastTurnKey.current = key;
  }, [game?.hand_number, game?.status, game?.current_player_id, isTurn, session?.playerId, playSound, hap]);

  useEffect(() => {
    if (!isTurn || secondsLeft === null || secondsLeft > 5 || secondsLeft <= 0) return;
    hap('tick');
    playSound('tick');
  }, [secondsLeft, isTurn, hap, playSound]);

  useEffect(() => {
    const event = [...(game?.recent_events || [])].reverse().find((item: any) => item.type === 'seep');
    if (!game) return;
    if (!event) {
      initializedSeepEvents.current = true;
      return;
    }
    const key = `${event.at}:${event.player_id}`;
    if (!initializedSeepEvents.current) {
      lastSeepKey.current = key;
      initializedSeepEvents.current = true;
      return;
    }
    if (lastSeepKey.current === key) return;
    lastSeepKey.current = key;
    const player = game.players.find((item: any) => item.id === event.player_id);
    setSeepCelebration({
      key,
      playerName: player?.name || 'Player',
      team: player?.team ?? 0,
      bonus: event.bonus,
      penalty: event.penalty || 0,
    });
    playSound('sweep');
    hap('success');
    later(() => setSeepCelebration((current: any) => (current?.key === key ? null : current)), 4200);
  }, [game?.recent_events, game?.players, playSound, hap, later]);

  useEffect(() => {
    if (!game || !['bidding', 'opening', 'playing'].includes(game.status)) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 500);
    return () => window.clearInterval(timer);
  }, [game?.status]);

  // ---- move animations (cards fly, captures sweep, houses build) ----
  useEffect(() => {
    if (!game || !session) return;
    const move = game.last_move;
    if (!move) return;
    if (lastMoveSeq.current === null) {
      lastMoveSeq.current = move.seq;
      return;
    }
    if (lastMoveSeq.current === move.seq) return;
    lastMoveSeq.current = move.seq;
    const seats = seatLayout(game.players, session.playerId);
    const pos: Pos = seats.find((seat) => seat.id === move.player_id)?.pos || 'top';
    const mine = move.player_id === session.playerId;
    if (move.kind === 'bid') {
      setBidFx({ key: move.seq, value: move.house_value, name: mine ? 'You' : move.player_name });
      playSound('reveal');
      hap('reveal');
      later(() => setBidFx((current) => (current?.key === move.seq ? null : current)), 2000);
      return;
    }
    const nextFloor = game.floor as FloorItem[];
    const remaining = new Set<string>(nextFloor.map((item) => item.id));
    const before = prevFloorItems.current;
    const beforeIds = new Set(before.map((item) => item.id));
    const removed = before.map((item, index) => ({ item, index })).filter((entry) => !remaining.has(entry.item.id));
    const marks: Record<string, string> = {};
    nextFloor.forEach((item) => {
      const old = before.find((candidate) => candidate.id === item.id);
      if (!old) marks[item.id] = item.kind === 'house' ? 'build' : 'new';
      else if (item.kind === 'house' && item.cemented && !old.cemented) marks[item.id] = 'cement';
      else if (item.kind === 'house' && (old.value !== item.value || old.group_count !== item.group_count)) marks[item.id] = 'raise';
    });
    void beforeIds;
    const capturedCards = [...removed.flatMap((entry) => floorCards(entry.item)), ...(move.kind === 'capture' && move.card ? [move.card] : [])];
    const pts = move.kind === 'capture' ? capturedCards.reduce((sum, card) => sum + cardPoints(card), 0) : 0;
    setFx({ key: move.seq, pos, kind: move.kind, card: move.card, pts });
    later(() => setFx((current) => (current?.key === move.seq ? null : current)), 1500);
    if (removed.length) {
      setGhosts(removed.map((entry) => ({ ...entry, dir: move.kind === 'build' || move.kind === 'break' ? 'merge' : pos })));
      later(() => setGhosts([]), 800);
    }
    if (Object.keys(marks).length) {
      setFloorFx(marks);
      later(() => setFloorFx({}), 1100);
    }
    playSound(move.kind === 'capture' ? 'capture' : 'card');
    if (mine) hap(move.kind === 'capture' ? 'success' : 'confirm');
    else hap('tap');
  }, [game?.last_move?.seq]);

  useEffect(() => {
    prevFloorItems.current = game?.floor || [];
  });

  useEffect(() => {
    if (!wide && chatOpen) setSeenChat(chatCount);
  }, [chatOpen, chatCount, wide]);

  useEffect(() => {
    chatEnd.current?.scrollTo?.({ top: chatEnd.current.scrollHeight });
  }, [chatCount, chatOpen]);

  useEffect(() => {
    if (!game) return;
    const newest = game.recent_emotes?.[0];
    if (!chatPopupInitialized.current) {
      chatPopupInitialized.current = true;
      lastChatPopupKey.current = newest
        ? `${newest.player_id}-${newest.created_at}`
        : null;
      return;
    }
    if (!newest) return;
    const key = `${newest.player_id}-${newest.created_at}`;
    if (lastChatPopupKey.current === key) return;
    lastChatPopupKey.current = key;
    const author = room?.players?.find((player: any) => player.id === newest.player_id)?.name
      || newest.player_name
      || 'Player';
    const text = newest.kind === 'report'
      ? `REPORT: ${newest.target_name} · ${newest.reason?.toUpperCase()}`
      : newest.kind === 'custom'
        ? newest.custom_text
        : newest.kind === 'dialogue'
          ? talkLines.find(([dialogue]) => dialogue === newest.dialogue)?.[1]
          : newest.kind === 'system'
            ? newest.system_event
            : newest.emote;
    setChatPopup({
      key,
      name: newest.kind === 'report' ? 'MODERATION NOTICE' : author,
      text: text || 'Reacted',
    });
  }, [game?.recent_emotes, room?.players]);

  useEffect(() => {
    if (!chatPopup) return;
    const timer = window.setTimeout(() => setChatPopup(null), 3000);
    return () => window.clearTimeout(timer);
  }, [chatPopup]);

  async function run(action: () => Promise<any>, refreshAfter = true) {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (refreshAfter) await refresh(true);
      return result;
    } catch (cause) {
      setError(errorText(cause, 'The move could not be completed.'));
      hap('error');
      playSound('error');
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  async function createRoom() {
    const result = await api.seepCreate(name.trim());
    updateSession({ gameId: result.game_id, playerId: result.player_id });
  }

  async function joinRoom() {
    const result = await api.seepJoin(code.trim(), name.trim());
    updateSession({ gameId: result.game_id, playerId: result.player_id });
  }

  async function spectateRoom() {
    const result = await api.seepSpectate(code.trim());
    updateSession({ gameId: result.game_id, playerId: '', spectating: true });
  }

  async function leaveRoom() {
    if (session?.spectating) {
      const left = await run(() => api.seepLeaveSpectating(session.gameId), false);
      if (!left) return;
    }
    setConfirmLeave(false);
    updateSession(null);
    resetLocal();
    setCode('');
    if (autoQuickMatch) onExit();
  }

  async function cancelSearch() {
    if (session) {
      setBusy(true);
      try { await api.seepLeaveLobby(session.gameId); } catch { /* the queue entry expires on its own */ }
      setBusy(false);
    }
    updateSession(null);
    resetLocal();
    onExit();
  }

  async function playAgain() {
    if (session) {
      try { await api.seepLeaveLobby(session.gameId); } catch { /* match already over */ }
    }
    updateSession(null);
    resetLocal();
    hap('confirm');
    playSound('confirm');
    await startQuickMatch(quickMode);
  }

  async function submitMove(move: SeepMove) {
    if (!session || !selectedCard) return;
    hap('confirm');
    playSound(move.action === 'capture' ? 'capture' : 'card');
    const result = await run(() => api.seepAction(
      session.gameId,
      move.action,
      selectedCard,
      move.floorIds,
      move.houseValue,
    ));
    if (result) { setSelectedCard(''); setFocusMove(null); setArmed(null); setPickedFloor([]); }
  }

  function chooseHandCard(card: string, hasMove: boolean) {
    setPickedFloor([]);
    setFocusMove(null);
    setArmed(null);
    const picking = selectedCard !== card;
    setSelectedCard(picking ? card : '');
    if (picking && !hasMove) {
      hap('error');
      playSound('error');
    } else {
      hap('select');
      playSound('tap');
    }
  }

  async function sendChat(text = chatText) {
    if (!session || !text.trim()) return;
    hap('tap');
    const result = await run(() => api.seepChat(session.gameId, text.trim()), false);
    if (result && text === chatText) setChatText('');
  }

  const slow = useSlow(busy || Boolean(session && !room && !expired), 3000);
  const banner = offline
    ? <div className="seep-net-banner seep-net-offline" role="status"><i /> Reconnecting… your table is safe, we will resume automatically.</div>
    : slow
      ? <div className="seep-net-banner" role="status"><i /> Waking the server… the free plan can take up to a minute.</div>
      : null;
  const rootClass = `seep-page${motion ? '' : ' seep-motion-off'}`;

  if (session && expired) {
    return (
      <main className={`page ${rootClass} seep-entry-page`}>
        <section className="seep-entry">
          <h1>TABLE CLOSED</h1>
          <p>Room {session.gameId} is no longer available. The server may have restarted, or the room expired. Create a new table or join with a fresh code.</p>
          <button type="button" className="gold" onClick={() => void leaveRoom()}>{autoQuickMatch ? 'BACK TO GAMES' : 'BACK TO SEEP'}</button>
        </section>
      </main>
    );
  }

  if (!session && autoQuickMatch) {
    return (
      <main className={`page ${rootClass} seep-entry-page`}>
        {banner}
        <section className="seep-entry seep-finding" aria-busy={busy}>
          <span className="seep-finding-orb" aria-hidden="true"><i>♦</i></span>
          <h1>SEEP</h1>
          <p role="status">{error ? 'We could not reach a table.' : 'Choose your table size.'}</p>
          <div className="seep-quick-mode" role="group" aria-label="Choose quick-match table size">
            <button type="button" className="gold" disabled={busy} onClick={() => void startQuickMatch('1v1')}>
              1v1 <small>PLAY HEAD-TO-HEAD</small>
            </button>
            <button type="button" className="gold" disabled={busy} onClick={() => void startQuickMatch('2v2')}>
              2v2 <small>PLAY WITH A PARTNER</small>
            </button>
          </div>
          {busy && <small>Searching for a {quickMode} game…</small>}
          {error && <div className="err" role="alert">{error}</div>}
          <button type="button" className="dark" onClick={onExit}>CANCEL</button>
        </section>
      </main>
    );
  }

  if (!session) {
    return (
      <main className={`page ${rootClass} seep-entry-page`}>
        <button type="button" className="back" onClick={onExit}>← GAMES</button>
        {banner}
        <section className="seep-entry">
          <span className="eyebrow">BLUFF ROYALE · CLASSIC INDIAN CARD GAME</span>
          <h1>SEEP</h1>
          <p>Build houses. Sweep the floor. Win the match.</p>
          <label htmlFor={nameId}>PLAYER NAME</label>
          <input id={nameId} value={name} maxLength={30} autoComplete="nickname" onChange={(event) => setName(event.target.value)} placeholder="Your table name" />
          <button type="button" className="gold" disabled={!name.trim() || busy} onClick={() => void run(createRoom, false)}>CREATE SEEP TABLE</button>
          <div className="seep-divider">OR JOIN A TABLE</div>
          <input className="seep-code" aria-label="Room code" autoCapitalize="characters" autoComplete="off" value={code} maxLength={5} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ROOM CODE" />
          <button type="button" className="dark" disabled={!name.trim() || code.length !== 5 || busy} onClick={() => void run(joinRoom, false)}>JOIN AS PLAYER</button>
          <button type="button" className="spectate-button" disabled={code.length !== 5 || busy} onClick={() => void run(spectateRoom, false)}>WATCH AS SPECTATOR</button>
          <small>1v1 or 2v2 · 12-card packets in 1v1 · 52-card deck</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!room) {
    return (
      <main className={`page ${rootClass} seep-entry-page`}>
        {banner}
        <section className="seep-entry" aria-busy="true">
          <h2>FINDING THE TABLE…</h2>
          {error && <div className="err" role="alert">{error}</div>}
          <button type="button" className="dark" onClick={() => void (autoQuickMatch ? cancelSearch() : leaveRoom())}>CANCEL</button>
        </section>
      </main>
    );
  }

  if (room.status === 'waiting' && room.matchmaking) {
    return (
      <>
        {banner}
        <QuickMatchLobby
          gameType="seep"
          gameLabel="SEEP"
          matchNote={`${room.matchmaking_mode || '2v2'} · teams stay together through each Baazi`}
          icon="♦"
          roomCode={room.game_id}
          room={room}
          selfId={session.playerId}
          busy={busy}
          error={error}
          playSound={playSound}
          onCancel={cancelSearch}
        />
      </>
    );
  }

  if (room.status === 'waiting') {
    const needed = mode === '1v1' ? 2 : 4;
    return (
      <main className={`page ${rootClass} seep-lobby-page`}>
        <button type="button" className="back" onClick={() => void leaveRoom()}>← LEAVE TABLE</button>
        {banner}
        <section className="seep-lobby">
          <span className="eyebrow">SEEP · PRIVATE TABLE</span>
          <h1>{room.game_id}</h1>
          <p>Choose your table format and invite your players.</p>
          {!room.is_spectator && <RoomInvitePanel gameType="seep" roomCode={room.game_id} />}
          <SpectatorList names={room.spectators} className="seep-watchers" />
          <ul className="seep-seat-grid">
            {room.players.map((player: any, index: number) => (
              <li key={player.id}>
                <PlayerActionMenu player={player} gameType="seep" roomCode={room.game_id} isSelf={player.id === session.playerId} isBot={player.is_bot} picture={player.picture}>
                  <span className="seep-lobby-avatar">{player.picture ? <img src={player.picture} alt="" referrerPolicy="no-referrer" /> : player.name.slice(0, 1).toUpperCase()}</span>
                </PlayerActionMenu>
                <b>{player.id === session.playerId ? 'YOU' : player.name}</b>
                <small>{room.is_host && player.id === session.playerId ? 'HOST' : mode === '2v2' ? `TEAM ${index % 2 + 1}` : 'PLAYER'}</small>
              </li>
            ))}
            {Array.from({ length: Math.max(0, needed - room.players.length) }).map((_, index) => <li className="seep-seat-open" key={`open-${index}`}><span className="seep-lobby-avatar">+</span><b>OPEN SEAT</b><small>WAITING</small></li>)}
          </ul>
          {room.is_host && !room.is_spectator && (
            <>
              <div className="seep-mode-select" role="group" aria-label="Choose Seep mode">
                {(['1v1', '2v2'] as const).map((option) => <button type="button" key={option} aria-pressed={mode === option} className={mode === option ? 'seep-mode-selected' : ''} onClick={() => { hap('select'); setMode(option); }}>{option}</button>)}
              </div>
              <button type="button" className="gold seep-start" disabled={busy || room.players.length !== needed} onClick={() => void run(() => api.seepStart(session.gameId, mode))}>
                START {mode} SEEP
              </button>
            </>
          )}
          {room.is_spectator && <p className="seep-waiting">YOU ARE WATCHING · WAITING FOR THE HOST</p>}
          {!room.is_spectator && !room.is_host && <p className="seep-waiting">WAITING FOR THE HOST TO START</p>}
          <small>{mode === '2v2' ? '4 seats · partners sit opposite · team points are combined' : '2 seats · every player scores for themselves'}</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!game) {
    return <main className={`page ${rootClass} seep-entry-page`}>{banner}<section className="seep-entry" aria-busy="true"><h2>SHUFFLING THE DECK…</h2></section></main>;
  }

  const seats = seatLayout(game.players, session.playerId);
  const posById: Record<string, Pos> = Object.fromEntries(seats.map((seat) => [seat.id, seat.pos]));
  const currentPlayer = game.players.find((player: any) => player.id === game.current_player_id);
  const canRestartMatch = !isSpectating && (room.is_host || quick);
  const dealerSelection = game.dealer_selection;
  const dealerOptions: string[] = dealerSelection?.options || [];
  const canChooseDealer = Boolean(
    !isSpectating
    && ownTeam != null
    && dealerSelection?.eligible_teams?.includes(ownTeam)
  );
  const teamNames = (team: number) => game.players.filter((player: any) => player.team === team).map((player: any) => (player.id === session.playerId ? 'You' : player.name)).join(' & ');
  const handCards: string[] = game.your_hand || [];
  const handGroups = handRankOrder.map((rank) => ({
    rank,
    cards: handCards.filter((card) => card.slice(0, -1) === rank),
  })).filter((group) => group.cards.length > 0);
  const legalMoves = (card: string): SeepMoves => legalMovesForCard(game.floor, handCards, card, game.status, game.bid_value, session.playerId);
  const availableCards = isTurn && ['opening', 'playing'].includes(game.status)
    ? handCards.map((card) => ({ card, moves: legalMoves(card) }))
    : [];
  const handRecommendation: { card: string; moves: SeepMoves } | null = selectedCard
    ? { card: selectedCard, moves: legalMoves(selectedCard) }
    : availableCards
      .filter((option) => option.moves.preferred)
      .sort((left, right) => {
        const priority = (move?: SeepMove) => move?.seep ? 5 : move ? ({ capture: 4, build: 3, break: 2, throw: 1 }[move.action]) : 0;
        return priority(right.moves.preferred) - priority(left.moves.preferred);
      })[0] || null;
  const baseMoves: SeepMoves = selectedCard ? legalMoves(selectedCard) : { builds: [] };
  // Hand-picked house: tap loose floor cards; the total with your card becomes the house value.
  let customBuild: SeepMove | undefined;
  if (selectedCard && pickedFloor.length) {
    const chosen = (game.floor as FloorItem[]).filter((item) => item.kind === 'card' && pickedFloor.includes(item.id));
    const total = rankValue(selectedCard) + chosen.reduce((sum, item) => sum + item.value, 0);
    const keeper = handCards.some((card) => card !== selectedCard && rankValue(card) === total);
    const house = (game.floor as FloorItem[]).find((item) => item.kind === 'house' && item.value === total);
    const hasHouseSpace = Boolean(house || (game.floor as FloorItem[]).filter((item) => item.kind === 'house').length < 2);
    const allowed = game.status === 'opening' ? total === game.bid_value : total >= 9 && total <= 13;
    const floorIds = completeBuildFloorIds(game.floor as FloorItem[], selectedCard, total, chosen.map((item) => item.id));
    if (chosen.length === pickedFloor.length && allowed && hasHouseSpace && !house?.cemented && (keeper || house?.partner_owned) && floorIds) {
      customBuild = { action: 'build', floorIds, houseValue: total };
    }
  }
  const selectedMoves: SeepMoves = customBuild
    ? { ...baseMoves, builds: [customBuild], preferred: customBuild }
    : baseMoves;
  const canPickFloor = Boolean(selectedCard && isTurn && ['opening', 'playing'].includes(game.status) && baseMoves.builds.length);
  const pickTotal = selectedCard
    ? rankValue(selectedCard) + (game.floor as FloorItem[]).filter((item) => pickedFloor.includes(item.id)).reduce((sum, item) => sum + item.value, 0)
    : 0;
  const shownMove = (armed || (focusMove && selectedCard ? focusMove : selectedMoves.preferred)) || undefined;
  const suggestedFloorIds = new Set(shownMove?.floorIds || []);
  const suggestedFloorKind = shownMove?.seep ? 'seep' : shownMove?.action;
  const cardHasMove = (card: string) => {
    const moves = legalMoves(card);
    return Boolean(moves.capture || moves.builds.length || moves.break || moves.throw);
  };
  const messages = (game.recent_emotes || []).slice(-30);
  const floorItems: { item: FloorItem; ghost?: Pos | 'merge' }[] = (game.floor as FloorItem[]).map((item) => ({ item }));
  ghosts.forEach((entry) => floorItems.splice(Math.min(entry.index, floorItems.length), 0, { item: entry.item, ghost: entry.dir }));
  const frac = secondsLeft === null ? 0 : Math.max(0, Math.min(1, secondsLeft / totalSeconds));
  const urgent = secondsLeft !== null && secondsLeft <= 5;
  const pile = (team: number) => game.team_captures?.[team] || { count: 0, points: 0 };
  const chatLocked = busy || ['waiting', 'finished'].includes(game.status);
  const unread = Math.max(0, chatCount - seenChat);

  const liveScore = (team: number): number => (game.live_scores ?? game.team_scores)[team];
  const liveHandScore = (team: number): number => (game.live_hand_scores ?? game.hand_scores)[team];
  const scoreBlock = (team: number) => (
    <article className={`seep-score-team seep-team-${team === 0 ? 'one' : 'two'} ${ownTeam === team ? 'seep-side-own' : ownTeam == null ? `seep-side-${team === 0 ? 'blue' : 'red'}` : 'seep-side-opponent'}${liveScore(team) >= liveScore(1 - team) ? ' seep-score-leading' : ''}${ownTeam === team ? ' seep-score-mine' : ''}`}>
      <small>{ownTeam === team ? 'YOUR TEAM' : `TEAM ${team + 1}`}</small>
      <b><CountUp value={liveScore(team)} motion={motion} /></b>
      <span>{teamNames(team)}</span>
      <em>{pile(team).count} cards · {pile(team).points} pts</em>
    </article>
  );

  if (game.status === 'baazi_complete' || game.status === 'finished') {
    const won = isSpectating || ownTeam === game.winner_team;
    const order = [game.winner_team, 1 - game.winner_team];
    return (
      <main className={`${rootClass} seep-finished-page${won ? ' seep-won' : ' seep-lost'}`}>
        <header className="seep-header"><button type="button" onClick={() => void leaveRoom()}>← EXIT</button><b><span aria-hidden="true">♠</span> SEEP</b><span className="seep-header-right">ROOM <strong>{room.game_id}</strong></span></header>
        {banner}
        {won && motion && <Confetti />}
        <section className="seep-finished" aria-labelledby="seep-end-title">
          <SpectatorList names={room.spectators} className="seep-watchers" />
          <span className="eyebrow">BAAZI COMPLETE · {game.baazi_number || 1} · {game.hand_number} DEALS</span>
          <h1 id="seep-end-title">{isSpectating ? `TEAM ${game.winner_team + 1} WINS` : won ? 'YOU WIN!' : 'GOOD GAME'}</h1>
          <p className="seep-end-sub">{isSpectating ? teamNames(game.winner_team) : won ? 'A clean Baazi finish. The next one starts after its dealer is chosen.' : `Team ${game.winner_team + 1} took this Baazi. The next one starts after its dealer is chosen.`}</p>
          <ol className="seep-podium">
            {order.map((team, place) => (
              <li key={team} className={`seep-podium-step seep-podium-${place + 1}${ownTeam === team ? ' seep-podium-mine' : ''}`}>
                <span className="seep-podium-crown" aria-hidden="true">{place === 0 ? '🏆' : '🥈'}</span>
                <small>{place === 0 ? '1ST' : '2ND'} · {ownTeam === team ? 'YOUR TEAM' : `TEAM ${team + 1}`}</small>
                <b><CountUp value={game.team_scores[team]} motion={motion} /></b>
                <span>{teamNames(team)}</span>
              </li>
            ))}
          </ol>
          {game.status === 'baazi_complete' && (
            <section className="seep-dealer-choice" aria-label="Next Baazi dealer selection">
              <b>TEAM {2 - game.winner_team} CHOOSES THE NEXT BAAZI DEALER</b>
              {canChooseDealer && dealerOptions.length > 0 ? (
                <div className="seep-dealer-controls">
                  <label>
                    Next dealer
                    <select value={dealerCandidate} onChange={(event) => setDealerCandidate(event.target.value)}>
                      {dealerOptions.map((id) => {
                        const player = game.players.find((item: any) => item.id === id);
                        return <option key={id} value={id}>{player?.id === session.playerId ? 'You' : player?.name || 'Player'}</option>;
                      })}
                    </select>
                  </label>
                  <button type="button" className="gold" disabled={busy || !dealerCandidate} onClick={() => void run(() => api.seepNextDeal(session.gameId, dealerCandidate))}>START NEXT BAAZI</button>
                </div>
              ) : (
                <p className="seep-waiting" role="status">Waiting for the losing team to choose its dealer…</p>
              )}
            </section>
          )}
          <div className="seep-end-actions">
            {quick && !isSpectating && <button type="button" className="gold" disabled={busy} onClick={() => void playAgain()}>PLAY AGAIN</button>}
            {canRestartMatch && <button type="button" className={quick ? 'dark' : 'gold'} disabled={busy} onClick={() => void run(() => api.seepRematch(session.gameId))}>{quick ? 'RESTART MATCH · SAME PLAYERS' : 'RESTART MATCH · SAME PLAYERS'}</button>}
            <button type="button" className="dark" onClick={() => void leaveRoom()}>{session.spectating ? 'LEAVE SPECTATING' : quick ? 'LEAVE' : 'BACK TO SEEP'}</button>
          </div>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  const statusText = game.status === 'bidding'
    ? `${currentPlayer?.name} · TO BID`
    : game.status === 'opening'
      ? `${currentPlayer?.name} · OPENING MOVE`
      : game.status === 'hand_complete'
        ? `DEAL ${game.hand_number} COMPLETE`
        : isSpectating ? 'YOU ARE WATCHING' : isTurn ? 'YOUR TURN' : `${currentPlayer?.name || 'PLAYER'}'S TURN`;
  const sameMove = (a: SeepMove | null, b?: SeepMove) => Boolean(a && b && a.action === b.action && a.houseValue === b.houseValue);
  const actionBtn = (label: string, move: SeepMove | undefined, cls = '', key = label) => {
    const isArmed = sameMove(armed, move);
    return (
      <button
        type="button"
        key={key}
        className={`seep-action-button ${cls}${move ? ' seep-action-available' : ' seep-action-muted'}${move?.seep ? ' seep-action-seep' : ''}${isArmed ? ' seep-action-armed' : ''}`}
        disabled={busy || !move}
        onMouseEnter={() => { if (!coarsePointer) setFocusMove(move || null); }}
        onFocus={() => setFocusMove(move || null)}
        onClick={() => {
          if (!move) return;
          if (coarsePointer && !isArmed && !sameMove(selectedMoves.preferred || null, move)) {
            setArmed(move);
            hap('select');
            return;
          }
          void submitMove(move);
        }}
      >{isArmed ? `TAP AGAIN · ${label}` : label}</button>
    );
  };

  const chatContent = (
    <>
      <div className="seep-chat-feed" ref={chatEnd} aria-live="polite" role="log" aria-label="Table talk messages">
        {messages.length ? messages.map((item: any, index: number) => {
          const author = room.players.find((player: any) => player.id === item.player_id)?.name || item.player_name || 'Player';
          const text = item.kind === 'custom' ? item.custom_text : item.kind === 'dialogue' ? talkLines.find(([key]) => key === item.dialogue)?.[1] : item.kind === 'system' ? item.system_event : item.emote;
          if (item.kind === 'report') {
            return <article className="seep-chat-message seep-report-notice" key={`${item.target_id}-${item.created_at || index}`}><b>MODERATION NOTICE</b><span>REPORT: {item.target_name} · {item.reason?.toUpperCase()}</span></article>;
          }
          return <article className="seep-chat-message" key={`${item.player_id}-${item.created_at || index}`}><b>{author}</b><span>{text || 'Reacted'}</span></article>;
        }) : <p>The table is quiet. Start the banter.</p>}
      </div>
      <div className="seep-reactions">{reactions.map(([reaction, label]) => <button type="button" key={reaction} aria-label={`Send ${label} reaction`} disabled={chatLocked} onClick={() => { hap('tap'); void run(() => api.seepEmote(session.gameId, reaction), false); }}>{reaction}</button>)}</div>
      <div className="seep-talk-presets">{talkLines.map(([key, text]) => <button type="button" key={key} disabled={chatLocked} onClick={() => { hap('tap'); void run(() => api.seepDialogue(session.gameId, { dialogue: key }), false); }}>{text}</button>)}</div>
      <form className="seep-chat-form" onSubmit={(event) => { event.preventDefault(); void sendChat(); }}>
        <input id={chatInputId} aria-label="Message to the table" value={chatText} maxLength={120} autoComplete="off" onChange={(event) => setChatText(event.target.value)} placeholder="Say something to the table…" />
        <button type="submit" className="gold" disabled={chatLocked || !chatText.trim()}>SEND</button>
      </form>
    </>
  );

  const handLabelClass = isTurn && ['opening', 'playing'].includes(game.status);
  let cardIndex = 0;

  return (
    <main className={`${rootClass} seep-table-page${dealing ? ' seep-is-dealing' : ''}${isTurn ? ' seep-my-turn' : ''}`}>
      {chatPopup && (
        <aside className="seep-transient-chat" key={chatPopup.key} role="status">
          <span>{chatPopup.text}</span>
          <b>{chatPopup.name}</b>
        </aside>
      )}
      <header className="seep-header">
        <button type="button" onClick={() => (isSpectating || ['hand_complete', 'baazi_complete'].includes(game.status) ? void leaveRoom() : setConfirmLeave(true))}>← EXIT</button>
        <b><span aria-hidden="true">♠</span> SEEP</b>
        <span className="seep-header-right"><span className="seep-header-room">{quick ? 'QUICK MATCH' : <>ROOM <strong>{room.game_id}</strong></>}</span>
          <button type="button" className="seep-mute" aria-pressed={muted} aria-label={muted ? 'Unmute sound and vibration' : 'Mute sound and vibration'} onClick={toggleMuted}>{muted ? '🔇' : '🔊'}</button>
        </span>
      </header>
      {banner}
      {seepCelebration && (
        <div className="seep-celebration" role="status" aria-live="assertive">
          <section className="seep-celebration-scene">
            {motion && <div className="seep-burst" aria-hidden="true">{Array.from({ length: 18 }).map((_, i) => <i key={i} style={{ '--a': `${i * 20}deg`, '--r': `${90 + (i % 3) * 40}px` } as CSSProperties} />)}</div>}
            <div className="seep-celebration-cards" aria-hidden="true"><span>♠</span><span>♦</span><span>♥</span><span>♣</span></div>
            <span className="seep-celebration-broom" aria-hidden="true">🧹</span>
            <div className="seep-celebration-title">
              <small>{seepCelebration.playerName.toUpperCase()} · SEEP!</small>
              <h2>CLEAN SWEEP!</h2>
              <p>
                TEAM {seepCelebration.team + 1} · {seepCelebration.penalty
                  ? `-${seepCelebration.penalty} POINT PENALTY`
                  : `+${seepCelebration.bonus} POINTS`}
              </p>
            </div>
          </section>
        </div>
      )}
      {bidFx && (
        <div className="seep-bid-reveal" role="status" key={bidFx.key}>
          <small>{bidFx.name.toUpperCase()} BID</small>
          <b>{bidFx.value}</b>
        </div>
      )}
      {(!quick && !isSpectating) || (room.spectators?.length ?? 0) > 0 ? (
        <div className="seep-table-tools">
          <SpectatorList names={room.spectators} className="seep-watchers" />
          {!quick && !isSpectating && <RoomInvitePanel gameType="seep" roomCode={room.game_id} />}
        </div>
      ) : null}
      <section className="seep-match-score" aria-label="Match score">
        {scoreBlock(0)}
        <div className="seep-deal-count"><small>BAAZI {game.baazi_number}</small><b>{game.hand_number}</b><span>{game.mode} · DEAL</span></div>
        {scoreBlock(1)}
      </section>
      <section className="seep-table-layout">
        <div className={`seep-play-area${dealing ? ' seep-dealing' : ''}`}>
          <div className="seep-status-line">
            <span aria-live="polite">{statusText}</span>
            {game.bid_value && <b>BID · {game.bid_value}</b>}
          </div>
          {secondsLeft !== null && (
            <div className={`seep-timer${urgent ? ' seep-timer-urgent' : ''}${isTurn ? ' seep-timer-mine' : ''}`} role="timer" aria-label={`${secondsLeft} seconds left`}>
              <i style={{ transform: `scaleX(${frac})` }} />
              <span>{isTurn ? 'YOUR MOVE' : `${currentPlayer?.name || 'PLAYER'}`} · {secondsLeft}s</span>
            </div>
          )}
          {game.last_move && !['hand_complete', 'baazi_complete'].includes(game.status) && (
            <div className={`seep-last-move${game.last_move.player_id === session.playerId ? ' seep-last-move-mine' : ''}`} key={game.last_move.seq} role="status">
              <b>LAST MOVE</b> {describeMove(game.last_move, session.playerId)}
            </div>
          )}
          {game.status === 'hand_complete' ? (
            <section className="seep-deal-result" aria-live="polite" aria-label="Deal result">
              <span className="eyebrow">DEAL RESULT</span>
              <div className="seep-round-scores">{[0, 1].map((team) => <article key={team} className={`${ownTeam === team ? 'seep-side-own' : ownTeam == null ? `seep-side-${team === 0 ? 'blue' : 'red'}` : 'seep-side-opponent'}`}><small>{ownTeam === team ? 'YOUR TEAM' : `TEAM ${team + 1}`}</small><b>+<CountUp value={game.hand_scores[team]} motion={motion} /></b><span>{game.team_scores[team]} TOTAL</span></article>)}</div>
              {game.sweeps.map((sweep: any, index: number) => (
                <p className="seep-sweep-note" key={index}>
                  SEEP! Team {sweep.team + 1} · {sweep.penalty
                    ? `-${sweep.penalty} point penalty; no bonus.`
                    : `+${sweep.bonus} points.`}
                </p>
              ))}
              {canChooseDealer
                ? (
                  <div className="seep-next-deal">
                    {quick && game.auto_next_deal_at ? <DealRing at={game.auto_next_deal_at} /> : null}
                    <label className="seep-dealer-select">
                      {dealerSelection?.kind === 'mutual' ? 'Propose next dealer' : 'Choose your team’s dealer'}
                      <select value={dealerCandidate} onChange={(event) => setDealerCandidate(event.target.value)}>
                        {dealerOptions.map((id) => {
                          const player = game.players.find((item: any) => item.id === id);
                          return <option key={id} value={id}>{player?.id === session.playerId ? 'You' : player?.name || 'Player'}</option>;
                        })}
                      </select>
                    </label>
                    <button type="button" className="gold" disabled={busy || !dealerCandidate} onClick={() => { hap('confirm'); playSound('deal'); void run(() => api.seepNextDeal(session.gameId, dealerCandidate)); }}>
                      {dealerSelection?.kind === 'mutual' ? 'PROPOSE DEALER' : 'DEAL NEXT HAND'}
                    </button>
                    {dealerSelection?.kind === 'mutual' && (
                      <small className="seep-dealer-votes">
                        TEAM 1: {dealerSelection.votes?.[0] ? game.players.find((player: any) => player.id === dealerSelection.votes[0])?.name : 'choose a dealer'}
                        {' · '}
                        TEAM 2: {dealerSelection.votes?.[1] ? game.players.find((player: any) => player.id === dealerSelection.votes[1])?.name : 'choose a dealer'}
                      </small>
                    )}
                  </div>
                )
                : <p className="seep-waiting" role="status">{isSpectating ? 'Next hand is about to be dealt…' : dealerSelection?.kind === 'mutual' ? 'Both teams must agree on the next dealer.' : `Team ${dealerSelection?.eligible_teams?.[0] + 1} chooses the next dealer.`}</p>}
            </section>
          ) : (
            <div className="seep-arena" data-seats={seats.length}>
              {seats.map((seat) => (
                <Seat
                  key={seat.id}
                  player={seat}
                  pos={seat.pos}
                  isSelf={seat.id === session.playerId}
                  ownTeam={ownTeam}
                  gameId={session.gameId}
                  active={Boolean(seat.is_current)}
                  frac={frac}
                  urgent={urgent}
                  motion={motion}
                />
              ))}
              <div className="seep-floor-wrap">
                {dealing && motion && (
                  <div className="seep-deal-fx" aria-hidden="true" key={game.hand_number}>
                    {seats.flatMap((seat, s) => [0, 1, 2].map((n) => <i key={`${seat.id}-${n}`} className={`seep-deal-card seep-deal-to-${seat.pos}`} style={{ animationDelay: `${(s + n * seats.length) * 90}ms` }} />))}
                  </div>
                )}
                <div className="seep-floor" role="group" aria-label="Floor">
                  {floorItems.map(({ item, ghost }) => {
                    const isHouse = item.kind === 'house';
                    const lit = !ghost && suggestedFloorIds.has(item.id);
                    const mark = !ghost ? floorFx[item.id] : undefined;
                    const classes = [
                      'seep-floor-item',
                      isHouse ? 'seep-house' : '',
                      isHouse && item.cemented ? 'seep-house-cemented' : '',
                      isHouse && item.owner_team === ownTeam ? 'seep-house-own' : '',
                      isHouse && ownTeam != null && item.owner_team != null && item.owner_team !== ownTeam ? 'seep-house-opponent' : '',
                      isHouse && ownTeam == null && item.owner_team === 0 ? 'seep-house-blue' : '',
                      isHouse && ownTeam == null && item.owner_team === 1 ? 'seep-house-opponent' : '',
                      mark ? `seep-fx-${mark}` : '',
                      lit ? `seep-floor-suggested-${suggestedFloorKind}` : !ghost && selectedCard && isTurn ? 'seep-floor-dim' : '',
                      ghost ? `seep-floor-ghost seep-ghost-${ghost}` : '',
                    ].filter(Boolean).join(' ');
                    return (
                      <article aria-hidden={ghost ? true : undefined} aria-label={isHouse ? `${item.value} house` : `Loose ${cardName(item.card!)}`} key={ghost ? `ghost-${item.id}` : item.id} className={`${classes}${!isHouse && pickedFloor.includes(item.id) ? ' seep-floor-picked' : ''}${!isHouse && canPickFloor && !ghost ? ' seep-floor-pickable' : ''}`}
                        {...(!isHouse && canPickFloor && !ghost ? {
                          role: 'button', tabIndex: 0,
                          'aria-pressed': pickedFloor.includes(item.id),
                          onClick: () => { hap('select'); setArmed(null); setPickedFloor((cur) => cur.includes(item.id) ? cur.filter((id) => id !== item.id) : [...cur, item.id]); },
                          onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); hap('select'); setArmed(null); setPickedFloor((cur) => cur.includes(item.id) ? cur.filter((id) => id !== item.id) : [...cur, item.id]); } },
                        } : {})}>
                        {isHouse ? (
                          <>
                            <span className="seep-house-value">{item.value}</span>
                            <small>{item.cemented ? 'PAKKA HOUSE' : 'KACHCHA HOUSE'}</small>
                            <div className="seep-house-cards" aria-label={`${item.group_count || 1} groups`}>
                              {Array.from({ length: item.group_count || 1 }).map((_, index) => <em key={index} aria-hidden="true">GROUP</em>)}
                            </div>
                          </>
                        ) : (
                          <><small>{item.value}</small><b className={['H', 'D'].includes(item.card!.slice(-1)) ? 'seep-red-text' : ''}>{showCard(item.card!)}</b></>
                        )}
                      </article>
                    );
                  })}
                  {!game.floor.length && !ghosts.length && <span className="seep-empty-floor">FLOOR CLEAR</span>}
                </div>
                {fx && fx.card && (
                  <div className={`seep-fly seep-fly-from-${fx.pos}`} key={fx.key} aria-hidden="true">
                    <span className={`seep-fly-card${['H', 'D'].includes(fx.card.slice(-1)) ? ' seep-red' : ''}`}><small>{fx.card.slice(0, -1)}</small><b>{suits[fx.card.slice(-1)]}</b></span>
                  </div>
                )}
                {fx && fx.pts > 0 && (
                  <div className={`seep-points-pop seep-pop-to-${fx.pos}`} key={`pts-${fx.key}`} aria-hidden="true">+{fx.pts}</div>
                )}
              </div>
            </div>
          )}
          <div className="seep-dock">
            <div className="seep-hand-wrap">
              <div className="seep-hand-heading"><b>{isSpectating ? 'PLAYER HANDS ARE PRIVATE' : 'YOUR HAND'}</b><span>{game.mode === '1v1' ? `PACK ${game.deal_stage < 2 ? '1' : '2'} OF 2 · ` : ''}{handCards.length} CARDS</span></div>
              {!isSpectating && (
                <div className="seep-hand-groups" role="group" aria-label="Your hand">
                  {handGroups.map((group) => (
                    <div className="seep-hand-group" key={group.rank}>
                      {group.cards.map((card) => {
                        const index = cardIndex;
                        cardIndex += 1;
                        const hasMove = cardHasMove(card);
                        return (
                          <Card
                            key={card}
                            card={card}
                            index={index}
                            selected={selectedCard === card}
                            dim={handLabelClass && !hasMove}
                            suggestion={handRecommendation && rankValue(handRecommendation.card) === rankValue(card) ? suggestionKind(handRecommendation.moves.preferred) : undefined}
                            disabled={!isTurn || game.status === 'hand_complete' || game.status === 'bidding'}
                            onClick={() => chooseHandCard(card, hasMove)}
                          />
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>
            {isTurn && game.status === 'bidding' && (
              <div className="seep-action-bar"><span>Bid a value (9–13) that you hold in your hand.</span>{game.bid_options.map((value: number) => <button type="button" className="seep-action-button seep-action-available" key={value} disabled={busy} onClick={() => { hap('confirm'); playSound('confirm'); void run(() => api.seepBid(session.gameId, value)); }}>{value === 11 ? 'J' : value === 12 ? 'Q' : value === 13 ? 'K' : value} BID</button>)}</div>
            )}
            {isTurn && ['opening', 'playing'].includes(game.status) && (
              <div className="seep-action-bar" onMouseLeave={() => setFocusMove(null)}>
                <span>{!selectedCard
                  ? (game.status === 'opening' ? 'Pick the card that matches your bid.' : 'Pick a card from your hand. Only the possible moves will light up.')
                  : pickedFloor.length ? (customBuild ? `Build a house of ${customBuild.houseValue}: tap BUILD.` : `Your card + picked cards = ${pickTotal}. Make 9–13 and keep a matching card.`)
                  : armed ? 'Floor cards for this move are highlighted. Tap the same button again to confirm.'
                  : coarsePointer ? 'Tap a lit-up move to preview it, then tap again to confirm.' : 'Possible moves are lit up, and the floor cards they use are highlighted.'}</span>
                {actionBtn(selectedMoves.capture?.seep ? 'CAPTURE · SEEP!' : 'CAPTURE', selectedMoves.capture)}
                {selectedMoves.builds.length
                  ? selectedMoves.builds.map((move) => actionBtn(`BUILD HOUSE ${move.houseValue}`, move, 'seep-build-button', `build-${move.houseValue}`))
                  : actionBtn('BUILD HOUSE', undefined, 'seep-build-button')}
                {game.status === 'playing' && actionBtn(selectedMoves.break ? `BREAK → ${selectedMoves.break.houseValue}` : 'BREAK HOUSE', selectedMoves.break, 'seep-break-button')}
                {actionBtn('DISCARD', selectedMoves.throw, 'seep-throw-button')}
              </div>
            )}
            {error && <div className="err seep-error" role="alert">{error}</div>}
          </div>
        </div>
        {wide && (
          <aside className="seep-chat-panel" aria-label="Table talk">
            <div className="seep-chat-heading"><b>TABLE TALK</b><span>LIVE</span></div>
            {chatContent}
          </aside>
        )}
      </section>
      <details className="seep-score-history">
        <summary>MATCH SCORE · DEAL HISTORY <span>{liveScore(0)} — {liveScore(1)}</span></summary>
        <div className="seep-history-body">
          <div className="seep-round-scores">{[0, 1].map((team) => <article key={team}><small>{ownTeam === team ? 'YOUR TEAM' : `TEAM ${team + 1}`} · THIS DEAL</small><b>{liveHandScore(team)}</b><span>{liveScore(team)} TOTAL</span></article>)}</div>
          {(game.deal_history || []).map((deal: any) => <p key={deal.hand_number}>DEAL {deal.hand_number} · TEAM 1 +{deal.hand_scores[0]} · TEAM 2 +{deal.hand_scores[1]}</p>)}
        </div>
      </details>
      <details className="seep-rules">
        <summary>HOW TO PLAY</summary>
        <div>
          <p>Bid a value from 9 to 13. Play the bid card to capture matching floor cards, build a house of that value, or place it on the floor. In 1v1, each player receives 12 cards per packet; play the first packet completely before the remaining 12 cards each are dealt.</p>
          <p>Build at most two houses of different values and keep a matching card to protect yours. A teammate can support a partner's house. You may raise an uncemented opponent's house; a Pakka house cannot be increased or broken. Keep your last matching card to capture your own house.</p>
          <p>Spades score their face value, other aces 1, and the 10♦ scores 6. An opening-play sweep earns 25 points; other sweeps earn 50, except a sweep on the last play has no bonus. Each team may earn seep bonuses on at most two sweeps per deal; a third or later seep earns no bonus and costs that team 100 points. Khoti (either team below 20, including bonuses and penalties) takes precedence; otherwise a 100-point cumulative lead ends the Baazi after a deal. Scores reset for the next Baazi. The losing team chooses its dealer; for ordinary deals, the lower-scoring team deals next, and tied deal scores require both teams to agree on a dealer. You have {totalSeconds} seconds per turn.</p>
        </div>
      </details>
      {!wide && (
        <DraggableChatLauncher storageKey="seep-chat-launcher-y-v2" className="draggable-chat-anchor seep-chat-float">
          <button type="button" data-chat-drag-handle className="seep-chat-float-btn" aria-expanded={chatOpen} aria-controls="seep-chat-popup" aria-label={`${chatOpen ? 'Close' : 'Open'} table talk${unread ? `, ${unread} new` : ''}`} onClick={() => { hap('tap'); setChatOpen((open) => !open); }}>
            <span aria-hidden="true">💬</span>{unread > 0 && <i aria-hidden="true">{unread > 9 ? '9+' : unread}</i>}
          </button>
          {chatOpen && (
            <section id="seep-chat-popup" className="seep-chat-popup" aria-label="Table talk">
              <header><b>TABLE TALK</b><button type="button" aria-label="Close table talk" onClick={() => setChatOpen(false)}>×</button></header>
              {chatContent}
            </section>
          )}
        </DraggableChatLauncher>
      )}
      {confirmLeave && (
        <Sheet title="LEAVE THE TABLE?" className="seep-confirm-sheet" onClose={() => setConfirmLeave(false)}>
          <p className="seep-confirm-copy">{quick ? 'Your seat will keep playing for you on the clock, but you will not be able to rejoin this match.' : 'You can rejoin this table later with the room code while it is still open.'}</p>
          <div className="seep-confirm-actions">
            <button type="button" className="gold" data-autofocus onClick={() => setConfirmLeave(false)}>STAY AT TABLE</button>
            <button type="button" className="dark" onClick={() => void leaveRoom()}>LEAVE</button>
          </div>
        </Sheet>
      )}
    </main>
  );
}
