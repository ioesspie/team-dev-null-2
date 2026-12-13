import { useEffect, useRef, useState } from 'react';
import { TidewatchLogo } from '@sim/components/TidewatchLogo';
import type { FestivalLayout } from '@sim/types/festival';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Flame,
  PanelRightClose,
  PanelRightOpen,
  Upload,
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
  const selectedZoneId = useLiveStore((s) => s.selectedZoneId);
  const lastCameraView = useLiveStore((s) => s.lastCameraView);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const setDataMode = useLiveStore((s) => s.setDataMode);
  const importLayoutJson = useLiveStore((s) => s.importLayoutJson);
  const setInspectorOpen = useLiveStore((s) => s.setInspectorOpen);
  const runC2ToC3Demo = useLiveStore((s) => s.runC2ToC3Demo);
  const addToast = useLiveStore((s) => s.addToast);

  const handleImportJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result)) as
          | FestivalLayout
          | { name?: string; projectName?: string; layout?: FestivalLayout };
        const layout =
          raw && typeof raw === 'object' && 'layout' in raw && raw.layout
            ? raw.layout
            : (raw as FestivalLayout);
        const name =
          (raw && typeof raw === 'object' && ('projectName' in raw ? raw.projectName : 'name' in raw ? raw.name : undefined)) ||
          file.name.replace(/\.json$/i, '');
        void importLayoutJson(layout, name);
      } catch {
        addToast('error', 'Invalid JSON file', 'Could not parse the selected festival layout.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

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
      {/* Left: Brand + Back to Simulator (hidden when embedded in Dashboard) */}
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

        <div
          title="Active crowd safety alerts"
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded-sm border font-mono text-xs ${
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
        </div>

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

      {/* Right: Import JSON + Demo Trigger + Source Health + Inspector Toggle */}
      <div className="flex items-center gap-1.5">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={handleImportJsonFile}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Import festival layout JSON file"
          className="px-2 py-1 rounded-sm bg-[#161618] border border-[#34343a] text-[#d4d4d8] hover:text-white hover:border-[#52525c] text-[10px] font-mono font-semibold flex items-center gap-1 transition cursor-pointer"
        >
          <Upload className="w-3 h-3 text-cyan-400" />
          <span className="hidden sm:inline">Import JSON</span>
        </button>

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
