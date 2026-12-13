import {
  Ambulance,
  ArrowRight,
  Compass,
  Download,
  Radio,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { AppView } from '../types/contracts';

interface HostInsightsViewProps {
  onNavigate: (view: AppView) => void;
}

const PILLARS = [
  {
    icon: ShieldCheck,
    title: 'Prevent Crushes',
    stat: '≥ 5.0 p/m²',
    line: 'Spot bottlenecks before build-out',
    color: 'text-emerald-300',
    ring: 'border-emerald-500/35 bg-emerald-500/10',
  },
  {
    icon: Ambulance,
    title: 'Faster Medics',
    stat: 'Live A*',
    line: 'Route around dense crowds',
    color: 'text-rose-300',
    ring: 'border-rose-500/35 bg-rose-500/10',
  },
  {
    icon: Users,
    title: 'Smarter Staff',
    stat: 'Hotspots',
    line: 'Place guards where friction forms',
    color: 'text-cyan-300',
    ring: 'border-cyan-500/35 bg-cyan-500/10',
  },
  {
    icon: Compass,
    title: 'Better Flow',
    stat: 'Zero Traps',
    line: 'Balance stages, bars & exits',
    color: 'text-orange-300',
    ring: 'border-orange-500/35 bg-orange-500/10',
  },
];

export function HostInsightsView({ onNavigate }: HostInsightsViewProps) {
  return (
    <div className="p-6 sm:p-10 bg-[#09090B] space-y-8">
      {/* Featured Banner BEFORE the 3 columns: Festival Economy & Faster Sales */}
      <div className="rounded-2xl border border-amber-500/35 bg-gradient-to-r from-amber-950/25 via-[#121216] to-orange-950/20 p-6 sm:p-7 grid lg:grid-cols-12 gap-6 items-center">
        <div className="lg:col-span-7 space-y-2.5">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/35 text-xs font-mono uppercase tracking-wider text-amber-300">
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Festival Economy</span>
          </div>
          <h3 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
            Shorter Lines. Faster Sales. Stronger Revenue.
          </h3>
          <p className="text-sm sm:text-base text-zinc-300">
            Balanced crowd flow clears bar, food &amp; merch queues faster — turning wasted wait
            time into higher throughput for vendors and more revenue for the festival.
          </p>
        </div>

        {/* Animated Queue-to-Revenue SVG Visual */}
        <div className="lg:col-span-5">
          <svg viewBox="0 0 360 116" className="w-full h-28" aria-label="Faster vendor flow driving higher sales">
            <defs>
              <linearGradient id="econWave" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#38BDF8" />
                <stop offset="50%" stopColor="#F59E0B" />
                <stop offset="100%" stopColor="#34D399" />
              </linearGradient>
            </defs>

            {/* Left: Smooth flowing attendee dots entering vendor lanes */}
            <rect x="8" y="16" width="128" height="84" rx="10" fill="rgba(255,255,255,0.03)" stroke="rgba(255,255,255,0.1)" />
            <text x="72" y="34" textAnchor="middle" fill="#A1A1AA" fontSize="9.5" fontFamily="JetBrains Mono">
              FAST VENDOR FLOW
            </text>
            {[0, 0.55, 1.1, 1.65].map((d, i) => (
              <circle key={`lane1-${i}`} r="3.6" fill="#FBBF24">
                <animateMotion dur="2.2s" begin={`${d}s`} repeatCount="indefinite" path="M 20 56 L 122 56" />
              </circle>
            ))}
            {[0.25, 0.8, 1.35, 1.9].map((d, i) => (
              <circle key={`lane2-${i}`} r="3.6" fill="#34D399">
                <animateMotion dur="2.2s" begin={`${d}s`} repeatCount="indefinite" path="M 20 78 L 122 78" />
              </circle>
            ))}

            {/* Animated arrow connector */}
            <path
              d="M 144 58 L 182 58"
              stroke="url(#econWave)"
              strokeWidth="2.5"
              strokeDasharray="6 6"
              className="animate-route-flow"
            />
            <polygon points="182,53 192,58 182,63" fill="#34D399" />

            {/* Right: Rising sales curve + pulsing peak */}
            <rect x="200" y="16" width="152" height="84" rx="10" fill="rgba(245,158,11,0.06)" stroke="rgba(245,158,11,0.35)" />
            <text x="276" y="34" textAnchor="middle" fill="#FCD34D" fontSize="9.5" fontWeight="700" fontFamily="JetBrains Mono">
              SALES THROUGHPUT ↑
            </text>
            <path
              d="M 216 84 C 242 82, 260 64, 286 56 C 306 50, 320 38, 336 32"
              fill="none"
              stroke="url(#econWave)"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <circle cx="336" cy="32" r="4.5" fill="#34D399" stroke="#FFFFFF" strokeWidth="1.4" />
            <circle cx="336" cy="32" r="11" fill="none" stroke="#34D399" strokeWidth="1.2" className="tw-radar-ring" />
          </svg>
        </div>
      </div>

      {/* 3-Stage Animated Visual Lifecycle: BEFORE -> DURING -> AFTER */}
      <div className="grid lg:grid-cols-3 gap-5">
        {/* STAGE 1: BEFORE */}
        <div className="rounded-2xl bg-[#121216] border border-cyan-500/30 p-6 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <span className="px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-500/35 text-xs font-mono font-semibold text-cyan-300">
              01 · BEFORE
            </span>
            <span className="text-2xl font-bold font-mono text-white">0 Guesswork</span>
          </div>

          <svg viewBox="0 0 280 110" className="w-full h-28" aria-hidden="true">
            <rect
              x="16"
              y="14"
              width="248"
              height="82"
              rx="10"
              fill="rgba(6,182,212,0.06)"
              stroke="#22D3EE"
              strokeWidth="1.5"
              strokeDasharray="5 4"
            />
            <rect x="95" y="18" width="90" height="18" rx="4" fill="rgba(34,211,238,0.22)" stroke="#22D3EE" />
            <text x="140" y="30" textAnchor="middle" fill="#CFFAFE" fontSize="9" fontFamily="JetBrains Mono">
              STAGE
            </text>
            {[0, 0.5, 1.0, 1.5].map((d, i) => (
              <circle key={i} r="3.5" fill="#38BDF8">
                <animateMotion
                  dur="2.6s"
                  begin={`${d}s`}
                  repeatCount="indefinite"
                  path={`M ${50 + i * 55} 88 Q 140 62 140 44`}
                />
              </circle>
            ))}
          </svg>

          <div>
            <h3 className="text-xl font-bold text-white">Stress-Test the Layout</h3>
            <p className="text-sm text-zinc-400 mt-1">
              Simulate thousands of attendees before placing a single fence.
            </p>
          </div>
        </div>

        {/* STAGE 2: DURING */}
        <div className="rounded-2xl bg-[#121216] border border-emerald-500/30 p-6 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <span className="px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-xs font-mono font-semibold text-emerald-300">
              02 · DURING
            </span>
            <span className="text-2xl font-bold font-mono text-emerald-300">Live Radar</span>
          </div>

          <svg viewBox="0 0 280 110" className="w-full h-28" aria-hidden="true">
            <defs>
              <radialGradient id="hostHeat" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#F97316" stopOpacity="0.8" />
                <stop offset="60%" stopColor="#EF4444" stopOpacity="0.25" />
                <stop offset="100%" stopColor="#EF4444" stopOpacity="0" />
              </radialGradient>
            </defs>
            <circle cx="140" cy="58" r="38" fill="url(#hostHeat)" className="animate-critical-pulse" />
            <circle cx="140" cy="58" r="20" fill="none" stroke="#F97316" strokeWidth="1.2" className="tw-radar-ring" />
            <path
              d="M 24 88 C 70 20, 190 16, 254 52"
              fill="none"
              stroke="#10B981"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <path
              d="M 24 88 C 70 20, 190 16, 254 52"
              fill="none"
              stroke="#A7F3D0"
              strokeWidth="1.5"
              strokeDasharray="6 8"
              className="animate-route-flow"
            />
            <circle r="4.5" fill="#34D399" stroke="#FFFFFF" strokeWidth="1.2">
              <animateMotion dur="2.6s" repeatCount="indefinite" path="M 24 88 C 70 20, 190 16, 254 52" />
            </circle>
          </svg>

          <div>
            <h3 className="text-xl font-bold text-white">Command in Real Time</h3>
            <p className="text-sm text-zinc-400 mt-1">
              Live camera heatmaps, surge alerts &amp; crowd-avoiding medics.
            </p>
          </div>
        </div>

        {/* STAGE 3: AFTER */}
        <div className="rounded-2xl bg-[#121216] border border-orange-500/30 p-6 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <span className="px-3 py-1 rounded-full bg-orange-500/15 border border-orange-500/35 text-xs font-mono font-semibold text-orange-300">
              03 · AFTER
            </span>
            <span className="text-2xl font-bold font-mono text-orange-300">100% Data</span>
          </div>

          <svg viewBox="0 0 280 110" className="w-full h-28" aria-hidden="true">
            <line x1="20" y1="92" x2="260" y2="92" stroke="rgba(255,255,255,0.14)" strokeWidth="1.5" />
            {[
              { x: 34, h: 32, c: '#06B6D4' },
              { x: 76, h: 52, c: '#38BDF8' },
              { x: 118, h: 74, c: '#F59E0B' },
              { x: 160, h: 62, c: '#FB923C' },
              { x: 202, h: 82, c: '#F97316' },
            ].map((b, i) => (
              <rect
                key={i}
                x={b.x}
                y={92 - b.h}
                width="28"
                height={b.h}
                rx="6"
                fill={b.c}
                fillOpacity="0.85"
              >
                <animate
                  attributeName="height"
                  values={`${Math.round(b.h * 0.72)};${b.h};${Math.round(b.h * 0.72)}`}
                  dur={`${2.4 + i * 0.3}s`}
                  repeatCount="indefinite"
                />
                <animate
                  attributeName="y"
                  values={`${92 - Math.round(b.h * 0.72)};${92 - b.h};${92 - Math.round(b.h * 0.72)}`}
                  dur={`${2.4 + i * 0.3}s`}
                  repeatCount="indefinite"
                />
              </rect>
            ))}
          </svg>

          <div>
            <h3 className="text-xl font-bold text-white">Optimize Next Year</h3>
            <p className="text-sm text-zinc-400 mt-1">
              Verified footfall, egress proof &amp; sponsor zone value in Live Ops.
            </p>
          </div>
        </div>
      </div>

      {/* 4 Big Projector-Friendly Value Tiles */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {PILLARS.map((p) => {
          const Icon = p.icon;
          return (
            <div
              key={p.title}
              className="rounded-2xl bg-[#121216] border border-white/[0.08] p-5 flex flex-col gap-3"
            >
              <div className="flex items-center justify-between">
                <div className={`w-11 h-11 rounded-xl border flex items-center justify-center ${p.ring}`}>
                  <Icon className={`w-5 h-5 ${p.color}`} />
                </div>
                <span className={`text-lg font-bold font-mono ${p.color}`}>{p.stat}</span>
              </div>
              <div>
                <h4 className="text-lg font-bold text-white">{p.title}</h4>
                <p className="text-sm text-zinc-400 mt-0.5">{p.line}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Clean Bottom CTA */}
      <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
        <button
          type="button"
          onClick={() => onNavigate('live-ops')}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.14] text-sm font-semibold text-white transition-colors cursor-pointer"
        >
          <Radio className="w-4 h-4 text-emerald-400" />
          <span>Explore Live Ops</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('download')}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-full bg-white text-[#09090B] hover:bg-zinc-200 text-sm font-semibold transition-all hover:scale-[1.02] cursor-pointer"
        >
          <Download className="w-4 h-4" />
          <span>Download Desktop Studio</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
