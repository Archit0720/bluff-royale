import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from './api';
import type { UiSound } from './royale-audio';
import RoomInvitePanel from './RoomInvitePanel';
import SpectatorList from './SpectatorList';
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
type SeepMoves = { capture?: SeepMove; build?: SeepMove; break?: SeepMove; throw?: SeepMove; preferred?: SeepMove };
const suits: Record<string, string> = { C: '♣', D: '♦', H: '♥', S: '♠' };
const handRankOrder = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const reactions = ['😂', '😮', '👏', '🔥', '👑'];
const talkLines = [
  ['waah_ustad', 'Wah ustaad, kya chaal chali!'],
  ['balle_balle', 'Balle balle! Farsh saaf ho gaya.'],
  ['seedha_bol', 'Agla patta sambhal ke khedo.'],
  ['kya_baat', 'Kya baat, ghar pakka kar ditta!'],
];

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
  playerId: string,
  team: number | undefined,
  status: string,
  bidValue: number | null,
  houseTarget: number,
): SeepMoves {
  const value = rankValue(card);
  const loose = floor.filter((item) => item.kind === 'card');
  const capture = (status !== 'opening' || value === bidValue)
    ? captureSuggestion(floor, value)
    : null;
  const target = status === 'opening' ? bidValue || houseTarget : houseTarget;
  const needed = target - value;
  const keeperExists = hand.some((candidate) => candidate !== card && rankValue(candidate) === target);
  const buildGroup = needed > 0 ? findLooseSubset(loose, needed) : null;
  const build = buildGroup && keeperExists && !(status === 'playing' && canCapture(floor, value))
    ? { action: 'build' as const, floorIds: buildGroup.map((item) => item.id), houseValue: target }
    : undefined;
  const breakHouse = status === 'playing' && !canCapture(floor, value)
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
  const openingCanBuild = status === 'opening' && canBuildHouse(floor, hand, bidValue || target);
  const canThrow = status === 'playing'
    ? !capture
    : status === 'opening' && value === bidValue && !capture && !openingCanBuild;
  const throwing = canThrow ? { action: 'throw' as const, floorIds: [] } : undefined;
  const capturing = capture
    ? { action: 'capture' as const, floorIds: capture.ids, seep: capture.seep }
    : undefined;
  const preferred = capturing?.seep
    ? capturing
    : capturing || build || breaking || throwing;
  return { capture: capturing, build, break: breaking, throw: throwing, preferred };
}

function vibrate(pattern: number | number[]) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(pattern);
  }
}

function Card({ card, selected, disabled, suggestion, onClick }: { card: string; selected: boolean; disabled: boolean; suggestion?: 'capture' | 'seep' | 'build' | 'break'; onClick: () => void }) {
  const red = ['H', 'D'].includes(card.slice(-1));
  return (
    <button className={`seep-card${red ? ' seep-red' : ''}${selected ? ' seep-card-selected' : ''}${suggestion ? ` seep-card-suggested-${suggestion}` : ''}`} disabled={disabled} onClick={onClick}>
      <small>{card.slice(0, -1)}</small><b>{suits[card.slice(-1)]}</b>
    </button>
  );
}

function suggestionKind(move?: SeepMove): 'capture' | 'seep' | 'build' | 'break' | undefined {
  if (!move || move.action === 'throw') return undefined;
  return move.seep ? 'seep' : move.action;
}

export default function Seep({ initialName, initialCode = '', playSound, onExit }: Props) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [session, setSession] = useState<Session | null>(null);
  const [room, setRoom] = useState<any>(null);
  const [game, setGame] = useState<any>(null);
  const [mode, setMode] = useState<'1v1' | '2v2'>('1v1');
  const [selectedCard, setSelectedCard] = useState('');
  const [houseValue, setHouseValue] = useState(9);
  const [chatText, setChatText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dealing, setDealing] = useState(false);
  const [seepCelebration, setSeepCelebration] = useState<any>(null);
  const lastPhase = useRef('');
  const lastDealKey = useRef('');
  const lastTurnKey = useRef('');
  const lastSeepKey = useRef('');
  const initializedSeepEvents = useRef(false);
  const lastScoredDeal = useRef('');

  const refresh = useCallback(async () => {
    if (!session) return;
    const nextRoom = await api.seepRoom(session.gameId);
    const nextGame = nextRoom.status === 'waiting' ? null : await api.seepState(session.gameId);
    setRoom(nextRoom);
    setGame(nextGame);
    setError('');
  }, [session]);

  useEffect(() => {
    if (!session) return;
    refresh().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load the Seep table.'));
    const timer = window.setInterval(() => {
      refresh().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not refresh the Seep table.'));
    }, 1000);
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

  async function run(action: () => Promise<any>, refreshAfter = true) {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (refreshAfter) await refresh();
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
    setSession({ gameId: result.game_id, playerId: result.player_id });
  }

  async function joinRoom() {
    const result = await api.seepJoin(code.trim(), name.trim());
    setSession({ gameId: result.game_id, playerId: result.player_id });
  }

  async function spectateRoom() {
    const result = await api.seepSpectate(code.trim());
    setSession({ gameId: result.game_id, playerId: '', spectating: true });
  }

  async function leaveRoom() {
    if (session?.spectating) {
      const left = await run(() => api.seepLeaveSpectating(session.gameId), false);
      if (!left) return;
    }
    setSession(null);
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
    if (result) setSelectedCard('');
  }

  function chooseHandCard(card: string) {
    setSelectedCard((current) => current === card ? '' : card);
  }

  async function sendChat(text = chatText) {
    if (!session || !text.trim()) return;
    const result = await run(() => api.seepChat(session.gameId, text.trim()), false);
    if (result && text === chatText) setChatText('');
  }

  if (!session) {
    return (
      <main className="page seep-page seep-entry-page">
        <button className="back" onClick={onExit}>← GAMES</button>
        <section className="seep-entry">
          <span className="eyebrow">PLAYADDA · CLASSIC INDIAN CARD GAME</span>
          <h1>SEEP</h1>
          <p>Ghar banao. Seep maaro. Baazi jitto.</p>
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
    return <main className="page seep-page"><section className="seep-entry"><h2>FINDING THE TABLE…</h2>{error && <div className="err">{error}</div>}</section></main>;
  }

  if (room.status === 'waiting') {
    const needed = mode === '1v1' ? 2 : 4;
    return (
      <main className="page seep-page seep-lobby-page">
        <button className="back" onClick={() => void leaveRoom()}>← LEAVE TABLE</button>
        <section className="seep-lobby">
          <span className="eyebrow">SEEP · PRIVATE TABLE</span>
          <h1>{room.game_id}</h1>
          <p>Choose your table format and invite your players.</p>
          {!room.is_spectator && <RoomInvitePanel gameType="seep" roomCode={room.game_id} />}
          <SpectatorList names={room.spectators} className="seep-watchers" />
          <div className="seep-seat-grid">
            {room.players.map((player: any, index: number) => (
              <article key={player.id}>
                <span>{player.picture ? <img src={player.picture} alt="" /> : player.name.slice(0, 1).toUpperCase()}</span>
                <b>{player.id === session.playerId ? 'YOU' : player.name}</b>
                <small>{room.is_host && player.id === session.playerId ? 'MEZBAN' : mode === '2v2' ? `JODI ${index % 2 + 1}` : 'KHIDARI'}</small>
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
          {room.is_spectator && <p className="seep-waiting">TUSI DEKH RAHE HO · MEZBAN DE HAAH DA INTEZAAR</p>}
          {!room.is_spectator && !room.is_host && <p className="seep-waiting">MEZBAN DE SHURU KARAN DA INTEZAAR</p>}
          <small>{mode === '2v2' ? 'Chaar seatan · saathi aamne-saamne · jodi de ank ikatthe' : 'Do seatan · har khiladi apne layi ank lainda'}</small>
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
    session.playerId,
    ownTeam,
    game.status,
    game.bid_value,
    houseValue,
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
  const selectedMoves = selectedCard ? legalMoves(selectedCard) : {};
  const preferredMove = selectedMoves.preferred;
  const suggestedFloorIds = new Set(preferredMove?.floorIds || []);
  const suggestedFloorKind = preferredMove?.seep ? 'seep' : preferredMove?.action;
  const messages = (game.recent_emotes || []).slice(-8);

  if (game.status === 'finished') {
    return (
      <main className="seep-page seep-finished-page">
        <header className="seep-header"><button onClick={() => void leaveRoom()}>← EXIT</button><b>♠ SEEP</b><span>ROOM {room.game_id}</span></header>
        <section className="seep-finished">
          <SpectatorList names={room.spectators} className="seep-watchers" />
          <span className="eyebrow">BAAZI MUKAMMAL · {game.hand_number} HAATH</span>
          <h1>JODI {game.winner_team + 1} JITTI</h1>
          <div className="seep-score-board">
            {[0, 1].map((team) => <article className={game.winner_team === team ? 'seep-team-winner' : ''} key={team}><small>JODI {team + 1}</small><b>{game.team_scores[team]} ANK</b><span>{game.players.filter((player: any) => player.team === team).map((player: any) => player.name).join(' & ')}</span></article>)}
          </div>
          <button className="gold" onClick={() => void leaveRoom()}>{session.spectating ? 'LEAVE SPECTATING' : 'BACK TO SEEP'}</button>
        </section>
      </main>
    );
  }

  return (
    <main className="seep-page seep-table-page">
      <header className="seep-header">
        <button onClick={() => void leaveRoom()}>← EXIT</button>
        <b><span>♠</span> SEEP</b>
        <span>ROOM <strong>{room.game_id}</strong></span>
      </header>
      {seepCelebration && (
        <div className="seep-celebration" role="status" aria-live="assertive">
          <section className="seep-celebration-scene">
            <div className="seep-celebration-cards" aria-hidden="true"><span>♠</span><span>♦</span><span>♥</span><span>♣</span></div>
            <span className="seep-celebration-broom" aria-hidden="true">🧹</span>
            <div className="seep-celebration-title">
              <small>{seepCelebration.playerName.toUpperCase()} · SEEP!</small>
              <h2>FARSH SAAF!</h2>
              <p>JODI {seepCelebration.team + 1} · +{seepCelebration.bonus} ANK</p>
            </div>
          </section>
        </div>
      )}
      <div className="seep-table-tools">
        <SpectatorList names={room.spectators} className="seep-watchers" />
        {!isSpectating && <RoomInvitePanel gameType="seep" roomCode={room.game_id} />}
      </div>
      <section className="seep-match-score">
        <article className={game.team_scores[0] >= game.team_scores[1] ? 'seep-score-leading' : ''}><small>JODI 1</small><b>{game.team_scores[0]}</b><span>{game.players.filter((player: any) => player.team === 0).map((player: any) => player.name).join(' & ')}</span></article>
        <div><small>HAATH</small><b>{game.hand_number}</b><span>{game.mode}</span></div>
        <article className={game.team_scores[1] >= game.team_scores[0] ? 'seep-score-leading' : ''}><small>JODI 2</small><b>{game.team_scores[1]}</b><span>{game.players.filter((player: any) => player.team === 1).map((player: any) => player.name).join(' & ')}</span></article>
      </section>
      <section className="seep-table-layout">
        <div className={`seep-play-area${dealing ? ' seep-dealing' : ''}`}>
          <div className="seep-status-line">
            <span>{game.status === 'bidding' ? `${currentPlayer?.name} · PEHLI BOLI` : game.status === 'opening' ? `${currentPlayer?.name} · PEHLA DAAV` : game.status === 'hand_complete' ? `HAATH ${game.hand_number} MUKAMMAL` : isSpectating ? 'TUSI DEKH RAHE HO' : isTurn ? 'TUSADI VAARI' : `${currentPlayer?.name || 'PLAYER'} DI VAARI`}</span>
            {game.bid_value && <b>GHAR DI BOLI · {game.bid_value}</b>}
          </div>
          {game.status === 'hand_complete' ? (
            <section className="seep-deal-result" aria-live="polite">
              <span className="eyebrow">HAATH DA HISAAB</span>
              <div className="seep-round-scores">{[0, 1].map((team) => <article key={team}><small>JODI {team + 1}</small><b>{game.hand_scores[team]}</b><span>{game.team_scores[team]} KUL ANK</span></article>)}</div>
              {game.sweeps.map((sweep: any, index: number) => <p key={index}>SEEP! Jodi {sweep.team + 1} · +{sweep.bonus} ank.</p>)}
              {room.is_host
                ? <button className="gold" disabled={busy} onClick={() => void run(() => api.seepNextDeal(session.gameId))}>AGLA HAATH BAANTO</button>
                : <p className="seep-waiting">Host agla haath shuru karega.</p>}
            </section>
          ) : (
            <>
              <div className="seep-floor">
                {(game.floor as FloorItem[]).map((item) => (
                  <article aria-label={item.kind === 'house' ? `${item.value} ghar` : `Loose ${showCard(item.card!)}`} key={item.id} className={`seep-floor-item${suggestedFloorIds.has(item.id) ? ` seep-floor-suggested-${suggestedFloorKind}` : ''}${item.kind === 'house' ? ' seep-house' : ''}`}>
                    {item.kind === 'house'
                      ? <><small>{item.cemented ? 'PAKKA GHAR' : 'GHAR'}</small><b>{item.value}</b><span>{item.cards?.map(showCard).join(' ')}</span></>
                      : <><small>{item.value}</small><b className={['H', 'D'].includes(item.card!.slice(-1)) ? 'seep-red-text' : ''}>{showCard(item.card!)}</b></>}
                  </article>
                ))}
                {!game.floor.length && <span className="seep-empty-floor">FARSH SAAF</span>}
              </div>
              <div className="seep-player-rail">
                {game.players.map((player: any) => <article key={player.id} className={`${player.is_current ? 'seep-current-player' : ''}${player.team === 0 ? ' seep-team-one' : ' seep-team-two'}`}><b>{player.id === session.playerId ? 'TUSI' : player.name}</b><span>{player.card_count} patte</span><small>JODI {player.team + 1}</small></article>)}
              </div>
            </>
          )}
          <div className="seep-hand-wrap">
            <div className="seep-hand-heading"><b>{isSpectating ? 'PLAYER HANDS ARE PRIVATE' : 'YOUR HAND'}</b><span>{game.your_hand?.length || 0} CARDS</span></div>
            {!isSpectating && <div className="seep-hand-groups">{handGroups.map((group) => <div className="seep-hand-group" key={group.rank}><small>{group.cards.length > 1 ? `${group.rank} · JORHA × ${group.cards.length}` : group.rank}</small><div>{group.cards.map((card) => <Card key={card} card={card} selected={selectedCard === card} suggestion={handRecommendation && rankValue(handRecommendation.card) === rankValue(card) ? suggestionKind(handRecommendation.moves.preferred) : undefined} disabled={!isTurn || game.status === 'hand_complete' || game.status === 'bidding'} onClick={() => chooseHandCard(card)} />)}</div></div>)}</div>}
          </div>
          {isTurn && game.status === 'bidding' && (
            <div className="seep-action-bar"><span>Jis mull da patta hath vich hai, ohdi boli lao.</span>{game.bid_options.map((value: number) => <button className="seep-action-button" key={value} disabled={busy} onClick={() => void run(() => api.seepBid(session.gameId, value))}>{value === 11 ? 'J' : value === 12 ? 'Q' : value === 13 ? 'K' : value} BOLI</button>)}</div>
          )}
          {isTurn && ['opening', 'playing'].includes(game.status) && (
            <div className="seep-action-bar">
              {game.status === 'opening' && <span>Boli wala patta khedo · uthaao, ghar banao, jaan farsh te chhaddo.</span>}
              {game.status === 'playing' && <label>GHAR DA MUL<select value={houseValue} onChange={(event) => setHouseValue(Number(event.target.value))}>{[9, 10, 11, 12, 13].map((value) => <option key={value} value={value}>{value === 11 ? 'JACK · 11' : value === 12 ? 'QUEEN · 12' : value === 13 ? 'KING · 13' : value}</option>)}</select></label>}
              <button className={`seep-action-button${selectedMoves.capture ? ' seep-action-available' : ' seep-action-muted'}${selectedMoves.capture?.seep ? ' seep-action-seep' : ''}`} disabled={busy || !selectedMoves.capture} onClick={() => { if (selectedMoves.capture) void submitMove(selectedMoves.capture); }}>UTHAO</button>
              <button className={`seep-action-button seep-build-button${selectedMoves.build ? ' seep-action-available' : ' seep-action-muted'}`} disabled={busy || !selectedMoves.build} onClick={() => { if (selectedMoves.build) void submitMove(selectedMoves.build); }}>GHAR BANAO</button>
              {game.status === 'playing' && <button className={`seep-action-button seep-break-button${selectedMoves.break ? ' seep-action-available' : ' seep-action-muted'}`} disabled={busy || !selectedMoves.break} onClick={() => { if (selectedMoves.break) void submitMove(selectedMoves.break); }}>GHAR TODO</button>}
              <button className={`seep-action-button seep-throw-button${selectedMoves.throw ? ' seep-action-available' : ' seep-action-muted'}`} disabled={busy || !selectedMoves.throw} onClick={() => { if (selectedMoves.throw) void submitMove(selectedMoves.throw); }}>PATTA CHHADDO</button>
            </div>
          )}
          {error && <div className="err seep-error" role="alert">{error}</div>}
        </div>
        <aside className="seep-chat-panel">
          <div className="seep-chat-heading"><b>TABLE TALK</b><span>LIVE</span></div>
          <div className="seep-chat-feed" aria-live="polite">
            {messages.length ? messages.map((item: any, index: number) => {
              const author = room.players.find((player: any) => player.id === item.player_id)?.name || item.player_name || 'Player';
              const text = item.kind === 'custom' ? item.custom_text : item.kind === 'dialogue' ? talkLines.find(([key]) => key === item.dialogue)?.[1] : item.kind === 'system' ? item.system_event : item.emote;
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
        <summary>BAAZI DA HISAAB · HAATHAN DA LEKHA <span>{game.team_scores[0]} — {game.team_scores[1]}</span></summary>
        <div className="seep-history-body">
          <div className="seep-round-scores">{[0, 1].map((team) => <article key={team}><small>JODI {team + 1} · EH HAATH</small><b>{game.hand_scores[team]}</b><span>{game.team_scores[team]} KUL ANK</span></article>)}</div>
          {(game.deal_history || []).map((deal: any) => <p key={deal.hand_number}>HAATH {deal.hand_number} · JODI 1 +{deal.hand_scores[0]} · JODI 2 +{deal.hand_scores[1]}</p>)}
        </div>
      </details>
      <details className="seep-rules">
        <summary>KHED DE NIYAM</summary>
        <div>
          <p>9–13 di boli lao. Boli wala patta khedo; farsh de barabar mul wale patte jod ke uthao, jaan ohi mul da ghar chukko.</p>
          <p>Apna patta te farsh de patte jod ke 9–13 da ghar banao. Ghar sambhalan layi ohi mul da patta hath vich rakho. Duje da kaccha ghar vadha ke todo; pakka ghar nahi tutda.</p>
          <p>Spade de ank ohde mul de barabar, baaki ace 1, te 10♦ 6 ank. Pehli seep 25 ank, baaki seep 50. 100 ank di lead naal baazi jitto.</p>
        </div>
      </details>
    </main>
  );
}