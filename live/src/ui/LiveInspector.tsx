import { useEffect, useRef } from 'react';
import { CadSlider } from '@sim/components/CadControls';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Ambulance,
  BarChart3,
  Camera,
  Crosshair,
  Download,
  MapPin,
  Route,
  ShieldAlert,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { CELL_AREA_M2, GRID_W, RISK_COLORS } from '../constants';
import { adIndexToFill, densityToRgba } from '../overlay/heatmapRenderer';
import {
  AD_TIME_WINDOWS,
  buildExportPayload,
  useLiveStore,
  type AdTimeWindowId,
  type InspectorTab,
} from '../state/useLiveStore';
import { LiveStatisticsTab } from './LiveStatisticsTab';

function downloadFile(filename: string, mime: string, content: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function CameraHeatmapPreview({
  bbox,
  grid,
}: {
  bbox: [number, number, number, number];
  grid: Float32Array | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !grid) return;
    const [x0, y0, x1, y1] = bbox;
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const val = grid[(y0 + y) * GRID_W + (x0 + x)];
        const [r, g, b, a] = densityToRgba(val / CELL_AREA_M2);
        const p = (y * w + x) * 4;
        // Dark aerial ground backdrop blended with heatmap color
        const alpha = a / 255;
        img.data[p] = Math.round(24 * (1 - alpha) + r * alpha);
        img.data[p + 1] = Math.round(28 * (1 - alpha) + g * alpha);
        img.data[p + 2] = Math.round(34 * (1 - alpha) + b * alpha);
        img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, [bbox, grid]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-32 rounded-sm border border-[#363638] bg-[#161618] object-contain"
      style={{ imageRendering: 'auto' }}
    />
  );
}

export function LiveInspector() {
  const inspectorOpen = useLiveStore((s) => s.inspectorOpen);
  const inspectorTab = useLiveStore((s) => s.inspectorTab);
  const venue = useLiveStore((s) => s.venue);
  const currentTick = useLiveStore((s) => s.currentTick);
  const alerts = useLiveStore((s) => s.alerts);
  const zoneTelemetry = useLiveStore((s) => s.zoneTelemetry);
  const dispatch = useLiveStore((s) => s.dispatch);
  const selectedZoneId = useLiveStore((s) => s.selectedZoneId);
  const selectedAlternativeGateId = useLiveStore((s) => s.selectedAlternativeGateId);
  const adWindowId = useLiveStore((s) => s.adWindowId);
  const heatmapOpacity = useLiveStore((s) => s.heatmapOpacity);
  const adValueRows = useLiveStore((s) => s.adValueRows);
  const selectedCameraId = useLiveStore((s) => s.selectedCameraId);
  const activeFrameEntry = useLiveStore((s) => s.activeFrameEntry);

  const setInspectorTab = useLiveStore((s) => s.setInspectorTab);
  const setHeatmapOpacity = useLiveStore((s) => s.setHeatmapOpacity);
  const setSelectedZoneId = useLiveStore((s) => s.setSelectedZoneId);
  const setSelectedCameraId = useLiveStore((s) => s.setSelectedCameraId);
  const setSelectedAlternativeGateId = useLiveStore((s) => s.setSelectedAlternativeGateId);
  const setAdWindowId = useLiveStore((s) => s.setAdWindowId);
  const setActiveTool = useLiveStore((s) => s.setActiveTool);
  const clearIncident = useLiveStore((s) => s.clearIncident);
  const focusOnCell = useLiveStore((s) => s.focusOnCell);

  if (!inspectorOpen) return null;

  const selectedCam =
    venue.cameras.find((c) => c.id === selectedCameraId) ?? venue.cameras[0];

  const handleExport = (fmt: 'json' | 'csv') => {
    const out = buildExportPayload(fmt);
    downloadFile(out.filename, out.mime, out.content);
  };

  const tabs: { id: InspectorTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'ops', label: 'Ops', icon: Activity },
    { id: 'stats', label: 'Stats', icon: ShieldAlert },
    { id: 'ads', label: 'Ads', icon: BarChart3 },
    { id: 'proof', label: 'Proof', icon: Camera },
  ];

  return (
    <aside className="w-80 shrink-0 border-l border-[#2e2e32] bg-[#1f1f22] flex flex-col min-h-0 text-[#d4d4d4] select-none">
      {/* Inspector Tab Bar */}
      <div className="grid grid-cols-4 border-b border-[#2e2e32] bg-[#18181b] p-1 gap-1 shrink-0">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = inspectorTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setInspectorTab(tab.id)}
              className={`py-1.5 rounded-sm text-[10px] font-mono font-semibold flex items-center justify-center gap-1 transition ${
                active
                  ? 'bg-[#313137] text-white border border-[#52525c]'
                  : 'text-[#8e8e94] hover:text-white border border-transparent'
              }`}
            >
              <Icon className="w-3 h-3" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Scrollable Tab Content */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3.5">
        {inspectorTab === 'stats' && (
          <LiveStatisticsTab tick={currentTick?.tick ?? 5} />
        )}

        {inspectorTab === 'ops' && (
          <>
            {/* Heatmap Opacity (reusing @sim/components/CadControls CadSlider) */}
            <div className="rounded-sm border border-[#363638] bg-[#1e1e1e] p-2.5">
              <CadSlider
                label="Heatmap Opacity"
                displayValue={`${Math.round(heatmapOpacity * 100)}%`}
                value={heatmapOpacity}
                min={0.15}
                max={1.0}
                step={0.05}
                onChange={setHeatmapOpacity}
              />
            </div>

            {/* Active Emergency Dispatch */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9e9e9e] flex items-center gap-1.5">
                  <Ambulance className="w-3.5 h-3.5 text-emerald-400" />
                  Active Dispatch
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveTool('medic')}
                    title="Place new incident (I)"
                    className="px-1.5 py-0.5 rounded-sm bg-[#161618] border border-[#363638] text-[10px] font-mono text-red-300 hover:border-red-500/60 flex items-center gap-1"
                  >
                    <Crosshair className="w-2.5 h-2.5" />
                    Place
                  </button>
                  {dispatch && (
                    <button
                      type="button"
                      onClick={clearIncident}
                      title="Clear active incident"
                      className="p-1 rounded-sm bg-[#161618] border border-[#363638] text-[#8a8a8e] hover:text-white"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {!dispatch ? (
                <div className="rounded-sm border border-dashed border-[#363638] bg-[#18181b] p-3 text-center text-xs text-[#8a8a8e] space-y-1.5">
                  <p>No active medical incident.</p>
                  <p className="text-[10px] font-mono text-[#6e6e74]">
                    Press <kbd className="px-1 bg-[#252529] rounded">I</kbd> and click a walkable cell.
                  </p>
                </div>
              ) : (
                <div className="rounded-sm border border-[#363638] bg-[#1e1e1e] p-2.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium text-white truncate">
                        {dispatch.incident.label}
                      </div>
                      <div className="text-[10px] font-mono text-[#8a8a8e]">
                        Cell ({dispatch.incident.cell.x}, {dispatch.incident.cell.y}) · Placed{' '}
                        {dispatch.incident.placedAtTime}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => focusOnCell(dispatch.incident.cell, 3.0)}
                      className="p-1 rounded-sm bg-[#26262c] text-sky-300 hover:text-white"
                      title="Center map on incident"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {dispatch.primary ? (
                    <div className="rounded-sm border border-emerald-500/40 bg-emerald-950/25 p-2 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-mono uppercase text-emerald-300 font-semibold">
                          Primary · {dispatch.primary.corridorHint}
                        </span>
                        <span className="text-xs font-mono font-bold text-white">
                          ETA {dispatch.primary.etaSec}s
                        </span>
                      </div>
                      <div className="text-[11px] font-medium text-[#e5e5e5]">
                        {dispatch.primary.gateName}
                      </div>
                      <div className="grid grid-cols-3 gap-1 pt-1 text-[10px] font-mono text-[#b0b0b6]">
                        <div>
                          <div className="text-[#7a7a7e]">DIST</div>
                          <div className="text-white">{dispatch.primary.distanceM}m</div>
                        </div>
                        <div>
                          <div className="text-[#7a7a7e]">PEAK</div>
                          <div
                            style={{
                              color:
                                RISK_COLORS[
                                  dispatch.primary.peakDensity >= 3.5
                                    ? 'high'
                                    : dispatch.primary.peakDensity >= 2.0
                                      ? 'moderate'
                                      : 'low'
                                ].hex,
                            }}
                          >
                            {dispatch.primary.peakDensity.toFixed(1)} p/m²
                          </div>
                        </div>
                        <div>
                          <div className="text-[#7a7a7e]">COST</div>
                          <div className="text-white">{dispatch.primary.totalCost.toFixed(0)}</div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-sm border border-red-500/50 bg-red-950/35 p-2 text-[11px] text-red-300">
                      No reachable ambulance route — all gates currently blocked by barriers or ≥ 5.0 ppl/m² density.
                    </div>
                  )}

                  {/* Last Automatic Reroute Reason */}
                  {dispatch.lastReroute && (
                    <div className="rounded-sm border border-amber-500/45 bg-amber-950/25 p-2 space-y-1">
                      <div className="text-[10px] font-mono font-semibold text-amber-300 flex items-center gap-1">
                        <Route className="w-3 h-3" />
                        Last Reroute ({dispatch.lastReroute.festivalTime})
                      </div>
                      <p className="text-[10.5px] text-[#d4d4d4] leading-snug">
                        {dispatch.lastReroute.reason}
                      </p>
                    </div>
                  )}

                  {/* Alternative Gate Routes (Click to preview on map) */}
                  {dispatch.alternatives.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-[#2e2e32]">
                      <div className="flex items-center justify-between text-[9.5px] font-mono uppercase text-[#7a7a7e]">
                        <span>Alternative Gates (Click to compare)</span>
                        {selectedAlternativeGateId && (
                          <button
                            type="button"
                            onClick={() => setSelectedAlternativeGateId(null)}
                            className="text-emerald-400 hover:underline normal-case"
                          >
                            Reset
                          </button>
                        )}
                      </div>
                      {dispatch.alternatives.map((alt) => {
                        const isPreview = selectedAlternativeGateId === alt.gateId;
                        return (
                          <button
                            key={alt.gateId}
                            type="button"
                            onClick={() =>
                              setSelectedAlternativeGateId(isPreview ? null : alt.gateId)
                            }
                            className={`w-full flex items-center justify-between text-[10.5px] font-mono px-2 py-1.5 rounded-sm border transition ${
                              isPreview
                                ? 'bg-sky-950/50 border-sky-400/70 text-sky-200'
                                : 'bg-[#161618] border-[#2a2a30] text-[#cccccc] hover:border-[#4e4e58]'
                            }`}
                          >
                            <span className="truncate pr-2">
                              {alt.corridorHint} · {alt.gateName}
                            </span>
                            <span className="text-[#9e9ea4] shrink-0">
                              {alt.etaSec}s · {alt.distanceM}m
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Active Safety Alerts */}
            <section className="space-y-2 pt-2 border-t border-[#2e2e32]">
              <div className="flex items-center justify-between">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9e9e9e] flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                  Active Alerts ({alerts.length})
                </div>
                <span className="text-[9.5px] font-mono text-[#7a7a7e]">Click to pan</span>
              </div>

              {alerts.length === 0 ? (
                <div className="rounded-sm border border-[#2e2e34] bg-[#18181b] p-2.5 text-[11px] text-emerald-400/90 font-mono">
                  All monitored zones within nominal density thresholds.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {alerts.map((alert) => {
                    const isCrit = alert.severity === 'critical';
                    const isHigh = alert.severity === 'high';
                    return (
                      <button
                        key={alert.id}
                        type="button"
                        onClick={() => {
                          setSelectedZoneId(alert.zoneId);
                          focusOnCell(alert.cell, 3.0);
                        }}
                        className={`w-full text-left rounded-sm border p-2 space-y-1 transition hover:brightness-110 ${
                          isCrit
                            ? 'border-red-500/60 bg-red-950/35'
                            : isHigh
                              ? 'border-orange-500/55 bg-orange-950/25'
                              : 'border-amber-500/45 bg-amber-950/20'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[10px] font-mono uppercase font-bold flex items-center gap-1 ${
                              isCrit
                                ? 'text-red-400'
                                : isHigh
                                  ? 'text-orange-300'
                                  : 'text-amber-300'
                            }`}
                          >
                            {isCrit ? (
                              <AlertOctagon className="w-3 h-3" />
                            ) : (
                              <AlertTriangle className="w-3 h-3" />
                            )}
                            {alert.type.replace('_', ' ')}
                          </span>
                          <span className="text-[10px] font-mono text-[#9e9ea4]">
                            {alert.timestamp}
                          </span>
                        </div>
                        <div className="text-xs font-medium text-white">{alert.location}</div>
                        <div className="flex items-center gap-3 text-[10px] font-mono text-[#cccccc]">
                          <span>Now: {alert.currentDensity.toFixed(2)} p/m²</span>
                          <span className="flex items-center gap-0.5 text-amber-300">
                            <TrendingUp className="w-3 h-3" />
                            {alert.trendPer10m >= 0 ? '+' : ''}
                            {alert.trendPer10m.toFixed(1)}/10m
                          </span>
                        </div>
                        <p className="text-[10.5px] text-[#b8b8be] leading-snug">
                          {alert.recommendation}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Zone Telemetry */}
            <section className="space-y-2 pt-2 border-t border-[#2e2e32]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9e9e9e]">
                Zone Telemetry ({zoneTelemetry.length})
              </div>
              <div className="space-y-1.5">
                {zoneTelemetry.map((z) => {
                  const risk = RISK_COLORS[z.riskLevel];
                  const selected = selectedZoneId === z.zoneId;
                  return (
                    <button
                      key={z.zoneId}
                      type="button"
                      onClick={() => setSelectedZoneId(z.zoneId)}
                      className={`w-full text-left rounded-sm border p-2 transition ${
                        selected
                          ? 'border-sky-400/70 bg-[#252a32]'
                          : 'border-[#333338] bg-[#1e1e1e] hover:border-[#4c4c54]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-white truncate">{z.name}</span>
                        <span
                          className={`shrink-0 px-1.5 py-0.5 rounded-sm border text-[9px] font-mono uppercase font-semibold ${risk.badgeClass}`}
                        >
                          {risk.label}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-1 mt-1.5 text-[10px] font-mono">
                        <div>
                          <div className="text-[#7a7a7e]">COUNT</div>
                          <div className="text-[#e5e5e5]">{z.headcount.toLocaleString()}</div>
                        </div>
                        <div>
                          <div className="text-[#7a7a7e]">EFF / PEAK</div>
                          <div className="text-[#e5e5e5]">
                            {z.effectiveDensity.toFixed(1)} / {z.peakDensity.toFixed(1)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#7a7a7e]">+10M FCST</div>
                          <div style={{ color: RISK_COLORS[z.forecast10mRisk].hex }}>
                            {z.forecast10mDensity.toFixed(1)} p/m²
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center justify-between mt-1 pt-1 border-t border-[#2a2a2e] text-[9.5px] font-mono text-[#8a8a8e]">
                        <span className="text-emerald-400/80">In +{z.inflowPerMin}/m</span>
                        <span className="text-sky-400/80">Out -{z.outflowPerMin}/m</span>
                        <span>{Math.round(z.coveredAreaM2)} m²</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Export Controls (Phase 5) */}
            <section className="space-y-1.5 pt-2 border-t border-[#2e2e32]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9e9e9e]">
                Export Logs &amp; Telemetry
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleExport('json')}
                  className="py-1.5 rounded-sm bg-[#161618] border border-[#363638] hover:border-[#55555c] text-[11px] font-mono text-[#d4d4d4] hover:text-white flex items-center justify-center gap-1"
                >
                  <Download className="w-3 h-3" />
                  Export JSON
                </button>
                <button
                  type="button"
                  onClick={() => handleExport('csv')}
                  className="py-1.5 rounded-sm bg-[#161618] border border-[#363638] hover:border-[#55555c] text-[11px] font-mono text-[#d4d4d4] hover:text-white flex items-center justify-center gap-1"
                >
                  <Download className="w-3 h-3" />
                  Export CSV
                </button>
              </div>
            </section>
          </>
        )}

        {inspectorTab === 'ads' && (() => {
          const totalPm = adValueRows.reduce((s, r) => s + r.personMinutes, 0);
          const totalEur = adValueRows.reduce((s, r) => s + r.estimatedEur, 0);
          const topRow = adValueRows[0] ?? null;
          const maxIdx = Math.max(1, ...adValueRows.map((r) => r.relativeAdIndex));

          return (
            <div className="space-y-3">
              {/* Time Window Presets */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#9a9aa0]">
                  Valuation Time Window
                </div>
                <div className="grid grid-cols-2 gap-1">
                  {(Object.keys(AD_TIME_WINDOWS) as AdTimeWindowId[]).map((winId) => {
                    const w = AD_TIME_WINDOWS[winId];
                    const active = adWindowId === winId;
                    return (
                      <button
                        key={winId}
                        type="button"
                        onClick={() => void setAdWindowId(winId)}
                        className={`px-2 py-1.5 rounded-sm border text-left transition ${
                          active
                            ? 'bg-orange-500/20 border-orange-500/60 text-orange-200'
                            : 'bg-[#161618] border-[#2e2e34] text-[#9e9ea6] hover:text-white'
                        }`}
                      >
                        <div className="text-[10px] font-semibold capitalize">{winId}</div>
                        <div className="text-[9px] font-mono opacity-80">{w.shortLabel}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* KPI Strip */}
              <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono">
                <div className="rounded-sm border border-[#333338] bg-[#161618] p-2">
                  <div className="text-[#7a7a80]">PPL-MIN</div>
                  <div className="text-xs font-bold text-white mt-0.5">
                    {(totalPm / 1000).toFixed(1)}k
                  </div>
                </div>
                <div className="rounded-sm border border-orange-500/40 bg-orange-950/20 p-2">
                  <div className="text-orange-300/80">EST. POOL</div>
                  <div className="text-xs font-bold text-orange-200 mt-0.5">
                    €{(totalEur / 1000).toFixed(1)}k
                  </div>
                </div>
                <div className="rounded-sm border border-[#333338] bg-[#161618] p-2">
                  <div className="text-[#7a7a80]">TOP ZONE</div>
                  <div className="text-xs font-bold text-amber-300 mt-0.5">
                    {topRow ? `${topRow.relativeAdIndex.toFixed(2)}×` : '—'}
                  </div>
                </div>
              </div>

              {/* Methodology Separation Notice */}
              <div className="rounded-sm border border-orange-500/35 bg-orange-950/15 p-2 text-[10px] text-orange-100/85 leading-snug">
                <strong className="font-mono uppercase text-[9.5px] text-orange-300">
                  Measured Traffic vs. Indicative Valuation:
                </strong>{' '}
                Person-minutes are measured from crowd density; EUR figures &amp; price index are
                modeled sponsorship estimates, not binding ad rates.
              </div>

              {/* Visual Bar Chart of Relative Price Index */}
              <div className="rounded-sm border border-[#333338] bg-[#161618] p-2.5 space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-[#9a9aa0]">
                  Zone Price Index Ranking (×)
                </div>
                <div className="space-y-1.5">
                  {adValueRows.slice(0, 7).map((row) => {
                    const style = adIndexToFill(row.relativeAdIndex, maxIdx);
                    const pct = Math.max(10, Math.round((row.relativeAdIndex / maxIdx) * 100));
                    const isSel = selectedZoneId === row.zoneId;
                    return (
                      <button
                        key={row.zoneId}
                        type="button"
                        onClick={() => setSelectedZoneId(row.zoneId)}
                        className="w-full text-left group"
                      >
                        <div className="flex items-center justify-between text-[10px] font-mono mb-0.5">
                          <span className={isSel ? 'text-white font-semibold' : 'text-[#cccccc]'}>
                            {row.shortName}
                          </span>
                          <span style={{ color: style.badgeText }}>
                            {row.relativeAdIndex.toFixed(2)}× · €{row.estimatedEur.toLocaleString()}
                          </span>
                        </div>
                        <div className="h-2 w-full rounded-xs bg-[#26262c] overflow-hidden">
                          <div
                            className="h-full rounded-xs transition-all"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: style.stroke,
                              opacity: isSel ? 1 : 0.85,
                            }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Zone Valuation Story Cards */}
              <div className="space-y-1.5">
                {adValueRows.map((row) => {
                  const style = adIndexToFill(row.relativeAdIndex, maxIdx);
                  const isSel = selectedZoneId === row.zoneId;
                  return (
                    <button
                      key={row.zoneId}
                      type="button"
                      onClick={() => setSelectedZoneId(row.zoneId)}
                      className={`w-full text-left rounded-sm border p-2.5 space-y-1.5 transition ${
                        isSel
                          ? 'border-white bg-[#25252d]'
                          : 'border-[#333338] bg-[#1e1e1e] hover:border-[#4e4e58]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-white truncate">{row.name}</span>
                        <span
                          className="shrink-0 px-1.5 py-0.5 rounded-sm text-[9px] font-mono font-bold border"
                          style={{
                            color: style.badgeText,
                            borderColor: `${style.stroke}80`,
                            backgroundColor: style.fill,
                          }}
                        >
                          {style.tierLabel}
                        </span>
                      </div>
                      <p className="text-[10.5px] text-[#b4b4bc] leading-snug">{row.story}</p>
                      <div className="grid grid-cols-3 gap-1 pt-1 border-t border-[#2a2a30] text-[10px] font-mono">
                        <div>
                          <div className="text-[#707076]">EST. EUR</div>
                          <div className="font-bold" style={{ color: style.badgeText }}>
                            €{row.estimatedEur.toLocaleString()}
                          </div>
                        </div>
                        <div>
                          <div className="text-[#707076]">PPL-MIN</div>
                          <div className="text-[#e5e5e5]">{row.personMinutes.toLocaleString()}</div>
                        </div>
                        <div>
                          <div className="text-[#707076]">SHARE / IDX</div>
                          <div className="text-white">
                            {row.trafficSharePct}% · {row.relativeAdIndex.toFixed(2)}×
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })()}

        {inspectorTab === 'proof' && (
          <div className="space-y-3">
            <div className="rounded-sm border border-[#363638] bg-[#1e1e1e] p-2.5 space-y-2">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#8a8a8e]">
                Drone Camera Feed &amp; ML Output
              </div>
              <select
                value={selectedCam.id}
                onChange={(e) => setSelectedCameraId(e.target.value)}
                className="w-full bg-[#161618] border border-[#3a3a3d] rounded-sm px-2 py-1 text-xs text-white focus:outline-none"
              >
                {venue.cameras.map((cam) => (
                  <option key={cam.id} value={cam.id}>
                    {cam.name}
                  </option>
                ))}
              </select>
              <div className="text-[10px] font-mono text-[#8a8a8e]">
                BBox cells: [{selectedCam.bbox.join(', ')}] (end-exclusive)
              </div>
            </div>

            <div className="rounded-sm border border-[#363638] bg-[#1e1e1e] p-2.5 space-y-2">
              <div className="text-[10px] font-mono uppercase text-[#9e9ea4]">
                Predicted Density Map (CSRNet · MobileNetV3 ONNX)
              </div>
              <CameraHeatmapPreview
                bbox={selectedCam.bbox}
                grid={currentTick?.grid ?? null}
              />
              <div className="grid grid-cols-2 gap-2 pt-1 text-[10px] font-mono">
                <div className="rounded-sm bg-[#161618] border border-[#2e2e34] p-2">
                  <div className="text-[#7a7a7e]">PREDICTED COUNT</div>
                  <div className="text-sm font-bold text-white mt-0.5">
                    {(activeFrameEntry?.predictedCount ?? 0).toLocaleString()}
                  </div>
                </div>
                <div className="rounded-sm bg-[#161618] border border-[#2e2e34] p-2">
                  <div className="text-[#7a7a7e]">TICK / SHAPE</div>
                  <div className="text-xs font-semibold text-sky-300 mt-0.5">
                    #{currentTick?.tick ?? 0} · [150, 200]
                  </div>
                </div>
              </div>
              <p className="text-[10px] text-[#8a8a8e] leading-snug">
                Per-camera drone frames (`frames/index.json`) and `{`{out}.json`}` predictions bind
                automatically when present in REPLAY or LIVE datasets.
              </p>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
