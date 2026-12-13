import { useEffect, useState } from 'react';
import {
  Apple,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Download,
  Laptop,
  Monitor,
  Radio,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { RevealHeader, ScrollStage } from './ScrollStage';

type PlatformId = 'macos' | 'windows' | 'linux';

interface PlatformPackage {
  id: PlatformId;
  name: string;
  subtitle: string;
  file: string;
  href: string;
  size: string;
  badge: string;
  launcher: string;
  details: string[];
  icon: React.ComponentType<{ className?: string }>;
  accent: string;
}

const PACKAGES: PlatformPackage[] = [
  {
    id: 'macos',
    name: 'macOS',
    subtitle: 'Apple Silicon & Intel',
    file: 'Tidewatch-macOS.zip',
    href: '/downloads/Tidewatch-macOS.zip?v=20261213-0635',
    size: '20 MB',
    badge: 'Pre-compiled Binary + .app + Auto .venv',
    launcher: 'Tidewatch.app / Start-Tidewatch.command',
    details: [
      'Complete local stack: CAD Builder, Rust Physics Engine, Live Ops & Safety/Vision AI',
      'Native compiled Rust executable included — auto-creates Python .venv on first launch',
      'Automatically opens http://localhost:3001/ in your browser on launch',
    ],
    icon: Apple,
    accent: 'from-cyan-400/30 to-sky-500/10 border-cyan-400/40',
  },
  {
    id: 'windows',
    name: 'Windows 10 / 11',
    subtitle: 'x64 Desktop Launcher',
    file: 'Tidewatch-Windows.zip',
    href: '/downloads/Tidewatch-Windows.zip?v=20261213-0635',
    size: '17 MB',
    badge: 'One-Click .bat → tidewatch.exe + .venv',
    launcher: 'Start-Tidewatch.bat → tidewatch.exe',
    details: [
      'Complete local stack: CAD Builder, Rust Physics Engine, Live Ops & Safety/Vision AI',
      'Auto-builds native tidewatch.exe & sets up Python statistics .venv on first run',
      'Double-clicking tidewatch.exe automatically opens http://localhost:3001/ in your browser',
    ],
    icon: Monitor,
    accent: 'from-violet-400/30 to-cyan-500/10 border-violet-400/40',
  },
  {
    id: 'linux',
    name: 'Ubuntu / Linux',
    subtitle: 'x86_64 & ARM64',
    file: 'Tidewatch-Ubuntu-Linux.tar.gz',
    href: '/downloads/Tidewatch-Ubuntu-Linux.tar.gz?v=20261213-0635',
    size: '17 MB',
    badge: 'Shell Launcher → ./tidewatch + .venv',
    launcher: './start-tidewatch.sh → ./tidewatch',
    details: [
      'Complete local stack: CAD Builder, Rust Physics Engine, Live Ops & Safety/Vision AI',
      'Auto-builds native ./tidewatch & sets up Python statistics .venv on first run',
      'Automatically opens http://localhost:3001/ in your browser on launch',
    ],
    icon: Terminal,
    accent: 'from-emerald-400/30 to-cyan-500/10 border-emerald-400/40',
  },
];

function detectPlatform(): PlatformId {
  if (typeof navigator === 'undefined') return 'macos';
  const ua = `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (ua.includes('win')) return 'windows';
  if (ua.includes('linux') && !ua.includes('android')) return 'linux';
  return 'macos';
}

export function DownloadSection() {
  const [detected, setDetected] = useState<PlatformId>('macos');
  const [selected, setSelected] = useState<PlatformId>('macos');

  useEffect(() => {
    const os = detectPlatform();
    setDetected(os);
    setSelected(os);
  }, []);

  const activePkg = PACKAGES.find((p) => p.id === selected) ?? PACKAGES[0];
  const ActiveIcon = activePkg.icon;

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pb-24 pt-6">
      <RevealHeader className="text-center max-w-3xl mx-auto space-y-3 mb-10">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/10 border border-cyan-400/30 text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-300">
          <Sparkles className="w-3 h-3" />
          <span>Take Tidewatch Offline · Full Local Stack</span>
        </div>

        <h2 className="text-3xl sm:text-5xl font-semibold tracking-tight text-white leading-[1.08]">
          Download Tidewatch Desktop.{' '}
          <span className="tw-gradient-text">Run the whole stack in one click.</span>
        </h2>

        <p className="text-sm sm:text-[15px] text-zinc-400 leading-relaxed max-w-2xl mx-auto">
          Everything you just explored — the Rust crowd physics engine, 2D CAD Simulator, Vision AI,
          and Live Ops — bundled together on a single local server with automatic JSON sync between
          Simulator and Live Ops.
        </p>
      </RevealHeader>

      <ScrollStage accent="cyan">
        <div className="p-6 sm:p-8 bg-[#09090B] space-y-8">
          {/* OS Selector Cards */}
          <div className="grid md:grid-cols-3 gap-4">
            {PACKAGES.map((pkg) => {
              const Icon = pkg.icon;
              const isSel = selected === pkg.id;
              const isRec = detected === pkg.id;
              return (
                <button
                  key={pkg.id}
                  type="button"
                  onClick={() => setSelected(pkg.id)}
                  className={`group relative text-left p-5 rounded-2xl border transition-all duration-300 cursor-pointer ${
                    isSel
                      ? `bg-gradient-to-br ${pkg.accent} shadow-xl -translate-y-0.5`
                      : 'bg-[#121216] border-white/[0.08] hover:border-white/[0.2] hover:bg-[#16161C]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-transform duration-300 group-hover:scale-105 ${
                        isSel
                          ? 'bg-white text-[#09090B] border-white'
                          : 'bg-white/[0.05] text-zinc-200 border-white/[0.1]'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      {isRec && (
                        <span className="px-2 py-0.5 rounded-full bg-cyan-400/20 border border-cyan-400/40 text-[9px] font-mono uppercase tracking-wider text-cyan-200">
                          Detected OS
                        </span>
                      )}
                      <span className="text-[10px] font-mono text-zinc-400">{pkg.size}</span>
                    </div>
                  </div>

                  <div className="text-base font-semibold text-white">{pkg.name}</div>
                  <div className="text-xs text-zinc-400 mt-0.5">{pkg.subtitle}</div>
                  <div className="mt-3 inline-flex items-center px-2 py-0.5 rounded bg-black/40 border border-white/[0.08] text-[10px] font-mono text-zinc-300">
                    {pkg.badge}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Download Banner + Architecture Pipeline */}
          <div className="grid lg:grid-cols-12 gap-6 items-center rounded-2xl bg-[#121216] border border-white/[0.08] p-6">
            <div className="lg:col-span-7 space-y-4">
              <div className="flex items-center gap-2.5">
                <ActiveIcon className="w-5 h-5 text-cyan-400" />
                <h3 className="text-lg font-semibold text-white">
                  {activePkg.name} Full Package
                </h3>
                <span className="text-xs font-mono text-zinc-500">({activePkg.file})</span>
              </div>

              <ul className="space-y-2">
                {activePkg.details.map((line, i) => (
                  <li key={i} className="flex items-start gap-2 text-xs text-zinc-300">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <a
                  href={activePkg.href}
                  download={activePkg.file}
                  className="inline-flex items-center gap-2.5 px-6 py-3 rounded-full bg-white text-[#09090B] font-semibold text-sm hover:bg-zinc-200 hover:scale-[1.02] active:scale-[0.99] transition-all shadow-[0_0_32px_rgba(6,182,212,0.28)]"
                >
                  <Download className="w-4 h-4" />
                  <span>
                    Download for {activePkg.name} ({activePkg.size})
                  </span>
                </a>

                <span className="text-[11px] font-mono text-zinc-500">
                  Launch: <code className="text-zinc-300">{activePkg.launcher}</code>
                </span>
              </div>
            </div>

            {/* Live Pipeline Visual: Simulator JSON -> Rust Engine -> Live Ops */}
            <div className="lg:col-span-5 rounded-xl bg-[#09090B] border border-white/[0.07] p-4 space-y-3">
              <div className="flex items-center justify-between text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                <span>Single-Executable Architecture</span>
                <span className="text-emerald-400">localhost:3001</span>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex-1 p-2.5 rounded-lg bg-[#121216] border border-cyan-500/30 text-center">
                  <Laptop className="w-4 h-4 text-cyan-400 mx-auto mb-1" />
                  <div className="text-[10.5px] font-semibold text-white">CAD Builder</div>
                  <div className="text-[9px] font-mono text-zinc-500">/</div>
                </div>

                <ArrowRight className="w-4 h-4 text-cyan-400 shrink-0 animate-pulse" />

                <div className="flex-1 p-2.5 rounded-lg bg-[#121216] border border-violet-500/30 text-center">
                  <Cpu className="w-4 h-4 text-violet-300 mx-auto mb-1" />
                  <div className="text-[10.5px] font-semibold text-white">Rust Engine</div>
                  <div className="text-[9px] font-mono text-zinc-500">/ws/sim</div>
                </div>

                <ArrowRight className="w-4 h-4 text-emerald-400 shrink-0 animate-pulse" />

                <div className="flex-1 p-2.5 rounded-lg bg-[#121216] border border-emerald-500/30 text-center">
                  <Radio className="w-4 h-4 text-emerald-400 mx-auto mb-1" />
                  <div className="text-[10.5px] font-semibold text-white">Live Ops</div>
                  <div className="text-[9px] font-mono text-zinc-500">/live</div>
                </div>
              </div>

              <p className="text-[10.5px] text-zinc-500 leading-relaxed">
                Any stage, fence, or guard edited in the CAD Simulator syncs straight into the
                Rust engine and appears automatically in Live Ops &amp; Insights.
              </p>
            </div>
          </div>
        </div>
      </ScrollStage>
    </div>
  );
}
