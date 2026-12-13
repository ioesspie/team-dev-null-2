import { Ambulance, ArrowRight, Eye, FileCheck2, Heart, ShieldAlert } from 'lucide-react';
import type { AppView } from '../types/contracts';

interface WhyUsViewProps {
  onNavigate: (view: AppView) => void;
}

const TRAGEDIES = [
  {
    year: '2021',
    name: 'Astroworld',
    stat: '10 lives lost',
    cause: 'Front-of-stage crush & blocked medics',
    accent: 'border-rose-500/40 bg-rose-950/20',
    statColor: 'text-rose-300',
  },
  {
    year: '2010',
    name: 'Love Parade',
    stat: '21 lives lost',
    cause: 'Narrow tunnel bottleneck collision',
    accent: 'border-amber-500/40 bg-amber-950/20',
    statColor: 'text-amber-300',
  },
  {
    year: 'TODAY',
    name: 'Industry Reality',
    stat: 'Static PDFs',
    cause: 'Untested barriers · Blind live ops',
    accent: 'border-cyan-500/40 bg-cyan-950/20',
    statColor: 'text-cyan-300',
  },
];

const METRICS = [
  {
    icon: Eye,
    value: '10 min',
    label: 'Early surge warning',
    color: 'text-cyan-300',
  },
  {
    icon: ShieldAlert,
    value: '5.0 p/m²',
    label: 'Auto crush alert',
    color: 'text-rose-300',
  },
  {
    icon: Ambulance,
    value: 'Live A*',
    label: 'Crowd-avoiding medics',
    color: 'text-emerald-300',
  },
];

export function WhyUsView({ onNavigate }: WhyUsViewProps) {
  return (
    <div className="p-6 sm:p-10 bg-[#09090B] space-y-8">
      {/* Main Presentation Split: Animated Simulation Visual + Bold Tragedy Cards */}
      <div className="grid lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Large Animated Before vs. With Tidewatch Diagram */}
        <div className="lg:col-span-7 rounded-2xl border border-white/[0.1] bg-[#101014] p-6 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-rose-500/15 border border-rose-500/35 text-xs font-mono uppercase tracking-wider text-rose-300">
              <Heart className="w-3.5 h-3.5" />
              <span>Preventable Physics</span>
            </div>
            <span className="text-xs font-mono text-zinc-400">Live Simulation Contrast</span>
          </div>

          <svg
            viewBox="0 0 560 300"
            className="w-full h-auto"
            aria-label="Crowd surge without Tidewatch versus controlled flow with Tidewatch"
          >
            <defs>
              <radialGradient id="whyCrushGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#EF4444" stopOpacity="0.75" />
                <stop offset="55%" stopColor="#DC2626" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#DC2626" stopOpacity="0" />
              </radialGradient>
              <radialGradient id="whySafeGlow" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stopColor="#10B981" stopOpacity="0.38" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
              </radialGradient>
            </defs>

            {/* TOP PANEL: WITHOUT TIDEWATCH */}
            <rect
              x="8"
              y="8"
              width="544"
              height="132"
              rx="14"
              fill="#151014"
              stroke="rgba(244,63,94,0.35)"
              strokeWidth="1.5"
            />
            <text
              x="26"
              y="32"
              fill="#FDA4AF"
              fontSize="12"
              fontWeight="700"
              fontFamily="JetBrains Mono"
            >
              WITHOUT TIDEWATCH · BLIND BOTTLENECK
            </text>
            <text
              x="534"
              y="32"
              textAnchor="end"
              fill="#EF4444"
              fontSize="12"
              fontWeight="700"
              fontFamily="JetBrains Mono"
            >
              6.8 ppl/m² · CRUSH
            </text>

            {/* Funnel barriers */}
            <path
              d="M 180 48 L 285 68 M 180 124 L 285 104"
              stroke="#71717A"
              strokeWidth="3"
              strokeLinecap="round"
            />

            {/* Pulsing crush pocket */}
            <circle cx="308" cy="86" r="46" fill="url(#whyCrushGlow)" className="animate-critical-pulse" />
            <circle cx="308" cy="86" r="20" fill="none" stroke="#EF4444" strokeWidth="1.5" className="tw-radar-ring" />

            {/* Surging crowd dots jamming into funnel */}
            {[0, 0.4, 0.8, 1.2, 1.6, 2.0].map((delay, i) => (
              <circle key={`bad-${i}`} r="4" fill="#FB7185">
                <animateMotion
                  dur="2.4s"
                  begin={`${delay}s`}
                  repeatCount="indefinite"
                  path={`M 40 ${62 + (i % 3) * 24} Q 180 ${70 + (i % 3) * 16} 302 ${82 + (i % 3) * 4}`}
                />
              </circle>
            ))}

            {/* Blocked medic path */}
            <line
              x1="340"
              y1="86"
              x2="495"
              y2="86"
              stroke="#EF4444"
              strokeWidth="2.5"
              strokeDasharray="6 6"
            />
            <rect x="385" y="73" width="84" height="24" rx="6" fill="#450A0A" stroke="#EF4444" strokeWidth="1.2" />
            <text
              x="427"
              y="89"
              textAnchor="middle"
              fill="#FCA5A5"
              fontSize="11"
              fontWeight="700"
              fontFamily="JetBrains Mono"
            >
              BLOCKED
            </text>

            {/* BOTTOM PANEL: WITH TIDEWATCH */}
            <rect
              x="8"
              y="158"
              width="544"
              height="134"
              rx="14"
              fill="#0E1514"
              stroke="rgba(16,185,129,0.4)"
              strokeWidth="1.5"
            />
            <text
              x="26"
              y="182"
              fill="#6EE7B7"
              fontSize="12"
              fontWeight="700"
              fontFamily="JetBrains Mono"
            >
              WITH TIDEWATCH · EARLY REROUTE
            </text>
            <text
              x="534"
              y="182"
              textAnchor="end"
              fill="#34D399"
              fontSize="12"
              fontWeight="700"
              fontFamily="JetBrains Mono"
            >
              2.1 ppl/m² · SAFE
            </text>

            {/* Soft safe zone */}
            <circle cx="290" cy="238" r="42" fill="url(#whySafeGlow)" />

            {/* Split flowing crowd lanes */}
            <path
              d="M 40 236 C 140 236, 180 206, 290 212 C 390 218, 450 222, 520 222"
              fill="none"
              stroke="rgba(34,211,238,0.28)"
              strokeWidth="2"
            />
            <path
              d="M 40 242 C 140 242, 180 272, 290 266 C 390 260, 450 256, 520 256"
              fill="none"
              stroke="rgba(34,211,238,0.28)"
              strokeWidth="2"
            />

            {[0, 0.5, 1.0, 1.5, 2.0].map((delay, i) => (
              <circle key={`good-top-${i}`} r="3.8" fill="#22D3EE">
                <animateMotion
                  dur="2.8s"
                  begin={`${delay}s`}
                  repeatCount="indefinite"
                  path="M 40 236 C 140 236, 180 206, 290 212 C 390 218, 450 222, 520 222"
                />
              </circle>
            ))}
            {[0.25, 0.75, 1.25, 1.75, 2.25].map((delay, i) => (
              <circle key={`good-bot-${i}`} r="3.8" fill="#38BDF8">
                <animateMotion
                  dur="2.8s"
                  begin={`${delay}s`}
                  repeatCount="indefinite"
                  path="M 40 242 C 140 242, 180 272, 290 266 C 390 260, 450 256, 520 256"
                />
              </circle>
            ))}

            {/* Glowing A* Ambulance Route bypassing crowd */}
            <path
              d="M 54 274 C 160 282, 260 190, 390 198 C 445 202, 480 216, 512 232"
              fill="none"
              stroke="#10B981"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <path
              d="M 54 274 C 160 282, 260 190, 390 198 C 445 202, 480 216, 512 232"
              fill="none"
              stroke="#A7F3D0"
              strokeWidth="1.6"
              strokeDasharray="8 10"
              className="animate-route-flow"
            />
            <circle r="5.5" fill="#34D399" stroke="#FFFFFF" strokeWidth="1.5">
              <animateMotion
                dur="3s"
                repeatCount="indefinite"
                path="M 54 274 C 160 282, 260 190, 390 198 C 445 202, 480 216, 512 232"
              />
            </circle>

            <rect x="378" y="186" width="96" height="22" rx="6" fill="#064E3B" stroke="#10B981" strokeWidth="1.2" />
            <text
              x="426"
              y="201"
              textAnchor="middle"
              fill="#A7F3D0"
              fontSize="11"
              fontWeight="700"
              fontFamily="JetBrains Mono"
            >
              A* ETA 42s
            </text>
          </svg>
        </div>

        {/* Right: 3 Big Scannable Cards */}
        <div className="lg:col-span-5 flex flex-col justify-between gap-4">
          {TRAGEDIES.map((t) => (
            <div
              key={t.name}
              className={`flex-1 rounded-2xl border p-5 sm:p-6 flex flex-col justify-center gap-1.5 ${t.accent}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xl sm:text-2xl font-bold text-white tracking-tight">
                  {t.name}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-black/40 border border-white/10 text-xs font-mono text-zinc-300">
                  {t.year}
                </span>
              </div>
              <div className={`text-sm sm:text-base font-mono font-semibold ${t.statColor}`}>
                {t.stat}
              </div>
              <div className="text-sm sm:text-base text-zinc-300">{t.cause}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Two Big Animated Impact Cards: Faster Medical Response + Government Safety Compliance */}
      <div className="grid md:grid-cols-2 gap-5">
        {/* Faster Medical Response */}
        <div className="rounded-2xl border border-emerald-500/35 bg-gradient-to-br from-emerald-950/25 via-[#121216] to-[#121216] p-6 flex items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-mono uppercase text-emerald-300">
              <Ambulance className="w-3.5 h-3.5" />
              <span>Medical Response</span>
            </div>
            <h4 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Accelerate Medical Response
            </h4>
            <p className="text-sm sm:text-base text-zinc-300">
              Dynamic crowd-avoiding routes get paramedics to incidents minutes faster.
            </p>
          </div>

          <svg viewBox="0 0 130 90" className="w-28 sm:w-32 h-22 shrink-0" aria-hidden="true">
            <path
              d="M 14 72 C 36 18, 86 18, 114 34"
              fill="none"
              stroke="#10B981"
              strokeWidth="3"
              strokeLinecap="round"
            />
            <path
              d="M 14 72 C 36 18, 86 18, 114 34"
              fill="none"
              stroke="#A7F3D0"
              strokeWidth="1.5"
              strokeDasharray="6 8"
              className="animate-route-flow"
            />
            <circle cx="14" cy="72" r="5" fill="#09090B" stroke="#10B981" strokeWidth="2" />
            <circle cx="114" cy="34" r="5" fill="#EF4444" stroke="#FFFFFF" strokeWidth="1.5" />
            <circle cx="114" cy="34" r="12" fill="none" stroke="#EF4444" strokeWidth="1.2" className="tw-radar-ring" />
            <circle r="4.5" fill="#34D399" stroke="#FFFFFF" strokeWidth="1.2">
              <animateMotion dur="2.2s" repeatCount="indefinite" path="M 14 72 C 36 18, 86 18, 114 34" />
            </circle>
          </svg>
        </div>

        {/* Government & Safety Compliance */}
        <div className="rounded-2xl border border-cyan-500/35 bg-gradient-to-br from-cyan-950/25 via-[#121216] to-[#121216] p-6 flex items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-500/35 text-[11px] font-mono uppercase text-cyan-300">
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>Regulation Ready</span>
            </div>
            <h4 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
              Government Safety Compliance
            </h4>
            <p className="text-sm sm:text-base text-zinc-300">
              Auditable density limits &amp; evacuation proof aligned with public safety mandates.
            </p>
          </div>

          <svg viewBox="0 0 120 90" className="w-24 sm:w-28 h-22 shrink-0" aria-hidden="true">
            <path
              d="M 60 10 L 96 22 L 96 48 C 96 68, 78 78, 60 84 C 42 78, 24 68, 24 48 L 24 22 Z"
              fill="rgba(6,182,212,0.12)"
              stroke="#22D3EE"
              strokeWidth="2"
            />
            <circle cx="60" cy="46" r="24" fill="none" stroke="rgba(34,211,238,0.35)" strokeWidth="1.2" className="tw-radar-ring" />
            <path
              d="M 45 47 L 56 58 L 76 36"
              fill="none"
              stroke="#34D399"
              strokeWidth="4"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="tw-draw-line"
              style={{ ['--path-len' as string]: 80 }}
            />
          </svg>
        </div>
      </div>

      {/* Bottom Big-Screen Stat Strip + CTA */}
      <div className="grid sm:grid-cols-4 gap-4 items-stretch">
        {METRICS.map((m) => {
          const Icon = m.icon;
          return (
            <div
              key={m.label}
              className="rounded-2xl bg-[#121216] border border-white/[0.08] p-5 flex items-center gap-4"
            >
              <div className="w-12 h-12 rounded-xl bg-white/[0.05] border border-white/[0.1] flex items-center justify-center shrink-0">
                <Icon className={`w-6 h-6 ${m.color}`} />
              </div>
              <div>
                <div className={`text-2xl sm:text-3xl font-bold font-mono tracking-tight ${m.color}`}>
                  {m.value}
                </div>
                <div className="text-xs sm:text-sm text-zinc-400">{m.label}</div>
              </div>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => onNavigate('simulator')}
          className="rounded-2xl bg-white text-[#09090B] hover:bg-zinc-200 p-5 flex items-center justify-center gap-2.5 font-semibold text-base transition-all hover:scale-[1.01] cursor-pointer"
        >
          <span>Test a Venue</span>
          <ArrowRight className="w-5 h-5" />
        </button>
      </div>
    </div>
  );
}
