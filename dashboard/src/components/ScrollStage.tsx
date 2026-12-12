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

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - t, 3);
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
 * Adobe Photoshop-style 3D perspective stage for interactive workspace frames.
 * As the frame scrolls into the viewport, it smoothly tilts forward from 3D perspective
 * (rotateX + scale + translateY + luminous accent aura) and snaps crisp and flat when centered.
 */
export function ScrollStage({ children, accent = 'cyan', className = '' }: ScrollStageProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);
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
        }
      },
      { threshold: 0.14 },
    );
    io.observe(outer);

    const unsubscribe = subscribeScroll(() => {
      const el = outerRef.current;
      const frame = frameRef.current;
      const glow = glowRef.current;
      if (!el || !frame) return;

      const rect = el.getBoundingClientRect();
      const vh = window.innerHeight || 800;

      // Progress 0 when top of frame is near bottom of viewport -> 1 when top reaches 18% from top
      const rawEnter = (vh * 0.96 - rect.top) / (vh * 0.78);
      const enter = easeOutCubic(clamp01(rawEnter));

      // Subtle exit depth when scrolled far past the top
      const rawExit = (-rect.top - rect.height * 0.35) / (vh * 0.7);
      const exit = clamp01(rawExit);

      const rotateX = (1 - enter) * 11 - exit * 4;
      const scale = 0.92 + enter * 0.08 - exit * 0.035;
      const translateY = (1 - enter) * 56;
      const opacity = 0.35 + enter * 0.65 - exit * 0.25;

      // When settled flat in view, drop the 3D compositor layer completely so interactive
      // HTML5 canvases inside (Live Ops / Business Ads) pan & drag at native 60/120fps!
      if (enter >= 0.995 && exit <= 0.005) {
        frame.style.transform = 'none';
        frame.style.opacity = '1';
        frame.style.willChange = 'auto';
      } else {
        frame.style.willChange = 'transform';
        frame.style.transform = `perspective(1400px) translate3d(0, ${translateY.toFixed(1)}px, 0) rotateX(${rotateX.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        frame.style.opacity = `${clamp01(opacity).toFixed(3)}`;
      }

      if (glow) {
        // Glow peaks right as the frame locks into place
        const peak = Math.sin(enter * Math.PI * 0.85) * (1 - exit * 0.8);
        glow.style.opacity = `${clamp01(peak).toFixed(3)}`;
      }
    });

    return () => {
      io.disconnect();
      unsubscribe();
    };
  }, []);

  return (
    <div ref={outerRef} className={`relative ${className}`}>
      {/* Dynamic luminous aura behind frame (pure radial gradient -> zero blur GPU cost) */}
      <div
        ref={glowRef}
        className="pointer-events-none absolute -inset-10 rounded-3xl will-change-[opacity]"
        style={{
          background: `radial-gradient(60% 55% at 50% 45%, ${ACCENT_GLOW[accent]} 0%, transparent 72%)`,
          opacity: 0,
        }}
        aria-hidden="true"
      />

      <div
        ref={frameRef}
        data-revealed={revealed}
        className="tw-frame-sheen relative origin-top"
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
