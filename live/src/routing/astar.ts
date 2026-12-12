import {
  AMBULANCE_BASE_SPEED_MPS,
  AMBULANCE_MIN_SPEED_MPS,
  CELL_AREA_M2,
  CELL_M,
  DENSITY_THRESHOLDS,
  GRID_CELLS,
  GRID_H,
  GRID_W,
  IMPASSABLE_DENSITY_PPL_M2,
  REROUTE_COST_INCREASE_RATIO,
  REROUTE_MIN_IMPROVEMENT_RATIO,
} from '../constants';
import type {
  AmbulanceGate,
  CellCoord,
  DispatchPlan,
  IncidentBeacon,
  RerouteEvent,
  RouteResult,
  VenueConfig,
} from '../types/live';
import type { LiveNavGrid } from './navGrid';

const NEIGHBORS: ReadonlyArray<[number, number, number]> = [
  [-1, 0, 1.0],
  [1, 0, 1.0],
  [0, -1, 1.0],
  [0, 1, 1.0],
  [-1, -1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [1, 1, Math.SQRT2],
];

/** Fast binary min-heap keyed by fScore for A* open set. */
class MinHeap {
  private nodes: number[] = [];
  private scores: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, score: number) {
    this.nodes.push(node);
    this.scores.push(score);
    this.bubbleUp(this.nodes.length - 1);
  }

  pop(): number {
    const top = this.nodes[0];
    const lastNode = this.nodes.pop()!;
    const lastScore = this.scores.pop()!;
    if (this.nodes.length > 0) {
      this.nodes[0] = lastNode;
      this.scores[0] = lastScore;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(i: number) {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.scores[i] >= this.scores[p]) break;
      this.swap(i, p);
      i = p;
    }
  }

  private sinkDown(i: number) {
    const n = this.nodes.length;
    while (true) {
      const l = (i << 1) + 1;
      const r = l + 1;
      let smallest = i;
      if (l < n && this.scores[l] < this.scores[smallest]) smallest = l;
      if (r < n && this.scores[r] < this.scores[smallest]) smallest = r;
      if (smallest === i) break;
      this.swap(i, smallest);
      i = smallest;
    }
  }

  private swap(a: number, b: number) {
    const tn = this.nodes[a];
    this.nodes[a] = this.nodes[b];
    this.nodes[b] = tn;
    const ts = this.scores[a];
    this.scores[a] = this.scores[b];
    this.scores[b] = ts;
  }
}

/**
 * Crowd-aware traversal cost multiplier for a single cell.
 * - Density >= 5.0 ppl/m² is IMPASSABLE (handled before calling this).
 * - Low (< 2.0): near-1.0 cost.
 * - Moderate (2.0..3.5): progressive crowd slowdown penalty.
 * - High (3.5..5.0): steep penalty to strongly prefer safer corridors.
 * - Designated emergency corridors receive a 0.78× discount when < 3.0 ppl/m².
 */
export function cellTraversalCostMultiplier(
  densityPplM2: number,
  corridorCode: number,
): number {
  let mult = 1.0;
  if (densityPplM2 < DENSITY_THRESHOLDS.MODERATE) {
    mult = 1.0 + densityPplM2 * 0.45;
  } else if (densityPplM2 < DENSITY_THRESHOLDS.HIGH) {
    mult = 1.9 + (densityPplM2 - 2.0) * 1.9;
  } else {
    mult = 4.75 + Math.pow(densityPplM2 - 3.5, 2) * 3.8;
  }
  if (corridorCode > 0 && densityPplM2 < 3.0) {
    mult *= 0.78;
  }
  return mult;
}

/** Effective ambulance travel speed (m/s) through a cell at given crowd density. */
export function cellAmbulanceSpeedMps(densityPplM2: number, corridorCode: number): number {
  const crowdFactor = Math.max(0.2, 1.0 - densityPplM2 / 5.5);
  const corridorBoost = corridorCode > 0 && densityPplM2 < 3.0 ? 1.15 : 1.0;
  return Math.max(
    AMBULANCE_MIN_SPEED_MPS,
    AMBULANCE_BASE_SPEED_MPS * crowdFactor * corridorBoost,
  );
}

/** Octile distance heuristic scaled by the minimum possible multiplier (0.78) so A* stays admissible. */
function octileHeuristic(x0: number, y0: number, x1: number, y1: number): number {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const diag = Math.min(dx, dy);
  const straight = Math.max(dx, dy) - diag;
  return (straight + diag * Math.SQRT2) * 0.78;
}

function inferPrimaryCorridor(path: CellCoord[], nav: LiveNavGrid, fallback: string): string {
  const counts: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  for (const pt of path) {
    const c = nav.corridorId[pt.y * GRID_W + pt.x];
    if (c > 0) counts[c] += 1;
  }
  let bestCode = 0;
  let bestCount = 0;
  for (const code of [1, 2, 3]) {
    if (counts[code] > bestCount) {
      bestCount = counts[code];
      bestCode = code;
    }
  }
  if (bestCode === 1) return 'C1';
  if (bestCode === 2) return 'C2';
  if (bestCode === 3) return 'C3';
  return fallback;
}

/**
 * Crowd-aware 8-connected A* pathfinder on the 200 × 150 grid.
 * Avoids physical obstacles (`nav.blocked`) and critical density cells (`>= 5.0 ppl/m²`).
 */
export function findCrowdAwareRoute(
  start: CellCoord,
  goal: CellCoord,
  nav: LiveNavGrid,
  densityGrid: Float32Array,
  gateMeta: Pick<AmbulanceGate, 'id' | 'name' | 'preferredCorridor'>,
): RouteResult {
  const sx = Math.max(0, Math.min(GRID_W - 1, Math.round(start.x)));
  const sy = Math.max(0, Math.min(GRID_H - 1, Math.round(start.y)));
  const gx = Math.max(0, Math.min(GRID_W - 1, Math.round(goal.x)));
  const gy = Math.max(0, Math.min(GRID_H - 1, Math.round(goal.y)));

  const startIdx = sy * GRID_W + sx;
  const goalIdx = gy * GRID_W + gx;

  const makeUnreachable = (reason: string): RouteResult => ({
    gateId: gateMeta.id,
    gateName: gateMeta.name,
    corridorHint: gateMeta.preferredCorridor,
    reachable: false,
    path: [],
    distanceM: Infinity,
    etaSec: Infinity,
    peakDensity: 0,
    meanDensity: 0,
    totalCost: Infinity,
    blockedReason: reason,
  });

  if (nav.blocked[goalIdx] === 1) {
    return makeUnreachable('Incident destination is inside a physical barrier.');
  }

  const gScore = new Float32Array(GRID_CELLS);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(GRID_CELLS);
  cameFrom.fill(-1);
  const closed = new Uint8Array(GRID_CELLS);

  const open = new MinHeap();
  gScore[startIdx] = 0;
  open.push(startIdx, octileHeuristic(sx, sy, gx, gy));

  let found = false;

  while (open.size > 0) {
    const cur = open.pop();
    if (cur === goalIdx) {
      found = true;
      break;
    }
    if (closed[cur] === 1) continue;
    closed[cur] = 1;

    const cx = cur % GRID_W;
    const cy = (cur - cx) / GRID_W;
    const curG = gScore[cur];

    for (let i = 0; i < NEIGHBORS.length; i++) {
      const [dx, dy, stepDist] = NEIGHBORS[i];
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= GRID_W || ny < 0 || ny >= GRID_H) continue;

      const nIdx = ny * GRID_W + nx;
      if (closed[nIdx] === 1 || nav.blocked[nIdx] === 1) continue;

      // Prevent diagonal corner cutting through physical barriers or critical crowd walls
      if (dx !== 0 && dy !== 0) {
        const adj1 = cy * GRID_W + nx;
        const adj2 = ny * GRID_W + cx;
        if (nav.blocked[adj1] === 1 || nav.blocked[adj2] === 1) continue;
        if (
          densityGrid[adj1] / CELL_AREA_M2 >= IMPASSABLE_DENSITY_PPL_M2 ||
          densityGrid[adj2] / CELL_AREA_M2 >= IMPASSABLE_DENSITY_PPL_M2
        ) {
          continue;
        }
      }

      const densityPplM2 = densityGrid[nIdx] / CELL_AREA_M2;
      // Critical cells (>= 5.0 ppl/m²) are strictly impassable (except if the incident cell itself is red)
      if (densityPplM2 >= IMPASSABLE_DENSITY_PPL_M2 && nIdx !== goalIdx) {
        continue;
      }

      const mult = cellTraversalCostMultiplier(densityPplM2, nav.corridorId[nIdx]);
      const tentativeG = curG + stepDist * mult;

      if (tentativeG < gScore[nIdx]) {
        cameFrom[nIdx] = cur;
        gScore[nIdx] = tentativeG;
        open.push(nIdx, tentativeG + octileHeuristic(nx, ny, gx, gy));
      }
    }
  }

  if (!found) {
    return makeUnreachable('All paths from this gate are blocked by barriers or ≥ 5.0 ppl/m² crowding.');
  }

  // Reconstruct path
  const path: CellCoord[] = [];
  let trace = goalIdx;
  while (trace !== -1) {
    const x = trace % GRID_W;
    const y = (trace - x) / GRID_W;
    path.push({ x, y });
    trace = cameFrom[trace];
  }
  path.reverse();

  // Compute physical distance, crowd-adjusted ETA, peak & mean density
  let distanceM = 0;
  let etaSec = 0;
  let peakDensity = 0;
  let sumDensity = 0;

  for (let i = 0; i < path.length; i++) {
    const pt = path[i];
    const idx = pt.y * GRID_W + pt.x;
    const d = densityGrid[idx] / CELL_AREA_M2;
    if (d > peakDensity) peakDensity = d;
    sumDensity += d;

    if (i > 0) {
      const prev = path[i - 1];
      const segM = Math.hypot(pt.x - prev.x, pt.y - prev.y) * CELL_M;
      distanceM += segM;
      const speed = cellAmbulanceSpeedMps(d, nav.corridorId[idx]);
      etaSec += segM / speed;
    }
  }

  const corridorHint = inferPrimaryCorridor(path, nav, gateMeta.preferredCorridor);

  return {
    gateId: gateMeta.id,
    gateName: gateMeta.name,
    corridorHint,
    reachable: true,
    path,
    distanceM: Number(distanceM.toFixed(1)),
    etaSec: Math.round(etaSec),
    peakDensity: Number(peakDensity.toFixed(2)),
    meanDensity: Number((sumDensity / Math.max(1, path.length)).toFixed(2)),
    totalCost: Number(gScore[goalIdx].toFixed(2)),
  };
}

/**
 * Evaluate an existing path against a new density grid to detect impassable cells
 * or severe cost increases.
 */
export function evaluateExistingPath(
  path: CellCoord[],
  nav: LiveNavGrid,
  densityGrid: Float32Array,
): {
  blockedByCritical: boolean;
  blockedCell: CellCoord | null;
  peakDensity: number;
  currentCost: number;
} {
  let blockedByCritical = false;
  let blockedCell: CellCoord | null = null;
  let peakDensity = 0;
  let currentCost = 0;

  for (let i = 0; i < path.length; i++) {
    const pt = path[i];
    const idx = pt.y * GRID_W + pt.x;
    const d = densityGrid[idx] / CELL_AREA_M2;
    if (d > peakDensity) peakDensity = d;

    const isGoal = i === path.length - 1;
    if ((nav.blocked[idx] === 1 || d >= IMPASSABLE_DENSITY_PPL_M2) && !isGoal) {
      if (!blockedByCritical) {
        blockedByCritical = true;
        blockedCell = pt;
      }
    }

    if (i > 0) {
      const prev = path[i - 1];
      const step = Math.hypot(pt.x - prev.x, pt.y - prev.y);
      currentCost += step * cellTraversalCostMultiplier(Math.min(d, 4.99), nav.corridorId[idx]);
    }
  }

  return {
    blockedByCritical,
    blockedCell,
    peakDensity: Number(peakDensity.toFixed(2)),
    currentCost: Number(currentCost.toFixed(2)),
  };
}

/**
 * Compute routes from all ambulance gates in the venue and select the best gate
 * based on crowd-weighted route cost + ETA.
 */
export function computeAllGateRoutes(
  incidentCell: CellCoord,
  venue: VenueConfig,
  nav: LiveNavGrid,
  densityGrid: Float32Array,
): RouteResult[] {
  const routes = venue.ambulanceGates.map((gate) =>
    findCrowdAwareRoute(gate.cell, incidentCell, nav, densityGrid, gate),
  );
  routes.sort((a, b) => {
    if (a.reachable !== b.reachable) return a.reachable ? -1 : 1;
    // Primary selection blends crowd-weighted cost and ETA
    const scoreA = a.totalCost + a.etaSec * 0.45;
    const scoreB = b.totalCost + b.etaSec * 0.45;
    return scoreA - scoreB;
  });
  return routes;
}

/**
 * Create an initial DispatchPlan when an operator places an incident beacon.
 */
export function createDispatchPlan(
  incident: IncidentBeacon,
  venue: VenueConfig,
  nav: LiveNavGrid,
  densityGrid: Float32Array,
): DispatchPlan {
  const allRoutes = computeAllGateRoutes(incident.cell, venue, nav, densityGrid);
  const reachable = allRoutes.filter((r) => r.reachable);
  return {
    incident,
    primary: reachable[0] ?? null,
    alternatives: reachable.slice(1),
    allRoutes,
    lastReroute: null,
    rerouteHistory: [],
  };
}

/**
 * Re-evaluate an active DispatchPlan when a new density tick arrives.
 * Automatically reroutes when:
 * 1. The active route crosses a critical (>= 5.0 ppl/m²) cell, OR
 * 2. The active route's crowd-weighted cost increased >= 22% AND a replacement
 *    route offers at least 8% lower cost (hysteresis prevents alert/route flapping).
 */
export function updateDispatchForNewTick(
  plan: DispatchPlan,
  venue: VenueConfig,
  nav: LiveNavGrid,
  densityGrid: Float32Array,
  tick: number,
  festivalTime: string,
): DispatchPlan {
  const freshRoutes = computeAllGateRoutes(plan.incident.cell, venue, nav, densityGrid);
  const reachable = freshRoutes.filter((r) => r.reachable);
  const bestFresh = reachable[0] ?? null;

  if (!plan.primary || !plan.primary.reachable) {
    return {
      ...plan,
      primary: bestFresh,
      alternatives: reachable.slice(1),
      allRoutes: freshRoutes,
    };
  }

  const evalPrev = evaluateExistingPath(plan.primary.path, nav, densityGrid);
  const costRatio =
    plan.primary.totalCost > 0
      ? (evalPrev.currentCost - plan.primary.totalCost) / plan.primary.totalCost
      : 0;

  let shouldReroute = false;
  let reason = '';

  if (evalPrev.blockedByCritical) {
    shouldReroute = true;
    reason = `Corridor ${plan.primary.corridorHint} reached critical density (${evalPrev.peakDensity.toFixed(1)} ppl/m² ≥ 5.0 impassable) — rerouted via ${bestFresh ? `${bestFresh.corridorHint} (${bestFresh.gateName})` : 'alternate gate'}.`;
  } else if (
    bestFresh &&
    costRatio >= REROUTE_COST_INCREASE_RATIO &&
    bestFresh.totalCost < evalPrev.currentCost * (1 - REROUTE_MIN_IMPROVEMENT_RATIO)
  ) {
    shouldReroute = true;
    reason = `Route congestion on ${plan.primary.corridorHint} rose +${Math.round(costRatio * 100)}% (peak ${evalPrev.peakDensity.toFixed(1)} ppl/m²) — switched to faster ${bestFresh.corridorHint} (${bestFresh.gateName}).`;
  } else if (
    bestFresh &&
    bestFresh.gateId !== plan.primary.gateId &&
    bestFresh.totalCost < evalPrev.currentCost * 0.76
  ) {
    shouldReroute = true;
    reason = `${bestFresh.gateName} (${bestFresh.corridorHint}) is now significantly clearer than ${plan.primary.corridorHint} — rerouted to reduce ETA to ${bestFresh.etaSec}s.`;
  }

  if (shouldReroute && bestFresh) {
    const changed =
      bestFresh.gateId !== plan.primary.gateId ||
      bestFresh.corridorHint !== plan.primary.corridorHint ||
      evalPrev.blockedByCritical;

    const event: RerouteEvent | null = changed
      ? {
          tick,
          festivalTime,
          previousGateName: plan.primary.gateName,
          previousCorridor: plan.primary.corridorHint,
          newGateName: bestFresh.gateName,
          newCorridor: bestFresh.corridorHint,
          reason,
          previousPath: plan.primary.path,
        }
      : plan.lastReroute;

    return {
      ...plan,
      primary: bestFresh,
      alternatives: reachable.slice(1),
      allRoutes: freshRoutes,
      lastReroute: event,
      rerouteHistory: event && changed ? [event, ...plan.rerouteHistory].slice(0, 20) : plan.rerouteHistory,
    };
  }

  // Keep existing gate as primary (refresh its metrics cleanly without flapping)
  const sameGateFresh = reachable.find((r) => r.gateId === plan.primary!.gateId) ?? bestFresh;
  const alts = reachable.filter((r) => r.gateId !== sameGateFresh?.gateId);

  return {
    ...plan,
    primary: sameGateFresh,
    alternatives: alts,
    allRoutes: freshRoutes,
  };
}
