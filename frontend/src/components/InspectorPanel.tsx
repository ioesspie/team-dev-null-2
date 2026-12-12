import { Plus, Trash2, X } from 'lucide-react';
import { useFestivalStore } from '../store/useFestivalStore';
import { CadSlider, CadStepper } from './CadControls';

export function InspectorPanel() {
  const {
    layout,
    selectedId,
    selectedIds,
    setSelectedId,
    setSelectedIds,
    showSettings,
    setShowSettings,
    updateSiteBoundary,
    updateStage,
    updateFence,
    updateGuard,
    updateAdSpot,
    updateGate,
    updateConfig,
    deleteEntity,
    deleteEntities,
  } = useFestivalStore();

  if (selectedIds.length === 0 && !showSettings) {
    return null;
  }

  const stage = layout.stages.find((s) => s.id === selectedId);
  const guard = layout.guards.find((g) => g.id === selectedId);
  const adSpot = layout.ad_spots.find((a) => a.id === selectedId);
  const gate = layout.gates.find((g) => g.id === selectedId);
  const fence = layout.fences.find((f) => f.id === selectedId);
  const isLand = selectedId === '__site_boundary__';

  const landArea = (() => {
    const p = layout.site_boundary;
    if (!p || p.length < 3) return layout.width * layout.height;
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
    'mt-1 w-full rounded-sm bg-[#1e1e1e] border border-[#3e3e40] px-2 py-1 text-xs text-white focus:outline-none focus:border-[#6e6e72]';

  return (
    <aside className="w-64 shrink-0 border-l border-[#333333] bg-[#252526] p-3 overflow-y-auto space-y-4 text-[#d4d4d4] select-none">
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
            Drag any selected item to move the group, or press <kbd className="text-white">Del</kbd>{' '}
            to remove all.
          </p>
          <button
            onClick={() => deleteEntities(selectedIds)}
            className="w-full py-1.5 rounded-sm bg-[#1e1e1e] hover:bg-red-950/60 border border-red-500/40 text-red-400 font-medium flex items-center justify-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete {selectedIds.length} Items
          </button>
        </div>
      )}

      {selectedId && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#e5e5e5]">
              {isLand
                ? 'Land Parcel'
                : stage
                  ? 'Stage'
                  : guard
                    ? 'Guard'
                    : adSpot
                      ? 'Advertised Spot'
                      : gate
                        ? 'Gate'
                        : 'Fence'}
            </h2>
            <div className="flex items-center gap-1">
              {!isLand && (
                <button
                  onClick={() => deleteEntity(selectedId)}
                  className="p-1 rounded-sm text-red-400 hover:bg-red-500/15"
                  title="Delete (Del)"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                onClick={() => setSelectedId(null)}
                className="p-1 rounded-sm text-[#8a8a8a] hover:text-white hover:bg-[#333336]"
                title="Close"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {isLand && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between text-[#9e9e9e]">
                <span>
                  Area: <strong className="text-white font-mono">{Math.round(landArea).toLocaleString()} m²</strong>
                </span>
                <button
                  onClick={() =>
                    updateSiteBoundary(
                      [
                        { x: 0, y: 0 },
                        { x: 120, y: 0 },
                        { x: 120, y: 80 },
                        { x: 0, y: 80 },
                      ],
                      true,
                    )
                  }
                  className="px-2 py-0.5 rounded-sm bg-[#323234] text-[#d4d4d4] hover:text-white text-[10px]"
                >
                  Reset 120×80m
                </button>
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {layout.site_boundary.map((pt, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <span className="w-5 text-[10px] text-[#7a7a7e] font-mono">C{idx + 1}</span>
                    <div className="flex-1 grid grid-cols-2 gap-1">
                      <CadStepper
                        value={Math.round(pt.x)}
                        onChange={(x) =>
                          updateSiteBoundary(
                            layout.site_boundary.map((p, i) => (i === idx ? { ...p, x } : p)),
                          )
                        }
                      />
                      <CadStepper
                        value={Math.round(pt.y)}
                        onChange={(y) =>
                          updateSiteBoundary(
                            layout.site_boundary.map((p, i) => (i === idx ? { ...p, y } : p)),
                          )
                        }
                      />
                    </div>
                    {layout.site_boundary.length > 3 && (
                      <button
                        onClick={() =>
                          updateSiteBoundary(
                            layout.site_boundary.filter((_, i) => i !== idx),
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
                Drag corners or <strong className="text-white">+</strong> midpoints to reshape, or
                press <kbd className="text-[#d4d4d4]">B</kbd> to draw a new parcel.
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
                  min={4}
                  max={60}
                  unit="m"
                  onChange={(width) => updateStage(stage.id, { width })}
                />
                <CadStepper
                  label="Height"
                  value={stage.height}
                  min={4}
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
                label="Corner Radius"
                displayValue={`${(stage.corner_radius ?? 0).toFixed(1)}m`}
                value={stage.corner_radius ?? 0}
                min={0}
                max={Math.max(2, Math.floor(Math.min(stage.width, stage.height) / 2))}
                step={0.5}
                onChange={(r) =>
                  updateStage(stage.id, {
                    corner_radius: r,
                    shape: r > 0 && (stage.shape ?? 'rect') === 'rect' ? 'rounded' : stage.shape,
                  })
                }
              />
              <CadSlider
                label="Rotation"
                displayValue={`${Math.round(((stage.rotation ?? 0) * 180) / Math.PI)}°`}
                value={stage.rotation ?? 0}
                min={-Math.PI}
                max={Math.PI}
                step={Math.PI / 36}
                onChange={(rotation) => updateStage(stage.id, { rotation })}
              />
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
              <CadSlider
                label="Control Radius"
                displayValue={`${guard.radius}m`}
                value={guard.radius}
                min={4}
                max={28}
                step={1}
                onChange={(radius) => updateGuard(guard.id, { radius })}
              />
              <CadSlider
                label="Safe Queue Capacity"
                displayValue={`${guard.queue_capacity ?? 16} ppl`}
                value={guard.queue_capacity ?? 16}
                min={10}
                max={20}
                step={1}
                onChange={(queue_capacity) => updateGuard(guard.id, { queue_capacity })}
              />
              <CadSlider
                label="Orientation / Angle"
                displayValue={`${Math.round((guard.redirect_angle * 180) / Math.PI)}°`}
                value={guard.redirect_angle}
                min={-Math.PI}
                max={Math.PI}
                step={Math.PI / 36}
                onChange={(redirect_angle) => updateGuard(guard.id, { redirect_angle })}
              />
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
              <CadSlider
                label="Attraction Radius"
                displayValue={`${adSpot.radius}m`}
                value={adSpot.radius}
                min={6}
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
                label="Dwell Time"
                displayValue={`${adSpot.dwell_seconds}s`}
                value={adSpot.dwell_seconds}
                min={3}
                max={25}
                step={1}
                onChange={(dwell_seconds) => updateAdSpot(adSpot.id, { dwell_seconds })}
              />
              <CadSlider
                label="Rotation"
                displayValue={`${Math.round(((adSpot.rotation ?? 0) * 180) / Math.PI)}°`}
                value={adSpot.rotation ?? 0}
                min={-Math.PI}
                max={Math.PI}
                step={Math.PI / 36}
                onChange={(rotation) => updateAdSpot(adSpot.id, { rotation })}
              />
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
                min={4}
                max={30}
                unit="m"
                onChange={(width) => updateGate(gate.id, { width })}
              />
              <CadSlider
                label="Gate Rotation"
                displayValue={`${Math.round(((gate.rotation ?? 0) * 180) / Math.PI)}°`}
                value={gate.rotation ?? 0}
                min={-Math.PI}
                max={Math.PI}
                step={Math.PI / 36}
                onChange={(rotation) => updateGate(gate.id, { rotation })}
              />
              {gate.kind === 'entrance' && (
                <CadSlider
                  label="Arrival Rate"
                  displayValue={`${gate.spawn_rate} p/s`}
                  value={gate.spawn_rate}
                  min={5}
                  max={120}
                  step={5}
                  onChange={(spawn_rate) => updateGate(gate.id, { spawn_rate })}
                />
              )}
            </div>
          )}

          {fence && (
            <div className="space-y-3 text-xs">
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
            min={200}
            max={4000}
            step={100}
            onChange={(target_crowd_size) => updateConfig({ target_crowd_size })}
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
            label="Crush Injury Density"
            displayValue={`${layout.config.injury_density_threshold.toFixed(1)} p/m²`}
            value={layout.config.injury_density_threshold}
            min={3.0}
            max={6.5}
            step={0.25}
            onChange={(injury_density_threshold) => updateConfig({ injury_density_threshold })}
          />
        </div>
      )}
    </aside>
  );
}
