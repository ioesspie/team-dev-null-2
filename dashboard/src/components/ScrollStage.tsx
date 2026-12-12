import { useEffect, useRef, useState } from 'react';

/**
 * Shared 60fps scroll listener registry so all scroll-driven stages, parallax orbs,
 * and the top progress beam update inside a single requestAnimationFrame tick with
 * ZERO React re-renders during scroll.
 */
type ScrollSubscriber = () => void;
const subscribers = new Set<ScrollSubscriber>();
let rafId: number | null = null;
let listenerAttached = false;

function flushScrollSubscribers() {
  rafId = null;
  subscribers.forEach((fn) => fn());
}

function scheduleFlush() {
  if (rafId !== null) return;
  rafId = window.requestAnimationFrame(flushScrollSubscribers);
}

function subscribeScroll(fn: ScrollSubscriber) {
  subscribers.add(fn);
  if (!listenerAttached && typeof window !== 'undefined') {
    listenerAttached = true;
    window.addEventListener('scroll', scheduleFlush, { passive: true });
    window.addEventListener('resize', scheduleFlush, { passive: true });
  }
  // Initial sync
  scheduleFlush();

  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0 && listenerAttached) {
      listenerAttached = false;
      window.removeEventListener('scroll', scheduleFlush);
      window.removeEventListener('resize', scheduleFlush);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    }
  };
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

/**
 * Glowing teal-to-coral scroll progress beam fixed directly beneath the 44px TopBar.
 */
export function ScrollProgressBeam() {
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return subscribeScroll(() => {
      const el = barRef.current;
      if (!el) return;
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const progress = clamp01(window.scrollY / maxScroll);
      el.style.transform = `scaleX(${progress})`;
    });
  }, []);

  return (
    <div
      className="fixed top-[43px] inset-x-0 h-[2px] z-50 pointer-events-none bg-white/[0.04]"
      aria-hidden="true"
    >
      <div
        ref={barRef}
        className="h-full w-full origin-left bg-gradient-to-r from-[#06B6D4] via-[#38BDF8] to-[#F97316] shadow-[0_0_12px_rgba(6,182,212,0.8)] will-change-transform"
        style={{ transform: 'scaleX(0)' }}
      />
    </div>
  );
}

/**
 * Multi-layered Photoshop-style ambient volumetric light field + subtle parallax grid
 * that shifts depth smoothly as the user scrolls through sections.
 */
export function ParallaxBackdrop() {
  const cyanOrbRef = useRef<HTMLDivElement>(null);
  const coralOrbRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    return subscribeScroll(() => {
      const y = window.scrollY;
      if (cyanOrbRef.current) {
        cyanOrbRef.current.style.transform = `translate3d(${Math.sin(y * 0.0014) * 55}px, ${-y * 0.12}px, 0)`;
      }
      if (coralOrbRef.current) {
        coralOrbRef.current.style.transform = `translate3d(${Math.cos(y * 0.0012) * -60}px, ${-y * 0.08}px, 0)`;
      }
      if (gridRef.current) {
        gridRef.current.style.backgroundPosition = `0px ${-y * 0.18}px`;
      }
    });
  }, []);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      aria-hidden="true"
    >
      {/* Parallax subtle CAD blueprint grid */}
      <div
        ref={gridRef}
        className="absolute inset-0 opacity-[0.045]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.6) 1px, transparent 1px)',
          backgroundSize: '72px 72px',
        }}
      />

      {/* Volumetric Teal Orb (pure radial gradient -> zero real-time Gaussian blur GPU cost) */}
      <div
        ref={cyanOrbRef}
        className="absolute -top-48 left-[4%] w-[760px] h-[760px] rounded-full opacity-[0.16] will-change-transform"
        style={{
          background:
            'radial-gradient(circle, rgba(6,182,212,0.75) 0%, rgba(6,182,212,0.22) 35%, rgba(6,182,212,0) 70%)',
        }}
      />

      {/* Volumetric Coral Orb */}
      <div
        ref={coralOrbRef}
        className="absolute top-[34%] right-[0%] w-[720px] h-[720px] rounded-full opacity-[0.13] will-change-transform"
        style={{
          background:
            'radial-gradient(circle, rgba(249,115,22,0.75) 0%, rgba(249,115,22,0.2) 35%, rgba(249,115,22,0) 70%)',
        }}
      />
    </div>
  );
}

interface ScrollStageProps {
  children: React.ReactNode;
  accent?: 'emerald' | 'orange' | 'cyan';
  className?: string;
}

const ACCENT_GLOW: Record<'emerald' | 'orange' | 'cyan', string> = {
  emerald: 'rgba(16, 185, 129, 0.24)',
  orange: 'rgba(249, 115, 22, 0.24)',
  cyan: 'rgba(6, 182, 212, 0.26)',
};

/**
 * Workspace stage wrapper with a clean one-time reveal and ambient accent glow.
 * Stays completely flat (no scroll-linked 3D perspective tilting or compositor layer thrashing)
 * so scrolling over interactive HTML5 canvas grids remains rock-solid and glitch-free.
 */
export function ScrollStage({ children, accent = 'cyan', className = '' }: ScrollStageProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setRevealed(true);
      return;
    }

    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setRevealed(true);
          io.disconnect();
        }
      },
      { threshold: 0.08 },
    );
    io.observe(outer);

    return () => {
      io.disconnect();
    };
  }, []);

  return (
    <div ref={outerRef} className={`relative ${className}`}>
      {/* Subtle ambient accent aura behind frame */}
      <div
        className="pointer-events-none absolute -inset-10 rounded-3xl transition-opacity duration-700"
        style={{
          background: `radial-gradient(60% 55% at 50% 45%, ${ACCENT_GLOW[accent]} 0%, transparent 72%)`,
          opacity: revealed ? 0.55 : 0,
        }}
        aria-hidden="true"
      />

      <div
        data-revealed={revealed}
        className="tw-frame-sheen relative transition-opacity duration-500 ease-out"
        style={{ opacity: revealed ? 1 : 0.25 }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Editorial section header that unveils with blur-to-sharp upward kinetic motion.
 */
export function RevealHeader({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setRevealed(true);
          io.disconnect();
        }
      },
      { threshold: 0.15, rootMargin: '0px 0px -40px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} data-revealed={revealed} className={`tw-reveal-header ${className}`}>
      {children}
    </div>
  );
}
