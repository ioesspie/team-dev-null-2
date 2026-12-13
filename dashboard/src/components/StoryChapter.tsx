import { useEffect, useRef, useState } from 'react';
import type { AppView } from '../types/contracts';

export type ChapterKind = 'why' | 'design' | 'vision' | 'protect' | 'insights';

const CHAPTER_ACCENT: Record<
  ChapterKind,
  {
    badge: string;
    line: string;
    glow: string;
    dot: string;
    num: string;
  }
> = {
  why: {
    badge: 'text-rose-300 border-rose-500/30 bg-rose-500/10',
    line: 'from-rose-400/0 via-rose-400/70 to-rose-400/0',
    glow: 'rgba(244, 63, 94, 0.25)',
    dot: 'bg-rose-400',
    num: 'text-rose-400/[0.07]',
  },
  design: {
    badge: 'text-cyan-400 border-cyan-500/30 bg-cyan-500/10',
    line: 'from-cyan-400/0 via-cyan-400/70 to-cyan-400/0',
    glow: 'rgba(6, 182, 212, 0.25)',
    dot: 'bg-cyan-400',
    num: 'text-cyan-400/[0.07]',
  },
  vision: {
    badge: 'text-violet-300 border-violet-500/30 bg-violet-500/10',
    line: 'from-violet-400/0 via-violet-400/70 to-violet-400/0',
    glow: 'rgba(139, 92, 246, 0.25)',
    dot: 'bg-violet-400',
    num: 'text-violet-400/[0.07]',
  },
  protect: {
    badge: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10',
    line: 'from-emerald-400/0 via-emerald-400/70 to-emerald-400/0',
    glow: 'rgba(16, 185, 129, 0.25)',
    dot: 'bg-emerald-400',
    num: 'text-emerald-400/[0.07]',
  },
  insights: {
    badge: 'text-orange-300 border-orange-500/30 bg-orange-500/10',
    line: 'from-orange-400/0 via-orange-400/70 to-orange-400/0',
    glow: 'rgba(249, 115, 22, 0.25)',
    dot: 'bg-orange-400',
    num: 'text-orange-400/[0.07]',
  },
};

/**
 * Animated chapter motion graphic tailored to each act of the Tidewatch story.
 * Triggered cleanly via parent `data-revealed="true"`.
 */
function ChapterMotionVisual({ kind }: { kind: ChapterKind }) {
  if (kind === 'why') {
    // Act 00: Pressure wave turning from critical surge into calm controlled flow
    return (
      <svg
        viewBox="0 0 320 130"
        className="w-full max-w-[320px] h-[116px] shrink-0 overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="whySurge" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#F43F5E" stopOpacity="0.65" />
            <stop offset="60%" stopColor="#F43F5E" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#F43F5E" stopOpacity="0" />
          </radialGradient>
        </defs>
        <line x1="20" y1="65" x2="300" y2="65" stroke="rgba(255,255,255,0.08)" strokeWidth="1" strokeDasharray="4 4" />
        <circle cx="96" cy="65" r="40" fill="url(#whySurge)" className="animate-critical-pulse" />
        <circle cx="96" cy="65" r="18" fill="none" stroke="#FB7185" strokeWidth="1.2" className="tw-radar-ring" />
        <path
          d="M 28 65 L 62 65 L 74 36 L 88 94 L 102 26 L 116 86 L 128 65 L 292 65"
          fill="none"
          stroke="#FB7185"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="tw-draw-line"
          style={{ ['--path-len' as string]: 420 }}
        />
        <path
          d="M 164 65 Q 204 42, 240 65 T 296 65"
          fill="none"
          stroke="#34D399"
          strokeWidth="2.2"
          strokeLinecap="round"
          className="tw-draw-line"
          style={{ ['--path-len' as string]: 200, ['--draw-delay' as string]: '0.35s' }}
        />
        <text x="96" y="114" textAnchor="middle" fill="#FDA4AF" fontSize="7.5" fontFamily="JetBrains Mono">
          UNMONITORED SURGE
        </text>
        <text x="234" y="114" textAnchor="middle" fill="#6EE7B7" fontSize="7.5" fontFamily="JetBrains Mono">
          EARLY INTERVENTION
        </text>
      </svg>
    );
  }

  if (kind === 'design') {
    // Act 01: Self-drawing CAD blueprint with stage arc, fences & flowing cyan crowd dots
    return (
      <svg
        viewBox="0 0 320 130"
        className="w-full max-w-[320px] h-[116px] shrink-0 overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="cadStroke" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#22D3EE" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.4" />
          </linearGradient>
        </defs>

        {/* Blueprint grid ticks */}
        <g stroke="rgba(255,255,255,0.06)" strokeWidth="1">
          <line x1="20" y1="25" x2="300" y2="25" />
          <line x1="20" y1="65" x2="300" y2="65" />
          <line x1="20" y1="105" x2="300" y2="105" />
          <line x1="80" y1="12" x2="80" y2="118" />
          <line x1="160" y1="12" x2="160" y2="118" />
          <line x1="240" y1="12" x2="240" y2="118" />
        </g>

        {/* Venue perimeter drawing itself */}
        <path
          d="M 28 24 L 288 24 L 296 106 L 20 106 Z"
          fill="rgba(6,182,212,0.04)"
          stroke="url(#cadStroke)"
          strokeWidth="1.5"
          className="tw-draw-line"
          style={{ ['--path-len' as string]: 760, ['--draw-delay' as string]: '0.05s' }}
        />

        {/* Main stage block + acoustic arc */}
        <rect
          x="114"
          y="26"
          width="92"
          height="18"
          rx="3"
          fill="rgba(34,211,238,0.16)"
          stroke="#22D3EE"
          strokeWidth="1.3"
          className="tw-draw-line"
          style={{ ['--path-len' as string]: 240, ['--draw-delay' as string]: '0.35s' }}
        />
        <path
          d="M 102 52 Q 160 76 218 52"
          fill="none"
          stroke="#67E8F9"
          strokeWidth="1.2"
          strokeDasharray="4 4"
          className="animate-route-flow"
        />

        {/* Fence funnel barriers */}
        <path
          d="M 46 98 L 116 74 M 274 98 L 204 74"
          fill="none"
          stroke="#F4F4F5"
          strokeWidth="1.8"
          strokeLinecap="round"
          className="tw-draw-line"
          style={{ ['--path-len' as string]: 220, ['--draw-delay' as string]: '0.55s' }}
        />

        {/* Flowing crowd path + animated nodes */}
        <path
          id="cadFlowPath"
          d="M 42 102 C 95 92, 128 84, 160 66 C 192 84, 225 92, 278 102"
          fill="none"
          stroke="rgba(34,211,238,0.28)"
          strokeWidth="1.2"
        />
        <circle r="3" fill="#22D3EE">
          <animateMotion dur="3.4s" repeatCount="indefinite" path="M 42 102 C 95 92, 128 84, 160 62" />
        </circle>
        <circle r="2.5" fill="#38BDF8">
          <animateMotion dur="3.4s" begin="1.1s" repeatCount="indefinite" path="M 278 102 C 225 92, 192 84, 160 62" />
        </circle>
        <circle r="2.2" fill="#A5F3FC">
          <animateMotion dur="2.9s" begin="0.5s" repeatCount="indefinite" path="M 160 108 L 160 58" />
        </circle>

        {/* CAD Corner Anchor Nodes */}
        {[
          [28, 24],
          [288, 24],
          [296, 106],
          [20, 106],
        ].map(([cx, cy], i) => (
          <circle
            key={i}
            cx={cx}
            cy={cy}
            r="3"
            fill="#09090B"
            stroke="#22D3EE"
            strokeWidth="1.5"
          />
        ))}
        <text x="160" y="38" textAnchor="middle" fill="#CFFAFE" fontSize="7.5" fontFamily="JetBrains Mono">
          MAIN STAGE · 120m
        </text>
      </svg>
    );
  }

  if (kind === 'vision') {
    // Act 02: Drone optical scanner turning aerial crowd into glowing density heatmap
    return (
      <svg
        viewBox="0 0 320 130"
        className="w-full max-w-[320px] h-[116px] shrink-0 overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="visionHot1" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FACC15" stopOpacity="0.85" />
            <stop offset="45%" stopColor="#F97316" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#7C3AED" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="visionHot2" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#F97316" stopOpacity="0.7" />
            <stop offset="60%" stopColor="#8B5CF6" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#8B5CF6" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="visionBeam" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#8B5CF6" stopOpacity="0" />
            <stop offset="50%" stopColor="#A78BFA" stopOpacity="0.9" />
            <stop offset="100%" stopColor="#22D3EE" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Camera viewfinder brackets */}
        <path
          d="M 24 34 L 24 18 L 42 18 M 296 34 L 296 18 L 278 18 M 24 96 L 24 112 L 42 112 M 296 96 L 296 112 L 278 112"
          fill="none"
          stroke="#A78BFA"
          strokeWidth="1.6"
          strokeLinecap="round"
          className="tw-draw-line"
          style={{ ['--path-len' as string]: 260 }}
        />

        {/* Thermal density clouds */}
        <circle cx="118" cy="66" r="40" fill="url(#visionHot1)" className="animate-critical-pulse" />
        <circle cx="212" cy="64" r="32" fill="url(#visionHot2)" />

        {/* Rotating optical reticle */}
        <g className="tw-radar-spin">
          <circle
            cx="118"
            cy="66"
            r="26"
            fill="none"
            stroke="rgba(167,139,250,0.45)"
            strokeWidth="1"
            strokeDasharray="6 6"
          />
        </g>
        <circle cx="118" cy="66" r="16" fill="none" stroke="#C4B5FD" strokeWidth="1" className="tw-radar-ring" />

        {/* Sweeping laser scanline */}
        <line x1="30" y1="22" x2="290" y2="22" stroke="url(#visionBeam)" strokeWidth="2">
          <animate attributeName="y1" values="22;108;22" dur="3.6s" repeatCount="indefinite" />
          <animate attributeName="y2" values="22;108;22" dur="3.6s" repeatCount="indefinite" />
        </line>

        {/* Detected head cluster markers */}
        {[
          [110, 62],
          [124, 58],
          [118, 72],
          [130, 68],
          [206, 62],
          [218, 68],
        ].map(([cx, cy], i) => (
          <circle key={i} cx={cx} cy={cy} r="2.1" fill="#FEF08A" />
        ))}

        <text x="284" y="34" textAnchor="end" fill="#DDD6FE" fontSize="8" fontFamily="JetBrains Mono">
          ONNX · DENSITY MAP
        </text>
      </svg>
    );
  }

  if (kind === 'protect') {
    // Act 03: Pulsing crush zone + glowing emerald A* ambulance route curving around it
    return (
      <svg
        viewBox="0 0 320 130"
        className="w-full max-w-[320px] h-[116px] shrink-0 overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="crushZone" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#EF4444" stopOpacity="0.65" />
            <stop offset="55%" stopColor="#DC2626" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#DC2626" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Blocked direct path (faint red dashed) */}
        <path
          d="M 38 92 L 268 42"
          fill="none"
          stroke="rgba(239,68,68,0.3)"
          strokeWidth="1.4"
          strokeDasharray="4 4"
        />

        {/* Dangerous crush hotspot */}
        <circle cx="158" cy="68" r="38" fill="url(#crushZone)" className="animate-critical-pulse" />
        <circle cx="158" cy="68" r="15" fill="none" stroke="#EF4444" strokeWidth="1.2" strokeDasharray="3 3" />
        <text x="158" y="71" textAnchor="middle" fill="#FCA5A5" fontSize="7.5" fontFamily="JetBrains Mono">
          5.4 p/m²
        </text>

        {/* Safe A* route smoothly curving AROUND the crush zone */}
        <path
          d="M 38 92 C 74 36, 134 16, 194 24 C 232 29, 254 34, 274 42"
          fill="none"
          stroke="#10B981"
          strokeWidth="2.6"
          strokeLinecap="round"
          className="tw-draw-line"
          style={{ ['--path-len' as string]: 340, ['--draw-delay' as string]: '0.2s' }}
        />
        <path
          d="M 38 92 C 74 36, 134 16, 194 24 C 232 29, 254 34, 274 42"
          fill="none"
          stroke="#A7F3D0"
          strokeWidth="1.4"
          strokeDasharray="6 10"
          className="animate-route-flow"
        />

        {/* Moving Ambulance Beacon */}
        <circle r="4" fill="#34D399">
          <animateMotion
            dur="3.2s"
            repeatCount="indefinite"
            path="M 38 92 C 74 36, 134 16, 194 24 C 232 29, 254 34, 274 42"
          />
        </circle>

        {/* Origin Gate & Target Incident Pins */}
        <circle cx="38" cy="92" r="5" fill="#09090B" stroke="#10B981" strokeWidth="2" />
        <circle cx="274" cy="42" r="5" fill="#EF4444" stroke="#FFFFFF" strokeWidth="1.5" />
        <circle cx="274" cy="42" r="11" fill="none" stroke="#EF4444" strokeWidth="1.2" className="tw-radar-ring" />

        <text x="38" y="110" textAnchor="middle" fill="#6EE7B7" fontSize="7.5" fontFamily="JetBrains Mono">
          GATE A
        </text>
        <text x="274" y="62" textAnchor="middle" fill="#FCA5A5" fontSize="7.5" fontFamily="JetBrains Mono">
          INCIDENT
        </text>
      </svg>
    );
  }

  // Act 04: Foot-traffic wave turning into rising commercial valuation bars
  const bars = [
    { x: 38, h: 36, c: '#06B6D4', delay: '0.1s' },
    { x: 74, h: 52, c: '#38BDF8', delay: '0.18s' },
    { x: 110, h: 78, c: '#F59E0B', delay: '0.26s' },
    { x: 146, h: 92, c: '#F97316', delay: '0.34s' },
    { x: 182, h: 66, c: '#FB923C', delay: '0.42s' },
    { x: 218, h: 82, c: '#F97316', delay: '0.5s' },
    { x: 254, h: 48, c: '#38BDF8', delay: '0.58s' },
  ];

  return (
    <svg
      viewBox="0 0 320 130"
      className="w-full max-w-[320px] h-[116px] shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <line x1="24" y1="108" x2="296" y2="108" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
      {bars.map((b, i) => (
        <rect
          key={i}
          x={b.x}
          y={108 - b.h}
          width="22"
          height={b.h}
          rx="4"
          fill={b.c}
          fillOpacity="0.8"
          className="tw-rise-bar"
          style={{
            transformBox: 'fill-box',
            ['--bar-delay' as string]: b.delay,
          }}
        />
      ))}
      <path
        d="M 49 64 Q 100 32, 157 18 T 265 54"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="1.6"
        strokeLinecap="round"
        className="tw-draw-line"
        style={{ ['--path-len' as string]: 300, ['--draw-delay' as string]: '0.45s' }}
      />
      <circle cx="157" cy="18" r="3.5" fill="#FB923C" stroke="#FFFFFF" strokeWidth="1.5" />
      <text x="172" y="19" fill="#FED7AA" fontSize="8" fontFamily="JetBrains Mono">
        3.4× PRIME
      </text>
    </svg>
  );
}

interface StoryChapterHeaderProps {
  step: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  kind: ChapterKind;
}

/**
 * Narrative Chapter Intro with glowing vertical story spine, parallax numeral,
 * editorial typography, and bespoke animated chapter visual.
 */
export function StoryChapterHeader({
  step,
  eyebrow,
  title,
  subtitle,
  kind,
}: StoryChapterHeaderProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState(false);
  const accent = CHAPTER_ACCENT[kind];

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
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
      { threshold: 0.14, rootMargin: '0px 0px -40px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} data-revealed={revealed} className="relative pt-10 pb-8">
      {/* Glowing Vertical Narrative Spine */}
      <div
        className="mx-auto mb-8 flex flex-col items-center pointer-events-none select-none"
        aria-hidden="true"
      >
        <div className="relative w-px h-16 bg-white/[0.08] overflow-hidden">
          <div
            className={`tw-spine-pulse absolute inset-x-0 top-0 h-6 bg-gradient-to-b ${accent.line}`}
          />
        </div>
        <div className="mt-1 flex items-center justify-center w-6 h-6 rounded-full border border-white/[0.12] bg-[#121216]">
          <span className={`w-2 h-2 rounded-full ${accent.dot} shadow-[0_0_10px_currentColor]`} />
        </div>
      </div>

      {/* Main Chapter Banner */}
      <div className="tw-reveal-header relative flex flex-col lg:flex-row lg:items-end justify-between gap-6" data-revealed={revealed}>
        {/* Giant Subtle Chapter Numeral Watermark */}
        <span
          aria-hidden="true"
          className={`pointer-events-none select-none hidden sm:block absolute -top-10 -left-3 font-mono font-bold text-[96px] leading-none tracking-tighter ${accent.num}`}
        >
          {step}
        </span>

        <div className="relative z-10 max-w-2xl space-y-3">
          <div className="inline-flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-mono uppercase tracking-[0.2em] ${accent.badge}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${accent.dot}`} />
              Act {step} · {eyebrow}
            </span>
          </div>

          <h2 className="text-3xl sm:text-4xl font-semibold tracking-tight text-white leading-[1.12]">
            {title}
          </h2>

          <p className="text-sm sm:text-[15px] text-zinc-400 leading-relaxed max-w-xl">
            {subtitle}
          </p>
        </div>

        {/* Bespoke Animated Story Graphic */}
        <div className="relative z-10 flex items-center justify-start lg:justify-end">
          <div className="rounded-2xl bg-[#121216]/75 backdrop-blur-md border border-white/[0.07] px-4 py-2.5 shadow-xl">
            <ChapterMotionVisual kind={kind} />
          </div>
        </div>
      </div>
    </div>
  );
}

const RAIL_STEPS: { id: AppView; num: string; label: string; dot: string }[] = [
  { id: 'home', num: '—', label: 'Start', dot: 'bg-white' },
  { id: 'why-us', num: '00', label: 'Why Us', dot: 'bg-rose-400' },
  { id: 'simulator', num: '01', label: 'Design', dot: 'bg-cyan-400' },
  { id: 'model-proof', num: '02', label: 'Vision', dot: 'bg-violet-400' },
  { id: 'live-ops', num: '03', label: 'Live Ops', dot: 'bg-emerald-400' },
  { id: 'business-ads', num: '04', label: 'Insights', dot: 'bg-orange-400' },
  { id: 'download', num: '05', label: 'Download', dot: 'bg-cyan-300' },
];

/**
 * Minimal floating right-edge chapter rail (visible on wide viewports) for effortless story navigation.
 */
export function SideStoryRail({
  activeView,
  onNavigate,
}: {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
}) {
  return (
    <aside
      aria-label="Story Chapters"
      className="fixed right-4 top-1/2 -translate-y-1/2 z-40 hidden 2xl:flex flex-col items-end gap-2.5 select-none"
    >
      {RAIL_STEPS.map((s) => {
        const active = activeView === s.id;
        return (
          <button
            key={s.id}
            type="button"
            onClick={() => onNavigate(s.id)}
            className="group flex items-center gap-2.5 py-1 cursor-pointer focus:outline-none"
            title={`${s.num} · ${s.label}`}
          >
            <span
              className={`text-[10px] font-mono uppercase tracking-wider transition-all duration-200 ${
                active
                  ? 'opacity-100 translate-x-0 text-white font-semibold'
                  : 'opacity-0 translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 text-zinc-400'
              }`}
            >
              {s.label}
            </span>
            <span
              className={`block rounded-full transition-all duration-300 ${
                active
                  ? `w-2.5 h-2.5 ${s.dot} shadow-[0_0_12px_currentColor] ring-4 ring-white/[0.08]`
                  : 'w-1.5 h-1.5 bg-zinc-600 group-hover:bg-zinc-300 group-hover:scale-125'
              }`}
            />
          </button>
        );
      })}
    </aside>
  );
}
