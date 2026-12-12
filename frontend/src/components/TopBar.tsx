import { useRef } from 'react';
import {
  AlertTriangle,
  Compass,
  Download,
  Flame,
  HelpCircle,
  Maximize2,
  Pause,
  PencilRuler,
  Play,
  Redo2,
  RotateCcw,
  SlidersHorizontal,
  Undo2,
  Upload,
} from 'lucide-react';
import { PRESETS } from '../presets/presets';
import { saveRecentProject } from '../services/recents';
import { simClient } from '../services/simClient';
import { useFestivalStore } from '../store/useFestivalStore';
import type { FestivalLayout } from '../types/festival';
import { TidewatchLogo } from './TidewatchLogo';

export function TopBar() {
  const fileRef = useRef<HTMLInputElement>(null);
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
    loadPreset,
    loadLayout,
    updateConfig,
    showHeatmap,
    setShowHeatmap,
    showSettings,
    setShowSettings,
    setShowShortcuts,
    triggerFitView,
  } = useFestivalStore();

  const isRunning = telemetry?.running ?? false;
  const isEvacuating = telemetry?.evacuating ?? false;
  const isExploring = telemetry?.exploration_mode ?? Boolean(layout.config.exploration_mode);

  const switchToSimulate = () => {
    setMode('simulate');
    simClient.loadLayout(layout);
    simClient.start();
  };

  const switchToEdit = () => {
    simClient.pause();
    setMode('edit');
  };

  const handlePresetChange = (presetId: string) => {
    if (!presetId) return;
    loadPreset(presetId);
    const preset = PRESETS.find((p) => p.id === presetId);
    if (preset) {
      setProjectName(preset.name);
      simClient.loadLayout(preset.layout);
    }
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

  return (
    <header className="h-11 shrink-0 border-b border-[#2e2e32] bg-[#1f1f22] px-3 flex items-center justify-between gap-2 select-none">
      {/* Left: Logo (Home) + Editable Project Name + Mode Switch */}
      <div className="flex items-center gap-2">
        <button
          onClick={() => {
            simClient.pause();
            saveRecentProject(projectName.trim() || 'Untitled Scheme', layout);
            setPage('landing');
          }}
          title="Back to Home / Recent Files"
          className="flex items-center gap-1.5 pr-2 border-r border-[#333333] text-[#e5e5e5] hover:text-white transition"
        >
          <TidewatchLogo className="w-5 h-5 shrink-0" />
          <span className="text-[11px] font-semibold tracking-[0.16em] hidden lg:inline">
            TIDEWATCH
          </span>
        </button>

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
          className="w-36 sm:w-44 px-1.5 py-0.5 rounded-sm bg-transparent hover:bg-[#1e1e1e] focus:bg-[#1e1e1e] border border-transparent hover:border-[#3a3a3d] focus:border-[#666666] text-xs font-medium text-[#e5e5e5] focus:outline-none truncate transition"
        />

        <span className="text-[10px] font-mono text-[#7a7a7e] hidden xl:inline min-w-[44px]">
          {saveStatus === 'saving' ? 'Saving…' : 'Saved'}
        </span>

        <div className="flex rounded-md bg-[#161618] p-0.5 border border-[#34343a]">
          <button
            onClick={switchToEdit}
            title="Blueprint CAD Mode (Tab)"
            className={`px-3 py-1 rounded text-[11px] font-medium flex items-center gap-1.5 transition ${
              mode === 'edit' ? 'bg-[#e5e5e7] text-[#141416] shadow-sm' : 'text-[#9a9aa0] hover:text-white'
            }`}
          >
            <PencilRuler className="w-3 h-3" />
            CAD
          </button>
          <button
            onClick={switchToSimulate}
            title="Simulate Mode (Tab)"
            className={`px-3 py-1 rounded text-[11px] font-medium flex items-center gap-1.5 transition ${
              mode === 'simulate'
                ? 'bg-[#e5e5e7] text-[#141416] shadow-sm'
                : 'text-[#9a9aa0] hover:text-white'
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
            className="p-1.5 rounded-sm text-[#a0a0a0] hover:text-white hover:bg-[#333336] disabled:opacity-25"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={redo}
            disabled={future.length === 0}
            title="Redo (Ctrl+Y)"
            className="p-1.5 rounded-sm text-[#a0a0a0] hover:text-white hover:bg-[#333336] disabled:opacity-25"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <select
            defaultValue=""
            onChange={(e) => handlePresetChange(e.target.value)}
            className="ml-1 bg-[#1e1e1e] border border-[#3a3a3d] rounded-sm px-2 py-0.5 text-[11px] text-[#cccccc] focus:outline-none focus:border-[#666666]"
          >
            <option value="" disabled>
              Load Template…
            </option>
            {PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => (isRunning ? simClient.pause() : simClient.start())}
            title="Play / Pause (Space)"
            className={`px-2.5 py-0.5 rounded-sm text-[11px] font-medium flex items-center gap-1 border ${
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
            className="p-1 rounded-sm bg-[#1e1e1e] border border-[#3a3a3d] text-[#b0b0b0] hover:text-white"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <div className="flex items-center rounded-sm bg-[#1e1e1e] border border-[#3a3a3d] p-0.5">
            {[1, 2, 4].map((s) => (
              <button
                key={s}
                onClick={() => handleSpeed(s)}
                className={`px-1.5 py-0.5 text-[10px] rounded-sm font-mono ${
                  layout.config.speed_multiplier === s
                    ? 'bg-[#454548] text-white'
                    : 'text-[#8a8a8a] hover:text-white'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>

          <button
            onClick={() => {
              const next = !isExploring;
              updateConfig({ exploration_mode: next });
              simClient.setExplorationMode(next);
            }}
            title="Exploration Mode — Crowd freely explores & stays spread apart"
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1.5 border transition ${
              isExploring
                ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/60 shadow-sm'
                : 'bg-[#161618] text-[#a0a0a6] border-[#34343a] hover:text-white hover:border-[#4c4c54]'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            Explore
          </button>

          <button
            onClick={() => setShowHeatmap(!showHeatmap)}
            title="Toggle Thermal Heatmap Filter (H)"
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1.5 border transition ${
              showHeatmap
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/60 shadow-sm'
                : 'bg-[#161618] text-[#a0a0a6] border-[#34343a] hover:text-white hover:border-[#4c4c54]'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            Heatmap
          </button>

          <button
            onClick={() => simClient.setEvacuating(!isEvacuating)}
            className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1.5 border transition ${
              isEvacuating
                ? 'bg-red-700 text-white border-red-500'
                : 'bg-[#161618] text-red-400 border-[#34343a] hover:border-red-500/60'
            }`}
          >
            <AlertTriangle className="w-3 h-3" />
            {isEvacuating ? 'Evacuating' : 'Evacuate'}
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
          onClick={() => fileRef.current?.click()}
          title="Import Festival JSON"
          className="px-2 py-0.5 rounded-sm text-[11px] text-[#cccccc] hover:text-white bg-[#1e1e1e] border border-[#3a3a3d] flex items-center gap-1"
        >
          <Upload className="w-3 h-3" />
          <span className="hidden md:inline">Import</span>
        </button>
        <button
          onClick={handleExportJson}
          title="Export Festival JSON"
          className="px-2 py-0.5 rounded-sm text-[11px] text-[#cccccc] hover:text-white bg-[#1e1e1e] border border-[#3a3a3d] flex items-center gap-1"
        >
          <Download className="w-3 h-3" />
          <span className="hidden md:inline">Export</span>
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

        <div
          title={connected ? 'Rust Engine Online' : 'Rust Engine Offline'}
          className="ml-1 flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-[#1e1e1e] border border-[#333333] text-[10px] font-mono text-[#9e9e9e]"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-red-500'}`} />
          <span className="hidden md:inline">{connected ? 'RUST' : 'OFF'}</span>
        </div>
      </div>
    </header>
  );
}
