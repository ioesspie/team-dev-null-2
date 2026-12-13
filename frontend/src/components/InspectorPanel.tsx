import {
  Compass,
  Cross,
  HeartPulse,
  Plus,
  RotateCcw,
  RotateCw,
  Scissors,
  Shield,
  Siren,
  Trash2,
  X,
} from 'lucide-react';
import { simClient } from '../services/simClient';
import { EMBED_MAX_CROWD_SIZE, isEmbedMode, useFestivalStore } from '../store/useFestivalStore';
import { CadSlider, CadStepper } from './CadControls';
import { defaultAttractionCapacity } from '../utils/attractions';

const radToDeg = (rad: number): number => {
  let d = Math.round(((rad * 180) / Math.PI) % 360);
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d === 0 ? 0 : d;
};

const degToRad = (deg: number): number => (deg * Math.PI) / 180;

export function InspectorPanel() {
  const {
    layout,
    selectedId,
    selectedIds,
    selectedEdge,
    editingRouteGuardId,
    setEditingRouteGuardId,
    setSelectedId,
    setSelectedIds,
    setSelectedEdge,
    showSettings,
    setShowSettings,
    updateLand,
    deleteLand,
    updateZone,
    deleteZone,
    updateStage,
    updateFence,
    updateFenceMeta,
    deleteFenceEdge,
    updateRoad,
    updateRoadEdgeWidth,
    updateGuard,
    updateAdSpot,
    updateGate,
    updateConfig,
    deleteEntity,
    deleteEntities,
    rotateSelectedBy,
  } = useFestivalStore();

  if (selectedIds.length === 0 && !selectedEdge && !showSettings) {
    return null;
  }

  const stage = layout.stages.find((s) => s.id === selectedId);
  const guard = layout.guards.find((g) => g.id === selectedId);
  const adSpot = layout.ad_spots.find((a) => a.id === selectedId);
  const gate = layout.gates.find((g) => g.id === selectedId);
  const fence = layout.fences.find((f) => f.id === selectedId);
  const road = (layout.roads ?? []).find((r) => r.id === selectedId);
  const selectedZone = (layout.zones ?? []).find((z) => z.id === selectedId);
  const selectedLand =
    layout.lands?.find((l) => l.id === selectedId) ??
    (selectedId === '__site_boundary__' && layout.lands?.[0] ? layout.lands[0] : undefined);
  const edgeFence = selectedEdge
    ? layout.fences.find((f) => f.id === selectedEdge.fenceId)
    : undefined;

  const zoneArea = (() => {
    const p = selectedZone?.points;
    if (!p || p.length < 3) return 0;
    let sum = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return Math.abs(sum) / 2;
  })();

  const landArea = (() => {
    const p = selectedLand?.points;
    if (!p || p.length < 3) return 0;
    let sum = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      sum += a.x * b.y - b.x * a.y;
    }
    return Math.abs(sum) / 2;
  })();

  const temperamentLabel =
    layout.config.difficult_ratio < 0.25
      ? 'Calm (Mostly Easygoing)'
      : layout.config.difficult_ratio < 0.55
        ? 'Balanced Mix'
        : 'Rowdy (Many Difficult)';

  const inputClass =
    'mt-1 w-full rounded-md bg-[#161618] border border-[#36363c] px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-sky-400/70 transition';

  return (
    <aside className="w-64 shrink-0 border-l border-[#2e2e32] bg-[#1f1f22] p-3 overflow-y-auto space-y-4 text-[#d4d4d4] select-none">
      {selectedIds.length > 1 && (
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#e5e5e5]">
              {selectedIds.length} Items Selected
            </h2>
            <button
              onClick={() => setSelectedIds([])}
              className="p-1 rounded-sm text-[#8a8a8a] hover:text-white hover:bg-[#333336]"
              title="Clear Selection"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-[#9e9e9e] leading-relaxed">
            Drag center node for XY move, X/Y arrows for axis lock, or the NE handle to rotate as a
            group.
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={() => rotateSelectedBy(-Math.PI / 12)}
              className="py-1.5 rounded-sm bg-[#1e1e1e] hover:bg-[#323234] border border-[#3e3e40] text-[#e0e0e0] font-mono text-[11px] flex items-center justify-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              -15°
            </button>
            <button
              onClick={() => rotateSelectedBy(Math.PI / 12)}
              className="py-1.5 rounded-sm bg-[#1e1e1e] hover:bg-[#323234] border border-[#3e3e40] text-[#e0e0e0] font-mono text-[11px] flex items-center justify-center gap-1"
            >
              <RotateCw className="w-3 h-3" />
              +15°
            </button>
          </div>
          <button
            onClick={() => deleteEntities(selectedIds)}
            className="w-full py-1.5 rounded-sm bg-[#1e1e1e] hover:bg-red-950/60 border border-red-500/40 text-red-400 font-medium flex items-center justify-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete {selectedIds.length} Items
          </button>
        </div>
      )}

      {selectedEdge && edgeFence && edgeFence.points[selectedEdge.edgeIndex] && edgeFence.points[selectedEdge.edgeIndex + 1] && (
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#e5e5e5]">
              Fence Edge
            </h2>
            <div className="flex items-center gap-1">
              <button
                onClick={() => deleteFenceEdge(selectedEdge.fenceId, selectedEdge.edgeIndex)}
                className="p-1 rounded-sm text-red-400 hover:bg-red-500/15"
                title="Delete Edge (Del)"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setSelectedEdge(null)}
                className="p-1 rounded-sm text-[#8a8a8a] hover:text-white hover:bg-[#333336]"
                title="Close"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="text-[#9e9e9e]">
            Length:{' '}
            <strong className="text-white font-mono">
              {Math.hypot(
                edgeFence.points[selectedEdge.edgeIndex + 1].x -
                  edgeFence.points[selectedEdge.edgeIndex].x,
                edgeFence.points[selectedEdge.edgeIndex + 1].y -
                  edgeFence.points[selectedEdge.edgeIndex].y,
              ).toFixed(1)}
              m
            </strong>
          </div>

          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => {
                const a = edgeFence.points[selectedEdge.edgeIndex];
                const b = edgeFence.points[selectedEdge.edgeIndex + 1];
                if (!a || !b) return;
                const nextPts = [...edgeFence.points];
                nextPts.splice(selectedEdge.edgeIndex + 1, 0, {
                  x: Math.round(((a.x + b.x) / 2) * 10) / 10,
                  y: Math.round(((a.y + b.y) / 2) * 10) / 10,
                });
                updateFence(edgeFence.id, nextPts);
              }}
              className="w-full py-1.5 rounded-md bg-[#161618] hover:bg-[#2a2a30] border border-sky-500/40 text-sky-300 font-medium flex items-center justify-center gap-1.5 transition"
            >
              <Scissors className="w-3.5 h-3.5" />
              Split Edge
            </button>

            <button
              onClick={() => deleteFenceEdge(selectedEdge.fenceId, selectedEdge.edgeIndex)}
              className="w-full py-1.5 rounded-md bg-[#161618] hover:bg-red-950/60 border border-red-500/40 text-red-400 font-medium flex items-center justify-center gap-1.5 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Edge (Del)
            </button>
          </div>
        </div>
      )}

      {selectedId && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#e5e5e5]">
              {selectedLand
                ? 'Land Parcel'
                : selectedZone
                  ? 'Zone Area'
                  : stage
                  ? 'Stage'
                  : guard
                    ? 'Guard'
                    : adSpot
                      ? adSpot.kind && adSpot.kind !== 'ad'
                        ? 'Attraction'
                        : 'Advertised Spot'
                      : gate
                        ? gate.kind === 'vip_entrance'
                          ? 'VIP Queue'
                          : gate.kind === 'exit'
                            ? 'Exit'
                            : gate.kind === 'spawn'
                              ? 'Entrance'
                              : gate.kind === 'parking'
                                ? 'Parking Spot'
                                : 'Queue'
                        : road
                          ? 'Road / Walkway'
                          : fence?.kind === 'vip_queue'
                          ? 'VIP Queue'
                          : fence?.kind === 'queue'
                            ? 'Queue'
                            : 'Fence'}
            </h2>
            <div className="flex items-center gap-1">
              <button
                onClick={() =>
                  selectedLand
                    ? deleteLand(selectedLand.id)
                    : selectedZone
                      ? deleteZone(selectedZone.id)
                      : deleteEntity(selectedId)
                }
                className="p-1 rounded-sm text-red-400 hover:bg-red-500/15"
                title="Delete (Del)"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setSelectedId(null)}
                className="p-1 rounded-sm text-[#8a8a8a] hover:text-white hover:bg-[#333336]"
                title="Close"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {selectedZone && (
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[#9e9e9e] text-[11px]">Zone Name</span>
                <input
                  value={selectedZone.name}
                  onChange={(e) => updateZone(selectedZone.id, { name: e.target.value })}
                  className={inputClass}
                />
              </label>
              <div className="space-y-1.5">
                <span className="text-[#9e9e9e] text-[11px]">Zone Color</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {['#38bdf8', '#a855f7', '#10b981', '#f59e0b', '#f43f5e', '#06b6d4', '#eab308', '#ec4899'].map(
                    (swatch) => (
                      <button
                        key={swatch}
                        type="button"
                        onClick={() => updateZone(selectedZone.id, { color: swatch }, true)}
                        style={{ backgroundColor: swatch }}
                        className={`w-5 h-5 rounded-sm border transition ${
                          selectedZone.color.toLowerCase() === swatch
                            ? 'border-white scale-110'
                            : 'border-black/40 opacity-80 hover:opacity-100'
                        }`}
                      />
                    ),
                  )}
                  <input
                    type="color"
                    value={selectedZone.color || '#38bdf8'}
                    onChange={(e) => updateZone(selectedZone.id, { color: e.target.value })}
                    className="w-6 h-5 rounded-sm bg-transparent border border-[#3e3e42] cursor-pointer"
                    title="Custom Color"
                  />
                </div>
              </div>
              <CadSlider
                label="Fill Opacity"
                displayValue={`${Math.round((selectedZone.opacity ?? 0.16) * 100)}%`}
                value={selectedZone.opacity ?? 0.16}
                min={0.04}
                max={0.45}
                step={0.02}
                onChange={(opacity) => updateZone(selectedZone.id, { opacity })}
              />
              <div className="flex items-center justify-between text-[#9e9e9e]">
                <span>
                  Area: <strong className="text-white font-mono">{Math.round(zoneArea).toLocaleString()} m²</strong>
                </span>
                <span className="text-[10px] font-mono text-[#7a7a7e]">
                  {selectedZone.points.length} nodes
                </span>
              </div>
              <p className="text-[10px] text-[#7c7c82] leading-relaxed">
                Drag white corner nodes to reshape (snaps to land &amp; zone edges), or click{' '}
                <strong className="text-[#c0c0c6]">+</strong> on an edge to add a node.
              </p>
            </div>
          )}

          {selectedLand && (
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[#9e9e9e] text-[11px]">Parcel Name</span>
                <input
                  value={selectedLand.name}
                  onChange={(e) => updateLand(selectedLand.id, { name: e.target.value })}
                  className={inputClass}
                />
              </label>
              <div className="flex items-center justify-between text-[#9e9e9e]">
                <span>
                  Area: <strong className="text-white font-mono">{Math.round(landArea).toLocaleString()} m²</strong>
                </span>
                <span className="text-[10px] font-mono text-[#7a7a7e]">
                  {selectedLand.points.length} corners
                </span>
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {selectedLand.points.map((pt, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <span className="w-5 text-[10px] text-[#7a7a7e] font-mono">C{idx + 1}</span>
                    <div className="flex-1 grid grid-cols-2 gap-1">
                      <CadStepper
                        value={Math.round(pt.x)}
                        onChange={(x) =>
                          updateLand(selectedLand.id, {
                            points: selectedLand.points.map((p, i) =>
                              i === idx ? { ...p, x } : p,
                            ),
                          })
                        }
                      />
                      <CadStepper
                        value={Math.round(pt.y)}
                        onChange={(y) =>
                          updateLand(selectedLand.id, {
                            points: selectedLand.points.map((p, i) =>
                              i === idx ? { ...p, y } : p,
                            ),
                          })
                        }
                      />
                    </div>
                    {selectedLand.points.length > 3 && (
                      <button
                        onClick={() =>
                          updateLand(
                            selectedLand.id,
                            { points: selectedLand.points.filter((_, i) => i !== idx) },
                            true,
                          )
                        }
                        title="Remove corner"
                        className="p-1 rounded-sm text-[#7a7a7e] hover:text-red-400"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-[#8a8a8a] leading-relaxed">
                Press <kbd className="text-[#d4d4d4]">B</kbd> to draw an additional land parcel, or
                switch to <kbd className="text-[#d4d4d4]">E</kbd> Modify to reshape corners.
              </p>
            </div>
          )}

          {stage && (
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[#9e9e9e] text-[11px]">Name</span>
                <input
                  value={stage.name}
                  onChange={(e) => updateStage(stage.id, { name: e.target.value })}
                  className={inputClass}
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <CadStepper
                  label="Width"
                  value={stage.width}
                  min={2}
                  max={60}
                  unit="m"
                  onChange={(width) => updateStage(stage.id, { width })}
                />
                <CadStepper
                  label="Height"
                  value={stage.height}
                  min={2}
                  max={60}
                  unit="m"
                  onChange={(height) => updateStage(stage.id, { height })}
                />
              </div>
              <label className="block">
                <span className="text-[#9e9e9e] text-[11px]">Stage Model</span>
                <select
                  value={stage.shape ?? 'rect'}
                  onChange={(e) => {
                    const nextShape = e.target.value as 'rect' | 'rounded' | 'arc' | 'octagon';
                    updateStage(stage.id, {
                      shape: nextShape,
                      corner_radius:
                        nextShape === 'rounded' && !(stage.corner_radius ?? 0)
                          ? 3
                          : nextShape === 'rect'
                            ? 0
                            : (stage.corner_radius ?? 0),
                    });
                  }}
                  className={inputClass}
                >
                  <option value="rect">Rectangular Deck</option>
                  <option value="rounded">Rounded Corners</option>
                  <option value="arc">Amphitheater Arc</option>
                  <option value="octagon">Octagon Arena</option>
                </select>
              </label>
              <CadSlider
                label="All Corners Radius"
                displayValue={`${(stage.corner_radius ?? 0).toFixed(1)}m`}
                value={stage.corner_radius ?? 0}
                min={0}
                max={Math.max(2, Math.floor(Math.min(stage.width, stage.height) / 2))}
                step={0.5}
                onChange={(r) => {
                  const count = stage.custom_points?.length ?? 4;
                  updateStage(stage.id, {
                    corner_radius: r,
                    corner_radii: Array(count).fill(r),
                    shape: r > 0 && (stage.shape ?? 'rect') === 'rect' ? 'rounded' : stage.shape,
                  });
                }}
              />

              {/* Per-corner border radii */}
              <div className="space-y-2 pt-1 border-t border-[#333333]">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#9e9e9e]">
                    Corners ({stage.custom_points?.length ?? 4})
                  </span>
                  {stage.custom_points && stage.custom_points.length >= 3 && (
                    <button
                      type="button"
                      onClick={() =>
                        updateStage(stage.id, {
                          custom_points: undefined,
                          corner_radii: Array(4).fill(stage.corner_radius ?? 0),
                        })
                      }
                      className="px-1.5 py-0.5 rounded-sm bg-[#1e1e1e] border border-[#3e3e40] text-[#9e9e9e] hover:text-white text-[10px]"
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {Array.from({ length: stage.custom_points?.length ?? 4 }).map((_, idx) => {
                    const labels = ['TL', 'TR', 'BR', 'BL'];
                    const label = stage.custom_points ? `C${idx + 1}` : labels[idx];
                    const curRadii =
                      stage.corner_radii && stage.corner_radii.length >= (stage.custom_points?.length ?? 4)
                        ? stage.corner_radii
                        : Array(stage.custom_points?.length ?? 4).fill(stage.corner_radius ?? 0);
                    return (
                      <CadStepper
                        key={idx}
                        label={`${label} Radius`}
                        value={curRadii[idx] ?? 0}
                        min={0}
                        max={Math.max(2, Math.floor(Math.min(stage.width, stage.height) / 2))}
                        step={0.5}
                        unit="m"
                        onChange={(val) => {
                          const next = [...curRadii];
                          next[idx] = val;
                          updateStage(stage.id, {
                            corner_radii: next,
                            shape:
                              val > 0 && (stage.shape ?? 'rect') === 'rect'
                                ? 'rounded'
                                : stage.shape,
                          });
                        }}
                      />
                    );
                  })}
                </div>
              </div>
              <div className="space-y-1.5">
                <CadSlider
                  label="Rotation"
                  displayValue={`${radToDeg(stage.rotation ?? 0)}°`}
                  value={radToDeg(stage.rotation ?? 0)}
                  min={-180}
                  max={180}
                  step={1}
                  onChange={(deg) => updateStage(stage.id, { rotation: degToRad(deg) })}
                />
                <div className="grid grid-cols-3 gap-1">
                  {[-90, 0, 90].map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => updateStage(stage.id, { rotation: degToRad(deg) })}
                      className="py-0.5 rounded-sm bg-[#1e1e1e] hover:bg-[#323236] border border-[#3a3a3d] text-[10px] font-mono text-[#b8b8bc] hover:text-white transition"
                    >
                      {deg > 0 ? `+${deg}°` : `${deg}°`}
                    </button>
                  ))}
                </div>
              </div>
              <CadSlider
                label="Popularity Weight"
                displayValue={stage.popularity.toFixed(1)}
                value={stage.popularity}
                min={0.2}
                max={2.0}
                step={0.1}
                onChange={(popularity) => updateStage(stage.id, { popularity })}
              />
              <label className="flex items-center justify-between pt-1 cursor-pointer">
                <span className="text-[#cccccc] text-[11px]">Active (Hosting Show)</span>
                <input
                  type="checkbox"
                  checked={stage.active}
                  onChange={(e) => updateStage(stage.id, { active: e.target.checked })}
                  className="accent-[#e5e5e5]"
                />
              </label>
            </div>
          )}

          {guard && (
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[#9e9e9e] text-[11px]">Name</span>
                <input
                  value={guard.name}
                  onChange={(e) => updateGuard(guard.id, { name: e.target.value })}
                  className={inputClass}
                />
              </label>
              {guard.role === 'medic' ||
              guard.role === 'medic_alarm' ||
              guard.role === 'medic_patrol' ||
              guard.role === 'medic_static' ? (
                <div className="block">
                  <span className="text-[#9e9e9e] text-[11px] block mb-1">Medic Type</span>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'medic_alarm', label: 'Alarm', icon: Siren, mobile: true, defaultName: 'Alarm Medic' },
                        { id: 'medic_patrol', label: 'Patrol', icon: HeartPulse, mobile: true, defaultName: 'Patrol Medic' },
                        { id: 'medic_static', label: 'Static', icon: Cross, mobile: false, defaultName: 'Static Medic' },
                      ] as const
                    ).map((opt) => {
                      const OptIcon = opt.icon;
                      const active =
                        guard.role === opt.id ||
                        (opt.id === 'medic_alarm' && guard.role === 'medic');
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            const isDefaultName =
                              guard.name === 'Alarm Medic' ||
                              guard.name === 'Patrol Medic' ||
                              guard.name === 'Static Medic' ||
                              guard.name === 'Medic';
                            updateGuard(guard.id, {
                              role: opt.id,
                              mobile: opt.mobile,
                              ...(isDefaultName ? { name: opt.defaultName } : {}),
                            });
                          }}
                          className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded border text-[10px] transition ${
                            active
                              ? 'bg-rose-500/20 text-rose-200 border-rose-400/70 font-medium'
                              : 'bg-[#161618] text-[#a1a1aa] border-[#323236] hover:text-white hover:bg-[#26262a]'
                          }`}
                        >
                          <OptIcon className="w-3.5 h-3.5" />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <>
                  <div className="block">
                    <span className="text-[#9e9e9e] text-[11px] block mb-1">Patrol Type</span>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          const isDefaultName =
                            guard.name === 'Static Guard' || guard.name === 'Moving Guard';
                          updateGuard(guard.id, {
                            mobile: true,
                            ...(isDefaultName ? { name: 'Moving Guard' } : {}),
                          });
                        }}
                        className={`flex items-center justify-center gap-1.5 py-1.5 rounded border text-[10.5px] transition ${
                          (guard.mobile ?? true)
                            ? 'bg-sky-500/20 text-sky-200 border-sky-400/70 font-medium'
                            : 'bg-[#161618] text-[#a1a1aa] border-[#323236] hover:text-white hover:bg-[#26262a]'
                        }`}
                      >
                        <Compass className="w-3.5 h-3.5 text-sky-400" />
                        <span>Moving Patrol</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const isDefaultName =
                            guard.name === 'Static Guard' || guard.name === 'Moving Guard';
                          updateGuard(guard.id, {
                            mobile: false,
                            ...(isDefaultName ? { name: 'Static Guard' } : {}),
                          });
                        }}
                        className={`flex items-center justify-center gap-1.5 py-1.5 rounded border text-[10.5px] transition ${
                          !(guard.mobile ?? true)
                            ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/70 font-medium'
                            : 'bg-[#161618] text-[#a1a1aa] border-[#323236] hover:text-white hover:bg-[#26262a]'
                        }`}
                      >
                        <Shield className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Static Guard</span>
                      </button>
                    </div>
                  </div>
                  <label className="block">
                    <span className="text-[#9e9e9e] text-[11px]">Guard Role</span>
                    <select
                      value={guard.mode}
                      onChange={(e) =>
                        updateGuard(guard.id, { mode: e.target.value as 'throttle' | 'redirect' })
                      }
                      className={inputClass}
                    >
                      <option value="throttle">Throttle (Slow Surges)</option>
                      <option value="redirect">Redirect (Steer Flow)</option>
                    </select>
                  </label>
                </>
              )}
              <CadSlider
                label="Control Radius"
                displayValue={`${guard.radius}m`}
                value={guard.radius}
                min={1}
                max={28}
                step={1}
                onChange={(radius) => updateGuard(guard.id, { radius })}
              />
              <CadSlider
                label="Safe Queue Capacity"
                displayValue={`${guard.queue_capacity ?? 16} ppl`}
                value={guard.queue_capacity ?? 16}
                min={1}
                max={30}
                step={1}
                onChange={(queue_capacity) => updateGuard(guard.id, { queue_capacity })}
              />
              {!(guard.mobile ?? true) &&
                guard.role !== 'medic' &&
                guard.role !== 'medic_alarm' &&
                guard.role !== 'medic_patrol' &&
                guard.role !== 'medic_static' && (
                  <CadSlider
                    label="Orientation / Angle"
                    displayValue={`${radToDeg(guard.redirect_angle)}°`}
                    value={radToDeg(guard.redirect_angle)}
                    min={-180}
                    max={180}
                    step={1}
                    onChange={(deg) => updateGuard(guard.id, { redirect_angle: degToRad(deg) })}
                  />
                )}
              {(guard.mobile ?? true) && (() => {
                const route = guard.patrol_route ?? [];
                const isDrawing = editingRouteGuardId === guard.id;
                const isLoop =
                  route.length >= 2 &&
                  Math.hypot(route[route.length - 1].x - guard.x, route[route.length - 1].y - guard.y) <= 1.5;
                let totalLen = 0;
                if (route.length > 0) {
                  let prev = { x: guard.x, y: guard.y };
                  for (const wp of route) {
                    totalLen += Math.hypot(wp.x - prev.x, wp.y - prev.y);
                    prev = wp;
                  }
                }
                return (
                  <div className="pt-2.5 border-t border-[#323236] space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#9e9e9e] font-medium">Patrol Route</span>
                      <span className="font-mono text-[10px] text-cyan-300">
                        {route.length > 0
                          ? `${route.length} pts · ${totalLen.toFixed(0)}m · ${isLoop ? 'Loop' : 'Open'}`
                          : 'Auto Patrol'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingRouteGuardId(isDrawing ? null : guard.id)}
                      className={`w-full py-1.5 px-2.5 rounded-md border text-[11px] font-medium transition ${
                        isDrawing
                          ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/70'
                          : 'bg-[#161618] hover:bg-[#2a2a30] text-[#e4e4e7] border-[#383840]'
                      }`}
                    >
                      {isDrawing ? 'Finish Drawing Route (Esc)' : route.length > 0 ? 'Continue / Add Waypoints' : 'Draw Patrol Route'}
                    </button>
                    {route.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (isLoop) {
                            updateGuard(guard.id, { patrol_route: route.slice(0, -1) });
                          } else {
                            if (isDrawing) setEditingRouteGuardId(null);
                            updateGuard(guard.id, {
                              patrol_route: [...route, { x: guard.x, y: guard.y }],
                            });
                          }
                        }}
                        className={`w-full py-1 rounded-md border text-[10.5px] font-medium transition ${
                          isLoop
                            ? 'bg-[#161618] hover:bg-[#2a2a30] text-[#cccccc] border-[#36363c]'
                            : 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border-emerald-500/50'
                        }`}
                      >
                        {isLoop ? 'Open Line (Ping-Pong)' : 'Close Loop (Re-loop Route)'}
                      </button>
                    )}
                    {route.length > 0 && (
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateGuard(guard.id, { patrol_route: route.slice(0, -1) })
                          }
                          className="py-1 rounded-md bg-[#161618] hover:bg-[#2a2a30] border border-[#36363c] text-[10.5px] text-[#cccccc]"
                        >
                          Undo Point
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isDrawing) setEditingRouteGuardId(null);
                            updateGuard(guard.id, { patrol_route: [] });
                          }}
                          className="py-1 rounded-md bg-[#161618] hover:bg-red-950/50 border border-[#36363c] hover:border-red-500/50 text-[10.5px] text-red-400"
                        >
                          Clear Route
                        </button>
                      </div>
                    )}
                    <p className="text-[10px] text-[#7c7c82] leading-relaxed">
                      Click on the map to add waypoints. Click back on the guard post to close a loop, or drag any numbered node to reshape.
                    </p>
                  </div>
                );
              })()}
            </div>
          )}

          {adSpot && (
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[#9e9e9e] text-[11px]">Spot Name</span>
                <input
                  value={adSpot.name}
                  onChange={(e) => updateAdSpot(adSpot.id, { name: e.target.value })}
                  className={inputClass}
                />
              </label>
              <label className="block">
                <span className="text-[#9e9e9e] text-[11px]">Activity / Booth Type</span>
                <select
                  value={adSpot.kind ?? 'ad'}
                  onChange={(e) =>
                    updateAdSpot(adSpot.id, {
                      kind: e.target.value as 'ad' | 'ferris' | 'arcade' | 'food' | 'chill' | 'custom',
                    })
                  }
                  className={inputClass}
                >
                  <option value="ad">Advertised Spot (Short Promo)</option>
                  <option value="ferris">Ferris Wheel (Fun Ride)</option>
                  <option value="arcade">Arcade / Games</option>
                  <option value="food">Food & Drinks Court</option>
                  <option value="chill">Chill Lounge</option>
                  <option value="custom">Custom Attraction</option>
                </select>
              </label>
              {adSpot.kind === 'custom' && (
                <div className="grid grid-cols-3 gap-1.5">
                  <label className="block col-span-2">
                    <span className="text-[#9e9e9e] text-[11px]">Custom Type</span>
                    <input
                      value={adSpot.custom_type ?? ''}
                      placeholder="e.g. Bungee Jump"
                      onChange={(e) => updateAdSpot(adSpot.id, { custom_type: e.target.value })}
                      className={inputClass}
                    />
                  </label>
                  <label className="block">
                    <span className="text-[#9e9e9e] text-[11px]">Colour</span>
                    <input
                      type="color"
                      value={adSpot.color || '#f97316'}
                      onChange={(e) => updateAdSpot(adSpot.id, { color: e.target.value })}
                      className="mt-1 w-full h-[26px] rounded-sm bg-[#141416] border border-[#3a3a42]"
                    />
                  </label>
                </div>
              )}
              <CadStepper
                label="Capacity (people served at once)"
                value={adSpot.capacity && adSpot.capacity > 0 ? adSpot.capacity : defaultAttractionCapacity(adSpot.kind)}
                min={1}
                max={500}
                unit="ppl"
                onChange={(capacity) => updateAdSpot(adSpot.id, { capacity: Math.max(1, Math.round(capacity)) })}
              />
              <p className="text-[10px] text-[#7c7c82] leading-relaxed -mt-1">
                Extra visitors wait in line. Longer lines make the attraction less wanted, and impatient people give up.
                Throughput ≈ {Math.round(((adSpot.capacity && adSpot.capacity > 0 ? adSpot.capacity : defaultAttractionCapacity(adSpot.kind)) / Math.max(1, adSpot.dwell_seconds)) * 60)} people/min.
              </p>
              <CadSlider
                label="Attraction Radius"
                displayValue={`${adSpot.radius}m`}
                value={adSpot.radius}
                min={2}
                max={40}
                step={1}
                onChange={(radius) => updateAdSpot(adSpot.id, { radius })}
              />
              <CadSlider
                label="Pull Strength"
                displayValue={`${Math.round(adSpot.pull_strength * 100)}%`}
                value={adSpot.pull_strength}
                min={0.1}
                max={1.0}
                step={0.05}
                onChange={(pull_strength) => updateAdSpot(adSpot.id, { pull_strength })}
              />
              <CadSlider
                label="Ride / Visit Time"
                displayValue={`${adSpot.dwell_seconds}s`}
                value={adSpot.dwell_seconds}
                min={1}
                max={120}
                step={1}
                onChange={(dwell_seconds) => updateAdSpot(adSpot.id, { dwell_seconds })}
              />
              <div className="space-y-1.5">
                <CadSlider
                  label="Rotation"
                  displayValue={`${radToDeg(adSpot.rotation ?? 0)}°`}
                  value={radToDeg(adSpot.rotation ?? 0)}
                  min={-180}
                  max={180}
                  step={1}
                  onChange={(deg) => updateAdSpot(adSpot.id, { rotation: degToRad(deg) })}
                />
                <div className="grid grid-cols-3 gap-1">
                  {[-90, 0, 90].map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => updateAdSpot(adSpot.id, { rotation: degToRad(deg) })}
                      className="py-0.5 rounded-sm bg-[#1e1e1e] hover:bg-[#323236] border border-[#3a3a3d] text-[10px] font-mono text-[#b8b8bc] hover:text-white transition"
                    >
                      {deg > 0 ? `+${deg}°` : `${deg}°`}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center justify-between pt-1 cursor-pointer">
                <span className="text-[#cccccc] text-[11px]">Active on Sim Start</span>
                <input
                  type="checkbox"
                  checked={adSpot.active}
                  onChange={(e) => updateAdSpot(adSpot.id, { active: e.target.checked })}
                  className="accent-[#e5e5e5]"
                />
              </label>
            </div>
          )}

          {gate && (
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[#9e9e9e] text-[11px]">Name</span>
                <input
                  value={gate.name}
                  onChange={(e) => updateGate(gate.id, { name: e.target.value })}
                  className={inputClass}
                />
              </label>
              <CadStepper
                label="Opening Width"
                value={gate.width}
                min={1}
                max={30}
                unit="m"
                onChange={(width) => updateGate(gate.id, { width })}
              />
              <div className="space-y-1.5">
                <CadSlider
                  label="Gate Rotation"
                  displayValue={`${radToDeg(gate.rotation ?? 0)}°`}
                  value={radToDeg(gate.rotation ?? 0)}
                  min={-180}
                  max={180}
                  step={1}
                  onChange={(deg) => updateGate(gate.id, { rotation: degToRad(deg) })}
                />
                <div className="grid grid-cols-3 gap-1">
                  {[-90, 0, 90].map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      onClick={() => updateGate(gate.id, { rotation: degToRad(deg) })}
                      className="py-0.5 rounded-sm bg-[#1e1e1e] hover:bg-[#323236] border border-[#3a3a3d] text-[10px] font-mono text-[#b8b8bc] hover:text-white transition"
                    >
                      {deg > 0 ? `+${deg}°` : `${deg}°`}
                    </button>
                  ))}
                </div>
              </div>
              {(gate.kind === 'entrance' || gate.kind === 'vip_entrance') && (
                <CadSlider
                  label={
                    gate.kind === 'vip_entrance'
                      ? 'VIP Spawn Rate (0 = 1-by-1 VIP Checkpoint)'
                      : 'Arrival Rate (0 = 1-by-1 Queue Checkpoint)'
                  }
                  displayValue={gate.spawn_rate <= 0 ? '1-by-1' : `${gate.spawn_rate} p/s`}
                  value={gate.spawn_rate}
                  min={0}
                  max={120}
                  step={5}
                  onChange={(spawn_rate) => updateGate(gate.id, { spawn_rate })}
                />
              )}
              {(gate.kind === 'spawn' || gate.kind === 'parking') && (
                <>
                  <CadSlider
                    label="Arrivals at peak"
                    displayValue={`${gate.spawn_rate} people/s`}
                    value={gate.spawn_rate}
                    min={1}
                    max={80}
                    step={1}
                    onChange={(spawn_rate) => updateGate(gate.id, { spawn_rate })}
                  />
                  <p className="text-[10px] text-[#7c7c82] leading-relaxed -mt-1">
                    {gate.kind === 'parking'
                      ? 'Attendees arrive from their parked cars (split by arrival rate across parking & entrances) and walk back here to drive home during leaving hours.'
                      : 'Once any entrance or parking lot exists, people arrive only there (split by their rates) instead of along the land edges. Width sets how spread out the arrivals are.'}
                  </p>
                </>
              )}
              {gate.kind === 'queue' && (
                <CadSlider
                  label="Pass-Through Rate (1-by-1)"
                  displayValue={`${(gate.spawn_rate > 0 ? gate.spawn_rate : 1.25).toFixed(1)} p/s`}
                  value={gate.spawn_rate > 0 ? gate.spawn_rate : 1.25}
                  min={0.4}
                  max={3.0}
                  step={0.1}
                  onChange={(spawn_rate) => updateGate(gate.id, { spawn_rate })}
                />
              )}
            </div>
          )}

          {road && (
            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-[10px] text-[#8e8e93]">Road Name</span>
                <input
                  value={road.name}
                  onChange={(e) => updateRoad(road.id, { name: e.target.value })}
                  className={inputClass}
                />
              </label>
              <div>
                <div className="flex justify-between text-[10px] text-[#8e8e93] mb-1">
                  <span>Width</span>
                  <span className="font-mono text-white">{road.width}m</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={20}
                  step={1}
                  value={road.width}
                  onChange={(e) => updateRoad(road.id, { width: Number(e.target.value) })}
                  className="w-full accent-slate-300"
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-[#9e9e9e]">
                <span>
                  {road.points.length} pts ·{' '}
                  <strong className="text-white font-mono">
                    {road.points
                      .reduce((sum, pt, idx) => {
                        if (idx === 0) return 0;
                        const prev = road.points[idx - 1];
                        return sum + Math.hypot(pt.x - prev.x, pt.y - prev.y);
                      }, 0)
                      .toFixed(1)}
                    m
                  </strong>
                </span>
                <button
                  onClick={() => {
                    const last = road.points[road.points.length - 1] ?? { x: 0, y: 0 };
                    const curW = Array.from(
                      { length: Math.max(0, road.points.length - 1) },
                      (_, idx) => road.edge_widths?.[idx] ?? road.width ?? 6,
                    );
                    updateRoad(road.id, {
                      points: [...road.points, { x: last.x + 8, y: last.y }],
                      edge_widths: [...curW, road.width ?? 6],
                    });
                  }}
                  className="px-2 py-0.5 rounded-sm bg-[#323234] text-[#e5e5e5] hover:bg-[#3e3e42] flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  Point
                </button>
              </div>
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                {road.points.map((pt, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <span className="w-5 text-[10px] text-[#7a7a7e] font-mono">P{idx + 1}</span>
                    <div className="flex-1 grid grid-cols-2 gap-1">
                      <CadStepper
                        label="X"
                        value={Math.round(pt.x)}
                        onChange={(x) =>
                          updateRoad(road.id, {
                            points: road.points.map((p, i) => (i === idx ? { ...p, x } : p)),
                          })
                        }
                      />
                      <CadStepper
                        label="Y"
                        value={Math.round(pt.y)}
                        onChange={(y) =>
                          updateRoad(road.id, {
                            points: road.points.map((p, i) => (i === idx ? { ...p, y } : p)),
                          })
                        }
                      />
                    </div>
                    {road.points.length > 2 && (
                      <button
                        onClick={() => {
                          const nextPts = road.points.filter((_, i) => i !== idx);
                          const curW = Array.from(
                            { length: road.points.length - 1 },
                            (_, i) => road.edge_widths?.[i] ?? road.width ?? 6,
                          );
                          const remEdge = Math.min(idx, curW.length - 1);
                          curW.splice(remEdge, 1);
                          updateRoad(road.id, { points: nextPts, edge_widths: curW });
                        }}
                        className="p-1 text-[#7a7a7e] hover:text-red-400"
                        title="Remove point"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {road.points.length >= 2 && (
                <div className="pt-2 border-t border-[#323236] space-y-2">
                  <div className="text-[10px] uppercase tracking-wider text-[#8e8e93]">
                    Per-Edge Width
                  </div>
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {road.points.slice(0, -1).map((a, idx) => {
                      const b = road.points[idx + 1];
                      const len = Math.hypot(b.x - a.x, b.y - a.y);
                      const ew = road.edge_widths?.[idx] ?? road.width ?? 6;
                      return (
                        <div key={idx} className="space-y-1">
                          <div className="flex items-center justify-between text-[10px] text-[#cccccc]">
                            <span className="font-mono">
                              Edge {idx + 1} <span className="text-[#7a7a7e]">({len.toFixed(1)}m)</span>
                            </span>
                            <span className="font-mono text-white">{ew}m</span>
                          </div>
                          <input
                            type="range"
                            min={1}
                            max={20}
                            step={1}
                            value={ew}
                            onChange={(e) =>
                              updateRoadEdgeWidth(road.id, idx, Number(e.target.value))
                            }
                            className="w-full accent-sky-400"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {fence && (
            <div className="space-y-3 text-xs">
              <div>
                <label className="text-[10px] text-[#8e8e93] block mb-1">Edge Type</label>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      { k: 'fence', label: 'Fence', activeCls: 'bg-zinc-600/40 text-white border-zinc-400' },
                      { k: 'queue', label: 'Queue', activeCls: 'bg-emerald-600/30 text-emerald-300 border-emerald-500' },
                      { k: 'vip_queue', label: 'VIP Queue', activeCls: 'bg-amber-600/30 text-amber-300 border-amber-500' },
                    ] as const
                  ).map((opt) => {
                    const active = (fence.kind ?? 'fence') === opt.k;
                    return (
                      <button
                        key={opt.k}
                        onClick={() => updateFenceMeta(fence.id, { kind: opt.k, vip: opt.k === 'vip_queue' })}
                        className={`py-1 rounded-sm border text-[10px] font-medium transition ${
                          active
                            ? opt.activeCls
                            : 'bg-[#2a2a2c] text-[#9e9e9e] border-[#3a3a3d] hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              {(fence.kind === 'queue' || fence.kind === 'vip_queue') && fence.points.length >= 2 && (() => {
                const a = fence.points[0];
                const b = fence.points[fence.points.length - 1];
                const len = Math.hypot(b.x - a.x, b.y - a.y);
                const cap = Math.max(5, Math.round(len * 3));
                const lanes = Math.max(1, Math.min(8, Math.floor(len / 2.5)));
                return (
                  <div className="p-2 rounded-sm bg-[#252527] border border-[#3a3a3d] flex items-center justify-between">
                    <div className="text-[11px] text-[#cccccc]">
                      Capacity: <strong className="text-white font-mono">{cap}</strong> ppl{' '}
                      <span className="text-[#8e8e93]">({lanes} {lanes === 1 ? 'lane' : 'lanes'})</span>
                    </div>
                    <button
                      onClick={() => {
                        const dx = b.x - a.x;
                        const dy = b.y - a.y;
                        const cur = Math.hypot(dx, dy) || 1;
                        const nextB = {
                          x: Math.round((a.x + (dx / cur) * 5) * 10) / 10,
                          y: Math.round((a.y + (dy / cur) * 5) * 10) / 10,
                        };
                        updateFence(fence.id, [a, nextB]);
                      }}
                      className="px-2 py-0.5 rounded-sm bg-[#323234] hover:bg-[#3e3e42] text-[10px] text-emerald-300 font-mono"
                    >
                      Set 5m
                    </button>
                  </div>
                );
              })()}
              <div className="flex items-center justify-between text-[#9e9e9e]">
                <span>
                  {fence.points.length} pts ·{' '}
                  <strong className="text-white font-mono">
                    {fence.points
                      .reduce((sum, pt, idx) => {
                        if (idx === 0) return 0;
                        const prev = fence.points[idx - 1];
                        return sum + Math.hypot(pt.x - prev.x, pt.y - prev.y);
                      }, 0)
                      .toFixed(1)}
                    m
                  </strong>
                </span>
                <button
                  onClick={() => {
                    const last = fence.points[fence.points.length - 1] ?? { x: 50, y: 40 };
                    updateFence(fence.id, [...fence.points, { x: last.x + 8, y: last.y }]);
                  }}
                  className="px-2 py-0.5 rounded-sm bg-[#323234] text-[#e5e5e5] hover:bg-[#3e3e42] flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  Point
                </button>
              </div>

              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {fence.points.map((pt, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <span className="w-5 text-[10px] text-[#7a7a7e] font-mono">P{idx + 1}</span>
                    <div className="flex-1 grid grid-cols-2 gap-1">
                      <CadStepper
                        value={Math.round(pt.x)}
                        onChange={(x) =>
                          updateFence(
                            fence.id,
                            fence.points.map((p, i) => (i === idx ? { ...p, x } : p)),
                          )
                        }
                      />
                      <CadStepper
                        value={Math.round(pt.y)}
                        onChange={(y) =>
                          updateFence(
                            fence.id,
                            fence.points.map((p, i) => (i === idx ? { ...p, y } : p)),
                          )
                        }
                      />
                    </div>
                    {fence.points.length > 2 && (
                      <button
                        onClick={() =>
                          updateFence(
                            fence.id,
                            fence.points.filter((_, i) => i !== idx),
                          )
                        }
                        title="Remove vertex"
                        className="p-1 rounded-sm text-[#7a7a7e] hover:text-red-400"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Crowd & Safety Simulation Settings */}
      {showSettings && (
        <div className={`${selectedId || selectedIds.length > 1 ? 'pt-4 border-t border-[#333333]' : ''} space-y-3.5 text-xs`}>
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#e5e5e5]">
              Simulation Settings
            </h2>
            <button
              onClick={() => setShowSettings(false)}
              className="p-1 rounded-sm text-[#8a8a8a] hover:text-white hover:bg-[#333336]"
              title="Close Settings"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <CadSlider
            label="Target Crowd Size"
            displayValue={`${layout.config.target_crowd_size}`}
            value={layout.config.target_crowd_size}
            min={10}
            max={isEmbedMode() ? EMBED_MAX_CROWD_SIZE : 4000}
            step={10}
            onChange={(target_crowd_size) => {
              const maxPpl = isEmbedMode() ? EMBED_MAX_CROWD_SIZE : 4000;
              const clamped = Math.max(10, Math.min(maxPpl, target_crowd_size));
              updateConfig({ target_crowd_size: clamped });
              simClient.updateConfig({ ...layout.config, target_crowd_size: clamped });
            }}
          />

          <div className="space-y-1">
            <CadSlider
              label="Crowd Temperament"
              displayValue={`${Math.round(layout.config.difficult_ratio * 100)}% Diff`}
              value={layout.config.difficult_ratio}
              min={0}
              max={1}
              step={0.05}
              onChange={(difficult_ratio) => updateConfig({ difficult_ratio })}
            />
            <div className="text-[10px] text-[#8a8a8a]">{temperamentLabel}</div>
          </div>

          <CadSlider
            label="VIP Attendance"
            displayValue={`${Math.round((layout.config.vip_ratio ?? 0.1) * 100)}%`}
            value={layout.config.vip_ratio ?? 0.1}
            min={0}
            max={0.25}
            step={0.01}
            onChange={(vip_ratio) => updateConfig({ vip_ratio })}
          />

          <CadSlider
            label="Crush Injury Density"
            displayValue={`${layout.config.injury_density_threshold.toFixed(1)} p/m²`}
            value={layout.config.injury_density_threshold}
            min={1.5}
            max={6.5}
            step={0.25}
            onChange={(injury_density_threshold) => updateConfig({ injury_density_threshold })}
          />

          <label className="flex items-center justify-between pt-2 border-t border-[#323236] cursor-pointer">
            <div>
              <div className="text-[#d4d4d8] text-[11px] font-medium">Exploration Mode</div>
              <div className="text-[10px] text-[#808086]">Crowd roams grounds & stays spread apart</div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(layout.config.exploration_mode)}
              onChange={(e) => updateConfig({ exploration_mode: e.target.checked })}
              className="accent-cyan-400"
            />
          </label>
        </div>
      )}
    </aside>
  );
}
