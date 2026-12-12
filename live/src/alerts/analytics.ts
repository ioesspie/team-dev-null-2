import { pointInPolygon } from '@sim/utils/geometry';
import {
  CELL_AREA_M2,
  DENSITY_THRESHOLDS,
  GRID_H,
  GRID_W,
  TIMELINE_STEP_MIN,
  classifyRisk,
} from '../constants';
import type {
  CellCoord,
  LiveAlert,
  VenueConfig,
  VenueZone,
  ZoneTelemetry,
} from '../types/live';

export interface ZoneCellIndex {
  zone: VenueZone;
  /** Flat grid indices belonging to this zone (cell-center inside polygon). */
  cellIndices: number[];
  centroid: CellCoord;
}

/**
 * Polygon-to-grid cell rasterization using `@sim/utils/geometry`'s `pointInPolygon`.
 *
 * Boundary handling method:
 * Each grid cell `(x, y)` is tested at its exact center `(x + 0.5, y + 0.5)` against
 * each zone polygon. Using half-integer cell centers guarantees that adjacent polygons
 * sharing an integer grid edge never double-count boundary cells.
 */
export function buildZoneCellIndices(venue: VenueConfig): ZoneCellIndex[] {
  return venue.zones.map((zone) => {
    let minX = GRID_W;
    let maxX = 0;
    let minY = GRID_H;
    let maxY = 0;
    for (const p of zone.polygon) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const x0 = Math.max(0, Math.floor(minX));
    const x1 = Math.min(GRID_W - 1, Math.ceil(maxX));
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(GRID_H - 1, Math.ceil(maxY));

    const cellIndices: number[] = [];
    let sumX = 0;
    let sumY = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (pointInPolygon(x + 0.5, y + 0.5, zone.polygon)) {
          cellIndices.push(y * GRID_W + x);
          sumX += x;
          sumY += y;
        }
      }
    }

    const centroid: CellCoord =
      cellIndices.length > 0
        ? { x: Math.round(sumX / cellIndices.length), y: Math.round(sumY / cellIndices.length) }
        : { x: Math.round(zone.labelPos.x), y: Math.round(zone.labelPos.y) };

    return { zone, cellIndices, centroid };
  });
}

export interface ZoneHistorySample {
  tick: number;
  headcount: number;
  effectiveDensity: number;
  peakDensity: number;
}

/**
 * Compute zone telemetry for the current density grid, respecting camera coverage
 * (no-data cells are excluded from covered area and headcount).
 * Uses recent history per zone (up to last 3 ticks) for inflow/outflow and linear 10-min forecast.
 */
export function computeZoneTelemetry(
  grid: Float32Array,
  coverageMask: Uint8Array,
  zoneIndices: ZoneCellIndex[],
  historyByZone: Map<string, ZoneHistorySample[]>,
): ZoneTelemetry[] {
  return zoneIndices.map(({ zone, cellIndices, centroid }) => {
    let headcount = 0;
    let coveredCells = 0;
    let peakDensity = 0;

    for (let i = 0; i < cellIndices.length; i++) {
      const idx = cellIndices[i];
      if (coverageMask[idx] === 0) continue;
      coveredCells += 1;
      const cellPeople = grid[idx];
      headcount += cellPeople;
      const d = cellPeople / CELL_AREA_M2;
      if (d > peakDensity) peakDensity = d;
    }

    const areaM2 = cellIndices.length * CELL_AREA_M2;
    const coveredAreaM2 = coveredCells * CELL_AREA_M2;
    const effectiveDensity = coveredAreaM2 > 0 ? headcount / coveredAreaM2 : 0;

    // Linear trend from recent history (each tick = TIMELINE_STEP_MIN = 5 min)
    const hist = historyByZone.get(zone.id) ?? [];
    let inflowPerMin = 0;
    let outflowPerMin = 0;
    let slopePeakPerMin = 0;

    if (hist.length >= 1) {
      const prev = hist[hist.length - 1];
      const deltaPeople = headcount - prev.headcount;
      const netRate = deltaPeople / TIMELINE_STEP_MIN;
      // Estimate gross flow around a baseline ambient churn
      const ambientChurn = Math.round(headcount * 0.012);
      if (netRate >= 0) {
        inflowPerMin = Math.round(netRate + ambientChurn);
        outflowPerMin = ambientChurn;
      } else {
        inflowPerMin = ambientChurn;
        outflowPerMin = Math.round(Math.abs(netRate) + ambientChurn);
      }

      // Linear slope over available window (up to 3 previous samples)
      const earliest = hist[Math.max(0, hist.length - 2)];
      const tickSpan = Math.max(1, hist.length >= 2 ? 2 : 1);
      const minSpan = tickSpan * TIMELINE_STEP_MIN;
      slopePeakPerMin = (peakDensity - earliest.peakDensity) / minSpan;
    }

    const forecast10mDensity = Math.max(
      0,
      Math.min(7.5, peakDensity + slopePeakPerMin * 10),
    );

    const effectiveRiskDensity = Math.max(effectiveDensity, peakDensity);

    return {
      zoneId: zone.id,
      name: zone.name,
      shortName: zone.shortName,
      headcount: Math.round(headcount),
      areaM2,
      coveredAreaM2,
      effectiveDensity: Number(effectiveDensity.toFixed(2)),
      peakDensity: Number(peakDensity.toFixed(2)),
      riskLevel: classifyRisk(effectiveRiskDensity),
      inflowPerMin,
      outflowPerMin,
      forecast10mDensity: Number(forecast10mDensity.toFixed(2)),
      forecast10mRisk: classifyRisk(forecast10mDensity),
      centroid,
    };
  });
}

/**
 * Evaluate operational crowd-safety alerts with deduplication per (type, zoneId).
 *
 * Categories:
 * - `crush_risk`: Zone reaches >= 5.0 ppl/m² (critical crowding requiring operator attention).
 * - `bottleneck`: Rapid density rise (+0.65 ppl/m² per 10m) at a corridor/chokepoint >= 2.3 ppl/m².
 * - `corridor_blocked`: Emergency corridor predicted to reach >= 5.0 ppl/m² within ~10 minutes.
 */
export function evaluateAlerts(
  telemetry: ZoneTelemetry[],
  venue: VenueConfig,
  festivalTime: string,
): LiveAlert[] {
  const alertsByKey = new Map<string, LiveAlert>();
  const corridorZoneIds = new Set(venue.corridors.map((c) => c.zoneId));

  for (const z of telemetry) {
    const trendPer10m = Number((z.forecast10mDensity - z.peakDensity).toFixed(2));
    const isCorridorOrChoke =
      corridorZoneIds.has(z.zoneId) ||
      venue.zones.find((vz) => vz.id === z.zoneId)?.kind === 'corridor';

    // 1. Critical density (crush_risk)
    if (z.peakDensity >= DENSITY_THRESHOLDS.CRITICAL) {
      const key = `crush_risk:${z.zoneId}`;
      alertsByKey.set(key, {
        id: key,
        type: 'crush_risk',
        severity: 'critical',
        zoneId: z.zoneId,
        location: z.name,
        cell: z.centroid,
        currentDensity: z.peakDensity,
        trendPer10m,
        timestamp: festivalTime,
        recommendation: isCorridorOrChoke
          ? `Critical crowding detected (${z.peakDensity.toFixed(1)} ppl/m²). Meter inflow with stewards, verify visually via drone feed, and divert emergency traffic to alternate corridor.`
          : `Critical crowding detected (${z.peakDensity.toFixed(1)} ppl/m²). Dispatch crowd stewards to relieve perimeter pressure and confirm conditions on-site.`,
      });
    }

    // 2. Corridor-blocked 10-min forecast
    if (
      isCorridorOrChoke &&
      z.peakDensity < DENSITY_THRESHOLDS.CRITICAL &&
      z.forecast10mDensity >= DENSITY_THRESHOLDS.CRITICAL &&
      trendPer10m > 0.3
    ) {
      const key = `corridor_blocked:${z.zoneId}`;
      alertsByKey.set(key, {
        id: key,
        type: 'corridor_blocked',
        severity: 'high',
        zoneId: z.zoneId,
        location: z.name,
        cell: z.centroid,
        currentDensity: z.peakDensity,
        trendPer10m,
        timestamp: festivalTime,
        recommendation: `Projected to reach ≥ 5.0 ppl/m² within ~10 min (forecast ${z.forecast10mDensity.toFixed(1)} ppl/m²). Pre-position stewards and prepare Corridor C3 bypass.`,
      });
    }

    // 3. Rapid bottleneck buildup
    if (
      (isCorridorOrChoke || z.peakDensity >= DENSITY_THRESHOLDS.HIGH) &&
      z.peakDensity >= 2.3 &&
      z.peakDensity < DENSITY_THRESHOLDS.CRITICAL &&
      trendPer10m >= 0.65
    ) {
      const key = `bottleneck:${z.zoneId}`;
      alertsByKey.set(key, {
        id: key,
        type: 'bottleneck',
        severity: z.peakDensity >= DENSITY_THRESHOLDS.HIGH ? 'high' : 'warning',
        zoneId: z.zoneId,
        location: z.name,
        cell: z.centroid,
        currentDensity: z.peakDensity,
        trendPer10m,
        timestamp: festivalTime,
        recommendation: `Rapid density rise (+${trendPer10m.toFixed(1)} ppl/m² / 10m). Open lateral relief lanes and stagger stage-to-stage movement.`,
      });
    }
  }

  const severityOrder = { critical: 0, high: 1, warning: 2 };
  return Array.from(alertsByKey.values()).sort((a, b) => {
    const s = severityOrder[a.severity] - severityOrder[b.severity];
    if (s !== 0) return s;
    return b.currentDensity - a.currentDensity;
  });
}

export interface AdValueZoneRow {
  zoneId: string;
  name: string;
  shortName: string;
  avgOccupancy: number;
  personMinutes: number;
  trafficSharePct: number;
  relativeAdIndex: number; // 1.00x = venue average
  /** Modeled indicative sponsorship/LED package estimate in EUR (distinct from measured traffic) */
  estimatedEur: number;
  tier: 'premium' | 'high' | 'mid' | 'entry';
  story: string;
}

/**
 * Business & Ads valuation analytics.
 * Computes measured/simulated person-minutes over a selected time window and derives:
 * - Relative advertising value index (1.00x = venue average)
 * - Modeled indicative EUR sponsorship estimate (clearly labeled as indicative)
 * - Short commercial story explaining why each zone is priced in its tier.
 */
export function computeAdValueAnalytics(
  grids: Float32Array[],
  coverageMask: Uint8Array,
  zoneIndices: ZoneCellIndex[],
  stepMinutes = TIMELINE_STEP_MIN,
): AdValueZoneRow[] {
  if (grids.length === 0) return [];
  const rawRows = zoneIndices.map(({ zone, cellIndices }) => {
    let totalPersonMin = 0;
    for (const grid of grids) {
      let sum = 0;
      for (let i = 0; i < cellIndices.length; i++) {
        const idx = cellIndices[i];
        if (coverageMask[idx] === 1) sum += grid[idx];
      }
      totalPersonMin += sum * stepMinutes;
    }
    const avgOccupancy = totalPersonMin / (grids.length * stepMinutes);
    return {
      zone,
      avgOccupancy: Math.round(avgOccupancy),
      personMinutes: Math.round(totalPersonMin),
      weightedScore: totalPersonMin * zone.adWeight,
    };
  });

  const totalPm = rawRows.reduce((acc, r) => acc + r.personMinutes, 0) || 1;
  const avgWeighted =
    rawRows.reduce((acc, r) => acc + r.weightedScore, 0) / Math.max(1, rawRows.length) || 1;

  // Indicative base rate: €1,800 per 1.00x venue-average zone per evening window
  const windowScale = Math.max(0.25, Math.min(1.0, grids.length / 43));

  const mapped = rawRows.map((r) => {
    const relativeAdIndex = Number((r.weightedScore / avgWeighted).toFixed(2));
    const trafficSharePct = Number(((r.personMinutes / totalPm) * 100).toFixed(1));
    const estimatedEur = Math.round((relativeAdIndex * 1850 * windowScale) / 50) * 50;

    let tier: AdValueZoneRow['tier'] = 'entry';
    let story = 'Value-tier secondary footfall — suited for directional signage & budget sponsors.';
    if (relativeAdIndex >= 1.55) {
      tier = 'premium';
      story = `Flagship Tier-1 inventory: ${trafficSharePct}% of total venue attention with sustained headliner dwell.`;
    } else if (relativeAdIndex >= 1.05) {
      tier = 'high';
      story = `High-visibility corridor/plaza capturing ${r.avgOccupancy.toLocaleString()} avg attendees per minute.`;
    } else if (relativeAdIndex >= 0.65) {
      tier = 'mid';
      story = `Balanced mid-tier exposure with steady cross-stage traffic (${trafficSharePct}% share).`;
    }

    return {
      zoneId: r.zone.id,
      name: r.zone.name,
      shortName: r.zone.shortName,
      avgOccupancy: r.avgOccupancy,
      personMinutes: r.personMinutes,
      trafficSharePct,
      relativeAdIndex,
      estimatedEur,
      tier,
      story,
    };
  });

  return mapped.sort((a, b) => b.relativeAdIndex - a.relativeAdIndex);
}
