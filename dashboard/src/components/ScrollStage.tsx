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
 * Glowing multi-act scroll progress beam fixed directly beneath the TopBar.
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
      className="fixed top-[52px] inset-x-0 h-[2px] z-50 pointer-events-none bg-white/[0.04]"
      aria-hidden="true"
    >
      <div
        ref={barRef}
        className="h-full w-full origin-left bg-gradient-to-r from-[#06B6D4] via-[#8B5CF6] via-[#10B981] to-[#F97316] shadow-[0_0_14px_rgba(6,182,212,0.85)] will-change-transform"
        style={{ transform: 'scaleX(0)' }}
      />
    </div>
  );
}

/**
 * Multi-layered volumetric ambient light field + subtle parallax blueprint grid
 * that shifts depth smoothly as the user travels through the 4 story acts.
 */
export function ParallaxBackdrop() {
  const cyanOrbRef = useRef<HTMLDivElement>(null);
  const violetOrbRef = useRef<HTMLDivElement>(null);
  const coralOrbRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    return subscribeScroll(() => {
      const y = window.scrollY;
      if (cyanOrbRef.current) {
        cyanOrbRef.current.style.transform = `translate3d(${Math.sin(y * 0.0014) * 65}px, ${-y * 0.11}px, 0)`;
      }
      if (violetOrbRef.current) {
        violetOrbRef.current.style.transform = `translate3d(${Math.cos(y * 0.0011) * 55}px, ${-y * 0.07}px, 0)`;
      }
      if (coralOrbRef.current) {
        coralOrbRef.current.style.transform = `translate3d(${Math.cos(y * 0.0012) * -65}px, ${-y * 0.09}px, 0)`;
      }
      if (gridRef.current) {
        gridRef.current.style.backgroundPosition = `0px ${-y * 0.16}px`;
      }
    });
  }, []);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      aria-hidden="true"
    >
      {/* Parallax subtle architectural blueprint grid */}
      <div
        ref={gridRef}
        className="absolute inset-0 opacity-[0.038]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.65) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.65) 1px, transparent 1px)',
          backgroundSize: '80px 80px',
        }}
      />

      {/* Volumetric Teal Orb */}
      <div
        ref={cyanOrbRef}
        className="absolute -top-48 left-[2%] w-[780px] h-[780px] rounded-full opacity-[0.15] will-change-transform"
        style={{
          background:
            'radial-gradient(circle, rgba(6,182,212,0.75) 0%, rgba(6,182,212,0.2) 35%, rgba(6,182,212,0) 70%)',
        }}
      />

      {/* Volumetric Violet Orb */}
      <div
        ref={violetOrbRef}
        className="absolute top-[28%] left-[32%] w-[680px] h-[680px] rounded-full opacity-[0.11] will-change-transform"
        style={{
          background:
            'radial-gradient(circle, rgba(139,92,246,0.72) 0%, rgba(139,92,246,0.18) 38%, rgba(139,92,246,0) 70%)',
        }}
      />

      {/* Volumetric Coral Orb */}
      <div
        ref={coralOrbRef}
        className="absolute top-[42%] right-[-4%] w-[740px] h-[740px] rounded-full opacity-[0.12] will-change-transform"
        style={{
          background:
            'radial-gradient(circle, rgba(249,115,22,0.75) 0%, rgba(249,115,22,0.2) 35%, rgba(249,115,22,0) 70%)',
        }}
      />
    </div>
  );
}

export type StageAccent = 'emerald' | 'orange' | 'cyan' | 'violet' | 'rose';

interface ScrollStageProps {
  children: React.ReactNode;
  accent?: StageAccent;
  className?: string;
}

const ACCENT_GLOW: Record<StageAccent, string> = {
  emerald: 'rgba(16, 185, 129, 0.24)',
  orange: 'rgba(249, 115, 22, 0.24)',
  cyan: 'rgba(6, 182, 212, 0.26)',
  violet: 'rgba(139, 92, 246, 0.26)',
  rose: 'rgba(244, 63, 94, 0.24)',
};

const ACCENT_RING: Record<StageAccent, string> = {
  emerald: 'from-emerald-400/35 via-white/[0.08] to-cyan-400/20',
  orange: 'from-orange-400/35 via-white/[0.08] to-amber-400/20',
  cyan: 'from-cyan-400/35 via-white/[0.08] to-sky-400/20',
  violet: 'from-violet-400/35 via-white/[0.08] to-cyan-400/20',
  rose: 'from-rose-400/35 via-white/[0.08] to-amber-400/20',
};

/**
 * Workspace stage wrapper with cinematic rise-and-unblur reveal, gradient hairline border,
 * specular light sheen sweep, and ambient volumetric aura. Settles to `transform: none`
 * so interactive HTML5 canvases stay 100% razor-sharp and hit-test accurately.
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
      { threshold: 0.06 },
    );
    io.observe(outer);

    return () => {
      io.disconnect();
    };
  }, []);

  return (
    <div ref={outerRef} className={`relative ${className}`}>
      {/* Volumetric ambient aura behind workspace */}
      <div
        className="pointer-events-none absolute -inset-10 rounded-3xl transition-opacity duration-1000"
        style={{
          background: `radial-gradient(60% 55% at 50% 45%, ${ACCENT_GLOW[accent]} 0%, transparent 72%)`,
          opacity: revealed ? 0.6 : 0,
        }}
        aria-hidden="true"
      />

      <div
        data-revealed={revealed}
        className={`tw-stage-shell p-[1px] rounded-[18px] bg-gradient-to-br ${ACCENT_RING[accent]} shadow-[0_24px_80px_-20px_rgba(0,0,0,0.85)]`}
      >
        <div
          data-revealed={revealed}
          className="tw-frame-sheen relative rounded-[17px] bg-[#101014]"
        >
          {children}
        </div>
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
