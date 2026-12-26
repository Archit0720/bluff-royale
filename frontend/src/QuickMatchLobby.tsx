import { useEffect, useRef, useState } from 'react';
import PlayerActionMenu from './PlayerActionMenu';
import { haptic } from './haptics';
import './quickmatch.css';

type GameType = 'bluff' | 'teen_patti' | 'drawing_guess' | 'seep';
type Seat = { id: string; name: string; picture?: string | null; is_bot?: boolean };

type Props = {
  gameType: GameType;
  gameLabel: string;
  matchNote?: string;
  icon: string;
  roomCode: string;
  /** Result of the game's `room` endpoint (needs players + search_* fields). */
  room: {
    players?: Seat[];
    search_seconds_left?: number;
    search_seconds_total?: number;
    max_seats?: number;
  } | null;
  selfId: string;
  onCancel: () => void | Promise<void>;
  busy?: boolean;
  playSound?: (sound: 'tap' | 'confirm' | 'deal' | 'turn') => void;
  error?: string;
};

const RING = 2 * Math.PI * 46;

/**
 * Hostless matchmaking lobby shared by every game. Nobody owns the table:
 * there is no start button and no remove button, just a live search that
 * fills the remaining seats and deals automatically when the clock reaches 0.
 */
export default function QuickMatchLobby({
  gameType,
  gameLabel,
  matchNote,
  icon,
  roomCode,
  room,
  selfId,
  onCancel,
  busy = false,
  playSound,
  error,
}: Props) {
  const players = room?.players ?? [];
  const total = Math.max(1, room?.search_seconds_total ?? 10);
  const serverLeft = room?.search_seconds_left ?? total;
  const [left, setLeft] = useState(serverLeft);
  const syncedAt = useRef(performance.now());
  const known = useRef<Set<string>>(new Set());
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  useEffect(() => {
    syncedAt.current = performance.now();
    setLeft(serverLeft);
  }, [serverLeft]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - syncedAt.current) / 1000;
      setLeft(Math.max(0, serverLeft - elapsed));
    }, 100);
    return () => window.clearInterval(timer);
  }, [serverLeft]);

  useEffect(() => {
    const arrivals = players.filter((player) => !known.current.has(player.id));
    if (!arrivals.length) return;
    const initial = known.current.size === 0;
    arrivals.forEach((player) => known.current.add(player.id));
    if (initial) return;
    setFresh(new Set(arrivals.map((player) => player.id)));
    haptic('select');
    playSound?.('tap');
    const timer = window.setTimeout(() => setFresh(new Set()), 900);
    return () => window.clearTimeout(timer);
  }, [players.map((player) => player.id).join('|')]);

  const maxSeats = Math.min(room?.max_seats ?? 8, 8);
  const minSlots = gameType === 'seep' ? (maxSeats === 2 ? 2 : 4) : 5;
  const slots = Math.min(maxSeats, Math.max(minSlots, players.length));
  const seconds = Math.ceil(left);
  const ready = seconds <= 1 && players.length >= 2;
  const progress = Math.min(1, Math.max(0, 1 - left / total));

  return (
    <main className="page casino qm-page">
      <button className="back" type="button" disabled={busy} onClick={() => void onCancel()}>← LEAVE QUEUE</button>
      <section className="qm-lobby" aria-labelledby="qm-title">
        <div className="qm-orbit" aria-hidden="true">
          <svg viewBox="0 0 100 100">
            <circle className="qm-ring-bg" cx="50" cy="50" r="46" />
            <circle
              className="qm-ring"
              cx="50"
              cy="50"
              r="46"
              strokeDasharray={RING}
              strokeDashoffset={RING * (1 - progress)}
            />
          </svg>
          <i className="qm-orbit-icon">{icon}</i>
          <b className="qm-count">{ready ? '✓' : seconds}</b>
        </div>
        <span className="eyebrow">QUICK MATCH · {gameLabel}</span>
        <h2 id="qm-title">{ready ? 'TABLE READY' : players.length > 1 ? 'PLAYERS JOINING' : 'FINDING PLAYERS'}</h2>
        <p className="qm-sub" role="status" aria-live="polite">
          {ready
            ? 'Shuffling the deck…'
            : players.length > 1
              ? `${players.length} players at the table · more seats filling`
              : 'Looking for opponents online right now'}
        </p>

        <ul className="qm-seats" aria-label="Table seats">
          {Array.from({ length: slots }).map((_, index) => {
            const player = players[index];
            if (!player) {
              return (
                <li className="qm-seat empty" key={`empty-${index}`}>
                  <span className="qm-avatar"><i className="qm-searching" /></span>
                  <b>SEARCHING</b>
                  <small>OPEN SEAT</small>
                </li>
              );
            }
            const you = player.id === selfId;
            return (
              <li className={`qm-seat${fresh.has(player.id) ? ' arrive' : ''}${you ? ' you' : ''}`} key={player.id}>
                <PlayerActionMenu
                  player={player}
                  gameType={gameType}
                  roomCode={roomCode}
                  isSelf={you}
                  isBot={player.is_bot}
                  picture={player.picture}
                >
                  <span className="qm-avatar">
                    {player.picture
                      ? <img src={player.picture} alt="" referrerPolicy="no-referrer" />
                      : <em>{player.name.slice(0, 1).toUpperCase()}</em>}
                    <i className="qm-online" aria-hidden="true" />
                  </span>
                </PlayerActionMenu>
                <b>{player.name}</b>
                <small>{you ? 'YOU' : 'READY'}</small>
              </li>
            );
          })}
        </ul>

        <p className="qm-note">{matchNote || `Everyone plays on equal footing · no host · ${gameLabel === 'DRAW & GUESS' ? '60-second drawings' : '25-second turns'}`}</p>
        {error && <div className="err" role="alert">{error}</div>}
        <button className="dark qm-cancel" type="button" disabled={busy} onClick={() => void onCancel()}>
          {busy ? 'LEAVING…' : 'CANCEL SEARCH'}
        </button>
      </section>
    </main>
  );
}
