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
const suits: Record<string, string> = { C: '♣', D: '♦', H: '♥', S: '♠' };
const reactions = ['😂', '😮', '👏', '🔥', '👑'];
const talkLines = [
  ['waah_ustad', 'Wah ustaad, kya chaal chali!'],
  ['balle_balle', 'Balle balle! Floor toh saaf ho gaya.'],
  ['seedha_bol', 'Agla patta sambhal ke.'],
  ['kya_baat', 'Kya baat, ghar pakka kar diya!'],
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
  const possible = new Set([0]);
  floor.filter((item) => item.kind === 'card').forEach((item) => {
    [...possible].forEach((sum) => {
      if (sum + item.value <= value) possible.add(sum + item.value);
    });
  });
  return possible.has(value);
}

function Card({ card, selected, disabled, onClick }: { card: string; selected: boolean; disabled: boolean; onClick: () => void }) {
  const red = ['H', 'D'].includes(card.slice(-1));
  return (
    <button className={`seep-card${red ? ' seep-red' : ''}${selected ? ' seep-card-selected' : ''}`} disabled={disabled} onClick={onClick}>
      <small>{card.slice(0, -1)}</small><b>{suits[card.slice(-1)]}</b>
    </button>
  );
}

export default function Seep({ initialName, initialCode = '', playSound, onExit }: Props) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [session, setSession] = useState<Session | null>(null);
  const [room, setRoom] = useState<any>(null);
  const [game, setGame] = useState<any>(null);
  const [mode, setMode] = useState<'1v1' | '2v2'>('1v1');
  const [selectedCard, setSelectedCard] = useState('');
  const [selectedFloor, setSelectedFloor] = useState<string[]>([]);
  const [houseValue, setHouseValue] = useState(9);
  const [message, setMessage] = useState('');
  const [chatText, setChatText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lastPhase = useRef('');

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
    if (lastPhase.current && phase !== lastPhase.current) {
      playSound(game.status === 'hand_complete' || game.status === 'finished' ? 'win' : 'deal');
    }
    lastPhase.current = phase;
  }, [game?.status, game?.hand_number, playSound]);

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

  async function submitAction(action: 'capture' | 'build' | 'break' | 'throw') {
    if (!session || !selectedCard) return;
    const result = await run(() => api.seepAction(
      session.gameId,
      action,
      selectedCard,
      selectedFloor,
      game.status === 'opening'
        ? game.bid_value
        : action === 'break' && selectedHouse
          ? selectedHouse.value + rankValue(selectedCard)
          : action === 'build' ? houseValue : undefined,
    ));
    if (result) {
      setSelectedCard('');
      setSelectedFloor([]);
    }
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
          <p>Build your ghar. Sweep the floor. Take the baazi.</p>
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
          {room.is_spectator && <p className="seep-waiting">SPECTATING · WAITING FOR THE HOST TO DEAL</p>}
          {!room.is_spectator && !room.is_host && <p className="seep-waiting">WAITING FOR THE HOST TO START</p>}
          <small>{mode === '2v2' ? 'Four seats · partners sit opposite · team scores combine' : 'Two seats · each player captures for themselves'}</small>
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
  const selectedSum = (game.floor as FloorItem[]).filter((item) => selectedFloor.includes(item.id) && item.kind === 'card').reduce((total, item) => total + item.value, 0);
  const selectedItems = (game.floor as FloorItem[]).filter((item) => selectedFloor.includes(item.id));
  const selectedHouse = selectedItems.find((item) => item.kind === 'house');
  const playedValue = selectedCard ? rankValue(selectedCard) : 0;
  const ownTeam = game.players.find((player: any) => player.id === session.playerId)?.team;
  const openingBidCardValid = game.status !== 'opening' || playedValue === game.bid_value;
  const captureValid = Boolean(selectedCard && (
    selectedHouse
      ? selectedItems.length === 1 && selectedHouse.value === playedValue
      : selectedFloor.length > 0 && selectedSum === playedValue
  ) && openingBidCardValid);
  const buildTarget = game.status === 'opening' ? game.bid_value : houseValue;
  const buildValid = Boolean(selectedCard && selectedFloor.length > 0 && !selectedHouse && playedValue + selectedSum === buildTarget && !(game.status === 'playing' && canCapture(game.floor, playedValue)));
  const breakTarget = selectedHouse ? selectedHouse.value + playedValue : 0;
  const breakValid = Boolean(game.status === 'playing' && selectedCard && selectedItems.length === 1 && selectedHouse && !selectedHouse.cemented && !(selectedHouse.owners || []).includes(ownTeam) && breakTarget >= 9 && breakTarget <= 13 && game.your_hand.some((card: string) => card !== selectedCard && rankValue(card) === breakTarget) && !canCapture(game.floor, playedValue));
  const openingThrowValid = game.status !== 'opening' || playedValue === game.bid_value && !canCapture(game.floor, game.bid_value);
  const throwValid = openingThrowValid && !(game.status === 'playing' && selectedCard && canCapture(game.floor, playedValue));
  const messages = (game.recent_emotes || []).slice(-8);

  if (game.status === 'finished') {
    return (
      <main className="seep-page seep-finished-page">
        <header className="seep-header"><button onClick={() => void leaveRoom()}>← EXIT</button><b>♠ SEEP</b><span>ROOM {room.game_id}</span></header>
        <section className="seep-finished">
          <SpectatorList names={room.spectators} className="seep-watchers" />
          <span className="eyebrow">BAAZI COMPLETE · {game.hand_number} DEALS</span>
          <h1>TEAM {game.winner_team + 1} WINS</h1>
          <div className="seep-score-board">
            {[0, 1].map((team) => <article className={game.winner_team === team ? 'seep-team-winner' : ''} key={team}><small>TEAM {team + 1}</small><b>{game.team_scores[team]}</b><span>{game.players.filter((player: any) => player.team === team).map((player: any) => player.name).join(' & ')}</span></article>)}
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
        <div className="seep-play-area">
          <div className="seep-status-line">
            <span>{game.status === 'bidding' ? `${currentPlayer?.name} · OPENING BID` : game.status === 'opening' ? `${currentPlayer?.name} · OPENING PLAY` : game.status === 'hand_complete' ? `DEAL ${game.hand_number} COMPLETE` : isSpectating ? 'SPECTATING TABLE' : isTurn ? 'YOUR TURN' : `${currentPlayer?.name || 'PLAYER'} IS PLAYING`}</span>
            {game.bid_value && <b>HOUSE BID · {game.bid_value}</b>}
          </div>
          {game.status === 'hand_complete' ? (
            <section className="seep-deal-result" aria-live="polite">
              <span className="eyebrow">SCORE THIS DEAL</span>
              <div className="seep-round-scores">{[0, 1].map((team) => <article key={team}><small>TEAM {team + 1}</small><b>{game.hand_scores[team]}</b><span>{game.team_scores[team]} TOTAL</span></article>)}</div>
              {game.sweeps.map((sweep: any, index: number) => <p key={index}>SEEP! Team {sweep.team + 1} earned {sweep.bonus} bonus points.</p>)}
              {room.is_host
                ? <button className="gold" disabled={busy} onClick={() => void run(() => api.seepNextDeal(session.gameId))}>DEAL NEXT HAND</button>
                : <p className="seep-waiting">Waiting for the host to deal again.</p>}
            </section>
          ) : (
            <>
              <div className="seep-floor">
                {(game.floor as FloorItem[]).map((item) => (
                  <button key={item.id} disabled={!isTurn || game.status === 'bidding'} className={`seep-floor-item${selectedFloor.includes(item.id) ? ' seep-floor-selected' : ''}${item.kind === 'house' ? ' seep-house' : ''}`} onClick={() => setSelectedFloor((current) => current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id])}>
                    {item.kind === 'house'
                      ? <><small>{item.cemented ? 'PUKKA GHAR' : 'GHAR'}</small><b>{item.value}</b><span>{item.cards?.map(showCard).join(' ')}</span></>
                      : <><small>{item.value}</small><b className={['H', 'D'].includes(item.card!.slice(-1)) ? 'seep-red-text' : ''}>{showCard(item.card!)}</b></>}
                  </button>
                ))}
                {!game.floor.length && <span className="seep-empty-floor">FLOOR SWEPT</span>}
              </div>
              <div className="seep-player-rail">
                {game.players.map((player: any) => <article key={player.id} className={`${player.is_current ? 'seep-current-player' : ''}${player.team === 0 ? ' seep-team-one' : ' seep-team-two'}`}><b>{player.id === session.playerId ? 'YOU' : player.name}</b><span>{player.card_count} cards</span><small>TEAM {player.team + 1}</small></article>)}
              </div>
            </>
          )}
          <div className="seep-hand-wrap">
            <div className="seep-hand-heading"><b>{isSpectating ? 'PLAYER HANDS ARE PRIVATE' : 'YOUR HAND'}</b><span>{game.your_hand?.length || 0} CARDS</span></div>
            {!isSpectating && <div className="seep-hand">{(game.your_hand || []).map((card: string) => <Card key={card} card={card} selected={selectedCard === card} disabled={!isTurn || game.status === 'hand_complete' || game.status === 'bidding'} onClick={() => setSelectedCard((current) => current === card ? '' : card)} />)}</div>}
          </div>
          {isTurn && game.status === 'bidding' && (
            <div className="seep-action-bar"><span>Choose a rank you hold to bid for a house.</span>{game.bid_options.map((value: number) => <button className="seep-action-button" key={value} disabled={busy} onClick={() => void run(() => api.seepBid(session.gameId, value))}>{value === 11 ? 'J' : value === 12 ? 'Q' : value === 13 ? 'K' : value} BID</button>)}</div>
          )}
          {isTurn && ['opening', 'playing'].includes(game.status) && (
            <div className="seep-action-bar">
              {game.status === 'opening' && <span>Use your bid card to capture, build your ghar, or place it on the floor.</span>}
              {game.status === 'playing' && <label>HOUSE VALUE<select value={houseValue} onChange={(event) => setHouseValue(Number(event.target.value))}>{[9, 10, 11, 12, 13].map((value) => <option key={value} value={value}>{value === 11 ? 'JACK · 11' : value === 12 ? 'QUEEN · 12' : value === 13 ? 'KING · 13' : value}</option>)}</select></label>}
              <button className="seep-action-button" disabled={busy || !captureValid} onClick={() => void submitAction('capture')}>CAPTURE</button>
              <button className="seep-action-button seep-build-button" disabled={busy || !buildValid} onClick={() => void submitAction('build')}>BUILD GHAR · {buildTarget}</button>
              {game.status === 'playing' && <button className="seep-action-button seep-break-button" disabled={busy || !breakValid} onClick={() => void submitAction('break')}>BREAK GHAR · {breakTarget || '—'}</button>}
              <button className="seep-action-button seep-throw-button" disabled={busy || !selectedCard || selectedFloor.length > 0 || !throwValid} onClick={() => void submitAction('throw')}>THROW CARD</button>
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
        <summary>BAAZI SCORE &amp; DEAL HISTORY <span>{game.team_scores[0]} — {game.team_scores[1]}</span></summary>
        <div className="seep-history-body">
          <div className="seep-round-scores">{[0, 1].map((team) => <article key={team}><small>TEAM {team + 1} · THIS DEAL</small><b>{game.hand_scores[team]}</b><span>{game.team_scores[team]} TOTAL</span></article>)}</div>
          {(game.deal_history || []).map((deal: any) => <p key={deal.hand_number}>DEAL {deal.hand_number} · Team 1 +{deal.hand_scores[0]} · Team 2 +{deal.hand_scores[1]}</p>)}
        </div>
      </details>
      <details className="seep-rules">
        <summary>QUICK RULES</summary>
        <div>
          <p>Bid with a 9–13 card, then play the opening move using that house value. After the deal, capture loose floor cards whose values add to your card, or take a house with an equal-value card.</p>
          <p>Build a ghar by combining your card and loose floor cards into 9–13. Keep a matching card in your hand to protect and later capture it. You can raise an opponent’s uncemented ghar with a card, keeping a card of the new value; cemented ghars cannot be broken.</p>
          <p>Spades score their face value, non-spade aces score 1, and the 10♦ scores 6. Clear the floor for a seep bonus; the first play scores 25, other non-final sweeps score 50. Win the baazi with a 100-point lead.</p>
        </div>
      </details>
    </main>
  );
}