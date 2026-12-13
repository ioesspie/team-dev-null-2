import { useEffect, useState } from 'react';
import { TidewatchLogo } from '@sim/components/TidewatchLogo';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Flame,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Users,
  Zap,
} from 'lucide-react';
import { RISK_COLORS, classifyRisk } from '../constants';
import { useLiveStore } from '../state/useLiveStore';
import type { DataMode } from '../types/live';

export function LiveTopBar() {
  const dataMode = useLiveStore((s) => s.dataMode);
  const sourceStatus = useLiveStore((s) => s.sourceStatus);
  const lastUpdateMs = useLiveStore((s) => s.lastUpdateMs);
  const currentTick = useLiveStore((s) => s.currentTick);
  const alerts = useLiveStore((s) => s.alerts);
  const inspectorOpen = useLiveStore((s) => s.inspectorOpen);
  const inspectorTab = useLiveStore((s) => s.inspectorTab);
  const selectedZoneId = useLiveStore((s) => s.selectedZoneId);
  const lastCameraView = useLiveStore((s) => s.lastCameraView);

  const setDataMode = useLiveStore((s) => s.setDataMode);
  const retryLiveConnection = useLiveStore((s) => s.retryLiveConnection);
  const setInspectorOpen = useLiveStore((s) => s.setInspectorOpen);
  const setInspectorTab = useLiveStore((s) => s.setInspectorTab);
  const runC2ToC3Demo = useLiveStore((s) => s.runC2ToC3Demo);

  const [ageSec, setAgeSec] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setAgeSec(Math.max(0, Math.floor((Date.now() - lastUpdateMs) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [lastUpdateMs]);

  const totalAttendance = currentTick?.summary?.totalAttendance ?? 0;
  const peakDensity = currentTick?.summary?.peakDensity ?? 0;
  const peakRisk = classifyRisk(peakDensity);
  const criticalCount = alerts.filter((a) => a.severity === 'critical').length;

  const isUnifiedServe =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/live');
  const simBaseUrl = isUnifiedServe
    ? '/'
    : import.meta.env?.VITE_SIMULATOR_URL || 'http://localhost:5173';
  const backParams = new URLSearchParams();
  backParams.set('from', 'live');
  if (selectedZoneId) backParams.set('zone', selectedZoneId);
  if (lastCameraView) {
    backParams.set('zoom', lastCameraView.scale.toFixed(2));
  }
  const backToSimUrl = `${simBaseUrl}?${backParams.toString()}`;

  const statusConfig = {
    connected: {
      dot: 'bg-emerald-400',
      text: 'text-emerald-300',
      label: dataMode === 'live' ? 'LIVE' : 'OK',
    },
    stale: {
      dot: 'bg-amber-400',
      text: 'text-amber-300',
      label: 'STALE',
    },
    offline: {
      dot: 'bg-red-500',
      text: 'text-red-400',
      label: 'OFFLINE',
    },
  }[sourceStatus];

  const isEmbedded =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('embed') === 'true';

  return (
    <header className="h-11 shrink-0 border-b border-white/[0.08] bg-[#121216] px-3 flex items-center justify-between gap-2 select-none">
      {/* Left: Brand + Back to Simulator (hidden when embedded in Dashboard) + Mode Badge */}
      <div className="flex items-center gap-2 min-w-0">
        {!isEmbedded && (
          <>
            <div className="flex items-center gap-1.5 pr-2 border-r border-white/[0.08] text-[#e5e5e5]">
              <TidewatchLogo className="w-5 h-5 shrink-0" />
              <span className="text-[11px] font-semibold tracking-[0.16em] hidden lg:inline">
                TIDEWATCH
              </span>
            </div>

            <a
              href={backToSimUrl}
              title="Return to CAD & Crowd Physics Simulator (preserves session)"
              className="px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/[0.1] text-[11px] text-zinc-200 hover:text-white hover:border-white/[0.22] flex items-center gap-1 transition"
            >
              <ArrowLeft className="w-3 h-3" />
              <span className="hidden sm:inline">Builder</span>
            </a>
          </>
        )}

        {/* Subtle but unmistakable LIVE / MOCK / REPLAY indicator */}
        <div
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded-sm border text-[10px] font-mono font-semibold ${
            dataMode === 'live'
              ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
              : dataMode === 'replay'
                ? 'bg-sky-500/15 border-sky-500/45 text-sky-300'
                : 'bg-amber-500/12 border-amber-500/40 text-amber-300'
          }`}
          title={
            dataMode === 'live'
              ? 'Connected to Live Operational Feed'
              : dataMode === 'replay'
                ? 'Historical NPY Dataset Replay'
                : 'Simulated Mock Density Data (Not Real-World Live)'
          }
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              dataMode === 'live'
                ? 'bg-emerald-400 animate-pulse'
                : dataMode === 'replay'
                  ? 'bg-sky-400'
                  : 'bg-amber-400'
            }`}
          />
          <span>{dataMode === 'live' ? 'LIVE OPS' : dataMode === 'replay' ? 'REPLAY' : 'MOCK DATA'}</span>
        </div>

        {/* Workspace View Switcher: Live Ops | Business & Ads | ML Proof */}
        <div className="hidden md:flex rounded-md bg-[#161618] p-0.5 border border-[#34343a]">
          {(
            [
              { id: 'ops', label: 'Live Ops' },
              { id: 'ads', label: 'Business & Ads' },
              { id: 'proof', label: 'ML Proof' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setInspectorOpen(true);
                setInspectorTab(item.id);
              }}
              className={`px-2 py-0.5 rounded text-[10px] font-medium transition ${
                inspectorTab === item.id
                  ? item.id === 'ads'
                    ? 'bg-orange-500/25 text-orange-200 border border-orange-500/50'
                    : 'bg-[#34343c] text-white'
                  : 'text-[#8e8e94] hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Center: Operational KPIs */}
      <div className="flex items-center gap-2 lg:gap-3 text-xs">
        <div
          className="flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-[#161618] border border-[#2e2e34]"
          title="Estimated total venue attendance inside camera coverage"
        >
          <Users className="w-3.5 h-3.5 text-sky-400" />
          <span className="font-mono font-semibold text-white">
            {totalAttendance.toLocaleString()}
          </span>
          <span className="text-[10px] text-[#7a7a7e] hidden xl:inline">ppl</span>
        </div>

        <div
          className="flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-[#161618] border border-[#2e2e34]"
          title="Peak cell crowd density across venue"
        >
          <Flame className="w-3.5 h-3.5" style={{ color: RISK_COLORS[peakRisk].hex }} />
          <span
            className="font-mono font-semibold"
            style={{ color: RISK_COLORS[peakRisk].hex }}
          >
            {peakDensity.toFixed(2)}
          </span>
          <span className="text-[10px] text-[#7a7a7e] hidden xl:inline">p/m²</span>
        </div>

        <button
          type="button"
          onClick={() => {
            setInspectorOpen(true);
            setInspectorTab('ops');
          }}
          title="Active crowd safety alerts"
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded-sm border font-mono text-xs transition ${
            criticalCount > 0
              ? 'bg-red-950/60 border-red-500/60 text-red-300'
              : alerts.length > 0
                ? 'bg-amber-950/40 border-amber-500/50 text-amber-300'
                : 'bg-[#161618] border-[#2e2e34] text-[#9e9ea4]'
          }`}
        >
          <AlertTriangle className="w-3.5 h-3.5" />
          <span className="font-semibold">{alerts.length}</span>
          <span className="text-[10px] hidden xl:inline">alerts</span>
        </button>

        <div
          className="flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-[#161618] border border-[#2e2e34]"
          title="Festival operational clock (20:00 -> 23:30)"
        >
          <Clock className="w-3.5 h-3.5 text-[#a0a0a6]" />
          <span className="font-mono font-semibold text-white">
            {currentTick?.festivalTime ?? '20:00'}
          </span>
        </div>
      </div>

      {/* Right: Demo Trigger + Data Mode Switch + Source Health + Inspector Toggle */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => void runC2ToC3Demo()}
          title="Run deterministic 21:35 Central Spine (C2) bottleneck & automatic C3 reroute demo"
          className="px-2 py-1 rounded-sm bg-amber-500/15 border border-amber-500/50 text-amber-300 hover:bg-amber-500/25 text-[10px] font-mono font-semibold flex items-center gap-1 transition"
        >
          <Zap className="w-3 h-3" />
          <span className="hidden md:inline">21:35 Reroute Demo</span>
        </button>

        {/* Data Mode Switcher: MOCK | REPLAY | LIVE */}
        <div className="flex rounded-md bg-[#161618] p-0.5 border border-[#34343a]">
          {(['mock', 'replay', 'live'] as DataMode[]).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => void setDataMode(m)}
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-semibold uppercase transition ${
                dataMode === m
                  ? 'bg-[#e5e5e7] text-[#141416] shadow-sm'
                  : 'text-[#8e8e94] hover:text-white'
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        {/* Source Status & Last Update Age */}
        <div
          className="flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-[#161618] border border-[#333338] text-[10px] font-mono"
          title={`Source status: ${sourceStatus.toUpperCase()} · Last update ${ageSec}s ago`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${statusConfig.dot}`} />
          <span className={statusConfig.text}>{statusConfig.label}</span>
          <span className="text-[#7a7a7e] hidden lg:inline">{ageSec}s</span>
          {sourceStatus !== 'connected' && (
            <button
              type="button"
              onClick={() => void retryLiveConnection()}
              title="Retry connection"
              className="ml-0.5 text-[#cccccc] hover:text-white"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setInspectorOpen(!inspectorOpen)}
          title={inspectorOpen ? 'Collapse Inspector' : 'Expand Inspector'}
          className="p-1.5 rounded-sm text-[#a0a0a6] hover:text-white hover:bg-[#303036]"
        >
          {inspectorOpen ? (
            <PanelRightClose className="w-4 h-4" />
          ) : (
            <PanelRightOpen className="w-4 h-4" />
          )}
        </button>
      </div>
    </header>
  );
}
