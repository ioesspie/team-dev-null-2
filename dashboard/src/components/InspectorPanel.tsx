import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Ambulance,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronRight,
  Crosshair,
  MapPin,
  PanelRightClose,
  PanelRightOpen,
  ShieldAlert,
  Utensils,
  Wine,
  X,
} from 'lucide-react';
import type {
  AlertItem,
  RouteResponse,
  Venue,
  ZoneMetrics,
} from '../types/contracts';
import {
  computePolygonCentroid,
  formatEta,
  formatFestivalTime,
  formatNumber,
  formatPpm2,
} from '../utils/format';
import { RISK_COLORS, SEVERITY_STYLES } from '../utils/thresholds';

interface InspectorPanelProps {
  collapsed: boolean;
  onToggleCollapse: () => void;
  venue: Venue;
  zonesMetrics: ZoneMetrics[];
  alerts: AlertItem[];
  selectedZoneId: string | null;
  onSelectZone: (zoneId: string) => void;
  onFocusPoint: (gx: number, gy: number) => void;
  activeRoute: RouteResponse | null;
  routeLoading: boolean;
  routeError: string | null;
  selectedAlternativeId: string | null;
  onSelectAlternative: (altId: string | null) => void;
  onClearIncident: () => void;
  onActivateMedicTool: () => void;
}

export function InspectorPanel({
  collapsed,
  onToggleCollapse,
  venue,
  zonesMetrics,
  alerts,
  selectedZoneId,
  onSelectZone,
  onFocusPoint,
  activeRoute,
  routeLoading,
  routeError,
  selectedAlternativeId,
  onSelectAlternative,
  onClearIncident,
  onActivateMedicTool,
}: InspectorPanelProps) {
  if (collapsed) {
    return (
      <aside className="w-[38px] shrink-0 bg-[#141416] border-l border-white/[0.08] flex flex-col items-center py-2.5 gap-3 z-20">
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Expand Inspector Panel"
          className="p-1.5 rounded text-zinc-400 hover:text-white hover:bg-[#1C1C20] transition-colors cursor-pointer"
        >
          <PanelRightOpen className="w-4 h-4" />
        </button>
        {alerts.length > 0 && (
          <div
            className="w-5 h-5 rounded-full bg-red-500/20 border border-red-500/50 text-[10px] font-mono text-red-300 flex items-center justify-center"
            title={`${alerts.length} Active Alerts`}
          >
            {alerts.length}
          </div>
        )}
      </aside>
    );
  }

  const selectedZoneDef = venue.zones.find((z) => z.id === selectedZoneId) ?? null;
  const selectedZoneMetrics =
    zonesMetrics.find((z) => z.zone_id === selectedZoneId) ?? null;

  // Amenity Ranking: live sorted list of Bars, Food, and Toilets
  const amenities = venue.zones
    .filter((z) => z.category === 'bar' || z.category === 'food' || z.category === 'toilet')
    .map((z) => {
      const m = zonesMetrics.find((zm) => zm.zone_id === z.id);
      const occupancyPct =
        m && z.capacity ? Math.min(100, Math.round((m.count / z.capacity) * 100)) : 0;
      return { zone: z, metrics: m, occupancyPct };
    })
    .sort((a, b) => (b.metrics?.ppm2 ?? 0) - (a.metrics?.ppm2 ?? 0));

  // Determine currently active route summary (primary vs clicked alternative)
  const displayedRouteSummary = (() => {
    if (!activeRoute) return null;
    if (selectedAlternativeId) {
      const alt = activeRoute.alternatives.find((a) => a.id === selectedAlternativeId);
      if (alt) {
        return {
          entryName: alt.entry_name,
          etaS: alt.eta_s,
          lengthM: alt.length_m,
          maxPpm2: alt.max_ppm2_on_path,
          valid: alt.valid,
          invalidReason: alt.invalid_reason,
          isAlt: true,
        };
      }
    }
    return {
      entryName: activeRoute.entry_name,
      etaS: activeRoute.eta_s,
      lengthM: activeRoute.length_m,
      maxPpm2: activeRoute.max_ppm2_on_path,
      valid: activeRoute.valid,
      invalidReason: activeRoute.invalid_reason,
      isAlt: false,
    };
  })();

  return (
    <aside className="w-[320px] shrink-0 bg-[#141416] border-l border-white/[0.08] flex flex-col min-h-0 z-20">
      {/* Inspector Header */}
      <div className="h-[36px] shrink-0 px-3 border-b border-white/[0.08] flex items-center justify-between">
        <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-400">
          Operations Inspector
        </span>
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Collapse Inspector"
          className="p-1 rounded text-zinc-500 hover:text-zinc-200 hover:bg-[#1C1C20] transition-colors cursor-pointer"
        >
          <PanelRightClose className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Scrollable Sections */}
      <div className="flex-1 overflow-y-auto divide-y divide-white/[0.08]">
        {/* 1. EMERGENCY ROUTE SECTION */}
        <section className="p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5">
              <Ambulance className="w-3.5 h-3.5 text-emerald-400" />
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-200">
                Emergency Route
              </h2>
            </div>
            {activeRoute || routeError ? (
              <button
                type="button"
                onClick={onClearIncident}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#1C1C20] hover:bg-red-500/20 border border-white/[0.08] text-[10px] font-mono text-zinc-300 hover:text-red-200 transition-colors cursor-pointer"
              >
                <X className="w-3 h-3" />
                Clear
              </button>
            ) : (
              <button
                type="button"
                onClick={onActivateMedicTool}
                className="flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-[10px] font-mono text-red-200 transition-colors cursor-pointer"
              >
                <Crosshair className="w-3 h-3" />
                Drop (I)
              </button>
            )}
          </div>

          {routeLoading ? (
            <div className="py-4 px-3 rounded-md bg-[#0C0C0E] border border-white/[0.07] text-xs font-mono text-zinc-400 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
              Computing optimal crowd-aware route...
            </div>
          ) : routeError ? (
            <div className="p-3 rounded-md bg-red-500/10 border border-red-500/40 text-xs text-red-200 space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-red-300">
                <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
                Routing Error
              </div>
              <p className="text-[11px] leading-relaxed text-red-200/90">{routeError}</p>
            </div>
          ) : activeRoute && displayedRouteSummary ? (
            <div className="space-y-2.5">
              {!displayedRouteSummary.valid && (
                <div className="p-2.5 rounded-md bg-red-500/12 border border-red-500/45 text-[11px] text-red-200 leading-relaxed">
                  <div className="font-semibold text-red-300 flex items-center gap-1.5 mb-0.5">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    Route Blocked / Invalid
                  </div>
                  {displayedRouteSummary.invalidReason || 'No valid passable path available.'}
                </div>
              )}

              {/* Origin + Target */}
              <div className="p-2.5 rounded-md bg-[#0C0C0E] border border-white/[0.07] space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-500">Origin Entry</span>
                  <span className="font-medium text-emerald-300">
                    {displayedRouteSummary.entryName}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-500">Incident Target</span>
                  <span className="font-mono tabular-nums text-zinc-200">
                    ({Math.round(activeRoute.incident.x * venue.cell_m)}m,{' '}
                    {Math.round(activeRoute.incident.y * venue.cell_m)}m)
                  </span>
                </div>

                {/* 3-Column Metrics */}
                <div className="grid grid-cols-3 gap-1.5 pt-1.5 border-t border-white/[0.06]">
                  <div className="bg-[#141416] rounded px-2 py-1.5">
                    <div className="text-[9px] font-mono uppercase text-zinc-500">ETA</div>
                    <div className="text-[13px] font-mono font-semibold tabular-nums text-emerald-300">
                      {displayedRouteSummary.valid ? formatEta(displayedRouteSummary.etaS) : 'BLK'}
                    </div>
                  </div>
                  <div className="bg-[#141416] rounded px-2 py-1.5">
                    <div className="text-[9px] font-mono uppercase text-zinc-500">Dist</div>
                    <div className="text-[13px] font-mono font-semibold tabular-nums text-zinc-100">
                      {displayedRouteSummary.valid ? `${displayedRouteSummary.lengthM}m` : '--'}
                    </div>
                  </div>
                  <div className="bg-[#141416] rounded px-2 py-1.5">
                    <div className="text-[9px] font-mono uppercase text-zinc-500">Max Dens</div>
                    <div
                      className="text-[13px] font-mono font-semibold tabular-nums"
                      style={{
                        color:
                          displayedRouteSummary.maxPpm2 >= 4
                            ? '#F87171'
                            : displayedRouteSummary.maxPpm2 >= 2
                              ? '#FBBF24'
                              : '#22D3EE',
                      }}
                    >
                      {formatPpm2(displayedRouteSummary.maxPpm2)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Clickable Alternatives */}
              {activeRoute.alternatives.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                    Routes & Alternatives
                  </div>
                  {/* Primary option button */}
                  <button
                    type="button"
                    onClick={() => onSelectAlternative(null)}
                    className={`w-full px-2.5 py-1.5 rounded text-left text-[11px] flex items-center justify-between border transition-colors cursor-pointer ${
                      selectedAlternativeId === null
                        ? 'bg-emerald-500/12 border-emerald-500/40 text-white'
                        : 'bg-[#0C0C0E] border-white/[0.06] text-zinc-400 hover:border-white/[0.15]'
                    }`}
                  >
                    <span className="truncate font-medium">
                      Primary · {activeRoute.entry_name}
                    </span>
                    <span className="font-mono tabular-nums text-[10px] shrink-0 ml-2">
                      {activeRoute.valid
                        ? `${formatEta(activeRoute.eta_s)} · ${activeRoute.length_m}m`
                        : 'BLOCKED'}
                    </span>
                  </button>

                  {activeRoute.alternatives.map((alt) => {
                    const isSel = selectedAlternativeId === alt.id;
                    return (
                      <button
                        key={alt.id}
                        type="button"
                        onClick={() => onSelectAlternative(alt.id)}
                        className={`w-full px-2.5 py-1.5 rounded text-left text-[11px] flex items-center justify-between border transition-colors cursor-pointer ${
                          isSel
                            ? alt.valid
                              ? 'bg-emerald-500/12 border-emerald-500/40 text-white'
                              : 'bg-red-500/12 border-red-500/40 text-red-200'
                            : 'bg-[#0C0C0E] border-white/[0.06] text-zinc-400 hover:border-white/[0.15]'
                        }`}
                      >
                        <span className="truncate">{alt.label}</span>
                        <span
                          className={`font-mono tabular-nums text-[10px] shrink-0 ml-2 ${
                            alt.valid ? 'text-zinc-300' : 'text-red-400'
                          }`}
                        >
                          {alt.valid ? `${formatEta(alt.eta_s)} · ${alt.length_m}m` : 'BLOCKED'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Mandatory Safety Disclaimer */}
              <p className="text-[10px] font-mono text-zinc-500 pt-1">
                Decision support — verify with field medics.
              </p>
            </div>
          ) : (
            <div className="p-3 rounded-md bg-[#0C0C0E] border border-dashed border-white/[0.1] text-[11px] text-zinc-400 leading-relaxed">
              Press <kbd className="px-1 py-0.5 rounded bg-[#1C1C20] font-mono text-zinc-200">I</kbd>{' '}
              and click any walkable cell on the venue to compute a crowd-avoiding ambulance route.
            </div>
          )}
        </section>

        {/* 2. ACTIVE ALERTS SECTION */}
        <section className="p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-200">
                Active Alerts
              </h2>
            </div>
            <span className="px-1.5 py-0.5 rounded bg-[#0C0C0E] border border-white/[0.08] text-[10px] font-mono tabular-nums text-zinc-300">
              {alerts.length}
            </span>
          </div>

          {alerts.length === 0 ? (
            <div className="p-3 rounded-md bg-[#0C0C0E] border border-white/[0.06] text-[11px] text-zinc-500">
              All zones & emergency corridors operating within safe density thresholds (&lt; 2.5 ppl/m²).
            </div>
          ) : (
            <div className="space-y-2">
              {alerts.map((alert) => {
                const st = SEVERITY_STYLES[alert.severity];
                const zoneName = venue.zones.find((z) => z.id === alert.zone_id)?.name;
                return (
                  <button
                    key={alert.id}
                    type="button"
                    onClick={() => {
                      if (alert.zone_id) onSelectZone(alert.zone_id);
                      if (alert.focus) {
                        onFocusPoint(alert.focus[0], alert.focus[1]);
                      } else if (alert.zone_id) {
                        const zd = venue.zones.find((z) => z.id === alert.zone_id);
                        if (zd) {
                          const [cx, cy] = zd.label_pos ?? computePolygonCentroid(zd.polygon);
                          onFocusPoint(cx, cy);
                        }
                      }
                    }}
                    className="w-full text-left p-2.5 rounded-md bg-[#0C0C0E] hover:bg-[#1C1C20] border transition-colors cursor-pointer group"
                    style={{ borderColor: st.border }}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono uppercase font-semibold tracking-wider"
                        style={{ backgroundColor: st.badgeBg, color: st.badgeText }}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: st.dot }}
                        />
                        {alert.kind.replace('_', ' ')}
                      </span>
                      <span className="text-[10px] font-mono tabular-nums text-zinc-500">
                        {formatFestivalTime(alert.t, venue.gates_open_min)}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-200 leading-snug mb-1.5">
                      {alert.message}
                    </p>
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06] text-[10px]">
                      <span className="text-cyan-300 font-medium truncate">
                        Action: {alert.action}
                      </span>
                      <ChevronRight className="w-3 h-3 text-zinc-500 group-hover:text-white shrink-0" />
                    </div>
                    {zoneName && (
                      <div className="mt-1 flex items-center gap-1 text-[9px] font-mono text-zinc-500">
                        <MapPin className="w-2.5 h-2.5" />
                        <span>{zoneName}</span>
                        {alert.forecast_min && (
                          <span className="ml-auto text-amber-400">
                            +{alert.forecast_min}m forecast
                          </span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 3. SELECTED ZONE INSPECTOR */}
        <section className="p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <div className="flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-cyan-400" />
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-200">
                Selected Zone
              </h2>
            </div>
            {selectedZoneMetrics && (
              <span
                className="px-1.5 py-0.5 rounded text-[9px] font-mono uppercase font-semibold"
                style={{
                  backgroundColor: RISK_COLORS[selectedZoneMetrics.level].bg,
                  color: RISK_COLORS[selectedZoneMetrics.level].text,
                  border: `1px solid ${RISK_COLORS[selectedZoneMetrics.level].border}`,
                }}
              >
                {RISK_COLORS[selectedZoneMetrics.level].label}
              </span>
            )}
          </div>

          {selectedZoneDef && selectedZoneMetrics ? (
            <div className="p-2.5 rounded-md bg-[#0C0C0E] border border-white/[0.07] space-y-2.5">
              <div>
                <div className="text-[13px] font-semibold text-white">{selectedZoneDef.name}</div>
                <div className="text-[10px] font-mono uppercase text-zinc-500">
                  {selectedZoneDef.category} ·{' '}
                  {selectedZoneDef.area_m2 ? `${formatNumber(selectedZoneDef.area_m2)} m²` : 'Dynamic'}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <div className="p-2 rounded bg-[#141416]">
                  <div className="text-[9px] font-mono uppercase text-zinc-500">Headcount</div>
                  <div className="text-[14px] font-mono font-semibold tabular-nums text-white">
                    {formatNumber(selectedZoneMetrics.count)}
                  </div>
                </div>
                <div className="p-2 rounded bg-[#141416]">
                  <div className="text-[9px] font-mono uppercase text-zinc-500">Density</div>
                  <div
                    className="text-[14px] font-mono font-semibold tabular-nums"
                    style={{ color: RISK_COLORS[selectedZoneMetrics.level].text }}
                  >
                    {formatPpm2(selectedZoneMetrics.ppm2)}{' '}
                    <span className="text-[9px] text-zinc-500">ppl/m²</span>
                  </div>
                </div>
                <div className="p-2 rounded bg-[#141416]">
                  <div className="text-[9px] font-mono uppercase text-zinc-500 flex items-center gap-1">
                    <ArrowDownLeft className="w-2.5 h-2.5 text-emerald-400" />
                    Inflow
                  </div>
                  <div className="text-[12px] font-mono tabular-nums text-zinc-200">
                    +{formatNumber(selectedZoneMetrics.inflow)}/m
                  </div>
                </div>
                <div className="p-2 rounded bg-[#141416]">
                  <div className="text-[9px] font-mono uppercase text-zinc-500 flex items-center gap-1">
                    <ArrowUpRight className="w-2.5 h-2.5 text-orange-400" />
                    Outflow
                  </div>
                  <div className="text-[12px] font-mono tabular-nums text-zinc-200">
                    -{formatNumber(selectedZoneMetrics.outflow)}/m
                  </div>
                </div>
              </div>

              <div className="pt-1.5 border-t border-white/[0.06] space-y-1 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-zinc-500">Dwell Exposure</span>
                  <span className="font-mono tabular-nums text-zinc-200">
                    {formatNumber(selectedZoneMetrics.dwell_person_min)} p·min
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-500">+10 min Forecast</span>
                  <span className="font-mono tabular-nums text-cyan-300">
                    {formatPpm2(selectedZoneMetrics.forecast_10min)} ppl/m²
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-md bg-[#0C0C0E] border border-white/[0.06] text-[11px] text-zinc-500">
              Click any zone polygon on the canvas to inspect live headcount, flow balance, and 10-minute forecast.
            </div>
          )}
        </section>

        {/* 4. AMENITY RANKING */}
        <section className="p-3.5">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-zinc-200">
              Amenity Ranking
            </h2>
            <span className="text-[9px] font-mono uppercase text-zinc-500">Bars · Food · WC</span>
          </div>

          <div className="space-y-2">
            {amenities.map(({ zone, metrics, occupancyPct }) => {
              const ppm2 = metrics?.ppm2 ?? 0;
              const rc = RISK_COLORS[metrics?.level ?? 'safe'];
              const isSelected = selectedZoneId === zone.id;
              return (
                <button
                  key={zone.id}
                  type="button"
                  onClick={() => {
                    onSelectZone(zone.id);
                    const [cx, cy] = zone.label_pos ?? computePolygonCentroid(zone.polygon);
                    onFocusPoint(cx, cy);
                  }}
                  className={`w-full text-left p-2 rounded-md border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[#1C1C20] border-white/[0.22]'
                      : 'bg-[#0C0C0E] border-white/[0.06] hover:border-white/[0.14]'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="flex items-center gap-1.5 text-zinc-200 font-medium truncate">
                      {zone.category === 'bar' ? (
                        <Wine className="w-3 h-3 text-cyan-400 shrink-0" />
                      ) : zone.category === 'food' ? (
                        <Utensils className="w-3 h-3 text-amber-400 shrink-0" />
                      ) : (
                        <MapPin className="w-3 h-3 text-zinc-400 shrink-0" />
                      )}
                      <span className="truncate">{zone.name}</span>
                    </span>
                    <span
                      className="font-mono text-[10px] tabular-nums font-semibold shrink-0 ml-2"
                      style={{ color: rc.text }}
                    >
                      {formatPpm2(ppm2)} ppl/m²
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.max(6, occupancyPct)}%`,
                        backgroundColor: rc.hex,
                      }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[9px] font-mono text-zinc-500 tabular-nums">
                    <span>{formatNumber(metrics?.count ?? 0)} ppl</span>
                    <span>{occupancyPct}% cap</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
}
