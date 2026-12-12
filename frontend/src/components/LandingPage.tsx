import { useRef, useState } from 'react';
import { Clock, FileJson, FolderOpen, ImagePlus, Infinity as InfinityIcon, Plus, Trash2, X } from 'lucide-react';
import { PRESETS } from '../presets/presets';
import { PhotoImportModal } from './PhotoImportModal';
import { TidewatchLogo } from './TidewatchLogo';
import {
  loadRecents,
  removeRecentProject,
  saveRecentProject,
  type RecentProject,
} from '../services/recents';
import { simClient } from '../services/simClient';
import { useFestivalStore } from '../store/useFestivalStore';
import type { FestivalLayout } from '../types/festival';

interface SizeTemplate {
  id: string;
  label: string;
  subtitle: string;
  width: number;
  height: number;
  infinite: boolean;
}

const SIZE_TEMPLATES: SizeTemplate[] = [
  { id: 'small', label: 'Small Venue', subtitle: '80 × 60 m (4,800 m²)', width: 80, height: 60, infinite: false },
  { id: 'standard', label: 'Standard Grounds', subtitle: '120 × 80 m (9,600 m²)', width: 120, height: 80, infinite: false },
  { id: 'large', label: 'Large Festival', subtitle: '200 × 140 m (28,000 m²)', width: 200, height: 140, infinite: false },
  { id: 'mega', label: 'Mega Site', subtitle: '300 × 200 m (60,000 m²)', width: 300, height: 200, infinite: false },
  { id: 'infinite', label: 'Infinite Canvas', subtitle: 'Unbounded open grid', width: 260, height: 180, infinite: true },
];

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(ts).toLocaleDateString();
}

export function LandingPage() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [recents, setRecents] = useState<RecentProject[]>(() => loadRecents());
  const [showNewModal, setShowNewModal] = useState(false);
  const [showPhotoModal, setShowPhotoModal] = useState(false);
  const [schemeName, setSchemeName] = useState('Untitled Scheme');
  const [selectedSizeId, setSelectedSizeId] = useState<string>('standard');
  const [customW, setCustomW] = useState(120);
  const [customH, setCustomH] = useState(80);

  const { loadPreset, loadLayout, setPage, setProjectName, setMode, setActiveTool, connected } = useFestivalStore();

  const handleSelectSizeTemplate = (tpl: SizeTemplate) => {
    setSelectedSizeId(tpl.id);
    setCustomW(tpl.width);
    setCustomH(tpl.height);
  };

  const handleCreateNewScheme = () => {
    const isInfinite = selectedSizeId === 'infinite';
    const w = Math.max(40, Math.min(500, Number(customW) || 120));
    const h = Math.max(40, Math.min(500, Number(customH) || 80));

    const halfW = Math.round(w / 2);
    const halfH = Math.round(h / 2);
    const stageW = Math.min(20, Math.max(12, Math.round(w * 0.13)));
    const stageH = Math.min(32, Math.max(16, Math.round(h * 0.3)));

    const layout: FestivalLayout = {
      width: isInfinite ? 260 : w,
      height: isInfinite ? 180 : h,
      // Centered around (0, 0) so all 4 quadrants of the UCS axes are buildable immediately
      site_boundary: isInfinite
        ? []
        : [
            { x: -halfW, y: -halfH },
            { x: halfW, y: -halfH },
            { x: halfW, y: halfH },
            { x: -halfW, y: halfH },
          ],
      stages: isInfinite
        ? []
        : [
            {
              id: 'stage-main',
              name: 'Main Stage',
              kind: 'main',
              x: halfW - stageW - 8,
              y: -Math.round(stageH / 2),
              width: stageW,
              height: stageH,
              capacity: 1200,
              popularity: 1.0,
              active: true,
            },
          ],
      fences: [],
      guards: [],
      ad_spots: [],
      gates: isInfinite
        ? []
        : [
            {
              id: 'gate-out-1',
              name: 'South Exit',
              kind: 'exit',
              x: 0,
              y: halfH - 6,
              width: 10,
              spawn_rate: 0,
            },
          ],
      config: {
        target_crowd_size: 1000,
        difficult_ratio: 0.3,
        injury_density_threshold: 4.5,
        injury_exposure_seconds: 2.5,
        speed_multiplier: 1.0,
      },
    };

    const name = schemeName.trim() || 'Untitled Scheme';
    setProjectName(name);
    loadLayout(layout, false);
    simClient.loadLayout(layout);
    setRecents(saveRecentProject(name, layout));
    setShowNewModal(false);
    setMode('edit');
    setActiveTool('select');
    setPage('workspace');
  };

  const openPreset = (presetId: string) => {
    const found = PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setProjectName(found.name);
    loadPreset(presetId);
    simClient.loadLayout(found.layout);
    setRecents(saveRecentProject(found.name, found.layout));
    setMode('edit');
    setActiveTool('select');
    setPage('workspace');
  };

  const openRecent = (item: RecentProject) => {
    setProjectName(item.name);
    loadLayout(item.layout, false);
    simClient.loadLayout(item.layout);
    setRecents(saveRecentProject(item.name, item.layout));
    setMode('edit');
    setActiveTool('select');
    setPage('workspace');
  };

  const handleImportFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as FestivalLayout;
        if (parsed && Array.isArray(parsed.stages) && Array.isArray(parsed.fences)) {
          const cleanName = file.name.replace(/\.json$/i, '');
          setProjectName(cleanName);
          loadLayout(parsed, false);
          simClient.loadLayout(parsed);
          setRecents(saveRecentProject(cleanName, parsed));
          setMode('edit');
          setActiveTool('select');
          setPage('workspace');
        } else {
          alert('Invalid festival JSON file.');
        }
      } catch {
        alert('Could not parse JSON file.');
      }
    };
    reader.readAsText(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleImportFile(file);
  };

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      className="h-screen w-screen bg-[#1e1e1e] text-[#d4d4d4] flex overflow-hidden select-none"
    >
      {/* Left Monocolor Action Sidebar */}
      <aside className="w-60 shrink-0 bg-[#252526] border-r border-[#333333] p-5 flex flex-col justify-between">
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-white">
              <TidewatchLogo className="w-5 h-5 text-white" />
              <span className="text-sm font-semibold tracking-[0.16em]">TIDEWATCH</span>
            </div>
            <span
              title={connected ? 'Rust engine connected' : 'Rust engine offline'}
              className={`w-2 h-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-neutral-500'}`}
            />
          </div>

          <div className="space-y-2">
            <button
              onClick={() => setShowNewModal(true)}
              className="w-full py-2 px-3 rounded-sm bg-[#383838] hover:bg-[#454545] text-white text-xs font-medium flex items-center gap-2 transition"
            >
              <Plus className="w-4 h-4" />
              New Scheme…
            </button>
            <button
              onClick={() => setShowPhotoModal(true)}
              className="w-full py-2 px-3 rounded-sm bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 text-xs font-medium flex items-center gap-2 transition"
            >
              <ImagePlus className="w-4 h-4 text-sky-400" />
              From Photo (AI / MCP)…
            </button>
            <button
              onClick={() => fileRef.current?.click()}
              className="w-full py-2 px-3 rounded-sm bg-transparent hover:bg-[#323233] border border-[#3e3e40] text-[#d4d4d4] text-xs font-medium flex items-center gap-2 transition"
            >
              <FolderOpen className="w-4 h-4" />
              Import JSON…
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleImportFile(file);
                e.target.value = '';
              }}
              className="hidden"
            />
          </div>

          <div className="space-y-1.5 pt-3 border-t border-[#333333]">
            <div className="text-[11px] font-medium text-[#8a8a8a] px-1">Templates</div>
            {PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => openPreset(p.id)}
                className="w-full text-left px-2 py-1.5 rounded-sm hover:bg-[#323233] text-xs text-[#cccccc] hover:text-white transition truncate"
              >
                {p.name}
              </button>
            ))}
          </div>
        </div>

        <div className="text-[11px] text-[#777777]">
          Drop a <span className="font-mono text-[#999999]">.json</span> scheme anywhere to open
        </div>
      </aside>

      {/* Right Main Area: Recent Schemes */}
      <main className="flex-1 p-8 overflow-y-auto">
        <div className="max-w-4xl space-y-5">
          <div className="flex items-center justify-between border-b border-[#303030] pb-3">
            <h1 className="text-sm font-medium text-[#e0e0e0] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#8a8a8a]" />
              Recent
            </h1>
            <span className="text-xs text-[#777777]">
              {recents.length} {recents.length === 1 ? 'file' : 'files'}
            </span>
          </div>

          {recents.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <FileJson className="w-8 h-8 text-[#555555] mx-auto" />
              <div className="text-xs text-[#8a8a8a]">
                No recent festival schemes yet. Create a new scheme, import a JSON, or pick a template.
              </div>
            </div>
          ) : (
            <div className="divide-y divide-[#2c2c2c] border border-[#303030] rounded-sm bg-[#232323]">
              {recents.map((item) => (
                <div
                  key={item.id}
                  onClick={() => openRecent(item)}
                  className="px-4 py-3 flex items-center justify-between hover:bg-[#2d2d2e] cursor-pointer transition group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <FileJson className="w-4 h-4 text-[#8a8a8a] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#e5e5e5] truncate">{item.name}</div>
                      <div className="text-[11px] text-[#808080] font-mono">
                        {item.stagesCount} stages · {item.fencesCount} fences · {item.adSpotsCount} ad spots
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-[11px] text-[#7a7a7a]">
                      {formatRelativeTime(item.updatedAt)}
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setRecents(removeRecentProject(item.id));
                      }}
                      title="Remove from Recent"
                      className="p-1 rounded-sm text-[#666666] hover:text-[#e5e5e5] hover:bg-[#3a3a3a] opacity-0 group-hover:opacity-100 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* New Scheme Modal (Photoshop-style Document Size Picker) */}
      {showNewModal && (
        <div
          onClick={() => setShowNewModal(false)}
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-[#252526] border border-[#3c3c3c] rounded-sm shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-[#333333] flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#e0e0e0]">
                New Tidewatch Scheme
              </span>
              <button
                onClick={() => setShowNewModal(false)}
                className="p-1 text-[#8a8a8a] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5">
              <label className="block text-xs">
                <span className="text-[#9e9e9e]">Scheme Name</span>
                <input
                  value={schemeName}
                  onChange={(e) => setSchemeName(e.target.value)}
                  className="mt-1.5 w-full bg-[#1e1e1e] border border-[#3e3e40] rounded-sm px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-[#6e6e70]"
                />
              </label>

              <div className="space-y-2">
                <div className="text-xs text-[#9e9e9e]">Land Template Size</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {SIZE_TEMPLATES.map((tpl) => {
                    const active = selectedSizeId === tpl.id;
                    return (
                      <button
                        key={tpl.id}
                        onClick={() => handleSelectSizeTemplate(tpl)}
                        className={`text-left p-2.5 rounded-sm border transition ${
                          active
                            ? 'bg-[#333336] border-[#909090] text-white'
                            : 'bg-[#1e1e1e] border-[#333333] text-[#c0c0c0] hover:border-[#555555]'
                        }`}
                      >
                        <div className="text-xs font-medium flex items-center gap-1.5">
                          {tpl.infinite && <InfinityIcon className="w-3.5 h-3.5 text-[#aaaaaa]" />}
                          {tpl.label}
                        </div>
                        <div className="text-[10px] font-mono text-[#888888] mt-0.5">
                          {tpl.subtitle}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedSizeId !== 'infinite' ? (
                <div className="grid grid-cols-2 gap-3 text-xs pt-1">
                  <label className="block">
                    <span className="text-[#9e9e9e]">Width (m)</span>
                    <input
                      type="number"
                      min={40}
                      max={500}
                      value={customW}
                      onChange={(e) => setCustomW(Number(e.target.value))}
                      className="mt-1 w-full bg-[#1e1e1e] border border-[#3e3e40] rounded-sm px-2.5 py-1.5 font-mono text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[#9e9e9e]">Height (m)</span>
                    <input
                      type="number"
                      min={40}
                      max={500}
                      value={customH}
                      onChange={(e) => setCustomH(Number(e.target.value))}
                      className="mt-1 w-full bg-[#1e1e1e] border border-[#3e3e40] rounded-sm px-2.5 py-1.5 font-mono text-white"
                    />
                  </label>
                </div>
              ) : (
                <p className="text-[11px] text-[#8a8a8a] leading-relaxed">
                  Starts with an unbounded open grid and no perimeter walls. You can still define a
                  custom land boundary anytime with <kbd className="text-[#d4d4d4]">B</kbd>.
                </p>
              )}
            </div>

            <div className="px-4 py-3 bg-[#1e1e1e] border-t border-[#333333] flex justify-end gap-2">
              <button
                onClick={() => setShowNewModal(false)}
                className="px-3.5 py-1.5 rounded-sm text-xs text-[#b0b0b0] hover:text-white hover:bg-[#2d2d30]"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateNewScheme}
                className="px-4 py-1.5 rounded-sm bg-[#e5e5e5] hover:bg-white text-[#1e1e1e] text-xs font-semibold transition"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}
      <PhotoImportModal
        open={showPhotoModal}
        onClose={() => setShowPhotoModal(false)}
        onImported={() => setRecents(loadRecents())}
      />
    </div>
  );
}
