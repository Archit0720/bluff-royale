import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from './api';
import type { UiSound } from './royale-audio';
import RoomInvitePanel from './RoomInvitePanel';
import SpectatorList from './SpectatorList';
import PlayerActionMenu from './PlayerActionMenu';
import './seep.css';

type Props = {
  initialName: string;
  initialCode?: string;
  playSound: (sound?: UiSound) => void;
  onExit: () => void;
};
type Session = { gameId: string; playerId: string; spectating?: boolean };
type FloorItem = { id: string; kind: 'card' | 'house'; card?: string; value: number; cards?: string[]; owners?: number[]; cemented?: boolean };
type SeepMove = { action: 'capture' | 'build' | 'break' | 'throw'; floorIds: string[]; houseValue?: number; seep?: boolean };
type SeepMoves = { capture?: SeepMove; builds: SeepMove[]; break?: SeepMove; throw?: SeepMove; preferred?: SeepMove };
const suits: Record<string, string> = { C: '♣', D: '♦', H: '♥', S: '♠' };
const handRankOrder = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const reactions = ['😂', '😮', '👏', '🔥', '👑'];
const talkLines = [
  ['waah_ustad', 'Ustaad, woh move bhi calculate hua tha ya bas luck ne bhai bana diya?'],
  ['balle_balle', 'Bhai, floor clear hai aur confidence full form mein.'],
  ['seedha_bol', 'Dimaag laga dost, board pe koi free card nahi hai.'],
  ['kya_baat', 'Kya house banaya… building permit bhi nahi liya.'],
];

const SESSION_KEY = 'playadda-seep-session';
const MUTE_KEY = 'playadda-seep-muted';
let hapticsEnabled = true;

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

function showCard(card: string) {
  const suit = card.slice(-1);
  return `${card.slice(0, -1)}${suits[suit] || suit}`;
}

function rankValue(card: string) {
  const rank = card.slice(0, -1);
  return ({ A: 1, J: 11, Q: 12, K: 13 } as Record<string, number>)[rank] || Number(rank);
}

function canCapture(floor: FloorItem[], value: number) {
  if (floor.some((item) => item.kind === 'house' && item.value === value)) return true;
  return findLooseSubset(floor.filter((item) => item.kind === 'card'), value) !== null;
}

function findLooseSubset(cards: FloorItem[], target: number, start = 0, selected: FloorItem[] = []): FloorItem[] | null {
  const sum = selected.reduce((total, item) => total + item.value, 0);
  if (selected.length && sum === target) return selected;
  if (sum >= target) return null;
  for (let index = start; index < cards.length; index += 1) {
    const item = cards[index];
    if (sum + item.value > target) continue;
    const result = findLooseSubset(cards, target, index + 1, [...selected, item]);
    if (result) return result;
  }
  return null;
}

function looseCaptureGroups(cards: FloorItem[], target: number) {
  const remaining = [...cards];
  const captured: FloorItem[] = [];
  while (true) {
    const group = findLooseSubset(remaining, target);
    if (!group) return captured;
    captured.push(...group);
    const groupIds = new Set(group.map((item) => item.id));
    for (let index = remaining.length - 1; index >= 0; index -= 1) {
      if (groupIds.has(remaining[index].id)) remaining.splice(index, 1);
    }
  }
}

function captureSuggestion(floor: FloorItem[], value: number) {
  const loose = floor.filter((item) => item.kind === 'card');
  const groups = looseCaptureGroups(loose, value);
  const house = floor.find((item) => item.kind === 'house' && item.value === value);
  const ids = [...groups.map((item) => item.id), ...(house ? [house.id] : [])];
  if (!ids.length) return null;
  return {
    ids,
    seep: ids.length === floor.length,
  };
}

function canBuildHouse(floor: FloorItem[], hand: string[], houseValue: number) {
  const loose = floor.filter((item) => item.kind === 'card');
  return hand.some((card) => {
    const needed = houseValue - rankValue(card);
    return needed > 0
      && hand.some((keeper) => keeper !== card && rankValue(keeper) === houseValue)
      && findLooseSubset(loose, needed) !== null;
  });
}

function legalMovesForCard(
  floor: FloorItem[],
  hand: string[],
  card: string,
  team: number | undefined,
  status: string,
  bidValue: number | null,
): SeepMoves {
  const value = rankValue(card);
  const loose = floor.filter((item) => item.kind === 'card');
  const capture = (status !== 'opening' || value === bidValue)
    ? captureSuggestion(floor, value)
    : null;
  const targets = status === 'opening' ? (bidValue ? [bidValue] : []) : [9, 10, 11, 12, 13];
  const blockedByCapture = status === 'playing' && canCapture(floor, value);
  const builds: SeepMove[] = blockedByCapture ? [] : targets.flatMap((target) => {
    const needed = target - value;
    const keeperExists = hand.some((candidate) => candidate !== card && rankValue(candidate) === target);
    const group = needed > 0 && keeperExists ? findLooseSubset(loose, needed) : null;
    return group ? [{ action: 'build' as const, floorIds: group.map((item) => item.id), houseValue: target }] : [];
  });
  const breakHouse = status === 'playing' && !blockedByCapture
    ? floor.find((item) => item.kind === 'house'
      && !item.cemented
      && !(item.owners || []).includes(team as number)
      && item.value + value >= 9
      && item.value + value <= 13
      && hand.some((candidate) => candidate !== card && rankValue(candidate) === item.value + value))
    : undefined;
  const breaking = breakHouse
    ? { action: 'break' as const, floorIds: [breakHouse.id], houseValue: breakHouse.value + value }
    : undefined;
  const openingCanBuild = status === 'opening' && canBuildHouse(floor, hand, bidValue || 0);
  const canThrow = status === 'playing'
    ? !capture
    : status === 'opening' && value === bidValue && !capture && !openingCanBuild;
  const throwing = canThrow ? { action: 'throw' as const, floorIds: [] } : undefined;
  const capturing = capture
    ? { action: 'capture' as const, floorIds: capture.ids, seep: capture.seep }
    : undefined;
  const preferred = capturing || builds[0] || breaking || throwing;
  return { capture: capturing, builds, break: breaking, throw: throwing, preferred };
}

function vibrate(pattern: number | number[]) {
  if (hapticsEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(pattern);
  }
}

function Card({ card, selected, disabled, dim, suggestion, onClick }: { card: string; selected: boolean; disabled: boolean; dim?: boolean; suggestion?: 'capture' | 'seep' | 'build' | 'break'; onClick: () => void }) {
  const red = ['H', 'D'].includes(card.slice(-1));
  return (
    <button className={`seep-card${red ? ' seep-red' : ''}${selected ? ' seep-card-selected' : ''}${suggestion ? ` seep-card-suggested-${suggestion}` : ''}${dim ? ' seep-card-dim' : ''}`} disabled={disabled} onClick={onClick}>
      <small>{card.slice(0, -1)}</small><b>{suits[card.slice(-1)]}</b>
    </button>
  );
}

function suggestionKind(move?: SeepMove): 'capture' | 'seep' | 'build' | 'break' | undefined {
  if (!move || move.action === 'throw') return undefined;
  return move.seep ? 'seep' : move.action;
}

function labelFor(item: string) {
  return item.startsWith('house') ? item : showCard(item);
}

function describeMove(move: any, meId: string) {
  const who = move.player_id === meId ? 'You' : move.player_name;
  const floor = (move.floor || []).map(labelFor).join(' + ');
  const card = move.card ? showCard(move.card) : '';
  let text = '';
  if (move.kind === 'bid') text = `${who} bid ${move.house_value}`;
  else if (move.kind === 'capture') text = `${who} captured ${floor} with ${card}`;
  else if (move.kind === 'build') text = `${who} built a house of ${move.house_value} with ${card}${floor ? ` + ${floor}` : ''}`;
  else if (move.kind === 'break') text = `${who} raised ${floor} to ${move.house_value} with ${card}`;
  else text = `${who} discarded ${card}`;
  return move.auto ? `${text} (auto-played, time ran out)` : text;
}

export default function Seep({ initialName, initialCode = '', playSound: rawPlaySound, onExit }: Props) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [session, setSession] = useState<Session | null>(() => (initialCode ? null : loadSession()));
  const [room, setRoom] = useState<any>(null);
  const [game, setGame] = useState<any>(null);
  const [mode, setMode] = useState<'1v1' | '2v2'>('1v1');
  const [selectedCard, setSelectedCard] = useState('');
  const [focusMove, setFocusMove] = useState<SeepMove | null>(null);
  const [chatText, setChatText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dealing, setDealing] = useState(false);
  const [offline, setOffline] = useState(false);
  const [muted, setMuted] = useState(loadMuted);
  const [armed, setArmed] = useState<SeepMove | null>(null);
  const [ghosts, setGhosts] = useState<{ item: FloorItem; index: number; dir: 'up' | 'down' | 'merge' }[]>([]);
  const prevFloorItems = useRef<FloorItem[]>([]);
  const [tick, setTick] = useState(0);
  const fetchedAt = useRef(Date.now());
  const refreshing = useRef(false);
  const failures = useRef(0);
  const roomRef = useRef<any>(null);
  const roomFetchedAt = useRef(0);
  const lastMoveSeq = useRef<number | null>(null);
  const previousFloor = useRef<Set<string>>(new Set());
  const coarsePointer = useMemo(
    () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches,
    [],
  );
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  hapticsEnabled = !muted;
  const playSound = useCallback((sound?: UiSound) => {
    if (!mutedRef.current) rawPlaySound(sound);
  }, [rawPlaySound]);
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
  const [expired, setExpired] = useState(false);
  const [seepCelebration, setSeepCelebration] = useState<any>(null);
  const lastPhase = useRef('');
  const lastDealKey = useRef('');
  const lastTurnKey = useRef('');
  const lastSeepKey = useRef('');
  const initializedSeepEvents = useRef(false);
  const lastScoredDeal = useRef('');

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

  useEffect(() => {
    if (!game) return;
    const phase = `${game.status}:${game.hand_number}`;
    if (lastPhase.current && phase !== lastPhase.current && ['hand_complete', 'finished'].includes(game.status)) {
      playSound('win');
    }
    lastPhase.current = phase;
  }, [game?.status, game?.hand_number, playSound]);

  useEffect(() => {
    if (!game || !session) return;
    const key = `${session.gameId}:${game.hand_number}`;
    if (lastDealKey.current === key) return;
    lastDealKey.current = key;
    setDealing(true);
    playSound('deal');
    const timer = window.setTimeout(() => setDealing(false), 1500);
    return () => window.clearTimeout(timer);
  }, [game?.hand_number, session?.gameId, playSound]);

  useEffect(() => {
    if (!game || !session) return;
    const key = `${game.hand_number}:${game.status}:${game.current_player_id || ''}`;
    if (key !== lastTurnKey.current && game.current_player_id === session.playerId) {
      vibrate([55, 35, 75]);
      playSound('turn');
    }
    lastTurnKey.current = key;
  }, [game?.hand_number, game?.status, game?.current_player_id, session?.playerId, playSound]);

  useEffect(() => {
    if (!game || !['hand_complete', 'finished'].includes(game.status)) return;
    const key = `${game.hand_number}:${game.team_scores[0]}:${game.team_scores[1]}`;
    if (lastScoredDeal.current === key) return;
    lastScoredDeal.current = key;
    vibrate([45, 25, 80]);
  }, [game?.status, game?.hand_number, game?.team_scores?.[0], game?.team_scores?.[1]]);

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
    setSeepCelebration({ playerName: player?.name || 'Player', team: player?.team ?? 0, bonus: event.bonus });
    playSound('win');
    vibrate([100, 45, 140, 45, 220]);
    const timer = window.setTimeout(() => setSeepCelebration(null), 4200);
    return () => window.clearTimeout(timer);
  }, [game?.recent_events, game?.players, playSound]);

  useEffect(() => {
    if (!game || !['bidding', 'opening', 'playing'].includes(game.status)) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 500);
    return () => window.clearInterval(timer);
  }, [game?.status]);

  useEffect(() => {
    if (!game) return;
    const move = game.last_move;
    if (!move) return;
    if (lastMoveSeq.current === null) {
      lastMoveSeq.current = move.seq;
      return;
    }
    if (lastMoveSeq.current === move.seq) return;
    lastMoveSeq.current = move.seq;
    if (move.kind === 'bid') return;
    const remaining = new Set<string>((game.floor as FloorItem[]).map((item) => item.id));
    const removed = prevFloorItems.current
      .map((item, index) => ({ item, index }))
      .filter((entry) => !remaining.has(entry.item.id));
    if (!removed.length) return;
    const dir = move.kind === 'build' ? 'merge' : move.player_id === session?.playerId ? 'down' : 'up';
    setGhosts(removed.map((entry) => ({ ...entry, dir })));
    const timer = window.setTimeout(() => setGhosts([]), 750);
    return () => window.clearTimeout(timer);
  }, [game?.last_move?.seq]);

  useEffect(() => {
    previousFloor.current = new Set<string>((game?.floor || []).map((item: FloorItem) => item.id));
    prevFloorItems.current = game?.floor || [];
  });

  async function run(action: () => Promise<any>, refreshAfter = true) {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (refreshAfter) await refresh(true);
      return result;
    } catch (cause) {
      setError(cause instanceof ApiError || cause instanceof Error ? cause.message : 'The move could not be completed.');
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
    setExpired(false);
    updateSession(null);
    roomRef.current = null;
    setRoom(null);
    setGame(null);
    setCode('');
    setError('');
  }

  async function submitMove(move: SeepMove) {
    if (!session || !selectedCard) return;
    const result = await run(() => api.seepAction(
      session.gameId,
      move.action,
      selectedCard,
      move.floorIds,
      move.houseValue,
    ));
    if (result) { setSelectedCard(''); setFocusMove(null); setArmed(null); }
  }

  function chooseHandCard(card: string) {
    setFocusMove(null);
    setArmed(null);
    setSelectedCard((current) => current === card ? '' : card);
  }

  async function sendChat(text = chatText) {
    if (!session || !text.trim()) return;
    const result = await run(() => api.seepChat(session.gameId, text.trim()), false);
    if (result && text === chatText) setChatText('');
  }

  const slow = useSlow(busy || Boolean(session && !room && !expired), 3000);
  const banner = offline
    ? <div className="seep-net-banner seep-net-offline" role="status"><i /> Reconnecting… your table is safe, we will resume automatically.</div>
    : slow
      ? <div className="seep-net-banner" role="status"><i /> Waking the server… the free plan can take up to a minute.</div>
      : null;

  if (session && expired) {
    return (
      <main className="page seep-page seep-entry-page">
        <section className="seep-entry">
          <h1>TABLE CLOSED</h1>
          <p>Room {session.gameId} is no longer available. The server may have restarted, or the room expired. Create a new table or join with a fresh code.</p>
          <button className="gold" onClick={() => void leaveRoom()}>BACK TO SEEP</button>
        </section>
      </main>
    );
  }

  if (!session) {
    return (
      <main className="page seep-page seep-entry-page">
        <button className="back" onClick={onExit}>← GAMES</button>
        {banner}
        <section className="seep-entry">
          <span className="eyebrow">PLAYADDA · CLASSIC INDIAN CARD GAME</span>
          <h1>SEEP</h1>
          <p>Build houses. Sweep the floor. Win the match.</p>
          <label>PLAYER NAME<input value={name} maxLength={30} onChange={(event) => setName(event.target.value)} placeholder="Your table name" /></label>
          <button className="gold" disabled={!name.trim() || busy} onClick={() => void run(createRoom, false)}>CREATE SEEP TABLE</button>
          <div className="seep-divider">OR JOIN A TABLE</div>
          <input className="seep-code" value={code} maxLength={5} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ROOM CODE" />
          <button className="dark" disabled={!name.trim() || code.length !== 5 || busy} onClick={() => void run(joinRoom, false)}>JOIN AS PLAYER</button>
          <button className="spectate-button" disabled={code.length !== 5 || busy} onClick={() => void run(spectateRoom, false)}>WATCH AS SPECTATOR</button>
          <small>1v1 or 2v2 · 52-card deck · virtual points only</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!room) {
    return <main className="page seep-page">{banner}<section className="seep-entry"><h2>FINDING THE TABLE…</h2>{error && <div className="err">{error}</div>}<button className="dark" onClick={() => void leaveRoom()}>CANCEL</button></section></main>;
  }

  if (room.status === 'waiting') {
    const needed = mode === '1v1' ? 2 : 4;
    return (
      <main className="page seep-page seep-lobby-page">
        <button className="back" onClick={() => void leaveRoom()}>← LEAVE TABLE</button>
        {banner}
        <section className="seep-lobby">
          <span className="eyebrow">SEEP · PRIVATE TABLE</span>
          <h1>{room.game_id}</h1>
          <p>Choose your table format and invite your players.</p>
          {!room.is_spectator && <RoomInvitePanel gameType="seep" roomCode={room.game_id} />}
          <SpectatorList names={room.spectators} className="seep-watchers" />
          <div className="seep-seat-grid">
            {room.players.map((player: any, index: number) => (
              <article key={player.id}>
                <PlayerActionMenu player={player} gameType="seep" roomCode={room.game_id} isSelf={player.id === session.playerId} picture={player.picture}>
                  <span>{player.picture ? <img src={player.picture} alt="" /> : player.name.slice(0, 1).toUpperCase()}</span>
                </PlayerActionMenu>
                <b>{player.id === session.playerId ? 'YOU' : player.name}</b>
                <small>{room.is_host && player.id === session.playerId ? 'HOST' : mode === '2v2' ? `TEAM ${index % 2 + 1}` : 'PLAYER'}</small>
              </article>
            ))}
            {Array.from({ length: Math.max(0, needed - room.players.length) }).map((_, index) => <article className="seep-seat-open" key={index}><span>+</span><b>OPEN SEAT</b><small>WAITING</small></article>)}
          </div>
          {room.is_host && !room.is_spectator && (
            <>
              <div className="seep-mode-select" role="group" aria-label="Choose Seep mode">
                {(['1v1', '2v2'] as const).map((option) => <button key={option} className={mode === option ? 'seep-mode-selected' : ''} onClick={() => setMode(option)}>{option}</button>)}
              </div>
              <button className="gold seep-start" disabled={busy || room.players.length !== needed} onClick={() => void run(() => api.seepStart(session.gameId, mode))}>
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
    return <main className="page seep-page"><section className="seep-entry"><h2>SHUFFLING THE DECK…</h2></section></main>;
  }

  const isSpectating = room.is_spectator || session.spectating;
  const isTurn = !isSpectating && game.current_player_id === session.playerId;
  const currentPlayer = game.players.find((player: any) => player.id === game.current_player_id);
  const ownTeam = game.players.find((player: any) => player.id === session.playerId)?.team;
  const handCards: string[] = game.your_hand || [];
  const handGroups = handRankOrder.map((rank) => ({
    rank,
    cards: handCards.filter((card) => card.slice(0, -1) === rank),
  })).filter((group) => group.cards.length > 0);
  const legalMoves = (card: string): SeepMoves => legalMovesForCard(
    game.floor,
    handCards,
    card,
    ownTeam,
    game.status,
    game.bid_value,
  );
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
  const selectedMoves: SeepMoves = selectedCard ? legalMoves(selectedCard) : { builds: [] };
  const shownMove = (armed || (focusMove && selectedCard ? focusMove : selectedMoves.preferred)) || undefined;
  const suggestedFloorIds = new Set(shownMove?.floorIds || []);
  const suggestedFloorKind = shownMove?.seep ? 'seep' : shownMove?.action;
  const cardHasMove = (card: string) => {
    const moves = legalMoves(card);
    return Boolean(moves.capture || moves.builds.length || moves.break || moves.throw);
  };
  const messages = (game.recent_emotes || []).slice(-8);
  void tick;
  const floorItems: { item: FloorItem; ghost?: 'up' | 'down' | 'merge' }[] = (game.floor as FloorItem[]).map((item) => ({ item }));
  ghosts.forEach((entry) => floorItems.splice(Math.min(entry.index, floorItems.length), 0, { item: entry.item, ghost: entry.dir }));
  const secondsLeft: number | null = game.turn_seconds_left == null
    ? null
    : Math.max(0, Math.ceil(game.turn_seconds_left - (Date.now() - fetchedAt.current) / 1000));

  if (game.status === 'finished') {
    return (
      <main className="seep-page seep-finished-page">
        <header className="seep-header"><button onClick={() => void leaveRoom()}>← EXIT</button><b>♠ SEEP</b><span>ROOM {room.game_id}</span></header>
        {banner}
        <section className="seep-finished">
          <SpectatorList names={room.spectators} className="seep-watchers" />
          <span className="eyebrow">MATCH COMPLETE · {game.hand_number} DEALS</span>
          <h1>TEAM {game.winner_team + 1} WINS</h1>
          <div className="seep-score-board">
            {[0, 1].map((team) => <article className={game.winner_team === team ? 'seep-team-winner' : ''} key={team}><small>TEAM {team + 1}</small><b>{game.team_scores[team]} POINTS</b><span>{game.players.filter((player: any) => player.team === team).map((player: any) => player.name).join(' & ')}</span></article>)}
          </div>
          {room.is_host && !isSpectating
            ? <button className="gold" disabled={busy} onClick={() => void run(() => api.seepRematch(session.gameId))}>PLAY AGAIN · SAME PLAYERS</button>
            : <p className="seep-waiting">{isSpectating ? 'Waiting for the host to start a rematch…' : 'Waiting for the host to start a rematch…'}</p>}
          <button className="dark" onClick={() => void leaveRoom()}>{session.spectating ? 'LEAVE SPECTATING' : 'BACK TO SEEP'}</button>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  return (
    <main className="seep-page seep-table-page">
      <header className="seep-header">
        <button onClick={() => void leaveRoom()}>← EXIT</button>
        <b><span>♠</span> SEEP</b>
        <span className="seep-header-right">ROOM <strong>{room.game_id}</strong>
          <button type="button" className="seep-mute" aria-pressed={muted} aria-label={muted ? 'Unmute sound and vibration' : 'Mute sound and vibration'} onClick={toggleMuted}>{muted ? '🔇' : '🔊'}</button>
        </span>
      </header>
      {banner}
      {seepCelebration && (
        <div className="seep-celebration" role="status" aria-live="assertive">
          <section className="seep-celebration-scene">
            <div className="seep-celebration-cards" aria-hidden="true"><span>♠</span><span>♦</span><span>♥</span><span>♣</span></div>
            <span className="seep-celebration-broom" aria-hidden="true">🧹</span>
            <div className="seep-celebration-title">
              <small>{seepCelebration.playerName.toUpperCase()} · SEEP!</small>
              <h2>CLEAN SWEEP!</h2>
              <p>TEAM {seepCelebration.team + 1} · +{seepCelebration.bonus} POINTS</p>
            </div>
          </section>
        </div>
      )}
      <div className="seep-table-tools">
        <SpectatorList names={room.spectators} className="seep-watchers" />
        {!isSpectating && <RoomInvitePanel gameType="seep" roomCode={room.game_id} />}
      </div>
      <section className="seep-match-score">
        <article className={game.team_scores[0] >= game.team_scores[1] ? 'seep-score-leading' : ''}><small>TEAM 1</small><b>{game.team_scores[0]}</b><span>{game.players.filter((player: any) => player.team === 0).map((player: any) => player.name).join(' & ')}</span></article>
        <div><small>DEAL</small><b>{game.hand_number}</b><span>{game.mode}</span></div>
        <article className={game.team_scores[1] >= game.team_scores[0] ? 'seep-score-leading' : ''}><small>TEAM 2</small><b>{game.team_scores[1]}</b><span>{game.players.filter((player: any) => player.team === 1).map((player: any) => player.name).join(' & ')}</span></article>
      </section>
      <section className="seep-table-layout">
        <div className={`seep-play-area${dealing ? ' seep-dealing' : ''}`}>
          <div className="seep-status-line">
            <span>{game.status === 'bidding' ? `${currentPlayer?.name} · TO BID` : game.status === 'opening' ? `${currentPlayer?.name} · OPENING MOVE` : game.status === 'hand_complete' ? `DEAL ${game.hand_number} COMPLETE` : isSpectating ? 'YOU ARE WATCHING' : isTurn ? 'YOUR TURN' : `${currentPlayer?.name || 'PLAYER'}'S TURN`}</span>
            {game.bid_value && <b>BID · {game.bid_value}</b>}
          </div>
          {secondsLeft !== null && (
            <div className={`seep-timer${secondsLeft <= 10 ? ' seep-timer-urgent' : ''}${isTurn ? ' seep-timer-mine' : ''}`} role="timer" aria-label={`${secondsLeft} seconds left`}>
              <i style={{ width: `${Math.min(100, (secondsLeft / (game.turn_seconds || 45)) * 100)}%` }} />
              <span>{isTurn ? 'YOUR MOVE' : `${currentPlayer?.name || 'PLAYER'}`} · {secondsLeft}s</span>
            </div>
          )}
          {game.last_move && game.status !== 'hand_complete' && (
            <div className={`seep-last-move${game.last_move.player_id === session.playerId ? ' seep-last-move-mine' : ''}`} key={game.last_move.seq} role="status">
              <b>LAST MOVE</b> {describeMove(game.last_move, session.playerId)}
            </div>
          )}
          {game.status === 'hand_complete' ? (
            <section className="seep-deal-result" aria-live="polite">
              <span className="eyebrow">DEAL RESULT</span>
              <div className="seep-round-scores">{[0, 1].map((team) => <article key={team}><small>TEAM {team + 1}</small><b>{game.hand_scores[team]}</b><span>{game.team_scores[team]} TOTAL</span></article>)}</div>
              {game.sweeps.map((sweep: any, index: number) => <p key={index}>SEEP! Team {sweep.team + 1} · +{sweep.bonus} points.</p>)}
              {room.is_host
                ? <button className="gold" disabled={busy} onClick={() => void run(() => api.seepNextDeal(session.gameId))}>DEAL NEXT HAND</button>
                : <p className="seep-waiting">The host will deal the next hand.</p>}
            </section>
          ) : (
            <>
              <div className="seep-floor">
                {floorItems.map(({ item, ghost }) => {
                  const isHouse = item.kind === 'house';
                  const lit = !ghost && suggestedFloorIds.has(item.id);
                  const classes = [
                    'seep-floor-item',
                    isHouse ? 'seep-house' : '',
                    isHouse && item.cemented ? 'seep-house-cemented' : '',
                    isHouse ? `seep-house-team-${(item.owners || [0])[0]}` : '',
                    !ghost && !lit && previousFloor.current.size && !previousFloor.current.has(item.id) ? 'seep-floor-new' : '',
                    lit ? `seep-floor-suggested-${suggestedFloorKind}` : !ghost && selectedCard && isTurn ? 'seep-floor-dim' : '',
                    ghost ? `seep-floor-ghost seep-ghost-${ghost}` : '',
                  ].filter(Boolean).join(' ');
                  return (
                    <article aria-hidden={ghost ? true : undefined} aria-label={isHouse ? `${item.value} house` : `Loose ${showCard(item.card!)}`} key={ghost ? `ghost-${item.id}` : item.id} className={classes}>
                      {isHouse ? (
                        <>
                          <span className="seep-house-value">{item.value}</span>
                          <small>{item.cemented ? '🔒 CEMENTED' : 'HOUSE'}</small>
                          <div className="seep-house-cards">
                            {item.cards?.map((card, index) => <em key={`${card}-${index}`} className={['H', 'D'].includes(card.slice(-1)) ? 'seep-red-text' : ''}>{showCard(card)}</em>)}
                          </div>
                          <div className="seep-house-owners">
                            {(item.owners || []).map((team) => <i key={team} className={`seep-owner-${team}`}>{team === ownTeam ? 'YOUR TEAM' : `TEAM ${team + 1}`}</i>)}
                          </div>
                        </>
                      ) : (
                        <><small>{item.value}</small><b className={['H', 'D'].includes(item.card!.slice(-1)) ? 'seep-red-text' : ''}>{showCard(item.card!)}</b></>
                      )}
                    </article>
                  );
                })}
                {!game.floor.length && <span className="seep-empty-floor">FLOOR CLEAR</span>}
              </div>
              <div className="seep-player-rail">
                {game.players.map((player: any) => <article key={player.id} className={`${player.is_current ? 'seep-current-player' : ''}${player.team === 0 ? ' seep-team-one' : ' seep-team-two'}`}><PlayerActionMenu player={player} gameType="seep" roomCode={session.gameId} isSelf={player.id === session.playerId}><b>{player.id === session.playerId ? 'YOU' : player.name}</b></PlayerActionMenu><span>{player.card_count} cards</span><small>TEAM {player.team + 1}</small></article>)}
              </div>
            </>
          )}
          <div className="seep-dock">
          <div className="seep-hand-wrap">
            <div className="seep-hand-heading"><b>{isSpectating ? 'PLAYER HANDS ARE PRIVATE' : 'YOUR HAND'}</b><span>{game.your_hand?.length || 0} CARDS</span></div>
            {!isSpectating && <div className="seep-hand-groups">{handGroups.map((group) => <div className="seep-hand-group" key={group.rank}><small>{group.cards.length > 1 ? `${group.rank} · PAIR × ${group.cards.length}` : group.rank}</small><div>{group.cards.map((card) => <Card key={card} card={card} selected={selectedCard === card} dim={isTurn && ['opening', 'playing'].includes(game.status) && !cardHasMove(card)} suggestion={handRecommendation && rankValue(handRecommendation.card) === rankValue(card) ? suggestionKind(handRecommendation.moves.preferred) : undefined} disabled={!isTurn || game.status === 'hand_complete' || game.status === 'bidding'} onClick={() => chooseHandCard(card)} />)}</div></div>)}</div>}
          </div>
          {isTurn && game.status === 'bidding' && (
            <div className="seep-action-bar"><span>Bid a value (9–13) that you hold in your hand.</span>{game.bid_options.map((value: number) => <button className="seep-action-button" key={value} disabled={busy} onClick={() => void run(() => api.seepBid(session.gameId, value))}>{value === 11 ? 'J' : value === 12 ? 'Q' : value === 13 ? 'K' : value} BID</button>)}</div>
          )}
          {isTurn && ['opening', 'playing'].includes(game.status) && (
            <div className="seep-action-bar" onMouseLeave={() => setFocusMove(null)}>
              <span>{!selectedCard
                ? (game.status === 'opening' ? 'Pick the card that matches your bid.' : 'Pick a card from your hand. Only the possible moves will light up.')
                : armed ? 'Floor cards for this move are highlighted. Tap the same button again to confirm.'
                : coarsePointer ? 'Tap a lit-up move to preview it, then tap again to confirm.' : 'Possible moves are lit up, and the floor cards they use are highlighted.'}</span>
              {(() => {
                const sameMove = (a: SeepMove | null, b?: SeepMove) => Boolean(a && b && a.action === b.action && a.houseValue === b.houseValue);
                const btn = (label: string, move: SeepMove | undefined, cls = '', key = label) => {
                  const isArmed = sameMove(armed, move);
                  return (
                    <button key={key} className={`seep-action-button ${cls}${move ? ' seep-action-available' : ' seep-action-muted'}${move?.seep ? ' seep-action-seep' : ''}${isArmed ? ' seep-action-armed' : ''}`} disabled={busy || !move} onMouseEnter={() => { if (!coarsePointer) setFocusMove(move || null); }} onFocus={() => setFocusMove(move || null)} onClick={() => {
                      if (!move) return;
                      if (coarsePointer && !isArmed) {
                        setArmed(move);
                        vibrate(20);
                        return;
                      }
                      void submitMove(move);
                    }}>{isArmed ? `TAP AGAIN · ${label}` : label}</button>
                  );
                };
                return (
                  <>
                    {btn(selectedMoves.capture?.seep ? 'CAPTURE · SEEP!' : 'CAPTURE', selectedMoves.capture)}
                    {selectedMoves.builds.length
                      ? selectedMoves.builds.map((move) => btn(`BUILD HOUSE ${move.houseValue}`, move, 'seep-build-button', `build-${move.houseValue}`))
                      : btn('BUILD HOUSE', undefined, 'seep-build-button')}
                    {game.status === 'playing' && btn(selectedMoves.break ? `BREAK → ${selectedMoves.break.houseValue}` : 'BREAK HOUSE', selectedMoves.break, 'seep-break-button')}
                    {btn('DISCARD', selectedMoves.throw, 'seep-throw-button')}
                  </>
                );
              })()}
            </div>
          )}
          </div>
          {error && <div className="err seep-error" role="alert">{error}</div>}
        </div>
        <aside className="seep-chat-panel">
          <div className="seep-chat-heading"><b>TABLE TALK</b><span>LIVE</span></div>
          <div className="seep-chat-feed" aria-live="polite">
            {messages.length ? messages.map((item: any, index: number) => {
              const author = room.players.find((player: any) => player.id === item.player_id)?.name || item.player_name || 'Player';
              const text = item.kind === 'custom' ? item.custom_text : item.kind === 'dialogue' ? talkLines.find(([key]) => key === item.dialogue)?.[1] : item.kind === 'system' ? item.system_event : item.emote;
              if (item.kind === 'report') {
                return <article className="seep-chat-message seep-report-notice" key={`${item.target_id}-${item.created_at || index}`}><b>MODERATION NOTICE</b><span>REPORT: {item.target_name} · {item.reason?.toUpperCase()}</span></article>;
              }
              return <article className="seep-chat-message" key={`${item.player_id}-${item.created_at || index}`}><b>{author}</b><span>{text || 'Reacted'}</span></article>;
            }) : <p>The table is quiet. Start the banter.</p>}
          </div>
          <div className="seep-reactions">{reactions.map((reaction) => <button key={reaction} disabled={busy || ['waiting', 'finished'].includes(game.status)} onClick={() => void run(() => api.seepEmote(session.gameId, reaction), false)}>{reaction}</button>)}</div>
          <div className="seep-talk-presets">{talkLines.map(([key, text]) => <button key={key} disabled={busy || ['waiting', 'finished'].includes(game.status)} onClick={() => void run(() => api.seepDialogue(session.gameId, { dialogue: key }), false)}>{text}</button>)}</div>
          <form className="seep-chat-form" onSubmit={(event) => { event.preventDefault(); void sendChat(); }}>
            <input value={chatText} maxLength={120} onChange={(event) => setChatText(event.target.value)} placeholder="Say something to the table…" />
            <button className="gold" disabled={busy || !chatText.trim() || ['waiting', 'finished'].includes(game.status)}>SEND</button>
          </form>
        </aside>
      </section>
      <details className="seep-score-history">
        <summary>MATCH SCORE · DEAL HISTORY <span>{game.team_scores[0]} — {game.team_scores[1]}</span></summary>
        <div className="seep-history-body">
          <div className="seep-round-scores">{[0, 1].map((team) => <article key={team}><small>TEAM {team + 1} · THIS DEAL</small><b>{game.hand_scores[team]}</b><span>{game.team_scores[team]} TOTAL</span></article>)}</div>
          {(game.deal_history || []).map((deal: any) => <p key={deal.hand_number}>DEAL {deal.hand_number} · TEAM 1 +{deal.hand_scores[0]} · TEAM 2 +{deal.hand_scores[1]}</p>)}
        </div>
      </details>
      <details className="seep-rules">
        <summary>HOW TO PLAY</summary>
        <div>
          <p>Bid a value from 9 to 13. Play the bid card to capture matching floor cards, build a house of that value, or place it on the floor.</p>
          <p>Combine your card with floor cards to build a 9–13 house, and keep a matching card in hand to protect it. You can raise an opponent's uncemented house; cemented houses cannot be broken.</p>
          <p>Spades score their face value, other aces 1, and the 10♦ scores 6. The first sweep is worth 25 points, later ones 50. Lead by 100 points to win.</p>
        </div>
      </details>
    </main>
  );
}