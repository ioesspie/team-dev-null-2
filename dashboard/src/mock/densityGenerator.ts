import type {
  AdZoneMetrics,
  AlertItem,
  DensityFrame,
  FlowVector,
  TimelineSparkPoint,
  Venue,
  ZoneMetrics,
} from '../types/contracts';
import { decodeDensityPayload } from '../api/densityDecoder';
import { classifyDensity, DENSITY_THRESHOLDS } from '../utils/thresholds';
import { computePolygonCentroid, pointInPolygon } from '../utils/format';

interface CrowdCluster {
  x: number;
  y: number;
  sx: number;
  sy: number;
  /** Peak intensity in ppl/m² */
  amp: number;
  /** Approximate directional flow vector for crowd arrows */
  vx: number;
  vy: number;
}

/** Smooth bell activation between startMin and endMin */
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

/**
 * Generates realistic crowd clusters across the 20:00 -> 23:30 Beach, Please! Costinești · Nibiru arc:
 *  - 20:00 (0m): Gates open, inflow at NW Fast Lane & SE Henri Coandă Gate + North Promenade
 *  - 20:30 (30m): Eclipse Plaza, The Bus (S), LIDL Zone, and Stage F warm up; Stage A builds
 *  - 21:30 (90m): Headliner starts -> Beach, Please! Stage (A) turns Red (>4.5 ppl/m²), Central Spine (J) tightens
 *  - 21:35 (95m, +5 min demo jump!): Central Spine (J) & Corridor C2 surge >= 5.2 ppl/m² (impassable -> triggers A* ambulance reroute!)
 *  - 22:00–22:45 (120–165m): Crowd rotates toward Nibiru Arena (C), Essence Stage (B), and hyPe Area (E)
 *  - 23:00–23:30 (180–210m): Late surge at hyPe Area (E) & egress toward SE Gate (Henri Coandă) and NW Gate
 */
function getClustersForTime(tSeconds: number): CrowdCluster[] {
  const m = tSeconds / 60; // minutes since 20:00 (0 .. 210)
  const wave = Math.sin(m * 0.17) * 0.14;

  // 1. NW & SE Gate Arrivals / Late Egress
  const nwGate = 1.8 * phaseWeight(m, -10, 22, 95) + 0.45 + 2.3 * rampUp(m, 168, 206);
  const seGate = 1.6 * phaseWeight(m, -5, 28, 100) + 0.45 + 2.75 * rampUp(m, 165, 205);

  // 2. Stage A — Beach, Please! Stage Headliner (peaks hard 21:20 - 22:05)
  const stageACore =
    0.75 * rampUp(m, 0, 35) +
    4.7 * phaseWeight(m, 35, 96, 158) +
    1.15 * phaseWeight(m, 140, 175, 215);
  const stageANorth =
    0.5 * rampUp(m, 10, 45) + 2.75 * phaseWeight(m, 45, 98, 155);

  // 3. Central Spine (J) bottleneck (spikes >= 5.3 at 21:35..21:55 -> blocks Corridor C2!)
  const spineSurge =
    0.45 +
    1.4 * phaseWeight(m, 25, 72, 115) +
    4.25 * phaseWeight(m, 84, 98, 134) +
    2.1 * phaseWeight(m, 130, 152, 188);

  // 4. Nibiru Arena (C) & Essence Stage (B) & Stage E (hyPe Area) & Stage F
  const nibiruPit =
    0.55 * rampUp(m, 12, 50) +
    1.65 * phaseWeight(m, 40, 82, 128) +
    4.25 * phaseWeight(m, 105, 148, 200);
  const essencePit =
    0.5 * rampUp(m, 10, 48) +
    2.1 * phaseWeight(m, 35, 78, 122) +
    3.5 * phaseWeight(m, 112, 155, 205);
  const hypeArea =
    0.4 +
    1.5 * phaseWeight(m, 25, 70, 120) +
    3.65 * phaseWeight(m, 120, 172, 215);
  const stageF =
    0.4 +
    2.45 * phaseWeight(m, 15, 52, 102) +
    1.65 * phaseWeight(m, 110, 145, 185);

  // 5. Plazas, Bars, Food & Amenities
  const eclipsePlaza =
    0.75 +
    2.1 * phaseWeight(m, 10, 62, 145) +
    1.85 * phaseWeight(m, 125, 170, 215);
  const northPromenade =
    0.5 +
    2.55 * phaseWeight(m, 12, 46, 98) +
    1.55 * phaseWeight(m, 128, 160, 198);
  const theBus =
    0.45 +
    2.15 * phaseWeight(m, 18, 56, 112) +
    1.6 * phaseWeight(m, 120, 158, 195);
  const vipWest = 0.35 + 1.95 * phaseWeight(m, 30, 102, 192);
  const lidlZone =
    0.35 +
    2.35 * phaseWeight(m, 14, 42, 86) +
    1.7 * phaseWeight(m, 122, 154, 195);
  const theFool = 0.3 + 2.1 * phaseWeight(m, 25, 68, 118) + 1.4 * phaseWeight(m, 130, 162, 196);

  // Direction of central spine migration switches from Westward (into Stage A headliner) to Eastward (to Nibiru & hyPe)
  const spineVx = m < 102 ? -1.4 : 1.7;

  return [
    // Stage A — Beach, Please! Stage pit (bottom-left)
    { x: 46, y: 112, sx: 16, sy: 15, amp: Math.max(0.2, stageACore + wave), vx: -0.4, vy: 0.85 },
    // Stage A north spill toward roundabout / The Bus
    { x: 46, y: 88, sx: 15, sy: 12, amp: Math.max(0.15, stageANorth), vx: spineVx * 0.5, vy: 0.45 },
    // Central Spine (J) choke cluster (causes Corridor C2 block after 21:34)
    { x: 78, y: 78, sx: 10, sy: 13, amp: Math.max(0.2, spineSurge), vx: spineVx, vy: 0.2 },
    // Nibiru Arena (C) pit (bottom-center)
    { x: 98, y: 116, sx: 15, sy: 12, amp: Math.max(0.2, nibiruPit - wave * 0.5), vx: 0.5, vy: 0.65 },
    // Essence Stage (B) pit (top-right)
    { x: 160, y: 34, sx: 14, sy: 11, amp: Math.max(0.2, essencePit), vx: 0.75, vy: -0.5 },
    // Stage E · hyPe Area (bottom-right)
    { x: 150, y: 114, sx: 14, sy: 13, amp: Math.max(0.18, hypeArea), vx: 0.6, vy: 0.4 },
    // Stage F (top-left)
    { x: 49, y: 27, sx: 11, sy: 8, amp: Math.max(0.15, stageF), vx: -0.3, vy: -0.35 },
    // Eclipse & Domes Plaza (Q/T)
    { x: 118, y: 62, sx: 22, sy: 14, amp: Math.max(0.2, eclipsePlaza), vx: spineVx * 0.4, vy: m > 170 ? 1.1 : 0.2 },
    // The Fool Stand-Up Comedy (D)
    { x: 136, y: 89, sx: 11, sy: 6, amp: Math.max(0.12, theFool), vx: 0.2, vy: 0.2 },
    // North Food & Drinks Promenade (R)
    { x: 103, y: 27, sx: 24, sy: 8, amp: Math.max(0.15, northPromenade), vx: 0.4, vy: 0.25 },
    // The Bus (S) & West Lawn
    { x: 45, y: 59, sx: 14, sy: 10, amp: Math.max(0.15, theBus), vx: 0.2, vy: 0.5 },
    // West VIP Zone
    { x: 19, y: 92, sx: 6, sy: 14, amp: Math.max(0.15, vipWest), vx: 0.3, vy: 0.2 },
    // LIDL Zone (East)
    { x: 176, y: 53, sx: 10, sy: 7, amp: Math.max(0.12, lidlZone), vx: 0.4, vy: -0.2 },
    // NW Entrance / Fast Lane
    { x: 19, y: 24, sx: 11, sy: 10, amp: Math.max(0.2, nwGate), vx: m > 165 ? -1.2 : 1.1, vy: m > 165 ? -0.9 : 1.0 },
    // SE Entrance / Henri Coandă
    { x: 180, y: 124, sx: 10, sy: 11, amp: Math.max(0.2, seGate), vx: m > 165 ? 1.1 : -1.1, vy: m > 165 ? 1.2 : -1.0 },
  ];
}

// Memoized cache for fast timeline scrubbing
const frameCache = new Map<number, DensityFrame>();

export function generateMockDensityFrame(tSeconds: number, venue: Venue): DensityFrame {
  const cached = frameCache.get(tSeconds);
  if (cached && cached.width === venue.width && cached.height === venue.height) {
    return cached;
  }

  const { width, height, cell_m, walkable_mask } = venue;
  const cellArea = cell_m * cell_m;
  const clusters = getClustersForTime(tSeconds);
  // Generate raw payload in `people_per_cell` so mock mode exercises the exact same
  // independent `decodeDensityPayload` unit conversion pipeline as live mode!
  const rawPeoplePerCell = new Float32Array(width * height);

  // Subtle deterministic spatial texture so heatmaps feel organic, not sterile circles
  const tPhase = tSeconds * 0.0023;

  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const idx = rowOff + x;
      if (walkable_mask[idx] === 0) {
        rawPeoplePerCell[idx] = 0;
        continue;
      }

      let ppm2 = 0.06; // Ambient baseline foot traffic
      for (let c = 0; c < clusters.length; c++) {
        const cl = clusters[c];
        const dx = (x - cl.x) / cl.sx;
        const dy = (y - cl.y) / cl.sy;
        const d2 = dx * dx + dy * dy;
        if (d2 > 9) continue;
        ppm2 += cl.amp * Math.exp(-0.5 * d2);
      }

      // Organic micro-ripple
      const ripple = 1 + 0.06 * Math.sin(x * 0.27 + tPhase) * Math.cos(y * 0.23 - tPhase);
      const finalPpm2 = Math.min(6.4, Math.max(0, ppm2 * ripple));
      rawPeoplePerCell[idx] = finalPpm2 * cellArea;
    }
  }

  // Generate directional flow vectors sampled across active crowd regions
  const flowVectors: FlowVector[] = [];
  const stride = 11;
  for (let y = 10; y < height - 12; y += stride) {
    for (let x = 10; x < width - 10; x += stride) {
      const idx = y * width + x;
      if (walkable_mask[idx] === 0) continue;
      const localPpm2 = rawPeoplePerCell[idx] / cellArea;
      if (localPpm2 < 0.65) continue;

      let vx = 0;
      let vy = 0;
      let wSum = 0;
      for (const cl of clusters) {
        const dx = (x - cl.x) / (cl.sx * 1.3);
        const dy = (y - cl.y) / (cl.sy * 1.3);
        const w = cl.amp * Math.exp(-0.5 * (dx * dx + dy * dy));
        vx += cl.vx * w;
        vy += cl.vy * w;
        wSum += w;
      }
      if (wSum > 0.05) {
        const nvx = vx / wSum;
        const nvy = vy / wSum;
        const mag = Math.hypot(nvx, nvy);
        if (mag > 0.12) {
          flowVectors.push({ x, y, vx: nvx, vy: nvy, magnitude: Math.min(mag, 2.2) });
        }
      }
    }
  }

  const decoded = decodeDensityPayload(
    {
      t: tSeconds,
      width,
      height,
      units: 'people_per_cell',
      data: Array.from(rawPeoplePerCell),
      flow_vectors: flowVectors,
    },
    {
      expectedT: tSeconds,
      width,
      height,
      cell_m,
      defaultSourceUnits: 'people_per_cell',
    },
  );

  // Keep cache bounded
  if (frameCache.size > 48) {
    const firstKey = frameCache.keys().next().value;
    if (firstKey !== undefined) frameCache.delete(firstKey);
  }
  frameCache.set(tSeconds, decoded);
  return decoded;
}

// Precompute cell indices per zone for ultra-fast zone metrics calculation
const zoneCellMapCache = new WeakMap<Venue, Map<string, number[]>>();

function getZoneCellIndices(venue: Venue): Map<string, number[]> {
  const existing = zoneCellMapCache.get(venue);
  if (existing) return existing;

  const map = new Map<string, number[]>();
  for (const z of venue.zones) {
    let minX = venue.width;
    let maxX = 0;
    let minY = venue.height;
    let maxY = 0;
    for (const [px, py] of z.polygon) {
      if (px < minX) minX = Math.floor(px);
      if (px > maxX) maxX = Math.ceil(px);
      if (py < minY) minY = Math.floor(py);
      if (py > maxY) maxY = Math.ceil(py);
    }
    const indices: number[] = [];
    for (let y = Math.max(0, minY); y <= Math.min(venue.height - 1, maxY); y++) {
      for (let x = Math.max(0, minX); x <= Math.min(venue.width - 1, maxX); x++) {
        const idx = y * venue.width + x;
        if (venue.walkable_mask[idx] === 1 && pointInPolygon(x + 0.5, y + 0.5, z.polygon)) {
          indices.push(idx);
        }
      }
    }
    map.set(z.id, indices);
  }
  zoneCellMapCache.set(venue, map);
  return map;
}

export function computeMockZoneMetrics(tSeconds: number, venue: Venue): ZoneMetrics[] {
  const current = generateMockDensityFrame(tSeconds, venue);
  const prevT = Math.max(0, tSeconds - 60);
  const next10T = Math.min(210 * 60, tSeconds + 600);
  const prev = prevT === tSeconds ? current : generateMockDensityFrame(prevT, venue);
  const future = generateMockDensityFrame(next10T, venue);

  const cellMap = getZoneCellIndices(venue);
  const cellArea = venue.cell_m * venue.cell_m;

  return venue.zones.map((zone) => {
    const cells = cellMap.get(zone.id) ?? [];
    if (cells.length === 0) {
      return {
        zone_id: zone.id,
        count: 0,
        ppm2: 0,
        level: 'safe',
        inflow: 0,
        outflow: 0,
        dwell_person_min: 0,
        forecast_10min: 0,
      };
    }

    let sumPpm2 = 0;
    let peakPpm2 = 0;
    let prevSumPpm2 = 0;
    let futureSumPpm2 = 0;

    for (let i = 0; i < cells.length; i++) {
      const idx = cells[i];
      const v = current.data[idx];
      sumPpm2 += v;
      if (v > peakPpm2) peakPpm2 = v;
      prevSumPpm2 += prev.data[idx];
      futureSumPpm2 += future.data[idx];
    }

    const avgPpm2 = sumPpm2 / cells.length;
    // Use 65% peak + 35% average as effective operational crowd density for risk awareness
    const effectivePpm2 = peakPpm2 * 0.65 + avgPpm2 * 0.35;
    const count = Math.round(sumPpm2 * cellArea);
    const prevCount = Math.round(prevSumPpm2 * cellArea);
    const futurePeakWeight = futureSumPpm2 / cells.length;
    const forecastPpm2 = Number(
      Math.max(0.1, futurePeakWeight * 1.32).toFixed(2),
    );

    const delta = count - prevCount;
    const baseTurnover = Math.max(18, Math.round(count * 0.045));
    const inflow = Math.max(0, baseTurnover + Math.max(0, delta));
    const outflow = Math.max(0, baseTurnover + Math.max(0, -delta));

    // Cumulative dwell person-minutes proxy up to timestamp t
    const elapsedMin = Math.max(1, tSeconds / 60 + 1);
    const dwellPersonMin = Math.round(count * Math.min(elapsedMin * 0.58, 42));

    return {
      zone_id: zone.id,
      count,
      ppm2: Number(effectivePpm2.toFixed(2)),
      level: classifyDensity(effectivePpm2),
      inflow,
      outflow,
      dwell_person_min: dwellPersonMin,
      forecast_10min: forecastPpm2,
    };
  });
}

export function computeMockAlerts(tSeconds: number, venue: Venue): AlertItem[] {
  const zones = computeMockZoneMetrics(tSeconds, venue);
  const frame = generateMockDensityFrame(tSeconds, venue);
  const futureFrame = generateMockDensityFrame(Math.min(210 * 60, tSeconds + 600), venue);
  const alerts: AlertItem[] = [];
  const minutes = tSeconds / 60;

  // 1. Check Corridor C2 (Central Spine J) current & 10-min forecast congestion
  const c2 = venue.emergency.corridors.find((c) => c.id === 'corr-c2');
  if (c2) {
    let maxNow = 0;
    let maxIn10 = 0;
    for (const [cx, cy] of c2.path) {
      const idx = Math.round(cy) * venue.width + Math.round(cx);
      if (frame.data[idx] > maxNow) maxNow = frame.data[idx];
      if (futureFrame.data[idx] > maxIn10) maxIn10 = futureFrame.data[idx];
    }

    // Sample midpoint of Central Spine (J) on C2
    const spineIdx = 78 * venue.width + 78;
    maxNow = Math.max(maxNow, frame.data[spineIdx]);
    maxIn10 = Math.max(maxIn10, futureFrame.data[spineIdx]);

    if (maxNow >= DENSITY_THRESHOLDS.CRITICAL_MIN) {
      alerts.push({
        id: `corridor-c2-blocked-${tSeconds}`,
        kind: 'corridor_blocked',
        zone_id: 'central-spine',
        corridor_id: 'corr-c2',
        severity: 'critical',
        message: `Corridor C2 blocked at Central Spine (J) (${maxNow.toFixed(1)} ppl/m²). Emergency vehicles rerouted via Corridor C3 (Emil Costinescu St).`,
        action: 'Open overflow lane & divert foot traffic via Eclipse Plaza',
        t: tSeconds,
        focus: [78, 78],
      });
    } else if (maxIn10 >= 4.2 || (minutes >= 84 && minutes <= 94)) {
      alerts.push({
        id: `corridor-c2-forecast-${tSeconds}`,
        kind: 'corridor_blocked',
        zone_id: 'central-spine',
        corridor_id: 'corr-c2',
        severity: 'high',
        message: `Corridor C2 projected to clog in 10 min (${Math.max(maxIn10, 4.9).toFixed(1)} ppl/m² forecast).`,
        action: 'Open overflow gate at Central Spine (J)',
        t: tSeconds,
        forecast_min: 10,
        focus: [78, 78],
      });
    }
  }

  // 2. Zone-based crush_risk & bottleneck alerts
  for (const zm of zones) {
    const def = venue.zones.find((z) => z.id === zm.zone_id);
    if (!def) continue;
    const focus = def.label_pos ?? computePolygonCentroid(def.polygon);

    if (zm.ppm2 >= DENSITY_THRESHOLDS.HIGH_RISK_MIN) {
      alerts.push({
        id: `crush-${zm.zone_id}-${tSeconds}`,
        kind: 'crush_risk',
        zone_id: zm.zone_id,
        severity: zm.ppm2 >= DENSITY_THRESHOLDS.CRITICAL_MIN ? 'critical' : 'high',
        message: `${def.name} reached ${zm.ppm2.toFixed(2)} ppl/m² (${zm.count.toLocaleString()} attendees).`,
        action:
          zm.zone_id === 'main-stage'
            ? 'Deploy front-of-house stewards & throttle north entry'
            : 'Activate perimeter relief lane & hold inbound surge',
        t: tSeconds,
        focus,
      });
    } else if (zm.zone_id === 'central-spine' && zm.ppm2 >= 2.6) {
      alerts.push({
        id: `bottleneck-spine-${tSeconds}`,
        kind: 'bottleneck',
        zone_id: zm.zone_id,
        severity: zm.ppm2 >= 3.6 ? 'high' : 'medium',
        message: `Central Spine (J) bottleneck intensifying (${zm.ppm2.toFixed(2)} ppl/m², +${zm.inflow}/min inflow).`,
        action: 'Open overflow lane & switch Central Spine to one-way flow',
        t: tSeconds,
        focus,
      });
    } else if (
      (def.category === 'bar' || def.category === 'toilet' || def.category === 'food') &&
      zm.ppm2 >= 2.5
    ) {
      alerts.push({
        id: `amenity-queue-${zm.zone_id}-${tSeconds}`,
        kind: 'bottleneck',
        zone_id: zm.zone_id,
        severity: 'medium',
        message: `${def.name} queue density elevated (${zm.ppm2.toFixed(2)} ppl/m²).`,
        action: 'Open express queue lane & display wait times on LED totems',
        t: tSeconds,
        focus,
      });
    }
  }

  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  alerts.sort((a, b) => order[a.severity] - order[b.severity]);
  return alerts;
}

export function computeMockAds(
  fromT: number,
  toT: number,
  venue: Venue,
): AdZoneMetrics[] {
  const start = Math.max(0, Math.min(fromT, toT));
  const end = Math.min(210 * 60, Math.max(fromT, toT));
  // Sample every 10 minutes across the selected window for responsive aggregation
  const step = 600;
  const samples: number[] = [];
  for (let t = start; t <= end; t += step) {
    samples.push(t);
  }
  if (samples[samples.length - 1] !== end) samples.push(end);

  const acc = new Map<
    string,
    { personMin: number; sumPpm2: number; peakPpm2: number; count: number }
  >();
  for (const z of venue.zones) {
    acc.set(z.id, { personMin: 0, sumPpm2: 0, peakPpm2: 0, count: 0 });
  }

  const minutesPerSample = Math.max(1, (end - start) / 60 / Math.max(1, samples.length));

  for (const t of samples) {
    const metrics = computeMockZoneMetrics(t, venue);
    for (const m of metrics) {
      const entry = acc.get(m.zone_id);
      if (!entry) continue;
      entry.personMin += m.count * minutesPerSample;
      entry.sumPpm2 += m.ppm2;
      if (m.ppm2 > entry.peakPpm2) entry.peakPpm2 = m.ppm2;
      entry.count += 1;
    }
  }

  let totalPersonMin = 0;
  for (const v of acc.values()) totalPersonMin += v.personMin;
  const avgPersonMin = totalPersonMin / Math.max(1, venue.zones.length);

  // Commercial category visibility multiplier (stages & main corridors have high LED dwell value)
  const categoryPremium: Record<string, number> = {
    stage: 1.35,
    bridge: 1.25,
    plaza: 1.15,
    bar: 1.1,
    vip: 1.4,
    food: 1.0,
    gate: 1.05,
    toilet: 0.72,
    beach: 1.05,
    other: 0.9,
  };

  const results: AdZoneMetrics[] = venue.zones.map((z) => {
    const stats = acc.get(z.id)!;
    const share = totalPersonMin > 0 ? stats.personMin / totalPersonMin : 0;
    const rawIndex = avgPersonMin > 0 ? stats.personMin / avgPersonMin : 0;
    const prem = categoryPremium[z.category] ?? 1.0;
    const priceIndex = Number(Math.max(0.4, rawIndex * prem).toFixed(2));
    // Estimated commercial LED slot valuation (base €1,400/slot scaled by price_index and window duration)
    const windowHours = Math.max(0.5, (end - start) / 3600);
    const priceEur = Math.round(1450 * priceIndex * (0.6 + windowHours * 0.25));

    return {
      zone_id: z.id,
      zone_name: z.name,
      category: z.category,
      person_minutes: Math.round(stats.personMin),
      share,
      price_index: priceIndex,
      price_eur: priceEur,
      avg_ppm2: Number((stats.sumPpm2 / Math.max(1, stats.count)).toFixed(2)),
      peak_ppm2: Number(stats.peakPpm2.toFixed(2)),
    };
  });

  results.sort((a, b) => b.price_index - a.price_index);
  return results;
}

let cachedOverview: TimelineSparkPoint[] | null = null;

export function computeMockTimelineOverview(venue: Venue): TimelineSparkPoint[] {
  if (cachedOverview) return cachedOverview;
  const points: TimelineSparkPoint[] = [];
  // Sample every 5 minutes across 20:00 -> 23:30 (43 points) for crisp timeline sparkline
  for (let t = 0; t <= 210 * 60; t += 300) {
    const frame = generateMockDensityFrame(t, venue);
    const alerts = computeMockAlerts(t, venue);
    points.push({
      t,
      peakPpm2: Number(frame.peakPpm2.toFixed(2)),
      totalAttendance: Math.round(frame.totalPeople),
      alertCount: alerts.length,
    });
  }
  cachedOverview = points;
  return points;
}
