import { useEffect, useRef } from 'react';
import {
  Activity,
  Ambulance,
  ArrowRight,
  Cpu,
  Radio,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import type { AppView, DataMode, Venue } from '../types/contracts';
import { formatFestivalTime, formatNumber, formatPpm2 } from '../utils/format';

interface HomeViewProps {
  venue: Venue | null;
  dataMode: DataMode;
  currentTimeS: number;
  totalAttendance: number;
  peakPpm2: number;
  alertCount: number;
  onNavigate: (view: AppView) => void;
}

export function HomeView({
  venue,
  dataMode,
  currentTimeS,
  totalAttendance,
  peakPpm2,
  alertCount,
  onNavigate,
}: HomeViewProps) {
  const heroBlockRef = useRef<HTMLDivElement>(null);
  const snapshotCardRef = useRef<HTMLDivElement>(null);

  // Photoshop-style scroll-out parallax depth on the Hero section
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const el = heroBlockRef.current;
        if (!el) return;
        const vh = window.innerHeight || 800;
        const p = Math.max(0, Math.min(1, window.scrollY / (vh * 0.85)));
        el.style.transform = `translate3d(0, ${(p * -36).toFixed(1)}px, 0) scale(${(1 - p * 0.045).toFixed(4)})`;
        el.style.opacity = `${(1 - p * 0.45).toFixed(3)}`;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  const handleCardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const card = snapshotCardRef.current;
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const rx = ((e.clientY - rect.top) / rect.height - 0.5) * -8;
    const ry = ((e.clientX - rect.left) / rect.width - 0.5) * 8;
    card.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(1.015)`;
  };

  const handleCardPointerLeave = () => {
    const card = snapshotCardRef.current;
    if (!card) return;
    card.style.transform = 'perspective(900px) rotateX(0deg) rotateY(0deg) scale(1)';
  };

  return (
    <div className="bg-transparent relative overflow-hidden">
      {/* Subtle ambient top radial glow echoing Tidewatch teal-to-coral brand wave */}
      <div
        className="tw-ambient-orb pointer-events-none absolute inset-x-0 -top-10 h-[520px] opacity-35"
        style={{
          background:
            'radial-gradient(60% 55% at 28% 0%, rgba(6,182,212,0.38) 0%, rgba(249,115,22,0.18) 55%, rgba(12,12,14,0) 100%)',
        }}
      />

      <div
        ref={heroBlockRef}
        className="relative max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14 flex flex-col justify-between min-h-[calc(100vh-44px)] gap-10 will-change-transform"
      >
        {/* Hero Block */}
        <div className="grid lg:grid-cols-12 gap-10 items-start pt-4">
          <div className="lg:col-span-7 space-y-6">
            <div className="animate-hero-enter">
              <BrandLogo variant="hero" />
            </div>

            <h1 className="animate-hero-enter-delay-1 text-4xl sm:text-5xl lg:text-[56px] font-semibold tracking-tight text-white leading-[1.06]">
              Every minute, Tidewatch tells safety teams where the crowd{' '}
              <span className="tw-gradient-text">
                turns dangerous—and gets paramedics there fastest.
              </span>
            </h1>

            <p className="animate-hero-enter-delay-2 text-[15px] sm:text-base text-zinc-400 max-w-2xl leading-relaxed">
              Spatial crowd intelligence engineered with CAD precision. Combine aerial density
              estimation, crowd-avoiding A* ambulance routing, Rust crowd physics simulation, and
              foot-traffic ad-space valuation in one unified festival command workspace.
            </p>

            {/* Primary CTAs */}
            <div className="animate-hero-enter-delay-3 flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => onNavigate('live-ops')}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-white text-[#09090B] font-semibold text-sm hover:bg-zinc-200 hover:-translate-y-0.5 transition-all cursor-pointer shadow-lg shadow-cyan-500/10"
              >
                <span>Launch Live Ops</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => onNavigate('simulator')}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#141416] hover:bg-[#1C1C20] hover:-translate-y-0.5 border border-white/[0.14] text-zinc-100 font-medium text-sm transition-all cursor-pointer"
              >
                <Cpu className="w-4 h-4 text-cyan-400" />
                <span>Open Venue Simulator</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('business-ads')}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg text-zinc-400 hover:text-white text-sm font-medium transition-colors cursor-pointer"
              >
                <span>Explore Ad Pricing</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Right Column: Telemetry Pill directly on top of Active Venue Snapshot Card */}
          <div className="lg:col-span-5 space-y-3 animate-hero-enter-delay-2">
            {/* Venue & Telemetry Status Pill positioned on top of the snapshot bubble */}
            <div className="flex justify-start lg:justify-end">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#141416]/90 backdrop-blur-md border border-white/[0.12] text-[11px] font-mono text-zinc-300 shadow-lg">
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                <span>
                  {venue ? `${venue.name} · ${venue.subtitle}` : 'Beach Please 2027 · Coastal Venue'}
                </span>
                <span className="text-white/20">|</span>
                <span className="uppercase text-cyan-300">{dataMode} TELEMETRY</span>
              </div>
            </div>

            <div className="relative">
              {/* Soft volumetric halo behind snapshot bubble */}
              <div
                className="pointer-events-none absolute -inset-3 rounded-2xl blur-2xl opacity-30"
                style={{
                  background:
                    'radial-gradient(60% 60% at 50% 40%, rgba(6,182,212,0.45) 0%, rgba(249,115,22,0.22) 60%, transparent 100%)',
                }}
              />
              <div
                ref={snapshotCardRef}
                onPointerMove={handleCardPointerMove}
                onPointerLeave={handleCardPointerLeave}
                className="relative rounded-xl bg-[#141416]/95 backdrop-blur-md border border-white/[0.12] p-5 space-y-4 shadow-2xl transition-transform duration-200 ease-out will-change-transform"
              >
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                      Active Venue Snapshot
                    </div>
                    <div className="text-sm font-semibold text-white mt-0.5">
                      {venue?.name ?? 'Beach Please 2027'}
                    </div>
                  </div>
                  <div className="px-2.5 py-1 rounded bg-[#0C0C0E] border border-white/[0.08] font-mono text-xs tabular-nums text-cyan-300">
                    {formatFestivalTime(currentTimeS, venue?.gates_open_min)}
                  </div>
                </div>

                {/* Telemetry Grid */}
                <div className="grid grid-cols-3 gap-2.5">
                  <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.06]">
                    <div className="text-[9px] font-mono uppercase text-zinc-500">Attendance</div>
                    <div className="text-lg font-mono font-semibold tabular-nums text-white mt-1">
                      {formatNumber(totalAttendance)}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.06]">
                    <div className="text-[9px] font-mono uppercase text-zinc-500">Peak Density</div>
                    <div className="text-lg font-mono font-semibold tabular-nums text-red-400 mt-1">
                      {formatPpm2(peakPpm2)}
                      <span className="text-[10px] font-normal text-zinc-500 ml-0.5">p/m²</span>
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.06]">
                    <div className="text-[9px] font-mono uppercase text-zinc-500">Alerts</div>
                    <div className="text-lg font-mono font-semibold tabular-nums text-amber-400 mt-1">
                      {alertCount}
                    </div>
                  </div>
                </div>

                {/* Venue Grid Specs */}
                <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.06] space-y-2 text-[11px] font-mono text-zinc-400">
                  <div className="flex justify-between">
                    <span>Metric Grid</span>
                    <span className="text-zinc-200 tabular-nums">
                      {venue ? `${venue.width} × ${venue.height} cells @ ${venue.cell_m}m` : '200 × 150 @ 2m'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Footprint</span>
                    <span className="text-zinc-200 tabular-nums">
                      {venue
                        ? `${venue.width * venue.cell_m}m × ${venue.height * venue.cell_m}m`
                        : '400m × 300m'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Emergency Entries</span>
                    <span className="text-emerald-400 tabular-nums">
                      {venue?.emergency.entries.length ?? 3} active gates ·{' '}
                      {venue?.emergency.corridors.length ?? 3} corridors
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1 text-[11px] text-zinc-500">
                  <span className="flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    Crush-risk threshold: ≥ 5.0 ppl/m² impassable
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('model-proof')}
                    className="text-cyan-400 hover:text-cyan-300 font-mono cursor-pointer"
                  >
                    Model Proof →
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 3-Pillar Interactive Summary Strip */}
        <div className="animate-hero-enter-delay-3 grid md:grid-cols-3 gap-4 border-t border-white/[0.08] pt-8">
          <button
            type="button"
            onClick={() => onNavigate('live-ops')}
            className="text-left p-5 rounded-xl bg-[#141416]/90 backdrop-blur-sm hover:bg-[#1C1C20] border border-white/[0.08] hover:border-emerald-500/40 hover:-translate-y-1 transition-all duration-300 group cursor-pointer shadow-lg hover:shadow-emerald-500/10"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="w-9 h-9 rounded-lg bg-emerald-500/12 border border-emerald-500/30 flex items-center justify-center text-emerald-400 group-hover:scale-110 transition-transform">
                <Ambulance className="w-4 h-4" />
              </div>
              <ArrowRight className="w-4 h-4 text-zinc-600 group-hover:text-white group-hover:translate-x-1 transition-all" />
            </div>
            <h2 className="text-sm font-semibold text-white mb-1.5">
              Safety & Ambulance Routing
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Live HTML5 density heatmaps, 10-minute corridor congestion warnings, and crowd-avoiding
              A* emergency routing that dynamically recalculates as crowds move.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('simulator')}
            className="text-left p-5 rounded-xl bg-[#141416]/90 backdrop-blur-sm hover:bg-[#1C1C20] border border-white/[0.08] hover:border-cyan-500/40 hover:-translate-y-1 transition-all duration-300 group cursor-pointer shadow-lg hover:shadow-cyan-500/10"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="w-9 h-9 rounded-lg bg-cyan-500/12 border border-cyan-500/30 flex items-center justify-center text-cyan-400 group-hover:scale-110 transition-transform">
                <Radio className="w-4 h-4" />
              </div>
              <ArrowRight className="w-4 h-4 text-zinc-600 group-hover:text-white group-hover:translate-x-1 transition-all" />
            </div>
            <h2 className="text-sm font-semibold text-white mb-1.5">
              Real-Time Rust Physics Simulator
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Seamlessly embedded 2D CAD layout editor & Rust agent-based crowd physics simulator
              kept alive persistently across workspace views.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('business-ads')}
            className="text-left p-5 rounded-xl bg-[#141416]/90 backdrop-blur-sm hover:bg-[#1C1C20] border border-white/[0.08] hover:border-orange-500/40 hover:-translate-y-1 transition-all duration-300 group cursor-pointer shadow-lg hover:shadow-orange-500/10"
          >
            <div className="flex items-center justify-between mb-3">
              <div className="w-9 h-9 rounded-lg bg-orange-500/12 border border-orange-500/30 flex items-center justify-center text-orange-400 group-hover:scale-110 transition-transform">
                <TrendingUp className="w-4 h-4" />
              </div>
              <ArrowRight className="w-4 h-4 text-zinc-600 group-hover:text-white group-hover:translate-x-1 transition-all" />
            </div>
            <h2 className="text-sm font-semibold text-white mb-1.5">
              Dynamic Ad-Space Pricing
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Quantify verified person-minutes and foot-traffic share across every festival zone to
              price LED screens and sponsor activations transparently.
            </p>
          </button>
        </div>

        {/* Footer Micro-bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-zinc-500 pt-2">
          <span className="flex items-center gap-1.5">
            <Activity className="w-3 h-3 text-cyan-400" />
            Keyboard ready: V Select · I Medic · Space Play/Pause · 0 Fit Canvas
          </span>
          <span>TIDEWATCH · PHASE 1 SPATIAL WORKSPACE</span>
        </div>
      </div>
    </div>
  );
}
