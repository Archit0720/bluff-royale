import { useEffect, useId, useRef, useState } from 'react';
import { haptic } from './haptics';
import './adminlogs.css';

type Period = 'today' | 'week' | 'month' | 'year';
type Point = { key: string; label: string; value: number };

function niceMax(max: number) {
  const raw = Math.max(1, max) / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pow;
  return Math.max(4, step * 4);
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(320);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const update = () => setWidth(Math.max(240, Math.floor(el.clientWidth)));
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function toPoints(record: Record<string, number> | undefined): Point[] {
  return Object.entries(record || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => ({ key, label: key.length > 5 ? key.slice(5) : key, value: Number(value) || 0 }));
}

function Chart({ title, points, kind, empty }: { title: string; points: Point[]; kind: 'bar' | 'area'; empty: string }) {
  const [hostRef, hostWidth] = useWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);
  const gid = useId().replace(/:/g, '');
  const total = points.reduce((sum, p) => sum + p.value, 0);
  const max = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const mt = 14;
  const mb = 30;
  const ml = 34;
  const mr = 10;
  const height = hostWidth < 420 ? 190 : 230;
  const slot = kind === 'bar' ? 22 : 18;
  const width = Math.max(hostWidth, points.length * slot + ml + mr);
  const iw = width - ml - mr;
  const ih = height - mt - mb;
  const n = points.length;
  const x = (i: number) => (kind === 'bar' ? ml + (iw / n) * (i + 0.5) : ml + (n === 1 ? iw / 2 : (iw / (n - 1)) * i));
  const y = (v: number) => mt + ih - (v / max) * ih;
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 52))));
  const barW = n ? Math.max(4, Math.min(34, (iw / n) * 0.62)) : 0;
  const ticks = [0, 1, 2, 3, 4].map((f) => (max / 4) * f);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
  const area = n ? `${line}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z` : '';

  const pick = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * width;
    let best = 0;
    let bestD = Infinity;
    points.forEach((_, i) => {
      const d = Math.abs(x(i) - px);
      if (d < bestD) { bestD = d; best = i; }
    });
    if (best !== active) haptic('tick');
    setActive(best);
  };

  const tip = active !== null ? points[active] : null;
  const tipLeft = tip && active !== null ? Math.min(Math.max(x(active), 60), width - 60) : 0;

  return (
    <section className="al-card" aria-label={title}>
      <header><h3>{title}</h3><span>{total} total</span></header>
      {!n ? <p className="al-empty">{empty}</p> : (
        <div className="al-scroll" ref={hostRef}>
          <div className="al-plot" style={{ width }}>
            <svg
              viewBox={`0 0 ${width} ${height}`}
              width={width}
              height={height}
              role="img"
              aria-label={`${title}: ${points.map((p) => `${p.key} ${p.value}`).join(', ')}`}
              onPointerMove={pick}
              onPointerDown={pick}
              onPointerLeave={(event) => { if (event.pointerType === 'mouse') setActive(null); }}
            >
              <defs>
                <linearGradient id={`g${gid}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#f6dc8b" stopOpacity={kind === 'area' ? '.55' : '1'} />
                  <stop offset="1" stopColor="#c7962c" stopOpacity={kind === 'area' ? '.02' : '.75'} />
                </linearGradient>
              </defs>
              {ticks.map((t) => (
                <g key={t}>
                  <line className="al-grid" x1={ml} x2={width - mr} y1={y(t)} y2={y(t)} />
                  <text className="al-axis" x={ml - 6} y={y(t) + 4} textAnchor="end">{t}</text>
                </g>
              ))}
              {kind === 'bar' && points.map((p, i) => (
                <rect key={p.key} className={i === active ? 'al-bar on' : 'al-bar'} x={x(i) - barW / 2} y={y(p.value)} width={barW} height={Math.max(p.value ? 2 : 0, y(0) - y(p.value))} rx={Math.min(4, barW / 2)} fill={`url(#g${gid})`} />
              ))}
              {kind === 'area' && (
                <>
                  <path d={area} fill={`url(#g${gid})`} />
                  <path className="al-line" d={line} />
                  {points.map((p, i) => (n <= 40 || i === active) && <circle key={p.key} className={i === active ? 'al-dot on' : 'al-dot'} cx={x(i)} cy={y(p.value)} r={i === active ? 5 : 3} />)}
                </>
              )}
              {active !== null && <line className="al-cursor" x1={x(active)} x2={x(active)} y1={mt} y2={y(0)} />}
              {points.map((p, i) => i % every === 0 && (
                <text key={p.key} className="al-axis" x={x(i)} y={height - 10} textAnchor="middle">{p.label}</text>
              ))}
            </svg>
            {tip && (
              <div className="al-tip" style={{ left: tipLeft }} role="status">
                <b>{tip.value}</b>
                <span>{tip.key}</span>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

const PERIODS: Period[] = ['today', 'week', 'month', 'year'];

function fmt(ts?: number) {
  return ts ? new Date(ts * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

export default function AdminLogs({ data, period, onPeriod, error }: { data: any; period: Period; onPeriod: (p: Period) => void; error: string }) {
  const users: any[] = data?.registered_users || [];
  const kpis: [string, number, string][] = data ? [
    ['REGISTERED', users.length, period],
    ['DAU TODAY', data.dau_today || 0, 'unique users'],
    ['ACTIVE · 24H', data.active_24h || 0, 'unique users'],
    ['DAU AVG', data.dau_average || 0, period],
    ['TOTAL USERS', data.total_users || 0, 'accounts'],
  ] : [];
  return (
    <section className="logs-panel al-wrap">
      <span className="eyebrow">ADMIN · ACCOUNT LOGS</span>
      <h2>SIGNUPS &amp; ACTIVITY</h2>
      <div className="al-seg" role="tablist" aria-label="Log period">
        {PERIODS.map((p) => (
          <button key={p} type="button" role="tab" aria-selected={period === p} className={period === p ? 'on' : ''} onClick={() => { haptic('select'); onPeriod(p); }}>{p.toUpperCase()}</button>
        ))}
      </div>
      {!data && !error && <p className="al-empty" role="status">Loading logs…</p>}
      {data && (
        <>
          <div className="al-kpis">
            {kpis.map(([label, value, sub]) => (
              <article key={label}><small>{label}</small><b>{value}</b><span>{sub}</span></article>
            ))}
          </div>
          <div className="al-charts">
            <Chart title="NEW REGISTRATIONS" kind="bar" points={toPoints(data.registration_counts)} empty="No registrations in this period." />
            <Chart title="DAILY ACTIVE USERS" kind="area" points={toPoints(data.dau_by_day)} empty="No active-user activity in this period." />
          </div>
          <section className="al-card" aria-label="Registered users">
            <header><h3>USERS</h3><span>{users.length} shown</span></header>
            {users.length ? (
              <div className="al-table-wrap">
                <table className="al-table">
                  <thead><tr><th scope="col">USERNAME</th><th scope="col">EMAIL</th><th scope="col">REGISTERED</th><th scope="col">LAST SEEN</th><th scope="col">STATUS</th></tr></thead>
                  <tbody>
                    {users.map((user) => (
                      <tr key={user.id}>
                        <td data-label="Username">{user.username || '—'}</td>
                        <td data-label="Email">{user.email}</td>
                        <td data-label="Registered">{fmt(user.registered_at)}</td>
                        <td data-label="Last seen">{fmt(user.last_seen_at)}</td>
                        <td data-label="Status"><span className={user.banned ? 'log-banned' : 'log-active'}>{user.banned ? 'BANNED' : 'ACTIVE'}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="al-empty">No accounts registered in this period.</p>}
          </section>
        </>
      )}
      {error && <div className="err" role="alert">{error}</div>}
    </section>
  );
}
