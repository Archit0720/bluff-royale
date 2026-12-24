import { useEffect, useRef } from 'react';
import './backdrop.css';

type Glyph = { kind: 'suit' | 'card'; ch: string; x: number; y: number; size: number; depth: number; rot: number; vr: number; vx: number; vy: number; red: boolean; alpha: number };
type Spark = { x: number; y: number; r: number; vy: number; vx: number; phase: number; speed: number };

const SUITS = ['♠', '♥', '♣', '♦'];

function motionAllowed() {
  if (document.documentElement.dataset.motion === 'off') return false;
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Animated table backdrop: aurora glow (CSS), drifting suits/cards with
 * parallax and floating gold sparks (canvas). Pauses when the tab is hidden
 * and renders a single still frame when motion is off.
 */
export default function HomeBackdrop({ subtle = false }: { subtle?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return undefined;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let glyphs: Glyph[] = [];
    let sparks: Spark[] = [];
    let raf = 0;
    let last = 0;
    let px = 0;
    let py = 0;
    let tx = 0;
    let ty = 0;
    let scrollY = 0;
    let running = false;
    const rand = (a: number, b: number) => a + Math.random() * (b - a);

    const build = () => {
      const small = w < 640;
      dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const glyphCount = Math.round((small ? 10 : 22) * (subtle ? 0.6 : 1));
      const sparkCount = Math.round((small ? 16 : 38) * (subtle ? 0.6 : 1));
      glyphs = Array.from({ length: glyphCount }, (_, i) => {
        const depth = rand(0.25, 1);
        const card = i % 4 === 0;
        return {
          kind: card ? 'card' : 'suit',
          ch: SUITS[i % 4],
          x: rand(0, w), y: rand(0, h),
          size: (card ? rand(46, 84) : rand(22, 70)) * (0.6 + depth * 0.6),
          depth, rot: rand(-0.6, 0.6), vr: rand(-0.0004, 0.0004),
          vx: rand(-4, 4) * depth, vy: rand(-9, -3) * depth,
          red: i % 4 === 1 || i % 4 === 3,
          alpha: rand(0.05, 0.12) * (0.5 + depth),
        };
      });
      sparks = Array.from({ length: sparkCount }, () => ({
        x: rand(0, w), y: rand(0, h), r: rand(0.6, 2.2), vy: rand(-14, -4), vx: rand(-3, 3), phase: rand(0, 6.28), speed: rand(0.6, 1.8),
      }));
    };

    const resize = () => {
      w = window.innerWidth;
      h = window.innerHeight;
      build();
      draw(0, 0);
    };

    const roundRect = (x: number, y: number, cw: number, ch: number, r: number) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + cw, y, x + cw, y + ch, r);
      ctx.arcTo(x + cw, y + ch, x, y + ch, r);
      ctx.arcTo(x, y + ch, x, y, r);
      ctx.arcTo(x, y, x + cw, y, r);
      ctx.closePath();
    };

    function draw(dt: number, now: number) {
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx!.clearRect(0, 0, w, h);
      px += (tx - px) * 0.05;
      py += (ty - py) * 0.05;
      for (const g of glyphs) {
        g.x += g.vx * dt;
        g.y += g.vy * dt;
        g.rot += g.vr * dt * 1000;
        const margin = g.size * 1.5;
        if (g.y < -margin) { g.y = h + margin; g.x = rand(0, w); }
        if (g.x < -margin) g.x = w + margin;
        if (g.x > w + margin) g.x = -margin;
        const ox = px * 28 * g.depth;
        const oy = py * 22 * g.depth - scrollY * 0.12 * g.depth;
        ctx!.save();
        ctx!.translate(g.x + ox, g.y + oy);
        ctx!.rotate(g.rot);
        ctx!.globalAlpha = g.alpha;
        const colour = g.red ? '#d86a63' : '#e3b94f';
        if (g.kind === 'card') {
          const cw = g.size * 0.72;
          const chh = g.size;
          roundRect(-cw / 2, -chh / 2, cw, chh, 6);
          ctx!.strokeStyle = colour;
          ctx!.lineWidth = 1.4;
          ctx!.stroke();
          ctx!.fillStyle = colour;
          ctx!.globalAlpha = g.alpha * 0.5;
          ctx!.fill();
          ctx!.globalAlpha = g.alpha * 1.6;
          ctx!.font = `900 ${g.size * 0.42}px Georgia, serif`;
          ctx!.textAlign = 'center';
          ctx!.textBaseline = 'middle';
          ctx!.fillText(g.ch, 0, 0);
        } else {
          ctx!.fillStyle = colour;
          ctx!.font = `900 ${g.size}px Georgia, serif`;
          ctx!.textAlign = 'center';
          ctx!.textBaseline = 'middle';
          ctx!.fillText(g.ch, 0, 0);
        }
        ctx!.restore();
      }
      for (const s of sparks) {
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        if (s.y < -8) { s.y = h + 8; s.x = rand(0, w); }
        const tw = 0.4 + 0.6 * Math.abs(Math.sin(now * 0.001 * s.speed + s.phase));
        ctx!.globalAlpha = tw * 0.75;
        ctx!.fillStyle = '#f6dc8b';
        ctx!.shadowColor = '#e3b94f';
        ctx!.shadowBlur = 8;
        ctx!.beginPath();
        ctx!.arc(s.x + px * 14, s.y + py * 10, s.r, 0, Math.PI * 2);
        ctx!.fill();
      }
      ctx!.shadowBlur = 0;
      ctx!.globalAlpha = 1;
    }

    const frameGap = () => (w < 640 ? 1000 / 30 : 1000 / 45);
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < frameGap()) return;
      const dt = Math.min(0.06, (now - last) / 1000);
      last = now;
      draw(dt, now);
    };
    const start = () => {
      if (running || document.hidden || !motionAllowed()) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
    };
    const sync = () => {
      if (document.hidden || !motionAllowed()) {
        stop();
        if (!document.hidden) draw(0, 0);
      } else start();
    };
    const onPointer = (event: PointerEvent) => {
      tx = event.clientX / Math.max(1, w) - 0.5;
      ty = event.clientY / Math.max(1, h) - 0.5;
    };
    const onScroll = () => { scrollY = window.scrollY; };

    resize();
    sync();
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onPointer, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('visibilitychange', sync);
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    media.addEventListener?.('change', sync);
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-motion'] });
    return () => {
      stop();
      observer.disconnect();
      media.removeEventListener?.('change', sync);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointer);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [subtle]);

  return (
    <div className={subtle ? 'hb hb-subtle' : 'hb'} aria-hidden="true">
      <span className="hb-aurora hb-a1" />
      <span className="hb-aurora hb-a2" />
      <span className="hb-aurora hb-a3" />
      <canvas ref={canvasRef} />
      <span className="hb-vignette" />
    </div>
  );
}
