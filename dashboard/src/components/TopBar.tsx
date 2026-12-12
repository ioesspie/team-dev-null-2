import { AlertTriangle, Clock, Flame, Users } from 'lucide-react';
import type { AppView, DataMode } from '../types/contracts';
import { formatFestivalTime, formatNumber, formatPpm2 } from '../utils/format';
import { classifyDensity, RISK_COLORS } from '../utils/thresholds';
import { BrandLogo } from './BrandLogo';

interface TopBarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  venueName: string;
  dataMode: DataMode;
  onChangeDataMode: (mode: DataMode) => void;
  currentTimeS: number;
  gatesOpenMin?: number;
  totalAttendance: number;
  peakPpm2: number;
  alertCount: number;
  isLiveConnected?: boolean;
}

const NAV_ITEMS: { id: AppView; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'live-ops', label: 'Live Ops' },
  { id: 'business-ads', label: 'Business & Ads' },
  { id: 'model-proof', label: 'Model Proof' },
  { id: 'simulator', label: 'Simulator' },
];

const MODE_META: Record<DataMode, { label: string; dot: string; next: DataMode }> = {
  mock: { label: 'MOCK', dot: 'bg-cyan-400', next: 'replay' },
  replay: { label: 'REPLAY', dot: 'bg-amber-400', next: 'live' },
  live: { label: 'LIVE', dot: 'bg-emerald-400', next: 'mock' },
};

export function TopBar({
  activeView,
  onSelectView,
  venueName,
  dataMode,
  onChangeDataMode,
  currentTimeS,
  gatesOpenMin = 20 * 60,
  totalAttendance,
  peakPpm2,
  alertCount,
  isLiveConnected = true,
}: TopBarProps) {
  const peakLevel = classifyDensity(peakPpm2);
  const peakColor = RISK_COLORS[peakLevel].text;
  const modeInfo = MODE_META[dataMode];

  return (
    <header className="fixed top-0 inset-x-0 h-[44px] bg-[#141416]/92 backdrop-blur-md border-b border-white/[0.08] px-3 sm:px-5 flex items-center justify-between gap-3 select-none z-50">
      {/* Left: Brand Lockup + Venue Badge */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={() => onSelectView('home')}
          className="flex items-center hover:opacity-90 transition-opacity focus:outline-none"
          title="Tidewatch Overview"
        >
          <BrandLogo variant="topbar" />
        </button>

        <span className="hidden lg:block h-4 w-px bg-white/[0.08]" />

        <div className="hidden lg:flex items-center gap-1.5 px-2 py-0.5 rounded bg-[#1C1C20] border border-white/[0.07] text-[11px] text-zinc-300 truncate">
          <span className="w-1.5 h-1.5 rounded-full bg-gradient-to-r from-[#06B6D4] to-[#F97316]" />
          <span className="font-medium truncate">{venueName}</span>
        </div>
      </div>

      {/* Center: Segmented Navigation (pure white active pill matching Tidewatch CAD/SIM switcher) */}
      <nav
        aria-label="Primary Workspace Navigation"
        className="flex items-center p-0.5 rounded-md bg-[#0C0C0E] border border-white/[0.08]"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectView(item.id)}
              className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium tracking-tight transition-all cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-[#FFFFFF] text-[#09090B] shadow-xs'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Right: Compact Monospace KPI Pills + Live Clock + Status Pill */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Inline KPIs (visible md+) */}
        <div className="hidden xl:flex items-center gap-1.5 mr-1">
          <div
            className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#0C0C0E] border border-white/[0.07] text-[11px] font-mono tabular-nums text-zinc-200"
            title="Estimated Total Venue Attendance"
          >
            <Users className="w-3 h-3 text-zinc-500" />
            <span>{formatNumber(totalAttendance)}</span>
          </div>

          <div
            className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#0C0C0E] border border-white/[0.07] text-[11px] font-mono tabular-nums"
            style={{ color: peakColor }}
            title="Peak Crowd Density (people per square metre)"
          >
            <Flame className="w-3 h-3" />
            <span>{formatPpm2(peakPpm2)}</span>
            <span className="text-[9px] text-zinc-500">ppl/m²</span>
          </div>

          <button
            type="button"
            onClick={() => onSelectView('live-ops')}
            className={`flex items-center gap-1.5 px-2 py-1 rounded border text-[11px] font-mono tabular-nums transition-colors cursor-pointer ${
              alertCount > 0
                ? 'bg-red-500/10 border-red-500/35 text-red-300 hover:bg-red-500/15'
                : 'bg-[#0C0C0E] border-white/[0.07] text-zinc-400'
            }`}
            title="Active Safety Alerts"
          >
            <AlertTriangle className="w-3 h-3" />
            <span>{alertCount}</span>
          </button>
        </div>

        {/* Festival Clock */}
        <div
          className="flex items-center gap-1.5 px-2 py-1 rounded bg-[#0C0C0E] border border-white/[0.08] text-[11px] font-mono tabular-nums text-zinc-100"
          title="Festival Simulation Clock (20:00 → 23:30)"
        >
          <Clock className="w-3 h-3 text-cyan-400" />
          <span>{formatFestivalTime(currentTimeS, gatesOpenMin)}</span>
        </div>

        {/* Mode Status Pill (• MOCK / • LIVE / • REPLAY) matching CAD app's • RUST pill */}
        <button
          type="button"
          onClick={() => onChangeDataMode(modeInfo.next)}
          title={`Data source: ${modeInfo.label}. Click to cycle MOCK / REPLAY / LIVE mode.`}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#0C0C0E] border border-white/[0.12] hover:border-white/[0.24] text-[10px] font-mono tracking-wider text-zinc-200 transition-colors cursor-pointer"
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              dataMode === 'live' && !isLiveConnected ? 'bg-red-500' : modeInfo.dot
            }`}
          />
          <span>{modeInfo.label}</span>
        </button>
      </div>
    </header>
  );
}
