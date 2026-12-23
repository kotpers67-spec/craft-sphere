import React, { useEffect, useRef } from 'react';
import { useTheme } from '../context/ThemeContext';

interface Particle {
  kind: 'snow' | 'pixel';
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  gravity: number;
  color: string;
}

interface Snowflake {
  x: number;
  y: number;
  r: number;
  speedY: number;
  speedX: number;
  vx: number;
  vy: number;
  alpha: number;
}

const GARLAND_COLORS = ['#ef4444', '#fbbf24', '#38bdf8', '#22c55e'];
const MC_COLORS = ['#55ff55', '#3c8527', '#ffaa00', '#a3e635'];

function addSnowToPile(pile: Float32Array, col: number, amount: number, maxH: number, spread = 6) {
  const len = pile.length;
  for (let i = -spread; i <= spread; i++) {
    const target = col + i;
    if (target >= 0 && target < len) {
      const factor = Math.cos((i / spread) * (Math.PI / 2));
      pile[target] = Math.min(maxH, pile[target] + amount * factor * 0.3);
    }
  }
}

function cornerDropAt(i: number, len: number, rL: number, rR: number): number {
  if (rL > 1 && i < rL) {
    const dx = rL - i;
    return rL - Math.sqrt(Math.max(0, rL * rL - dx * dx));
  }
  if (rR > 1 && i > len - rR) {
    const dx = i - (len - rR);
    return rR - Math.sqrt(Math.max(0, rR * rR - dx * dx));
  }
  return 0;
}

export const PresetEffectsOverlay: React.FC = () => {
  const { preset, soundEnabled, animationDensity, ambientEnabled } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const burstRef = useRef<Particle[]>([]);
  const pileMapRef = useRef<WeakMap<HTMLElement, Float32Array>>(new WeakMap());
  const cooldownMapRef = useRef<WeakMap<HTMLElement, number>>(new WeakMap());

  useEffect(() => {
    const playClickSound = () => {
      if (!soundEnabled || preset === 'legacy') return;
      try {
        if (!audioCtxRef.current) {
          const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          if (AC) audioCtxRef.current = new AC();
        }
        const ctx = audioCtxRef.current;
        if (!ctx) return;
        if (ctx.state === 'suspended') {
          ctx.resume().catch(() => {});
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        if (preset === 'minecraft') {
          osc.type = 'square';
          osc.frequency.setValueAtTime(420, now);
          osc.frequency.exponentialRampToValueAtTime(190, now + 0.045);
          gain.gain.setValueAtTime(0.05, now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.055);
        } else if (preset === 'newyear') {
          osc.type = 'sine';
          osc.frequency.setValueAtTime(1320, now);
          osc.frequency.exponentialRampToValueAtTime(980, now + 0.08);
          gain.gain.setValueAtTime(0.03, now);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now);
          osc.stop(now + 0.09);
        }
      } catch {}
    };

    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest('button');
      if (!btn) return;

      playClickSound();
      if (animationDensity === 'off') return;

      if (preset === 'newyear') {
        cooldownMapRef.current.set(btn, performance.now() + 2600);
        const rect = btn.getBoundingClientRect();
        const pile = pileMapRef.current.get(btn);
        if (pile) {
          for (let i = 0; i < pile.length; i += 6) {
            if (pile[i] > 0.5) {
              burstRef.current.push({
                kind: 'snow',
                x: rect.left + i,
                y: rect.top - pile[i] * 0.5,
                vx: (Math.random() - 0.5) * 3.0,
                vy: -0.7 - Math.random() * 1.5,
                size: Math.min(4.2, 2 + pile[i] * 0.4),
                alpha: 0.95,
                gravity: 0.11,
                color: '#ffffff',
              });
            }
          }
          pile.fill(0);
        }
      } else if (preset === 'minecraft') {
        for (let i = 0; i < 8; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 1.1 + Math.random() * 2.3;
          burstRef.current.push({
            kind: 'pixel',
            x: e.clientX,
            y: e.clientY,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - 1.1,
            size: 3 + Math.floor(Math.random() * 3),
            alpha: 1,
            gravity: 0.14,
            color: MC_COLORS[i % MC_COLORS.length],
          });
        }
      }
    };

    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [preset, soundEnabled, animationDensity]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let bottomPile = new Float32Array(window.innerWidth);
    const mouse = { x: -1000, y: -1000, radius: 80 };

    const onMove = (e: MouseEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
    };
    const onLeave = () => {
      mouse.x = -1000;
      mouse.y = -1000;
    };
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bottomPile = new Float32Array(window.innerWidth);
    };

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseleave', onLeave);

    const flakes: Snowflake[] = [];
    const spawnFlake = (randomY: boolean): Snowflake => ({
      x: Math.random() * window.innerWidth,
      y: randomY ? Math.random() * window.innerHeight : -10,
      r: Math.random() * 2.2 + 1.4,
      speedY: Math.random() * 0.95 + 0.75,
      speedX: (Math.random() - 0.5) * 0.5,
      vx: 0,
      vy: 0,
      alpha: 0.55 + Math.random() * 0.4,
    });

    const getPile = (el: HTMLElement, width: number) => {
      const w = Math.max(1, Math.round(width));
      let p = pileMapRef.current.get(el);
      if (!p || p.length !== w) {
        p = new Float32Array(w);
        pileMapRef.current.set(el, p);
      }
      return p;
    };

    const radiiMap = new WeakMap<HTMLElement, { l: number; r: number }>();
    const getRadii = (el: HTMLElement) => {
      let r = radiiMap.get(el);
      if (!r) {
        const cs = getComputedStyle(el);
        r = {
          l: parseFloat(cs.borderTopLeftRadius) || 0,
          r: parseFloat(cs.borderTopRightRadius) || 0,
        };
        radiiMap.set(el, r);
      }
      return r;
    };

    const drawPile = (x0: number, baseY: number, pile: Float32Array, rL = 0, rR = 0) => {
      const len = pile.length;
      if (len < 2) return;
      let hasSnow = false;
      for (let i = 0; i < len; i++) {
        if (pile[i] > 0.25) {
          hasSnow = true;
          break;
        }
      }
      if (!hasSnow) return;

      ctx.fillStyle = 'rgba(241, 248, 255, 0.9)';
      let i = 0;
      while (i < len) {
        while (i < len && pile[i] <= 0.25) i++;
        if (i >= len) break;
        const start = i;
        while (i < len && pile[i] > 0.25) i++;
        const end = Math.min(len - 1, i);
        if (end - start < 2) continue;

        ctx.beginPath();
        ctx.moveTo(x0 + start, baseY + cornerDropAt(start, len, rL, rR));
        for (let k = start; k <= end; k += 2) {
          ctx.lineTo(x0 + k, baseY + cornerDropAt(k, len, rL, rR) - pile[k]);
        }
        ctx.lineTo(x0 + end, baseY + cornerDropAt(end, len, rL, rR));
        for (let k = end; k >= start; k -= 4) {
          ctx.lineTo(x0 + k, baseY + cornerDropAt(k, len, rL, rR) + 0.8);
        }
        ctx.closePath();
        ctx.fill();
      }
    };

    let rafId = 0;
    const frame = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      const snowActive = preset === 'newyear' && animationDensity !== 'off';
      if (snowActive) {
        const now = performance.now();
        const colliders: { el: HTMLElement; rect: DOMRect }[] = [];
        document.querySelectorAll('button').forEach((el) => {
          const rect = el.getBoundingClientRect();
          if (rect.width > 24 && rect.height > 16 && rect.bottom > 0 && rect.top < h) {
            colliders.push({ el, rect });
          }
        });

        for (let c = 0; c < colliders.length; c++) {
          const { el, rect } = colliders[c];
          const r = getRadii(el);
          drawPile(rect.left, rect.top + 1, getPile(el, rect.width), r.l, r.r);
        }
        drawPile(0, h, bottomPile);

        const targetCount = animationDensity === 'minimal' ? 60 : 140;
        while (flakes.length < targetCount) flakes.push(spawnFlake(true));
        if (flakes.length > targetCount) flakes.length = targetCount;

        for (let i = 0; i < flakes.length; i++) {
          const f = flakes[i];
          const dx = f.x - mouse.x;
          const dy = f.y - mouse.y;
          const dist = Math.hypot(dx, dy);
          if (dist < mouse.radius && dist > 0.1) {
            const force = (mouse.radius - dist) / mouse.radius;
            const angle = Math.atan2(dy, dx);
            f.vx += Math.cos(angle) * force * 1.5;
            f.vy += Math.sin(angle) * force * 1.5;
          }

          f.x += f.speedX + f.vx;
          f.y += f.speedY + f.vy;
          f.vx *= 0.92;
          f.vy *= 0.92;

          if (f.x < 0) f.x = w;
          if (f.x > w) f.x = 0;

          let landed = false;
          for (let c = 0; c < colliders.length; c++) {
            const { el, rect } = colliders[c];
            const cd = cooldownMapRef.current.get(el);
            if (cd && now < cd) continue;
            const r = getRadii(el);
            const padL = Math.max(4, Math.ceil(r.l * 0.8));
            const padR = Math.max(4, Math.ceil(r.r * 0.8));
            if (f.x >= rect.left + padL && f.x <= rect.right - padR) {
              const pile = getPile(el, rect.width);
              const col = Math.floor(f.x - rect.left);
              const drop = cornerDropAt(col, pile.length, r.l, r.r);
              const topY = rect.top + drop - (pile[col] || 0);
              if (f.y >= topY && f.y <= rect.top + drop + 6) {
                addSnowToPile(pile, col, f.r * 0.6, 6, 6);
                flakes[i] = spawnFlake(false);
                landed = true;
                break;
              }
            }
          }
          if (landed) continue;

          const bCol = Math.floor(f.x);
          if (bCol >= 0 && bCol < bottomPile.length) {
            const groundY = h - bottomPile[bCol];
            if (f.y >= groundY) {
              addSnowToPile(bottomPile, bCol, f.r * 0.55, 18, 7);
              flakes[i] = spawnFlake(false);
              continue;
            }
          }

          if (f.y > h + 8) flakes[i] = spawnFlake(false);

          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha})`;
          ctx.fill();
        }
      } else {
        flakes.length = 0;
      }

      const bursts = burstRef.current;
      for (let i = bursts.length - 1; i >= 0; i--) {
        const p = bursts[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += p.gravity;
        p.vx *= 0.985;
        p.alpha -= p.kind === 'pixel' ? 0.035 : 0.017;
        if (p.alpha <= 0.02 || p.y > h + 16) {
          bursts.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = p.alpha;
        if (p.kind === 'pixel') {
          ctx.fillStyle = p.color;
          ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size * 0.5, 0, Math.PI * 2);
          ctx.fillStyle = p.color;
          ctx.fill();
        }
        ctx.restore();
      }

      if (snowActive || bursts.length > 0) {
        rafId = requestAnimationFrame(frame);
      }
    };

    if (preset === 'newyear' || preset === 'minecraft') {
      rafId = requestAnimationFrame(frame);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseleave', onLeave);
    };
  }, [preset, animationDensity]);

  useEffect(() => {
    if (preset !== 'liquid' || animationDensity === 'off') return;
    const onPointerMove = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const card = target?.closest('.swiss-card, .swiss-panel') as HTMLElement | null;
      if (!card) return;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      card.style.setProperty('--my', `${e.clientY - rect.top}px`);
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => window.removeEventListener('pointermove', onPointerMove);
  }, [preset, animationDensity]);

  if (preset === 'legacy') return null;

  return (
    <>
      {preset === 'liquid' && ambientEnabled && (
        <div aria-hidden="true" className="lg-bg">
          <div className="lg-orb lg-orb-1" />
          <div className="lg-orb lg-orb-2" />
          <div className="lg-orb lg-orb-3" />
          <div className="lg-orb lg-orb-4" />
          <div className="lg-grid" />
        </div>
      )}

      {preset === 'swa' && ambientEnabled && (
        <div
          aria-hidden="true"
          className="fixed inset-0 pointer-events-none z-0"
          style={{
            background:
              'radial-gradient(640px circle at 22% 14%, var(--accent-soft), transparent 62%)',
            opacity: 0.7,
          }}
        />
      )}

      {preset === 'newyear' && (
        <div
          aria-hidden="true"
          className="fixed top-0 left-0 right-0 h-2.5 flex justify-around px-8 pointer-events-none z-50"
        >
          {Array.from({ length: 16 }).map((_, i) => {
            const color = GARLAND_COLORS[i % GARLAND_COLORS.length];
            return (
              <span
                key={i}
                style={{
                  width: 6,
                  height: 8,
                  borderRadius: '50% 50% 60% 60%',
                  background: color,
                  boxShadow: `0 0 8px ${color}`,
                  animation: 'swaGarlandTwinkle 1.8s ease-in-out infinite alternate',
                  animationDelay: `${(i % 5) * 0.25}s`,
                }}
              />
            );
          })}
        </div>
      )}

      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="fixed inset-0 w-full h-full pointer-events-none z-[60]"
      />
    </>
  );
};
