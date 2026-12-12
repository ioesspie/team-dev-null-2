import {
  distToSegment,
  getLandPolys,
  pointInPolygon,
  stagePolygon,
} from '@sim/utils/geometry';
import { CELL_M, GRID_CELLS, GRID_H, GRID_W } from '../constants';
import type { CellCoord, VenueConfig } from '../types/live';

export interface LiveNavGrid {
  width: number;
  height: number;
  /** 1 = physically blocked (stage, fence, or outside site boundary), 0 = walkable */
  blocked: Uint8Array;
  /** 0 = none, 1 = C1, 2 = C2, 3 = C3 */
  corridorId: Uint8Array;
}

/**
 * Rasterizes the venue's `FestivalLayout` onto the 200 × 150 ML grid using the
 * existing simulator's geometry primitives (`stagePolygon`, `pointInPolygon`,
 * `distToSegment`, `getLandPolys` from `@sim/utils/geometry`).
 */
export function buildLiveNavGrid(venue: VenueConfig): LiveNavGrid {
  const blocked = new Uint8Array(GRID_CELLS);
  const corridorId = new Uint8Array(GRID_CELLS);
  const layout = venue.cadLayout;
  const lands = getLandPolys(layout);

  // 1. Mark cells outside all land parcels as blocked
  if (lands.length > 0) {
    for (let y = 0; y < GRID_H; y++) {
      const wy = (y + 0.5) * CELL_M;
      const rowOff = y * GRID_W;
      for (let x = 0; x < GRID_W; x++) {
        const wx = (x + 0.5) * CELL_M;
        const inside = lands.some((land) => pointInPolygon(wx, wy, land.points));
        if (!inside) {
          blocked[rowOff + x] = 1;
        }
      }
    }
  }

  // 2. Rasterize stages as solid impassable obstacles
  for (const s of layout.stages) {
    const poly = stagePolygon(s.x, s.y, s.width, s.height, s.rotation ?? 0, s.custom_points);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of poly) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const c0 = Math.max(0, Math.floor(minX / CELL_M));
    const c1 = Math.min(GRID_W - 1, Math.ceil(maxX / CELL_M));
    const r0 = Math.max(0, Math.floor(minY / CELL_M));
    const r1 = Math.min(GRID_H - 1, Math.ceil(maxY / CELL_M));
    for (let y = r0; y <= r1; y++) {
      const wy = (y + 0.5) * CELL_M;
      for (let x = c0; x <= c1; x++) {
        const wx = (x + 0.5) * CELL_M;
        if (pointInPolygon(wx, wy, poly)) {
          blocked[y * GRID_W + x] = 1;
        }
      }
    }
  }

  // 3. Rasterize physical fences as solid barriers
  const fenceHalfThicknessM = CELL_M * 0.65;
  for (const fence of layout.fences) {
    for (let i = 0; i < fence.points.length - 1; i++) {
      const a = fence.points[i];
      const b = fence.points[i + 1];
      const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - fenceHalfThicknessM) / CELL_M));
      const c1 = Math.min(GRID_W - 1, Math.ceil((Math.max(a.x, b.x) + fenceHalfThicknessM) / CELL_M));
      const r0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - fenceHalfThicknessM) / CELL_M));
      const r1 = Math.min(GRID_H - 1, Math.ceil((Math.max(a.y, b.y) + fenceHalfThicknessM) / CELL_M));
      for (let y = r0; y <= r1; y++) {
        const wy = (y + 0.5) * CELL_M;
        for (let x = c0; x <= c1; x++) {
          const wx = (x + 0.5) * CELL_M;
          if (distToSegment({ x: wx, y: wy }, a, b) <= fenceHalfThicknessM) {
            blocked[y * GRID_W + x] = 1;
          }
        }
      }
    }
  }

  // 4. Carve small walkable pockets at ambulance gates and medical posts
  const carveWalkable = (cell: CellCoord, radius = 2) => {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const nx = cell.x + dx;
        const ny = cell.y + dy;
        if (nx >= 0 && nx < GRID_W && ny >= 0 && ny < GRID_H) {
          blocked[ny * GRID_W + nx] = 0;
        }
      }
    }
  };
  for (const gate of venue.ambulanceGates) carveWalkable(gate.cell, 2);
  for (const post of venue.medicalPosts) carveWalkable(post.cell, 1);

  // 5. Mark emergency corridor lanes (C1=1, C2=2, C3=3)
  const codeMap: Record<string, number> = { C1: 1, C2: 2, C3: 3 };
  for (const corr of venue.corridors) {
    const code = codeMap[corr.id] ?? 0;
    const hw = corr.halfWidthCells;
    for (let i = 0; i < corr.polyline.length - 1; i++) {
      const a = corr.polyline[i];
      const b = corr.polyline[i + 1];
      const c0 = Math.max(0, Math.floor(Math.min(a.x, b.x) - hw));
      const c1 = Math.min(GRID_W - 1, Math.ceil(Math.max(a.x, b.x) + hw));
      const r0 = Math.max(0, Math.floor(Math.min(a.y, b.y) - hw));
      const r1 = Math.min(GRID_H - 1, Math.ceil(Math.max(a.y, b.y) + hw));
      for (let y = r0; y <= r1; y++) {
        for (let x = c0; x <= c1; x++) {
          if (distToSegment({ x: x + 0.5, y: y + 0.5 }, a, b) <= hw) {
            corridorId[y * GRID_W + x] = code;
          }
        }
      }
    }
  }

  return { width: GRID_W, height: GRID_H, blocked, corridorId };
}

export function isCellWalkable(nav: LiveNavGrid, cell: CellCoord): boolean {
  if (cell.x < 0 || cell.x >= nav.width || cell.y < 0 || cell.y >= nav.height) {
    return false;
  }
  return nav.blocked[cell.y * nav.width + cell.x] === 0;
}

/** Find nearest walkable cell within maxRadius if user clicks near a barrier edge. */
export function snapToNearestWalkable(
  nav: LiveNavGrid,
  cell: CellCoord,
  maxRadius = 6,
): CellCoord | null {
  const cx = Math.max(0, Math.min(nav.width - 1, Math.round(cell.x)));
  const cy = Math.max(0, Math.min(nav.height - 1, Math.round(cell.y)));
  if (isCellWalkable(nav, { x: cx, y: cy })) return { x: cx, y: cy };

  for (let r = 1; r <= maxRadius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
        const cand = { x: cx + dx, y: cy + dy };
        if (isCellWalkable(nav, cand)) return cand;
      }
    }
  }
  return null;
}
