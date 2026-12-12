import { useMemo } from 'react';
import type {
  ActiveTool,
  AdZoneMetrics,
  AlertItem,
  DensityFrame,
  GridPoint,
  LayerVisibility,
  RouteResponse,
  Venue,
  ZoneMetrics,
} from '../types/contracts';
import { computePolygonCentroid, formatCurrencyEur } from '../utils/format';
import { RISK_COLORS } from '../utils/thresholds';
import type { ViewportCamera } from './transform';

interface SpatialOverlaySvgProps {
  venue: Venue;
  camera: ViewportCamera;
  viewportWidth: number;
  viewportHeight: number;
  mode: 'density' | 'ads';
  layers: LayerVisibility;
  activeTool: ActiveTool;
  densityFrame: DensityFrame | null;
  zonesMetrics: ZoneMetrics[];
  adMetrics?: AdZoneMetrics[];
  alerts: AlertItem[];
  selectedZoneId: string | null;
  onSelectZone: (zoneId: string) => void;
  activeRoute: RouteResponse | null;
  selectedAlternativeId: string | null;
  onSelectAlternative?: (altId: string | null) => void;
}

function pointsToSvgString(pts: GridPoint[]): string {
  return pts.map(([x, y]) => `${x},${y}`).join(' ');
}

function adIndexToFill(priceIndex: number, maxIndex: number): { fill: string; stroke: string } {
  const ratio = Math.min(1, Math.max(0, priceIndex / Math.max(1, maxIndex)));
  if (ratio >= 0.78) {
    return { fill: 'rgba(249, 115, 22, 0.34)', stroke: '#F97316' };
  }
  if (ratio >= 0.5) {
    return { fill: 'rgba(245, 158, 11, 0.24)', stroke: '#F59E0B' };
  }
  if (ratio >= 0.28) {
    return { fill: 'rgba(6, 182, 212, 0.22)', stroke: '#06B6D4' };
  }
  return { fill: 'rgba(16, 185, 129, 0.14)', stroke: 'rgba(16, 185, 129, 0.6)' };
}

/**
 * Vector overlay rendered strictly in grid-cell coordinates using the single shared
 * ViewportCamera transform `translate(panX, panY) scale(scale)`.
 * Stroke widths and font sizes are inverse-scaled (`px / camera.scale`) so hairlines
 * stay razor-sharp at every zoom level.
 */
export function SpatialOverlaySvg({
  venue,
  camera,
  viewportWidth,
  viewportHeight,
  mode,
  layers,
  activeTool,
  densityFrame,
  zonesMetrics,
  adMetrics,
  alerts,
  selectedZoneId,
  onSelectZone,
  activeRoute,
  selectedAlternativeId,
  onSelectAlternative,
}: SpatialOverlaySvgProps) {
  const inv = 1 / camera.scale;

  const zoneMetricsMap = useMemo(() => {
    const map = new Map<string, ZoneMetrics>();
    for (const zm of zonesMetrics) map.set(zm.zone_id, zm);
    return map;
  }, [zonesMetrics]);

  const adMetricsMap = useMemo(() => {
    const map = new Map<string, AdZoneMetrics>();
    if (adMetrics) {
      for (const am of adMetrics) map.set(am.zone_id, am);
    }
    return map;
  }, [adMetrics]);

  const maxAdIndex = useMemo(() => {
    if (!adMetrics || adMetrics.length === 0) return 3;
    return Math.max(...adMetrics.map((a) => a.price_index), 1);
  }, [adMetrics]);

  const blockedCorridorIds = useMemo(() => {
    const set = new Set<string>();
    for (const a of alerts) {
      if (a.corridor_id) set.add(a.corridor_id);
    }
    return set;
  }, [alerts]);

  // Sample density grid labels cleanly so they never overlap
  const gridValueSamples = useMemo(() => {
    if (!layers.densityGrid || !densityFrame || mode !== 'density') return [];
    const step = camera.scale >= 9 ? 6 : camera.scale >= 5.5 ? 10 : 14;
    const samples: { x: number; y: number; val: number }[] = [];
    for (let y = Math.floor(step / 2); y < venue.height; y += step) {
      for (let x = Math.floor(step / 2); x < venue.width; x += step) {
        const idx = y * venue.width + x;
        if (venue.walkable_mask[idx] === 0) continue;
        const val = densityFrame.data[idx];
        if (val >= 0.45) {
          samples.push({ x, y, val });
        }
      }
    }
    return samples;
  }, [layers.densityGrid, densityFrame, mode, camera.scale, venue]);

  // Determine which route is currently displayed as primary (main route or clicked alternative)
  const displayedRoute = useMemo(() => {
    if (!activeRoute) return null;
    if (selectedAlternativeId) {
      const alt = activeRoute.alternatives.find((a) => a.id === selectedAlternativeId);
      if (alt) {
        return {
          path: alt.path,
          valid: alt.valid,
          entry_id: alt.entry_id,
          max_ppm2: alt.max_ppm2_on_path,
        };
      }
    }
    return {
      path: activeRoute.path,
      valid: activeRoute.valid,
      entry_id: activeRoute.entry_id,
      max_ppm2: activeRoute.max_ppm2_on_path,
    };
  }, [activeRoute, selectedAlternativeId]);

  const secondaryRoutes = useMemo(() => {
    if (!activeRoute) return [];
    if (selectedAlternativeId) {
      return [
        {
          id: '__primary__',
          path: activeRoute.path,
          valid: activeRoute.valid,
        },
        ...activeRoute.alternatives
          .filter((a) => a.id !== selectedAlternativeId)
          .map((a) => ({ id: a.id, path: a.path, valid: a.valid })),
      ];
    }
    return activeRoute.alternatives.map((a) => ({
      id: a.id,
      path: a.path,
      valid: a.valid,
    }));
  }, [activeRoute, selectedAlternativeId]);

  return (
    <svg
      width={viewportWidth}
      height={viewportHeight}
      className="absolute inset-0 pointer-events-none select-none overflow-visible"
    >
      <defs>
        <marker
          id="tw-flow-arrow"
          viewBox="0 0 8 8"
          refX="6"
          refY="4"
          markerWidth="4.5"
          markerHeight="4.5"
          orient="auto"
        >
          <path d="M0,1 L7,4 L0,7 z" fill="rgba(244, 244, 245, 0.65)" />
        </marker>
      </defs>

      {/* SINGLE AUTHORITATIVE TRANSFORM — exact match to HTML5 Canvas */}
      <g transform={`translate(${camera.panX}, ${camera.panY}) scale(${camera.scale})`}>
        {/* Venue outer boundary hairline */}
        <rect
          x={0}
          y={0}
          width={venue.width}
          height={venue.height}
          fill="none"
          stroke="rgba(255, 255, 255, 0.14)"
          strokeWidth={1 * inv}
        />

        {/* Emergency Corridors Layer */}
        {layers.corridors &&
          mode === 'density' &&
          venue.emergency.corridors.map((corr) => {
            const isAlerted = blockedCorridorIds.has(corr.id);
            const pts = pointsToSvgString(corr.path);
            return (
              <g key={corr.id}>
                <polyline
                  points={pts}
                  fill="none"
                  stroke={isAlerted ? 'rgba(239, 68, 68, 0.22)' : 'rgba(6, 182, 212, 0.14)'}
                  strokeWidth={(corr.width_cells ?? 3.5) * 0.9}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <polyline
                  points={pts}
                  fill="none"
                  stroke={isAlerted ? '#EF4444' : 'rgba(34, 211, 238, 0.55)'}
                  strokeWidth={1.3 * inv}
                  strokeDasharray={`${5 * inv} ${4 * inv}`}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

        {/* Venue Zones & Labels Layer */}
        {(layers.zones || mode === 'ads') &&
          venue.zones.map((zone) => {
            const zm = zoneMetricsMap.get(zone.id);
            const am = adMetricsMap.get(zone.id);
            const isSelected = selectedZoneId === zone.id;
            const [lx, ly] = zone.label_pos ?? computePolygonCentroid(zone.polygon);

            let fill = 'rgba(255, 255, 255, 0.025)';
            let stroke = 'rgba(255, 255, 255, 0.18)';

            if (mode === 'ads' && am) {
              const colors = adIndexToFill(am.price_index, maxAdIndex);
              fill = colors.fill;
              stroke = isSelected ? '#FFFFFF' : colors.stroke;
            } else if (zm) {
              const rc = RISK_COLORS[zm.level];
              fill = isSelected ? 'rgba(255, 255, 255, 0.08)' : 'rgba(12, 12, 14, 0.12)';
              stroke = isSelected ? '#FFFFFF' : zm.level === 'safe' ? 'rgba(255,255,255,0.2)' : rc.hex;
            }

            return (
              <g key={zone.id}>
                <polygon
                  points={pointsToSvgString(zone.polygon)}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={(isSelected ? 1.8 : 1) * inv}
                  strokeDasharray={isSelected ? undefined : `${4 * inv} ${3 * inv}`}
                  className={
                    activeTool === 'select'
                      ? 'pointer-events-auto cursor-pointer transition-opacity hover:opacity-95'
                      : 'pointer-events-none'
                  }
                  onClick={(e) => {
                    if (activeTool !== 'select') return;
                    e.stopPropagation();
                    onSelectZone(zone.id);
                  }}
                />

                {/* Zone Architectural Label */}
                <g transform={`translate(${lx}, ${ly})`} className="pointer-events-none">
                  <text
                    textAnchor="middle"
                    dominantBaseline="central"
                    fill={isSelected ? '#FFFFFF' : 'rgba(244, 244, 245, 0.88)'}
                    fontSize={10 * inv}
                    fontWeight={600}
                    letterSpacing={0.9 * inv}
                    style={{
                      fontFamily: 'Inter, sans-serif',
                      paintOrder: 'stroke',
                      stroke: 'rgba(12, 12, 14, 0.88)',
                      strokeWidth: `${3.2 * inv}px`,
                    }}
                  >
                    {zone.shortName || zone.name.toUpperCase()}
                  </text>

                  {mode === 'density' && zm && (
                    <text
                      y={12.5 * inv}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill={RISK_COLORS[zm.level].text}
                      fontSize={9.5 * inv}
                      fontWeight={600}
                      style={{
                        fontFamily: '"JetBrains Mono", monospace',
                        paintOrder: 'stroke',
                        stroke: 'rgba(12, 12, 14, 0.92)',
                        strokeWidth: `${3 * inv}px`,
                      }}
                    >
                      {zm.ppm2.toFixed(1)} ppl/m²
                    </text>
                  )}

                  {mode === 'ads' && am && (
                    <text
                      y={13 * inv}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="#F4F4F5"
                      fontSize={10 * inv}
                      fontWeight={600}
                      style={{
                        fontFamily: '"JetBrains Mono", monospace',
                        paintOrder: 'stroke',
                        stroke: 'rgba(12, 12, 14, 0.92)',
                        strokeWidth: `${3.2 * inv}px`,
                      }}
                    >
                      {am.price_index.toFixed(1)}× · {formatCurrencyEur(am.price_eur)}
                    </text>
                  )}
                </g>
              </g>
            );
          })}

        {/* Crowd Flow Arrows Layer */}
        {layers.flowArrows &&
          mode === 'density' &&
          densityFrame &&
          densityFrame.flowVectors.map((fv, idx) => {
            const len = Math.min(5.2, 2.0 + fv.magnitude * 1.9);
            const norm = Math.hypot(fv.vx, fv.vy) || 1;
            const dx = (fv.vx / norm) * len;
            const dy = (fv.vy / norm) * len;
            return (
              <line
                key={idx}
                x1={fv.x - dx * 0.4}
                y1={fv.y - dy * 0.4}
                x2={fv.x + dx * 0.6}
                y2={fv.y + dy * 0.6}
                stroke="rgba(244, 244, 245, 0.52)"
                strokeWidth={1.15 * inv}
                strokeLinecap="round"
                markerEnd="url(#tw-flow-arrow)"
              />
            );
          })}

        {/* Density Grid Numeric Values Layer */}
        {layers.densityGrid &&
          mode === 'density' &&
          gridValueSamples.map((s, idx) => (
            <text
              key={idx}
              x={s.x}
              y={s.y}
              textAnchor="middle"
              dominantBaseline="central"
              fill={s.val >= 4 ? '#FECACA' : s.val >= 2 ? '#FDE68A' : '#CFFAFE'}
              fontSize={8.5 * inv}
              fontWeight={500}
              style={{
                fontFamily: '"JetBrains Mono", monospace',
                paintOrder: 'stroke',
                stroke: 'rgba(12, 12, 14, 0.85)',
                strokeWidth: `${2.2 * inv}px`,
              }}
            >
              {s.val.toFixed(1)}
            </text>
          ))}

        {/* Emergency Entries (Ambulance Gates) */}
        {mode === 'density' &&
          venue.emergency.entries.map((entry) => {
            const isActiveOrigin = displayedRoute?.entry_id === entry.id;
            return (
              <g key={entry.id} transform={`translate(${entry.x}, ${entry.y})`}>
                <circle
                  r={(isActiveOrigin ? 7.5 : 5.5) * inv}
                  fill="#0C0C0E"
                  stroke={isActiveOrigin ? '#10B981' : '#22D3EE'}
                  strokeWidth={(isActiveOrigin ? 2 : 1.4) * inv}
                />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fill={isActiveOrigin ? '#34D399' : '#22D3EE'}
                  fontSize={7.5 * inv}
                  fontWeight={700}
                  style={{ fontFamily: '"JetBrains Mono", monospace' }}
                >
                  A
                </text>
                <text
                  y={12 * inv}
                  textAnchor="middle"
                  fill="#A1A1AA"
                  fontSize={8 * inv}
                  fontWeight={500}
                  style={{
                    fontFamily: '"JetBrains Mono", monospace',
                    paintOrder: 'stroke',
                    stroke: '#0C0C0E',
                    strokeWidth: `${2.5 * inv}px`,
                  }}
                >
                  {entry.name.split(' ')[0].toUpperCase()} GATE
                </text>
              </g>
            );
          })}

        {/* Medical Posts */}
        {mode === 'density' &&
          venue.emergency.medical_posts.map((post) => (
            <g key={post.id} transform={`translate(${post.x}, ${post.y})`}>
              <rect
                x={-5.5 * inv}
                y={-5.5 * inv}
                width={11 * inv}
                height={11 * inv}
                rx={2.5 * inv}
                fill="#141416"
                stroke="#F4F4F5"
                strokeWidth={1.1 * inv}
              />
              <path
                d={`M${-2.8 * inv},0 H${2.8 * inv} M0,${-2.8 * inv} V${2.8 * inv}`}
                stroke="#10B981"
                strokeWidth={1.7 * inv}
                strokeLinecap="round"
              />
            </g>
          ))}

        {/* Alternative Ambulance Routes (dashed muted green, or muted red if blocked) */}
        {mode === 'density' &&
          secondaryRoutes.map((alt) => {
            if (alt.path.length < 2) return null;
            return (
              <polyline
                key={alt.id}
                points={pointsToSvgString(alt.path)}
                fill="none"
                stroke={alt.valid ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.45)'}
                strokeWidth={2.2 * inv}
                strokeDasharray={`${6 * inv} ${5 * inv}`}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="pointer-events-auto cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectAlternative?.(alt.id === '__primary__' ? null : alt.id);
                }}
              />
            );
          })}

        {/* Active Ambulance Route (Electric Emerald #10B981 animated flow dashes; Red/Amber if invalid) */}
        {mode === 'density' && displayedRoute && displayedRoute.path.length >= 2 && (
          <g>
            {/* Outer subtle glow */}
            <polyline
              points={pointsToSvgString(displayedRoute.path)}
              fill="none"
              stroke={
                displayedRoute.valid
                  ? 'rgba(16, 185, 129, 0.28)'
                  : 'rgba(239, 68, 68, 0.32)'
              }
              strokeWidth={7 * inv}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Solid core rail */}
            <polyline
              points={pointsToSvgString(displayedRoute.path)}
              fill="none"
              stroke={displayedRoute.valid ? '#10B981' : '#EF4444'}
              strokeWidth={2.6 * inv}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Animated direction flow dashes */}
            {displayedRoute.valid && (
              <polyline
                points={pointsToSvgString(displayedRoute.path)}
                fill="none"
                stroke="#ECFDF5"
                strokeWidth={1.5 * inv}
                strokeDasharray={`${5 * inv} ${11 * inv}`}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="animate-route-flow"
              />
            )}
          </g>
        )}

        {/* Active Medical Incident Marker */}
        {mode === 'density' && activeRoute && (
          <g transform={`translate(${activeRoute.incident.x}, ${activeRoute.incident.y})`}>
            <circle
              r={12 * inv}
              fill={activeRoute.valid ? 'rgba(239, 68, 68, 0.22)' : 'rgba(245, 158, 11, 0.28)'}
              stroke={activeRoute.valid ? '#EF4444' : '#F59E0B'}
              strokeWidth={1.3 * inv}
              className="animate-critical-pulse"
            />
            <circle
              r={5.5 * inv}
              fill={activeRoute.valid ? '#EF4444' : '#F59E0B'}
              stroke="#FFFFFF"
              strokeWidth={1.6 * inv}
            />
            <path
              d={`M${-2.6 * inv},0 H${2.6 * inv} M0,${-2.6 * inv} V${2.6 * inv}`}
              stroke="#FFFFFF"
              strokeWidth={1.4 * inv}
              strokeLinecap="round"
            />
          </g>
        )}
      </g>
    </svg>
  );
}
