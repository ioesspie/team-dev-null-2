import type { FestivalLayout, Stage, Vec2 } from '../types/festival';

export interface ParallelGuide {
  activeA: Vec2;
  activeB: Vec2;
  refA: Vec2;
  refB: Vec2;
  label: string;
  /** Present when the active point also snapped to align with the midpoint of the parallel reference edge */
  midSnap?: {
    refMid: Vec2;
    activePt: Vec2;
  };
}

export interface SymmetryGuide {
  pivot: Vec2;
  mirrorA: Vec2;
  mirrorB: Vec2;
  axis: 'vertical' | 'horizontal' | 'point';
}

export interface CadGuidesState {
  parallel: ParallelGuide | null;
  symmetry: SymmetryGuide | null;
}

export interface ExcludeFilter {
  fenceId?: string;
  fenceVertexIdx?: number;
  landId?: string;
  landVertexIdx?: number;
  stageId?: string;
  stageVertexIdx?: number;
}

interface RefEdge {
  a: Vec2;
  b: Vec2;
  angle: number;
  ux: number;
  uy: number;
  len: number;
  midX: number;
  midY: number;
}

function rotatePt(x: number, y: number, cx: number, cy: number, rad: number): Vec2 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = x - cx;
  const dy = y - cy;
  return { x: cx + dx * c - dy * s, y: cy + dx * s + dy * c };
}

export function getStageWorldPolygon(s: Stage): Vec2[] {
  const cx = s.x + s.width / 2;
  const cy = s.y + s.height / 2;
  const rot = s.rotation ?? 0;
  if (s.custom_points && s.custom_points.length >= 3) {
    return s.custom_points.map((p) => rotatePt(cx + p.x, cy + p.y, cx, cy, rot));
  }
  const hw = s.width / 2;
  const hh = s.height / 2;
  return [
    rotatePt(cx - hw, cy - hh, cx, cy, rot),
    rotatePt(cx + hw, cy - hh, cx, cy, rot),
    rotatePt(cx + hw, cy + hh, cx, cy, rot),
    rotatePt(cx - hw, cy + hh, cx, cy, rot),
  ];
}

function getLandPolys(layout: FestivalLayout): { id: string; points: Vec2[] }[] {
  if (layout.lands && layout.lands.length > 0) {
    return layout.lands.filter((l) => l.points.length >= 3);
  }
  if (layout.site_boundary && layout.site_boundary.length >= 3) {
    return [{ id: 'site-boundary', points: layout.site_boundary }];
  }
  return [];
}

function pushEdge(out: RefEdge[], a: Vec2, b: Vec2) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.8) return;
  out.push({
    a,
    b,
    angle: Math.atan2(dy, dx),
    ux: dx / len,
    uy: dy / len,
    len,
    midX: (a.x + b.x) * 0.5,
    midY: (a.y + b.y) * 0.5,
  });
}

function collectReferenceEdges(
  layout: FestivalLayout,
  exclude?: ExcludeFilter,
  extraDraftPts?: Vec2[],
): RefEdge[] {
  const edges: RefEdge[] = [];

  for (const f of layout.fences) {
    for (let i = 0; i < f.points.length - 1; i++) {
      if (
        exclude?.fenceId === f.id &&
        (exclude.fenceVertexIdx === undefined ||
          exclude.fenceVertexIdx === i ||
          exclude.fenceVertexIdx === i + 1)
      ) {
        continue;
      }
      pushEdge(edges, f.points[i], f.points[i + 1]);
    }
  }

  for (const l of getLandPolys(layout)) {
    const n = l.points.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (
        exclude?.landId === l.id &&
        (exclude.landVertexIdx === undefined ||
          exclude.landVertexIdx === i ||
          exclude.landVertexIdx === j)
      ) {
        continue;
      }
      pushEdge(edges, l.points[i], l.points[j]);
    }
  }

  for (const s of layout.stages) {
    const poly = getStageWorldPolygon(s);
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (
        exclude?.stageId === s.id &&
        (exclude.stageVertexIdx === undefined ||
          exclude.stageVertexIdx === i ||
          exclude.stageVertexIdx === j)
      ) {
        continue;
      }
      pushEdge(edges, poly[i], poly[j]);
    }
  }

  if (extraDraftPts && extraDraftPts.length >= 2) {
    // Include earlier segments of the active draft so a shape's opposite sides can snap parallel!
    for (let i = 0; i < extraDraftPts.length - 1; i++) {
      pushEdge(edges, extraDraftPts[i], extraDraftPts[i + 1]);
    }
  }

  return edges;
}

function collectReferenceVertices(
  layout: FestivalLayout,
  exclude?: ExcludeFilter,
  extraDraftPts?: Vec2[],
): Vec2[] {
  const raw: Vec2[] = [];

  for (const f of layout.fences) {
    for (let i = 0; i < f.points.length; i++) {
      if (exclude?.fenceId === f.id && exclude.fenceVertexIdx === i) continue;
      raw.push(f.points[i]);
    }
  }

  for (const l of getLandPolys(layout)) {
    for (let i = 0; i < l.points.length; i++) {
      if (exclude?.landId === l.id && exclude.landVertexIdx === i) continue;
      raw.push(l.points[i]);
    }
  }

  for (const s of layout.stages) {
    const poly = getStageWorldPolygon(s);
    for (let i = 0; i < poly.length; i++) {
      if (
        exclude?.stageId === s.id &&
        (exclude.stageVertexIdx === undefined || exclude.stageVertexIdx === i)
      ) {
        continue;
      }
      raw.push(poly[i]);
    }
  }

  if (extraDraftPts) {
    for (const p of extraDraftPts) {
      raw.push(p);
    }
  }

  // Deduplicate coincident vertices (within 0.15m)
  const unique: Vec2[] = [];
  for (const p of raw) {
    let dup = false;
    for (const u of unique) {
      if (Math.abs(p.x - u.x) < 0.15 && Math.abs(p.y - u.y) < 0.15) {
        dup = true;
        break;
      }
    }
    if (!dup) unique.push(p);
  }
  return unique;
}

/** Minimal unsigned angle difference modulo PI (parallel regardless of edge direction). */
function angleDiffModPi(a: number, b: number): number {
  let d = (a - b) % Math.PI;
  if (d > Math.PI / 2) d -= Math.PI;
  if (d < -Math.PI / 2) d += Math.PI;
  return Math.abs(d);
}

/**
 * Detect if the active segment `anchor -> pt` is nearly parallel to any edge in the layout
 * (fences, queues, land parcels, or stages). If so, snap `pt` to be strictly parallel.
 */
export function detectParallelSegment(
  anchor: Vec2,
  pt: Vec2,
  layout: FestivalLayout,
  exclude?: ExcludeFilter,
  extraDraftPts?: Vec2[],
  angleTolDeg = 1.8,
  midSnapTol = 0.65,
): { snapped: Vec2; guide: ParallelGuide } | null {
  const dx = pt.x - anchor.x;
  const dy = pt.y - anchor.y;
  const segLen = Math.hypot(dx, dy);
  if (segLen < 0.8) return null;

  const activeAng = Math.atan2(dy, dx);
  const tolRad = (angleTolDeg * Math.PI) / 180;
  const edges = collectReferenceEdges(layout, exclude, extraDraftPts);

  let bestEdge: RefEdge | null = null;
  let bestScore = Infinity;
  let bestMidEdge: RefEdge | null = null;
  let bestMidScore = Infinity;
  let bestMidProj = 0;

  for (const edge of edges) {
    const diff = angleDiffModPi(activeAng, edge.angle);
    if (diff > tolRad) continue;
    const distToAnchor = Math.hypot(edge.midX - anchor.x, edge.midY - anchor.y);
    const score = diff * 100 + distToAnchor * 0.02;
    if (score < bestScore) {
      bestScore = score;
      bestEdge = edge;
    }

    // Check if cursor is aligned with this parallel edge's midpoint
    const curDot = dx * edge.ux + dy * edge.uy;
    const midProj = (edge.midX - anchor.x) * edge.ux + (edge.midY - anchor.y) * edge.uy;
    const midDelta = Math.abs(curDot - midProj);
    if (midDelta <= midSnapTol && Math.abs(midProj) >= 0.4) {
      const mScore = midDelta * 10 + distToAnchor * 0.015;
      if (mScore < bestMidScore) {
        bestMidScore = mScore;
        bestMidEdge = edge;
        bestMidProj = midProj;
      }
    }
  }

  const chosenEdge = bestMidEdge ?? bestEdge;
  if (!chosenEdge) return null;

  // Project vector (pt - anchor) onto chosenEdge unit direction (or exact midpoint alignment!)
  const snappedMid = bestMidEdge !== null;
  const dot = snappedMid ? bestMidProj : dx * chosenEdge.ux + dy * chosenEdge.uy;

  const snapped: Vec2 = {
    x: Math.round((anchor.x + chosenEdge.ux * dot) * 100) / 100,
    y: Math.round((anchor.y + chosenEdge.uy * dot) * 100) / 100,
  };

  return {
    snapped,
    guide: {
      activeA: anchor,
      activeB: snapped,
      refA: chosenEdge.a,
      refB: chosenEdge.b,
      label: snappedMid ? '∥ MID' : '∥ PARALLEL',
      midSnap: snappedMid
        ? {
            refMid: { x: chosenEdge.midX, y: chosenEdge.midY },
            activePt: snapped,
          }
        : undefined,
    },
  };
}

/**
 * Detect if rotating a stage aligns its sides parallel to another stage, fence, or land edge.
 */
export function detectParallelRotation(
  stage: Stage,
  rawAngle: number,
  layout: FestivalLayout,
  angleTolDeg = 2.0,
): { snappedAngle: number; guide: ParallelGuide } | null {
  const tolRad = (angleTolDeg * Math.PI) / 180;
  const edges = collectReferenceEdges(layout, { stageId: stage.id });
  const cx = stage.x + stage.width / 2;
  const cy = stage.y + stage.height / 2;

  let bestEdge: RefEdge | null = null;
  let bestSnapped = rawAngle;
  let bestScore = Infinity;

  for (const edge of edges) {
    // Check both the stage's horizontal axis (rawAngle) and vertical axis (rawAngle + PI/2)
    for (const offset of [0, Math.PI / 2]) {
      const testAng = rawAngle + offset;
      const diff = angleDiffModPi(testAng, edge.angle);
      if (diff > tolRad) continue;
      const dist = Math.hypot(edge.midX - cx, edge.midY - cy);
      const score = diff * 100 + dist * 0.015;
      if (score < bestScore) {
        bestScore = score;
        bestEdge = edge;
        // Adjust rawAngle by the minimal signed delta to match edge.angle (mod PI)
        let delta = (edge.angle - testAng) % Math.PI;
        if (delta > Math.PI / 2) delta -= Math.PI;
        if (delta < -Math.PI / 2) delta += Math.PI;
        bestSnapped = rawAngle + delta;
      }
    }
  }

  if (!bestEdge) return null;

  const poly = getStageWorldPolygon({ ...stage, rotation: bestSnapped });
  // Pick the stage edge most parallel to bestEdge for highlighting
  let bestStageA = poly[0];
  let bestStageB = poly[1];
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const d = angleDiffModPi(Math.atan2(b.y - a.y, b.x - a.x), bestEdge.angle);
    if (d < minD) {
      minD = d;
      bestStageA = a;
      bestStageB = b;
    }
  }

  return {
    snappedAngle: bestSnapped,
    guide: {
      activeA: bestStageA,
      activeB: bestStageB,
      refA: bestEdge.a,
      refB: bestEdge.b,
      label: '∥ PARALLEL',
    },
  };
}

/**
 * Detect if `pt` is symmetric with respect to another vertex `V` and a paired vertex `A`:
 *  - Vertical axis through V:   M = (2*V.x - A.x, A.y)
 *  - Horizontal axis through V: M = (A.x, 2*V.y - A.y)
 *  - Point symmetry through V:  M = (2*V.x - A.x, 2*V.y - A.y)
 */
export function detectVertexSymmetry(
  pt: Vec2,
  layout: FestivalLayout,
  snapTol: number,
  exclude?: ExcludeFilter,
  extraDraftPts?: Vec2[],
): { snapped: Vec2; guide: SymmetryGuide } | null {
  let verts = collectReferenceVertices(layout, exclude, extraDraftPts);
  if (verts.length < 2) return null;

  // Only consider nearby vertices (within 45m) so distant shapes across the map don't hijack your cursor
  verts = verts
    .map((v) => ({ v, d: (v.x - pt.x) * (v.x - pt.x) + (v.y - pt.y) * (v.y - pt.y) }))
    .filter((item) => item.d <= 45 * 45)
    .sort((a, b) => a.d - b.d)
    .slice(0, 32)
    .map((item) => item.v);
  if (verts.length < 2) return null;

  let bestGuide: SymmetryGuide | null = null;
  let bestSnap: Vec2 | null = null;
  let bestScore = Infinity;

  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const v = verts[i];
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const a = verts[j];
      const dxVA = Math.abs(a.x - v.x);
      const dyVA = Math.abs(a.y - v.y);

      // 1. Mirror across vertical axis x = v.x
      if (dxVA >= 1.0) {
        const mx = 2 * v.x - a.x;
        const my = a.y;
        const dist = Math.hypot(pt.x - mx, pt.y - my);
        if (dist <= snapTol) {
          const span = Math.hypot(a.x - v.x, a.y - v.y);
          const score = dist + span * 0.002;
          if (score < bestScore) {
            bestScore = score;
            bestSnap = { x: Math.round(mx * 100) / 100, y: Math.round(my * 100) / 100 };
            bestGuide = { pivot: v, mirrorA: a, mirrorB: bestSnap, axis: 'vertical' };
          }
        }
      }

      // 2. Mirror across horizontal axis y = v.y
      if (dyVA >= 1.0) {
        const mx = a.x;
        const my = 2 * v.y - a.y;
        const dist = Math.hypot(pt.x - mx, pt.y - my);
        if (dist <= snapTol) {
          const span = Math.hypot(a.x - v.x, a.y - v.y);
          const score = dist + span * 0.002;
          if (score < bestScore) {
            bestScore = score;
            bestSnap = { x: Math.round(mx * 100) / 100, y: Math.round(my * 100) / 100 };
            bestGuide = { pivot: v, mirrorA: a, mirrorB: bestSnap, axis: 'horizontal' };
          }
        }
      }

      // 3. Central (point) symmetry across vertex v: M = 2*V - A
      if (dxVA >= 0.8 && dyVA >= 0.8) {
        const mx = 2 * v.x - a.x;
        const my = 2 * v.y - a.y;
        const dist = Math.hypot(pt.x - mx, pt.y - my);
        if (dist <= snapTol) {
          const span = Math.hypot(a.x - v.x, a.y - v.y);
          // Slight tie-break preference for axial symmetry when both match
          const score = dist + 0.08 + span * 0.002;
          if (score < bestScore) {
            bestScore = score;
            bestSnap = { x: Math.round(mx * 100) / 100, y: Math.round(my * 100) / 100 };
            bestGuide = { pivot: v, mirrorA: a, mirrorB: bestSnap, axis: 'point' };
          }
        }
      }
    }
  }

  if (!bestGuide || !bestSnap) return null;
  return { snapped: bestSnap, guide: bestGuide };
}
