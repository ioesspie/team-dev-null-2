import { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  speed: number;
  radius: number;
  lane: number;
}

/**
 * Interactive 60fps HTML5 Canvas Crowd-Tide Field for the Hero Prologue.
 * Renders luminous flowing festival-crowd streams that shift from teal -> cyan -> coral
 * where waves converge, reacting softly to pointer proximity. Automatically pauses
 * when scrolled offscreen to save GPU/CPU cycles while using workspace apps below.
 */
export function HeroCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let rafId = 0;
    let isVisible = true;
    let time = 0;

    const pointer = { x: -9999, y: -9999, active: false };
    const particles: Particle[] = [];
    const PARTICLE_COUNT = 135;

    const initParticles = () => {
      particles.length = 0;
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const lane = (i % 5) / 4; // 0 .. 1 vertical stream band
        particles.push({
          x: Math.random() * width,
          y: height * (0.2 + lane * 0.6) + (Math.random() - 0.5) * 90,
          vx: 0,
          vy: 0,
          phase: Math.random() * Math.PI * 2,
          speed: 0.45 + Math.random() * 0.75,
          radius: 1.1 + Math.random() * 1.6,
          lane,
        });
      }
    };

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      width = parent.clientWidth || window.innerWidth;
      height = parent.clientHeight || window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (particles.length === 0) initParticles();
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.active = true;
    };

    const onPointerLeave = () => {
      pointer.active = false;
    };

    const io = new IntersectionObserver(
      (entries) => {
        isVisible = Boolean(entries[0]?.isIntersecting);
        if (isVisible && !rafId && !reduced) {
          rafId = window.requestAnimationFrame(draw);
        }
      },
      { threshold: 0.01 },
    );
    io.observe(canvas);

    resize();
    window.addEventListener('resize', resize, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerleave', onPointerLeave, { passive: true });

    const draw = () => {
      rafId = 0;
      if (!isVisible) return;

      time += 0.012;

      ctx.clearRect(0, 0, width, height);

      // Subtle perspective CAD contour waves in the background
      ctx.lineWidth = 1;
      for (let w = 0; w < 4; w++) {
        const baseY = height * (0.34 + w * 0.13);
        ctx.beginPath();
        const grad = ctx.createLinearGradient(0, baseY, width, baseY);
        grad.addColorStop(0, 'rgba(6, 182, 212, 0.0)');
        grad.addColorStop(0.28, 'rgba(6, 182, 212, 0.12)');
        grad.addColorStop(0.58, 'rgba(139, 92, 246, 0.10)');
        grad.addColorStop(0.82, 'rgba(249, 115, 22, 0.12)');
        grad.addColorStop(1, 'rgba(249, 115, 22, 0.0)');
        ctx.strokeStyle = grad;

        for (let x = 0; x <= width; x += 28) {
          const y =
            baseY +
            Math.sin(x * 0.0045 + time * (0.9 + w * 0.15) + w * 1.4) * 34 +
            Math.cos(x * 0.0022 - time * 0.6 + w) * 18;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      // Update & render flowing crowd particles
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];

        // Target wave stream Y
        const targetY =
          height * (0.26 + p.lane * 0.48) +
          Math.sin(p.x * 0.0045 + time * 0.95 + p.lane * 3.1) * 42 +
          Math.cos(p.x * 0.002 + time * 0.5 + p.phase) * 20;

        p.vx = p.vx * 0.9 + p.speed * 0.11;
        p.vy = p.vy * 0.88 + (targetY - p.y) * 0.006;

        // Soft pointer ripple deflection (crowd-avoidance feel!)
        if (pointer.active) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const distSq = dx * dx + dy * dy;
          const radius = 155;
          if (distSq < radius * radius && distSq > 1) {
            const dist = Math.sqrt(distSq);
            const force = (1 - dist / radius) * 0.9;
            p.vx += (dx / dist) * force;
            p.vy += (dy / dist) * force;
          }
        }

        p.x += p.vx;
        p.y += p.vy;

        if (p.x > width + 24) {
          p.x = -24;
          p.y = targetY;
        }
        if (p.x < -30) {
          p.x = width + 20;
        }

        // Thermal color based on horizontal journey + pointer proximity
        const normX = Math.max(0, Math.min(1, p.x / Math.max(1, width)));
        const heatBoost =
          pointer.active &&
          Math.hypot(p.x - pointer.x, p.y - pointer.y) < 160
            ? 0.45
            : 0;
        const heat = Math.min(1, normX * 0.85 + heatBoost);

        // Interpolate teal (#06B6D4) -> violet (#8B5CF6) -> coral (#F97316)
        let r: number;
        let g: number;
        let b: number;
        if (heat < 0.52) {
          const k = heat / 0.52;
          r = Math.round(6 + (56 - 6) * k);
          g = Math.round(182 + (189 - 182) * k);
          b = Math.round(212 + (248 - 212) * k);
        } else {
          const k = (heat - 0.52) / 0.48;
          r = Math.round(56 + (249 - 56) * k);
          g = Math.round(189 + (115 - 189) * k);
          b = Math.round(248 + (22 - 248) * k);
        }

        // Glow halo
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 3.1, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.10)`;
        ctx.fill();

        // Core agent dot
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.78)`;
        ctx.fill();
      }

      // Draw subtle proximity links near center/cursor to evoke spatial flow mesh
      ctx.lineWidth = 0.7;
      for (let i = 0; i < particles.length; i += 2) {
        const a = particles[i];
        for (let j = i + 1; j < Math.min(i + 10, particles.length); j++) {
          const b = particles[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < 78) {
            const alpha = (1 - d / 78) * 0.14;
            ctx.strokeStyle = `rgba(103, 232, 249, ${alpha.toFixed(3)})`;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
        }
      }

      if (!reduced) {
        rafId = window.requestAnimationFrame(draw);
      }
    };

    if (reduced) {
      draw();
    } else {
      rafId = window.requestAnimationFrame(draw);
    }

    return () => {
      io.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerleave', onPointerLeave);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full opacity-90"
    />
  );
}
