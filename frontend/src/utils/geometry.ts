import type { FestivalLayout, Gate, LandParcel, Stage, StageShape, Vec2 } from '../types/festival';

export function rotatePoint(x: number, y: number, cx: number, cy: number, angle: number): Vec2 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = x - cx;
  const dy = y - cy;
  return {
    x: cx + dx * cos - dy * sin,
    y: cy + dx * sin + dy * cos,
  };
}

export function pointInPolygon(px: number, py: number, poly: Vec2[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function segmentsIntersectImproperly(p1: Vec2, p2: Vec2, p3: Vec2, p4: Vec2): boolean {
  const eps = 1e-3;
  const eq = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) < eps;
  if (eq(p1, p3) || eq(p1, p4) || eq(p2, p3) || eq(p2, p4)) return false;

  const cross = (o: Vec2, a: Vec2, b: Vec2) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const onSeg = (p: Vec2, a: Vec2, b: Vec2) =>
    p.x >= Math.min(a.x, b.x) - eps &&
    p.x <= Math.max(a.x, b.x) + eps &&
    p.y >= Math.min(a.y, b.y) - eps &&
    p.y <= Math.max(a.y, b.y) + eps;

  const d1 = cross(p3, p4, p1);
  const d2 = cross(p3, p4, p2);
  const d3 = cross(p1, p2, p3);
  const d4 = cross(p1, p2, p4);

  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) &&
      ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) {
    return true;
  }
  if (Math.abs(d1) <= eps && onSeg(p1, p3, p4)) return true;
  if (Math.abs(d2) <= eps && onSeg(p2, p3, p4)) return true;
  if (Math.abs(d3) <= eps && onSeg(p3, p1, p2)) return true;
  if (Math.abs(d4) <= eps && onSeg(p4, p1, p2)) return true;
  return false;
}

export function getLandPolys(layout: FestivalLayout): LandParcel[] {
  if (layout.lands && layout.lands.length > 0) {
    return layout.lands.filter((l) => l.points.length >= 3);
  }
  if (layout.site_boundary && layout.site_boundary.length >= 3) {
    return [{ id: 'land-main', name: 'Site Boundary', points: layout.site_boundary }];
  }
  return [];
}

export function pointInAnyLand(x: number, y: number, layout: FestivalLayout): boolean {
  const lands = getLandPolys(layout);
  if (lands.length === 0) return true;
  return lands.some((l) => pointInPolygon(x, y, l.points));
}

export function stagePolygon(
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
  customPoints?: Vec2[],
  shape?: StageShape,
  cornerRadius?: number,
  cornerRadii?: number[],
): Vec2[] {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const halfW = w / 2;
  const halfH = h / 2;
  const toWorld = (lx: number, ly: number) => rotatePoint(cx + lx, cy + ly, cx, cy, rot);

  if (customPoints && customPoints.length >= 3) {
    return customPoints.map((p) => toWorld(p.x, p.y));
  }

  if (shape === 'octagon') {
    const c = Math.min(w, h) * 0.28;
    return [
      toWorld(-halfW + c, halfH),
      toWorld(halfW - c, halfH),
      toWorld(halfW, halfH - c),
      toWorld(halfW, -halfH + c),
      toWorld(halfW - c, -halfH),
      toWorld(-halfW + c, -halfH),
      toWorld(-halfW, -halfH + c),
      toWorld(-halfW, halfH - c),
    ];
  }

  if (shape === 'arc') {
    // Exact match for BlueprintCanvas traceStagePath Amphitheater Arch quadratic Bezier
    const arch = Math.min(w * 0.45, h * 0.45);
    const pts: Vec2[] = [toWorld(halfW, halfH), toWorld(-halfW + arch, halfH)];
    const p0x = -halfW + arch;
    const p0y = halfH;
    const p1x = -halfW - arch * 0.55;
    const p1y = 0;
    const p2x = -halfW + arch;
    const p2y = -halfH;
    const segs = 12;
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const mt = 1 - t;
      const lx = mt * mt * p0x + 2 * mt * t * p1x + t * t * p2x;
      const ly = mt * mt * p0y + 2 * mt * t * p1y + t * t * p2y;
      pts.push(toWorld(lx, ly));
    }
    pts.push(toWorld(halfW, -halfH));
    return pts;
  }

  const maxR = Math.min(halfW, halfH);
  const baseR = Math.max(0, Math.min(cornerRadius ?? 0, maxR));
  const radii = [
    Math.max(0, Math.min(cornerRadii?.[0] ?? baseR, maxR)), // TL (-x, +y)
    Math.max(0, Math.min(cornerRadii?.[1] ?? baseR, maxR)), // TR (+x, +y)
    Math.max(0, Math.min(cornerRadii?.[2] ?? baseR, maxR)), // BR (+x, -y)
    Math.max(0, Math.min(cornerRadii?.[3] ?? baseR, maxR)), // BL (-x, -y)
  ];

  if (radii.some((r) => r > 0.25)) {
    const pts: Vec2[] = [];
    const arcSteps = 4;
    const corners: { cx: number; cy: number; r: number; a0: number; a1: number }[] = [
      { cx: -halfW + radii[0], cy: halfH - radii[0], r: radii[0], a0: Math.PI, a1: Math.PI / 2 },
      { cx: halfW - radii[1], cy: halfH - radii[1], r: radii[1], a0: Math.PI / 2, a1: 0 },
      { cx: halfW - radii[2], cy: -halfH + radii[2], r: radii[2], a0: 0, a1: -Math.PI / 2 },
      { cx: -halfW + radii[3], cy: -halfH + radii[3], r: radii[3], a0: -Math.PI / 2, a1: -Math.PI },
    ];
    for (const corner of corners) {
      if (corner.r <= 0.25) {
        pts.push(toWorld(corner.cx, corner.cy));
      } else {
        for (let k = 0; k <= arcSteps; k++) {
          const ang = corner.a0 + ((corner.a1 - corner.a0) * k) / arcSteps;
          pts.push(toWorld(corner.cx + Math.cos(ang) * corner.r, corner.cy + Math.sin(ang) * corner.r));
        }
      }
    }
    return pts;
  }

  return [
    toWorld(-halfW, halfH),
    toWorld(halfW, halfH),
    toWorld(halfW, -halfH),
    toWorld(-halfW, -halfH),
  ];
}

export function stageShapePolygon(s: Stage): Vec2[] {
  return stagePolygon(
    s.x,
    s.y,
    s.width,
    s.height,
    s.rotation ?? 0,
    s.custom_points,
    s.shape,
    s.corner_radius,
    s.corner_radii,
  );
}

export function gateSegment(g: Pick<Gate, 'x' | 'y' | 'width' | 'rotation'>): [Vec2, Vec2] {
  const half = Math.max(1, g.width / 2);
  const rot = g.rotation ?? 0;
  return [
    rotatePoint(g.x, g.y - half, g.x, g.y, rot),
    rotatePoint(g.x, g.y + half, g.x, g.y, rot),
  ];
}

export function polygonsOverlap(a: Vec2[], b: Vec2[]): boolean {
  for (const p of a) if (pointInPolygon(p.x, p.y, b)) return true;
  for (const p of b) if (pointInPolygon(p.x, p.y, a)) return true;
  for (let i = 0; i < a.length; i++) {
    const a1 = a[i];
    const a2 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const b1 = b[j];
      const b2 = b[(j + 1) % b.length];
      if (segmentsIntersectImproperly(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

function segmentOverlapsPolygon(a: Vec2, b: Vec2, poly: Vec2[]): boolean {
  if (
    pointInPolygon(a.x, a.y, poly) ||
    pointInPolygon(b.x, b.y, poly) ||
    pointInPolygon((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, poly)
  ) {
    return true;
  }
  for (let k = 0; k < poly.length; k++) {
    if (segmentsIntersectImproperly(a, b, poly[k], poly[(k + 1) % poly.length])) return true;
  }
  return false;
}

function pointNearOrInPolygon(pt: Vec2, poly: Vec2[], margin: number): boolean {
  if (pointInPolygon(pt.x, pt.y, poly)) return true;
  if (margin <= 0) return false;
  for (let i = 0; i < poly.length; i++) {
    if (distToSegment(pt, poly[i], poly[(i + 1) % poly.length]) < margin) return true;
  }
  return false;
}

function toIgnoreSet(ignore?: string | Set<string>): Set<string> | undefined {
  if (!ignore) return undefined;
  return typeof ignore === 'string' ? new Set([ignore]) : ignore;
}

export function stageOverlapsObjects(
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
  layout: FestivalLayout,
  ignoreIds?: Set<string>,
  customPoints?: Vec2[],
): boolean {
  const poly = stagePolygon(x, y, w, h, rot, customPoints);

  // Stage vs Stage
  for (const s of layout.stages) {
    if (ignoreIds?.has(s.id)) continue;
    const other = stageShapePolygon(s);
    if (polygonsOverlap(poly, other)) return true;
  }

  // Stage vs Fence
  for (const f of layout.fences) {
    if (ignoreIds?.has(f.id)) continue;
    for (let i = 0; i < f.points.length - 1; i++) {
      if (segmentOverlapsPolygon(f.points[i], f.points[i + 1], poly)) return true;
    }
  }

  // Stage vs Guard
  for (const g of layout.guards) {
    if (ignoreIds?.has(g.id)) continue;
    if (pointNearOrInPolygon(g, poly, 0.8)) return true;
  }

  // Stage vs AdSpot
  for (const ad of layout.ad_spots) {
    if (ignoreIds?.has(ad.id)) continue;
    if (pointNearOrInPolygon(ad, poly, 1.0)) return true;
  }

  // Stage vs Gate (check full rotated gate bar)
  for (const gt of layout.gates) {
    if (ignoreIds?.has(gt.id)) continue;
    const [g1, g2] = gateSegment(gt);
    if (segmentOverlapsPolygon(g1, g2, poly)) return true;
  }

  return false;
}

export function gateOverlapsObjects(
  gate: Pick<Gate, 'x' | 'y' | 'width' | 'rotation'>,
  layout: FestivalLayout,
  ignore?: string | Set<string>,
): boolean {
  const ignoreIds = toIgnoreSet(ignore);
  const [g1, g2] = gateSegment(gate);

  for (const s of layout.stages) {
    if (ignoreIds?.has(s.id)) continue;
    const poly = stageShapePolygon(s);
    if (segmentOverlapsPolygon(g1, g2, poly)) return true;
  }
  for (const g of layout.guards) {
    if (ignoreIds?.has(g.id)) continue;
    if (distToSegment(g, g1, g2) < 1.8) return true;
  }
  for (const a of layout.ad_spots) {
    if (ignoreIds?.has(a.id)) continue;
    if (distToSegment(a, g1, g2) < 2.2) return true;
  }
  for (const other of layout.gates) {
    if (ignoreIds?.has(other.id)) continue;
    if (Math.hypot(gate.x - other.x, gate.y - other.y) < 2.6) return true;
    const [o1, o2] = gateSegment(other);
    if (segmentsIntersectImproperly(g1, g2, o1, o2)) return true;
  }
  return false;
}

export function pointOverlapsOtherObjects(
  pt: Vec2,
  layout: FestivalLayout,
  ignore?: string | Set<string>,
): boolean {
  const ignoreIds = toIgnoreSet(ignore);
  for (const s of layout.stages) {
    if (ignoreIds?.has(s.id)) continue;
    const poly = stageShapePolygon(s);
    if (pointNearOrInPolygon(pt, poly, 0.8)) return true;
  }
  for (const g of layout.guards) {
    if (ignoreIds?.has(g.id)) continue;
    if (Math.hypot(pt.x - g.x, pt.y - g.y) < 2.2) return true;
  }
  for (const a of layout.ad_spots) {
    if (ignoreIds?.has(a.id)) continue;
    if (Math.hypot(pt.x - a.x, pt.y - a.y) < 2.6) return true;
  }
  for (const g of layout.gates) {
    if (ignoreIds?.has(g.id)) continue;
    const [g1, g2] = gateSegment(g);
    if (distToSegment(pt, g1, g2) < 2.2) return true;
  }
  return false;
}

export function stageInsideLandOnly(
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
  layout: FestivalLayout,
  customPoints?: Vec2[],
): boolean {
  const lands = getLandPolys(layout);
  if (lands.length === 0) return true;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const pts = [...stagePolygon(x, y, w, h, rot, customPoints), { x: cx, y: cy }];
  return lands.some((l) => pts.every((c) => pointInPolygon(c.x, c.y, l.points)));
}

export function stageFitsInLand(
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
  layout: FestivalLayout,
  ignoreIds?: Set<string>,
  customPoints?: Vec2[],
): boolean {
  if (stageOverlapsObjects(x, y, w, h, rot, layout, ignoreIds, customPoints)) {
    return false;
  }
  return stageInsideLandOnly(x, y, w, h, rot, layout, customPoints);
}

const PUSH_OUT_ANGLES: number[] = [
  // Cardinal directions first (cleanest slide-out)
  0,
  Math.PI / 2,
  Math.PI,
  (3 * Math.PI) / 2,
  // Diagonals
  Math.PI / 4,
  (3 * Math.PI) / 4,
  (5 * Math.PI) / 4,
  (7 * Math.PI) / 4,
  // 22.5° intermediates
  Math.PI / 8,
  (3 * Math.PI) / 8,
  (5 * Math.PI) / 8,
  (7 * Math.PI) / 8,
  (9 * Math.PI) / 8,
  (11 * Math.PI) / 8,
  (13 * Math.PI) / 8,
  (15 * Math.PI) / 8,
];

const PUSH_OUT_RADII: number[] = [
  0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 38, 44, 50, 60,
];

function snapCandidate(x: number, y: number, snap: boolean): Vec2 {
  if (snap) return { x: Math.round(x), y: Math.round(y) };
  return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
}

/**
 * Resolve a dropped stage position: if it overlaps another object or leaves land,
 * push it to the nearest non-overlapping position inside the land boundary.
 */
export function findNearestValidStagePosition(
  targetX: number,
  targetY: number,
  w: number,
  h: number,
  rot: number,
  layout: FestivalLayout,
  snap: boolean,
  ignoreIds?: Set<string>,
  customPoints?: Vec2[],
  fallback?: Vec2,
): Vec2 {
  if (stageFitsInLand(targetX, targetY, w, h, rot, layout, ignoreIds, customPoints)) {
    return { x: targetX, y: targetY };
  }
  for (const r of PUSH_OUT_RADII) {
    for (const ang of PUSH_OUT_ANGLES) {
      const rx = targetX + Math.cos(ang) * r;
      const ry = targetY + Math.sin(ang) * r;
      const cand = snapCandidate(rx, ry, snap);
      if (stageFitsInLand(cand.x, cand.y, w, h, rot, layout, ignoreIds, customPoints)) {
        return cand;
      }
      if (snap) {
        const fine = { x: Math.round(rx * 2) / 2, y: Math.round(ry * 2) / 2 };
        if (stageFitsInLand(fine.x, fine.y, w, h, rot, layout, ignoreIds, customPoints)) {
          return fine;
        }
      }
    }
  }
  return fallback ?? { x: targetX, y: targetY };
}

/**
 * Resolve a dropped point entity (guard or ad spot): if it overlaps another object
 * or leaves land, push it to the nearest non-overlapping spot inside land.
 */
export function findNearestValidPointPosition(
  target: Vec2,
  layout: FestivalLayout,
  snap: boolean,
  ignore?: string | Set<string>,
  fallback?: Vec2,
): Vec2 {
  if (pointInAnyLand(target.x, target.y, layout) && !pointOverlapsOtherObjects(target, layout, ignore)) {
    return target;
  }
  for (const r of PUSH_OUT_RADII) {
    for (const ang of PUSH_OUT_ANGLES) {
      const rx = target.x + Math.cos(ang) * r;
      const ry = target.y + Math.sin(ang) * r;
      const cand = snapCandidate(rx, ry, snap);
      if (pointInAnyLand(cand.x, cand.y, layout) && !pointOverlapsOtherObjects(cand, layout, ignore)) {
        return cand;
      }
      if (snap) {
        const fine = { x: Math.round(rx * 2) / 2, y: Math.round(ry * 2) / 2 };
        if (pointInAnyLand(fine.x, fine.y, layout) && !pointOverlapsOtherObjects(fine, layout, ignore)) {
          return fine;
        }
      }
    }
  }
  return fallback ?? target;
}

/**
 * Resolve a dropped gate position: if it overlaps another object or leaves land,
 * push it to the nearest non-overlapping spot inside land.
 */
export function findNearestValidGatePosition(
  gate: Pick<Gate, 'x' | 'y' | 'width' | 'rotation'>,
  layout: FestivalLayout,
  snap: boolean,
  ignore?: string | Set<string>,
  fallback?: Vec2,
): Vec2 {
  if (pointInAnyLand(gate.x, gate.y, layout) && !gateOverlapsObjects(gate, layout, ignore)) {
    return { x: gate.x, y: gate.y };
  }
  for (const r of PUSH_OUT_RADII) {
    for (const ang of PUSH_OUT_ANGLES) {
      const rx = gate.x + Math.cos(ang) * r;
      const ry = gate.y + Math.sin(ang) * r;
      const cand = snapCandidate(rx, ry, snap);
      if (
        pointInAnyLand(cand.x, cand.y, layout) &&
        !gateOverlapsObjects({ ...gate, x: cand.x, y: cand.y }, layout, ignore)
      ) {
        return cand;
      }
      if (snap) {
        const fine = { x: Math.round(rx * 2) / 2, y: Math.round(ry * 2) / 2 };
        if (
          pointInAnyLand(fine.x, fine.y, layout) &&
          !gateOverlapsObjects({ ...gate, x: fine.x, y: fine.y }, layout, ignore)
        ) {
          return fine;
        }
      }
    }
  }
  return fallback ?? { x: gate.x, y: gate.y };
}

/**
 * Find the largest stage rectangle centered at `(cx, cy)` (up to `defaultW × defaultH`)
 * that fits inside the land boundary without overlapping any existing objects.
 * Automatically shrinks proportionally or along one axis when the default size would overlap.
 */
export function fitStageAtCenter(
  cx: number,
  cy: number,
  defaultW: number,
  defaultH: number,
  layout: FestivalLayout,
  minSize = 4,
): { x: number; y: number; width: number; height: number; shrunk: boolean } | null {
  const trySize = (w: number, h: number) => {
    const rw = Math.round(w * 2) / 2;
    const rh = Math.round(h * 2) / 2;
    if (rw < minSize || rh < minSize) return null;
    const sx = Math.round((cx - rw / 2) * 2) / 2;
    const sy = Math.round((cy - rh / 2) * 2) / 2;
    return stageFitsInLand(sx, sy, rw, rh, 0, layout)
      ? { x: sx, y: sy, width: rw, height: rh }
      : null;
  };

  // 1. Try full default size first
  const full = trySize(defaultW, defaultH);
  if (full) {
    return { ...full, shrunk: false };
  }

  let best: { x: number; y: number; width: number; height: number } | null = null;
  const consider = (cand: { x: number; y: number; width: number; height: number } | null) => {
    if (!cand) return;
    if (!best || cand.width * cand.height > best.width * best.height) {
      best = cand;
    }
  };

  // 2. Try proportional shrink (preserving aspect ratio)
  const minScale = Math.max(minSize / defaultW, minSize / defaultH);
  for (let s = 0.95; s >= minScale - 1e-4; s -= 0.05) {
    const cand = trySize(Math.max(minSize, defaultW * s), Math.max(minSize, defaultH * s));
    if (cand) {
      consider(cand);
      break; // Largest proportional fit found
    }
  }

  // 3. Try shrinking width only (keeping defaultH)
  for (let w = defaultW - 1; w >= minSize; w -= 0.5) {
    const cand = trySize(w, defaultH);
    if (cand) {
      consider(cand);
      break;
    }
  }

  // 4. Try shrinking height only (keeping defaultW)
  for (let h = defaultH - 1; h >= minSize; h -= 0.5) {
    const cand = trySize(defaultW, h);
    if (cand) {
      consider(cand);
      break;
    }
  }

  // 5. Fallback: try minimum square if narrow pocket exists
  if (!best) {
    consider(trySize(minSize, minSize));
  }

  return best ? { ...(best as { x: number; y: number; width: number; height: number }), shrunk: true } : null;
}

/**
 * Find the largest gate width centered at `(cx, cy)` (up to `defaultWidth`)
 * that does not overlap any existing objects.
 */
export function fitGateAtPoint(
  cx: number,
  cy: number,
  defaultWidth: number,
  rotation: number,
  layout: FestivalLayout,
  minWidth = 2,
): { width: number; shrunk: boolean } | null {
  if (!gateOverlapsObjects({ x: cx, y: cy, width: defaultWidth, rotation }, layout)) {
    return { width: defaultWidth, shrunk: false };
  }
  for (let w = defaultWidth - 0.5; w >= minWidth; w -= 0.5) {
    if (!gateOverlapsObjects({ x: cx, y: cy, width: w, rotation }, layout)) {
      return { width: w, shrunk: true };
    }
  }
  return null;
}

export function layoutGroupValid(layout: FestivalLayout, movedIds: Set<string>): boolean {
  for (const s of layout.stages) {
    if (!movedIds.has(s.id)) continue;
    if (
      !stageFitsInLand(
        s.x,
        s.y,
        s.width,
        s.height,
        s.rotation ?? 0,
        layout,
        new Set([s.id]),
        s.custom_points,
      )
    ) {
      return false;
    }
  }
  for (const g of layout.guards) {
    if (!movedIds.has(g.id)) continue;
    if (!pointInAnyLand(g.x, g.y, layout)) return false;
    if (pointOverlapsOtherObjects(g, layout, g.id)) return false;
  }
  for (const a of layout.ad_spots) {
    if (!movedIds.has(a.id)) continue;
    if (!pointInAnyLand(a.x, a.y, layout)) return false;
    if (pointOverlapsOtherObjects(a, layout, a.id)) return false;
  }
  for (const gt of layout.gates) {
    if (!movedIds.has(gt.id)) continue;
    if (!pointInAnyLand(gt.x, gt.y, layout)) return false;
    if (gateOverlapsObjects(gt, layout, gt.id)) return false;
  }
  for (const f of layout.fences) {
    if (!movedIds.has(f.id)) continue;
    for (let i = 0; i < f.points.length; i++) {
      if (!pointInAnyLand(f.points[i].x, f.points[i].y, layout)) return false;
    }
    for (let i = 0; i < f.points.length - 1; i++) {
      const a = f.points[i];
      const b = f.points[i + 1];
      // Check against all stages
      for (const s of layout.stages) {
        const poly = stageShapePolygon(s);
        if (segmentOverlapsPolygon(a, b, poly)) return false;
      }
      // Check against other fences
      for (const other of layout.fences) {
        if (other.id === f.id) continue;
        for (let j = 0; j < other.points.length - 1; j++) {
          if (segmentsIntersectImproperly(a, b, other.points[j], other.points[j + 1])) {
            return false;
          }
        }
      }
    }
  }
  return true;
}

/**
 * Returns true if any edge of the specified fences (or all fences if `fenceIds` omitted)
 * overlaps a stage, guard, advertised spot, gate, or improperly crosses another fence edge.
 */
export function fenceEdgesOverlapObjects(
  layout: FestivalLayout,
  fenceIds?: Set<string>,
): boolean {
  const stagePolys = layout.stages.map((s) => stageShapePolygon(s));
  const gateSegs = layout.gates.map((g) => gateSegment(g));

  for (const f of layout.fences) {
    if (fenceIds && !fenceIds.has(f.id)) continue;
    for (let i = 0; i < f.points.length - 1; i++) {
      const a = f.points[i];
      const b = f.points[i + 1];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 0.05) continue;

      for (const poly of stagePolys) {
        if (segmentOverlapsPolygon(a, b, poly)) return true;
      }
      for (const g of layout.guards) {
        if (distToSegment(g, a, b) < 1.2) return true;
      }
      for (const ad of layout.ad_spots) {
        if (distToSegment(ad, a, b) < 1.5) return true;
      }
      for (const [g1, g2] of gateSegs) {
        if (segmentsIntersectImproperly(a, b, g1, g2)) return true;
      }
      // Check against all other fence segments (including non-adjacent segments of the same fence)
      for (const other of layout.fences) {
        for (let j = 0; j < other.points.length - 1; j++) {
          if (other.id === f.id && Math.abs(i - j) <= 1) continue;
          if (segmentsIntersectImproperly(a, b, other.points[j], other.points[j + 1])) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

/**
 * Simulates merging `nodes` to their average midpoint and returns false if the resulting
 * merged edges would go outside the land or overlap any stage, guard, ad spot, gate, or fence.
 */
export function canMergeFenceNodes(
  layout: FestivalLayout,
  nodes: { fenceId: string; vertexIdx: number }[],
): boolean {
  if (nodes.length < 2) return false;
  const coords: Vec2[] = [];
  for (const n of nodes) {
    const f = layout.fences.find((x) => x.id === n.fenceId);
    if (f && f.points[n.vertexIdx]) {
      coords.push(f.points[n.vertexIdx]);
    }
  }
  if (coords.length < 2) return false;
  const mid: Vec2 = {
    x: Math.round((coords.reduce((s, p) => s + p.x, 0) / coords.length) * 10) / 10,
    y: Math.round((coords.reduce((s, p) => s + p.y, 0) / coords.length) * 10) / 10,
  };
  if (!pointInAnyLand(mid.x, mid.y, layout)) return false;

  const next: FestivalLayout = JSON.parse(JSON.stringify(layout));
  const affectedIds = new Set(nodes.map((n) => n.fenceId));
  for (const n of nodes) {
    const f = next.fences.find((x) => x.id === n.fenceId);
    if (f && f.points[n.vertexIdx]) {
      f.points[n.vertexIdx] = { x: mid.x, y: mid.y };
    }
  }
  next.fences = next.fences
    .map((f) => {
      const deduped: Vec2[] = [];
      for (const p of f.points) {
        const prev = deduped[deduped.length - 1];
        if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.05) {
          deduped.push(p);
        }
      }
      return { ...f, points: deduped };
    })
    .filter((f) => f.points.length >= 2);

  return !fenceEdgesOverlapObjects(next, affectedIds);
}
