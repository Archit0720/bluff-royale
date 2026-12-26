import { useId, useRef, useState, type CSSProperties } from 'react';
import { haptic } from './haptics';
import { formatMemberSince, gameLabel, sharePlayerCard, type CardData } from './playerCardImage';
import './playercard.css';

const n = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

export function WinRing({ value, size = 96 }: { value: number; size?: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const gid = `pc-ring-${useId().replace(/:/g, '')}`;
  return (
    <div className="pc-ring" style={{ width: size, height: size }} role="img" aria-label={`Win rate ${value} percent`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#f6dc8b" />
            <stop offset="1" stopColor="#c7962c" />
          </linearGradient>
        </defs>
        <circle cx="50" cy="50" r={r} className="pc-ring-bg" />
        <circle cx="50" cy="50" r={r} className="pc-ring-fg" stroke={`url(#${gid})`} strokeDasharray={c} strokeDashoffset={c * (1 - value / 100)} />
      </svg>
      <b>{value}<i>%</i></b>
      <small>WIN RATE</small>
    </div>
  );
}

export default function PlayerCardView({ data, headingId }: { data: CardData; headingId?: string }) {
  const ref = useRef<HTMLElement>(null);
  const s = data.stats || {};
  const since = formatMemberSince(data.memberSince);
  const fav = gameLabel(data.favoriteGame);
  const chips: [string, string, number, number][] = [
    ['♠', 'Bluff', n(s.bluff_wins), n(s.bluff_games)],
    ['♛', 'Teen Patti', n(s.teen_patti_wins), n(s.teen_patti_games)],
    ['✎', 'Draw & Guess', n(s.drawing_guess_wins), n(s.drawing_guess_games)],
    ['♦', 'Seep', n(s.seep_wins), n(s.seep_games)],
  ];

  const onMove = (event: React.PointerEvent<HTMLElement>) => {
    const el = ref.current;
    if (!el || event.pointerType === 'touch') return;
    const box = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${((event.clientX - box.left) / box.width) * 100}%`);
    el.style.setProperty('--my', `${((event.clientY - box.top) / box.height) * 100}%`);
  };

  return (
    <article className="pc-card" ref={ref} onPointerMove={onMove} style={{ '--lvl': Math.min(1, data.level / 20) } as CSSProperties}>
      <span className="pc-foil" aria-hidden="true" />
      <span className="pc-suit pc-suit-a" aria-hidden="true">♠</span>
      <span className="pc-suit pc-suit-b" aria-hidden="true">♥</span>
      <header className="pc-head">
        <div className="pc-avatar">
          {data.picture
            ? <img src={data.picture} alt="" referrerPolicy="no-referrer" />
            : <span aria-hidden="true">{data.name.slice(0, 1).toUpperCase()}</span>}
          <em className="pc-level" aria-label={`Level ${data.level}`}><small>LVL</small>{data.level}</em>
        </div>
        <div className="pc-id">
          <small>PLAYER CARD</small>
          <h3 id={headingId}>{data.name}</h3>
          <span className="pc-title">{data.title}</span>
          {data.status && <p>{data.status}</p>}
        </div>
      </header>
      <div className="pc-mid">
        <WinRing value={data.winRate} />
        <dl className="pc-facts">
          <div><dt>GAMES</dt><dd>{data.games}</dd></div>
          <div><dt>WINS</dt><dd>{data.wins}</dd></div>
          {fav && <div><dt>FAVOURITE</dt><dd>{fav}</dd></div>}
          {data.city && <div><dt>CITY</dt><dd>{data.city}</dd></div>}
        </dl>
      </div>
      {data.stats && (
        <ul className="pc-chips" aria-label="Wins per game">
          {chips.map(([icon, label, wins, games]) => (
            <li key={label}>
              <i aria-hidden="true">{icon}</i>
              <b>{wins}</b>
              <span>{label}</span>
              <small>{games} played</small>
            </li>
          ))}
        </ul>
      )}
      <footer className="pc-foot">
        <span>{since ? `MEMBER SINCE ${since.toUpperCase()}` : 'BLUFF ROYALE MEMBER'}</span>
        <b>BLUFF ROYALE</b>
      </footer>
    </article>
  );
}

/** Five-axis skill radar, labels kept inside the viewBox. */
export function SkillRadar({ stats }: { stats: Record<string, number> | null }) {
  const s = stats || {};
  const played = Math.max(1, n(s.games_played));
  const wins = n(s.bluff_wins) + n(s.teen_patti_wins) + n(s.drawing_guess_wins) + n(s.seep_wins);
  const skills: [string, number][] = [
    ['Bluff', Math.min(100, 20 + n(s.bluff_wins) * 8)],
    ['Strategy', Math.min(100, 20 + n(s.seep_wins) * 9 + n(s.teen_patti_wins) * 5)],
    ['Reading', Math.min(100, 20 + n(s.bluff_wins) * 6 + n(s.drawing_guess_wins) * 6)],
    ['Winning', Math.min(100, 15 + wins * 6)],
    ['Activity', Math.min(100, 15 + played * 5)],
  ];
  const cx = 160;
  const cy = 150;
  const R = 90;
  const pt = (i: number, scale: number) => {
    const a = ((-90 + i * 72) * Math.PI) / 180;
    return [cx + Math.cos(a) * R * scale, cy + Math.sin(a) * R * scale] as const;
  };
  const ring = (scale: number) => skills.map((_, i) => pt(i, scale).join(',')).join(' ');
  const score = skills.map(([, v], i) => pt(i, v / 100).join(',')).join(' ');
  return (
    <div className="pc-radar">
      <svg viewBox="0 0 320 300" role="img" aria-label={`Skill radar: ${skills.map(([l, v]) => `${l} ${v}`).join(', ')}`}>
        {[0.25, 0.5, 0.75, 1].map((scale) => <polygon key={scale} className="pc-radar-grid" points={ring(scale)} />)}
        {skills.map((_, i) => { const [x, y] = pt(i, 1); return <line key={i} className="pc-radar-grid" x1={cx} y1={cy} x2={x} y2={y} />; })}
        <polygon className="pc-radar-score" points={score} />
        {skills.map(([label, v], i) => {
          const [x, y] = pt(i, 1.2);
          const [dx, dy] = pt(i, v / 100);
          const anchor = Math.abs(x - cx) < 8 ? 'middle' : x > cx ? 'start' : 'end';
          return (
            <g key={label}>
              <circle cx={dx} cy={dy} r="4" className="pc-radar-dot" />
              <text x={x} y={y + 4} textAnchor={anchor}>{label}</text>
            </g>
          );
        })}
      </svg>
      <ul className="pc-skill-list">
        {skills.map(([label, v]) => (
          <li key={label}><span>{label}</span><i style={{ '--v': `${v}%` } as CSSProperties} /><b>{v}</b></li>
        ))}
      </ul>
    </div>
  );
}

export function ShareCardButton({ data }: { data: CardData }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  return (
    <>
      <button
        className="gold"
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setNote('');
          haptic('confirm');
          const result = await sharePlayerCard(data);
          setNote(result === 'failed' ? 'Could not create the card image. Please try again.' : result === 'shared' ? 'Player card shared.' : 'Player card saved to your downloads.');
          haptic(result === 'failed' ? 'error' : 'success');
          setBusy(false);
        }}
      >{busy ? 'CREATING IMAGE…' : 'SHARE PLAYER CARD'}</button>
      {note && <p className="pc-note" role="status">{note}</p>}
    </>
  );
}
