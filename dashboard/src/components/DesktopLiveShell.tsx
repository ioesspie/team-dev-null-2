import { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Cpu,
  FileDown,
  Flame,
  Radio,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { useTidewatchData } from '../hooks/useTidewatchData';
import { formatFestivalTime, formatPpm2 } from '../utils/format';
import { classifyDensity, RISK_COLORS } from '../utils/thresholds';
import { BusinessAdsView } from '../views/BusinessAdsView';
import { LiveOpsView } from '../views/LiveOpsView';
import { BrandLogo } from './BrandLogo';

type DesktopTab = 'live-ops' | 'insights';

/**
 * Standalone full-screen Live Studio used inside the Desktop App (`/live`).
 * Full parity with the web platform: Live Ops (HD heatmap, alerts, A* emergency routing,
 * timeline scrubber) + Commercial Insights & Ad Valuation — with 1-click return to CAD Builder (`/`).
 */
export function DesktopLiveShell() {
  const [tab, setTab] = useState<DesktopTab>('live-ops');
  const data = useTidewatchData();
  const peakPpm2 = data.densityFrame?.peakPpm2 ?? 0;
  const peakLevel = classifyDensity(peakPpm2);
  const peakColor = RISK_COLORS[peakLevel].text;

  return (
    <div className="h-screen w-screen flex flex-col bg-[#09090B] text-[#F4F4F5] overflow-hidden select-none">
      {/* Slim 44px Desktop Studio Switcher Bar */}
      <header className="h-11 shrink-0 bg-[#121216] border-b border-white/[0.08] px-3.5 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        {/* Left: Brand + Active Venue */}
        <div className="justify-self-start flex items-center gap-2.5 min-w-0">
          <BrandLogo variant="topbar" />
          <span className="hidden lg:block h-4 w-px bg-white/[0.08]" />
          <span className="hidden lg:inline text-[11px] text-zinc-400 truncate max-w-[180px]">
            {data.venue?.name ?? 'Synced Builder Layout'}
          </span>
        </div>

        {/* Center: Builder | Live Ops | Insights Studio Switcher */}
        <div className="justify-self-center flex items-center p-0.5 rounded-full bg-[#09090B] border border-white/[0.09]">
          <button
            type="button"
            onClick={() => {
              const isSeparateDev = window.location.port === '5174';
              window.location.href = isSeparateDev ? 'http://localhost:5173/' : '/';
            }}
            className="flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-medium text-zinc-400 hover:text-white transition-colors cursor-pointer"
          >
            <Cpu className="w-3.5 h-3.5 text-cyan-400" />
            <span>Builder</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('live-ops')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
              tab === 'live-ops'
                ? 'bg-emerald-400 text-[#09090B] shadow-xs'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Radio className="w-3.5 h-3.5" />
            <span>Live Ops</span>
          </button>

          <button
            type="button"
            onClick={() => setTab('insights')}
            className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold transition-all cursor-pointer ${
              tab === 'insights'
                ? 'bg-orange-400 text-[#09090B] shadow-xs'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Insights &amp; Ads</span>
          </button>
        </div>

        {/* Right: Telemetry, Layout Sync & Sample Toggle */}
        <div className="justify-self-end flex items-center gap-1.5">
          <div className="hidden xl:flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#09090B] border border-white/[0.08] text-[11px] font-mono tabular-nums">
            <Clock className="w-3 h-3 text-cyan-400" />
            <span className="text-zinc-200">
              {formatFestivalTime(data.currentTimeS, data.venue?.gates_open_min)}
            </span>
            <span className="h-3 w-px bg-white/[0.1]" />
            <Flame className="w-3 h-3" style={{ color: peakColor }} />
            <span style={{ color: peakColor }}>{formatPpm2(peakPpm2)} p/m²</span>
            {data.alerts.length > 0 && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-red-500/20 text-red-300 text-[9px]">
                <AlertTriangle className="w-2.5 h-2.5" />
                {data.alerts.length}
              </span>
            )}
          </div>

          {data.dataMode === 'live' && !data.sampleOverride ? (
            <button
              type="button"
              onClick={data.overwriteWithSample}
              title="Preview Beach Please 2027 sample venue (does not change Builder layout)"
              className="hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/12 hover:bg-amber-500/22 border border-amber-500/35 text-[10px] font-mono text-amber-300 transition-colors cursor-pointer"
            >
              <FileDown className="w-3 h-3" />
              <span>Sample</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                if (data.dataMode !== 'live') data.setDataMode('live');
                data.restoreFromSimulator();
              }}
              title="Sync latest layout JSON from CAD Builder"
              className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/12 hover:bg-emerald-500/22 border border-emerald-500/35 text-[10px] font-mono text-emerald-300 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span className="hidden sm:inline">Sync Builder</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => data.setDataMode(data.dataMode === 'live' ? 'mock' : 'live')}
            title="Switch between LIVE (Builder JSON + Rust Engine) and MOCK sample"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#09090B] border border-white/[0.1] hover:border-white/[0.22] text-[10px] font-mono text-zinc-200 transition-colors cursor-pointer"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                data.dataMode === 'live' ? 'bg-emerald-400 animate-pulse' : 'bg-cyan-400'
              }`}
            />
            <span>{data.dataMode.toUpperCase()}</span>
          </button>
        </div>
      </header>

      {/* Active Full-Screen Workspace */}
      {tab === 'live-ops' ? (
        <LiveOpsView
          venue={data.venue}
          venueLoading={data.venueLoading}
          venueError={data.venueError}
          frameError={data.frameError}
          onRetryLoad={data.retryLoad}
          dataMode={
            data.dataMode === 'live' && !data.sampleOverride && data.liveSimSource === 'rust-live'
              ? 'live'
              : data.dataMode === 'live'
                ? 'mock'
                : data.dataMode
          }
          followLive={data.followLive}
          onToggleFollowLive={data.toggleFollowLive}
          timeline={data.timeline}
          sparkline={data.sparkline}
          currentTimeS={data.currentTimeS}
          onSeek={data.seekTo}
          onJumpPlus5Min={data.jumpPlus5Min}
          isPlaying={data.isPlaying}
          onTogglePlay={() => data.setIsPlaying((p) => !p)}
          speed={data.speed}
          onChangeSpeed={data.setSpeed}
          densityFrame={data.densityFrame}
          zonesMetrics={data.zonesMetrics}
          alerts={data.alerts}
          activeRoute={data.activeRoute}
          routeLoading={data.routeLoading}
          routeError={data.routeError}
          selectedAlternativeId={data.selectedAlternativeId}
          onSelectAlternative={data.setSelectedAlternativeId}
          onPlaceIncident={data.placeIncident}
          onClearIncident={data.clearIncident}
          directWheelZoom
        />
      ) : (
        <BusinessAdsView
          venue={data.venue}
          dataMode={data.dataMode}
          sparkline={data.sparkline}
          liveSyncTick={data.liveSyncTick}
          sampleOverride={data.sampleOverride}
          liveSimSource={data.liveSimSource}
          directWheelZoom
        />
      )}
    </div>
  );
}
