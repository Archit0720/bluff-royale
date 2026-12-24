/**
 * Player card data helpers + the 1080x1350 (4:5) PNG export used by the
 * profile page and the in-game player card modal.
 */

export type CardStats = Partial<Record<
  | 'games_played' | 'bluff_wins' | 'bluff_games' | 'teen_patti_games' | 'teen_patti_wins'
  | 'drawing_guess_games' | 'drawing_guess_wins' | 'seep_games' | 'seep_wins'
  | 'teen_patti_won' | 'teen_patti_lost' | 'teen_patti_net' | 'teen_patti_top_up_coins',
  number
>>;

export type CardData = {
  name: string;
  status: string;
  picture: string | null;
  level: number;
  title: string;
  winRate: number; // 0-100
  wins: number;
  games: number;
  memberSince: string | null; // YYYY-MM-DD
  city: string | null;
  favoriteGame: string | null;
  stats: CardStats | null;
};

export const GAME_LABELS: Record<string, string> = {
  bluff: 'Bluff Royale',
  teen_patti: 'Teen Patti',
  drawing_guess: 'Draw & Guess',
  seep: 'Seep',
};

const n = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

export function totalWins(stats: CardStats | null | undefined) {
  if (!stats) return 0;
  return n(stats.bluff_wins) + n(stats.teen_patti_wins) + n(stats.drawing_guess_wins) + n(stats.seep_wins);
}

export function totalGames(stats: CardStats | null | undefined) {
  if (!stats) return 0;
  const sum = n(stats.bluff_games) + n(stats.teen_patti_games) + n(stats.drawing_guess_games) + n(stats.seep_games);
  return Math.max(n(stats.games_played), sum);
}

export function levelFromStats(stats: CardStats | null | undefined) {
  return 1 + Math.floor((totalGames(stats) + 2 * totalWins(stats)) / 6);
}

export function titleForLevel(level: number) {
  if (level >= 16) return 'Table Legend';
  if (level >= 11) return 'Table Master';
  if (level >= 7) return 'High Roller';
  if (level >= 4) return 'Card Sharp';
  if (level >= 2) return 'Regular';
  return 'Fresh Dealer';
}

function favoriteFromStats(stats: CardStats | null | undefined) {
  if (!stats) return null;
  const entries: [string, number][] = [
    ['bluff', n(stats.bluff_games)],
    ['teen_patti', n(stats.teen_patti_games)],
    ['drawing_guess', n(stats.drawing_guess_games)],
    ['seep', n(stats.seep_games)],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][1] > 0 ? entries[0][0] : null;
}

/** Normalises either /auth/me/profile or /social/seat/profile into one shape. */
export function toCardData(raw: any): CardData {
  const stats: CardStats | null = raw?.stats || null;
  const games = totalGames(stats);
  const wins = totalWins(stats);
  let winRate = games > 0 ? Math.round((wins / games) * 100) : 0;
  if (games === 0 && typeof raw?.win_rate === 'number') {
    winRate = Math.round(raw.win_rate <= 1 ? raw.win_rate * 100 : raw.win_rate);
  }
  const level = typeof raw?.level === 'number' && raw.level > 0 ? Math.floor(raw.level) : levelFromStats(stats);
  return {
    name: String(raw?.username || raw?.display_name || 'Player'),
    status: String(raw?.status || ''),
    picture: raw?.picture || null,
    level,
    title: String(raw?.title || titleForLevel(level)),
    winRate: Math.max(0, Math.min(100, winRate)),
    wins,
    games,
    memberSince: raw?.member_since || null,
    city: raw?.city || null,
    favoriteGame: raw?.favorite_game || favoriteFromStats(stats),
    stats,
  };
}

export function formatMemberSince(value: string | null) {
  if (!value) return null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
}

export function gameLabel(key: string | null) {
  if (!key) return null;
  return GAME_LABELS[key] || key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/* ------------------------------------------------------------------ */
/* Canvas export                                                       */
/* ------------------------------------------------------------------ */

const W = 1080;
const H = 1350;
const GOLD = '#e3b94f';
const CREAM = '#f4ecd7';
const SERIF = 'Georgia, "Times New Roman", serif';
const SANS = 'Inter, "Segoe UI", Arial, sans-serif';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.referrerPolicy = 'no-referrer';
    const timer = window.setTimeout(() => resolve(null), 6000);
    image.onload = () => { window.clearTimeout(timer); resolve(image); };
    image.onerror = () => { window.clearTimeout(timer); resolve(null); };
    image.src = src;
  });
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Shrinks the font until the text fits, then falls back to an ellipsis. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, startSize: number, minSize: number, weight: string, family: string) {
  let size = startSize;
  ctx.font = `${weight} ${size}px ${family}`;
  while (size > minSize && ctx.measureText(text).width > maxWidth) {
    size -= 2;
    ctx.font = `${weight} ${size}px ${family}`;
  }
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth && ctx.measureText(out).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return out === text ? text : `${out.trimEnd()}…`;
}

function drawCard(ctx: CanvasRenderingContext2D, data: CardData, avatar: HTMLImageElement | null) {
  ctx.clearRect(0, 0, W, H);
  ctx.textBaseline = 'alphabetic';

  // felt background
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#1a4a31');
  bg.addColorStop(0.5, '#0a1710');
  bg.addColorStop(1, '#050805');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 330, 40, W / 2, 330, 620);
  glow.addColorStop(0, 'rgba(227,185,79,.28)');
  glow.addColorStop(1, 'rgba(227,185,79,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // subtle suit pattern
  ctx.save();
  ctx.globalAlpha = 0.045;
  ctx.fillStyle = CREAM;
  ctx.font = `900 54px ${SERIF}`;
  const suits = ['♠', '♥', '♣', '♦'];
  for (let row = 0, i = 0; row < 14; row += 1) {
    for (let col = 0; col < 9; col += 1, i += 1) {
      ctx.fillText(suits[(i + row) % 4], 30 + col * 126 + (row % 2) * 60, 70 + row * 100);
    }
  }
  ctx.restore();

  // gold frame
  const frame = ctx.createLinearGradient(0, 0, W, H);
  frame.addColorStop(0, '#f6dc8b');
  frame.addColorStop(0.5, '#b88a2a');
  frame.addColorStop(1, '#f1d072');
  ctx.strokeStyle = frame;
  ctx.lineWidth = 10;
  roundRectPath(ctx, 34, 34, W - 68, H - 68, 44);
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(227,185,79,.45)';
  roundRectPath(ctx, 58, 58, W - 116, H - 116, 32);
  ctx.stroke();

  // wordmark
  ctx.textAlign = 'center';
  ctx.fillStyle = GOLD;
  ctx.font = `900 40px ${SERIF}`;
  if ('letterSpacing' in ctx) (ctx as any).letterSpacing = '10px';
  ctx.fillText('PLAYADDA', W / 2, 140);
  if ('letterSpacing' in ctx) (ctx as any).letterSpacing = '0px';

  // avatar
  const ax = W / 2;
  const ay = 330;
  const ar = 130;
  ctx.save();
  ctx.shadowColor = 'rgba(227,185,79,.6)';
  ctx.shadowBlur = 40;
  ctx.fillStyle = '#0a1710';
  ctx.beginPath();
  ctx.arc(ax, ay, ar + 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.beginPath();
  ctx.arc(ax, ay, ar, 0, Math.PI * 2);
  ctx.clip();
  if (avatar) {
    const side = Math.min(avatar.naturalWidth, avatar.naturalHeight) || 1;
    ctx.drawImage(
      avatar,
      (avatar.naturalWidth - side) / 2, (avatar.naturalHeight - side) / 2, side, side,
      ax - ar, ay - ar, ar * 2, ar * 2,
    );
  } else {
    const mono = ctx.createLinearGradient(ax - ar, ay - ar, ax + ar, ay + ar);
    mono.addColorStop(0, '#2f7a52');
    mono.addColorStop(1, '#123522');
    ctx.fillStyle = mono;
    ctx.fillRect(ax - ar, ay - ar, ar * 2, ar * 2);
    ctx.fillStyle = '#f6dc8b';
    ctx.font = `900 150px ${SERIF}`;
    ctx.textAlign = 'center';
    ctx.fillText((data.name.trim()[0] || 'P').toUpperCase(), ax, ay + 52);
  }
  ctx.restore();
  ctx.strokeStyle = frame;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(ax, ay, ar + 8, 0, Math.PI * 2);
  ctx.stroke();

  // level badge
  const bx = ax + ar - 18;
  const by = ay + ar - 18;
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(bx, by, 48, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#0a1710';
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.fillStyle = '#161005';
  ctx.textAlign = 'center';
  ctx.font = `800 17px ${SANS}`;
  ctx.fillText('LVL', bx, by - 12);
  ctx.font = `900 38px ${SERIF}`;
  ctx.fillText(String(data.level), bx, by + 26);

  // name + title
  ctx.fillStyle = '#fff4d2';
  const nameText = fitText(ctx, data.name, 860, 84, 44, '900', SERIF);
  ctx.textAlign = 'center';
  ctx.fillText(nameText, W / 2, 540);
  ctx.fillStyle = GOLD;
  ctx.font = `800 32px ${SANS}`;
  if ('letterSpacing' in ctx) (ctx as any).letterSpacing = '6px';
  ctx.fillText(data.title.toUpperCase(), W / 2, 594);
  if ('letterSpacing' in ctx) (ctx as any).letterSpacing = '0px';
  const sub = [data.city, data.status].filter(Boolean).join(' · ');
  if (sub) {
    ctx.fillStyle = '#b9c7bd';
    ctx.font = `400 30px ${SANS}`;
    ctx.fillText(fitText(ctx, sub, 800, 30, 22, '400', SANS), W / 2, 640);
  }

  // win-rate ring
  const rx = 250;
  const ry = 820;
  const rr = 112;
  ctx.lineWidth = 22;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(244,236,215,.12)';
  ctx.beginPath();
  ctx.arc(rx, ry, rr, 0, Math.PI * 2);
  ctx.stroke();
  if (data.winRate > 0) {
    const ring = ctx.createLinearGradient(rx - rr, ry - rr, rx + rr, ry + rr);
    ring.addColorStop(0, '#f6dc8b');
    ring.addColorStop(1, '#c7962c');
    ctx.strokeStyle = ring;
    ctx.beginPath();
    ctx.arc(rx, ry, rr, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * data.winRate) / 100);
    ctx.stroke();
  }
  ctx.fillStyle = '#fff4d2';
  ctx.textAlign = 'center';
  ctx.font = `900 62px ${SERIF}`;
  ctx.fillText(`${data.winRate}%`, rx, ry + 14);
  ctx.fillStyle = '#9db0a3';
  ctx.font = `700 22px ${SANS}`;
  ctx.fillText('WIN RATE', rx, ry + 52);

  // headline facts to the right of the ring
  ctx.textAlign = 'left';
  const fx = 430;
  const facts: [string, string][] = [
    ['GAMES PLAYED', String(data.games)],
    ['TOTAL WINS', String(data.wins)],
    ['FAVOURITE', gameLabel(data.favoriteGame) || '—'],
  ];
  facts.forEach(([label, value], i) => {
    const y = 752 + i * 74;
    ctx.fillStyle = '#8fa397';
    ctx.font = `700 21px ${SANS}`;
    ctx.fillText(label, fx, y);
    ctx.fillStyle = CREAM;
    ctx.fillText(fitText(ctx, value, 320, 34, 22, '800', SANS), fx + 230, y);
  });

  // 4 game tiles
  const s = data.stats || {};
  const tiles: [string, number, number, string][] = [
    ['BLUFF', n(s.bluff_wins), n(s.bluff_games), '♠'],
    ['TEEN PATTI', n(s.teen_patti_wins), n(s.teen_patti_games), '♛'],
    ['DRAW & GUESS', n(s.drawing_guess_wins), n(s.drawing_guess_games), '✎'],
    ['SEEP', n(s.seep_wins), n(s.seep_games), '♦'],
  ];
  const tileW = 224;
  const gap = 16;
  const startX = (W - (tileW * 4 + gap * 3)) / 2;
  tiles.forEach(([label, wins, games, icon], i) => {
    const x = startX + i * (tileW + gap);
    const y = 960;
    const tg = ctx.createLinearGradient(x, y, x, y + 190);
    tg.addColorStop(0, 'rgba(244,236,215,.10)');
    tg.addColorStop(1, 'rgba(244,236,215,.03)');
    ctx.fillStyle = tg;
    roundRectPath(ctx, x, y, tileW, 190, 22);
    ctx.fill();
    ctx.strokeStyle = 'rgba(227,185,79,.4)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = GOLD;
    ctx.font = `900 34px ${SERIF}`;
    ctx.fillText(icon, x + tileW / 2, y + 52);
    ctx.fillStyle = '#fff4d2';
    ctx.font = `900 58px ${SERIF}`;
    ctx.fillText(String(wins), x + tileW / 2, y + 120);
    ctx.fillStyle = '#9db0a3';
    ctx.font = `700 18px ${SANS}`;
    ctx.fillText(fitText(ctx, label, tileW - 20, 19, 12, '800', SANS), x + tileW / 2, y + 152);
    ctx.fillStyle = '#74897b';
    ctx.font = `600 17px ${SANS}`;
    ctx.fillText(`${games} PLAYED`, x + tileW / 2, y + 177);
  });

  // footer
  const since = formatMemberSince(data.memberSince);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#b9c7bd';
  ctx.font = `600 26px ${SANS}`;
  ctx.fillText(since ? `MEMBER SINCE ${since.toUpperCase()}` : 'PLAYADDA MEMBER', W / 2, 1222);
  ctx.fillStyle = 'rgba(227,185,79,.8)';
  ctx.font = `italic 24px ${SERIF}`;
  ctx.fillText('Read the table. Sell the story. Catch the bluff.', W / 2, 1260);
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } catch {
      resolve(null); // tainted canvas
    }
  });
}

export async function renderPlayerCardPng(data: CardData): Promise<Blob | null> {
  try {
    await document.fonts?.ready;
  } catch { /* fonts API unavailable */ }
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const avatar = data.picture ? await loadImage(data.picture) : null;
  drawCard(ctx, data, avatar);
  let blob = await toBlob(canvas);
  if (!blob && avatar) {
    drawCard(ctx, data, null); // avatar tainted the canvas: monogram fallback
    blob = await toBlob(canvas);
  }
  return blob;
}

/** Shares the card as an image when the device allows it, otherwise downloads it. */
export async function sharePlayerCard(data: CardData): Promise<'shared' | 'downloaded' | 'failed'> {
  const blob = await renderPlayerCardPng(data);
  if (!blob) return 'failed';
  const file = new File([blob], 'playadda-player-card.png', { type: 'image/png' });
  const text = `${data.name} · Level ${data.level} ${data.title} · ${data.winRate}% win rate on PlayAdda`;
  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ title: 'My PlayAdda player card', text, files: [file] });
      return 'shared';
    } catch (cause) {
      if ((cause as DOMException)?.name === 'AbortError') return 'shared';
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'playadda-player-card.png';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  return 'downloaded';
}
