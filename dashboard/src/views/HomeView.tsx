import { useEffect, useRef } from 'react';
import {
  ArrowDown,
  ArrowUpRight,
  Cpu,
  Download,
  Eye,
  Radio,
  TrendingUp,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { HeroCanvas } from '../components/HeroCanvas';
import type { AppView } from '../types/contracts';

interface HomeViewProps {
  onNavigate: (view: AppView) => void;
}

const STORY_ACTS: {
  id: AppView;
  num: string;
  title: string;
  desc: string;
  accent: string;
  hoverBorder: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'simulator',
    num: '01',
    title: 'Design & Simulate',
    desc: 'Draft stages, fences & guards in 2D CAD, then stress-test crowd physics in Rust.',
    accent: 'text-cyan-400 bg-cyan-500/12 border-cyan-500/30',
    hoverBorder: 'hover:border-cyan-400/45 hover:shadow-cyan-500/10',
    icon: Cpu,
  },
  {
    id: 'model-proof',
    num: '02',
    title: 'Perceive with AI',
    desc: 'Turn live drone & pillar photos into instant density heatmaps on-device.',
    accent: 'text-violet-300 bg-violet-500/12 border-violet-500/30',
    hoverBorder: 'hover:border-violet-400/45 hover:shadow-violet-500/10',
    icon: Eye,
  },
  {
    id: 'live-ops',
    num: '03',
    title: 'Command Live Ops',
    desc: 'Catch bottlenecks 10 minutes early and route paramedics around crush zones.',
    accent: 'text-emerald-300 bg-emerald-500/12 border-emerald-500/30',
    hoverBorder: 'hover:border-emerald-400/45 hover:shadow-emerald-500/10',
    icon: Radio,
  },
  {
    id: 'business-ads',
    num: '04',
    title: 'Host Insights',
    desc: 'See how festival organizers prevent crushes, optimize staffing, and prove egress safety.',
    accent: 'text-orange-300 bg-orange-500/12 border-orange-500/30',
    hoverBorder: 'hover:border-orange-400/45 hover:shadow-orange-500/10',
    icon: TrendingUp,
  },
];

export function HomeView({ onNavigate }: HomeViewProps) {
  const heroInnerRef = useRef<HTMLDivElement>(null);

  // Subtle depth-fade parallax as the user scrolls from Prologue into Act 01
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const el = heroInnerRef.current;
        if (!el) return;
        const vh = window.innerHeight || 800;
        const p = Math.max(0, Math.min(1, window.scrollY / (vh * 0.85)));
        el.style.transform = `translate3d(0, ${(p * -42).toFixed(1)}px, 0) scale(${(1 - p * 0.04).toFixed(4)})`;
        el.style.opacity = `${(1 - p * 0.55).toFixed(3)}`;
      });
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div className="relative min-h-[calc(100vh-52px)] flex flex-col justify-center overflow-hidden">
      {/* Interactive 60fps Generative Crowd Tide Background */}
      <HeroCanvas />

      {/* Soft cinematic vignette so typography reads effortlessly */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(75% 65% at 50% 42%, rgba(9,9,11,0.12) 0%, rgba(9,9,11,0.72) 72%, rgba(9,9,11,0.96) 100%)',
        }}
      />

      <div
        ref={heroInnerRef}
        className="relative z-10 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-20 flex flex-col items-center text-center will-change-transform"
      >
        {/* Brand Lockup */}
        <div className="animate-hero-enter mb-8">
          <BrandLogo variant="hero" />
        </div>

        {/* Core Thesis Headline */}
        <h1 className="animate-hero-enter-delay-1 max-w-4xl text-4xl sm:text-6xl lg:text-[68px] font-semibold tracking-tight text-white leading-[1.04]">
          Design safer crowds.{' '}
          <span className="tw-gradient-text">
            See every surge before it happens.
          </span>
        </h1>

        <p className="animate-hero-enter-delay-2 mt-6 max-w-xl text-base sm:text-lg text-zinc-400 leading-relaxed">
          From 2D architectural blueprint to real-time Rust physics, aerial Vision AI, emergency
          routing, and actionable host intelligence — one seamless festival command story.
        </p>

        {/* Focused Primary Action */}
        <div className="animate-hero-enter-delay-3 mt-9 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('why-us')}
            className="group inline-flex items-center gap-2.5 px-6 py-3 rounded-full bg-white text-[#09090B] font-semibold text-sm hover:bg-zinc-100 hover:scale-[1.02] active:scale-[0.99] transition-all cursor-pointer shadow-[0_0_40px_rgba(6,182,212,0.28)]"
          >
            <span>Begin the Story</span>
            <ArrowDown className="w-4 h-4 tw-bob" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('live-ops')}
            className="inline-flex items-center gap-1.5 px-5 py-3 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.12] hover:border-white/[0.24] text-zinc-200 hover:text-white text-sm font-medium transition-all cursor-pointer backdrop-blur-md"
          >
            <span>Jump to Live Ops</span>
            <ArrowUpRight className="w-4 h-4 text-emerald-400" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('download')}
            className="inline-flex items-center gap-1.5 px-5 py-3 rounded-full bg-cyan-500/12 hover:bg-cyan-500/22 border border-cyan-400/35 text-cyan-200 hover:text-white text-sm font-medium transition-all cursor-pointer backdrop-blur-md"
          >
            <Download className="w-4 h-4 text-cyan-300" />
            <span>Download App</span>
          </button>
        </div>

        {/* 4-Act Story Arc Stepper */}
        <div className="animate-hero-enter-delay-4 mt-16 w-full max-w-5xl">
          <div className="relative grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-left">
            {/* Subtle glowing connector beam behind desktop cards */}
            <div
              aria-hidden="true"
              className="hidden lg:block pointer-events-none absolute top-7 left-10 right-10 h-px bg-gradient-to-r from-cyan-400/40 via-violet-400/40 via-emerald-400/40 to-orange-400/40"
            />

            {STORY_ACTS.map((act) => {
              const Icon = act.icon;
              return (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => onNavigate(act.id)}
                  className={`group relative rounded-2xl bg-[#121216]/80 backdrop-blur-md border border-white/[0.08] p-4 transition-all duration-300 hover:-translate-y-1.5 hover:bg-[#17171D]/90 shadow-xl cursor-pointer ${act.hoverBorder}`}
                >
                  <div className="flex items-center justify-between mb-3">
                    <div
                      className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-transform duration-300 group-hover:scale-110 ${act.accent}`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="font-mono text-[11px] text-zinc-500 group-hover:text-zinc-200 transition-colors">
                      {act.num}
                    </span>
                  </div>
                  <div className="text-[13px] font-semibold text-white group-hover:text-white tracking-tight">
                    {act.title}
                  </div>
                  <p className="mt-1 text-[11.5px] text-zinc-400 leading-relaxed">
                    {act.desc}
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
