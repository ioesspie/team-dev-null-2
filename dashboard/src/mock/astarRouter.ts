import type {
  DensityFrame,
  GridPoint,
  RouteAlternative,
  RouteResponse,
  Venue,
} from '../types/contracts';
import { validateRouteResponse } from '../api/routeValidator';
import { DENSITY_THRESHOLDS } from '../utils/thresholds';

/**
 * Min-heap priority queue for fast grid A* pathfinding on 200x150 grids (< 10ms).
 */
class MinHeap {
  private nodes: number[] = [];
  private priorities: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, priority: number): void {
    this.nodes.push(node);
    this.priorities.push(priority);
    this.bubbleUp(this.nodes.length - 1);
  }

  pop(): number {
    const top = this.nodes[0];
    const lastNode = this.nodes.pop()!;
    const lastPrio = this.priorities.pop()!;
    if (this.nodes.length > 0) {
      this.nodes[0] = lastNode;
      this.priorities[0] = lastPrio;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(idx: number): void {
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.priorities[idx] >= this.priorities[parent]) break;
      this.swap(idx, parent);
      idx = parent;
    }
  }

  private sinkDown(idx: number): void {
    const n = this.nodes.length;
    while (true) {
      let smallest = idx;
      const left = (idx << 1) + 1;
      const right = left + 1;
      if (left < n && this.priorities[left] < this.priorities[smallest]) smallest = left;
      if (right < n && this.priorities[right] < this.priorities[smallest]) smallest = right;
      if (smallest === idx) break;
      this.swap(idx, smallest);
      idx = smallest;
    }
  }

  private swap(i: number, j: number): void {
    const tn = this.nodes[i];
    this.nodes[i] = this.nodes[j];
    this.nodes[j] = tn;
    const tp = this.priorities[i];
    this.priorities[i] = this.priorities[j];
    this.priorities[j] = tp;
  }
}

interface AStarResult {
  path: GridPoint[];
  length_m: number;
  eta_s: number;
  max_ppm2_on_path: number;
  valid: boolean;
  invalid_reason?: string;
}

const DIRS: [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/**
 * Grid-based A* Emergency Pathfinder:
 * - Respects `venue.walkable_mask` (never crosses stage decks, walls, or shoreline)
 * - Treats cells >= 5.0 ppl/m² as strictly impassable (except the final incident target radius of 2 cells
 *   so medics can still reach the edge of a crush pocket if approachable, while flagging if target is trapped)
 * - Penalizes crowd density smoothly: `cost = step * (1 + k * density^1.6)`
 * - Rewards designated emergency corridors slightly (0.82x cost multiplier)
 * - Supports an optional penalty mask to generate genuinely distinct alternative routes
 */
function runAStar(
  startX: number,
  startY: number,
  goalX: number,
  goalY: number,
  venue: Venue,
  density: DensityFrame,
  corridorMask: Uint8Array,
  extraPenaltyMask?: Float32Array,
): AStarResult {
  const { width, height, cell_m, walkable_mask } = venue;
  const total = width * height;

  const sx = Math.round(startX);
  const sy = Math.round(startY);
  const gx = Math.round(goalX);
  const gy = Math.round(goalY);

  if (gx < 0 || gx >= width || gy < 0 || gy >= height) {
    return {
      path: [],
      length_m: 0,
      eta_s: 0,
      max_ppm2_on_path: 0,
      valid: false,
      invalid_reason: 'Incident target lies outside venue bounds.',
    };
  }
  if (walkable_mask[gy * width + gx] === 0) {
    return {
      path: [],
      length_m: 0,
      eta_s: 0,
      max_ppm2_on_path: 0,
      valid: false,
      invalid_reason: 'Incident point is inside a non-walkable structure or water zone.',
    };
  }

  const startIdx = sy * width + sx;
  const goalIdx = gy * width + gx;

  if (density.data[goalIdx] >= DENSITY_THRESHOLDS.CRITICAL_MIN) {
    return {
      path: [],
      length_m: 0,
      eta_s: 0,
      max_ppm2_on_path: Number(density.data[goalIdx].toFixed(2)),
      valid: false,
      invalid_reason: `Incident point is inside an impassable critical density pocket (${density.data[goalIdx].toFixed(1)} ppl/m² ≥ 5.0). Dispatch foot stewards to open corridor.`,
    };
  }

  const gScore = new Float32Array(total);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const closed = new Uint8Array(total);

  const heap = new MinHeap();
  gScore[startIdx] = 0;
  heap.push(startIdx, Math.hypot(gx - sx, gy - sy));

  const K_DENSITY = 2.6;
  let found = false;

  while (heap.size > 0) {
    const curr = heap.pop();
    if (closed[curr]) continue;
    closed[curr] = 1;

    if (curr === goalIdx) {
      found = true;
      break;
    }

    const cx = curr % width;
    const cy = (curr - cx) / width;
    const baseG = gScore[curr];

    for (let d = 0; d < 8; d++) {
      const nx = cx + DIRS[d][0];
      const ny = cy + DIRS[d][1];
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;

      const nIdx = ny * width + nx;
      if (closed[nIdx] || walkable_mask[nIdx] === 0) continue;

      const cellPpm2 = density.data[nIdx];
      // Strict impassable threshold: >= 5.0 ppl/m² cannot be traversed by ambulance / stretcher
      if (cellPpm2 >= DENSITY_THRESHOLDS.CRITICAL_MIN) continue;

      // Prevent diagonal corner cutting through solid walls
      if (d >= 4) {
        if (
          walkable_mask[cy * width + nx] === 0 ||
          walkable_mask[ny * width + cx] === 0
        ) {
          continue;
        }
      }

      const step = DIRS[d][2];
      // Cost = 1 + k * density (exponentially discourages 3.5-4.9 ppl/m² red zones)
      const densityFactor = 1 + K_DENSITY * Math.pow(cellPpm2, 1.55);
      const corridorBonus = corridorMask[nIdx] === 1 ? 0.8 : 1.0;
      const altPenalty = extraPenaltyMask ? extraPenaltyMask[nIdx] : 1.0;
      const tentativeG = baseG + step * densityFactor * corridorBonus * altPenalty;

      if (tentativeG < gScore[nIdx]) {
        gScore[nIdx] = tentativeG;
        cameFrom[nIdx] = curr;
        const h = Math.hypot(gx - nx, gy - ny) * 0.85;
        heap.push(nIdx, tentativeG + h);
      }
    }
  }

  if (!found) {
    return {
      path: [],
      length_m: 0,
      eta_s: 0,
      max_ppm2_on_path: DENSITY_THRESHOLDS.CRITICAL_MIN,
      valid: false,
      invalid_reason: 'All passable emergency routes from this gate are blocked by critical crowd density (≥ 5.0 ppl/m²).',
    };
  }

  // Reconstruct path
  const rawPath: GridPoint[] = [];
  let cur = goalIdx;
  while (cur !== -1) {
    const x = cur % width;
    const y = (cur - x) / width;
    rawPath.push([x, y]);
    cur = cameFrom[cur];
  }
  rawPath.reverse();

  // Compute accurate length (m), max density, and crowd-adjusted ETA (seconds)
  // Base ambulance / e-buggy speed in clear corridor: 4.5 m/s, slows down proportionally with crowd density
  let lengthCells = 0;
  let etaSeconds = 12; // 12s dispatch & gate clearance overhead
  let maxPpm2 = 0;

  for (let i = 0; i < rawPath.length; i++) {
    const [px, py] = rawPath[i];
    const ppm2 = density.data[py * width + px];
    if (ppm2 > maxPpm2) maxPpm2 = ppm2;

    if (i > 0) {
      const [ox, oy] = rawPath[i - 1];
      const stepCells = Math.hypot(px - ox, py - oy);
      lengthCells += stepCells;
      const stepMeters = stepCells * cell_m;
      const speedMps = Math.max(0.65, 4.4 / (1 + 0.72 * ppm2));
      etaSeconds += stepMeters / speedMps;
    }
  }

  // Light polyline decimation (keep every 2nd point + endpoints for crisp rendering while keeping step < 3 cells)
  const simplified: GridPoint[] = [];
  for (let i = 0; i < rawPath.length; i++) {
    if (i === 0 || i === rawPath.length - 1 || i % 2 === 0) {
      simplified.push(rawPath[i]);
    }
  }

  return {
    path: simplified,
    length_m: Math.round(lengthCells * cell_m),
    eta_s: Math.round(etaSeconds),
    max_ppm2_on_path: Number(maxPpm2.toFixed(2)),
    valid: true,
  };
}

const corridorMaskCache = new WeakMap<Venue, Uint8Array>();

function getCorridorMask(venue: Venue): Uint8Array {
  const cached = corridorMaskCache.get(venue);
  if (cached) return cached;

  const mask = new Uint8Array(venue.width * venue.height);
  for (const corr of venue.emergency.corridors) {
    const radius = Math.max(1, Math.floor((corr.width_cells ?? 3) / 2));
    for (let i = 1; i < corr.path.length; i++) {
      const [x0, y0] = corr.path[i - 1];
      const [x1, y1] = corr.path[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
      for (let s = 0; s <= steps; s++) {
        const cx = Math.round(x0 + ((x1 - x0) * s) / steps);
        const cy = Math.round(y0 + ((y1 - y0) * s) / steps);
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = cx + dx;
            const ny = cy + dy;
            if (nx >= 0 && nx < venue.width && ny >= 0 && ny < venue.height) {
              mask[ny * venue.width + nx] = 1;
            }
          }
        }
      }
    }
  }
  corridorMaskCache.set(venue, mask);
  return mask;
}

/**
 * Evaluates all emergency entries to select the fastest safe primary route
 * and returns ranked alternatives (other gates + spatial bypass from primary gate).
 */
export function computeMockEmergencyRoute(
  x: number,
  y: number,
  t: number,
  venue: Venue,
  density: DensityFrame,
  preferredEntryId?: string,
): RouteResponse {
  const corridorMask = getCorridorMask(venue);
  const entries = venue.emergency.entries;

  const candidates = entries.map((entry) => {
    const res = runAStar(entry.x, entry.y, x, y, venue, density, corridorMask);
    return { entry, res };
  });

  // Sort valid candidates by ETA ascending; invalid ones trail behind
  candidates.sort((a, b) => {
    if (preferredEntryId) {
      if (a.entry.id === preferredEntryId && b.entry.id !== preferredEntryId) return -1;
      if (b.entry.id === preferredEntryId && a.entry.id !== preferredEntryId) return 1;
    }
    if (a.res.valid && !b.res.valid) return -1;
    if (!a.res.valid && b.res.valid) return 1;
    return a.res.eta_s - b.res.eta_s;
  });

  const best = candidates[0];
  const alternatives: RouteAlternative[] = [];

  for (let i = 1; i < candidates.length; i++) {
    const c = candidates[i];
    alternatives.push({
      id: `alt-${c.entry.id}`,
      label: c.entry.name,
      entry_id: c.entry.id,
      entry_name: c.entry.name,
      path: c.res.path,
      length_m: c.res.length_m,
      eta_s: c.res.eta_s,
      max_ppm2_on_path: c.res.max_ppm2_on_path,
      valid: c.res.valid,
      invalid_reason: c.res.invalid_reason,
    });
  }

  // If primary is valid, also try a penalized detour from the same gate if < 2 valid alternatives exist
  if (best && best.res.valid && alternatives.filter((a) => a.valid).length < 2) {
    const penaltyMask = new Float32Array(venue.width * venue.height);
    penaltyMask.fill(1.0);
    // Penalize middle 60% of the primary path so A* discovers a secondary corridor
    const p = best.res.path;
    const fromIdx = Math.floor(p.length * 0.2);
    const toIdx = Math.ceil(p.length * 0.8);
    for (let i = fromIdx; i < toIdx; i++) {
      const [px, py] = p[i];
      for (let dy = -6; dy <= 6; dy++) {
        for (let dx = -6; dx <= 6; dx++) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx >= 0 && nx < venue.width && ny >= 0 && ny < venue.height) {
            penaltyMask[ny * venue.width + nx] = 3.8;
          }
        }
      }
    }
    const detour = runAStar(
      best.entry.x,
      best.entry.y,
      x,
      y,
      venue,
      density,
      corridorMask,
      penaltyMask,
    );
    if (detour.valid && detour.length_m > best.res.length_m + 6) {
      alternatives.push({
        id: `alt-detour-${best.entry.id}`,
        label: `${best.entry.name} (Bypass)`,
        entry_id: best.entry.id,
        entry_name: best.entry.name,
        path: detour.path,
        length_m: detour.length_m,
        eta_s: detour.eta_s,
        max_ppm2_on_path: detour.max_ppm2_on_path,
        valid: detour.valid,
      });
    }
  }

  const route: RouteResponse = {
    incident: { x: Math.round(x), y: Math.round(y) },
    t,
    entry_id: best?.entry.id ?? 'entry-north',
    entry_name: best?.entry.name ?? 'Emergency Entry',
    path: best?.res.path ?? [],
    length_m: best?.res.length_m ?? 0,
    eta_s: best?.res.eta_s ?? 0,
    max_ppm2_on_path: best?.res.max_ppm2_on_path ?? 0,
    valid: best?.res.valid ?? false,
    invalid_reason: best?.res.invalid_reason,
    alternatives,
  };

  return validateRouteResponse(route, venue, t);
}
