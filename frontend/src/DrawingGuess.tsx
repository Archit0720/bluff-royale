import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { api, ApiError } from './api';
import type { UiSound } from './royale-audio';
import RoomInvitePanel from './RoomInvitePanel';
import SpectatorList from './SpectatorList';
import PlayerActionMenu from './PlayerActionMenu';
import './drawing-guess.css';

type Props = {
  initialName: string;
  initialCode?: string;
  playSound: (sound?: UiSound) => void;
  onExit: () => void;
};
type Point = { x: number; y: number };
type Stroke = { points: Point[]; color: string; width: number };

const colors = [
  '#16212b', '#ef476f', '#f78c6b', '#ffd166', '#06d6a0',
  '#118ab2', '#5b5fef', '#9b5de5', '#f15bb5', '#ffffff',
];
const brushSizes = [
  { width: 3, label: 'Fine' },
  { width: 7, label: 'Medium' },
  { width: 14, label: 'Bold' },
];
const quickReactions = ['😂', '😮', '👏', '🔥'];

function strokePath(
  context: CanvasRenderingContext2D,
  stroke: Stroke,
  width: number,
  height: number,
) {
  if (!stroke.points.length) return;
  context.beginPath();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.strokeStyle = stroke.color;
  context.lineWidth = stroke.width;
  context.moveTo(stroke.points[0].x * width, stroke.points[0].y * height);
  if (stroke.points.length === 1) {
    context.lineTo(stroke.points[0].x * width + .1, stroke.points[0].y * height + .1);
  } else {
    stroke.points.slice(1).forEach((point) => {
      context.lineTo(point.x * width, point.y * height);
    });
  }
  context.stroke();
}

function DrawingCanvas({
  strokes,
  enabled,
  color,
  width,
  onStroke,
}: {
  strokes: Stroke[];
  enabled: boolean;
  color: string;
  width: number;
  onStroke: (stroke: Stroke) => Promise<void>;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const currentPoints = useRef<Point[]>([]);
  const propsRef = useRef({ strokes, color, width });

  const render = useCallback((preview?: Point[]) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const bounds = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const pixelWidth = Math.max(1, Math.round(bounds.width * ratio));
    const pixelHeight = Math.max(1, Math.round(bounds.height * ratio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, bounds.width, bounds.height);
    propsRef.current.strokes.forEach((stroke) => {
      strokePath(context, stroke, bounds.width, bounds.height);
    });
    if (preview?.length) {
      strokePath(
        context,
        { points: preview, color: propsRef.current.color, width: propsRef.current.width },
        bounds.width,
        bounds.height,
      );
    }
  }, []);

  propsRef.current = { strokes, color, width };

  useEffect(() => {
    render();
  }, [strokes, render]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => render());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [render]);

  function pointFromEvent(event: PointerEvent<HTMLCanvasElement>): Point {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
      y: Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
    };
  }

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (!enabled) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drawingRef.current = true;
    currentPoints.current = [pointFromEvent(event)];
    render(currentPoints.current);
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    event.preventDefault();
    const nextPoint = pointFromEvent(event);
    const previous = currentPoints.current[currentPoints.current.length - 1];
    if (previous && Math.hypot(nextPoint.x - previous.x, nextPoint.y - previous.y) < .002) return;
    if (currentPoints.current.length < 100) currentPoints.current.push(nextPoint);
    render(currentPoints.current);
  }

  async function onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const points = [...currentPoints.current];
    currentPoints.current = [];
    if (points.length === 1) points.push(points[0]);
    render();
    await onStroke({ points, color: propsRef.current.color, width: propsRef.current.width });
    render();
  }

  return (
    <canvas
      ref={canvasRef}
      className={`dg-canvas${enabled ? ' dg-canvas-active' : ''}`}
      aria-label={enabled ? 'Drawing canvas' : 'Shared drawing'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => void onPointerUp(event)}
      onPointerCancel={(event) => void onPointerUp(event)}
    />
  );
}

export default function DrawingGuess({ initialName, initialCode = '', playSound, onExit }: Props) {
  const [name, setName] = useState(initialName);
  const [code, setCode] = useState(initialCode.toUpperCase());
  const [session, setSession] = useState<{ gameId: string; playerId: string; spectating?: boolean } | null>(null);
  const [room, setRoom] = useState<any>(null);
  const [game, setGame] = useState<any>(null);
  const [input, setInput] = useState('');
  const [color, setColor] = useState(colors[0]);
  const [brushWidth, setBrushWidth] = useState(7);
  const [busy, setBusy] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [error, setError] = useState('');
  const pollInFlight = useRef(false);
  const previousPhase = useRef('');
  const chatEnd = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!session) return;
    let active = true;
    const poll = () => {
      refresh().catch((cause) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not refresh the drawing room.');
      });
    };
    poll();
    const timer = window.setInterval(poll, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [session?.gameId, refresh]);

  useEffect(() => {
    if (!game) return;
    const phaseKey = `${game.status}:${game.rounds_played}`;
    if (previousPhase.current && phaseKey !== previousPhase.current) {
      playSound(game.status === 'rating' || game.status === 'finished' ? 'win' : 'deal');
    }
    previousPhase.current = phaseKey;
  }, [game?.status, game?.rounds_played, playSound]);

  useEffect(() => {
    chatEnd.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [game?.messages?.length]);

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

  async function leaveRoom() {
    if (session?.spectating) {
      const left = await run(() => api.drawingLeaveSpectating(session.gameId), false);
      if (!left) return;
    }
    setSession(null);
    setRoom(null);
    setGame(null);
    setCode('');
    setError('');
  }

  async function sendGuess(event?: FormEvent<HTMLFormElement>, text = input) {
    event?.preventDefault();
    if (!session || !text.trim()) return;
    const result = await run(() => session.spectating
      ? api.drawingChat(session.gameId, text.trim())
      : api.drawingGuess(session.gameId, text.trim()));
    if (result !== undefined) setInput('');
  }

  async function sendStroke(stroke: Stroke) {
    if (!session) return;
    await run(() => api.drawingStroke(session.gameId, stroke), false);
  }

  async function clearCanvas() {
    if (!session) return;
    await run(() => api.drawingClear(session.gameId));
  }

  async function submitRating(rating: number) {
    if (!session) return;
    await run(() => api.drawingRate(session.gameId, rating));
  }

  async function chooseWord(word: string) {
    if (!session) return;
    await run(() => api.drawingChooseWord(session.gameId, word));
  }

  if (!session) {
    return (
      <main className="page dg-page">
        <button className="back" onClick={onExit}>← GAMES</button>
        <section className="dg-entry">
          <span className="eyebrow">PLAYADDA · PARTY CANVAS</span>
          <h1>DRAW <b>&amp;</b> GUESS</h1>
          <p>One secret word. One sketch. A whole table of wild guesses.</p>
          <label>PLAYER NAME<input value={name} maxLength={30} onChange={(event) => setName(event.target.value)} placeholder="Your artist name" /></label>
          <button className="gold" disabled={!name.trim() || busy} onClick={() => void run(createRoom, false)}>CREATE A ROOM</button>
          <div className="dg-or">OR JOIN YOUR FRIENDS</div>
          <input className="code" value={code} maxLength={5} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="ROOM CODE" />
          <button className="dark" disabled={!name.trim() || code.length !== 5 || busy} onClick={() => void run(joinRoom, false)}>JOIN ROOM</button>
          <button className="spectate-button" disabled={code.length !== 5 || busy} onClick={() => void run(spectateRoom, false)}>WATCH AS SPECTATOR</button>
          <small>2–8 players · 1,600+ real words and concepts · 7 seconds to choose</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!room) {
    return <main className="page dg-page"><section className="dg-entry"><h2>FINDING YOUR CANVAS…</h2>{error && <div className="err">{error}</div>}</section></main>;
  }

  if (room.status === 'waiting') {
    return (
      <main className="page dg-page dg-lobby-page">
        <button className="back" onClick={() => void leaveRoom()}>← LEAVE ROOM</button>
        <section className="dg-lobby">
          <span className="eyebrow">DRAW &amp; GUESS · PRIVATE CANVAS</span>
          <h2>{room.game_id}</h2>
          <p>Invite your friends, then let the doodle chaos begin.</p>
          {!room.is_spectator && <RoomInvitePanel gameType="drawing_guess" roomCode={room.game_id} />}
          <SpectatorList names={room.spectators} className="dg-spectator-list" />
          <div className="dg-lobby-players">
            {room.players.map((player: any) => (
              <article key={player.id}><PlayerActionMenu player={player} gameType="drawing_guess" roomCode={room.game_id} isSelf={player.id === session.playerId}><span>{player.name.slice(0, 1).toUpperCase()}</span></PlayerActionMenu><b>{player.name}</b><small>{room.is_host && player.id === session.playerId ? 'HOST' : 'READY'}</small></article>
            ))}
            {Array.from({ length: Math.max(0, 8 - room.players.length) }).map((_, index) => (
              <article className="dg-open-seat" key={index}><span>+</span><b>OPEN SEAT</b><small>JOINING SOON</small></article>
            ))}
          </div>
          {room.is_spectator
            ? <p className="dg-waiting" role="status">SPECTATING · WAITING FOR THE HOST TO START</p>
            : room.is_host
            ? <button className="gold dg-start" disabled={busy || room.players.length < 2} onClick={() => void run(() => api.drawingStart(session.gameId))}>START THE GAME</button>
            : <p className="dg-waiting">WAITING FOR THE HOST TO START</p>}
          <small>Everyone draws once · 60 seconds per sketch · rate each doodle after its turn</small>
          {error && <div className="err" role="alert">{error}</div>}
        </section>
      </main>
    );
  }

  if (!game) {
    return <main className="dg-page dg-game-page"><div className="dg-loading">PREPARING YOUR CANVAS…</div></main>;
  }

  const players = game.players || [];
  const isSpectating = room.is_spectator || session.spectating;
  const isDrawer = !isSpectating && game.is_drawer;
  const canGuess = game.status === 'playing' && !isDrawer
    && !isSpectating
    && !players.find((player: any) => player.id === session.playerId)?.guessed;
  const canChat = !isDrawer && (isSpectating
    ? ['choosing', 'playing', 'rating'].includes(game.status)
    : game.status === 'playing');

  if (game.status === 'finished') {
    const sorted = [...players].sort((a: any, b: any) => b.score - a.score);
    return (
      <main className="dg-page dg-finished-page">
        <section className="dg-finished">
          <SpectatorList names={room.spectators} className="dg-spectator-list" />
          <span className="eyebrow">THE CANVAS IS COMPLETE</span>
          <h1>MASTERPIECES<br /><b>&amp; MISCHIEF</b></h1>
          {sorted.map((player: any, index: number) => (
            <article key={player.id} className={index === 0 ? 'dg-finished-winner' : ''}>
              <b><span>{index + 1}</span>{player.name}</b>
              <small>{player.turns_drawn} drawings · {player.average_rating ? `${player.average_rating} ★ average` : 'Not rated yet'}</small>
              <strong>{player.score} pts</strong>
            </article>
          ))}
          <button className="gold" onClick={() => void leaveRoom()}>{session.spectating ? 'LEAVE SPECTATING' : 'BACK TO DRAW &amp; GUESS'}</button>
        </section>
      </main>
    );
  }

  const timeLeft = game.status === 'choosing'
    ? game.selection_time_left
    : game.status === 'playing' ? game.time_left : game.rating_time_left;
  const drawer = players.find((player: any) => player.id === game.drawer_id);

  return (
    <main className="dg-page dg-game-page">
      <header className="dg-header">
        <button onClick={() => void leaveRoom()}>← EXIT</button>
        <b><span>✎</span> DRAW &amp; GUESS</b>
        <span>ROOM <strong>{session.gameId}</strong></span>
      </header>
      <SpectatorList names={room.spectators} className="dg-spectator-list" />

      <section className="dg-game-layout">
        <div className="dg-main-column">
          <div className={`dg-round-banner${game.status === 'rating' ? ' dg-rating-banner' : ''}`}>
            <div>
              <small>{game.status === 'choosing'
                ? isDrawer ? 'CHOOSE YOUR SECRET WORD' : 'THE ARTIST IS CHOOSING'
                : game.status === 'rating' ? 'RATE THIS MASTERPIECE' : isDrawer ? 'YOUR SECRET WORD' : 'GUESS THE SKETCH'}</small>
              <b>{game.status === 'choosing'
                ? isDrawer ? 'Pick one of four words to draw' : 'Get ready to guess'
                : game.status === 'rating'
                ? `${game.rounds_played} / ${game.rounds_total} DRAWINGS`
                : isDrawer ? game.word : game.hint || 'A fresh clue is coming at 20 seconds…'}</b>
            </div>
            <strong className={timeLeft <= 10 ? 'dg-urgent' : ''}>
              {game.status === 'choosing' ? `00:${String(timeLeft).padStart(2, '0')}` : `${String(Math.floor(timeLeft / 60)).padStart(2, '0')}:${String(timeLeft % 60).padStart(2, '0')}`}
            </strong>
          </div>
          {game.status === 'choosing' && (
            <section className="dg-word-picker" aria-live="polite">
              {isDrawer ? (
                <>
                  <span className="eyebrow">YOUR WORD · ONLY YOU CAN SEE THESE</span>
                  <h2>Choose one to draw</h2>
                  <p>Your 60-second turn starts as soon as you choose.</p>
                  <div className="dg-word-options">
                    {(game.word_choices || []).map((word: string) => (
                      <button key={word} disabled={busy} onClick={() => void chooseWord(word)}>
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
          {game.status === 'playing' && !isDrawer && game.hint && (
            <div className="dg-hint">💡 CLUE · {game.hint}</div>
          )}
          {game.status === 'playing' && !isDrawer && !game.hint && (
            <div className="dg-hint dg-hint-quiet">The drawer has {game.time_left}s. First hint arrives in 20 seconds.</div>
          )}
          {game.status === 'rating' && (
            <div className="dg-rating-prompt">
              <div><b>{drawer?.name}</b><span> drew <strong>{game.round_result?.word}</strong></span></div>
              <p>Give the drawing a quick rating. Next artist starts in {timeLeft}s.</p>
              {!isDrawer && !game.my_rating ? (
                <div className="dg-stars" aria-label="Rate this drawing from one to five stars">
                  {[1, 2, 3, 4, 5].map((rating) => (
                    <button key={rating} disabled={busy} aria-label={`${rating} stars`} onClick={() => void submitRating(rating)}>★</button>
                  ))}
                </div>
              ) : <small>{isDrawer ? 'The other players are rating your art.' : `Your rating: ${game.my_rating} ★`}</small>}
            </div>
          )}
          <div className="dg-board-shell">
            <div className="dg-board-heading"><span>THE SHARED DOODLE PAD</span><small>{isDrawer && game.status === 'playing' ? 'DRAW CLEARLY… OR DON’T 😉' : `${drawer?.name || 'ARTIST'} IS ON THE BRUSH`}</small></div>
            <DrawingCanvas
              strokes={game.strokes || []}
              enabled={!isSpectating && isDrawer && game.status === 'playing'}
              color={color}
              width={brushWidth}
              onStroke={sendStroke}
            />
            {!isSpectating && isDrawer && game.status === 'playing' && (
              <div className="dg-tools">
                <div className="dg-colors" aria-label="Brush color">
                  {colors.map((option) => (
                    <button
                      key={option}
                      aria-label={`Select ${option} brush`}
                      aria-pressed={color === option}
                      className={color === option ? 'dg-color-selected' : ''}
                      style={{ backgroundColor: option }}
                      onClick={() => setColor(option)}
                    />
                  ))}
                </div>
                <div className="dg-brush-sizes" aria-label="Brush size">
                  {brushSizes.map((brush) => (
                    <button
                      key={brush.width}
                      className={brushWidth === brush.width ? 'dg-brush-selected' : ''}
                      onClick={() => setBrushWidth(brush.width)}
                    ><i style={{ width: brush.width, height: brush.width }} />{brush.label}</button>
                  ))}
                  <button className="dg-clear" disabled={busy} onClick={() => void clearCanvas()}>CLEAR</button>
                </div>
              </div>
            )}
          </div>
          <div className="dg-player-strip">
            {players.map((player: any) => (
              <article
                key={player.id}
                className={`${player.id === game.drawer_id ? 'dg-current-drawer' : ''}${player.guessed ? ' dg-guessed' : ''}`}
              >
                <PlayerActionMenu player={player} gameType="drawing_guess" roomCode={session.gameId} isSelf={player.id === session.playerId}>
                  <span>{player.guessed ? '✓' : player.id === game.drawer_id ? '✎' : player.name.slice(0, 1).toUpperCase()}</span>
                </PlayerActionMenu>
                <b>{player.id === session.playerId ? 'YOU' : player.name}</b>
                <small>{player.score} PTS{player.guessed ? ' · GUESSED!' : ''}</small>
              </article>
            ))}
          </div>
        </div>

        {!chatOpen && <button className="dg-chat-toggle" aria-expanded="false" onClick={() => setChatOpen(true)}>
          CHAT <span>{game.messages?.length || 0}</span>
        </button>}
        <aside className={`dg-chat-panel${chatOpen ? ' dg-chat-open' : ' dg-chat-closed'}`}>
          <div className="dg-chat-header">
            <div><b>GUESS CHAT</b><small>Talk, tease, take a guess.</small></div>
            <div className="dg-chat-header-actions">
              {isSpectating && <span>SPECTATING</span>}
              <span>LIVE</span>
              <button className="dg-chat-close" aria-label="Close chat" onClick={() => setChatOpen(false)}>×</button>
            </div>
          </div>
          <div className="dg-chat-feed" aria-live="polite">
            {(game.messages || []).map((message: any) => (
              <article key={message.id} className={`dg-message dg-message-${message.type}`}>
                {message.type !== 'system' && <b>{message.player_name}</b>}
                <span className={message.player_name === 'MODERATION NOTICE' ? 'dg-report-notice' : ''}>{message.text}</span>
              </article>
            ))}
            <div ref={chatEnd} />
          </div>
          <div className="dg-quick-reactions" aria-label="Quick reactions">
            {quickReactions.map((reaction) => (
              <button key={reaction} disabled={!canChat} onClick={() => void sendGuess(undefined, reaction)}>{reaction}</button>
            ))}
          </div>
          <form className="dg-chat-form" onSubmit={(event) => void sendGuess(event)}>
            <input
              value={input}
              maxLength={100}
              disabled={!canChat}
              onChange={(event) => setInput(event.target.value)}
              placeholder={isSpectating ? 'Chat with the table…' : isDrawer ? 'Your word is secret—watch the guesses!' : canGuess ? 'Type your guess or a message…' : 'You got it! Cheer the drawer on…'}
              aria-label="Guess or chat message"
            />
            <button className="gold" disabled={!canChat || !input.trim()}>SEND</button>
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
    </main>
  );
}
