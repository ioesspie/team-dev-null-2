import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Compass,
  Download,
  Eye,
  EyeOff,
  Flame,
  HelpCircle,
  ImagePlus,
  Layers,
  Maximize2,
  Pause,
  PencilRuler,
  Play,
  Radio,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  Upload,
} from 'lucide-react';
import { saveRecentProject } from '../services/recents';
import { simClient } from '../services/simClient';
import { syncLiveLayout } from '../services/statsClient';
import { getMaxCrowdSize, isEmbedMode, type SimLayerVisibility, useFestivalStore } from '../store/useFestivalStore';
import type { FestivalLayout, FestivalScenario } from '../types/festival';
import { PhotoImportModal } from './PhotoImportModal';
import { TidewatchLogo } from './TidewatchLogo';

export function TopBar() {
  const fileRef = useRef<HTMLInputElement>(null);
  const layersMenuRef = useRef<HTMLDivElement>(null);
  const [showLayersMenu, setShowLayersMenu] = useState(false);
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [liveAppUrl, setLiveAppUrl] = useState<string>(
    (import.meta.env.VITE_LIVE_URL as string | undefined) || 'http://localhost:5175',
  );
  const {
    layout,
    projectName,
    setProjectName,
    saveStatus,
    mode,
    setPage,
    setMode,
    connected,
    telemetry,
    past,
    future,
    undo,
    redo,
    loadLayout,
    updateConfig,
    showHeatmap,
    setShowHeatmap,
    simLayers,
    toggleSimLayer,
    resetSimLayers,
    showSettings,
    setShowSettings,
    setShowShortcuts,
    triggerFitView,
  } = useFestivalStore();

  useEffect(() => {
    if (import.meta.env.VITE_DESKTOP_APP === 'true' || import.meta.env.VITE_LIVE_URL) return;
    // If served from the unified Rust backend (:3001), Live Ops is hosted at /live/
    if (window.location.port === '3001') {
      setLiveAppUrl('/live/');
      return;
    }
    // In dev mode, prefer standalone `live` app (:5175); otherwise use unified Rust :3001/live/
    // (Never route to :5174, which is the presentation dashboard.)
    fetch('http://localhost:5175', { mode: 'no-cors', cache: 'no-store' })
      .then(() => setLiveAppUrl('http://localhost:5175'))
      .catch(() => setLiveAppUrl('http://localhost:3001/live/'));
  }, []);

  useEffect(() => {
    if (!showLayersMenu) return;
    const onDown = (e: MouseEvent) => {
      if (layersMenuRef.current && !layersMenuRef.current.contains(e.target as Node)) {
        setShowLayersMenu(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [showLayersMenu]);

  const layerItems: { key: keyof SimLayerVisibility; label: string }[] =
    mode === 'edit'
      ? [
          { key: 'roads', label: 'Roads' },
          { key: 'areaZones', label: 'Zone Areas' },
          { key: 'zones', label: 'Ranges / Radii' },
          { key: 'stages', label: 'Stages' },
          { key: 'fences', label: 'Fences & Gates' },
          { key: 'staff', label: 'Guards & Medics' },
          { key: 'adSpots', label: 'Attractions & Ads' },
        ]
      : [
          { key: 'crowd', label: 'Crowd' },
          { key: 'roads', label: 'Roads' },
          { key: 'areaZones', label: 'Zone Areas' },
          { key: 'zones', label: 'Ranges / Radii' },
          { key: 'stages', label: 'Stages' },
          { key: 'fences', label: 'Fences & Gates' },
          { key: 'staff', label: 'Guards & Medics' },
          { key: 'adSpots', label: 'Attractions & Ads' },
          { key: 'incidents', label: 'Alarms / Incidents' },
        ];

  const hiddenLayerCount = layerItems.filter((item) => !simLayers[item.key]).length;

  const layersDropdown = (
    <div ref={layersMenuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setShowLayersMenu((v) => !v)}
        title="Show or hide layers (roads, zones, ranges, stages, fences, staff)"
        className={`px-1.5 py-0.5 rounded-sm text-[10px] font-medium flex items-center gap-1 border transition ${
          hiddenLayerCount > 0 || showLayersMenu
            ? 'bg-sky-500/20 text-sky-200 border-sky-500/60'
            : 'bg-[#161618] text-[#a0a0a6] border-[#34343a] hover:text-white'
        }`}
      >
        <Layers className="w-3 h-3" />
        <span className="hidden lg:inline">{mode === 'edit' ? 'Layers' : 'View'}</span>
        {hiddenLayerCount > 0 && (
          <span className="px-1 rounded bg-sky-500/30 text-[9px] font-mono text-sky-100">
            -{hiddenLayerCount}
          </span>
        )}
      </button>
      {showLayersMenu && (
        <div className="absolute right-0 top-full mt-1.5 w-52 rounded-md border border-[#3c3c44] bg-[#202024]/98 backdrop-blur-md shadow-2xl p-1.5 z-50">
          <div className="flex items-center justify-between px-2 py-1 border-b border-[#323236] mb-1">
            <span className="text-[9px] font-mono uppercase tracking-wider text-[#8e8e93]">
              {mode === 'edit' ? 'CAD Visibility Layers' : 'Visualizer Layers'}
            </span>
            {hiddenLayerCount > 0 && (
              <button
                type="button"
                onClick={resetSimLayers}
                className="text-[9.5px] text-sky-400 hover:text-sky-300 font-medium"
              >
                Show All
              </button>
            )}
          </div>
          {layerItems.map((item) => {
            const visible = simLayers[item.key];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => toggleSimLayer(item.key)}
                className={`w-full flex items-center justify-between px-2 py-1 rounded-sm text-[11px] transition ${
                  visible
                    ? 'text-[#e4e4e7] hover:bg-[#2c2c32]'
                    : 'text-[#6e6e74] hover:bg-[#2a2a30] line-through'
                }`}
              >
                <span>{item.label}</span>
                {visible ? (
                  <Eye className="w-3.5 h-3.5 text-sky-400" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5 text-[#5a5a60]" />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  const isRunning = telemetry?.running ?? false;
  const isEvacuating = telemetry?.evacuating ?? false;
  const isExploring = telemetry?.exploration_mode ?? Boolean(layout.config.exploration_mode);
  const activeScenario: FestivalScenario =
    telemetry?.scenario ?? layout.config.scenario ?? 'normal';

  const switchToSimulate = () => {
    setMode('simulate');
    simClient.loadLayout(layout);
    simClient.start();
  };

  const switchToEdit = () => {
    simClient.pause();
    setMode('edit');
  };

  const handleExportJson = () => {
    const clean = projectName.trim() || 'tidewatch-scheme';
    saveRecentProject(clean, layout);
    const slug = clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'tidewatch-scheme';
    const blob = new Blob([JSON.stringify(layout, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as FestivalLayout;
        if (parsed && Array.isArray(parsed.stages) && Array.isArray(parsed.fences)) {
          const importedName = file.name.replace(/\.json$/i, '');
          setProjectName(importedName);
          saveRecentProject(importedName, parsed);
          loadLayout(parsed);
          simClient.loadLayout(parsed);
        }
      } catch {
        alert('Invalid festival JSON file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleSpeed = (mult: number) => {
    updateConfig({ speed_multiplier: mult });
    simClient.setSpeed(mult);
  };

  const embedded = isEmbedMode();

  return (
    <header className="h-11 shrink-0 border-b border-white/[0.08] bg-[#121216] px-3 flex items-center justify-between gap-2 select-none">
      {/* Left: Logo (Standalone only) + Editable Project Name + Mode Switch */}
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        {!embedded && (
          <button
            onClick={() => {
              simClient.pause();
              saveRecentProject(projectName.trim() || 'Untitled Scheme', layout);
              setPage('landing');
            }}
            title="Back to Home / Recent Files"
            className="flex items-center gap-1 pr-2 border-r border-white/[0.08] text-[#e5e5e5] hover:text-white transition cursor-pointer"
          >
            <TidewatchLogo className="w-4 h-4 shrink-0" />
            <span className="text-[10px] font-semibold tracking-[0.14em] hidden 2xl:inline">
              TIDEWATCH
            </span>
          </button>
        )}

        <input
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          onBlur={() => {
            const clean = projectName.trim() || 'Untitled Scheme';
            setProjectName(clean);
            saveRecentProject(clean, layout);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
          title="Click to rename current project"
          className="w-24 sm:w-28 px-1.5 py-0.5 rounded bg-transparent hover:bg-white/[0.05] focus:bg-[#09090B] border border-transparent hover:border-white/[0.1] focus:border-cyan-400/50 text-[11px] font-medium text-zinc-100 focus:outline-none truncate transition"
        />

        <span className="text-[10px] font-mono text-zinc-500 hidden 2xl:inline min-w-[40px]">
          {saveStatus === 'saving' ? 'Saving…' : 'Saved'}
        </span>

        <div className="flex rounded-full bg-[#09090B] p-0.5 border border-white/[0.09]">
          <button
            onClick={switchToEdit}
            title="Blueprint CAD Mode (Tab)"
            className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold flex items-center gap-1 transition cursor-pointer ${
              mode === 'edit' ? 'bg-white text-[#09090B] shadow-xs' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <PencilRuler className="w-3 h-3" />
            CAD
          </button>
          <button
            onClick={switchToSimulate}
            title="Simulate Mode (Tab)"
            className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold flex items-center gap-1 transition cursor-pointer ${
              mode === 'simulate'
                ? 'bg-cyan-400 text-[#09090B] shadow-xs'
                : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Play className="w-3 h-3" />
            SIM
          </button>
        </div>
      </div>

      {/* Center: Edit tools OR Sim Playback */}
      {mode === 'edit' ? (
        <div className="flex items-center gap-1">
          <button
            onClick={undo}
            disabled={past.length === 0}
            title="Undo (Ctrl+Z)"
            className="px-2 py-1 rounded-sm text-[11px] font-medium text-[#cccccc] hover:text-white hover:bg-[#333336] disabled:opacity-30 disabled:pointer-events-none flex items-center gap-1 border border-transparent hover:border-[#454548]"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Undo
          </button>
          <button
            onClick={redo}
            disabled={future.length === 0}
            title="Redo (Ctrl+Y)"
            className="px-2 py-1 rounded-sm text-[11px] font-medium text-[#cccccc] hover:text-white hover:bg-[#333336] disabled:opacity-30 disabled:pointer-events-none flex items-center gap-1 border border-transparent hover:border-[#454548]"
          >
            <Redo2 className="w-3.5 h-3.5" />
            Redo
          </button>
          <div className="h-4 w-px bg-[#34343a] mx-1" />
          {layersDropdown}
        </div>
      ) : (
        <div className="flex items-center gap-1 min-w-0">
          <button
            onClick={() => (isRunning ? simClient.pause() : simClient.start())}
            title="Play / Pause (Space)"
            className={`px-2 py-0.5 rounded-sm text-[10px] font-medium flex items-center gap-1 border shrink-0 ${
              isRunning
                ? 'bg-[#333336] text-white border-[#555555]'
                : 'bg-[#e5e5e5] text-[#1e1e1e] border-[#e5e5e5]'
            }`}
          >
            {isRunning ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            {isRunning ? 'Pause' : 'Play'}
          </button>

          <button
            onClick={() => {
              simClient.loadLayout(layout);
              simClient.reset();
            }}
            title="Reset Simulation"
            className="p-1 rounded-sm bg-[#1e1e1e] border border-[#3a3a3d] text-[#b0b0b0] hover:text-white shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
          </button>

          <div className="flex items-center rounded-sm bg-[#1e1e1e] border border-[#3a3a3d] p-0.5 shrink-0">
            {[1, 2, 4, 8, 16].map((s) => (
              <button
                key={s}
                onClick={() => handleSpeed(s)}
                className={`px-1 py-0.5 text-[10px] rounded-sm font-mono ${
                  layout.config.speed_multiplier === s
                    ? 'bg-[#454548] text-white'
                    : 'text-[#8a8a8a] hover:text-white'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>

          <label
            title={`Target number of attendees to spawn (max ${getMaxCrowdSize(5000)})`}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded-sm bg-[#161618] border border-[#34343a] text-[10px] text-[#a0a0a6] shrink-0"
          >
            <span>Ppl</span>
            <input
              type="number"
              min={10}
              max={getMaxCrowdSize(5000)}
              step={10}
              value={layout.config.target_crowd_size}
              onChange={(e) => {
                const maxPpl = getMaxCrowdSize(5000);
                const raw = Number(e.target.value);
                const val = Math.max(10, Math.min(maxPpl, Number.isFinite(raw) ? raw : 10));
                if (raw > maxPpl) {
                  e.currentTarget.value = String(val);
                }
                updateConfig({ target_crowd_size: val });
                simClient.updateConfig({ ...layout.config, target_crowd_size: val });
              }}
              onBlur={(e) => {
                const maxPpl = getMaxCrowdSize(5000);
                const raw = Number(e.target.value);
                const val = Math.max(10, Math.min(maxPpl, Number.isFinite(raw) ? raw : 10));
                e.currentTarget.value = String(val);
                if (val !== layout.config.target_crowd_size) {
                  updateConfig({ target_crowd_size: val });
                  simClient.updateConfig({ ...layout.config, target_crowd_size: val });
                }
              }}
              className="w-11 bg-transparent text-white font-mono text-[10px] text-right focus:outline-none"
            />
          </label>

          <button
            onClick={() => {
              const next = !isExploring;
              updateConfig({ exploration_mode: next });
              simClient.setExplorationMode(next);
            }}
            title="Exploration Mode — Crowd freely explores & stays spread apart"
            className={`px-1.5 py-0.5 rounded-sm text-[10px] font-medium flex items-center gap-1 border transition shrink-0 ${
              isExploring
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/60'
                : 'bg-[#161618] text-[#a0a0a6] border-[#34343a] hover:text-white'
            }`}
          >
            <Compass className="w-3 h-3" />
            <span className="hidden lg:inline">Explore</span>
          </button>

          <button
            onClick={() => setShowHeatmap(!showHeatmap)}
            title="Toggle Thermal Heatmap Filter (H)"
            className={`px-1.5 py-0.5 rounded-sm text-[10px] font-medium flex items-center gap-1 border transition shrink-0 ${
              showHeatmap
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/60'
                : 'bg-[#161618] text-[#a0a0a6] border-[#34343a] hover:text-white'
            }`}
          >
            <Flame className="w-3 h-3" />
            <span className="hidden lg:inline">Heat</span>
          </button>

          {/* Visibility / Hide Layers Dropdown */}
          {layersDropdown}

          <select
            value={activeScenario}
            onChange={(e) => {
              const next = e.target.value as FestivalScenario;
              updateConfig({ scenario: next });
              simClient.setScenario(next);
            }}
            title="Live Festival Crowd Scenario"
            className={`px-1.5 py-0.5 rounded-sm text-[10px] font-medium border focus:outline-none transition max-w-[104px] shrink-0 ${
              activeScenario === 'normal'
                ? 'bg-[#161618] text-[#cccccc] border-[#34343a]'
                : activeScenario === 'panic_stampede'
                  ? 'bg-red-950/60 text-red-300 border-red-500/60'
                  : 'bg-violet-950/50 text-violet-200 border-violet-500/60'
            }`}
          >
            <option value="normal">Normal Flow</option>
            <option value="headliner_rush">Headliner Rush</option>
            <option value="weather_storm">Weather Storm</option>
            <option value="stage_changeover">Changeover</option>
            <option value="panic_stampede">Stampede</option>
            <option value="heatwave">Heatwave</option>
            <option value="vip_spillover">VIP Spillover</option>
          </select>

          <button
            onClick={() => simClient.triggerIncident()}
            title="Spawn a problematic-people incident (fight / shoving / disturbance)"
            className="px-1.5 py-0.5 rounded-sm text-[10px] font-medium flex items-center gap-1 border bg-[#161618] text-amber-300 border-[#34343a] hover:border-amber-500/60 transition shrink-0"
          >
            +Event
          </button>

          <button
            onClick={() => simClient.setEvacuating(!isEvacuating)}
            title="Trigger Emergency Evacuation"
            className={`px-1.5 py-0.5 rounded-sm text-[10px] font-medium flex items-center gap-1 border transition shrink-0 ${
              isEvacuating
                ? 'bg-red-700 text-white border-red-500'
                : 'bg-[#161618] text-red-400 border-[#34343a] hover:border-red-500/60'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            <span>{isEvacuating ? 'Evac!' : 'Evac'}</span>
          </button>
        </div>
      )}

      {/* Right: Fit, Import/Export JSON, Settings, Hotkeys, Engine Dot */}
      <div className="flex items-center gap-1">
        <button
          onClick={triggerFitView}
          title="Zoom to Fit (0)"
          className="p-1.5 rounded-sm text-[#a0a0a0] hover:text-white hover:bg-[#333336]"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => setShowPhotoModal(true)}
          title="Import Scheme from Photo (Gemini AI) / MCP Server"
          className="px-1.5 py-0.5 rounded-sm text-[10px] text-sky-300 hover:text-white bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/40 flex items-center gap-1 transition"
        >
          <ImagePlus className="w-3 h-3" />
          <span className="hidden xl:inline">Photo AI</span>
        </button>
        <button
          onClick={() => fileRef.current?.click()}
          title="Import Festival JSON"
          className="px-1.5 py-0.5 rounded-sm text-[10px] text-[#cccccc] hover:text-white bg-[#1e1e1e] border border-[#3a3a3d] flex items-center gap-1"
        >
          <Upload className="w-3 h-3" />
          <span className="hidden xl:inline">Import</span>
        </button>
        <button
          onClick={handleExportJson}
          title="Export Festival JSON"
          className="px-1.5 py-0.5 rounded-sm text-[10px] text-[#cccccc] hover:text-white bg-[#1e1e1e] border border-[#3a3a3d] flex items-center gap-1"
        >
          <Download className="w-3 h-3" />
          <span className="hidden xl:inline">Export</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          onChange={handleImportJson}
          className="hidden"
        />

        {mode === 'edit' && (
          <button
            onClick={() => setShowSettings(!showSettings)}
            title="Simulation Settings"
            className={`p-1.5 rounded-sm transition ${
              showSettings
                ? 'bg-[#3e3e42] text-white'
                : 'text-[#a0a0a0] hover:text-white hover:bg-[#333336]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
        )}

        <button
          onClick={() => setShowShortcuts(true)}
          title="Keyboard Shortcuts (?)"
          className="p-1.5 rounded-sm text-[#a0a0a0] hover:text-white hover:bg-[#333336]"
        >
          <HelpCircle className="w-3.5 h-3.5" />
        </button>

        {!embedded && (
          <button
            onClick={() => {
              simClient.loadLayout(layout);
              void syncLiveLayout(layout);
              const payload = encodeURIComponent(
                JSON.stringify({ name: projectName || 'Builder Layout', layout }),
              );
              if (import.meta.env.VITE_DESKTOP_APP === 'true' || liveAppUrl.startsWith('/')) {
                window.location.href = `/live/#layout=${payload}`;
                return;
              }
              const sep = liveAppUrl.includes('#') ? '&' : '#';
              window.open(`${liveAppUrl}${sep}layout=${payload}`, '_blank', 'noopener,noreferrer');
            }}
            title="Switch to standalone Live Ops with the current layout"
            className="ml-1 flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[10px] font-mono font-semibold text-emerald-300 transition cursor-pointer"
          >
            <Radio className="w-3 h-3 text-emerald-400" />
            <span>Live Ops</span>
          </button>
        )}

        <div
          title={connected ? 'Rust Engine Online' : 'Rust Engine Offline'}
          className="ml-1 flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#09090B] border border-white/[0.1] text-[10px] font-mono text-zinc-300"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-400 animate-pulse' : 'bg-red-500'}`} />
          <span className="hidden md:inline">{connected ? 'RUST' : 'OFF'}</span>
        </div>
      </div>
      <PhotoImportModal open={showPhotoModal} onClose={() => setShowPhotoModal(false)} />
    </header>
  );
}
