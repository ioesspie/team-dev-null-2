import type {
  AdZoneMetrics,
  AlertItem,
  DensityFrame,
  FlowVector,
  RouteResponse,
  TimelineSparkPoint,
  Venue,
  ZoneDefinition,
  ZoneMetrics,
} from '../types/contracts';
import { computePolygonCentroid, pointInPolygon } from '../utils/format';
import { classifyDensity, DENSITY_THRESHOLDS } from '../utils/thresholds';
import { computeMockEmergencyRoute } from './astarRouter';
import { getMockTimeline } from './venueData';

interface SyntheticCluster {
  x: number;
  y: number;
  sx: number;
  sy: number;
  amp: number;
  zoneId?: string;
}

function phaseWeight(min: number, start: number, peak: number, end: number): number {
  if (min <= start || min >= end) return 0;
  if (min <= peak) {
    const u = (min - start) / Math.max(1, peak - start);
    return u * u * (3 - 2 * u);
  }
  const u = (end - min) / Math.max(1, end - peak);
  return u * u * (3 - 2 * u);
}

function rampUp(min: number, start: number, full: number): number {
  if (min <= start) return 0;
  if (min >= full) return 1;
  const u = (min - start) / Math.max(1, full - start);
  return u * u * (3 - 2 * u);
}

function zoneCenter(z: ZoneDefinition, venue: Venue): [number, number] {
  if (z.label_pos) return z.label_pos;
  if (z.polygon.length > 0) return computePolygonCentroid(z.polygon);
  return [venue.width * 0.5, venue.height * 0.5];
}

function zoneSpread(z: ZoneDefinition, venue: Venue): [number, number] {
  if (z.polygon.length < 3) {
    return [Math.max(8, venue.width * 0.06), Math.max(8, venue.height * 0.06)];
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of z.polygon) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const sx = Math.max(6, Math.min(32, (maxX - minX) * 0.45));
  const sy = Math.max(6, Math.min(32, (maxY - minY) * 0.45));
  return [sx, sy];
}

/**
 * Generates realistic crowd clusters dynamically from ANY Simulator venue JSON
 * across a 210-minute festival evening arc (gates open -> warmup -> headliner peak -> egress).
 */
function buildClustersForVenue(tSeconds: number, venue: Venue): SyntheticCluster[] {
  const m = Math.max(0, Math.min(210, tSeconds / 60));
  const wave = Math.sin(m * 0.17) * 0.12;
  const clusters: SyntheticCluster[] = [];

  const stages = venue.zones.filter((z) => z.category === 'stage' || z.category === 'vip');
  const gates = venue.zones.filter((z) => z.category === 'gate');
  const amenities = venue.zones.filter(
    (z) => z.category !== 'stage' && z.category !== 'vip' && z.category !== 'gate',
  );

  // 1. Stage / VIP headliner & rotation waves
  stages.forEach((z, idx) => {
    const [cx, cy] = zoneCenter(z, venue);
    const [sx, sy] = zoneSpread(z, venue);
    const isPrimary = idx === 0;
    const peakMin = isPrimary ? 96 : 65 + ((idx * 42) % 105);
    const peakAmp = isPrimary ? 5.15 : 3.65;
    const amp =
      0.55 * rampUp(m, 0, 30) +
      peakAmp * phaseWeight(m, Math.max(0, peakMin - 58), peakMin, Math.min(220, peakMin + 64)) +
      0.85 * phaseWeight(m, 130, 170, 215) +
      wave * (idx % 2 === 0 ? 1 : -0.6);

    clusters.push({
      x: cx,
      y: cy,
      sx: sx * 1.15,
      sy: sy * 1.15,
      amp: Math.max(0.2, amp),
      zoneId: z.id,
    });
  });

  // 2. Gates: arrival surge early + egress surge late
  gates.forEach((z, idx) => {
    const [cx, cy] = zoneCenter(z, venue);
    const [sx, sy] = zoneSpread(z, venue);
    const arrival = 2.4 * phaseWeight(m, -10, 24 + idx * 6, 95);
    const egress = 2.9 * rampUp(m, 162, 206);
    clusters.push({
      x: cx,
      y: cy,
      sx: Math.max(7, sx),
      sy: Math.max(7, sy),
      amp: Math.max(0.25, 0.35 + arrival + egress),
      zoneId: z.id,
    });
  });

  // 3. Attractions, Food, Bars, Plazas: warm-up & between-set waves
  amenities.forEach((z, idx) => {
    const [cx, cy] = zoneCenter(z, venue);
    const [sx, sy] = zoneSpread(z, venue);
    const earlyPeak = 45 + (idx % 3) * 18;
    const latePeak = 142 + (idx % 3) * 16;
    const amp =
      0.35 +
      2.35 * phaseWeight(m, 8, earlyPeak, earlyPeak + 55) +
      2.15 * phaseWeight(m, 105, latePeak, 212);
    clusters.push({
      x: cx,
      y: cy,
      sx: Math.max(7, sx),
      sy: Math.max(7, sy),
      amp: Math.max(0.18, amp),
      zoneId: z.id,
    });
  });

  // 4. Transit corridor wave between primary gate and primary stage (highlights fence bottlenecks!)
  if (gates.length > 0 && stages.length > 0) {
    const [gx, gy] = zoneCenter(gates[0], venue);
    const [sx, sy] = zoneCenter(stages[0], venue);
    const midX = (gx + sx) * 0.5;
    const midY = (gy + sy) * 0.5;
    const corridorSurge =
      0.4 +
      1.6 * phaseWeight(m, 20, 68, 115) +
      3.95 * phaseWeight(m, 82, 98, 136) +
      1.8 * phaseWeight(m, 130, 162, 200);
    clusters.push({
      x: midX,
      y: midY,
      sx: Math.max(10, Math.min(28, venue.width * 0.075)),
      sy: Math.max(10, Math.min(28, venue.height * 0.075)),
      amp: corridorSurge,
    });
  }

  // Fallback if venue has no zones yet: central plaza wave
  if (clusters.length === 0) {
    clusters.push({
      x: venue.width * 0.5,
      y: venue.height * 0.5,
      sx: Math.max(12, Math.min(36, venue.width * 0.14)),
      sy: Math.max(12, Math.min(36, venue.height * 0.14)),
      amp: 0.6 + 3.8 * phaseWeight(m, 10, 96, 205),
    });
  }

  return clusters;
}

/** Fast gradient flow vectors sampled on a coarse stride */
function deriveCoarseFlow(ppm2: Float32Array, width: number, height: number): FlowVector[] {
  const stride = Math.max(12, Math.round(Math.max(width, height) / 18));
  const vectors: FlowVector[] = [];
  for (let y = stride; y < height - stride; y += stride) {
    for (let x = stride; x < width - stride; x += stride) {
      const center = ppm2[y * width + x];
      if (center < 0.35) continue;
      const gx = ppm2[y * width + (x + 2)] - ppm2[y * width + (x - 2)];
      const gy = ppm2[(y + 2) * width + x] - ppm2[(y - 2) * width + x];
      const mag = Math.hypot(gx, gy);
      if (mag > 0.08) {
        vectors.push({
          x,
          y,
          vx: gx * 2.4,
          vy: gy * 2.4,
          magnitude: Math.min(mag * 1.6, 3.0),
        });
      }
    }
  }
  return vectors;
}

/**
 * Generates a full mock DensityFrame on any arbitrary Venue JSON (including large 440x293+ Simulator venues)
 * using bounding-box Gaussian splatting so it finishes in < 5ms.
 */
export function generateVenueMockDensityFrame(tSeconds: number, venue: Venue): DensityFrame {
  const { width, height, cell_m, walkable_mask } = venue;
  const total = width * height;
  const ppm2 = new Float32Array(total);
  const clusters = buildClustersForVenue(tSeconds, venue);

  const m = tSeconds / 60;
  const ambient = 0.06 + 0.14 * phaseWeight(m, 0, 100, 210);

  // Fill walkable cells with ambient baseline
  for (let i = 0; i < total; i++) {
    if (walkable_mask[i] === 1) {
      ppm2[i] = ambient;
    }
  }

  // Splat each Gaussian cluster only within its 3-sigma bounding box
  for (let k = 0; k < clusters.length; k++) {
    const c = clusters[k];
    const rx = Math.ceil(c.sx * 3.0);
    const ry = Math.ceil(c.sy * 3.0);
    const x0 = Math.max(0, Math.floor(c.x - rx));
    const x1 = Math.min(width - 1, Math.ceil(c.x + rx));
    const y0 = Math.max(0, Math.floor(c.y - ry));
    const y1 = Math.min(height - 1, Math.ceil(c.y + ry));
    const invSx2 = 0.5 / (c.sx * c.sx);
    const invSy2 = 0.5 / (c.sy * c.sy);

    for (let y = y0; y <= y1; y++) {
      const dy = y - c.y;
      const dy2 = dy * dy * invSy2;
      const rowOffset = y * width;
      for (let x = x0; x <= x1; x++) {
        const idx = rowOffset + x;
        if (walkable_mask[idx] === 0) continue;
        const dx = x - c.x;
        const d2 = dx * dx * invSx2 + dy2;
        if (d2 > 4.6) continue;
        ppm2[idx] += c.amp * Math.exp(-d2);
      }
    }
  }

  const cellArea = cell_m * cell_m;
  let peakPpm2 = 0;
  let totalPeople = 0;
  for (let i = 0; i < total; i++) {
    let v = ppm2[i];
    if (v <= 0) continue;
    if (v > 6.4) {
      v = 6.4;
      ppm2[i] = 6.4;
    }
    if (v > peakPpm2) peakPpm2 = v;
    totalPeople += v * cellArea;
  }

  return {
    t: tSeconds,
    width,
    height,
    cell_m,
    units: 'ppm2',
    sourceUnits: 'ppm2',
    data: ppm2,
    peakPpm2,
    totalPeople,
    flowVectors: deriveCoarseFlow(ppm2, width, height),
  };
}

export function computeVenueMockZoneMetrics(
  tSeconds: number,
  venue: Venue,
  existingFrame?: DensityFrame,
): ZoneMetrics[] {
  const frame = existingFrame ?? generateVenueMockDensityFrame(tSeconds, venue);
  const { width, height, cell_m, walkable_mask } = venue;
  const cellArea = cell_m * cell_m;

  // Estimate trend analytically from cluster amplitudes (avoids rasterizing a second full frame!)
  const curClusters = buildClustersForVenue(tSeconds, venue);
  const prevClusters = buildClustersForVenue(Math.max(0, tSeconds - 600), venue);
  const curAmpByZone = new Map<string, number>();
  const prevAmpByZone = new Map<string, number>();
  for (const c of curClusters) if (c.zoneId) curAmpByZone.set(c.zoneId, c.amp);
  for (const c of prevClusters) if (c.zoneId) prevAmpByZone.set(c.zoneId, c.amp);

  return venue.zones.map((zone) => {
    let minX = width;
    let maxX = 0;
    let minY = height;
    let maxY = 0;
    for (const [px, py] of zone.polygon) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const x0 = Math.max(0, Math.floor(minX));
    const x1 = Math.min(width - 1, Math.ceil(maxX));
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(height - 1, Math.ceil(maxY));

    // Subsample large zone polygons by stride 2 if huge (> 2500 cells) to stay < 1ms
    const boxCells = (x1 - x0 + 1) * (y1 - y0 + 1);
    const step = boxCells > 2500 ? 2 : 1;

    let walkableCells = 0;
    let sumPpm2 = 0;
    let peakPpm2 = 0;

    for (let y = y0; y <= y1; y += step) {
      for (let x = x0; x <= x1; x += step) {
        const idx = y * width + x;
        if (walkable_mask[idx] === 0) continue;
        if (!pointInPolygon(x + 0.5, y + 0.5, zone.polygon)) continue;
        walkableCells++;
        const d = frame.data[idx];
        sumPpm2 += d;
        if (d > peakPpm2) peakPpm2 = d;
      }
    }

    const avgPpm2 = walkableCells > 0 ? sumPpm2 / walkableCells : 0;
    const effectivePpm2 = Math.max(avgPpm2, peakPpm2 * 0.8);
    const count = Math.round(sumPpm2 * cellArea * step * step);
    const trend10 = (curAmpByZone.get(zone.id) ?? 0) - (prevAmpByZone.get(zone.id) ?? 0);
    const baseFlux = Math.max(12, Math.round(count * 0.08));
    const delta = Math.round(trend10 * 18);
    const inflow = Math.max(0, baseFlux + Math.max(0, delta));
    const outflow = Math.max(0, baseFlux + Math.max(0, -delta));
    const forecast10 = Math.max(0, Math.min(6.5, effectivePpm2 + trend10 * 0.65));

    return {
      zone_id: zone.id,
      count,
      ppm2: Number(effectivePpm2.toFixed(2)),
      level: classifyDensity(effectivePpm2),
      inflow,
      outflow,
      dwell_person_min: Number((count * Math.max(1, tSeconds / 60) * 0.25).toFixed(1)),
      forecast_10min: Number(forecast10.toFixed(2)),
    };
  });
}

export function computeVenueMockAlerts(
  tSeconds: number,
  venue: Venue,
  existingFrame?: DensityFrame,
  existingZones?: ZoneMetrics[],
): AlertItem[] {
  const frame = existingFrame ?? generateVenueMockDensityFrame(tSeconds, venue);
  const zones = existingZones ?? computeVenueMockZoneMetrics(tSeconds, venue, frame);
  const alerts: AlertItem[] = [];

  for (const zm of zones) {
    if (zm.ppm2 < DENSITY_THRESHOLDS.WARNING_MIN) continue;
    const zd = venue.zones.find((z) => z.id === zm.zone_id);
    if (!zd) continue;
    const focus = zoneCenter(zd, venue);

    if (zm.ppm2 >= DENSITY_THRESHOLDS.CRITICAL_MIN) {
      alerts.push({
        id: `sim-mock-crit-${zd.id}-${tSeconds}`,
        kind: 'crush_risk',
        zone_id: zd.id,
        severity: 'critical',
        message: `Critical crush density (${zm.ppm2.toFixed(1)} ppl/m²) simulated in ${zd.name}.`,
        action: 'Activate diversion ad spots, open overflow gates & dispatch stewards.',
        t: tSeconds,
        forecast_min: 10,
        focus,
      });
    } else if (zm.ppm2 >= DENSITY_THRESHOLDS.HIGH_RISK_MIN) {
      alerts.push({
        id: `sim-mock-high-${zd.id}-${tSeconds}`,
        kind: 'bottleneck',
        zone_id: zd.id,
        severity: 'high',
        message: `High crowd pressure (${zm.ppm2.toFixed(1)} ppl/m²) simulated in ${zd.name}.`,
        action: 'Meter inflow with redirect guards and promote alternate zones.',
        t: tSeconds,
        forecast_min: 10,
        focus,
      });
    } else {
      alerts.push({
        id: `sim-mock-warn-${zd.id}-${tSeconds}`,
        kind: 'bottleneck',
        zone_id: zd.id,
        severity: 'medium',
        message: `Elevated crowd buildup (${zm.ppm2.toFixed(1)} ppl/m²) simulated in ${zd.name}.`,
        action: 'Monitor corridor inflow and prepare queue metering.',
        t: tSeconds,
        forecast_min: 10,
        focus,
      });
    }
  }

  // Detect any high-density corridor choke outside named zones (stride 2 for speed on big maps)
  let bestX = -1;
  let bestY = -1;
  let bestD: number = DENSITY_THRESHOLDS.HIGH_RISK_MIN;
  const stride = venue.width * venue.height > 40000 ? 2 : 1;
  for (let y = 0; y < venue.height; y += stride) {
    for (let x = 0; x < venue.width; x += stride) {
      const d = frame.data[y * venue.width + x];
      if (d > bestD) {
        bestD = d;
        bestX = x;
        bestY = y;
      }
    }
  }
  if (bestX >= 0) {
    const alreadyCovered = alerts.some(
      (a) => a.focus && Math.hypot(a.focus[0] - bestX, a.focus[1] - bestY) < 12,
    );
    if (!alreadyCovered) {
      const isCrit = bestD >= DENSITY_THRESHOLDS.CRITICAL_MIN;
      alerts.push({
        id: `sim-mock-corridor-${bestX}-${bestY}-${tSeconds}`,
        kind: isCrit ? 'crush_risk' : 'corridor_blocked',
        corridor_id: 'sim-corridor',
        cells: [[bestX, bestY]],
        severity: isCrit ? 'critical' : 'high',
        message: `${isCrit ? 'Critical' : 'High-density'} corridor choke (${bestD.toFixed(1)} ppl/m²) at (${Math.round(bestX * venue.cell_m)}m, ${Math.round(bestY * venue.cell_m)}m).`,
        action: 'Widen fence corridor in Simulator or place a Redirect guard.',
        t: tSeconds,
        forecast_min: 5,
        focus: [bestX, bestY],
      });
    }
  }

  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  alerts.sort((a, b) => order[a.severity] - order[b.severity]);
  return alerts;
}

/**
 * Analytical sparkline overview across 0..210 min (runs in < 1ms even on 440x293+ venues!).
 */
export function computeVenueMockTimelineOverview(venue: Venue): TimelineSparkPoint[] {
  const tl = getMockTimeline();
  const cellArea = venue.cell_m * venue.cell_m;
  const points: TimelineSparkPoint[] = [];

  for (let i = 0; i < tl.length; i += 3) {
    const t = tl[i];
    const clusters = buildClustersForVenue(t, venue);
    let peak = 0;
    let totalPeople = 0;
    let alertCount = 0;
    for (const c of clusters) {
      if (c.amp > peak) peak = c.amp;
      if (c.amp >= DENSITY_THRESHOLDS.WARNING_MIN) alertCount++;
      // Integral of 2D Gaussian: 2 * pi * sx * sy * amp * cellArea (scaled ~0.55 for blocked/overlap)
      totalPeople += 2 * Math.PI * c.sx * c.sy * c.amp * cellArea * 0.55;
    }
    points.push({
      t,
      peakPpm2: Number(Math.min(6.4, peak).toFixed(2)),
      totalAttendance: Math.round(totalPeople),
      alertCount,
    });
  }
  return points;
}

/**
 * Fast analytical Business Ads valuation across [fromT, toT] (runs in < 1ms on any venue size!).
 */
export function computeVenueMockAds(
  fromT: number,
  toT: number,
  venue: Venue,
): AdZoneMetrics[] {
  const stepSec = 5 * 60;
  const pmByZone = new Map<string, number>();
  const sumPpm2 = new Map<string, number>();
  const peakPpm2 = new Map<string, number>();
  let sampleCount = 0;

  for (let t = fromT; t <= toT; t += stepSec) {
    const clusters = buildClustersForVenue(t, venue);
    sampleCount++;
    for (const zd of venue.zones) {
      const [zx, zy] = zoneCenter(zd, venue);
      let d = 0.12;
      for (const c of clusters) {
        const dx = (zx - c.x) / c.sx;
        const dy = (zy - c.y) / c.sy;
        const d2 = dx * dx + dy * dy;
        if (d2 < 9.0) {
          d += c.amp * Math.exp(-0.5 * d2);
        }
      }
      d = Math.min(6.4, d);
      const areaM2 = zd.area_m2 ?? 400;
      const estCount = d * areaM2 * 0.45;
      pmByZone.set(zd.id, (pmByZone.get(zd.id) ?? 0) + estCount * (stepSec / 60));
      sumPpm2.set(zd.id, (sumPpm2.get(zd.id) ?? 0) + d);
      peakPpm2.set(zd.id, Math.max(peakPpm2.get(zd.id) ?? 0, d));
    }
  }

  let totalPm = 0;
  for (const v of pmByZone.values()) totalPm += v;
  const zoneCount = Math.max(1, venue.zones.length);
  const avgPm = Math.max(1, totalPm / zoneCount);

  return venue.zones.map((zd) => {
    const pm = pmByZone.get(zd.id) ?? 0;
    const share = totalPm > 0 ? pm / totalPm : 1 / zoneCount;
    const catMult =
      zd.category === 'vip'
        ? 1.35
        : zd.category === 'stage'
          ? 1.25
          : zd.category === 'bar' || zd.category === 'food'
            ? 1.15
            : zd.category === 'plaza'
              ? 1.1
              : 1.0;
    const rel = totalPm > 0 ? Math.min(3.0, Math.max(0.45, pm / avgPm)) : 1.0;
    const priceIndex = Number((rel * catMult).toFixed(2));
    const priceEur = Math.round(priceIndex * 2400 + pm * 0.08);
    return {
      zone_id: zd.id,
      zone_name: zd.name,
      category: zd.category,
      person_minutes: Math.round(pm),
      share: Number(share.toFixed(4)),
      price_index: priceIndex,
      price_eur: priceEur,
      avg_ppm2: Number(((sumPpm2.get(zd.id) ?? 0) / Math.max(1, sampleCount)).toFixed(2)),
      peak_ppm2: Number((peakPpm2.get(zd.id) ?? 0).toFixed(2)),
    };
  });
}

export function computeVenueMockRoute(
  x: number,
  y: number,
  tSeconds: number,
  venue: Venue,
  entryId?: string,
): RouteResponse {
  const frame = generateVenueMockDensityFrame(tSeconds, venue);
  return computeMockEmergencyRoute(x, y, tSeconds, venue, frame, entryId);
}

export { getMockTimeline };
