import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { api, ApiError } from './api';
import type { UiSound } from './royale-audio';
import RoomInvitePanel from './RoomInvitePanel';
import SpectatorList from './SpectatorList';
import PlayerActionMenu from './PlayerActionMenu';
import './teen-patti.css';

type Props = {
  initialName: string;
  initialCode?: string;
  playSound: (sound?: UiSound) => void;
  onExit: () => void;
};
type TableSession = { gameId: string; playerId: string; spectating?: boolean };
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
const seatLayouts: Record<number, [number, number][]> = {
  2: [[16, 50], [84, 50]],
  3: [[50, 12], [20, 84], [80, 84]],
  4: [[20, 17], [80, 17], [20, 83], [80, 83]],
  5: [[50, 12], [18, 32], [82, 32], [22, 84], [78, 84]],
  6: [[28, 12], [72, 12], [14, 45], [86, 45], [28, 86], [72, 86]],
  7: [[50, 11], [20, 19], [80, 19], [12, 48], [88, 48], [28, 86], [72, 86]],
  8: [[32, 10], [68, 10], [12, 32], [88, 32], [12, 65], [88, 65], [30, 88], [70, 88]],
};

function ShowdownReveal({ result, onClose }: { result: any; onClose: () => void }) {
  if (!result) return null;
  const cards = (items: string[]) => items.map((card) => {
    const suit = card.slice(-1);
    return `${card.slice(0, -1)}${suits[suit]}`;
  }).join(' · ');

  return (
    <div className="tp-show-overlay" role="dialog" aria-modal="true" aria-labelledby="tp-show-title">
      <section className="tp-show-card">
        <button className="tp-show-close" aria-label="Close showdown result" onClick={onClose}>×</button>
        <span className="eyebrow">{result.kind === 'final' ? 'FINAL SHOWDOWN' : result.kind === 'side' ? 'SIDE SHOW' : 'SHOW REQUEST'}</span>
        <h2 id="tp-show-title">{result.kind === 'declined' ? 'SHOW DECLINED' : `${result.players?.find((player: any) => player.id === result.winner_id)?.name || 'PLAYER'} WINS`}</h2>
        {result.players?.map((player: any) => (
          <article className={`tp-show-player${player.id === result.winner_id ? ' tp-show-winner' : ''}${player.id === result.loser_id ? ' tp-show-loser' : ''}`} key={player.id}>
            <b>{player.name}</b>
            {result.winner_id && <strong>{player.id === result.winner_id ? 'WINNER' : 'LOST SHOWDOWN'}</strong>}
            <span className="tp-show-cards">{cards(player.cards)}</span>
            <small>{player.hand}</small>
          </article>
        ))}
        <p>{result.reason}</p>
        <button className="gold" onClick={onClose}>BACK TO TABLE</button>
      </section>
    </div>
  );
}

export default function TeenPatti({ initialName, initialCode = '', playSound, onExit }: Props) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [session, setSession] = useState<TableSession | null>(null);
  const [room, setRoom] = useState<any>(null);
  const [game, setGame] = useState<any>(null);
  const [selectedHands, setSelectedHands] = useState<3 | 5 | 10>(5);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [socialOpen, setSocialOpen] = useState(false);
  const [customText, setCustomText] = useState('');
  const [popup, setPopup] = useState<{ key: string; name: string; text: string } | null>(null);
  const lastEmoteKey = useRef('');
  const lastShowKey = useRef('');
  const lastDealKey = useRef('');
  const lastGameEventKey = useRef<string | null>(null);
  const lastTurnPlayer = useRef<string | null>(null);
  const [showReveal, setShowReveal] = useState<any>(null);
  const [dealing, setDealing] = useState(false);

  async function refresh() {
    if (!session) return;
    const nextRoom = await api.teenPattiRoom(session.gameId);
    const nextGame = nextRoom.status !== 'waiting'
      ? await api.teenPattiState(session.gameId)
      : null;
    setRoom(nextRoom);
    setGame(nextGame);
  }

  useEffect(() => {
    if (!session) return;
    refresh().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not load the Teen Patti room.'));
    const timer = window.setInterval(() => {
      refresh().catch((cause) => setError(cause instanceof Error ? cause.message : 'Could not refresh the Teen Patti room.'));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [session?.gameId]);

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
        ? tableTalk.find(([key]) => key === newest.dialogue)?.[1]
        : newest.kind === 'system'
          ? 'LEFT THE TABLE'
          : emotes.find(([key]) => key === newest.emote)?.[1];
    setPopup({ key, name: newest.kind === 'report' ? 'MODERATION NOTICE' : author, text: text || 'Reacted' });
    const timer = window.setTimeout(() => setPopup(null), 3000);
    return () => window.clearTimeout(timer);
  }, [room?.recent_emotes]);

  useEffect(() => {
    const result = game?.show_result;
    if (!result || lastShowKey.current === result.id) return;
    lastShowKey.current = result.id;
    setShowReveal(result);
    const timer = window.setTimeout(() => setShowReveal(null), 12000);
    return () => window.clearTimeout(timer);
  }, [game?.show_result?.id]);

  useEffect(() => {
    if (game?.status === 'playing' && !game.show_result) {
      setShowReveal(null);
    }
  }, [game?.status, game?.hands_played, game?.show_result?.id]);

  useEffect(() => {
    if (game?.status !== 'playing') {
      lastTurnPlayer.current = null;
      return;
    }
    const playerId = session?.playerId;
    if (playerId && lastTurnPlayer.current && game.current_player_id === playerId
      && lastTurnPlayer.current !== playerId) {
      playSound('turn');
    }
    lastTurnPlayer.current = game.current_player_id;
  }, [game?.status, game?.current_player_id, session?.playerId, playSound]);

  useEffect(() => {
    if (game?.status !== 'playing') return;
    const handNumber = game.hands_played ?? room?.hands_played ?? 0;
    const dealKey = `${session?.gameId}-${handNumber}`;
    if (lastDealKey.current === dealKey) return;
    lastDealKey.current = dealKey;
    setDealing(true);
    playSound('deal');
    const timer = window.setTimeout(() => setDealing(false), 1700);
    return () => window.clearTimeout(timer);
  }, [game?.status, game?.hands_played, room?.hands_played, session?.gameId, playSound]);

  useEffect(() => {
    const events: any[] = game?.recent_events || [];
    if (!events.length) return;
    const keyOf = (event: any) => `${event.type}:${event.at}:${event.player_id || ''}`;
    const previousKey = lastGameEventKey.current;
    const previousIndex = previousKey
      ? events.findIndex((event) => keyOf(event) === previousKey)
      : -1;
    const unseen = previousIndex >= 0
      ? events.slice(previousIndex + 1)
      : previousKey
        ? events.slice(-1)
        : [];
    lastGameEventKey.current = keyOf(events[events.length - 1]);
    const sounds: Partial<Record<string, UiSound>> = {
      chaal: 'bet',
      double: 'bet',
      fold: 'fold',
      see: 'reveal',
      show_requested: 'reveal',
      show_declined: 'fold',
      show_resolved: 'reveal',
      top_up: 'confirm',
      finished: 'win',
    };
    unseen.forEach((event) => {
      const sound = sounds[event.type];
      if (sound) playSound(sound);
    });
  }, [game?.recent_events, playSound]);

  async function run(action: () => Promise<any>, refreshAfter = true) {
    setBusy(true);
    setError('');
    try {
      const result = await action();
      if (refreshAfter) await refresh();
      return result;
    } catch (cause) {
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
    await run(() => api.teenPattiAction(session!.gameId, action));
  }

  async function sendEmote(emote: string) {
    if (!session) return;
    await run(() => api.teenPattiEmote(session.gameId, emote), false);
  }

  async function sendDialogue(message: { dialogue: string } | { custom_text: string }) {
    if (!session) return;
    const sent = await run(() => api.teenPattiDialogue(session.gameId, message), false);
    if (sent && 'custom_text' in message) setCustomText('');
  }

  async function leaveRoom() {
    if (session?.spectating) {
      const result = await run(
        () => api.teenPattiLeaveSpectating(session.gameId),
        false,
      );
      if (!result) return;
    }
    setSession(null);
    setRoom(null);
    setGame(null);
    setCode('');
    setError('');
  }

  if (!session) {
    return (
      <main className="page tp-page">
        <button className="back" onClick={onExit}>← GAMES</button>
        <section className="tp-entry">
          <span className="eyebrow">PLAYADDA · VIRTUAL COINS ONLY</span>
          <h1>TEEN <b>PATTI</b></h1>
          <p>Three cards. One table. No real money, ever.</p>
          <label>PLAYER NAME<input value={name} maxLength={30} onChange={(event) => setName(event.target.value)} placeholder="Your table name" /></label>
          <button className="gold" disabled={!name.trim() || busy} onClick={() => void run(createRoom, false)}>CREATE TABLE</button>
          <div className="or">OR JOIN A TABLE</div>
          <input className="code" value={code} maxLength={5} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ROOM CODE" />
          <button className="dark" disabled={!name.trim() || code.length !== 5 || busy} onClick={() => void run(joinRoom, false)}>JOIN TABLE</button>
          <button className="spectate-button" disabled={code.length !== 5 || busy} onClick={() => void run(spectateRoom, false)}>SPECTATE BY CODE</button>
          <small>2–8 players · match lengths of 3, 5, or 10 hands · 3 free top-ups per match</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!room) {
    return <main className="page tp-page"><section className="tp-entry"><h2>JOINING TABLE…</h2>{error && <div className="err">{error}</div>}</section></main>;
  }

  if (room.status === 'waiting') {
    return (
      <main className="page casino tp-page">
        <button className="back" onClick={leaveRoom}>← LEAVE TABLE</button>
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
              <label className="tp-match-length">MATCH LENGTH
                <select value={selectedHands} disabled={busy} onChange={(event) => setSelectedHands(Number(event.target.value) as 3 | 5 | 10)}>
                  <option value={3}>3 HANDS</option>
                  <option value={5}>5 HANDS</option>
                  <option value={10}>10 HANDS</option>
                </select>
              </label>
              <button className="gold" disabled={room.players.length < 2 || busy} onClick={() => void run(() => api.teenPattiStart(session.gameId, selectedHands))}>START MATCH</button>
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
        <section className="tp-entry">
          <h2>DEALING THE TABLE…</h2>
          <p>Loading the game. Please wait a moment.</p>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (game?.status === 'finished' && room.status === 'finished') {
    const results = game.match_standings || [];
    return (
      <main className="page casino tp-page">
        <ShowdownReveal result={showReveal} onClose={() => setShowReveal(null)} />
        <section className="tp-results">
          <SpectatorList names={room.spectators} className="tp-spectator-list" />
          <span className="eyebrow">MATCH COMPLETE · {room.hands_played} HANDS</span>
          <h2>{`${results[0]?.name || 'NO'} WINS`}</h2>
          {results.map((player: any, index: number) => (
            <article key={player.id} className={index === 0 ? 'tp-winner' : ''}>
              <div>
                <b>{index + 1}. {player.name}</b>
                <small>{player.coins} coins left · {player.top_ups} top-ups · {player.contributed} staked · {player.payout} won</small>
              </div>
              <strong className={player.net >= 0 ? 'tp-positive' : 'tp-negative'}>{player.net > 0 ? '+' : ''}{player.net}</strong>
            </article>
          ))}
          <p>Standings rank gameplay net. Free top-ups are tracked separately and have no cash value.</p>
          {room.is_host && (
            <>
              <label className="tp-match-length">REMATCH LENGTH
                <select value={selectedHands} disabled={busy} onChange={(event) => setSelectedHands(Number(event.target.value) as 3 | 5 | 10)}>
                  <option value={3}>3 HANDS</option>
                  <option value={5}>5 HANDS</option>
                  <option value={10}>10 HANDS</option>
                </select>
              </label>
              <button className="gold" disabled={busy} onClick={() => void run(() => api.teenPattiRematch(session.gameId, selectedHands))}>START REMATCH</button>
            </>
          )}
          <button className="dark" onClick={() => void leaveRoom()}>{session.spectating ? 'LEAVE SPECTATING' : 'BACK TO TEEN PATTI'}</button>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  const handComplete = game?.status === 'finished';
  const isTurn = game?.current_player_id === session.playerId;
  const ownPlayer = game?.players.find((player: any) => player.id === session.playerId);
  const isSpectating = room.is_spectator || room.is_eliminated || session.spectating;
  const incomingShow = game.pending_show?.role === 'target';
  const waitingShow = game.pending_show?.role === 'requester';
  const canAct = isTurn && !isSpectating && !game.pending_show;
  const handPlayers = new Map<string, any>((game?.players || []).map((player: any) => [player.id, player]));
  const tablePlayers = room.players.map((player: any) => ({
    ...player,
    ...handPlayers.get(player.id),
  }));
  const recent = (game?.recent_emotes || [])
    .slice(0, 5)
    .reverse();
  const dealCards = tablePlayers.flatMap((player: any, playerIndex: number) => {
    const [left, top] = (seatLayouts[tablePlayers.length] || seatLayouts[8])[playerIndex];
    return Array.from({ length: 3 }, (_, cardIndex) => ({
      key: `${player.id}-${cardIndex}`,
      x: Math.round((left - 50) * 8.5),
      y: Math.round((top - 50) * 3.5),
      delay: (playerIndex * 3 + cardIndex) * 42,
    }));
  });

  return (
    <main className="tp-game">
      <header className="tp-header">
        <button onClick={leaveRoom}>← EXIT</button>
        <b>♛ TEEN PATTI</b>
        <span>ROOM <strong>{session.gameId}</strong></span>
      </header>
      <SpectatorList names={room.spectators} className="tp-spectator-list" />
      <ShowdownReveal result={showReveal} onClose={() => setShowReveal(null)} />
      <section className="tp-table-wrap">
        <div className={`tp-table${dealing ? ' tp-dealing' : ''}`}>
          {dealing && dealCards.map((card: { key: string; x: number; y: number; delay: number }) => (
            <span
              className="tp-deal-card"
              key={card.key}
              style={{
                '--deal-x': `${card.x}px`,
                '--deal-y': `${card.y}px`,
                animationDelay: `${card.delay}ms`,
              } as CSSProperties}
              aria-hidden="true"
            />
          ))}
          <div className="tp-table-mark"><small>HAND {room.hands_played + (handComplete ? 0 : 1)} OF {room.hands_limit} · THE POT</small><b>{game?.pot ?? 0}</b><span>COINS</span></div>
          <div className="tp-stake">CURRENT CHAAL · {game.current_stake} SEEN / {Math.ceil(game.current_stake / 2)} BLIND</div>
          <div className="tp-seats">
            {tablePlayers.map((player: any, index: number) => {
              const [left, top] = (seatLayouts[tablePlayers.length] || seatLayouts[8])[index];
              return <article
                key={player.id}
                className={`tp-seat${player.id === game.current_player_id ? ' tp-active' : ''}${player.folded || player.eliminated ? ' tp-folded' : ''}`}
                style={{ left: `${left}%`, top: `${top}%` }}
              >
                <PlayerActionMenu player={player} gameType="teen_patti" roomCode={session.gameId} isSelf={player.id === session.playerId} isBot={player.is_bot} picture={player.picture}>
                  {player.picture
                    ? <img className="tp-avatar" src={player.picture} alt="" referrerPolicy="no-referrer" />
                    : <span>{player.name.slice(0, 1).toUpperCase()}</span>}
                </PlayerActionMenu>
                <b>{player.id === session.playerId ? 'YOU' : player.name}</b>
                <small>{player.eliminated ? 'SPECTATING' : player.folded ? 'FOLDED' : `${player.coins} COINS · POT ${player.contributed || 0}${player.seen ? ' · SEEN' : ' · BLIND'}`}</small>
              </article>
            })}
          </div>
          {popup && <div key={popup.key} className="tp-popup"><span>{popup.text}</span><b>{popup.name}</b></div>}
          <div className="tp-hand">
            {game?.your_hand?.length
              ? game.your_hand.map((card: string, index: number) => {
                const suit = card.slice(-1);
                return <article className={['H', 'D'].includes(suit) ? 'tp-red-card' : ''} key={`${card}-${index}`}><small>{card.slice(0, -1)}</small><b>{suits[suit]}</b></article>;
              })
              : <div className="tp-hidden-hand">{isSpectating
                ? 'Spectators cannot see private hands.'
                : game?.your_seen
                  ? 'Your cards are private until the showdown.'
                  : 'Your cards are face down. You can reveal them anytime.'}</div>}
          </div>
        </div>
      </section>
      {handComplete && (
        <section className="tp-hand-result" aria-live="polite">
          <span className="eyebrow">HAND {room.hands_played} COMPLETE</span>
          <div className="tp-hand-winner">
            <span aria-hidden="true">♛</span>
            <div>
              <small>HAND WINNER</small>
              <h2>{game.players.find((player: any) => player.id === game.winner_id)?.name || 'Winner'}</h2>
              <p>Collected {game.pot} coins from the pot</p>
            </div>
          </div>
          <div className="tp-hand-outcomes" aria-label="Hand results">
            {game.players.map((player: any) => {
              const won = player.id === game.winner_id;
              return (
                <article className={won ? 'tp-hand-outcome-winner' : 'tp-hand-outcome-loser'} key={player.id}>
                  <b>{won ? 'WON' : 'LOST'} · {player.name}</b>
                  <strong className={player.net >= 0 ? 'tp-positive' : 'tp-negative'}>{player.net > 0 ? '+' : ''}{player.net}</strong>
                </article>
              );
            })}
          </div>
          {room.is_host
            ? <button className="gold" disabled={busy} onClick={() => void run(() => api.teenPattiNextHand(session.gameId))}>DEAL NEXT HAND</button>
            : <p className="tp-next-hand-wait">Waiting for the host to deal the next hand.</p>}
        </section>
      )}
      <section className="tp-control-panel">
        {!isSpectating && <RoomInvitePanel gameType="teen_patti" roomCode={session.gameId} />}
        <div className="tp-turn-label">{incomingShow
          ? `${game.pending_show.opponent_name} REQUESTS A SHOW · ${game.pending_show.declines_left} DECLINES LEFT`
          : waitingShow
            ? `WAITING FOR ${game.pending_show.opponent_name} TO ANSWER`
            : isSpectating
          ? room.is_eliminated ? 'OUT OF COINS · SPECTATING' : 'SPECTATING TABLE'
          : isTurn ? 'YOUR TURN' : `${game?.players.find((player: any) => player.id === game?.current_player_id)?.name || 'A player'} IS PLAYING`}</div>
        <div className="tp-coin-summary">
          {!isSpectating && <span>YOUR BALANCE <b>{ownPlayer?.coins ?? 0}</b></span>}
          {!isSpectating && <span>TOP-UPS LEFT <b>{ownPlayer?.top_ups_left ?? 0} × 20</b></span>}
          {!isSpectating && <span>BLIND PLAYS LEFT <b>{Math.max(0, 2 - (ownPlayer?.blind_plays || 0))}</b></span>}
          <span>HAND {room.hands_played + (handComplete ? 0 : 1)} / {room.hands_limit}</span>
          {!!room.spectators?.length && <span>{room.spectators.length} WATCHING</span>}
        </div>
        <details className="tp-score-dropdown">
          <summary>TABLE SCORES <span>{room.hands_played} / {room.hands_limit} HANDS</span></summary>
          <div className="tp-score-content">
            <h3>MATCH STANDINGS</h3>
            {(game.match_standings || []).map((player: any, index: number) => (
              <article key={player.id} className={index === 0 ? 'tp-score-leader' : ''}>
                <b><span>{index + 1}</span>{player.name}</b>
                <small>{player.coins} coins · {player.contributed} staked · {player.payout} won</small>
                <strong className={player.net >= 0 ? 'tp-positive' : 'tp-negative'}>{player.net > 0 ? '+' : ''}{player.net}</strong>
              </article>
            ))}
            <h3>HAND HISTORY</h3>
            {(room.hand_results || []).length ? [...room.hand_results].reverse().map((hand: any) => (
              <article className="tp-score-hand" key={hand.hand_number}>
                <b>HAND {hand.hand_number}</b>
                <small>{hand.players.map((player: any) => `${player.name} ${player.net > 0 ? '+' : ''}${player.net}`).join(' · ')}</small>
              </article>
            )) : <small>No completed hands yet.</small>}
          </div>
        </details>
        {!isSpectating && !game.your_seen && game.available_actions.includes('see') && (
          <button className="tp-action-see tp-reveal-anytime" disabled={busy} onClick={() => void act('see')}>
            REVEAL MY CARDS ANYTIME
          </button>
        )}
        {incomingShow && (
          <div className="tp-show-response">
            {game.available_actions.includes('top_up') && <button className="tp-action-topup" disabled={busy} onClick={() => void act('top_up')}>+20 FREE COINS</button>}
            <button className="gold" disabled={busy} onClick={() => void act('accept_show')}>ACCEPT SHOW</button>
            {game.available_actions.includes('decline_show') && <button className="dark" disabled={busy} onClick={() => void act('decline_show')}>DECLINE SHOW</button>}
          </div>
        )}
        {canAct && (
          <div className="tp-actions">
            {game.available_actions.includes('chaal') && <button className="gold" disabled={busy} onClick={() => void act('chaal')}>CHAAL · {game.call_amount} COINS</button>}
            {game.available_actions.includes('double') && <button className="tp-action-double" disabled={busy} onClick={() => void act('double')}>DOUBLE TO {game.current_stake * 2} · {game.double_amount} COINS</button>}
            {game.available_actions.includes('show') && <button className="tp-action-show" disabled={busy} onClick={() => void act('show')}>{game.players.filter((player: any) => !player.folded && !player.eliminated).length === 2 ? 'FORCED SHOWDOWN' : `REQUEST SHOW · ${game.next_show_target_name}`}</button>}
            {game.available_actions.includes('top_up') && ownPlayer?.top_ups_left > 0 && <button className="tp-action-topup" disabled={busy} onClick={() => void act('top_up')}>+20 FREE COINS</button>}
            {game.available_actions.includes('fold') && <button className="tp-action-fold" disabled={busy} onClick={() => void act('fold')}>FOLD</button>}
          </div>
        )}
        {!isSpectating && (
          <details className="tp-recharge-status">
            <summary>RECHARGE &amp; POT STATUS</summary>
            <div>
              {game.players.map((player: any) => (
                <article key={player.id}>
                  <b>{player.id === session.playerId ? 'YOU' : player.name}</b>
                  <span>{player.top_ups} / 3 top-ups · {player.contributed} coins in pot</span>
                </article>
              ))}
            </div>
          </details>
        )}
        {error && <div className="err" role="alert">{error}</div>}
        <div className="tp-emotes" aria-label="Send a table reaction">
          {emotes.map(([key, symbol]) => <button key={key} aria-label={`Send ${key}`} disabled={busy} onClick={() => void sendEmote(key)}>{symbol}</button>)}
        </div>
        <section className="tp-chat">
          <div className="tp-chat-heading"><b>TABLE CHAT</b><span>LAST FIVE</span></div>
          <div className="tp-chat-feed" aria-live="polite">
            {recent.length ? recent.map((item: any) => {
              const author = room.players.find((player: any) => player.id === item.player_id)?.name || item.player_name || 'Player';
              const text = item.kind === 'custom' ? item.custom_text
                : item.kind === 'dialogue' ? tableTalk.find(([key]) => key === item.dialogue)?.[1]
                  : item.kind === 'system' ? 'LEFT THE TABLE'
                    : emotes.find(([key]) => key === item.emote)?.[1];
              return <div key={`${item.player_id}-${item.created_at}`}><b>{author}</b><span>{text || 'Reacted'}</span></div>;
            }) : <small>No recent messages or reactions.</small>}
          </div>
          <button className="tp-chat-toggle" aria-expanded={socialOpen} onClick={() => setSocialOpen((open) => !open)}>{socialOpen ? '− HIDE TABLE TALK' : '▤ TABLE TALK'}</button>
          {socialOpen && (
            <div className="tp-talk-options">
              <div>{tableTalk.map(([key, line]) => <button key={key} disabled={busy} onClick={() => void sendDialogue({ dialogue: key })}>{line}</button>)}</div>
              <form onSubmit={(event) => { event.preventDefault(); if (customText.trim()) void sendDialogue({ custom_text: customText.trim() }); }}>
                <input value={customText} maxLength={120} placeholder="Say something to the table…" onChange={(event) => setCustomText(event.target.value)} />
                <button disabled={busy || !customText.trim()}>SEND</button>
              </form>
            </div>
          )}
        </section>
      </section>
    </main>
  );
}
