import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Clock, Download } from 'lucide-react';
import type { AppView, DataMode } from '../types/contracts';
import { formatFestivalTime, formatPpm2 } from '../utils/format';
import { classifyDensity, RISK_COLORS } from '../utils/thresholds';
import { BrandLogo } from './BrandLogo';

interface TopBarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  dataMode: DataMode;
  onChangeDataMode: (mode: DataMode) => void;
  currentTimeS: number;
  gatesOpenMin?: number;
  peakPpm2: number;
  alertCount: number;
  isLiveConnected?: boolean;
}

const STORY_NAV: { id: AppView; num: string; label: string; isDownload?: boolean }[] = [
  { id: 'simulator', num: '01', label: 'Design' },
  { id: 'model-proof', num: '02', label: 'Vision' },
  { id: 'live-ops', num: '03', label: 'Live Ops' },
  { id: 'business-ads', num: '04', label: 'Insights' },
  { id: 'download', num: '05', label: 'Download', isDownload: true },
];

const MODE_META: Record<DataMode, { label: string; dot: string; next: DataMode }> = {
  mock: { label: 'MOCK', dot: 'bg-cyan-400', next: 'replay' },
  replay: { label: 'REPLAY', dot: 'bg-amber-400', next: 'live' },
  live: { label: 'LIVE', dot: 'bg-emerald-400', next: 'mock' },
};

export function TopBar({
  activeView,
  onSelectView,
  dataMode,
  onChangeDataMode,
  currentTimeS,
  gatesOpenMin = 20 * 60,
  peakPpm2,
  alertCount,
  isLiveConnected = true,
}: TopBarProps) {
  const navRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pillStyle, setPillStyle] = useState<{ left: number; width: number; opacity: number }>({
    left: 0,
    width: 0,
    opacity: 0,
  });

  const updatePill = () => {
    const navEl = navRef.current;
    const activeBtn = btnRefs.current[activeView];
    if (!navEl || !activeBtn) {
      setPillStyle((prev) => ({ ...prev, opacity: 0 }));
      return;
    }
    const navRect = navEl.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    setPillStyle({
      left: btnRect.left - navRect.left,
      width: btnRect.width,
      opacity: 1,
    });
  };

  useLayoutEffect(() => {
    updatePill();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeView]);

  useEffect(() => {
    window.addEventListener('resize', updatePill, { passive: true });
    return () => window.removeEventListener('resize', updatePill);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeView]);

  const peakLevel = classifyDensity(peakPpm2);
  const peakColor = RISK_COLORS[peakLevel].text;
  const modeInfo = MODE_META[dataMode];
  const isDownloadActive = activeView === 'download';

  return (
    <header className="fixed top-0 inset-x-0 h-[52px] bg-[#09090B]/82 backdrop-blur-xl border-b border-white/[0.07] px-4 sm:px-6 grid grid-cols-[1fr_auto_1fr] items-center gap-3 select-none z-50">
      {/* Left: Clean Brand Lockup */}
      <div className="justify-self-start flex items-center">
        <button
          type="button"
          onClick={() => onSelectView('home')}
          className="flex items-center hover:opacity-85 transition-opacity focus:outline-none cursor-pointer shrink-0"
          title="Back to Tidewatch Story Start"
        >
          <BrandLogo variant="topbar" />
        </button>
      </div>

      {/* Center: True-Centered 5-Section Story Chapter Switcher with Spring-Sliding Pill */}
      <nav
        ref={navRef}
        aria-label="Tidewatch Story Chapters"
        className="justify-self-center relative flex items-center p-1 rounded-full bg-white/[0.04] border border-white/[0.08]"
      >
        {/* Sliding Active Background Pill (turns luminous blue when on 05 Download) */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-1 bottom-1 rounded-full transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isDownloadActive
              ? 'bg-gradient-to-r from-cyan-400 to-sky-500 shadow-[0_0_20px_rgba(34,211,238,0.45)]'
              : 'bg-white shadow-sm'
          }`}
          style={{
            left: pillStyle.left,
            width: pillStyle.width,
            opacity: pillStyle.opacity,
          }}
        />

        {STORY_NAV.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              ref={(el) => {
                btnRefs.current[item.id] = el;
              }}
              type="button"
              onClick={() => onSelectView(item.id)}
              className={`relative z-10 flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] font-medium tracking-tight transition-colors duration-200 cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'text-[#09090B] font-semibold'
                  : item.isDownload
                    ? 'text-cyan-300 hover:text-cyan-200'
                    : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {item.isDownload && (
                <Download
                  className={`w-3 h-3 ${isActive ? 'text-[#09090B]' : 'text-cyan-400'}`}
                />
              )}
              <span
                className={`font-mono text-[9.5px] transition-colors ${
                  isActive
                    ? 'text-[#09090B]/65'
                    : item.isDownload
                      ? 'text-cyan-400/75'
                      : 'text-zinc-600'
                }`}
              >
                {item.num}
              </span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Right: Unified Live Telemetry Chip + Data Mode Switcher */}
      <div className="justify-self-end flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => onSelectView('live-ops')}
          title="Live Festival Clock & Peak Density — click to jump to Live Ops"
          className="hidden md:flex items-center gap-2 px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-mono tabular-nums transition-colors cursor-pointer"
        >
          <Clock className="w-3 h-3 text-cyan-400" />
          <span className="text-zinc-200">{formatFestivalTime(currentTimeS, gatesOpenMin)}</span>
          <span className="h-3 w-px bg-white/[0.1]" />
          <span style={{ color: peakColor }}>{formatPpm2(peakPpm2)} p/m²</span>
          {alertCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-red-500/20 border border-red-500/40 text-[9px] text-red-300">
              {alertCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => onChangeDataMode(modeInfo.next)}
          title={`Telemetry source: ${modeInfo.label}. Click to switch MOCK / REPLAY / LIVE.`}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.1] hover:border-white/[0.22] text-[10px] font-mono tracking-wider text-zinc-200 transition-colors cursor-pointer"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              dataMode === 'live' && !isLiveConnected
                ? 'bg-red-500'
                : `${modeInfo.dot} ${dataMode === 'live' ? 'animate-pulse' : ''}`
            }`}
          />
          <span>{modeInfo.label}</span>
        </button>
      </div>
    </header>
  );
}
