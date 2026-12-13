import { memo, useEffect, useRef, useState } from 'react';
import { Compass, Cross, HeartPulse, Save, Shield, Siren, Sparkles, Trash2 } from 'lucide-react';
import { simClient } from '../services/simClient';
import { defaultAttractionCapacity } from '../utils/attractions';
import { useFestivalStore } from '../store/useFestivalStore';
import type { FestivalLayout, Vec2 } from '../types/festival';
import {
  canMergeFenceNodes,
  findNearestValidGatePosition,
  findNearestValidPointPosition,
  findNearestValidStagePosition,
  fitGateAtPoint,
  fitStageAtCenter,
  gateOverlapsObjects,
  layoutGroupValid,
  pointOverlapsOtherObjects,
  stageFitsInLand,
  stageInsideLandOnly,
  stageShapePolygon,
} from '../utils/geometry';
import {
  type CadGuidesState,
  detectParallelRotation,
  detectParallelSegment,
  detectVertexSymmetry,
  getStageWorldPolygon,
} from '../utils/cadGuides';

interface ViewTransform {
  offsetX: number;
  offsetY: number;
  scale: number; // pixels per meter
}

// Precomputed 256-entry RGBA thermal LUT (raw = density * 32.0) — sensitive ramp reaching vivid red earlier
const HEATMAP_RGBA_LUT = (() => {
  const lut = new Uint8ClampedArray(256 * 4);
  for (let raw = 1; raw < 256; raw++) {
    const d = raw / 32.0; // people / m^2
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    if (d < 0.35) {
      const t = d / 0.35;
      r = Math.round(14 + t * 20);
      g = Math.round(115 + t * 96);
      b = Math.round(215 + t * 23);
      a = Math.round(45 + t * 95);
    } else if (d < 0.85) {
      const t = (d - 0.35) / 0.5;
      r = Math.round(34 + t * 18);
      g = Math.round(211 + t * 15);
      b = Math.round(238 - t * 110);
      a = Math.round(140 + t * 42);
    } else if (d < 1.45) {
      const t = (d - 0.85) / 0.6;
      r = Math.round(52 + t * 198);
      g = Math.round(226 - t * 22);
      b = Math.round(128 - t * 107);
      a = Math.round(182 + t * 28);
    } else if (d < 2.15) {
      const t = (d - 1.45) / 0.7;
      r = Math.round(250 - t * 5);
      g = Math.round(204 - t * 124);
      b = Math.round(21 - t * 11);
      a = Math.round(210 + t * 24);
    } else {
      const t = Math.min(1, (d - 2.15) / 0.85);
      r = Math.round(245 - t * 15);
      g = Math.round(80 - t * 68);
      b = Math.round(10 + t * 14);
      a = Math.round(234 + t * 21);
    }
    const idx = raw * 4;
    lut[idx] = r;
    lut[idx + 1] = g;
    lut[idx + 2] = b;
    lut[idx + 3] = a;
  }
  return lut;
})();

function uid(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 7)}`;
}

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq));
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}

function hitTestFenceEdge(
  layout: FestivalLayout,
  pt: Vec2,
  tol: number,
): { fenceId: string; edgeIndex: number } | null {
  for (let i = layout.fences.length - 1; i >= 0; i--) {
    const f = layout.fences[i];
    for (let j = 0; j < f.points.length - 1; j++) {
      if (distToSegment(pt, f.points[j], f.points[j + 1]) <= tol) {
        return { fenceId: f.id, edgeIndex: j };
      }
    }
  }
  return null;
}

function getLandPolys(layout: FestivalLayout): { id: string; name: string; points: Vec2[] }[] {
  if (layout.lands && layout.lands.length > 0) {
    return layout.lands.filter((l) => l.points.length >= 3);
  }
  if (layout.site_boundary && layout.site_boundary.length >= 3) {
    return [{ id: '__site_boundary__', name: 'Land 1', points: layout.site_boundary }];
  }
  return [];
}

function hitTestLandParcel(layout: FestivalLayout, pt: Vec2, tol: number): string | null {
  const lands = getLandPolys(layout);
  for (let li = lands.length - 1; li >= 0; li--) {
    const poly = lands[li].points;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      if (distToSegment(pt, a, b) <= tol) return lands[li].id;
    }
  }
  return null;
}

function traceRoundedPolygon(
  ctx: CanvasRenderingContext2D,
  pts: Vec2[],
  radiiPx: number[],
) {
  const n = pts.length;
  if (n < 3) return;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const curr = pts[i];
    const next = pts[(i + 1) % n];
    const r = Math.max(0, radiiPx[i] ?? 0);

    const d1 = Math.hypot(prev.x - curr.x, prev.y - curr.y);
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y);
    const maxR = Math.min(d1, d2) * 0.45;
    const effR = Math.min(r, maxR);

    if (effR < 0.5) {
      if (i === 0) ctx.moveTo(curr.x, curr.y);
      else ctx.lineTo(curr.x, curr.y);
    } else {
      const startX = curr.x + ((prev.x - curr.x) / d1) * effR;
      const startY = curr.y + ((prev.y - curr.y) / d1) * effR;
      if (i === 0) ctx.moveTo(startX, startY);
      else ctx.lineTo(startX, startY);
      ctx.arcTo(curr.x, curr.y, next.x, next.y, effR);
    }
  }
  ctx.closePath();
}

function traceStagePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  shape: 'rect' | 'rounded' | 'arc' | 'octagon',
  cornerRadiusPx: number,
  cornerRadiiPx?: number[],
  customPtsPx?: Vec2[],
) {
  if (customPtsPx && customPtsPx.length >= 3) {
    const radii = customPtsPx.map((_, i) => cornerRadiiPx?.[i] ?? cornerRadiusPx);
    traceRoundedPolygon(ctx, customPtsPx, radii);
    return;
  }

  ctx.beginPath();
  if (shape === 'octagon') {
    const cx = Math.min(w, h) * 0.28;
    ctx.moveTo(x + cx, y);
    ctx.lineTo(x + w - cx, y);
    ctx.lineTo(x + w, y + cx);
    ctx.lineTo(x + w, y + h - cx);
    ctx.lineTo(x + w - cx, y + h);
    ctx.lineTo(x + cx, y + h);
    ctx.lineTo(x, y + h - cx);
    ctx.lineTo(x, y + cx);
    ctx.closePath();
  } else if (shape === 'arc') {
    const arch = Math.min(w * 0.45, h * 0.45);
    ctx.moveTo(x + w, y);
    ctx.lineTo(x + arch, y);
    ctx.quadraticCurveTo(x - arch * 0.55, y + h / 2, x + arch, y + h);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
  } else if (cornerRadiiPx && cornerRadiiPx.length >= 4 && cornerRadiiPx.some((r) => r > 0.5)) {
    const maxR = Math.min(w / 2, h / 2);
    const radii = cornerRadiiPx.slice(0, 4).map((r) => Math.max(0, Math.min(r, maxR)));
    ctx.roundRect(x, y, w, h, radii);
  } else if (cornerRadiusPx > 0.5) {
    const r = Math.min(cornerRadiusPx, w / 2, h / 2);
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.rect(x, y, w, h);
  }
}

function drawFittedBoxLabels(
  ctx: CanvasRenderingContext2D,
  title: string,
  subtitle: string,
  boxW: number,
  boxH: number,
  titleColor: string,
  subColor: string,
) {
  const padX = Math.max(6, boxW * 0.1);
  const maxW = boxW - padX * 2;
  const maxH = boxH - 8;
  if (maxW < 12 || maxH < 10) return;

  const fitText = (text: string, maxFont: number, minFont: number, weight: string) => {
    let size = maxFont;
    ctx.font = `${weight} ${size}px ui-monospace, SFMono-Regular, monospace`;
    const measured = ctx.measureText(text).width;
    if (measured > maxW && measured > 0) {
      size = Math.max(minFont, (size * maxW) / measured);
      ctx.font = `${weight} ${size.toFixed(1)}px ui-monospace, SFMono-Regular, monospace`;
    }
    let out = text;
    while (out.length > 1 && ctx.measureText(out).width > maxW) {
      out = out.slice(0, -1);
    }
    if (out.length < text.length && out.length > 1) {
      out = `${out.slice(0, -1)}…`;
    }
    return { text: out, size };
  };

  const showSubtitle = maxH >= 24;
  const maxTitleFont = Math.min(13, Math.max(7, showSubtitle ? maxH * 0.32 : maxH * 0.55));
  const titleFit = fitText(title, maxTitleFont, 6.5, '600');

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  if (showSubtitle) {
    const subFit = fitText(subtitle, Math.min(10, titleFit.size * 0.85), 6, '500');
    const gap = Math.max(2, titleFit.size * 0.25);
    const totalH = titleFit.size + subFit.size + gap;
    const titleY = -totalH / 2 + titleFit.size / 2;
    const subY = totalH / 2 - subFit.size / 2;

    ctx.font = `600 ${titleFit.size.toFixed(1)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillStyle = titleColor;
    ctx.fillText(titleFit.text, 0, titleY);

    ctx.font = `500 ${subFit.size.toFixed(1)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillStyle = subColor;
    ctx.fillText(subFit.text, 0, subY);
  } else {
    ctx.font = `600 ${titleFit.size.toFixed(1)}px ui-monospace, SFMono-Regular, monospace`;
    ctx.fillStyle = titleColor;
    ctx.fillText(titleFit.text, 0, 0);
  }

  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}

function cross2d(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

function pointsClose(a: Vec2, b: Vec2, eps = 0.05): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= eps;
}

/**
 * Returns true if segment AB crosses or overlaps segment CD.
 * Cleanly touching at a shared endpoint (e.g. connecting two fences) is allowed.
 */
function segmentsIntersectImproperly(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const sharedEndpoint =
    pointsClose(a, c) || pointsClose(a, d) || pointsClose(b, c) || pointsClose(b, d);

  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;
  const rxs = cross2d(rX, rY, sX, sY);
  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  const qpxr = cross2d(qpx, qpy, rX, rY);

  // Collinear case: check if overlapping beyond a single shared endpoint
  if (Math.abs(rxs) < 1e-6 && Math.abs(qpxr) < 1e-6) {
    const rr = rX * rX + rY * rY;
    if (rr < 1e-6) return false;
    const t0 = (qpx * rX + qpy * rY) / rr;
    const t1 = ((d.x - a.x) * rX + (d.y - a.y) * rY) / rr;
    const lo = Math.min(t0, t1);
    const hi = Math.max(t0, t1);
    return hi > 0.02 && lo < 0.98;
  }

  if (Math.abs(rxs) < 1e-6) return false; // Parallel non-intersecting
  if (sharedEndpoint) return false; // Clean corner junction

  const t = cross2d(qpx, qpy, sX, sY) / rxs;
  const u = qpxr / rxs;
  // Block both true crossings AND landing directly on/crossing through the interior of another edge
  return t >= -1e-4 && t <= 1.0001 && u >= -1e-4 && u <= 1.0001;
}

function pointHitsAnyObstacle(pt: Vec2, layout: FestivalLayout): boolean {
  for (const s of layout.stages) {
    const cx = s.x + s.width / 2;
    const cy = s.y + s.height / 2;
    const local = rotatePoint(pt.x, pt.y, cx, cy, -(s.rotation ?? 0));
    if (
      local.x >= s.x - 0.5 &&
      local.x <= s.x + s.width + 0.5 &&
      local.y >= s.y - 0.5 &&
      local.y <= s.y + s.height + 0.5
    ) {
      return true;
    }
  }
  for (const g of layout.guards) {
    if (Math.hypot(pt.x - g.x, pt.y - g.y) <= 1.6) return true;
  }
  for (const a of layout.ad_spots) {
    if (Math.hypot(pt.x - a.x, pt.y - a.y) <= 2.0) return true;
  }
  for (const g of layout.gates) {
    // Allow fences to connect to gate end posts; only block landing directly in the center opening
    if (Math.hypot(pt.x - g.x, pt.y - g.y) <= 1.0) return true;
  }
  return false;
}

function segmentHitsAnyObject(a: Vec2, b: Vec2, layout: FestivalLayout): boolean {
  // Check rotated stage boxes
  for (const s of layout.stages) {
    const cx = s.x + s.width / 2;
    const cy = s.y + s.height / 2;
    const rot = s.rotation ?? 0;
    const c1 = rotatePoint(s.x, s.y, cx, cy, rot);
    const c2 = rotatePoint(s.x + s.width, s.y, cx, cy, rot);
    const c3 = rotatePoint(s.x + s.width, s.y + s.height, cx, cy, rot);
    const c4 = rotatePoint(s.x, s.y + s.height, cx, cy, rot);
    const box = [c1, c2, c3, c4];
    if (
      pointInPolygon(a.x, a.y, box) ||
      pointInPolygon(b.x, b.y, box) ||
      pointInPolygon((a.x + b.x) * 0.5, (a.y + b.y) * 0.5, box)
    ) {
      return true;
    }
    for (let i = 0; i < 4; i++) {
      if (segmentsIntersectImproperly(a, b, box[i], box[(i + 1) % 4])) {
        return true;
      }
    }
  }
  // Check Guards, Ad Spots, and Gates
  for (const g of layout.guards) {
    if (distToSegment({ x: g.x, y: g.y }, a, b) <= 1.6) return true;
  }
  for (const ad of layout.ad_spots) {
    if (distToSegment({ x: ad.x, y: ad.y }, a, b) <= 2.0) return true;
  }
  for (const gt of layout.gates) {
    // Allow fences to connect cleanly to gate end posts without cutting across the central doorway
    if (distToSegment({ x: gt.x, y: gt.y }, a, b) <= 1.0) return true;
  }
  return false;
}

function segmentCrossesAnyFence(
  a: Vec2,
  b: Vec2,
  layout: FestivalLayout,
  draftPts: Vec2[],
  ignoreFenceId?: string,
): boolean {
  if (segmentHitsAnyObject(a, b, layout)) {
    return true;
  }
  for (const f of layout.fences) {
    if (ignoreFenceId && f.id === ignoreFenceId) continue;
    for (let i = 0; i < f.points.length - 1; i++) {
      if (segmentsIntersectImproperly(a, b, f.points[i], f.points[i + 1])) {
        return true;
      }
    }
  }
  // Check ALL earlier segments in the active draft (including the immediately preceding one to block 180° fold-back!)
  for (let i = 0; i < draftPts.length - 1; i++) {
    if (segmentsIntersectImproperly(a, b, draftPts[i], draftPts[i + 1])) {
      return true;
    }
  }
  // Also block fence segments that strictly cross outside the land boundaries
  const lands = getLandPolys(layout);
  if (lands.length > 0) {
    for (const land of lands) {
      const poly = land.points;
      for (let i = 0; i < poly.length; i++) {
        const c = poly[i];
        const d = poly[(i + 1) % poly.length];
        const rX = b.x - a.x;
        const rY = b.y - a.y;
        const sX = d.x - c.x;
        const sY = d.y - c.y;
        const rxs = cross2d(rX, rY, sX, sY);
        if (Math.abs(rxs) > 1e-6) {
          const qpx = c.x - a.x;
          const qpy = c.y - a.y;
          const t = cross2d(qpx, qpy, sX, sY) / rxs;
          const u = cross2d(qpx, qpy, rX, rY) / rxs;
          if (t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99) {
            return true;
          }
        }
      }
    }
    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    if (!pointInOrOnAnyLand(midX, midY, layout)) {
      return true;
    }
  }
  return false;
}

function pointInOrOnPolygon(x: number, y: number, poly: Vec2[]): boolean {
  if (pointInPolygon(x, y, poly)) return true;
  const pt = { x, y };
  for (let i = 0; i < poly.length; i++) {
    if (distToSegment(pt, poly[i], poly[(i + 1) % poly.length]) <= 0.2) {
      return true;
    }
  }
  return false;
}

function pointInAnyLand(x: number, y: number, layout: FestivalLayout): boolean {
  const lands = getLandPolys(layout);
  if (lands.length === 0) return true;
  return lands.some((l) => pointInPolygon(x, y, l.points));
}

function pointInOrOnAnyLand(x: number, y: number, layout: FestivalLayout): boolean {
  const lands = getLandPolys(layout);
  if (lands.length === 0) return true;
  return lands.some((l) => pointInOrOnPolygon(x, y, l.points));
}

function pointInPolygon(x: number, y: number, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function closestPointOnSegmentVec(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-6) return { x: a.x, y: a.y };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq));
  return { x: a.x + abx * t, y: a.y + aby * t };
}

function clampPointToLand(pt: Vec2, layout: FestivalLayout): Vec2 {
  const lands = getLandPolys(layout);
  if (lands.length === 0) return pt;
  if (lands.some((l) => pointInPolygon(pt.x, pt.y, l.points))) return pt;

  let best = lands[0].points[0];
  let bestD = Infinity;
  for (const land of lands) {
    const poly = land.points;
    for (let i = 0; i < poly.length; i++) {
      const c = closestPointOnSegmentVec(pt, poly[i], poly[(i + 1) % poly.length]);
      const d = Math.hypot(pt.x - c.x, pt.y - c.y);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
  }
  return best;
}

// Stage/object overlap & land-fit helpers imported from ../utils/geometry

function clampStagePositionToLand(
  curX: number,
  curY: number,
  targetX: number,
  targetY: number,
  w: number,
  h: number,
  rot: number,
  layout: FestivalLayout,
  snap: boolean,
  customPoints?: Vec2[],
): Vec2 {
  if (stageInsideLandOnly(targetX, targetY, w, h, rot, layout, customPoints)) {
    return { x: targetX, y: targetY };
  }

  // Binary search from a valid origin toward a target point to find the furthest in-land position
  // (object-vs-object collisions are intentionally deferred until mouse release)
  const searchMax = (fromX: number, fromY: number, toX: number, toY: number): Vec2 => {
    if (!stageInsideLandOnly(fromX, fromY, w, h, rot, layout, customPoints)) {
      return { x: fromX, y: fromY };
    }
    let lo = 0;
    let hi = 1;
    let bestX = fromX;
    let bestY = fromY;
    for (let iter = 0; iter < 10; iter++) {
      const mid = (lo + hi) * 0.5;
      const mx = fromX + (toX - fromX) * mid;
      const my = fromY + (toY - fromY) * mid;
      if (stageInsideLandOnly(mx, my, w, h, rot, layout, customPoints)) {
        lo = mid;
        bestX = mx;
        bestY = my;
      } else {
        hi = mid;
      }
    }
    if (snap) {
      const rx = Math.round(bestX);
      const ry = Math.round(bestY);
      if (stageInsideLandOnly(rx, ry, w, h, rot, layout, customPoints)) {
        return { x: rx, y: ry };
      }
    }
    return { x: Math.round(bestX * 10) / 10, y: Math.round(bestY * 10) / 10 };
  };

  // First push as far as possible along the direct drag vector, then slide along X and Y axes
  let best = searchMax(curX, curY, targetX, targetY);
  best = searchMax(best.x, best.y, targetX, best.y);
  best = searchMax(best.x, best.y, best.x, targetY);
  return best;
}

function rotatePoint(x: number, y: number, cx: number, cy: number, angle: number): Vec2 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = x - cx;
  const dy = y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

function hitTestZone(layout: FestivalLayout, pt: Vec2, edgeTol: number): string | null {
  const zones = layout.zones ?? [];
  for (let i = zones.length - 1; i >= 0; i--) {
    const z = zones[i];
    if (z.points.length < 3) continue;
    for (let j = 0; j < z.points.length; j++) {
      if (distToSegment(pt, z.points[j], z.points[(j + 1) % z.points.length]) <= edgeTol) {
        return z.id;
      }
    }
  }
  let bestId: string | null = null;
  let bestArea = Infinity;
  for (const z of zones) {
    if (z.points.length >= 3 && pointInPolygon(pt.x, pt.y, z.points)) {
      const a = polygonArea(z.points);
      if (a < bestArea) {
        bestArea = a;
        bestId = z.id;
      }
    }
  }
  return bestId;
}

interface ZoneAnchorSnap {
  point: Vec2;
  snapped: boolean;
  targetKind: 'land' | 'zone' | null;
  targetId: string | null;
  edgeIdx: number;
  t: number;
}

interface PendingZoneCut {
  sideA: Vec2[];
  sideB: Vec2[];
  replaceZoneId: string | null;
  useA: boolean;
  useB: boolean;
  nameA: string;
  nameB: string;
  colorA: string;
  colorB: string;
}

const ZONE_SWATCHES = ['#38bdf8', '#a855f7', '#10b981', '#f59e0b', '#f43f5e', '#06b6d4', '#eab308', '#ec4899'];

function projectPointOnSeg(pt: Vec2, a: Vec2, b: Vec2): { point: Vec2; dist: number; t: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return { point: { x: a.x, y: a.y }, dist: Math.hypot(pt.x - a.x, pt.y - a.y), t: 0 };
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
  const px = a.x + dx * t;
  const py = a.y + dy * t;
  return { point: { x: px, y: py }, dist: Math.hypot(pt.x - px, pt.y - py), t };
}

function locateOnPolygonPerimeter(
  pt: Vec2,
  poly: Vec2[],
  tol: number,
): { point: Vec2; edgeIdx: number; t: number; dist: number } | null {
  let best: { point: Vec2; edgeIdx: number; t: number; dist: number } | null = null;
  for (let i = 0; i < poly.length; i++) {
    const v = poly[i];
    const dv = Math.hypot(pt.x - v.x, pt.y - v.y);
    if (dv <= tol && (!best || dv < best.dist)) {
      best = { point: { x: v.x, y: v.y }, edgeIdx: i, t: 0, dist: dv };
    }
  }
  if (best) return best;
  for (let i = 0; i < poly.length; i++) {
    const proj = projectPointOnSeg(pt, poly[i], poly[(i + 1) % poly.length]);
    if (proj.dist <= tol && (!best || proj.dist < best.dist)) {
      best = { point: proj.point, edgeIdx: i, t: proj.t, dist: proj.dist };
    }
  }
  return best;
}

function snapToZoneAnchor(pt: Vec2, layout: FestivalLayout, tol: number): ZoneAnchorSnap {
  const lands = getLandPolys(layout);
  const zones = layout.zones ?? [];
  let best: ZoneAnchorSnap = {
    point: pt,
    snapped: false,
    targetKind: null,
    targetId: null,
    edgeIdx: -1,
    t: 0,
  };
  let bestDist = tol;

  // 1. Existing zone nodes (slightly preferred so you can subdivide existing zones cleanly)
  for (const z of zones) {
    for (let i = 0; i < z.points.length; i++) {
      const v = z.points[i];
      const d = Math.hypot(pt.x - v.x, pt.y - v.y);
      if (d <= bestDist) {
        bestDist = d;
        best = { point: { x: v.x, y: v.y }, snapped: true, targetKind: 'zone', targetId: z.id, edgeIdx: i, t: 0 };
      }
    }
  }
  // 2. Land boundary nodes
  for (const land of lands) {
    for (let i = 0; i < land.points.length; i++) {
      const v = land.points[i];
      const d = Math.hypot(pt.x - v.x, pt.y - v.y);
      if (d < bestDist) {
        bestDist = d;
        best = { point: { x: v.x, y: v.y }, snapped: true, targetKind: 'land', targetId: land.id, edgeIdx: i, t: 0 };
      }
    }
  }
  if (best.snapped) return best;

  // 3. Existing zone edges
  for (const z of zones) {
    const poly = z.points;
    for (let i = 0; i < poly.length; i++) {
      const proj = projectPointOnSeg(pt, poly[i], poly[(i + 1) % poly.length]);
      if (proj.dist <= bestDist) {
        bestDist = proj.dist;
        best = { point: proj.point, snapped: true, targetKind: 'zone', targetId: z.id, edgeIdx: i, t: proj.t };
      }
    }
  }
  // 4. Land boundary edges
  for (const land of lands) {
    const poly = land.points;
    for (let i = 0; i < poly.length; i++) {
      const proj = projectPointOnSeg(pt, poly[i], poly[(i + 1) % poly.length]);
      if (proj.dist < bestDist) {
        bestDist = proj.dist;
        best = { point: proj.point, snapped: true, targetKind: 'land', targetId: land.id, edgeIdx: i, t: proj.t };
      }
    }
  }
  return best;
}

function splitPolygonByCut(
  poly: Vec2[],
  draft: Vec2[],
  startLoc: { point: Vec2; edgeIdx: number; t: number },
  endLoc: { point: Vec2; edgeIdx: number; t: number },
): { sideA: Vec2[]; sideB: Vec2[] } | null {
  const n = poly.length;
  if (n < 3) return null;

  const trace = (dir: 1 | -1): Vec2[] => {
    const pts: Vec2[] = [startLoc.point, ...draft.slice(1), endLoc.point];
    if (startLoc.edgeIdx === endLoc.edgeIdx) {
      const forwardSameEdge = dir === 1 ? endLoc.t <= startLoc.t : endLoc.t >= startLoc.t;
      if (forwardSameEdge) return pts;
    }
    let idx = dir === 1 ? (endLoc.edgeIdx + 1) % n : endLoc.edgeIdx;
    const stopIdx = dir === 1 ? (startLoc.edgeIdx + 1) % n : startLoc.edgeIdx;
    let guard = 0;
    while (idx !== stopIdx && guard < n + 1) {
      pts.push({ x: poly[idx].x, y: poly[idx].y });
      idx = (idx + dir + n) % n;
      guard++;
    }
    return pts;
  };

  const dedupe = (arr: Vec2[]) => {
    const out: Vec2[] = [];
    for (const p of arr) {
      const prev = out[out.length - 1];
      if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.2) out.push(p);
    }
    if (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <= 0.2) {
      out.pop();
    }
    return out;
  };

  const sideA = dedupe(trace(1));
  const sideB = dedupe(trace(-1));
  if (sideA.length < 3 || sideB.length < 3) return null;
  if (polygonArea(sideA) < 1.0 || polygonArea(sideB) < 1.0) return null;
  return { sideA, sideB };
}

function segmentsStrictlyCross(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;
  const rxs = cross2d(rX, rY, sX, sY);
  if (Math.abs(rxs) < 1e-6) return false;
  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  const t = cross2d(qpx, qpy, sX, sY) / rxs;
  const u = cross2d(qpx, qpy, rX, rY) / rxs;
  return t > 0.005 && t < 0.995 && u > 0.005 && u < 0.995;
}

function pointStrictlyInsidePolygon(pt: Vec2, poly: Vec2[], edgeMargin = 0.25): boolean {
  if (poly.length < 3 || !pointInPolygon(pt.x, pt.y, poly)) return false;
  for (let i = 0; i < poly.length; i++) {
    if (distToSegment(pt, poly[i], poly[(i + 1) % poly.length]) <= edgeMargin) {
      return false;
    }
  }
  return true;
}

function segmentCrossesAnyZone(
  a: Vec2,
  b: Vec2,
  layout: FestivalLayout,
  draftPts: Vec2[],
  excludeZoneId?: string | null,
): boolean {
  // 1. Prevent self-intersection with earlier segments of the active draft
  for (let i = 0; i + 1 < draftPts.length; i++) {
    if (segmentsStrictlyCross(a, b, draftPts[i], draftPts[i + 1])) return true;
  }
  // 2. Prevent crossing any existing zone's edges
  for (const z of layout.zones ?? []) {
    if (excludeZoneId && z.id === excludeZoneId) continue;
    const poly = z.points;
    if (poly.length < 3) continue;
    for (let i = 0; i < poly.length; i++) {
      if (segmentsStrictlyCross(a, b, poly[i], poly[(i + 1) % poly.length])) return true;
    }
  }
  // 3. Prevent cutting outside/across land boundary edges
  for (const land of getLandPolys(layout)) {
    const poly = land.points;
    for (let i = 0; i < poly.length; i++) {
      if (segmentsStrictlyCross(a, b, poly[i], poly[(i + 1) % poly.length])) return true;
    }
  }
  return false;
}

function zonePolygonIntersectsExisting(
  poly: Vec2[],
  layout: FestivalLayout,
  excludeZoneId?: string | null,
): boolean {
  const n = poly.length;
  if (n < 3) return true;
  // 1. Self-intersection check
  for (let i = 0; i < n; i++) {
    const a1 = poly[i];
    const a2 = poly[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsStrictlyCross(a1, a2, poly[j], poly[(j + 1) % n])) return true;
    }
  }
  // 2. Check against every other existing zone (shared boundary edges are OK; interior overlap is NOT)
  for (const z of layout.zones ?? []) {
    if (excludeZoneId && z.id === excludeZoneId) continue;
    const other = z.points;
    if (other.length < 3) continue;
    for (let i = 0; i < n; i++) {
      const a1 = poly[i];
      const a2 = poly[(i + 1) % n];
      for (let j = 0; j < other.length; j++) {
        if (segmentsStrictlyCross(a1, a2, other[j], other[(j + 1) % other.length])) {
          return true;
        }
      }
      // Check midpoint of edge a1-a2 strictly inside other zone
      const mid = { x: (a1.x + a2.x) * 0.5, y: (a1.y + a2.y) * 0.5 };
      if (pointStrictlyInsidePolygon(mid, other)) return true;
    }
    // Check centroid & vertices strictly inside each other
    if (pointStrictlyInsidePolygon(polygonCentroid(poly), other)) return true;
    if (pointStrictlyInsidePolygon(polygonCentroid(other), poly)) return true;
    for (const v of poly) {
      if (pointStrictlyInsidePolygon(v, other)) return true;
    }
    for (const v of other) {
      if (pointStrictlyInsidePolygon(v, poly)) return true;
    }
  }
  return false;
}

function buildBothCutSides(
  draft: Vec2[],
  endPt: Vec2,
  layout: FestivalLayout,
  tol: number,
): { sideA: Vec2[]; sideB: Vec2[]; replaceZoneId: string | null } | null {
  if (draft.length < 1) return null;
  const startPt = draft[0];
  if (Math.hypot(endPt.x - startPt.x, endPt.y - startPt.y) <= 1.0) return null;

  // 1. Prefer cutting an existing zone whose perimeter contains both startPt & endPt (smallest zone first)
  const zonesSorted = [...(layout.zones ?? [])]
    .filter((z) => z.points.length >= 3)
    .sort((a, b) => polygonArea(a.points) - polygonArea(b.points));

  for (const z of zonesSorted) {
    const sLoc = locateOnPolygonPerimeter(startPt, z.points, tol);
    const eLoc = locateOnPolygonPerimeter(endPt, z.points, tol);
    if (sLoc && eLoc) {
      const cut = splitPolygonByCut(z.points, draft, sLoc, eLoc);
      if (cut) return { ...cut, replaceZoneId: z.id };
    }
  }

  // 2. Otherwise cut a land boundary parcel whose perimeter contains both startPt & endPt
  for (const land of getLandPolys(layout)) {
    const sLoc = locateOnPolygonPerimeter(startPt, land.points, tol);
    const eLoc = locateOnPolygonPerimeter(endPt, land.points, tol);
    if (sLoc && eLoc) {
      const cut = splitPolygonByCut(land.points, draft, sLoc, eLoc);
      if (cut) return { ...cut, replaceZoneId: null };
    }
  }
  return null;
}

function polygonArea(pts: Vec2[]): number {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function polygonCentroid(pts: Vec2[]): Vec2 {
  if (pts.length === 0) return { x: 0, y: 0 };
  let sx = 0;
  let sy = 0;
  for (const p of pts) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / pts.length, y: sy / pts.length };
}

function hitTest(layout: FestivalLayout, pt: Vec2, edgeTol: number): string | null {
  for (let i = layout.guards.length - 1; i >= 0; i--) {
    const g = layout.guards[i];
    if (Math.hypot(pt.x - g.x, pt.y - g.y) <= 2.4) return g.id;
  }
  for (let i = layout.ad_spots.length - 1; i >= 0; i--) {
    const a = layout.ad_spots[i];
    if (Math.hypot(pt.x - a.x, pt.y - a.y) <= 3.2) return a.id;
  }
  for (let i = layout.gates.length - 1; i >= 0; i--) {
    const g = layout.gates[i];
    if (Math.hypot(pt.x - g.x, pt.y - g.y) <= Math.max(3.0, g.width * 0.5)) return g.id;
  }
  for (let i = layout.stages.length - 1; i >= 0; i--) {
    const s = layout.stages[i];
    if (pointInPolygon(pt.x, pt.y, stageShapePolygon(s))) {
      return s.id;
    }
  }
  const edgeHit = hitTestFenceEdge(layout, pt, edgeTol);
  if (edgeHit) return edgeHit.fenceId;
  const landHit = hitTestLandParcel(layout, pt, edgeTol);
  if (landHit) return landHit;
  for (const r of layout.roads ?? []) {
    for (let i = 0; i < r.points.length - 1; i++) {
      const halfW = Math.max(edgeTol, (r.edge_widths?.[i] ?? r.width ?? 6) * 0.5);
      if (distToSegment(pt, r.points[i], r.points[i + 1]) <= halfW) return r.id;
    }
  }
  const zoneHit = hitTestZone(layout, pt, edgeTol);
  if (zoneHit) return zoneHit;
  return null;
}

function hexToRgba(hex: string | undefined, alpha: number, fallback = '249, 115, 22'): string {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return `rgba(${fallback}, ${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function findEndpointSnap(layout: FestivalLayout, pt: Vec2, tol: number): Vec2 | null {
  let best: Vec2 | null = null;
  let bestD = tol;
  for (const f of layout.fences) {
    for (const v of f.points) {
      const d = Math.hypot(pt.x - v.x, pt.y - v.y);
      if (d < bestD) {
        bestD = d;
        best = { x: v.x, y: v.y };
      }
    }
  }
  // Also snap to both end posts of Queue & VIP Queue gates so fences connect seamlessly!
  for (const g of layout.gates) {
    if (g.kind === 'exit' || g.kind === 'spawn' || g.kind === 'parking') continue;
    const halfW = g.width / 2;
    const rot = g.rotation ?? 0;
    const dx = -Math.sin(rot) * halfW;
    const dy = Math.cos(rot) * halfW;
    const endA = { x: g.x - dx, y: g.y - dy };
    const endB = { x: g.x + dx, y: g.y + dy };
    for (const ep of [endA, endB]) {
      const d = Math.hypot(pt.x - ep.x, pt.y - ep.y);
      if (d < bestD) {
        bestD = d;
        best = { x: ep.x, y: ep.y };
      }
    }
  }
  return best;
}

function findOpenFenceEndpoint(
  layout: FestivalLayout,
  pt: Vec2,
  tol: number,
): { fenceId: string; end: 'start' | 'end'; point: Vec2; oppositePoint: Vec2 } | null {
  let best: { fenceId: string; end: 'start' | 'end'; point: Vec2; oppositePoint: Vec2 } | null = null;
  let bestD = tol;
  for (const f of layout.fences) {
    if (f.points.length < 2) continue;
    const first = f.points[0];
    const last = f.points[f.points.length - 1];
    // Skip already-closed fence loops
    if (f.points.length >= 3 && pointsClose(first, last, 0.25)) continue;

    const dStart = Math.hypot(pt.x - first.x, pt.y - first.y);
    if (dStart < bestD) {
      bestD = dStart;
      best = { fenceId: f.id, end: 'start', point: { ...first }, oppositePoint: { ...last } };
    }
    const dEnd = Math.hypot(pt.x - last.x, pt.y - last.y);
    if (dEnd < bestD) {
      bestD = dEnd;
      best = { fenceId: f.id, end: 'end', point: { ...last }, oppositePoint: { ...first } };
    }
  }
  return best;
}

function applyOrtho(prev: Vec2, pt: Vec2): Vec2 {
  if (Math.abs(pt.x - prev.x) >= Math.abs(pt.y - prev.y)) {
    return { x: pt.x, y: prev.y };
  }
  return { x: prev.x, y: pt.y };
}

export const BlueprintCanvas = memo(function BlueprintCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const viewRef = useRef<ViewTransform>({ offsetX: 48, offsetY: 680, scale: 8 });
  const isPanningRef = useRef(false);
  const spaceHeldRef = useRef(false);
  const panStartRef = useRef<{ x: number; y: number; ox: number; oy: number }>({
    x: 0,
    y: 0,
    ox: 0,
    oy: 0,
  });

  const draggingEntityRef = useRef<{
    id: string;
    dx: number;
    dy: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const selectedNodesRef = useRef<
    { kind: 'fence' | 'land' | 'stage'; entityId: string; vertexIdx: number }[]
  >([]);
  const draggingSelectedNodesRef = useRef<{
    startPt: Vec2;
    origLayout: FestivalLayout;
  } | null>(null);
  const draggingAxisRef = useRef<{
    axis: 'x' | 'y';
    ids: Set<string>;
    startPt: Vec2;
    origLayout: FestivalLayout;
  } | null>(null);
  const resizingStageRef = useRef<{
    id: string;
    corner: 'nw' | 'ne' | 'sw' | 'se';
    origX: number;
    origY: number;
    origW: number;
    origH: number;
    origRot: number;
  } | null>(null);
  const draggingStageVertexRef = useRef<{ stageId: string; vertexIdx: number } | null>(null);
  const resizingRadiusRef = useRef<{ kind: 'guard' | 'ad'; id: string } | null>(null);
  const rotatingEntityRef = useRef<{ kind: 'stage' | 'gate' | 'ad'; id: string } | null>(null);
  const rotatingGroupRef = useRef<{
    ids: Set<string>;
    pivot: Vec2;
    startAngle: number;
    currentDelta: number;
    origLayout: FestivalLayout;
  } | null>(null);
  const aimingGuardRef = useRef<string | null>(null);
  const resizingGateRef = useRef<string | null>(null);
  const draggingGroupRef = useRef<{
    ids: Set<string>;
    startPt: Vec2;
    origLayout: FestivalLayout;
  } | null>(null);
  const marqueeRef = useRef<{ start: Vec2; current: Vec2; additive: boolean } | null>(null);
  const heatmapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const heatmapImgRef = useRef<ImageData | null>(null);
  const heatmapBufARef = useRef<Float32Array>(new Float32Array(0));
  const heatmapBufBRef = useRef<Float32Array>(new Float32Array(0));
  const heatmapLastFrameRef = useRef<unknown>(null);
  const draggingFenceVertexRef = useRef<{
    fenceId: string;
    vertexIdx: number;
    linked: { fenceId: string; vertexIdx: number }[];
  } | null>(null);
  const draggingRoadVertexRef = useRef<{ roadId: string; vertexIdx: number } | null>(null);
  const draggingEdgeRef = useRef<{
    fenceId: string;
    edgeIndex: number;
    startPt: Vec2;
    origA: Vec2;
    origB: Vec2;
  } | null>(null);
  const draggingLandVertexRef = useRef<{ landId: string; vertexIdx: number } | null>(null);
  const draggingZoneVertexRef = useRef<{ zoneId: string; vertexIdx: number } | null>(null);
  const draggingGuardWaypointRef = useRef<{ guardId: string; waypointIdx: number } | null>(null);
  const draggingWholeFenceRef = useRef<{
    fenceId: string;
    startPt: Vec2;
    origPoints: Vec2[];
  } | null>(null);
  const fenceDraftRef = useRef<Vec2[]>([]);
  const appendFenceTargetRef = useRef<{ fenceId: string; end: 'start' | 'end' } | null>(null);
  const landDraftRef = useRef<Vec2[]>([]);
  const zoneDraftRef = useRef<Vec2[]>([]);
  const zoneStartAnchorRef = useRef<ZoneAnchorSnap | null>(null);
  const [pendingZoneCut, setPendingZoneCut] = useState<PendingZoneCut | null>(null);
  const pendingZoneCutRef = useRef<PendingZoneCut | null>(null);
  useEffect(() => {
    pendingZoneCutRef.current = pendingZoneCut;
  }, [pendingZoneCut]);
  const roadDraftRef = useRef<Vec2[]>([]);

  const hoverScreenRef = useRef<Vec2 | null>(null);
  const hoverWorldRef = useRef<Vec2 | null>(null);
  const osnapPointRef = useRef<Vec2 | null>(null);
  const cadGuidesRef = useRef<CadGuidesState>({ parallel: null, symmetry: null });
  const dragBeforeLayoutRef = useRef<{ layout: FestivalLayout; pastLen: number } | null>(null);
  const hoverEdgeRef = useRef<{ fenceId: string; edgeIndex: number } | null>(null);
  const hoverNodeRef = useRef<{
    kind: 'fence' | 'land' | 'stage';
    entityId: string;
    vertexIdx: number;
    x: number;
    y: number;
  } | null>(null);

  const [cursorMeters, setCursorMeters] = useState<Vec2 | null>(null);
  const [draftCount, setDraftCount] = useState(0);
  const [selectedNodesCount, setSelectedNodesCount] = useState(0);
  const [fixedFenceLen, setFixedFenceLen] = useState<string>('');
  const fixedFenceLenRef = useRef<number | null>(null);
  const rightClickDownPosRef = useRef<{ x: number; y: number } | null>(null);

  interface ContextMenuAction {
    label: string;
    danger?: boolean;
    onClick: () => void;
  }
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    title: string;
    actions: ContextMenuAction[];
  } | null>(null);

  const updateFixedFenceLen = (val: string) => {
    setFixedFenceLen(val);
    const n = Number(val);
    fixedFenceLenRef.current = val.trim() !== '' && Number.isFinite(n) && n >= 1 ? n : null;
  };

  const mode = useFestivalStore((s) => s.mode);
  const activeTool = useFestivalStore((s) => s.activeTool);
  const showHeatmap = useFestivalStore((s) => s.showHeatmap);
  const editingRouteGuardId = useFestivalStore((s) => s.editingRouteGuardId);
  const setEditingRouteGuardId = useFestivalStore((s) => s.setEditingRouteGuardId);
  const snapToGrid = useFestivalStore((s) => s.snapToGrid);
  const setSnapToGrid = useFestivalStore((s) => s.setSnapToGrid);
  const orthoMode = useFestivalStore((s) => s.orthoMode);
  const setOrthoMode = useFestivalStore((s) => s.setOrthoMode);
  const fitViewNonce = useFestivalStore((s) => s.fitViewNonce);

  const commitActiveDraft = (switchToSelect = false, closeLoop = false) => {
    const store = useFestivalStore.getState();
    if (fenceDraftRef.current.length >= 2) {
      const deduped: Vec2[] = [];
      for (const p of fenceDraftRef.current) {
        const prev = deduped[deduped.length - 1];
        if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.2) {
          deduped.push(p);
        }
      }
      if (deduped.length >= 2) {
        if (closeLoop && deduped.length >= 3) {
          deduped.push({ x: deduped[0].x, y: deduped[0].y });
        }
        store.addFence({
          id: uid('fence'),
          points: deduped,
        });
      }
    }
    fenceDraftRef.current = [];
    appendFenceTargetRef.current = null;
    cadGuidesRef.current = { parallel: null, symmetry: null };

    if (landDraftRef.current.length >= 3) {
      store.addLand([...landDraftRef.current]);
    }
    landDraftRef.current = [];
    if (zoneDraftRef.current.length >= 3 && closeLoop) {
      store.addZone([...zoneDraftRef.current]);
    }
    zoneDraftRef.current = [];
    zoneStartAnchorRef.current = null;
    if (roadDraftRef.current.length >= 2) {
      const deduped: Vec2[] = [];
      for (const p of roadDraftRef.current) {
        const prev = deduped[deduped.length - 1];
        if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.2) {
          deduped.push(p);
        }
      }
      if (deduped.length >= 2) {
        store.addRoad({
          id: uid('road'),
          name: `Road ${(store.layout.roads?.length ?? 0) + 1}`,
          points: deduped,
          width: 6,
        });
      }
    }
    roadDraftRef.current = [];
    setDraftCount(0);
    if (switchToSelect) {
      store.setActiveTool('select');
    }
  };

  // Auto-commit any active draft if user switches away from fence/queue/land tool
  useEffect(() => {
    if (
      activeTool !== 'fence' &&
      activeTool !== 'gate_entrance' &&
      activeTool !== 'gate_vip' &&
      fenceDraftRef.current.length > 0
    ) {
      commitActiveDraft(false);
    }
    if (activeTool !== 'land' && landDraftRef.current.length > 0) {
      commitActiveDraft(false);
    }
    if (activeTool !== 'road' && roadDraftRef.current.length > 0) {
      commitActiveDraft(false);
    }
  }, [activeTool]);

  const fitView = () => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const { layout } = useFestivalStore.getState();
    let minX = 0;
    let minY = 0;
    let maxX = layout.width;
    let maxY = layout.height;
    if (layout.site_boundary && layout.site_boundary.length >= 3) {
      minX = Math.min(...layout.site_boundary.map((p) => p.x));
      maxX = Math.max(...layout.site_boundary.map((p) => p.x));
      minY = Math.min(...layout.site_boundary.map((p) => p.y));
      maxY = Math.max(...layout.site_boundary.map((p) => p.y));
    }
    const spanW = Math.max(40, maxX - minX);
    const spanH = Math.max(40, maxY - minY);
    const pad = 44;
    const scale = Math.min((rect.width - pad * 2) / spanW, (rect.height - pad * 2) / spanH);
    const clampedScale = Math.max(1e-3, Math.min(20, scale));
    viewRef.current = {
      scale: clampedScale,
      offsetX: (rect.width - spanW * clampedScale) / 2 - minX * clampedScale,
      offsetY: (rect.height + spanH * clampedScale) / 2 + minY * clampedScale,
    };
  };

  useEffect(() => {
    fitView();
    window.addEventListener('resize', fitView);
    return () => window.removeEventListener('resize', fitView);
  }, []);

  useEffect(() => {
    if (fitViewNonce > 0) fitView();
  }, [fitViewNonce]);

  // Track Space (pan), Shift (ortho), Esc/Enter (finish fence), +/- zoom
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')) {
        return;
      }
      if (e.code === 'Space' && useFestivalStore.getState().mode === 'edit') {
        spaceHeldRef.current = true;
      }
      if (e.key === 'Enter') {
        if (useFestivalStore.getState().editingRouteGuardId) {
          useFestivalStore.getState().setEditingRouteGuardId(null);
          return;
        }
        commitActiveDraft(false);
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        const routeGuardId = useFestivalStore.getState().editingRouteGuardId;
        if (routeGuardId) {
          e.preventDefault();
          const st = useFestivalStore.getState();
          const g = st.layout.guards.find((x) => x.id === routeGuardId);
          if (g && g.patrol_route && g.patrol_route.length > 0) {
            st.updateGuard(g.id, { patrol_route: g.patrol_route.slice(0, -1) });
          }
          return;
        }
        if (fenceDraftRef.current.length > 0) {
          e.preventDefault();
          fenceDraftRef.current.pop();
          if (fenceDraftRef.current.length === 0) {
            appendFenceTargetRef.current = null;
          }
          setDraftCount(fenceDraftRef.current.length);
          return;
        }
        if (landDraftRef.current.length > 0) {
          e.preventDefault();
          landDraftRef.current.pop();
          setDraftCount(landDraftRef.current.length);
          return;
        }
        // Delete any selected nodes
        if (selectedNodesRef.current.length > 0) {
          e.preventDefault();
          const store = useFestivalStore.getState();
          const nodes = selectedNodesRef.current;
          selectedNodesRef.current = [];
          setSelectedNodesCount(0);
          const next: FestivalLayout = JSON.parse(JSON.stringify(store.layout));

          // Remove selected vertices in descending index order per entity
          const landIndices = new Map<string, Set<number>>();
          const fenceIndices = new Map<string, Set<number>>();
          const stageIndices = new Map<string, Set<number>>();
          for (const n of nodes) {
            const map = n.kind === 'land' ? landIndices : n.kind === 'fence' ? fenceIndices : stageIndices;
            if (!map.has(n.entityId)) map.set(n.entityId, new Set());
            map.get(n.entityId)!.add(n.vertexIdx);
          }

          if (next.lands) {
            next.lands = next.lands
              .map((l) => {
                const rm = landIndices.get(l.id) ?? (l === next.lands![0] ? landIndices.get('__site_boundary__') : undefined);
                if (!rm) return l;
                return { ...l, points: l.points.filter((_, i) => !rm.has(i)) };
              })
              .filter((l) => l.points.length >= 3);
            next.site_boundary = next.lands[0]?.points ?? [];
          }

          next.fences = next.fences
            .map((f) => {
              const rm = fenceIndices.get(f.id);
              if (!rm) return f;
              return { ...f, points: f.points.filter((_, i) => !rm.has(i)) };
            })
            .filter((f) => f.points.length >= 2);

          next.stages = next.stages.map((s) => {
            const rm = stageIndices.get(s.id);
            if (!rm || !s.custom_points) return s;
            const remaining = s.custom_points.filter((_, i) => !rm.has(i));
            return remaining.length >= 3 ? { ...s, custom_points: remaining } : { ...s, custom_points: undefined };
          });

          store.loadLayout(next, true);
          return;
        }
      } else if (e.key === 'Escape') {
        if (useFestivalStore.getState().editingRouteGuardId) {
          e.stopImmediatePropagation();
          useFestivalStore.getState().setEditingRouteGuardId(null);
          return;
        }
        if (pendingZoneCutRef.current) {
          e.stopImmediatePropagation();
          setPendingZoneCut(null);
          return;
        }
        if (
          fenceDraftRef.current.length > 0 ||
          landDraftRef.current.length > 0 ||
          zoneDraftRef.current.length > 0 ||
          roadDraftRef.current.length > 0
        ) {
          e.stopImmediatePropagation();
          fenceDraftRef.current = [];
          appendFenceTargetRef.current = null;
          landDraftRef.current = [];
          zoneDraftRef.current = [];
          zoneStartAnchorRef.current = null;
          roadDraftRef.current = [];
          cadGuidesRef.current = { parallel: null, symmetry: null };
          setDraftCount(0);
          return;
        }
      }
      if (e.key === '+' || e.key === '=') {
        zoomAroundCenter(1.15);
      } else if (e.key === '-' || e.key === '_') {
        zoomAroundCenter(0.87);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeldRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const zoomAroundCenter = (factor: number) => {
    const el = containerRef.current;
    if (!el) return;
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    const prev = viewRef.current.scale;
    const next = Math.max(1e-4, Math.min(60, prev * factor));
    const ratio = next / prev;
    viewRef.current.offsetX = cx - (cx - viewRef.current.offsetX) * ratio;
    viewRef.current.offsetY = cy - (cy - viewRef.current.offsetY) * ratio;
    viewRef.current.scale = next;
  };

  // 60 FPS Canvas render loop
  useEffect(() => {
    let rafId = 0;

    const render = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const store = useFestivalStore.getState();
      const {
        layout,
        mode,
        activeTool,
        selectedId,
        selectedIds,
        selectedEdge,
        showHeatmap,
        showZones,
        simLayers,
        colorMode,
        telemetry,
      } = store;
      const isModifyMode = mode === 'edit' && activeTool === 'select';
      const isMoveOrModify = isModifyMode;
      const selectedSet = new Set(selectedIds);
      const { offsetX, offsetY, scale } = viewRef.current;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Serious AutoCAD charcoal model-space background
      ctx.fillStyle = '#18181a';
      ctx.fillRect(0, 0, w, h);

      // Visible world bounds for infinite grid (X: left -> right, Y: bottom -> top)
      const worldLeft = -offsetX / scale;
      const worldRight = (w - offsetX) / scale;
      const worldTop = offsetY / scale;
      const worldBottom = (offsetY - h) / scale;

      // Logarithmic adaptive CAD grid spacing (supports unlimited zoom-out)
      const targetMinorPx = 18;
      const rawMinor = targetMinorPx / Math.max(scale, 1e-9);
      const mag = Math.pow(10, Math.floor(Math.log10(rawMinor)));
      const norm = rawMinor / mag;
      const minorStep =
        norm <= 1.5 ? mag : norm <= 3.5 ? 2 * mag : norm <= 7.5 ? 5 * mag : 10 * mag;
      const majorStep = minorStep * 5;

      // Minor infinite grid
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
      ctx.lineWidth = 1;
      const startMinX = Math.floor(worldLeft / minorStep) * minorStep;
      const startMinY = Math.floor(worldBottom / minorStep) * minorStep;
      for (let x = startMinX, guard = 0; x <= worldRight && guard < 300; x += minorStep, guard++) {
        const px = offsetX + x * scale;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, h);
      }
      for (let y = startMinY, guard = 0; y <= worldTop && guard < 300; y += minorStep, guard++) {
        const py = offsetY - y * scale;
        ctx.moveTo(0, py);
        ctx.lineTo(w, py);
      }
      ctx.stroke();

      // Major infinite grid
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      const startMajX = Math.floor(worldLeft / majorStep) * majorStep;
      const startMajY = Math.floor(worldBottom / majorStep) * majorStep;
      for (let x = startMajX, guard = 0; x <= worldRight && guard < 120; x += majorStep, guard++) {
        const px = offsetX + x * scale;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, h);
      }
      for (let y = startMajY, guard = 0; y <= worldTop && guard < 120; y += majorStep, guard++) {
        const py = offsetY - y * scale;
        ctx.moveTo(0, py);
        ctx.lineTo(w, py);
      }
      ctx.stroke();

      // AutoCAD UCS Origin Axes (X=0 red, Y=0 green)
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.moveTo(0, offsetY);
      ctx.lineTo(w, offsetY);
      ctx.stroke();

      ctx.beginPath();
      ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
      ctx.lineWidth = 1.2;
      ctx.moveTo(offsetX, 0);
      ctx.lineTo(offsetX, h);
      ctx.stroke();

      // Multiple Editable Land Parcels (omitted for Infinite Open Canvas)
      const lands = getLandPolys(layout);
      const hasLandBoundary = lands.length > 0;

      if (hasLandBoundary) {
        // Subtly dim non-buildable area outside ALL land parcels using evenodd mask
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        for (const land of lands) {
          const poly = land.points;
          ctx.moveTo(offsetX + poly[0].x * scale, offsetY - poly[0].y * scale);
          for (let i = 1; i < poly.length; i++) {
            ctx.lineTo(offsetX + poly[i].x * scale, offsetY - poly[i].y * scale);
          }
          ctx.closePath();
        }
        ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
        ctx.fill('evenodd');
        ctx.restore();

        for (const land of lands) {
          const poly = land.points;
          const landSelected = selectedId === land.id;
          ctx.beginPath();
          ctx.moveTo(offsetX + poly[0].x * scale, offsetY - poly[0].y * scale);
          for (let i = 1; i < poly.length; i++) {
            ctx.lineTo(offsetX + poly[i].x * scale, offsetY - poly[i].y * scale);
          }
          ctx.closePath();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
          ctx.fill();
          ctx.setLineDash(landSelected ? [] : [7, 5]);
          ctx.strokeStyle = landSelected ? '#e5e5e5' : 'rgba(212, 212, 216, 0.45)';
          ctx.lineWidth = landSelected ? 2 : 1.3;
          ctx.stroke();
          ctx.setLineDash([]);

          // Subtle parcel name tag near top-left corner
          if (lands.length > 1) {
            const minX = Math.min(...poly.map((p) => p.x));
            const maxY = Math.max(...poly.map((p) => p.y));
            ctx.fillStyle = 'rgba(161, 161, 170, 0.7)';
            ctx.font = '600 9px ui-monospace, monospace';
            ctx.fillText(land.name.toUpperCase(), offsetX + minX * scale + 6, offsetY - maxY * scale + 13);
          }

          if (landSelected && isModifyMode) {
            for (let i = 0; i < poly.length; i++) {
              const a = poly[i];
              const b = poly[(i + 1) % poly.length];
              const px = offsetX + a.x * scale;
              const py = offsetY - a.y * scale;
              ctx.beginPath();
              ctx.arc(px, py, 5.5, 0, Math.PI * 2);
              ctx.fillStyle = '#ffffff';
              ctx.fill();
              ctx.strokeStyle = '#52525b';
              ctx.lineWidth = 2;
              ctx.stroke();

              const mx = offsetX + ((a.x + b.x) / 2) * scale;
              const my = offsetY - ((a.y + b.y) / 2) * scale;
              ctx.beginPath();
              ctx.arc(mx, my, 4.5, 0, Math.PI * 2);
              ctx.fillStyle = '#252526';
              ctx.fill();
              ctx.strokeStyle = '#a1a1aa';
              ctx.lineWidth = 1.4;
              ctx.stroke();
              ctx.fillStyle = '#e4e4e7';
              ctx.font = '700 10px Inter, sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText('+', mx, my + 3.5);
              ctx.textAlign = 'start';
            }
          }
        }
      }

      // Named, colored interior Zones (drawn inside land boundary, underneath roads/stages/crowds)
      const allZones = (layout.zones ?? []).filter((z) => z.points.length >= 3);
      if (allZones.length > 0 && simLayers.areaZones) {
        ctx.save();
        for (const zone of allZones) {
          const poly = zone.points;
          const zoneSelected = selectedId === zone.id;
          ctx.beginPath();
          ctx.moveTo(offsetX + poly[0].x * scale, offsetY - poly[0].y * scale);
          for (let i = 1; i < poly.length; i++) {
            ctx.lineTo(offsetX + poly[i].x * scale, offsetY - poly[i].y * scale);
          }
          ctx.closePath();
          ctx.fillStyle = hexToRgba(zone.color, zone.opacity ?? 0.16, '56, 189, 248');
          ctx.fill();
          ctx.setLineDash(zoneSelected ? [] : [5, 4]);
          ctx.strokeStyle = zoneSelected ? '#ffffff' : hexToRgba(zone.color, 0.72, '56, 189, 248');
          ctx.lineWidth = zoneSelected ? 2 : 1.3;
          ctx.stroke();
          ctx.setLineDash([]);

          // Centered Zone Name watermark
          const c = polygonCentroid(poly);
          const cx = offsetX + c.x * scale;
          const cy = offsetY - c.y * scale;
          const fontSize = Math.max(9, Math.min(14, scale * 2.1));
          ctx.font = `700 ${Math.round(fontSize)}px ui-monospace, monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = hexToRgba(zone.color, 0.88, '56, 189, 248');
          ctx.fillText(zone.name.toUpperCase(), cx, cy);
          if (mode === 'edit' && scale >= 2.2) {
            ctx.font = '500 9px ui-monospace, monospace';
            ctx.fillStyle = 'rgba(228, 228, 231, 0.55)';
            ctx.fillText(`${Math.round(polygonArea(poly)).toLocaleString()} m²`, cx, cy + fontSize + 2);
          }
          ctx.textAlign = 'start';
          ctx.textBaseline = 'alphabetic';

          if (zoneSelected && isModifyMode) {
            for (let i = 0; i < poly.length; i++) {
              const a = poly[i];
              const b = poly[(i + 1) % poly.length];
              const px = offsetX + a.x * scale;
              const py = offsetY - a.y * scale;
              ctx.beginPath();
              ctx.arc(px, py, 5.2, 0, Math.PI * 2);
              ctx.fillStyle = '#ffffff';
              ctx.fill();
              ctx.strokeStyle = zone.color || '#38bdf8';
              ctx.lineWidth = 2;
              ctx.stroke();

              const mx = offsetX + ((a.x + b.x) / 2) * scale;
              const my = offsetY - ((a.y + b.y) / 2) * scale;
              ctx.beginPath();
              ctx.arc(mx, my, 4.2, 0, Math.PI * 2);
              ctx.fillStyle = '#252526';
              ctx.fill();
              ctx.strokeStyle = zone.color || '#38bdf8';
              ctx.lineWidth = 1.3;
              ctx.stroke();
              ctx.fillStyle = '#e4e4e7';
              ctx.font = '700 9.5px Inter, sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText('+', mx, my + 3.2);
              ctx.textAlign = 'start';
            }
          }
        }
        ctx.restore();
      }

      // Roads / Walkways (2-pass seamless union with per-edge widths, strictly clipped to land boundaries!)
      const allRoads = (layout.roads ?? []).filter((rd) => rd.points.length >= 2);
      if (allRoads.length > 0 && simLayers.roads) {
        ctx.save();
        // Clip roads strictly inside active land parcels so wide roads never spill outside the land boundary
        const clipLands = getLandPolys(layout);
        if (clipLands.length > 0) {
          ctx.beginPath();
          for (const land of clipLands) {
            if (land.points.length < 3) continue;
            ctx.moveTo(offsetX + land.points[0].x * scale, offsetY - land.points[0].y * scale);
            for (let i = 1; i < land.points.length; i++) {
              ctx.lineTo(offsetX + land.points[i].x * scale, offsetY - land.points[i].y * scale);
            }
            ctx.closePath();
          }
          ctx.clip();
        }
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        // Pass 1: All outer kerbs / selection borders first (per-edge width)
        for (const rd of allRoads) {
          const selected = selectedSet.has(rd.id);
          ctx.strokeStyle = selected ? '#38bdf8' : '#475569';
          for (let i = 0; i < rd.points.length - 1; i++) {
            const a = rd.points[i];
            const b = rd.points[i + 1];
            const segPx = Math.max(6, (rd.edge_widths?.[i] ?? rd.width ?? 6) * scale);
            ctx.beginPath();
            ctx.moveTo(offsetX + a.x * scale, offsetY - a.y * scale);
            ctx.lineTo(offsetX + b.x * scale, offsetY - b.y * scale);
            ctx.lineWidth = segPx + (selected ? 4 : 2);
            ctx.stroke();
          }
        }

        // Pass 2: All asphalt surfaces on top of all kerbs — intersecting/widened roads unite with zero seam!
        for (const rd of allRoads) {
          const selected = selectedSet.has(rd.id);
          ctx.strokeStyle = selected ? '#334155' : '#2b2f38';
          for (let i = 0; i < rd.points.length - 1; i++) {
            const a = rd.points[i];
            const b = rd.points[i + 1];
            const segPx = Math.max(6, (rd.edge_widths?.[i] ?? rd.width ?? 6) * scale);
            ctx.beginPath();
            ctx.moveTo(offsetX + a.x * scale, offsetY - a.y * scale);
            ctx.lineTo(offsetX + b.x * scale, offsetY - b.y * scale);
            ctx.lineWidth = segPx;
            ctx.stroke();
          }
        }
        ctx.restore();

        // Selected Road vertex handles & midpoint '+' split handles (Edit Mode — just like Fences!)
        if (mode === 'edit') {
          for (const rd of allRoads) {
            if (!selectedSet.has(rd.id)) continue;
            for (let i = 0; i < rd.points.length; i++) {
              const p = rd.points[i];
              const px = offsetX + p.x * scale;
              const py = offsetY - p.y * scale;
              ctx.beginPath();
              ctx.arc(px, py, 5.5, 0, Math.PI * 2);
              ctx.fillStyle = '#ffffff';
              ctx.fill();
              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = 2;
              ctx.stroke();
            }
            if (selectedId === rd.id) {
              for (let i = 0; i < rd.points.length - 1; i++) {
                const a = rd.points[i];
                const b = rd.points[i + 1];
                const mx = offsetX + ((a.x + b.x) / 2) * scale;
                const my = offsetY - ((a.y + b.y) / 2) * scale;
                ctx.beginPath();
                ctx.arc(mx, my, 5, 0, Math.PI * 2);
                ctx.fillStyle = '#0f172a';
                ctx.fill();
                ctx.strokeStyle = '#38bdf8';
                ctx.lineWidth = 1.5;
                ctx.stroke();
                ctx.fillStyle = '#e0f2fe';
                ctx.font = '700 10px Inter, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText('+', mx, my + 3.5);
                ctx.textAlign = 'start';
              }
            }
          }
        }
      }

      // Active Road Draft Preview (under objects, never blocked!)
      if (mode === 'edit' && roadDraftRef.current.length > 0) {
        const pts = roadDraftRef.current;
        const hover = hoverWorldRef.current;
        const roadPx = Math.max(6, 6 * scale);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(offsetX + pts[0].x * scale, offsetY - pts[0].y * scale);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(offsetX + pts[i].x * scale, offsetY - pts[i].y * scale);
        }
        if (hover) {
          ctx.lineTo(offsetX + hover.x * scale, offsetY - hover.y * scale);
        }
        ctx.strokeStyle = 'rgba(71, 85, 105, 0.55)';
        ctx.lineWidth = roadPx;
        ctx.stroke();
        ctx.restore();
      }

      // Active Land Boundary Draft Preview
      if (mode === 'edit' && landDraftRef.current.length > 0) {
        const pts = landDraftRef.current;
        ctx.beginPath();
        ctx.moveTo(offsetX + pts[0].x * scale, offsetY - pts[0].y * scale);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(offsetX + pts[i].x * scale, offsetY - pts[i].y * scale);
        }
        const hover = hoverWorldRef.current;
        if (hover) {
          ctx.lineTo(offsetX + hover.x * scale, offsetY - hover.y * scale);
        }
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.setLineDash([]);

        // Green CLOSE ring on first point when drawing a Land Boundary with >= 3 points
        if (pts.length >= 3) {
          const sx = offsetX + pts[0].x * scale;
          const sy = offsetY - pts[0].y * scale;
          const nearStart =
            hover != null && Math.hypot(hover.x - pts[0].x, hover.y - pts[0].y) <= 2.8;
          ctx.beginPath();
          ctx.arc(sx, sy, nearStart ? 8 : 5.5, 0, Math.PI * 2);
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = nearStart ? 2.4 : 1.5;
          ctx.stroke();
          if (nearStart) {
            ctx.fillStyle = '#86efac';
            ctx.font = '700 9px ui-monospace, monospace';
            ctx.fillText('CLOSE', sx + 10, sy - 6);
          }
        }
      }

      // Active Zone Draft Preview (with live edge/node snap indicator)
      if (mode === 'edit' && activeTool === 'zone') {
        const hover = hoverWorldRef.current;
        const snapTol = Math.max(1.2, 12 / scale);
        const snap = hover ? snapToZoneAnchor(hover, layout, snapTol) : null;
        const pts = zoneDraftRef.current;

        if (pts.length > 0) {
          const last = pts[pts.length - 1];
          const crosses = snap != null && segmentCrossesAnyZone(last, snap.point, layout, pts);
          ctx.beginPath();
          ctx.moveTo(offsetX + pts[0].x * scale, offsetY - pts[0].y * scale);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(offsetX + pts[i].x * scale, offsetY - pts[i].y * scale);
          }
          if (snap) {
            ctx.lineTo(offsetX + snap.point.x * scale, offsetY - snap.point.y * scale);
          }
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = crosses ? '#ef4444' : '#a855f7';
          ctx.lineWidth = 2.2;
          ctx.stroke();
          ctx.setLineDash([]);
          if (crosses && snap) {
            ctx.fillStyle = '#fca5a5';
            ctx.font = '700 9px ui-monospace, monospace';
            ctx.fillText(
              'NO INTERSECTION',
              offsetX + snap.point.x * scale + 10,
              offsetY - snap.point.y * scale - 6,
            );
          }

          for (const p of pts) {
            ctx.beginPath();
            ctx.arc(offsetX + p.x * scale, offsetY - p.y * scale, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#e9d5ff';
            ctx.fill();
            ctx.strokeStyle = '#9333ea';
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }

          if (pts.length >= 3) {
            const sx = offsetX + pts[0].x * scale;
            const sy = offsetY - pts[0].y * scale;
            const nearStart =
              snap != null && Math.hypot(snap.point.x - pts[0].x, snap.point.y - pts[0].y) <= Math.max(2.2, 14 / scale);
            ctx.beginPath();
            ctx.arc(sx, sy, nearStart ? 8.5 : 5.5, 0, Math.PI * 2);
            ctx.strokeStyle = '#22c55e';
            ctx.lineWidth = nearStart ? 2.4 : 1.5;
            ctx.stroke();
            if (nearStart) {
              ctx.fillStyle = '#86efac';
              ctx.font = '700 9px ui-monospace, monospace';
              ctx.fillText('CLOSE ZONE', sx + 10, sy - 6);
            }
          }
        }

        if (snap && snap.snapped) {
          const sx = offsetX + snap.point.x * scale;
          const sy = offsetY - snap.point.y * scale;
          const canBoundaryClose =
            pts.length >= 1 &&
            buildBothCutSides(pts, snap.point, layout, Math.max(1.8, 16 / scale)) != null;
          ctx.beginPath();
          ctx.arc(sx, sy, canBoundaryClose ? 8 : 6, 0, Math.PI * 2);
          ctx.strokeStyle = canBoundaryClose ? '#22c55e' : '#38bdf8';
          ctx.lineWidth = 2;
          ctx.stroke();
          if (canBoundaryClose) {
            ctx.fillStyle = '#86efac';
            ctx.font = '700 9px ui-monospace, monospace';
            ctx.fillText('CUT & PICK COLOR', sx + 10, sy - 6);
          }
        }
      }

      // Live preview of BOTH sides of a pending Zone Cut (Side A & Side B)
      const pCut = pendingZoneCutRef.current;
      if (mode === 'edit' && pCut) {
        const drawSide = (pts: Vec2[], color: string, label: string, enabled: boolean) => {
          if (pts.length < 3) return;
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(offsetX + pts[0].x * scale, offsetY - pts[0].y * scale);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(offsetX + pts[i].x * scale, offsetY - pts[i].y * scale);
          }
          ctx.closePath();
          ctx.fillStyle = hexToRgba(color, enabled ? 0.28 : 0.05, '56, 189, 248');
          ctx.fill();
          ctx.setLineDash(enabled ? [] : [5, 5]);
          ctx.strokeStyle = enabled ? color : 'rgba(161, 161, 170, 0.45)';
          ctx.lineWidth = enabled ? 2.4 : 1.2;
          ctx.stroke();
          ctx.setLineDash([]);

          const c = polygonCentroid(pts);
          const cx = offsetX + c.x * scale;
          const cy = offsetY - c.y * scale;
          ctx.fillStyle = enabled ? '#ffffff' : 'rgba(200, 200, 208, 0.5)';
          ctx.font = '700 12px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, cx, cy);
          ctx.restore();
        };
        drawSide(pCut.sideA, pCut.colorA, `SIDE A · ${pCut.nameA}`, pCut.useA);
        drawSide(pCut.sideB, pCut.colorB, `SIDE B · ${pCut.nameB}`, pCut.useB);
      }

      // Top & left infinite ruler labels
      const fmtRuler = (v: number) => {
        const abs = Math.abs(v);
        if (abs >= 1000) return `${Number((v / 1000).toFixed(2))}km`;
        return `${Math.round(v)}m`;
      };
      ctx.fillStyle = '#64748b';
      ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
      for (let x = startMajX, guard = 0; x <= worldRight && guard < 120; x += majorStep, guard++) {
        const px = offsetX + x * scale;
        if (px > 26 && px < w - 20) ctx.fillText(fmtRuler(x), px + 3, 12);
      }
      for (let y = startMajY, guard = 0; y <= worldTop && guard < 120; y += majorStep, guard++) {
        const py = offsetY - y * scale;
        if (py > 20 && py < h - 34) ctx.fillText(fmtRuler(y), 4, py - 3);
      }

      const frame = simClient.latestFrame;

      // Advertised Spots & Fun Activities (distinct architectural icons + concentric attraction zones)
      for (const ad of simLayers.adSpots ? layout.ad_spots : []) {
        const cx = offsetX + ad.x * scale;
        const cy = offsetY - ad.y * scale;
        const selected = selectedSet.has(ad.id);
        const singleSelected = selectedId === ad.id;
        const rPx = ad.radius * scale;
        const adKind = ad.kind ?? 'ad';

        const palette =
          adKind === 'ferris'
            ? { fill: 'rgba(217, 70, 239, 0.08)', stroke: 'rgba(232, 121, 249, 0.55)', inner: 'rgba(232, 121, 249, 0.22)', coreFill: 'rgba(192, 38, 211, 0.28)', coreStroke: '#e879f9', accent: '#f5d0fe', label: '#f5d0fe' }
            : adKind === 'arcade'
              ? { fill: 'rgba(139, 92, 246, 0.08)', stroke: 'rgba(167, 139, 250, 0.55)', inner: 'rgba(167, 139, 250, 0.22)', coreFill: 'rgba(124, 58, 237, 0.28)', coreStroke: '#a78bfa', accent: '#ddd6fe', label: '#ddd6fe' }
              : adKind === 'food'
                ? { fill: 'rgba(245, 158, 11, 0.08)', stroke: 'rgba(251, 191, 36, 0.55)', inner: 'rgba(251, 191, 36, 0.22)', coreFill: 'rgba(217, 119, 6, 0.28)', coreStroke: '#fbbf24', accent: '#fde68a', label: '#fde68a' }
                : adKind === 'chill'
                  ? { fill: 'rgba(20, 184, 166, 0.08)', stroke: 'rgba(45, 212, 191, 0.55)', inner: 'rgba(45, 212, 191, 0.22)', coreFill: 'rgba(13, 148, 136, 0.28)', coreStroke: '#2dd4bf', accent: '#99f6e4', label: '#99f6e4' }
                  : adKind === 'custom'
                    ? {
                        fill: hexToRgba(ad.color, 0.08),
                        stroke: hexToRgba(ad.color, 0.55),
                        inner: hexToRgba(ad.color, 0.22),
                        coreFill: hexToRgba(ad.color, 0.3),
                        coreStroke: ad.color || '#f97316',
                        accent: hexToRgba(ad.color, 0.95),
                        label: ad.color || '#fdba74',
                      }
                    : { fill: 'rgba(16, 185, 129, 0.065)', stroke: 'rgba(52, 211, 153, 0.55)', inner: 'rgba(52, 211, 153, 0.22)', coreFill: 'rgba(16, 185, 129, 0.22)', coreStroke: '#34d399', accent: '#6ee7b7', label: '#a7f3d0' };

        if ((showZones || mode === 'edit') && simLayers.zones) {
          ctx.beginPath();
          ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
          ctx.fillStyle = ad.active ? palette.fill : 'rgba(113, 113, 122, 0.035)';
          ctx.fill();
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = ad.active ? palette.stroke : 'rgba(113, 113, 122, 0.35)';
          ctx.lineWidth = selected ? 1.8 : 1.1;
          ctx.stroke();
          ctx.setLineDash([]);

          // Inner subtle beacon ring
          ctx.beginPath();
          ctx.arc(cx, cy, rPx * 0.42, 0, Math.PI * 2);
          ctx.strokeStyle = ad.active ? palette.inner : 'rgba(113, 113, 122, 0.15)';
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }

        const coreR = Math.max(7.5, 1.6 * scale);
        const adRot = ad.rotation ?? 0;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-adRot);
        if (adKind === 'ferris') {
          // Ferris Wheel: outer rim + 8 spokes + passenger gondolas
          ctx.beginPath();
          ctx.arc(0, 0, coreR * 1.15, 0, Math.PI * 2);
          ctx.fillStyle = ad.active ? palette.coreFill : 'rgba(63, 63, 70, 0.35)';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : ad.active ? palette.coreStroke : '#71717a';
          ctx.lineWidth = selected ? 2.2 : 1.7;
          ctx.stroke();
          for (let k = 0; k < 8; k++) {
            const ang = (Math.PI / 4) * k;
            const gx = Math.cos(ang) * coreR * 1.15;
            const gy = Math.sin(ang) * coreR * 1.15;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(gx, gy);
            ctx.strokeStyle = ad.active ? palette.accent : '#a1a1aa';
            ctx.lineWidth = 0.9;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(gx, gy, 2.2, 0, Math.PI * 2);
            ctx.fillStyle = ad.active ? '#f0abfc' : '#a1a1aa';
            ctx.fill();
          }
          ctx.beginPath();
          ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
        } else if (adKind === 'arcade') {
          // Arcade / Games: rounded square neon booth + diamond star center
          ctx.beginPath();
          ctx.roundRect(-coreR, -coreR, coreR * 2, coreR * 2, 3);
          ctx.fillStyle = ad.active ? palette.coreFill : 'rgba(63, 63, 70, 0.35)';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : ad.active ? palette.coreStroke : '#71717a';
          ctx.lineWidth = selected ? 2.2 : 1.6;
          ctx.stroke();
          const s = coreR * 0.48;
          ctx.beginPath();
          ctx.moveTo(0, -s);
          ctx.lineTo(s, 0);
          ctx.lineTo(0, s);
          ctx.lineTo(-s, 0);
          ctx.closePath();
          ctx.fillStyle = ad.active ? palette.accent : '#a1a1aa';
          ctx.fill();
        } else if (adKind === 'food') {
          // Food & Drinks: rectangular market pavilion with warm awning stripes
          ctx.beginPath();
          ctx.roundRect(-coreR * 1.15, -coreR * 0.85, coreR * 2.3, coreR * 1.7, 2.5);
          ctx.fillStyle = ad.active ? palette.coreFill : 'rgba(63, 63, 70, 0.35)';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : ad.active ? palette.coreStroke : '#71717a';
          ctx.lineWidth = selected ? 2.2 : 1.6;
          ctx.stroke();
          ctx.strokeStyle = ad.active ? palette.accent : '#a1a1aa';
          ctx.lineWidth = 1.1;
          for (const sx of [-coreR * 0.55, 0, coreR * 0.55]) {
            ctx.beginPath();
            ctx.moveTo(sx, -coreR * 0.8);
            ctx.lineTo(sx, coreR * 0.8);
            ctx.stroke();
          }
        } else if (adKind === 'custom') {
          // Custom attraction: 5-point star badge in the user's colour
          ctx.beginPath();
          ctx.arc(0, 0, coreR * 1.1, 0, Math.PI * 2);
          ctx.fillStyle = ad.active ? palette.coreFill : 'rgba(63, 63, 70, 0.35)';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : ad.active ? palette.coreStroke : '#71717a';
          ctx.lineWidth = selected ? 2.2 : 1.6;
          ctx.stroke();
          ctx.beginPath();
          for (let k = 0; k < 10; k++) {
            const ang = -Math.PI / 2 + (Math.PI / 5) * k;
            const rr = k % 2 === 0 ? coreR * 0.75 : coreR * 0.32;
            const px = Math.cos(ang) * rr;
            const py = Math.sin(ang) * rr;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = ad.active ? palette.accent : '#a1a1aa';
          ctx.fill();
        } else if (adKind === 'chill') {
          // Chill Lounge: soft concentric lounge rings
          ctx.beginPath();
          ctx.arc(0, 0, coreR, 0, Math.PI * 2);
          ctx.fillStyle = ad.active ? palette.coreFill : 'rgba(63, 63, 70, 0.35)';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : ad.active ? palette.coreStroke : '#71717a';
          ctx.lineWidth = selected ? 2.2 : 1.6;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, 0, coreR * 0.5, 0, Math.PI * 2);
          ctx.strokeStyle = ad.active ? palette.accent : '#a1a1aa';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        } else {
          // Architectural Octagon Pavilion Icon for Advertised Spot
          ctx.beginPath();
          for (let k = 0; k < 8; k++) {
            const ang = (Math.PI / 4) * k + Math.PI / 8;
            const px = Math.cos(ang) * coreR;
            const py = Math.sin(ang) * coreR;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = ad.active ? palette.coreFill : 'rgba(63, 63, 70, 0.35)';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : ad.active ? palette.coreStroke : '#71717a';
          ctx.lineWidth = selected ? 2 : 1.4;
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(-3, 0);
          ctx.lineTo(3, 0);
          ctx.moveTo(0, -3);
          ctx.lineTo(0, 3);
          ctx.strokeStyle = ad.active ? palette.accent : '#a1a1aa';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // Rotation handle stem when selected in Move or Modify Mode
        if (singleSelected && isMoveOrModify) {
          const rotDist = coreR + 14;
          ctx.beginPath();
          ctx.moveTo(0, -coreR);
          ctx.lineTo(0, -rotDist);
          ctx.strokeStyle = palette.coreStroke;
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, -rotDist, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = palette.coreStroke;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();

        // Radius resize handle when selected in Modify Mode
        if (singleSelected && isModifyMode) {
          const hx = cx + rPx;
          const hy = cy;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(hx - 4, hy - 4, 8, 8);
          ctx.strokeStyle = palette.coreStroke;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(hx - 4, hy - 4, 8, 8);
          ctx.fillStyle = palette.label;
          ctx.font = '9px ui-monospace, monospace';
          ctx.fillText(`R=${ad.radius}m`, hx + 7, hy + 3);
        }

        ctx.fillStyle = ad.active ? palette.label : '#a1a1aa';
        ctx.font = '600 9.5px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(
          `${ad.name.toUpperCase()} [${ad.active ? `${Math.round(ad.pull_strength * 100)}%` : 'OFF'}]`,
          cx,
          cy - coreR - 5,
        );
        // Capacity & live line: "12/24 IN · 30 IN LINE · ~45s"
        const cap = ad.capacity && ad.capacity > 0 ? ad.capacity : defaultAttractionCapacity(adKind);
        const live = telemetry?.ad_spot_counts?.find((c) => c.id === ad.id);
        ctx.font = '500 8.5px ui-monospace, monospace';
        if (mode === 'simulate' && live) {
          const q = live.queued ?? 0;
          const wait = Math.round(live.wait_sec ?? 0);
          ctx.fillStyle = q >= cap * 3 ? '#fca5a5' : q > 0 ? '#fde68a' : '#d4d4d8';
          ctx.fillText(
            `${live.count}/${cap} IN${q > 0 ? ` · ${q} IN LINE · ~${wait}s` : ''}`,
            cx,
            cy + coreR + 12,
          );
        } else {
          ctx.fillStyle = '#a1a1aa';
          ctx.fillText(
            `${adKind === 'custom' && ad.custom_type ? `${ad.custom_type.toUpperCase()} · ` : ''}CAP ${cap} · ${Math.round(ad.dwell_seconds)}s`,
            cx,
            cy + coreR + 12,
          );
        }
        ctx.textAlign = 'start';
      }

      // Guards (Tactical Diamond Schematic — dynamically patrolling in SIM Mode!)
      for (let gi = 0; gi < (simLayers.staff ? layout.guards.length : 0); gi++) {
        const g = layout.guards[gi];
        const liveX =
          mode === 'simulate' && frame && frame.guardPositions.length >= (gi + 1) * 2
            ? frame.guardPositions[gi * 2]
            : g.x;
        const liveY =
          mode === 'simulate' && frame && frame.guardPositions.length >= (gi + 1) * 2
            ? frame.guardPositions[gi * 2 + 1]
            : g.y;

        const homeCx = offsetX + g.x * scale;
        const homeCy = offsetY - g.y * scale;
        const cx = offsetX + liveX * scale;
        const cy = offsetY - liveY * scale;
        const selected = selectedSet.has(g.id);
        const singleSelected = selectedId === g.id;
        const rPx = g.radius * scale;

        // Custom Patrol Route Path (only visible when this guard is selected or actively drawing its route)
        const patrolRoute = g.patrol_route ?? [];
        const isEditingThisRoute = mode === 'edit' && store.editingRouteGuardId === g.id;
        if (
          (g.mobile ?? true) &&
          (selected || isEditingThisRoute) &&
          (patrolRoute.length > 0 || isEditingThisRoute)
        ) {
          const allPts: Vec2[] = [{ x: g.x, y: g.y }, ...patrolRoute];
          if (allPts.length >= 2) {
            ctx.beginPath();
            ctx.moveTo(offsetX + allPts[0].x * scale, offsetY - allPts[0].y * scale);
            for (let wi = 1; wi < allPts.length; wi++) {
              ctx.lineTo(offsetX + allPts[wi].x * scale, offsetY - allPts[wi].y * scale);
            }
            ctx.setLineDash([6, 4]);
            ctx.strokeStyle =
              selected || isEditingThisRoute
                ? 'rgba(34, 211, 238, 0.9)'
                : 'rgba(34, 211, 238, 0.48)';
            ctx.lineWidth = selected || isEditingThisRoute ? 2.2 : 1.5;
            ctx.stroke();
            ctx.setLineDash([]);

            // Small directional chevrons at each segment midpoint
            for (let wi = 0; wi < allPts.length - 1; wi++) {
              const pA = allPts[wi];
              const pB = allPts[wi + 1];
              const ax = offsetX + pA.x * scale;
              const ay = offsetY - pA.y * scale;
              const bx = offsetX + pB.x * scale;
              const by = offsetY - pB.y * scale;
              const segPx = Math.hypot(bx - ax, by - ay);
              if (segPx < 16) continue;
              const mx = (ax + bx) / 2;
              const my = (ay + by) / 2;
              const ang = Math.atan2(by - ay, bx - ax);
              const ch = 5;
              ctx.beginPath();
              ctx.moveTo(mx + Math.cos(ang) * ch, my + Math.sin(ang) * ch);
              ctx.lineTo(mx - Math.cos(ang - 0.6) * ch, my - Math.sin(ang - 0.6) * ch);
              ctx.moveTo(mx + Math.cos(ang) * ch, my + Math.sin(ang) * ch);
              ctx.lineTo(mx - Math.cos(ang + 0.6) * ch, my - Math.sin(ang + 0.6) * ch);
              ctx.strokeStyle = selected || isEditingThisRoute ? '#67e8f9' : 'rgba(103, 232, 249, 0.65)';
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }

            // Numbered waypoint markers
            for (let wi = 0; wi < patrolRoute.length; wi++) {
              const wp = patrolRoute[wi];
              const wx = offsetX + wp.x * scale;
              const wy = offsetY - wp.y * scale;
              const isLoopEnd =
                wi === patrolRoute.length - 1 &&
                patrolRoute.length >= 2 &&
                Math.hypot(wp.x - g.x, wp.y - g.y) <= 1.5;
              if (isLoopEnd) continue;
              const r = selected || isEditingThisRoute ? 6.5 : 4.5;
              ctx.beginPath();
              ctx.arc(wx, wy, r, 0, Math.PI * 2);
              ctx.fillStyle = selected || isEditingThisRoute ? '#083344' : '#164e63';
              ctx.fill();
              ctx.strokeStyle = selected || isEditingThisRoute ? '#ffffff' : '#22d3ee';
              ctx.lineWidth = 1.6;
              ctx.stroke();
              if (selected || isEditingThisRoute) {
                ctx.fillStyle = '#ecfeff';
                ctx.font = '700 8.5px ui-monospace, monospace';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(String(wi + 1), wx, wy + 0.5);
                ctx.textAlign = 'start';
                ctx.textBaseline = 'alphabetic';
              }
            }
          }

          // Live preview line while actively drawing this guard's route
          if (isEditingThisRoute && hoverWorldRef.current) {
            const lastPt = allPts[allPts.length - 1];
            const hover = hoverWorldRef.current;
            const lx = offsetX + lastPt.x * scale;
            const ly = offsetY - lastPt.y * scale;
            const hx = offsetX + hover.x * scale;
            const hy = offsetY - hover.y * scale;
            ctx.beginPath();
            ctx.setLineDash([4, 4]);
            ctx.moveTo(lx, ly);
            ctx.lineTo(hx, hy);
            ctx.strokeStyle = '#67e8f9';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.setLineDash([]);

            const segLen = Math.hypot(hover.x - lastPt.x, hover.y - lastPt.y);
            ctx.fillStyle = '#a5f3fc';
            ctx.font = '600 10.5px ui-monospace, monospace';
            ctx.fillText(`${segLen.toFixed(1)}m`, (lx + hx) / 2 + 6, (ly + hy) / 2 - 6);

            // Green LOOP ring on guard home post once >= 2 waypoints placed
            if (patrolRoute.length >= 2) {
              const nearHome = Math.hypot(hover.x - g.x, hover.y - g.y) <= 2.8;
              ctx.beginPath();
              ctx.arc(homeCx, homeCy, nearHome ? 10 : 7, 0, Math.PI * 2);
              ctx.strokeStyle = '#22c55e';
              ctx.lineWidth = nearHome ? 2.4 : 1.5;
              ctx.stroke();
              if (nearHome) {
                ctx.fillStyle = '#86efac';
                ctx.font = '700 9px ui-monospace, monospace';
                ctx.fillText('LOOP', homeCx + 12, homeCy - 6);
              }
            }
          }
        }

        // Subtle dashed tether from live guard back to assigned home post in SIM Mode
        if (mode === 'simulate' && patrolRoute.length === 0 && Math.hypot(cx - homeCx, cy - homeCy) > 4) {
          ctx.beginPath();
          ctx.setLineDash([2, 3]);
          ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
          ctx.lineWidth = 1;
          ctx.moveTo(homeCx, homeCy);
          ctx.lineTo(cx, cy);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        const isAlarmMedic = g.role === 'medic_alarm' || g.role === 'medic';
        const isPatrolMedic = g.role === 'medic_patrol';
        const isStaticMedic = g.role === 'medic_static';
        const isMedic = isAlarmMedic || isPatrolMedic || isStaticMedic;
        if ((showZones || mode === 'edit') && simLayers.zones) {
          ctx.beginPath();
          ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
          ctx.fillStyle = isMedic ? 'rgba(244, 63, 94, 0.07)' : 'rgba(34, 211, 238, 0.06)';
          ctx.fill();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = selected
            ? '#ffffff'
            : isMedic
              ? 'rgba(244, 63, 94, 0.5)'
              : 'rgba(34, 211, 238, 0.45)';
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Redirect vector arrow (static security guards only; moving guards & medics move dynamically)
        if (!isMedic && !(g.mobile ?? true) && g.mode === 'redirect') {
          const arrowLen = Math.max(20, rPx * 0.72);
          const tx = cx + Math.cos(g.redirect_angle) * arrowLen;
          const ty = cy - Math.sin(g.redirect_angle) * arrowLen;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(tx, ty);
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          const head = 7;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(
            tx - head * Math.cos(g.redirect_angle - 0.45),
            ty + head * Math.sin(g.redirect_angle - 0.45),
          );
          ctx.lineTo(
            tx - head * Math.cos(g.redirect_angle + 0.45),
            ty + head * Math.sin(g.redirect_angle + 0.45),
          );
          ctx.closePath();
          ctx.fillStyle = '#22d3ee';
          ctx.fill();

          if (singleSelected && isModifyMode) {
            ctx.beginPath();
            ctx.arc(tx, ty, 5.5, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.strokeStyle = '#06b6d4';
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
        }

        // Distinct icons for all 5 staff types: Static Guard, Moving Patrol, Alarm Medic, Patrol Medic, Static Medic
        const dr = Math.max(7.2, 1.3 * scale);
        if (isStaticMedic) {
          // Static Medic: Deep crimson rounded First-Aid Station square with white cross + corner ticks
          const rSq = dr * 0.28;
          ctx.beginPath();
          ctx.roundRect(cx - dr, cy - dr, dr * 2, dr * 2, rSq);
          ctx.fillStyle = '#9f1239';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : '#fda4af';
          ctx.lineWidth = selected ? 2.2 : 1.7;
          ctx.stroke();
          // White medical cross
          const arm = dr * 0.56;
          const thick = Math.max(2.2, dr * 0.28);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(cx - arm, cy - thick / 2, arm * 2, thick);
          ctx.fillRect(cx - thick / 2, cy - arm, thick, arm * 2);
          // Small roof/station peak accent at top
          ctx.beginPath();
          ctx.moveTo(cx - dr * 0.5, cy - dr - 2);
          ctx.lineTo(cx, cy - dr - 5.5);
          ctx.lineTo(cx + dr * 0.5, cy - dr - 2);
          ctx.strokeStyle = '#fda4af';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        } else if (isAlarmMedic) {
          // Alarm Medic: Red emergency siren circle + gold outer ring + top siren rays + white cross
          ctx.beginPath();
          ctx.arc(cx, cy, dr + 2.2, 0, Math.PI * 2);
          ctx.strokeStyle = selected ? '#ffffff' : 'rgba(253, 224, 71, 0.85)';
          ctx.lineWidth = 1.4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(cx, cy, dr, 0, Math.PI * 2);
          ctx.fillStyle = '#dc2626';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : '#fde047';
          ctx.lineWidth = selected ? 2.2 : 1.6;
          ctx.stroke();

          // Siren beacon rays at top
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1.5;
          for (const ang of [-Math.PI / 2 - 0.5, -Math.PI / 2, -Math.PI / 2 + 0.5]) {
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(ang) * (dr + 3.2), cy + Math.sin(ang) * (dr + 3.2));
            ctx.lineTo(cx + Math.cos(ang) * (dr + 6.5), cy + Math.sin(ang) * (dr + 6.5));
            ctx.stroke();
          }

          // White cross
          const arm = dr * 0.52;
          const thick = Math.max(2, dr * 0.26);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(cx - arm, cy - thick / 2, arm * 2, thick);
          ctx.fillRect(cx - thick / 2, cy - arm, thick, arm * 2);
        } else if (isPatrolMedic) {
          // Patrol Medic: Rose-pink hexagon badge + white cross + side motion chevrons
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const ang = (Math.PI / 3) * i - Math.PI / 6;
            const hx = cx + Math.cos(ang) * (dr * 1.08);
            const hy = cy + Math.sin(ang) * (dr * 1.08);
            if (i === 0) ctx.moveTo(hx, hy);
            else ctx.lineTo(hx, hy);
          }
          ctx.closePath();
          ctx.fillStyle = '#e11d48';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : '#fda4af';
          ctx.lineWidth = selected ? 2.2 : 1.6;
          ctx.stroke();

          // White cross
          const arm = dr * 0.48;
          const thick = Math.max(2, dr * 0.25);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(cx - arm, cy - thick / 2, arm * 2, thick);
          ctx.fillRect(cx - thick / 2, cy - arm, thick, arm * 2);

          // Tiny patrol chevrons on left & right
          ctx.strokeStyle = '#ffe4e6';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(cx + dr + 2.5, cy - 3);
          ctx.lineTo(cx + dr + 5.5, cy);
          ctx.lineTo(cx + dr + 2.5, cy + 3);
          ctx.moveTo(cx - dr - 2.5, cy - 3);
          ctx.lineTo(cx - dr - 5.5, cy);
          ctx.lineTo(cx - dr - 2.5, cy + 3);
          ctx.stroke();
        } else if (g.mobile ?? true) {
          // Moving Patrol Guard: Tactical sky-blue diamond + crisp white double chevron (>>)
          ctx.beginPath();
          ctx.moveTo(cx, cy - dr * 1.1);
          ctx.lineTo(cx + dr * 1.1, cy);
          ctx.lineTo(cx, cy + dr * 1.1);
          ctx.lineTo(cx - dr * 1.1, cy);
          ctx.closePath();
          ctx.fillStyle = 'rgba(2, 132, 199, 0.88)';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : '#38bdf8';
          ctx.lineWidth = selected ? 2.2 : 1.7;
          ctx.stroke();

          // Inner double-chevron patrol arrows
          const ch = dr * 0.38;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx - ch * 0.9, cy - ch * 0.75);
          ctx.lineTo(cx - ch * 0.1, cy);
          ctx.lineTo(cx - ch * 0.9, cy + ch * 0.75);
          ctx.moveTo(cx + ch * 0.1, cy - ch * 0.75);
          ctx.lineTo(cx + ch * 0.9, cy);
          ctx.lineTo(cx + ch * 0.1, cy + ch * 0.75);
          ctx.stroke();
        } else {
          // Static Guard: Classic heater shield crest in deep teal + white center post emblem
          ctx.beginPath();
          ctx.moveTo(cx - dr * 0.88, cy - dr * 0.82);
          ctx.lineTo(cx + dr * 0.88, cy - dr * 0.82);
          ctx.lineTo(cx + dr * 0.88, cy + dr * 0.05);
          ctx.quadraticCurveTo(cx + dr * 0.75, cy + dr * 0.78, cx, cy + dr * 1.08);
          ctx.quadraticCurveTo(cx - dr * 0.75, cy + dr * 0.78, cx - dr * 0.88, cy + dr * 0.05);
          ctx.closePath();
          ctx.fillStyle = 'rgba(14, 116, 144, 0.9)';
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : '#22d3ee';
          ctx.lineWidth = selected ? 2.2 : 1.7;
          ctx.stroke();

          // Inner static shield emblem (vertical bar + center dot)
          ctx.beginPath();
          ctx.arc(cx, cy - dr * 0.08, Math.max(2, dr * 0.26), 0, Math.PI * 2);
          ctx.fillStyle = '#e0f2fe';
          ctx.fill();
        }

        // Radius resize handle when selected in Modify Mode
        if (singleSelected && isModifyMode) {
          const hx = cx + rPx;
          const hy = cy;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(hx - 4, hy - 4, 8, 8);
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(hx - 4, hy - 4, 8, 8);
          ctx.fillStyle = '#a5f3fc';
          ctx.font = '9px ui-monospace, monospace';
          ctx.fillText(`R=${g.radius}m`, hx + 7, hy + 3);
        }

        const isMobile = g.mobile ?? true;
        ctx.fillStyle = isMedic ? '#fda4af' : '#a5f3fc';
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(
          isStaticMedic
            ? 'MED POST'
            : isAlarmMedic
              ? 'ALARM MED'
              : isPatrolMedic
                ? 'PATROL MED'
                : isMobile
                  ? g.mode === 'redirect'
                    ? 'PATROL [DIR]'
                    : 'PATROL [THR]'
                  : g.mode === 'redirect'
                    ? 'STATIC [DIR]'
                    : 'STATIC [THR]',
          cx,
          cy + dr + 11,
        );
        ctx.textAlign = 'start';
      }

      // Stages (Modeled Shapes, Per-Corner Radii, Custom Extra Edges, Rotation, Resize)
      for (const s of simLayers.stages ? layout.stages : []) {
        const sw = s.width * scale;
        const sh = s.height * scale;
        const cx = offsetX + (s.x + s.width / 2) * scale;
        const cy = offsetY - (s.y + s.height / 2) * scale;
        const rot = s.rotation ?? 0;
        const shape = s.shape ?? 'rect';
        const crPx = (s.corner_radius ?? 0) * scale;
        const crListPx =
          s.corner_radii && s.corner_radii.length > 0
            ? s.corner_radii.map((r) => r * scale)
            : undefined;
        const customPx =
          s.custom_points && s.custom_points.length >= 3
            ? s.custom_points.map((p) => ({ x: p.x * scale, y: -p.y * scale }))
            : undefined;
        const selected = selectedSet.has(s.id);
        const singleSelected = selectedId === s.id;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-rot);

        const lx = -sw / 2;
        const ly = -sh / 2;

        traceStagePath(ctx, lx, ly, sw, sh, shape, crPx, crListPx, customPx);
        ctx.fillStyle = s.active ? 'rgba(228, 228, 231, 0.055)' : 'rgba(113, 113, 122, 0.035)';
        ctx.fill();

        // Clipped interior drafting pattern
        ctx.save();
        traceStagePath(ctx, lx, ly, sw, sh, shape, crPx, crListPx, customPx);
        ctx.clip();
        if (s.kind === 'tent') {
          ctx.beginPath();
          ctx.strokeStyle = s.active ? 'rgba(217, 70, 239, 0.32)' : 'rgba(113, 113, 122, 0.2)';
          ctx.lineWidth = 1;
          ctx.moveTo(lx, ly);
          ctx.lineTo(lx + sw, ly + sh);
          ctx.moveTo(lx + sw, ly);
          ctx.lineTo(lx, ly + sh);
          ctx.moveTo(0, ly);
          ctx.lineTo(0, ly + sh);
          ctx.moveTo(lx, 0);
          ctx.lineTo(lx + sw, 0);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.strokeStyle = !s.active
            ? 'rgba(113, 113, 122, 0.09)'
            : s.kind === 'vip'
              ? 'rgba(250, 204, 21, 0.22)'
              : 'rgba(165, 180, 252, 0.14)';
          ctx.lineWidth = 1;
          for (let d = -sh; d < sw + sh; d += 9) {
            ctx.moveTo(lx + d, ly);
            ctx.lineTo(lx + d - sh, ly + sh);
          }
          ctx.stroke();
        }
        ctx.restore();

        const borderCol = selected
          ? '#ffffff'
          : !s.active
            ? '#52525b'
            : s.kind === 'vip'
              ? '#eab308'
              : s.kind === 'tent'
                ? '#d946ef'
                : s.kind === 'second'
                  ? '#a78bfa'
                  : '#818cf8';
        traceStagePath(ctx, lx, ly, sw, sh, shape, crPx, crListPx, customPx);
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = selected ? 2.2 : 1.4;
        ctx.stroke();

        // Handles when single-selected in Modify Mode
        if (singleSelected && isModifyMode) {
          if (customPx) {
            // Custom multi-edge polygon: draggable vertices
            for (let i = 0; i < customPx.length; i++) {
              const a = customPx[i];
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(a.x - 4, a.y - 4, 8, 8);
              ctx.strokeStyle = '#3f3f46';
              ctx.lineWidth = 1.5;
              ctx.strokeRect(a.x - 4, a.y - 4, 8, 8);
            }
          } else {
            const corners = [
              [lx, ly],
              [lx + sw, ly],
              [lx, ly + sh],
              [lx + sw, ly + sh],
            ];
            for (const [hx, hy] of corners) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(hx - 4, hy - 4, 8, 8);
              ctx.strokeStyle = '#3f3f46';
              ctx.lineWidth = 1.5;
              ctx.strokeRect(hx - 4, hy - 4, 8, 8);
            }
          }

          // CAD Rotation Handle above top edge (Move & Modify Modes)
        }
        if (singleSelected && isMoveOrModify) {
          const topY = customPx ? Math.min(...customPx.map((p) => p.y)) : ly;
          const stemTop = topY - 18;
          ctx.beginPath();
          ctx.moveTo(0, topY);
          ctx.lineTo(0, stemTop);
          ctx.strokeStyle = '#a1a1aa';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, stemTop, 5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#52525b';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        // Dynamically fitted labels clipped strictly inside the stage box — always kept upright!
        ctx.save();
        traceStagePath(ctx, lx, ly, sw, sh, shape, crPx, crListPx, customPx);
        ctx.clip();
        ctx.rotate(rot);
        const isVerticalRot = Math.abs(Math.sin(rot)) > Math.abs(Math.cos(rot));
        const fitW = isVerticalRot ? sh : sw;
        const fitH = isVerticalRot ? sw : sh;
        drawFittedBoxLabels(
          ctx,
          s.name.toUpperCase(),
          `${s.width}×${s.height}m`,
          fitW,
          fitH,
          s.active ? '#f4f4f5' : '#71717a',
          '#a1a1aa',
        );
        ctx.restore();
        ctx.restore();
      }

      // Gates: Fence-like Queues, VIP Queues, and Off-Map Exit Portals
      const entryCountById = new Map<string, number>();
      if (telemetry?.entrance_counts) {
        for (const ec of telemetry.entrance_counts) {
          entryCountById.set(ec.id, ec.count);
        }
      }

      for (const g of simLayers.fences ? layout.gates : []) {
        const cx = offsetX + g.x * scale;
        const cy = offsetY - g.y * scale;
        const rot = g.rotation ?? 0;
        const selected = selectedSet.has(g.id);
        const singleSelected = selectedId === g.id;
        const halfH = Math.max(10, (g.width * scale) / 2);
        const isVipQ = g.kind === 'vip_entrance';
        const isExit = g.kind === 'exit';
        const isSpawn = g.kind === 'spawn';
        const isParking = g.kind === 'parking';
        const accent = isVipQ
          ? '#eab308'
          : isExit
            ? '#fb7185'
            : isParking
              ? '#60a5fa'
              : isSpawn
                ? '#38bdf8'
                : '#22c55e';

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(-rot);

        if (isParking) {
          // Architectural Parking Lot pad with painted stall bays and bold P badge
          const lotDepth = Math.max(18, Math.min(halfH * 0.9, scale * 6.5));
          ctx.fillStyle = 'rgba(59, 130, 246, 0.14)';
          ctx.beginPath();
          ctx.roundRect(-lotDepth, -halfH, lotDepth * 2, halfH * 2, 4);
          ctx.fill();
          ctx.strokeStyle = selected ? '#ffffff' : accent;
          ctx.lineWidth = selected ? 2 : 1.4;
          ctx.stroke();

          // Painted parking bay dividers along both sides of the lot
          const bayStep = Math.max(8, scale * 2.4);
          const stallLen = lotDepth * 0.48;
          ctx.strokeStyle = 'rgba(147, 197, 253, 0.45)';
          ctx.lineWidth = 1;
          for (let by = -halfH + bayStep; by < halfH - bayStep * 0.4; by += bayStep) {
            ctx.beginPath();
            ctx.moveTo(-lotDepth + 2, by);
            ctx.lineTo(-lotDepth + stallLen, by);
            ctx.moveTo(lotDepth - 2, by);
            ctx.lineTo(lotDepth - stallLen, by);
            ctx.stroke();
          }

          // Centered blue P sign
          const badgeR = Math.max(7, Math.min(11, lotDepth * 0.42));
          ctx.fillStyle = selected ? '#ffffff' : '#2563eb';
          ctx.beginPath();
          ctx.roundRect(-badgeR, -badgeR, badgeR * 2, badgeR * 2, 3);
          ctx.fill();
          ctx.fillStyle = selected ? '#1e3a8a' : '#ffffff';
          ctx.font = `700 ${Math.round(badgeR * 1.35)}px ui-sans-serif, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('P', 0, 0.5);
        } else if (isSpawn) {
          // Spawn Point: arrival pad with inward arrows (people appear here)
          const barW = Math.max(6, scale * 1.2);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
          ctx.beginPath();
          ctx.roundRect(-barW, -halfH, barW * 2, halfH * 2, 4);
          ctx.fill();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = selected ? '#ffffff' : accent;
          ctx.lineWidth = selected ? 2 : 1.4;
          ctx.stroke();
          ctx.setLineDash([]);
          for (const ay of [-halfH * 0.45, 0, halfH * 0.45]) {
            ctx.beginPath();
            ctx.moveTo(-barW + 2, ay);
            ctx.lineTo(barW - 4, ay);
            ctx.strokeStyle = selected ? '#ffffff' : '#7dd3fc';
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(barW, ay);
            ctx.lineTo(barW - 6, ay - 3.5);
            ctx.lineTo(barW - 6, ay + 3.5);
            ctx.closePath();
            ctx.fillStyle = selected ? '#ffffff' : '#7dd3fc';
            ctx.fill();
          }
        } else if (isExit) {
          // Open Off-Map Exit Portal with outward arrows
          const barW = Math.max(5, scale * 0.65);
          ctx.fillStyle = 'rgba(251, 113, 133, 0.14)';
          ctx.fillRect(-barW, -halfH, barW * 2, halfH * 2);
          ctx.beginPath();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = selected ? '#ffffff' : accent;
          ctx.lineWidth = selected ? 2 : 1.4;
          ctx.moveTo(0, -halfH);
          ctx.lineTo(0, halfH);
          ctx.stroke();
          ctx.setLineDash([]);

          // Outward exit arrows pointing off-map (+X)
          for (const ay of [-halfH * 0.4, 0, halfH * 0.4]) {
            ctx.beginPath();
            ctx.moveTo(-4, ay);
            ctx.lineTo(8, ay);
            ctx.strokeStyle = selected ? '#ffffff' : '#fda4af';
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(11, ay);
            ctx.lineTo(5, ay - 3);
            ctx.lineTo(5, ay + 3);
            ctx.closePath();
            ctx.fillStyle = selected ? '#ffffff' : '#fda4af';
            ctx.fill();
          }
        } else {
          // Fence-like Queue (green) / VIP Queue (gold): solid fence wings on both sides + central gate chute
          const gapH = Math.min(halfH * 0.48, Math.max(6, scale * 1.6));
          const wingStroke = selected ? '#ffffff' : isVipQ ? '#eab308' : '#22c55e';
          const tickStroke = selected ? '#ffffff' : isVipQ ? '#fde047' : '#4ade80';

          // Subtle passage zone tint
          ctx.fillStyle = isVipQ ? 'rgba(234, 179, 8, 0.14)' : 'rgba(34, 197, 94, 0.14)';
          ctx.fillRect(-5, -gapH, 10, gapH * 2);

          // Top & bottom solid fence wings
          ctx.beginPath();
          ctx.strokeStyle = wingStroke;
          ctx.lineWidth = selected ? 3 : 2.6;
          ctx.moveTo(0, -halfH);
          ctx.lineTo(0, -gapH);
          ctx.moveTo(0, gapH);
          ctx.lineTo(0, halfH);
          ctx.stroke();

          // Architectural fence post ticks along both wings
          ctx.beginPath();
          ctx.strokeStyle = tickStroke;
          ctx.lineWidth = 1.3;
          const wingLen = halfH - gapH;
          const postCount = Math.max(1, Math.floor(wingLen / Math.max(8, scale * 2.5)));
          for (let p = 0; p <= postCount; p++) {
            const frac = p / postCount;
            const yTop = -halfH + frac * wingLen;
            const yBot = gapH + frac * wingLen;
            ctx.moveTo(-3.5, yTop);
            ctx.lineTo(3.5, yTop);
            ctx.moveTo(-3.5, yBot);
            ctx.lineTo(3.5, yBot);
          }
          ctx.stroke();

          // Fence-connectable end post nodes at top & bottom ends
          for (const ey of [-halfH, halfH]) {
            ctx.beginPath();
            ctx.arc(0, ey, 3.2, 0, Math.PI * 2);
            ctx.fillStyle = selected ? '#ffffff' : tickStroke;
            ctx.fill();
          }

          // Gate pillar caps flanking the opening
          ctx.fillStyle = selected ? '#ffffff' : accent;
          ctx.fillRect(-3, -gapH - 2, 6, 4);
          ctx.fillRect(-3, gapH - 2, 6, 4);

          // Central queue stanchion rails + entry arrow (+X)
          const chuteLen = Math.max(12, scale * 2.1);
          ctx.beginPath();
          ctx.strokeStyle = selected ? '#ffffff' : accent;
          ctx.lineWidth = 1.4;
          ctx.moveTo(-chuteLen, -3.5);
          ctx.lineTo(chuteLen * 0.45, -3.5);
          ctx.moveTo(-chuteLen, 3.5);
          ctx.lineTo(chuteLen * 0.45, 3.5);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(chuteLen * 0.45 + 6, 0);
          ctx.lineTo(chuteLen * 0.45 - 1, -3.5);
          ctx.lineTo(chuteLen * 0.45 - 1, 3.5);
          ctx.closePath();
          ctx.fillStyle = selected ? '#ffffff' : accent;
          ctx.fill();
        }

        if (singleSelected && isModifyMode) {
          // Width handle on bottom end
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(-4, halfH - 4, 8, 8);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(-4, halfH - 4, 8, 8);
        }

        if (singleSelected && isMoveOrModify) {
          // Rotation handle above top end
          const stemTop = -halfH - 16;
          ctx.beginPath();
          ctx.moveTo(0, -halfH);
          ctx.lineTo(0, stemTop);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, stemTop, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        // Keep gate label upright regardless of rotation
        ctx.save();
        ctx.translate(0, -halfH - 8);
        ctx.rotate(rot);
        ctx.fillStyle = accent;
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const gateEntries = entryCountById.get(g.id);
        const gateCountSuffix =
          !isExit && (mode === 'simulate' || (gateEntries !== undefined && gateEntries > 0))
            ? ` · ${gateEntries ?? 0} IN`
            : '';
        ctx.fillText(
          (isVipQ
            ? `VIP QUEUE ${g.width}m`
            : isExit
              ? `EXIT ${g.width}m`
              : isSpawn
                ? `${/entrance/i.test(g.name || '') ? g.name.toUpperCase() : `ENTRANCE · ${(g.name || '').toUpperCase()}`} · ${g.spawn_rate} p/s`
                : `QUEUE ${g.width}m`) + gateCountSuffix,
          0,
          0,
        );
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
        ctx.restore();
        ctx.restore();
      }

      // Fences (Schematic CAD Barrier Line + Post Ticks + Individual Selected Edge Highlight)
      for (const f of simLayers.fences ? layout.fences : []) {
        if (f.points.length < 2) continue;
        const selected = selectedSet.has(f.id);
        const singleSelected = selectedId === f.id;
        ctx.lineCap = 'butt';
        ctx.lineJoin = 'miter';

        for (let i = 0; i < f.points.length - 1; i++) {
          const a = f.points[i];
          const b = f.points[i + 1];
          const isSelectedEdge =
            selectedEdge != null &&
            selectedEdge.fenceId === f.id &&
            selectedEdge.edgeIndex === i;

          const ax = offsetX + a.x * scale;
          const ay = offsetY - a.y * scale;
          const bx = offsetX + b.x * scale;
          const by = offsetY - b.y * scale;

          const isQueueEdge = f.kind === 'queue';
          const isVipQueueEdge = f.kind === 'vip_queue';
          const isVipFence = Boolean(f.vip) || isVipQueueEdge;
          if (isSelectedEdge) {
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.32)';
            ctx.lineWidth = 9;
            ctx.stroke();
          } else if (isQueueEdge || isVipQueueEdge) {
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = isQueueEdge ? 'rgba(34, 197, 94, 0.24)' : 'rgba(234, 179, 8, 0.24)';
            ctx.lineWidth = 8;
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          if (isQueueEdge || isVipQueueEdge) {
            ctx.setLineDash([7, 4]);
          }
          ctx.strokeStyle = isSelectedEdge
            ? '#38bdf8'
            : selected
              ? '#ffffff'
              : isQueueEdge
                ? '#22c55e'
                : isVipFence
                  ? '#eab308'
                  : '#d4d4d8';
          ctx.lineWidth = isSelectedEdge ? 4 : selected ? 3 : isQueueEdge || isVipFence ? 2.8 : 2.2;
          ctx.stroke();
          ctx.setLineDash([]);

          // Architectural fence post tick marks every ~4m (strictly perpendicular in screen space)
          const segLen = Math.hypot(b.x - a.x, b.y - a.y);
          const screenLen = Math.hypot(bx - ax, by - ay);
          if (segLen > 1 && screenLen > 1 && scale >= 4) {
            const nx = -(by - ay) / screenLen;
            const ny = (bx - ax) / screenLen;
            const tickSpacing = isQueueEdge || isVipQueueEdge ? 2.2 : 4;
            const tickHalf = isQueueEdge || isVipQueueEdge ? 5 : 3.5;
            const ticks = Math.floor(segLen / tickSpacing);
            ctx.beginPath();
            ctx.strokeStyle = isSelectedEdge
              ? '#7dd3fc'
              : selected
                ? '#ffffff'
                : isQueueEdge
                  ? '#4ade80'
                  : isVipFence
                    ? '#fde047'
                    : '#a1a1aa';
            ctx.lineWidth = isQueueEdge || isVipQueueEdge ? 1.4 : 1.2;
            for (let t = 1; t <= ticks; t++) {
              const frac = (t * tickSpacing) / segLen;
              if (frac >= 0.96) break;
              const tx = ax + (bx - ax) * frac;
              const ty = ay + (by - ay) * frac;
              ctx.moveTo(tx - nx * tickHalf, ty - ny * tickHalf);
              ctx.lineTo(tx + nx * tickHalf, ty + ny * tickHalf);
            }
            ctx.stroke();
          }

          // Crisp QUEUE / VIP QUEUE badge on queue gate edges (with live entrance count & length-based capacity)
          if ((isQueueEdge || isVipQueueEdge) && screenLen > 16 && scale >= 3) {
            const mx = (ax + bx) / 2;
            const my = (ay + by) / 2;
            const entries = entryCountById.get(f.id) ?? 0;
            const cap = Math.max(5, Math.round(segLen * 3));
            const baseLabel = isVipQueueEdge ? 'VIP QUEUE' : 'QUEUE';
            const label =
              mode === 'simulate' || entries > 0
                ? `${baseLabel} · ${entries} (cap ${cap})`
                : `${baseLabel} ${segLen.toFixed(1)}m · cap ${cap}`;
            ctx.font = '700 9px ui-monospace, monospace';
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = isVipQueueEdge ? 'rgba(66, 32, 6, 0.9)' : 'rgba(5, 46, 22, 0.9)';
            ctx.fillRect(mx - tw / 2 - 5, my - 16, tw + 10, 13);
            ctx.strokeStyle = isVipQueueEdge ? '#eab308' : '#22c55e';
            ctx.lineWidth = 1;
            ctx.strokeRect(mx - tw / 2 - 5, my - 16, tw + 10, 13);
            ctx.fillStyle = isVipQueueEdge ? '#fde047' : '#86efac';
            ctx.textAlign = 'center';
            ctx.fillText(label, mx, my - 6);
            ctx.textAlign = 'start';
          }

          // Midpoint '+' split handle on hovered or selected fence edge in Edit Mode
          const isHoveredEdge =
            isModifyMode &&
            hoverEdgeRef.current != null &&
            hoverEdgeRef.current.fenceId === f.id &&
            hoverEdgeRef.current.edgeIndex === i;
          if ((isSelectedEdge || isHoveredEdge) && isModifyMode) {
            const mx = (ax + bx) / 2;
            const my = (ay + by) / 2;
            const nearMid =
              hoverScreenRef.current != null &&
              Math.hypot(hoverScreenRef.current.x - mx, hoverScreenRef.current.y - my) <= 9;
            const r = nearMid ? 5.5 : isSelectedEdge ? 4.8 : 4.2;
            ctx.beginPath();
            ctx.arc(mx, my, r, 0, Math.PI * 2);
            ctx.fillStyle = nearMid
              ? 'rgba(14, 116, 144, 0.92)'
              : isSelectedEdge
                ? 'rgba(37, 37, 38, 0.9)'
                : 'rgba(24, 24, 27, 0.65)';
            ctx.fill();
            ctx.strokeStyle = nearMid
              ? '#38bdf8'
              : isSelectedEdge
                ? 'rgba(56, 189, 248, 0.85)'
                : 'rgba(148, 163, 184, 0.5)';
            ctx.lineWidth = nearMid ? 1.5 : 1.1;
            ctx.stroke();
            ctx.fillStyle = nearMid
              ? '#f0f9ff'
              : isSelectedEdge
                ? '#e0f2fe'
                : 'rgba(226, 232, 240, 0.78)';
            ctx.font = '600 9px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('+', mx, my + 3);
            ctx.textAlign = 'start';
          }
        }

        // Vertex handles (highlighted on selected edge or in Modify Mode)
        for (let i = 0; i < f.points.length; i++) {
          const pt = f.points[i];
          const px = offsetX + pt.x * scale;
          const py = offsetY - pt.y * scale;
          const onSelEdge =
            selectedEdge != null &&
            selectedEdge.fenceId === f.id &&
            (i === selectedEdge.edgeIndex || i === selectedEdge.edgeIndex + 1);
          const showHandle = (selected || onSelEdge) && mode === 'edit';
          const isQueueNode = f.kind === 'queue';
          const isVipQueueNode = f.kind === 'vip_queue';
          ctx.beginPath();
          ctx.arc(px, py, showHandle ? 5.5 : isQueueNode || isVipQueueNode ? 3.8 : 2.8, 0, Math.PI * 2);
          ctx.fillStyle = showHandle
            ? '#ffffff'
            : onSelEdge
              ? '#7dd3fc'
              : isQueueNode
                ? '#4ade80'
                : isVipQueueNode
                  ? '#fde047'
                  : '#fde68a';
          ctx.fill();
          if (showHandle) {
            ctx.strokeStyle = onSelEdge ? '#38bdf8' : isQueueNode ? '#22c55e' : '#f59e0b';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }

        // Midpoint '+' split handles when whole fence single-selected in Modify Mode
        if (singleSelected && isModifyMode) {
          for (let i = 0; i < f.points.length - 1; i++) {
            const a = f.points[i];
            const b = f.points[i + 1];
            const mx = offsetX + ((a.x + b.x) / 2) * scale;
            const my = offsetY - ((a.y + b.y) / 2) * scale;
            ctx.beginPath();
            ctx.arc(mx, my, 5, 0, Math.PI * 2);
            ctx.fillStyle = '#0f172a';
            ctx.fill();
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = '#fde68a';
            ctx.font = '700 10px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('+', mx, my + 3.5);
            ctx.textAlign = 'start';
          }
        }
      }

      // Active Fence / Queue Draft Preview (with live length + angle CAD readout + overlap check)
      const isQueueDrawTool = activeTool === 'gate_entrance' || activeTool === 'gate_vip';
      const isVipQueueDrawTool = activeTool === 'gate_vip';
      if (mode === 'edit' && (activeTool === 'fence' || isQueueDrawTool) && fenceDraftRef.current.length === 0) {
        const hover = hoverWorldRef.current;
        if (hover) {
          const nodeSnap = findEndpointSnap(layout, hover, 0.35);
          if (nodeSnap) {
            const ax = offsetX + nodeSnap.x * scale;
            const ay = offsetY - nodeSnap.y * scale;
            ctx.beginPath();
            ctx.arc(ax, ay, 8, 0, Math.PI * 2);
            ctx.fillStyle = isQueueDrawTool
              ? isVipQueueDrawTool
                ? 'rgba(234, 179, 8, 0.25)'
                : 'rgba(34, 197, 94, 0.25)'
              : 'rgba(251, 191, 36, 0.22)';
            ctx.fill();
            ctx.strokeStyle = isQueueDrawTool ? (isVipQueueDrawTool ? '#eab308' : '#22c55e') : '#fbbf24';
            ctx.lineWidth = 2.2;
            ctx.stroke();
            ctx.fillStyle = isQueueDrawTool ? (isVipQueueDrawTool ? '#fde047' : '#86efac') : '#fde68a';
            ctx.font = '700 9px ui-monospace, monospace';
            ctx.fillText(isQueueDrawTool ? 'NODE A' : 'APPEND', ax + 10, ay - 6);
          }
        }
      }

      if (mode === 'edit' && fenceDraftRef.current.length > 0) {
        const pts = fenceDraftRef.current;
        const hover = hoverWorldRef.current;
        const last = pts[pts.length - 1];
        const overlapsFence =
          hover != null && segmentCrossesAnyFence(last, hover, layout, pts);

        // Draw already-placed draft segments
        if (pts.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(offsetX + pts[0].x * scale, offsetY - pts[0].y * scale);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(offsetX + pts[i].x * scale, offsetY - pts[i].y * scale);
          }
          ctx.strokeStyle = '#fcd34d';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }

        // Green CLOSE ring on fence starting point (or opposite endpoint when appending to an existing fence)
        const appendTarget = appendFenceTargetRef.current;
        const appendFence = appendTarget
          ? layout.fences.find((f) => f.id === appendTarget.fenceId)
          : null;
        const closePt =
          appendFence && appendTarget && pts.length >= 2
            ? appendTarget.end === 'end'
              ? appendFence.points[0]
              : appendFence.points[appendFence.points.length - 1]
            : pts.length >= 3
              ? pts[0]
              : null;

        if (closePt) {
          const sx = offsetX + closePt.x * scale;
          const sy = offsetY - closePt.y * scale;
          const nearStart =
            hover != null && Math.hypot(hover.x - closePt.x, hover.y - closePt.y) <= 2.8;
          ctx.beginPath();
          ctx.arc(sx, sy, nearStart ? 8 : 5.5, 0, Math.PI * 2);
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = nearStart ? 2.4 : 1.5;
          ctx.stroke();
          if (nearStart) {
            ctx.fillStyle = '#86efac';
            ctx.font = '700 9px ui-monospace, monospace';
            ctx.fillText('CLOSE', sx + 10, sy - 6);
          }
        } else if (hover && pts.length >= 1) {
          const joinHit = findOpenFenceEndpoint(layout, hover, 0.35);
          if (joinHit && joinHit.fenceId !== appendTarget?.fenceId) {
            const jx = offsetX + joinHit.point.x * scale;
            const jy = offsetY - joinHit.point.y * scale;
            ctx.beginPath();
            ctx.arc(jx, jy, 8, 0, Math.PI * 2);
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 2.2;
            ctx.stroke();
            ctx.fillStyle = '#7dd3fc';
            ctx.font = '700 9px ui-monospace, monospace';
            ctx.fillText('JOIN', jx + 10, jy - 6);
          }
        }

        // Draw live preview segment (green for Queue, gold for VIP Queue, amber for Fence, red if crossing)
        if (hover) {
          ctx.beginPath();
          ctx.moveTo(offsetX + last.x * scale, offsetY - last.y * scale);
          ctx.lineTo(offsetX + hover.x * scale, offsetY - hover.y * scale);
          ctx.setLineDash([6, 4]);
          const draftColor = isQueueDrawTool
            ? isVipQueueDrawTool
              ? '#eab308'
              : '#22c55e'
            : '#fcd34d';
          ctx.strokeStyle = overlapsFence ? '#ef4444' : draftColor;
          ctx.lineWidth = overlapsFence ? 2.8 : isQueueDrawTool ? 2.8 : 2.2;
          ctx.stroke();
          ctx.setLineDash([]);

          const segLen = Math.hypot(hover.x - last.x, hover.y - last.y);
          const ang = Math.round((Math.atan2(hover.y - last.y, hover.x - last.x) * 180) / Math.PI);
          const mx = offsetX + ((last.x + hover.x) / 2) * scale;
          const my = offsetY - ((last.y + hover.y) / 2) * scale;
          if (isQueueDrawTool) {
            // Subtle 5m default gate size reference ring around Node A
            ctx.beginPath();
            ctx.setLineDash([3, 4]);
            ctx.arc(offsetX + last.x * scale, offsetY - last.y * scale, 5 * scale, 0, Math.PI * 2);
            ctx.strokeStyle = isVipQueueDrawTool
              ? 'rgba(234, 179, 8, 0.28)'
              : 'rgba(34, 197, 94, 0.28)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.fillStyle = overlapsFence
            ? '#fca5a5'
            : isQueueDrawTool
              ? isVipQueueDrawTool
                ? '#fde047'
                : '#86efac'
              : '#e4e4e7';
          ctx.font = '600 11px ui-monospace, monospace';
          const prefix = isQueueDrawTool ? (isVipQueueDrawTool ? 'VIP QUEUE ' : 'QUEUE ') : '';
          const capSuffix = isQueueDrawTool ? ` · cap ${Math.max(5, Math.round(segLen * 3))}` : '';
          ctx.fillText(
            overlapsFence ? 'BLOCKED' : `${prefix}${segLen.toFixed(1)}m ∠${ang}°${capSuffix}`,
            mx + 6,
            my - 6,
          );

          // Crisp CAD Ortho alignment guide when segment is horizontal or vertical
          if (store.orthoMode && segLen > 0.1) {
            ctx.beginPath();
            ctx.setLineDash([3, 4]);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
            ctx.lineWidth = 1;
            if (Math.abs(hover.y - last.y) < 0.01) {
              const ly = offsetY - last.y * scale;
              ctx.moveTo(0, ly);
              ctx.lineTo(w, ly);
            } else if (Math.abs(hover.x - last.x) < 0.01) {
              const lx = offsetX + last.x * scale;
              ctx.moveTo(lx, 0);
              ctx.lineTo(lx, h);
            }
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
      }

      // Green AutoCAD OSNAP Endpoint Indicator
      if (
        mode === 'edit' &&
        (activeTool === 'fence' || activeTool === 'gate_entrance' || activeTool === 'gate_vip') &&
        osnapPointRef.current
      ) {
        const sp = osnapPointRef.current;
        const sx = offsetX + sp.x * scale;
        const sy = offsetY - sp.y * scale;
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 2;
        ctx.strokeRect(sx - 5, sy - 5, 10, 10);
      }

      // Live CAD Parallel & Vertex-Symmetry Guides (Edit Mode)
      if (mode === 'edit') {
        const { parallel, symmetry } = cadGuidesRef.current;
        if (parallel) {
          const rAx = offsetX + parallel.refA.x * scale;
          const rAy = offsetY - parallel.refA.y * scale;
          const rBx = offsetX + parallel.refB.x * scale;
          const rBy = offsetY - parallel.refB.y * scale;
          const aAx = offsetX + parallel.activeA.x * scale;
          const aAy = offsetY - parallel.activeA.y * scale;
          const aBx = offsetX + parallel.activeB.x * scale;
          const aBy = offsetY - parallel.activeB.y * scale;

          // Glow highlight on reference edge
          ctx.beginPath();
          ctx.moveTo(rAx, rAy);
          ctx.lineTo(rBx, rBy);
          ctx.strokeStyle = 'rgba(34, 211, 238, 0.35)';
          ctx.lineWidth = 7;
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(rAx, rAy);
          ctx.lineTo(rBx, rBy);
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 2.2;
          ctx.stroke();

          // Highlight on active parallel edge
          ctx.beginPath();
          ctx.moveTo(aAx, aAy);
          ctx.lineTo(aBx, aBy);
          ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
          ctx.lineWidth = 5;
          ctx.stroke();

          // '∥' badge at midpoint of reference edge
          const rmx = (rAx + rBx) * 0.5;
          const rmy = (rAy + rBy) * 0.5;
          ctx.fillStyle = 'rgba(8, 51, 68, 0.92)';
          ctx.fillRect(rmx - 9, rmy - 15, 18, 13);
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 1;
          ctx.strokeRect(rmx - 9, rmy - 15, 18, 13);
          ctx.fillStyle = '#67e8f9';
          ctx.font = '700 10px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('∥', rmx, rmy - 5);

          // '∥ PARALLEL' / '∥ MID' pill near active edge
          const amx = (aAx + aBx) * 0.5;
          const amy = (aAy + aBy) * 0.5;
          const pLabel = parallel.label;
          ctx.font = '700 9px ui-monospace, monospace';
          const pw = ctx.measureText(pLabel).width;
          ctx.fillStyle = 'rgba(8, 51, 68, 0.92)';
          ctx.fillRect(amx - pw / 2 - 5, amy + 6, pw + 10, 14);
          ctx.strokeStyle = '#22d3ee';
          ctx.strokeRect(amx - pw / 2 - 5, amy + 6, pw + 10, 14);
          ctx.fillStyle = '#a5f3fc';
          ctx.fillText(pLabel, amx, amy + 16);
          ctx.textAlign = 'start';

          // Dashed perpendicular guide line when snapped to the midpoint of the parallel reference edge
          if (parallel.midSnap) {
            const mRefX = offsetX + parallel.midSnap.refMid.x * scale;
            const mRefY = offsetY - parallel.midSnap.refMid.y * scale;
            const mActX = offsetX + parallel.midSnap.activePt.x * scale;
            const mActY = offsetY - parallel.midSnap.activePt.y * scale;
            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(mRefX, mRefY);
            ctx.lineTo(mActX, mActY);
            ctx.strokeStyle = 'rgba(34, 211, 238, 0.8)';
            ctx.lineWidth = 1.4;
            ctx.stroke();
            ctx.setLineDash([]);

            // Midpoint triangle marker on reference edge
            ctx.beginPath();
            ctx.moveTo(mRefX, mRefY - 5);
            ctx.lineTo(mRefX + 5, mRefY + 4);
            ctx.lineTo(mRefX - 5, mRefY + 4);
            ctx.closePath();
            ctx.fillStyle = 'rgba(8, 51, 68, 0.95)';
            ctx.fill();
            ctx.strokeStyle = '#22d3ee';
            ctx.lineWidth = 1.6;
            ctx.stroke();

            // Snapped ring on active point
            ctx.beginPath();
            ctx.arc(mActX, mActY, 5.5, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(34, 211, 238, 0.32)';
            ctx.fill();
            ctx.strokeStyle = '#67e8f9';
            ctx.lineWidth = 1.8;
            ctx.stroke();
            ctx.restore();
          }
        }

        if (symmetry) {
          const px = offsetX + symmetry.pivot.x * scale;
          const py = offsetY - symmetry.pivot.y * scale;
          const ax = offsetX + symmetry.mirrorA.x * scale;
          const ay = offsetY - symmetry.mirrorA.y * scale;
          const bx = offsetX + symmetry.mirrorB.x * scale;
          const by = offsetY - symmetry.mirrorB.y * scale;

          // Symmetry axis line through pivot vertex
          ctx.save();
          ctx.setLineDash([5, 5]);
          ctx.strokeStyle = 'rgba(232, 121, 249, 0.55)';
          ctx.lineWidth = 1.4;
          if (symmetry.axis === 'vertical') {
            ctx.beginPath();
            ctx.moveTo(px, 0);
            ctx.lineTo(px, h);
            ctx.stroke();
          } else if (symmetry.axis === 'horizontal') {
            ctx.beginPath();
            ctx.moveTo(0, py);
            ctx.lineTo(w, py);
            ctx.stroke();
          }

          // Mirror distance lines connecting mirrorA <-> mirrorB (or mirrorA <-> pivot <-> mirrorB)
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = 'rgba(240, 171, 252, 0.72)';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          if (symmetry.axis === 'point') {
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
          } else {
            const axisPtX = symmetry.axis === 'vertical' ? px : (ax + bx) * 0.5;
            const axisPtY = symmetry.axis === 'horizontal' ? py : (ay + by) * 0.5;
            ctx.moveTo(ax, ay);
            ctx.lineTo(axisPtX, axisPtY);
            ctx.lineTo(bx, by);
          }
          ctx.stroke();
          ctx.setLineDash([]);

          // Equal-distance double tick marks on both halves
          const midAxisX =
            symmetry.axis === 'vertical'
              ? px
              : symmetry.axis === 'horizontal'
                ? (ax + bx) * 0.5
                : px;
          const midAxisY =
            symmetry.axis === 'horizontal'
              ? py
              : symmetry.axis === 'vertical'
                ? (ay + by) * 0.5
                : py;
          const drawEqualTick = (x1: number, y1: number, x2: number, y2: number) => {
            const l = Math.hypot(x2 - x1, y2 - y1);
            if (l < 16) return;
            const mx = (x1 + x2) * 0.5;
            const my = (y1 + y2) * 0.5;
            const nx = -(y2 - y1) / l;
            const ny = (x2 - x1) / l;
            const tx = (x2 - x1) / l;
            const ty = (y2 - y1) / l;
            ctx.beginPath();
            ctx.strokeStyle = '#f0abfc';
            ctx.lineWidth = 1.4;
            for (const off of [-2, 2]) {
              ctx.moveTo(mx + tx * off - nx * 4, my + ty * off - ny * 4);
              ctx.lineTo(mx + tx * off + nx * 4, my + ty * off + ny * 4);
            }
            ctx.stroke();
          };
          drawEqualTick(ax, ay, midAxisX, midAxisY);
          drawEqualTick(midAxisX, midAxisY, bx, by);

          // Diamond marker on pivot vertex
          ctx.beginPath();
          ctx.moveTo(px, py - 6.5);
          ctx.lineTo(px + 6.5, py);
          ctx.lineTo(px, py + 6.5);
          ctx.lineTo(px - 6.5, py);
          ctx.closePath();
          ctx.fillStyle = 'rgba(112, 26, 117, 0.9)';
          ctx.fill();
          ctx.strokeStyle = '#e879f9';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          // Hollow ring on mirrorA, filled ring on snapped mirrorB
          ctx.beginPath();
          ctx.arc(ax, ay, 5.5, 0, Math.PI * 2);
          ctx.strokeStyle = '#e879f9';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(bx, by, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(232, 121, 249, 0.35)';
          ctx.fill();
          ctx.strokeStyle = '#f0abfc';
          ctx.lineWidth = 2;
          ctx.stroke();

          // 'SYM' badge near pivot
          const symLabel =
            symmetry.axis === 'vertical'
              ? 'SYM X'
              : symmetry.axis === 'horizontal'
                ? 'SYM Y'
                : 'SYM PT';
          ctx.font = '700 9px ui-monospace, monospace';
          const sw = ctx.measureText(symLabel).width;
          ctx.fillStyle = 'rgba(74, 4, 78, 0.92)';
          ctx.fillRect(px + 9, py - 15, sw + 8, 13);
          ctx.strokeStyle = '#e879f9';
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 9, py - 15, sw + 8, 13);
          ctx.fillStyle = '#f5d0fe';
          ctx.fillText(symLabel, px + 13, py - 5);
          ctx.restore();
        }
      }

      // Crowd Agents (Simulate Mode — color-batched & viewport-culled for 60 FPS with 10k+ agents)
      if (mode === 'simulate' && simLayers.crowd && frame && frame.agentCount > 0) {
        const dotR = Math.max(2.0, scale * 0.28);
        const dotSize = dotR * 2;
        const positions = frame.positions;
        const states = frame.states;
        const personalities = frame.personalities;
        const count = frame.agentCount;
        const byPersonality = colorMode === 'personality';

        // 10 fixed color buckets -> 10 single batched ctx.fill() calls instead of N fillStyle switches
        const palette = [
          '#ef4444', // 0: panic / incident
          '#2dd4bf', // 1: personality calm
          '#cbd5e1', // 2: personality neutral
          '#e879f9', // 3: personality energetic
          '#34d399', // 4: ad spot
          '#fb923c', // 5: calming / at risk
          '#fb7185', // 6: evacuating
          '#fde047', // 7: VIP queuing
          '#a78bfa', // 8: GA queuing
          '#facc15', // 9: VIP normal
          '#38bdf8', // 10: GA normal
        ];
        const buckets: number[][] = Array.from({ length: palette.length }, () => []);

        // Smoothly interpolate between consecutive 30Hz WebSocket frames for 60/120Hz ProMotion displays
        const prev = simClient.prevFrame;
        const canInterp =
          prev !== null &&
          prev.agentCount === count &&
          simClient.frameTimestamp > 0 &&
          Math.abs(frame.simTimeSec - prev.simTimeSec) > 1e-4;
        const interpAlpha = canInterp
          ? Math.min(1, Math.max(0, (performance.now() - simClient.frameTimestamp) / Math.max(16, simClient.frameIntervalMs)))
          : 1;
        const prevPos = canInterp ? prev.positions : null;

        for (let i = 0; i < count; i++) {
          let wx = positions[i * 2];
          let wy = positions[i * 2 + 1];
          if (prevPos && interpAlpha < 0.999) {
            const px = prevPos[i * 2];
            const py = prevPos[i * 2 + 1];
            const dx = wx - px;
            const dy = wy - py;
            if (dx * dx + dy * dy < 16.0) {
              wx = px + dx * interpAlpha;
              wy = py + dy * interpAlpha;
            }
          }
          const ax = offsetX + wx * scale;
          const ay = offsetY - wy * scale;
          // Frustum cull offscreen agents
          if (ax < -dotR || ax > w + dotR || ay < -dotR || ay > h + dotR) continue;

          const rawState = states[i];
          const isVip = (rawState & 0x80) !== 0;
          const st = rawState & 0x7f;

          let bucket = 10;
          if (st === 3) bucket = 0;
          else if (byPersonality) {
            const pers = personalities[i];
            bucket = pers < 85 ? 1 : pers < 170 ? 2 : 3;
          } else if (st === 1) bucket = 4;
          else if (st === 2 || st === 6) bucket = 5;
          else if (st === 4) bucket = 6;
          else if (st === 5) bucket = isVip ? 7 : 8;
          else bucket = isVip ? 9 : 10;

          const b = buckets[bucket];
          b.push(ax - dotR, ay - dotR);
        }

        for (let bIdx = 0; bIdx < buckets.length; bIdx++) {
          const coords = buckets[bIdx];
          if (coords.length === 0) continue;
          ctx.fillStyle = palette[bIdx];
          ctx.beginPath();
          for (let j = 0; j < coords.length; j += 2) {
            ctx.rect(coords[j], coords[j + 1], dotSize, dotSize);
          }
          ctx.fill();
        }
      }

      // Optional Thermal Heatmap Filter Overlay (Simulate Mode — broad, zero-alloc, separable-blurred LUT)
      if (
        mode === 'simulate' &&
        showHeatmap &&
        frame &&
        frame.heatmap.length > 0 &&
        frame.hmCols > 0 &&
        frame.hmRows > 0
      ) {
        const hmOriginX = telemetry?.world_origin_x ?? 0;
        const hmOriginY = telemetry?.world_origin_y ?? 0;
        const DENSITY_CELL_M = 2.0;
        const cols = frame.hmCols;
        const rows = frame.hmRows;
        const total = cols * rows;

        if (!heatmapCanvasRef.current) {
          heatmapCanvasRef.current = document.createElement('canvas');
        }
        const hmCanvas = heatmapCanvasRef.current;

        // Only recompute the thermal buffer when a new simulation frame arrives (0 CPU work while panning/zooming!)
        if (
          heatmapLastFrameRef.current !== frame ||
          hmCanvas.width !== cols ||
          hmCanvas.height !== rows
        ) {
          heatmapLastFrameRef.current = frame;
          if (hmCanvas.width !== cols || hmCanvas.height !== rows) {
            hmCanvas.width = cols;
            hmCanvas.height = rows;
            heatmapImgRef.current = null;
          }
          if (heatmapBufARef.current.length < total) {
            heatmapBufARef.current = new Float32Array(total);
            heatmapBufBRef.current = new Float32Array(total);
          }
          const bufA = heatmapBufARef.current;
          const bufB = heatmapBufBRef.current;
          const src = frame.heatmap;

          // Broad 2-pass separable 5-tap Gaussian blur on the compact density grid (~0.04ms)
          // Pass 1: horizontal
          for (let r = 0; r < rows; r++) {
            const rowOff = r * cols;
            for (let c = 0; c < cols; c++) {
              const c0 = c > 1 ? c - 2 : 0;
              const c1 = c > 0 ? c - 1 : 0;
              const c3 = c + 1 < cols ? c + 1 : cols - 1;
              const c4 = c + 2 < cols ? c + 2 : cols - 1;
              bufA[rowOff + c] =
                src[rowOff + c0] * 0.10 +
                src[rowOff + c1] * 0.22 +
                src[rowOff + c] * 0.36 +
                src[rowOff + c3] * 0.22 +
                src[rowOff + c4] * 0.10;
            }
          }
          // Pass 2: vertical
          for (let r = 0; r < rows; r++) {
            const r0 = (r > 1 ? r - 2 : 0) * cols;
            const r1 = (r > 0 ? r - 1 : 0) * cols;
            const r2 = r * cols;
            const r3 = (r + 1 < rows ? r + 1 : rows - 1) * cols;
            const r4 = (r + 2 < rows ? r + 2 : rows - 1) * cols;
            for (let c = 0; c < cols; c++) {
              bufB[r2 + c] =
                bufA[r0 + c] * 0.10 +
                bufA[r1 + c] * 0.22 +
                bufA[r2 + c] * 0.36 +
                bufA[r3 + c] * 0.22 +
                bufA[r4 + c] * 0.10;
            }
          }
          // Second broad pass (radius-1 box) for an even wider, smoother thermal aura
          for (let r = 0; r < rows; r++) {
            const rowOff = r * cols;
            for (let c = 0; c < cols; c++) {
              const c1 = c > 0 ? c - 1 : 0;
              const c3 = c + 1 < cols ? c + 1 : cols - 1;
              bufA[rowOff + c] =
                bufB[rowOff + c1] * 0.25 + bufB[rowOff + c] * 0.50 + bufB[rowOff + c3] * 0.25;
            }
          }
          for (let r = 0; r < rows; r++) {
            const r1 = (r > 0 ? r - 1 : 0) * cols;
            const r2 = r * cols;
            const r3 = (r + 1 < rows ? r + 1 : rows - 1) * cols;
            for (let c = 0; c < cols; c++) {
              const broad = bufA[r1 + c] * 0.25 + bufA[r2 + c] * 0.50 + bufA[r3 + c] * 0.25;
              // Preserve true peak hotspots while broadening surrounding density smoothly
              const combined = Math.max(src[r2 + c], broad * 1.55);
              bufB[r2 + c] = combined > 255 ? 255 : combined;
            }
          }

          const hctx = hmCanvas.getContext('2d');
          if (hctx) {
            if (!heatmapImgRef.current) {
              heatmapImgRef.current = hctx.createImageData(cols, rows);
            }
            const img = heatmapImgRef.current;
            const data = img.data;
            for (let r = 0; r < rows; r++) {
              // Y-up: grid row 0 is at the bottom (hmOriginY), flip into canvas image rows
              const dstRowOff = (rows - 1 - r) * cols;
              const srcRowOff = r * cols;
              for (let c = 0; c < cols; c++) {
                const v = Math.round(bufB[srcRowOff + c]);
                const dstIdx = (dstRowOff + c) * 4;
                if (v < 2) {
                  data[dstIdx] = 0;
                  data[dstIdx + 1] = 0;
                  data[dstIdx + 2] = 0;
                  data[dstIdx + 3] = 0;
                } else {
                  const lutIdx = (v > 255 ? 255 : v) * 4;
                  data[dstIdx] = HEATMAP_RGBA_LUT[lutIdx];
                  data[dstIdx + 1] = HEATMAP_RGBA_LUT[lutIdx + 1];
                  data[dstIdx + 2] = HEATMAP_RGBA_LUT[lutIdx + 2];
                  data[dstIdx + 3] = HEATMAP_RGBA_LUT[lutIdx + 3];
                }
              }
            }
            hctx.putImageData(img, 0, 0);
          }
        }

        const drawX = offsetX + hmOriginX * scale;
        const drawW = cols * DENSITY_CELL_M * scale;
        const drawH = rows * DENSITY_CELL_M * scale;
        const drawY = offsetY - (hmOriginY + rows * DENSITY_CELL_M) * scale;

        ctx.save();
        ctx.fillStyle = 'rgba(6, 10, 22, 0.20)';
        ctx.fillRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.globalAlpha = 0.84;
        ctx.drawImage(hmCanvas, drawX, drawY, drawW, drawH);
        ctx.restore();
      }

      // Pulsing Problematic-People Incident Rings (FIGHT / SHOVING / DISTURBANCE)
      if (
        mode === 'simulate' &&
        simLayers.incidents &&
        telemetry?.incident_markers &&
        telemetry.incident_markers.length > 0
      ) {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 190);
        for (const inc of telemetry.incident_markers) {
          const ix = offsetX + inc.x * scale;
          const iy = offsetY - inc.y * scale;
          const ir = Math.max(12, inc.radius * 0.45 * scale);
          ctx.save();
          ctx.beginPath();
          ctx.arc(ix, iy, ir + pulse * 6, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(245, 158, 11, ${0.10 + pulse * 0.08})`;
          ctx.fill();
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = `rgba(251, 191, 36, ${0.65 + pulse * 0.35})`;
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.font = '700 9px ui-monospace, monospace';
          const tw = ctx.measureText(inc.kind).width;
          ctx.fillStyle = 'rgba(69, 26, 3, 0.92)';
          ctx.fillRect(ix - tw / 2 - 5, iy - ir - 16, tw + 10, 13);
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 1;
          ctx.strokeRect(ix - tw / 2 - 5, iy - ir - 16, tw + 10, 13);
          ctx.fillStyle = '#fde68a';
          ctx.textAlign = 'center';
          ctx.fillText(inc.kind, ix, iy - ir - 6);
          ctx.textAlign = 'start';
          ctx.restore();
        }
      }

      // Pulsing Injury Hotspot Rings
      if (mode === 'simulate' && telemetry && telemetry.injury_hotspots.length > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 220);
        for (const h of telemetry.injury_hotspots.slice(0, 8)) {
          const hx = offsetX + h.x * scale;
          const hy = offsetY - h.y * scale;
          ctx.beginPath();
          ctx.arc(hx, hy, (2.2 + pulse * 1.6) * scale, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(239, 68, 68, ${0.55 + pulse * 0.4})`;
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.fillStyle = '#fca5a5';
          ctx.font = '700 9px ui-monospace, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(`INJ x${h.count}`, hx, hy - 2.6 * scale);
          ctx.textAlign = 'start';
        }
      }

      // Compute active selection center for CAD X/Y Axis Translation Gizmo
      const getGizmoOrigin = (): Vec2 | null => {
        if (mode !== 'edit' || activeTool !== 'select') return null;
        const movableIds = selectedIds.filter((id) => id !== '__site_boundary__');
        if (movableIds.length === 0) return null;
        let sx = 0;
        let sy = 0;
        let count = 0;
        for (const id of movableIds) {
          const st = layout.stages.find((x) => x.id === id);
          if (st) {
            sx += st.x + st.width / 2;
            sy += st.y + st.height / 2;
            count++;
            continue;
          }
          const gd = layout.guards.find((x) => x.id === id);
          if (gd) {
            sx += gd.x;
            sy += gd.y;
            count++;
            continue;
          }
          const ad = layout.ad_spots.find((x) => x.id === id);
          if (ad) {
            sx += ad.x;
            sy += ad.y;
            count++;
            continue;
          }
          const gt = layout.gates.find((x) => x.id === id);
          if (gt) {
            sx += gt.x;
            sy += gt.y;
            count++;
            continue;
          }
          const fn = layout.fences.find((x) => x.id === id);
          if (fn && fn.points.length > 0) {
            const fx = fn.points.reduce((a, p) => a + p.x, 0) / fn.points.length;
            const fy = fn.points.reduce((a, p) => a + p.y, 0) / fn.points.length;
            sx += fx;
            sy += fy;
            count++;
          }
        }
        return count > 0 ? { x: sx / count, y: sy / count } : null;
      };

      const gizmoOrigin = getGizmoOrigin();
      if (gizmoOrigin) {
        const gx = offsetX + gizmoOrigin.x * scale;
        const gy = offsetY - gizmoOrigin.y * scale;
        const arrowLen = 36;
        const head = 7;
        const activeAxis = draggingAxisRef.current?.axis ?? null;

        // Subtle axis lock line while actively dragging X or Y arrow
        if (activeAxis === 'x') {
          ctx.beginPath();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.35)';
          ctx.lineWidth = 1;
          ctx.moveTo(0, gy);
          ctx.lineTo(w, gy);
          ctx.stroke();
          ctx.setLineDash([]);
        } else if (activeAxis === 'y') {
          ctx.beginPath();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(34, 197, 94, 0.35)';
          ctx.lineWidth = 1;
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, h);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Red X-Axis Arrow (+X right)
        const xCol = activeAxis === 'x' ? '#ffffff' : '#ef4444';
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx + arrowLen, gy);
        ctx.strokeStyle = xCol;
        ctx.lineWidth = activeAxis === 'x' ? 2.6 : 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(gx + arrowLen + 2, gy);
        ctx.lineTo(gx + arrowLen - head, gy - 4.5);
        ctx.lineTo(gx + arrowLen - head, gy + 4.5);
        ctx.closePath();
        ctx.fillStyle = xCol;
        ctx.fill();
        ctx.fillStyle = xCol;
        ctx.font = '700 9px ui-monospace, monospace';
        ctx.fillText('X', gx + arrowLen + 5, gy + 3);

        // Green Y-Axis Arrow (pointing UPWARD in CAD convention!)
        const yCol = activeAxis === 'y' ? '#ffffff' : '#22c55e';
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx, gy - arrowLen);
        ctx.strokeStyle = yCol;
        ctx.lineWidth = activeAxis === 'y' ? 2.6 : 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(gx, gy - arrowLen - 2);
        ctx.lineTo(gx - 4.5, gy - arrowLen + head);
        ctx.lineTo(gx + 4.5, gy - arrowLen + head);
        ctx.closePath();
        ctx.fillStyle = yCol;
        ctx.fill();
        ctx.fillStyle = yCol;
        ctx.font = '700 9px ui-monospace, monospace';
        ctx.fillText('Y', gx - 3, gy - arrowLen - 6);

        // Main Center Pivot Node (grab to move freely on both X & Y!)
        ctx.beginPath();
        ctx.arc(gx, gy, 5.2, 0, Math.PI * 2);
        ctx.fillStyle = draggingGroupRef.current ? '#ffffff' : '#252526';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(gx, gy, 2, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

        // Multi-Selection Group Rotation Handle (crisp arc + handle at -45° NE of pivot)
        if (selectedIds.length > 1) {
          const rotR = 26;
          const curDelta = rotatingGroupRef.current?.currentDelta ?? 0;
          const handleAngle = -Math.PI / 4 - curDelta;
          const rx = gx + Math.cos(handleAngle) * rotR;
          const ry = gy + Math.sin(handleAngle) * rotR;

          ctx.beginPath();
          ctx.arc(gx, gy, rotR, -Math.PI / 2 + 0.15, -0.15);
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = rotatingGroupRef.current ? '#ffffff' : 'rgba(228, 228, 231, 0.55)';
          ctx.lineWidth = 1.3;
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.beginPath();
          ctx.arc(rx, ry, 5, 0, Math.PI * 2);
          ctx.fillStyle = rotatingGroupRef.current ? '#e5e5e5' : '#252526';
          ctx.fill();
          ctx.strokeStyle = '#e5e5e5';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          if (rotatingGroupRef.current) {
            const deg = Math.round((curDelta * 180) / Math.PI);
            ctx.fillStyle = '#f4f4f5';
            ctx.font = '600 10px ui-monospace, monospace';
            ctx.fillText(`∠${deg}°`, rx + 8, ry - 4);
          }
        }
      }

      // Subtle hover highlight when hovering over any editable node (fence, land, or custom stage vertex)
      if (mode === 'edit' && hoverNodeRef.current) {
        const hn = hoverNodeRef.current;
        const hx = offsetX + hn.x * scale;
        const hy = offsetY - hn.y * scale;
        ctx.beginPath();
        ctx.arc(hx, hy, 9, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(hx, hy, 6, 0, Math.PI * 2);
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(hx, hy, 2.8, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }

      // Highlight selected nodes and any edges connecting selected nodes in Edit Mode
      if (mode === 'edit' && selectedNodesRef.current.length > 0) {
        const selectedNodeKeys = new Set(
          selectedNodesRef.current.map((n) => `${n.kind}:${n.entityId}:${n.vertexIdx}`),
        );

        const drawHighlightedEdge = (a: Vec2, b: Vec2) => {
          const ax = offsetX + a.x * scale;
          const ay = offsetY - a.y * scale;
          const bx = offsetX + b.x * scale;
          const by = offsetY - b.y * scale;
          ctx.save();
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
          ctx.lineWidth = 9;
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 3.2;
          ctx.stroke();
          ctx.restore();
        };

        // 1. Highlight edges between selected fence nodes + midpoint '+' split icon
        for (const f of layout.fences) {
          for (let i = 0; i < f.points.length - 1; i++) {
            if (
              selectedNodeKeys.has(`fence:${f.id}:${i}`) &&
              selectedNodeKeys.has(`fence:${f.id}:${i + 1}`)
            ) {
              const a = f.points[i];
              const b = f.points[i + 1];
              drawHighlightedEdge(a, b);
              if (isModifyMode) {
                const mx = offsetX + ((a.x + b.x) / 2) * scale;
                const my = offsetY - ((a.y + b.y) / 2) * scale;
                ctx.beginPath();
                ctx.arc(mx, my, 5.5, 0, Math.PI * 2);
                ctx.fillStyle = '#18181b';
                ctx.fill();
                ctx.strokeStyle = '#38bdf8';
                ctx.lineWidth = 1.6;
                ctx.stroke();
                ctx.fillStyle = '#e0f2fe';
                ctx.font = '700 10px Inter, sans-serif';
                ctx.textAlign = 'center';
                ctx.fillText('+', mx, my + 3.5);
                ctx.textAlign = 'start';
              }
            }
          }
        }

        // 2. Highlight edges between selected land parcel nodes
        for (const land of getLandPolys(layout)) {
          const n = land.points.length;
          for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            if (
              selectedNodeKeys.has(`land:${land.id}:${i}`) &&
              selectedNodeKeys.has(`land:${land.id}:${j}`)
            ) {
              drawHighlightedEdge(land.points[i], land.points[j]);
            }
          }
        }

        // 3. Highlight edges between selected custom stage polygon nodes
        for (const s of layout.stages) {
          if (!s.custom_points || s.custom_points.length < 3) continue;
          const cx = s.x + s.width / 2;
          const cy = s.y + s.height / 2;
          const rot = s.rotation ?? 0;
          const n = s.custom_points.length;
          for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            if (
              selectedNodeKeys.has(`stage:${s.id}:${i}`) &&
              selectedNodeKeys.has(`stage:${s.id}:${j}`)
            ) {
              const pa = rotatePoint(cx + s.custom_points[i].x, cy + s.custom_points[i].y, cx, cy, rot);
              const pb = rotatePoint(cx + s.custom_points[j].x, cy + s.custom_points[j].y, cx, cy, rot);
              drawHighlightedEdge(pa, pb);
            }
          }
        }

        // 4. Highlight every selected node on top
        const allLands = getLandPolys(layout);
        for (const node of selectedNodesRef.current) {
          let wx: number | null = null;
          let wy: number | null = null;
          if (node.kind === 'land') {
            const land = allLands.find((l) => l.id === node.entityId);
            if (land && land.points[node.vertexIdx]) {
              wx = land.points[node.vertexIdx].x;
              wy = land.points[node.vertexIdx].y;
            }
          } else if (node.kind === 'fence') {
            const f = layout.fences.find((x) => x.id === node.entityId);
            if (f && f.points[node.vertexIdx]) {
              wx = f.points[node.vertexIdx].x;
              wy = f.points[node.vertexIdx].y;
            }
          } else if (node.kind === 'stage') {
            const s = layout.stages.find((x) => x.id === node.entityId);
            if (s && s.custom_points && s.custom_points[node.vertexIdx]) {
              const cx = s.x + s.width / 2;
              const cy = s.y + s.height / 2;
              const wp = rotatePoint(
                cx + s.custom_points[node.vertexIdx].x,
                cy + s.custom_points[node.vertexIdx].y,
                cx,
                cy,
                s.rotation ?? 0,
              );
              wx = wp.x;
              wy = wp.y;
            }
          }
          if (wx !== null && wy !== null) {
            const px = offsetX + wx * scale;
            const py = offsetY - wy * scale;
            ctx.beginPath();
            ctx.arc(px, py, 10, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
            ctx.fill();
            ctx.beginPath();
            ctx.arc(px, py, 6.5, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(56, 189, 248, 0.38)';
            ctx.fill();
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 2.2;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(px, py, 3.2, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
          }
        }
      }

      // Marquee Multi-Selection Box (Move Mode = items, Modify Mode = nodes!)
      if (mode === 'edit' && marqueeRef.current) {
        const { start, current } = marqueeRef.current;
        const x1 = offsetX + Math.min(start.x, current.x) * scale;
        const y1 = offsetY - Math.max(start.y, current.y) * scale;
        const bw = Math.abs(current.x - start.x) * scale;
        const bh = Math.abs(current.y - start.y) * scale;
        const isNodeBox = false;
        ctx.fillStyle = isNodeBox ? 'rgba(251, 191, 36, 0.12)' : 'rgba(56, 189, 248, 0.14)';
        ctx.fillRect(x1, y1, bw, bh);
        ctx.strokeStyle = isNodeBox ? 'rgba(251, 191, 36, 0.85)' : 'rgba(56, 189, 248, 0.85)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(x1, y1, bw, bh);
        ctx.setLineDash([]);
      }

      // Crisp 'OUTSIDE LAND' cursor tag when hovering outside land with a placement tool
      const isPlacementTool =
        activeTool === 'fence' ||
        activeTool === 'stage_main' ||
        activeTool === 'stage_second' ||
        activeTool === 'stage_tent' ||
        activeTool === 'stage_vip' ||
        activeTool === 'guard_throttle' ||
        activeTool === 'guard_redirect' ||
        activeTool === 'guard_medic' ||
        activeTool === 'guard_medic_alarm' ||
        activeTool === 'guard_medic_patrol' ||
        activeTool === 'guard_medic_static' ||
        activeTool === 'ad_spot' ||
        activeTool === 'fun_ferris' ||
        activeTool === 'fun_arcade' ||
        activeTool === 'fun_food' ||
        activeTool === 'fun_chill' ||
        activeTool === 'fun_custom' ||
        activeTool === 'gate_spawn' ||
        activeTool === 'gate_parking' ||
        activeTool === 'gate_entrance' ||
        activeTool === 'gate_vip' ||
        activeTool === 'gate_exit' ||
        activeTool === 'gate_queue';

      if (
        mode === 'edit' &&
        isPlacementTool &&
        hoverScreenRef.current &&
        hoverWorldRef.current
      ) {
        const hw = hoverWorldRef.current;
        const outside = hasLandBoundary && !pointInAnyLand(hw.x, hw.y, layout);

        // Live auto-shrink ghost preview for Stages so the user sees the fitted size before clicking!
        const isStageTool =
          activeTool === 'stage_main' ||
          activeTool === 'stage_second' ||
          activeTool === 'stage_tent' ||
          activeTool === 'stage_vip';
        let stageFitFailed = false;
        if (!outside && isStageTool) {
          const defW =
            activeTool === 'stage_main' ? 16 : activeTool === 'stage_second' ? 14 : activeTool === 'stage_vip' ? 14 : 12;
          const defH =
            activeTool === 'stage_main' ? 24 : activeTool === 'stage_second' ? 18 : activeTool === 'stage_vip' ? 16 : 12;
          const fitted = fitStageAtCenter(hw.x, hw.y, defW, defH, layout, 2);
          if (fitted) {
            const gx = offsetX + fitted.x * scale;
            const gy = offsetY - (fitted.y + fitted.height) * scale;
            const gw = fitted.width * scale;
            const gh = fitted.height * scale;
            ctx.save();
            ctx.setLineDash([5, 3]);
            ctx.fillStyle = fitted.shrunk
              ? 'rgba(250, 204, 21, 0.14)'
              : 'rgba(56, 189, 248, 0.12)';
            ctx.strokeStyle = fitted.shrunk ? '#facc15' : '#38bdf8';
            ctx.lineWidth = 1.6;
            ctx.fillRect(gx, gy, gw, gh);
            ctx.strokeRect(gx, gy, gw, gh);
            ctx.setLineDash([]);
            ctx.fillStyle = fitted.shrunk ? '#fef08a' : '#bae6fd';
            ctx.font = '600 9.5px ui-monospace, monospace';
            ctx.textAlign = 'center';
            ctx.fillText(
              `${fitted.width}×${fitted.height}m${fitted.shrunk ? ' (FIT)' : ''}`,
              gx + gw / 2,
              gy + gh / 2 + 3,
            );
            ctx.textAlign = 'start';
            ctx.restore();
          } else {
            stageFitFailed = true;
          }
        }

        const overlapping =
          !outside &&
          (stageFitFailed ||
            (activeTool !== 'fence' &&
              activeTool !== 'gate_entrance' &&
              activeTool !== 'gate_vip' &&
              !isStageTool &&
              pointOverlapsOtherObjects(hw, layout)));
        if (outside || overlapping) {
          const hs = hoverScreenRef.current;
          const label = outside ? 'OUTSIDE LAND' : 'OVERLAPPING';
          ctx.fillStyle = 'rgba(127, 29, 29, 0.9)';
          ctx.fillRect(hs.x + 12, hs.y - 22, 86, 16);
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 1;
          ctx.strokeRect(hs.x + 12, hs.y - 22, 86, 16);
          ctx.fillStyle = '#fecaca';
          ctx.font = '600 9px ui-monospace, monospace';
          ctx.fillText(label, hs.x + 18, hs.y - 11);
        }
      }

      // Full-Canvas AutoCAD Crosshair (Edit Mode)
      if (mode === 'edit' && hoverScreenRef.current && !isPanningRef.current) {
        const hs = hoverScreenRef.current;
        ctx.beginPath();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1;
        ctx.moveTo(hs.x, 0);
        ctx.lineTo(hs.x, h);
        ctx.moveTo(0, hs.y);
        ctx.lineTo(w, hs.y);
        ctx.stroke();
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const clientToWorld = (
    clientX: number,
    clientY: number,
    opts?: { snap?: boolean; clampSite?: boolean },
  ): Vec2 => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const { offsetX, offsetY, scale } = viewRef.current;
    let x = (clientX - rect.left - offsetX) / scale;
    let y = (offsetY - (clientY - rect.top)) / scale;
    const { layout, snapToGrid: snap } = useFestivalStore.getState();

    if (opts?.clampSite) {
      x = Math.max(0, Math.min(layout.width, x));
      y = Math.max(0, Math.min(layout.height, y));
    }
    if (opts?.snap && snap) {
      x = Math.round(x);
      y = Math.round(y);
    }
    return { x, y };
  };

  const resolveDraftPoint = (
    rawPt: Vec2,
    draft: Vec2[],
    shiftKey: boolean,
    fixedLen: number | null = null,
  ): Vec2 => {
    const store = useFestivalStore.getState();
    const osnapTol = Math.min(1.0, 9 / viewRef.current.scale);
    const snappedEnd =
      draft.length === 0 || fixedLen == null
        ? findEndpointSnap(store.layout, rawPt, osnapTol)
        : null;
    osnapPointRef.current = snappedEnd;

    let pt = snappedEnd
      ? { x: snappedEnd.x, y: snappedEnd.y }
      : store.snapToGrid
        ? { x: Math.round(rawPt.x), y: Math.round(rawPt.y) }
        : { x: rawPt.x, y: rawPt.y };

    if (draft.length > 0 && !snappedEnd && (store.orthoMode || shiftKey)) {
      pt = applyOrtho(draft[draft.length - 1], pt);
    }

    // Subtle CAD Vertex Symmetry & Parallel Edge (and Parallel Midpoint) Snapping
    cadGuidesRef.current = { parallel: null, symmetry: null };
    if (!snappedEnd) {
      const symTol = Math.min(0.65, 6 / viewRef.current.scale);
      const midTol = Math.min(0.75, 7 / viewRef.current.scale);
      const symHit = detectVertexSymmetry(pt, store.layout, symTol, undefined, draft);
      if (symHit) {
        pt = symHit.snapped;
        cadGuidesRef.current.symmetry = symHit.guide;
      }
      if (draft.length > 0 && !symHit) {
        const parHit = detectParallelSegment(
          draft[draft.length - 1],
          pt,
          store.layout,
          undefined,
          draft.slice(0, -1),
          1.8,
          midTol,
        );
        if (parHit) {
          if (!store.snapToGrid) {
            pt = parHit.snapped;
            cadGuidesRef.current.parallel = parHit.guide;
          } else {
            // In Snap Mode: keep the grid-snapped point, just signal parallel visually
            cadGuidesRef.current.parallel = { ...parHit.guide, activeB: pt };
          }
        }
      }
    }

    // Apply fixed segment length (AutoCAD Direct Distance Entry) along the cursor/ortho direction
    if (draft.length > 0 && fixedLen != null && fixedLen > 0) {
      const prev = draft[draft.length - 1];
      const dx = pt.x - prev.x;
      const dy = pt.y - prev.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 1e-4) {
        pt = {
          x: Math.round((prev.x + (dx / dist) * fixedLen) * 10) / 10,
          y: Math.round((prev.y + (dy / dist) * fixedLen) * 10) / 10,
        };
      }
    }

    return pt;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setContextMenu(null);

    if (e.button === 0) {
      const st0 = useFestivalStore.getState();
      if (st0.mode === 'edit') {
        dragBeforeLayoutRef.current = {
          layout: JSON.parse(JSON.stringify(st0.layout)),
          pastLen: st0.past.length,
        };
      }
    }

    // Right-click while drawing a guard patrol route, fence, or land polygon finishes it
    if (e.button === 2 && useFestivalStore.getState().editingRouteGuardId) {
      useFestivalStore.getState().setEditingRouteGuardId(null);
      return;
    }
    if (
      e.button === 2 &&
      (fenceDraftRef.current.length > 0 ||
        landDraftRef.current.length > 0 ||
        roadDraftRef.current.length > 0)
    ) {
      commitActiveDraft(false);
      return;
    }

    // Track right-click start so a clean right-click (no drag) opens the CAD context menu
    if (e.button === 2) {
      rightClickDownPosRef.current = { x: e.clientX, y: e.clientY };
    } else {
      rightClickDownPosRef.current = null;
    }

    // Pan on right-click, middle-click, Space + left-click, or Drag-to-Move (Pan) tool
    const panToolActive = useFestivalStore.getState().activeTool === 'pan' && useFestivalStore.getState().mode === 'edit';
    if (e.button === 2 || e.button === 1 || (e.button === 0 && (spaceHeldRef.current || panToolActive))) {
      isPanningRef.current = true;
      panStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        ox: viewRef.current.offsetX,
        oy: viewRef.current.offsetY,
      };
      return;
    }

    const store = useFestivalStore.getState();
    const rawPt = clientToWorld(e.clientX, e.clientY, { snap: false, clampSite: false });
    const sitePt = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
    const edgeTol = Math.max(1.4, 9 / viewRef.current.scale);

    // Simulate Mode: click an Advertised Spot to toggle it live, or click a Guard to show/hide its patrol route
    if (store.mode === 'simulate') {
      for (const ad of store.layout.ad_spots) {
        if (Math.hypot(rawPt.x - ad.x, rawPt.y - ad.y) <= Math.max(4, ad.radius * 0.35)) {
          const next = !ad.active;
          store.updateAdSpot(ad.id, { active: next });
          simClient.updateAdSpot(ad.id, next, ad.pull_strength);
          return;
        }
      }
      const frame = simClient.latestFrame;
      for (let gi = 0; gi < store.layout.guards.length; gi++) {
        const g = store.layout.guards[gi];
        const gx =
          frame && frame.guardPositions.length >= (gi + 1) * 2 ? frame.guardPositions[gi * 2] : g.x;
        const gy =
          frame && frame.guardPositions.length >= (gi + 1) * 2
            ? frame.guardPositions[gi * 2 + 1]
            : g.y;
        if (Math.hypot(rawPt.x - gx, rawPt.y - gy) <= Math.max(3, 14 / viewRef.current.scale)) {
          store.setSelectedId(store.selectedId === g.id ? null : g.id);
          return;
        }
      }
      store.setSelectedId(null);
      return;
    }

    // Active Guard Patrol Route Drawing Mode: left-click adds waypoints!
    if (store.mode === 'edit' && store.editingRouteGuardId) {
      const guard = store.layout.guards.find((g) => g.id === store.editingRouteGuardId);
      if (guard) {
        const curRoute = guard.patrol_route ?? [];
        const pt = store.snapToGrid
          ? { x: Math.round(rawPt.x), y: Math.round(rawPt.y) }
          : { x: rawPt.x, y: rawPt.y };
        if (curRoute.length >= 2 && Math.hypot(rawPt.x - guard.x, rawPt.y - guard.y) <= 2.8) {
          // Close patrol loop back to home post and finish
          store.updateGuard(guard.id, { patrol_route: [...curRoute, { x: guard.x, y: guard.y }] });
          store.setEditingRouteGuardId(null);
          return;
        }
        if (pointInOrOnAnyLand(pt.x, pt.y, store.layout)) {
          const last = curRoute[curRoute.length - 1] ?? { x: guard.x, y: guard.y };
          if (Math.hypot(pt.x - last.x, pt.y - last.y) > 0.4) {
            store.updateGuard(guard.id, { patrol_route: [...curRoute, pt] });
          }
        }
        return;
      }
    }

    const startFenceVertexDrag = (fenceId: string, vertexIdx: number) => {
      const latestLayout = useFestivalStore.getState().layout;
      const baseFence = latestLayout.fences.find((f) => f.id === fenceId);
      const basePt = baseFence?.points[vertexIdx];
      const linked: { fenceId: string; vertexIdx: number }[] = [];
      if (basePt) {
        for (const f of latestLayout.fences) {
          for (let idx = 0; idx < f.points.length; idx++) {
            if (Math.hypot(f.points[idx].x - basePt.x, f.points[idx].y - basePt.y) <= 0.15) {
              linked.push({ fenceId: f.id, vertexIdx: idx });
            }
          }
        }
      }
      if (linked.length === 0) {
        linked.push({ fenceId, vertexIdx });
      }
      draggingFenceVertexRef.current = { fenceId, vertexIdx, linked };
    };

    const isCtrl = e.ctrlKey || e.metaKey;
    const dedupeNodes = (
      nodes: { kind: 'fence' | 'land' | 'stage'; entityId: string; vertexIdx: number }[],
    ) => {
      const seen = new Set<string>();
      return nodes.filter((n) => {
        const key = `${n.kind}:${n.entityId}:${n.vertexIdx}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };
    const collectConnectedFenceIds = (startId: string): string[] => {
      const visited = new Set<string>([startId]);
      const queue = [startId];
      while (queue.length > 0) {
        const curId = queue.shift()!;
        const cur = store.layout.fences.find((f) => f.id === curId);
        if (!cur) continue;
        for (const other of store.layout.fences) {
          if (visited.has(other.id)) continue;
          let touches = false;
          for (const a of cur.points) {
            for (const b of other.points) {
              if (Math.hypot(a.x - b.x, a.y - b.y) <= 0.25) {
                touches = true;
                break;
              }
            }
            if (touches) break;
          }
          if (touches) {
            visited.add(other.id);
            queue.push(other.id);
          }
        }
      }
      return Array.from(visited);
    };
    const selectWholeFence = (fenceId: string, additive: boolean) => {
      const componentIds = collectConnectedFenceIds(fenceId);
      const compSet = new Set(componentIds);
      if (additive) {
        selectedNodesRef.current = selectedNodesRef.current.filter(
          (n) => !(n.kind === 'fence' && compSet.has(n.entityId)),
        );
        setSelectedNodesCount(selectedNodesRef.current.length);
        const allSelected = componentIds.every((id) => store.selectedIds.includes(id));
        const nextIds = allSelected
          ? store.selectedIds.filter((id) => !compSet.has(id))
          : [...store.selectedIds, ...componentIds];
        store.setSelectedIds(nextIds);
      } else {
        selectedNodesRef.current = [];
        setSelectedNodesCount(0);
        store.setSelectedIds(componentIds);
      }
    };
    const toggleFenceEdgeNodes = (fenceId: string, edgeIndex: number) => {
      const cur = dedupeNodes(selectedNodesRef.current);
      const hasA = cur.some(
        (n) => n.kind === 'fence' && n.entityId === fenceId && n.vertexIdx === edgeIndex,
      );
      const hasB = cur.some(
        (n) => n.kind === 'fence' && n.entityId === fenceId && n.vertexIdx === edgeIndex + 1,
      );
      let next: typeof cur;
      if (hasA && hasB) {
        next = cur.filter(
          (n) =>
            !(
              n.kind === 'fence' &&
              n.entityId === fenceId &&
              (n.vertexIdx === edgeIndex || n.vertexIdx === edgeIndex + 1)
            ),
        );
      } else {
        next = dedupeNodes([
          ...cur,
          { kind: 'fence', entityId: fenceId, vertexIdx: edgeIndex },
          { kind: 'fence', entityId: fenceId, vertexIdx: edgeIndex + 1 },
        ]);
      }
      // Ensure this fence isn't also whole-selected in selectedIds
      if (store.selectedIds.includes(fenceId)) {
        store.setSelectedIds(store.selectedIds.filter((id) => id !== fenceId));
      }
      selectedNodesRef.current = next;
      setSelectedNodesCount(next.length);
    };

    switch (store.activeTool) {
      case 'select': {
        // Unified Edit Mode: select, move on X/Y/XY gizmo, rotate, resize, reshape vertices & edges
        const handleTol = Math.max(1.4, 10 / viewRef.current.scale);

        // Ctrl+Click on any node or fence edge selects the whole connected component
        if (isCtrl) {
          const ctrlNodeTol = Math.max(handleTol, 14 / viewRef.current.scale);
          for (const fn of store.layout.fences) {
            for (let i = 0; i < fn.points.length; i++) {
              if (Math.hypot(rawPt.x - fn.points[i].x, rawPt.y - fn.points[i].y) <= ctrlNodeTol) {
                selectWholeFence(fn.id, e.shiftKey);
                return;
              }
            }
          }
          const ctrlEdgeHit = hitTestFenceEdge(store.layout, rawPt, edgeTol);
          if (ctrlEdgeHit) {
            selectWholeFence(ctrlEdgeHit.fenceId, e.shiftKey);
            return;
          }
          for (const land of getLandPolys(store.layout)) {
            for (let i = 0; i < land.points.length; i++) {
              if (Math.hypot(rawPt.x - land.points[i].x, rawPt.y - land.points[i].y) <= ctrlNodeTol) {
                selectedNodesRef.current = [];
                setSelectedNodesCount(0);
                store.setSelectedId(land.id);
                return;
              }
            }
          }
          for (const s of store.layout.stages) {
            if (!s.custom_points || s.custom_points.length < 3) continue;
            const cx = s.x + s.width / 2;
            const cy = s.y + s.height / 2;
            const rot = s.rotation ?? 0;
            for (let i = 0; i < s.custom_points.length; i++) {
              const wp = rotatePoint(
                cx + s.custom_points[i].x,
                cy + s.custom_points[i].y,
                cx,
                cy,
                rot,
              );
              if (Math.hypot(rawPt.x - wp.x, rawPt.y - wp.y) <= ctrlNodeTol) {
                selectedNodesRef.current = [];
                setSelectedNodesCount(0);
                store.setSelectedId(s.id);
                return;
              }
            }
          }
        }

        // Shift+Click toggles individual fence/land/stage nodes (or a fence edge's 2 nodes)
        if (e.shiftKey) {
          const toggleNode = (
            kind: 'fence' | 'land' | 'stage',
            entityId: string,
            vertexIdx: number,
          ) => {
            const cur = dedupeNodes(selectedNodesRef.current);
            const exists = cur.findIndex(
              (n) => n.kind === kind && n.entityId === entityId && n.vertexIdx === vertexIdx,
            );
            if (exists !== -1) {
              selectedNodesRef.current = cur.filter((_, idx) => idx !== exists);
            } else {
              selectedNodesRef.current = [...cur, { kind, entityId, vertexIdx }];
              if (kind === 'fence' && store.selectedIds.includes(entityId)) {
                store.setSelectedIds(store.selectedIds.filter((id) => id !== entityId));
              }
            }
            setSelectedNodesCount(selectedNodesRef.current.length);
          };

          for (const fn of store.layout.fences) {
            for (let i = 0; i < fn.points.length; i++) {
              if (Math.hypot(rawPt.x - fn.points[i].x, rawPt.y - fn.points[i].y) <= handleTol) {
                toggleNode('fence', fn.id, i);
                return;
              }
            }
          }
          for (const land of getLandPolys(store.layout)) {
            for (let i = 0; i < land.points.length; i++) {
              if (Math.hypot(rawPt.x - land.points[i].x, rawPt.y - land.points[i].y) <= handleTol) {
                toggleNode('land', land.id, i);
                return;
              }
            }
          }
          for (const s of store.layout.stages) {
            if (!s.custom_points || s.custom_points.length < 3) continue;
            const cx = s.x + s.width / 2;
            const cy = s.y + s.height / 2;
            const rot = s.rotation ?? 0;
            for (let i = 0; i < s.custom_points.length; i++) {
              const wp = rotatePoint(
                cx + s.custom_points[i].x,
                cy + s.custom_points[i].y,
                cx,
                cy,
                rot,
              );
              if (Math.hypot(rawPt.x - wp.x, rawPt.y - wp.y) <= handleTol) {
                toggleNode('stage', s.id, i);
                return;
              }
            }
          }
          const shiftEdgeHit = hitTestFenceEdge(store.layout, rawPt, edgeTol);
          if (shiftEdgeHit) {
            toggleFenceEdgeNodes(shiftEdgeHit.fenceId, shiftEdgeHit.edgeIndex);
            return;
          }
          const shiftEntityHit = hitTest(store.layout, rawPt, edgeTol);
          if (shiftEntityHit && shiftEntityHit !== '__site_boundary__') {
            store.toggleSelectedId(shiftEntityHit);
            return;
          }
          // Clicking outside a node/entity while holding Shift keeps the current selection & allows additive box-select
          marqueeRef.current = { start: rawPt, current: rawPt, additive: true };
          return;
        }

        // If user already has multi-selected nodes (>1), clicking any of them drags ALL selected nodes together!
        if (selectedNodesRef.current.length > 1) {
          const lands = getLandPolys(store.layout);
          for (const node of selectedNodesRef.current) {
            let wx: number | null = null;
            let wy: number | null = null;
            if (node.kind === 'land') {
              const land = lands.find(
                (l) => l.id === node.entityId || (node.entityId === '__site_boundary__' && l === lands[0]),
              );
              if (land && land.points[node.vertexIdx]) {
                wx = land.points[node.vertexIdx].x;
                wy = land.points[node.vertexIdx].y;
              }
            } else if (node.kind === 'fence') {
              const f = store.layout.fences.find((x) => x.id === node.entityId);
              if (f && f.points[node.vertexIdx]) {
                wx = f.points[node.vertexIdx].x;
                wy = f.points[node.vertexIdx].y;
              }
            } else if (node.kind === 'stage') {
              const s = store.layout.stages.find((x) => x.id === node.entityId);
              if (s && s.custom_points && s.custom_points[node.vertexIdx]) {
                const cx = s.x + s.width / 2;
                const cy = s.y + s.height / 2;
                const wp = rotatePoint(
                  cx + s.custom_points[node.vertexIdx].x,
                  cy + s.custom_points[node.vertexIdx].y,
                  cx,
                  cy,
                  s.rotation ?? 0,
                );
                wx = wp.x;
                wy = wp.y;
              }
            }
            if (wx !== null && wy !== null && Math.hypot(rawPt.x - wx, rawPt.y - wy) <= handleTol) {
              draggingSelectedNodesRef.current = {
                startPt: rawPt,
                origLayout: JSON.parse(JSON.stringify(store.layout)),
              };
              return;
            }
          }
        }

        // 0a. Check Stage rotation handle, custom polygon vertex/'+' handles, or 4 corner resize handles
        const selStage = store.layout.stages.find((s) => s.id === store.selectedId);
        if (selStage) {
          const cx = selStage.x + selStage.width / 2;
          const cy = selStage.y + selStage.height / 2;
          const rot = selStage.rotation ?? 0;
          const topLocalY =
            selStage.custom_points && selStage.custom_points.length >= 3
              ? cy + Math.max(...selStage.custom_points.map((p) => p.y))
              : selStage.y + selStage.height;
          const stemWorld = rotatePoint(
            cx,
            topLocalY + 18 / viewRef.current.scale,
            cx,
            cy,
            rot,
          );
          if (Math.hypot(rawPt.x - stemWorld.x, rawPt.y - stemWorld.y) <= handleTol) {
            rotatingEntityRef.current = { kind: 'stage', id: selStage.id };
            return;
          }

          const localPt = rotatePoint(rawPt.x, rawPt.y, cx, cy, -rot);

          if (selStage.custom_points && selStage.custom_points.length >= 3) {
            const cpts = selStage.custom_points;
            for (let i = 0; i < cpts.length; i++) {
              if (Math.hypot(localPt.x - (cx + cpts[i].x), localPt.y - (cy + cpts[i].y)) <= handleTol) {
                draggingStageVertexRef.current = { stageId: selStage.id, vertexIdx: i };
                return;
              }
            }
          } else {
            const corners: { key: 'nw' | 'ne' | 'sw' | 'se'; x: number; y: number }[] = [
              { key: 'nw', x: selStage.x, y: selStage.y },
              { key: 'ne', x: selStage.x + selStage.width, y: selStage.y },
              { key: 'sw', x: selStage.x, y: selStage.y + selStage.height },
              { key: 'se', x: selStage.x + selStage.width, y: selStage.y + selStage.height },
            ];
            for (const c of corners) {
              if (Math.hypot(localPt.x - c.x, localPt.y - c.y) <= handleTol) {
                resizingStageRef.current = {
                  id: selStage.id,
                  corner: c.key,
                  origX: selStage.x,
                  origY: selStage.y,
                  origW: selStage.width,
                  origH: selStage.height,
                  origRot: rot,
                };
                return;
              }
            }
          }
        }

        // 0b. Guard radius, redirect aim & patrol waypoint handles
        const selGuard = store.layout.guards.find((g) => g.id === store.selectedId);
        if (selGuard) {
          if (selGuard.patrol_route && selGuard.patrol_route.length > 0) {
            for (let wi = 0; wi < selGuard.patrol_route.length; wi++) {
              const wp = selGuard.patrol_route[wi];
              if (Math.hypot(rawPt.x - wp.x, rawPt.y - wp.y) <= handleTol) {
                draggingGuardWaypointRef.current = { guardId: selGuard.id, waypointIdx: wi };
                return;
              }
            }
          }
          if (
            !(selGuard.mobile ?? true) &&
            selGuard.role !== 'medic' &&
            selGuard.role !== 'medic_alarm' &&
            selGuard.role !== 'medic_patrol' &&
            selGuard.role !== 'medic_static' &&
            selGuard.mode === 'redirect'
          ) {
            const arrowDist = Math.max(20 / viewRef.current.scale, selGuard.radius * 0.72);
            const tx = selGuard.x + Math.cos(selGuard.redirect_angle) * arrowDist;
            const ty = selGuard.y + Math.sin(selGuard.redirect_angle) * arrowDist;
            if (Math.hypot(rawPt.x - tx, rawPt.y - ty) <= handleTol) {
              aimingGuardRef.current = selGuard.id;
              return;
            }
          }
          if (Math.hypot(rawPt.x - (selGuard.x + selGuard.radius), rawPt.y - selGuard.y) <= handleTol) {
            resizingRadiusRef.current = { kind: 'guard', id: selGuard.id };
            return;
          }
        }

        // 0c. AdSpot rotation & radius handles
        const selAd = store.layout.ad_spots.find((a) => a.id === store.selectedId);
        if (selAd) {
          const coreRWorld = Math.max(7 / viewRef.current.scale, 1.5);
          const rotHandle = rotatePoint(
            selAd.x,
            selAd.y + (coreRWorld + 14 / viewRef.current.scale),
            selAd.x,
            selAd.y,
            selAd.rotation ?? 0,
          );
          if (Math.hypot(rawPt.x - rotHandle.x, rawPt.y - rotHandle.y) <= handleTol) {
            rotatingEntityRef.current = { kind: 'ad', id: selAd.id };
            return;
          }
          if (Math.hypot(rawPt.x - (selAd.x + selAd.radius), rawPt.y - selAd.y) <= handleTol) {
            resizingRadiusRef.current = { kind: 'ad', id: selAd.id };
            return;
          }
        }

        // 0d. Gate rotation & width handles
        const selGate = store.layout.gates.find((g) => g.id === store.selectedId);
        if (selGate) {
          const halfW = Math.max(8 / viewRef.current.scale, selGate.width / 2);
          const rot = selGate.rotation ?? 0;
          const rotHandle = rotatePoint(
            selGate.x,
            selGate.y + halfW + 16 / viewRef.current.scale,
            selGate.x,
            selGate.y,
            rot,
          );
          if (Math.hypot(rawPt.x - rotHandle.x, rawPt.y - rotHandle.y) <= handleTol) {
            rotatingEntityRef.current = { kind: 'gate', id: selGate.id };
            return;
          }
          const widthHandle = rotatePoint(selGate.x, selGate.y - halfW, selGate.x, selGate.y, rot);
          if (Math.hypot(rawPt.x - widthHandle.x, rawPt.y - widthHandle.y) <= handleTol) {
            resizingGateRef.current = selGate.id;
            return;
          }
        }

        // 0e. Selected Land Parcel corner & midpoint '+' handles (supports multiple lands!)
        const selZone = (store.layout.zones ?? []).find((z) => z.id === store.selectedId);
        if (selZone) {
          const poly = selZone.points;
          for (let i = 0; i < poly.length; i++) {
            if (Math.hypot(rawPt.x - poly[i].x, rawPt.y - poly[i].y) <= handleTol) {
              store.recordSnapshot();
              draggingZoneVertexRef.current = { zoneId: selZone.id, vertexIdx: i };
              return;
            }
          }
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i];
            const b = poly[(i + 1) % poly.length];
            const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
            if (Math.hypot(rawPt.x - mid.x, rawPt.y - mid.y) <= handleTol) {
              const nextPoly = [...poly];
              nextPoly.splice(i + 1, 0, mid);
              store.updateZone(selZone.id, { points: nextPoly }, true);
              draggingZoneVertexRef.current = { zoneId: selZone.id, vertexIdx: i + 1 };
              return;
            }
          }
        }

        const selLandParcel = getLandPolys(store.layout).find((l) => l.id === store.selectedId);
        if (selLandParcel) {
          const poly = selLandParcel.points;
          for (let i = 0; i < poly.length; i++) {
            if (Math.hypot(rawPt.x - poly[i].x, rawPt.y - poly[i].y) <= handleTol) {
              draggingLandVertexRef.current = { landId: selLandParcel.id, vertexIdx: i };
              return;
            }
          }
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i];
            const b = poly[(i + 1) % poly.length];
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            if (Math.hypot(rawPt.x - mx, rawPt.y - my) <= handleTol) {
              const nextPoly = [...poly];
              const inserted = store.snapToGrid
                ? { x: Math.round(mx), y: Math.round(my) }
                : { x: mx, y: my };
              nextPoly.splice(i + 1, 0, inserted);
              store.updateLand(selLandParcel.id, { points: nextPoly }, true);
              selectedNodesRef.current = [
                { kind: 'land', entityId: selLandParcel.id, vertexIdx: i + 1 },
              ];
              setSelectedNodesCount(1);
              draggingLandVertexRef.current = { landId: selLandParcel.id, vertexIdx: i + 1 };
              return;
            }
          }
        }

        // 0f. Hovered or Selected Fence Edge vertex & midpoint '+' split handle
        const activeEdgeTarget = store.selectedEdge ?? hoverEdgeRef.current;
        if (activeEdgeTarget) {
          const ef = store.layout.fences.find((f) => f.id === activeEdgeTarget.fenceId);
          const ei = activeEdgeTarget.edgeIndex;
          if (ef && ef.points[ei] && ef.points[ei + 1]) {
            const a = ef.points[ei];
            const b = ef.points[ei + 1];
            if (store.selectedEdge && Math.hypot(rawPt.x - a.x, rawPt.y - a.y) <= handleTol) {
              startFenceVertexDrag(ef.id, ei);
              return;
            }
            if (store.selectedEdge && Math.hypot(rawPt.x - b.x, rawPt.y - b.y) <= handleTol) {
              startFenceVertexDrag(ef.id, ei + 1);
              return;
            }
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            if (Math.hypot(rawPt.x - mx, rawPt.y - my) <= handleTol) {
              const nextPts = [...ef.points];
              const inserted = store.snapToGrid
                ? { x: Math.round(mx), y: Math.round(my) }
                : { x: mx, y: my };
              nextPts.splice(ei + 1, 0, inserted);
              store.updateFence(ef.id, nextPts);
              store.setSelectedEdge(null);
              selectedNodesRef.current = [
                { kind: 'fence', entityId: ef.id, vertexIdx: ei + 1 },
              ];
              setSelectedNodesCount(1);
              startFenceVertexDrag(ef.id, ei + 1);
              return;
            }
          }
        }

        // 0g-road. Selected Road vertex handles & midpoint '+' split handles (like Fences!)
        const selRoad = (store.layout.roads ?? []).find((r) => r.id === store.selectedId);
        if (selRoad) {
          for (let i = 0; i < selRoad.points.length; i++) {
            const p = selRoad.points[i];
            if (Math.hypot(rawPt.x - p.x, rawPt.y - p.y) <= handleTol) {
              draggingRoadVertexRef.current = { roadId: selRoad.id, vertexIdx: i };
              return;
            }
          }
          for (let ei = 0; ei < selRoad.points.length - 1; ei++) {
            const a = selRoad.points[ei];
            const b = selRoad.points[ei + 1];
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            if (Math.hypot(rawPt.x - mx, rawPt.y - my) <= handleTol) {
              const nextPts = [...selRoad.points];
              const inserted = store.snapToGrid
                ? { x: Math.round(mx), y: Math.round(my) }
                : { x: mx, y: my };
              nextPts.splice(ei + 1, 0, inserted);
              const curWidths = Array.from(
                { length: selRoad.points.length - 1 },
                (_, idx) => selRoad.edge_widths?.[idx] ?? selRoad.width ?? 6,
              );
              const splitW = curWidths[ei] ?? selRoad.width ?? 6;
              curWidths.splice(ei, 1, splitW, splitW);
              store.updateRoad(selRoad.id, { points: nextPts, edge_widths: curWidths });
              draggingRoadVertexRef.current = { roadId: selRoad.id, vertexIdx: ei + 1 };
              return;
            }
          }
        }

        // 0g. Whole-selected Fence midpoint '+' handles (splits edge without selecting neighbor nodes)
        const selFence = store.layout.fences.find((f) => f.id === store.selectedId);
        if (selFence) {
          for (let ei = 0; ei < selFence.points.length - 1; ei++) {
            const a = selFence.points[ei];
            const b = selFence.points[ei + 1];
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            if (Math.hypot(rawPt.x - mx, rawPt.y - my) <= handleTol) {
              const nextPts = [...selFence.points];
              const inserted = store.snapToGrid
                ? { x: Math.round(mx), y: Math.round(my) }
                : { x: mx, y: my };
              nextPts.splice(ei + 1, 0, inserted);
              store.updateFence(selFence.id, nextPts);
              store.setSelectedIds([]);
              selectedNodesRef.current = [
                { kind: 'fence', entityId: selFence.id, vertexIdx: ei + 1 },
              ];
              setSelectedNodesCount(1);
              startFenceVertexDrag(selFence.id, ei + 1);
              return;
            }
          }
        }

        // 0h. Midpoint '+' split handles on any fence edges currently highlighted via selected nodes
        if (selectedNodesRef.current.length >= 2) {
          const selKeys = new Set(
            selectedNodesRef.current.map((n) => `${n.kind}:${n.entityId}:${n.vertexIdx}`),
          );
          for (const f of store.layout.fences) {
            for (let ei = 0; ei < f.points.length - 1; ei++) {
              if (!selKeys.has(`fence:${f.id}:${ei}`) || !selKeys.has(`fence:${f.id}:${ei + 1}`)) {
                continue;
              }
              const a = f.points[ei];
              const b = f.points[ei + 1];
              const mx = (a.x + b.x) / 2;
              const my = (a.y + b.y) / 2;
              if (Math.hypot(rawPt.x - mx, rawPt.y - my) <= handleTol) {
                const nextPts = [...f.points];
                const inserted = store.snapToGrid
                  ? { x: Math.round(mx), y: Math.round(my) }
                  : { x: mx, y: my };
                nextPts.splice(ei + 1, 0, inserted);
                store.updateFence(f.id, nextPts);
                selectedNodesRef.current = [
                  { kind: 'fence', entityId: f.id, vertexIdx: ei + 1 },
                ];
                setSelectedNodesCount(1);
                startFenceVertexDrag(f.id, ei + 1);
                return;
              }
            }
          }
        }

        // Gizmo X/Y/XY, group rotation, selection & whole-item dragging
        const movableIds = store.selectedIds.filter((id) => id !== '__site_boundary__');
        if (movableIds.length > 0) {
          let sx = 0;
          let sy = 0;
          let count = 0;
          for (const id of movableIds) {
            const st = store.layout.stages.find((x) => x.id === id);
            if (st) {
              sx += st.x + st.width / 2;
              sy += st.y + st.height / 2;
              count++;
              continue;
            }
            const gd = store.layout.guards.find((x) => x.id === id);
            if (gd) {
              sx += gd.x;
              sy += gd.y;
              count++;
              continue;
            }
            const ad = store.layout.ad_spots.find((x) => x.id === id);
            if (ad) {
              sx += ad.x;
              sy += ad.y;
              count++;
              continue;
            }
            const gt = store.layout.gates.find((x) => x.id === id);
            if (gt) {
              sx += gt.x;
              sy += gt.y;
              count++;
              continue;
            }
            const fn = store.layout.fences.find((x) => x.id === id);
            if (fn && fn.points.length > 0) {
              sx += fn.points.reduce((a, p) => a + p.x, 0) / fn.points.length;
              sy += fn.points.reduce((a, p) => a + p.y, 0) / fn.points.length;
              count++;
            }
          }
          if (count > 0) {
            const gx = sx / count;
            const gy = sy / count;
            const pivotTol = 8 / viewRef.current.scale;

            if (movableIds.length > 1) {
              const rotRWorld = 26 / viewRef.current.scale;
              const rx = gx + Math.cos(Math.PI / 4) * rotRWorld;
              const ry = gy + Math.sin(Math.PI / 4) * rotRWorld;
              if (Math.hypot(rawPt.x - rx, rawPt.y - ry) <= 10 / viewRef.current.scale) {
                rotatingGroupRef.current = {
                  ids: new Set(movableIds),
                  pivot: { x: gx, y: gy },
                  startAngle: Math.atan2(rawPt.y - gy, rawPt.x - gx),
                  currentDelta: 0,
                  origLayout: JSON.parse(JSON.stringify(store.layout)),
                };
                return;
              }
            }

            if (Math.hypot(rawPt.x - gx, rawPt.y - gy) <= pivotTol) {
              draggingGroupRef.current = {
                ids: new Set(movableIds),
                startPt: rawPt,
                origLayout: JSON.parse(JSON.stringify(store.layout)),
              };
              return;
            }

            const arrowWorld = 36 / viewRef.current.scale;
            const axisTol = 9 / viewRef.current.scale;
            const dX = distToSegment(
              rawPt,
              { x: gx + 8 / viewRef.current.scale, y: gy },
              { x: gx + arrowWorld + 4 / viewRef.current.scale, y: gy },
            );
            const dY = distToSegment(
              rawPt,
              { x: gx, y: gy + 8 / viewRef.current.scale },
              { x: gx, y: gy + arrowWorld + 4 / viewRef.current.scale },
            );
            if (dX <= axisTol || dY <= axisTol) {
              draggingAxisRef.current = {
                axis: dX <= dY ? 'x' : 'y',
                ids: new Set(movableIds),
                startPt: rawPt,
                origLayout: JSON.parse(JSON.stringify(store.layout)),
              };
              return;
            }
          }
        }

        // Check fence vertex nodes first: Ctrl+Click selects whole fence, Shift+Click toggles node, regular click drags node(s)!
        const nodeTol = Math.max(1.4, 10 / viewRef.current.scale);
        for (const fn of store.layout.fences) {
          for (let i = 0; i < fn.points.length; i++) {
            const v = fn.points[i];
            if (Math.hypot(rawPt.x - v.x, rawPt.y - v.y) <= nodeTol) {
              if (isCtrl) {
                selectWholeFence(fn.id, e.shiftKey);
                return;
              }
              if (e.shiftKey) {
                const cur = dedupeNodes(selectedNodesRef.current);
                const exists = cur.findIndex(
                  (n) => n.kind === 'fence' && n.entityId === fn.id && n.vertexIdx === i,
                );
                selectedNodesRef.current =
                  exists !== -1
                    ? cur.filter((_, idx) => idx !== exists)
                    : [...cur, { kind: 'fence', entityId: fn.id, vertexIdx: i }];
                if (exists === -1 && store.selectedIds.includes(fn.id)) {
                  store.setSelectedIds(store.selectedIds.filter((id) => id !== fn.id));
                }
                setSelectedNodesCount(selectedNodesRef.current.length);
                return;
              }
              if (
                selectedNodesRef.current.length > 1 &&
                selectedNodesRef.current.some(
                  (n) => n.kind === 'fence' && n.entityId === fn.id && n.vertexIdx === i,
                )
              ) {
                draggingSelectedNodesRef.current = {
                  startPt: rawPt,
                  origLayout: JSON.parse(JSON.stringify(store.layout)),
                };
                return;
              }
              if (store.selectedIds.includes(fn.id)) {
                store.setSelectedIds(store.selectedIds.filter((id) => id !== fn.id));
              }
              selectedNodesRef.current = [{ kind: 'fence', entityId: fn.id, vertexIdx: i }];
              setSelectedNodesCount(1);
              startFenceVertexDrag(fn.id, i);
              return;
            }
          }
        }

        // Fence edge click: Ctrl+Click selects whole fence, Shift+Click toggles the edge's 2 nodes, plain click selects ONLY that edge
        const fenceEdgeHit = hitTestFenceEdge(store.layout, rawPt, edgeTol);
        if (fenceEdgeHit) {
          if (isCtrl) {
            selectWholeFence(fenceEdgeHit.fenceId, e.shiftKey);
            return;
          }
          if (e.shiftKey) {
            toggleFenceEdgeNodes(fenceEdgeHit.fenceId, fenceEdgeHit.edgeIndex);
            return;
          }
          selectedNodesRef.current = [];
          setSelectedNodesCount(0);
          store.setSelectedEdge(fenceEdgeHit);
          return;
        }

        const hit = hitTest(store.layout, rawPt, edgeTol);

        // Shift+Click toggles non-fence item in multi-selection (and preserves selection if clicking empty space!)
        if (e.shiftKey) {
          if (hit && hit !== '__site_boundary__') {
            store.toggleSelectedId(hit);
            return;
          }
          marqueeRef.current = { start: rawPt, current: rawPt, additive: true };
          return;
        }

        // Empty space click -> clear selection & start marquee box selection
        if (!hit) {
          store.setSelectedIds([]);
          selectedNodesRef.current = [];
          setSelectedNodesCount(0);
          marqueeRef.current = { start: rawPt, current: rawPt, additive: false };
          return;
        }

        // Clicking an already-selected item inside a multi-selection -> drag entire group together!
        if (store.selectedIds.length > 1 && store.selectedIds.includes(hit)) {
          draggingGroupRef.current = {
            ids: new Set(store.selectedIds),
            startPt: rawPt,
            origLayout: JSON.parse(JSON.stringify(store.layout)),
          };
          return;
        }

        store.setSelectedId(hit);
        if (hit) {
          const st = store.layout.stages.find((s) => s.id === hit);
          const gd = store.layout.guards.find((g) => g.id === hit);
          const ad = store.layout.ad_spots.find((a) => a.id === hit);
          const gt = store.layout.gates.find((g) => g.id === hit);
          if (st) draggingEntityRef.current = { id: hit, dx: rawPt.x - st.x, dy: rawPt.y - st.y, origX: st.x, origY: st.y, moved: false };
          else if (gd) draggingEntityRef.current = { id: hit, dx: rawPt.x - gd.x, dy: rawPt.y - gd.y, origX: gd.x, origY: gd.y, moved: false };
          else if (ad) draggingEntityRef.current = { id: hit, dx: rawPt.x - ad.x, dy: rawPt.y - ad.y, origX: ad.x, origY: ad.y, moved: false };
          else if (gt) draggingEntityRef.current = { id: hit, dx: rawPt.x - gt.x, dy: rawPt.y - gt.y, origX: gt.x, origY: gt.y, moved: false };
        }
        break;
      }
      case 'land': {
        if (e.detail >= 2) return;
        const draft = landDraftRef.current;
        const resolved = resolveDraftPoint(rawPt, draft, e.shiftKey);
        if (draft.length >= 3 && Math.hypot(resolved.x - draft[0].x, resolved.y - draft[0].y) <= 2.8) {
          commitActiveDraft(false, true);
          return;
        }
        draft.push(resolved);
        setDraftCount(draft.length);
        break;
      }
      case 'zone': {
        if (e.detail >= 2 || pendingZoneCutRef.current) return;
        const draft = zoneDraftRef.current;
        const snapTol = Math.max(1.2, 12 / viewRef.current.scale);
        const resolved = resolveDraftPoint(rawPt, draft, e.shiftKey, null);
        const snap = snapToZoneAnchor(resolved, store.layout, snapTol);
        const pt = snap.point;

        // Zone edges & nodes must stay strictly inside or on the land boundary
        if (!pointInOrOnAnyLand(pt.x, pt.y, store.layout)) {
          return;
        }

        // 1. Close standalone node-to-node loop by clicking back on the starting node
        if (
          draft.length >= 3 &&
          Math.hypot(pt.x - draft[0].x, pt.y - draft[0].y) <= Math.max(2.2, 14 / viewRef.current.scale)
        ) {
          if (!zonePolygonIntersectsExisting(draft, store.layout)) {
            store.addZone([...draft]);
            zoneDraftRef.current = [];
            zoneStartAnchorRef.current = null;
            setDraftCount(0);
          }
          return;
        }

        // Block any segment that crosses another zone edge or self-intersects
        const prevPt = draft[draft.length - 1];
        if (prevPt && segmentCrossesAnyZone(prevPt, pt, store.layout, draft)) {
          return;
        }

        // 2. Always stop & split when connecting to another edge/node on the land or zone boundary!
        if (draft.length >= 1 && snap.snapped && Math.hypot(pt.x - draft[0].x, pt.y - draft[0].y) > 1.0) {
          const cut = buildBothCutSides(draft, pt, store.layout, Math.max(1.8, 16 / viewRef.current.scale));
          if (cut) {
            const validA = !zonePolygonIntersectsExisting(cut.sideA, store.layout, cut.replaceZoneId);
            const validB = !zonePolygonIntersectsExisting(cut.sideB, store.layout, cut.replaceZoneId);
            if (!validA && !validB) {
              return;
            }
            const zCount = (store.layout.zones ?? []).length;
            setPendingZoneCut({
              sideA: cut.sideA,
              sideB: cut.sideB,
              replaceZoneId: cut.replaceZoneId,
              useA: validA,
              useB: validB,
              nameA: `Zone ${zCount + 1}`,
              nameB: `Zone ${zCount + 2}`,
              colorA: ZONE_SWATCHES[zCount % ZONE_SWATCHES.length],
              colorB: ZONE_SWATCHES[(zCount + 1) % ZONE_SWATCHES.length],
            });
            zoneDraftRef.current = [];
            zoneStartAnchorRef.current = null;
            setDraftCount(0);
            return;
          }
        }

        const last = draft[draft.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.35) {
          if (draft.length === 0) {
            zoneStartAnchorRef.current = snap.snapped ? snap : null;
          }
          draft.push(pt);
          setDraftCount(draft.length);
        }
        break;
      }
      case 'road': {
        // Roads can go under any object, but must stay inside the land boundary!
        if (e.detail >= 2) return;
        const draft = roadDraftRef.current;
        const pt = resolveDraftPoint(rawPt, draft, e.shiftKey, null);
        if (!pointInOrOnAnyLand(pt.x, pt.y, store.layout)) {
          return;
        }
        const last = draft[draft.length - 1];
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.25) {
          draft.push(pt);
          setDraftCount(draft.length);
        }
        break;
      }
      case 'fence': {
        if (e.detail >= 2) return;
        const draft = fenceDraftRef.current;
        const pt = resolveDraftPoint(rawPt, draft, e.shiftKey, fixedFenceLenRef.current);

        // If appending to an existing open fence, clicking its opposite endpoint closes the loop!
        const appendTarget = appendFenceTargetRef.current;
        if (appendTarget && draft.length >= 2) {
          const targetFence = store.layout.fences.find((f) => f.id === appendTarget.fenceId);
          if (targetFence && targetFence.points.length >= 2) {
            const closePt =
              appendTarget.end === 'end'
                ? targetFence.points[0]
                : targetFence.points[targetFence.points.length - 1];
            if (Math.hypot(pt.x - closePt.x, pt.y - closePt.y) <= 2.8) {
              if (!segmentCrossesAnyFence(draft[draft.length - 1], closePt, store.layout, draft)) {
                draft.push({ x: closePt.x, y: closePt.y });
                commitActiveDraft(false, false);
              }
              return;
            }
          }
        }

        // Close standalone fence loop by clicking back on the starting point!
        if (!appendTarget && draft.length >= 3 && Math.hypot(pt.x - draft[0].x, pt.y - draft[0].y) <= 2.8) {
          if (!segmentCrossesAnyFence(draft[draft.length - 1], draft[0], store.layout, draft)) {
            commitActiveDraft(false, true);
          }
          return;
        }
        if (!pointInOrOnAnyLand(pt.x, pt.y, store.layout)) {
          return;
        }
        if (pointHitsAnyObstacle(pt, store.layout)) {
          return;
        }
        const last = draft[draft.length - 1];
        if (last && segmentCrossesAnyFence(last, pt, store.layout, draft)) {
          return;
        }
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.2) {
          if (draft.length === 0) {
            const openHit = findOpenFenceEndpoint(store.layout, pt, 0.25);
            appendFenceTargetRef.current = openHit
              ? { fenceId: openHit.fenceId, end: openHit.end }
              : null;
          }
          draft.push(pt);
          setDraftCount(draft.length);
        }
        break;
      }
      case 'stage_main':
      case 'stage_second':
      case 'stage_tent':
      case 'stage_vip': {
        const kind =
          store.activeTool === 'stage_main'
            ? 'main'
            : store.activeTool === 'stage_second'
              ? 'second'
              : store.activeTool === 'stage_vip'
                ? 'vip'
                : 'tent';
        const sw = kind === 'main' ? 16 : kind === 'second' ? 14 : kind === 'vip' ? 14 : 12;
        const sh = kind === 'main' ? 24 : kind === 'second' ? 18 : kind === 'vip' ? 16 : 12;
        const fitted = fitStageAtCenter(sitePt.x, sitePt.y, sw, sh, store.layout, 2);
        if (!fitted) {
          return;
        }
        store.addStage({
          id: uid('stage'),
          name:
            kind === 'main'
              ? 'Main Stage'
              : kind === 'second'
                ? 'Second Stage'
                : kind === 'vip'
                  ? 'VIP Stage'
                  : 'DJ Tent',
          kind,
          x: fitted.x,
          y: fitted.y,
          width: fitted.width,
          height: fitted.height,
          capacity: kind === 'main' ? 1500 : kind === 'second' ? 900 : kind === 'vip' ? 250 : 500,
          popularity: kind === 'main' ? 1.0 : kind === 'second' ? 0.7 : kind === 'vip' ? 1.2 : 0.5,
          active: true,
        });
        break;
      }
      case 'guard_throttle':
      case 'guard_redirect':
      case 'guard_medic':
      case 'guard_medic_alarm':
      case 'guard_medic_patrol':
      case 'guard_medic_static': {
        if (!pointInAnyLand(sitePt.x, sitePt.y, store.layout) || pointOverlapsOtherObjects(sitePt, store.layout)) {
          return;
        }
        const tool = store.activeTool;
        const role =
          tool === 'guard_medic_static'
            ? 'medic_static'
            : tool === 'guard_medic_patrol'
              ? 'medic_patrol'
              : tool === 'guard_medic_alarm' || tool === 'guard_medic'
                ? 'medic_alarm'
                : 'security';
        const isMoving =
          tool === 'guard_redirect' ||
          role === 'medic_alarm' ||
          role === 'medic_patrol';
        const name =
          role === 'medic_static'
            ? 'Static Medic'
            : role === 'medic_patrol'
              ? 'Patrol Medic'
              : role === 'medic_alarm'
                ? 'Alarm Medic'
                : isMoving
                  ? 'Moving Guard'
                  : 'Static Guard';
        store.addGuard({
          id: uid(role === 'security' ? 'guard' : 'medic'),
          name,
          x: sitePt.x,
          y: sitePt.y,
          radius: role === 'security' ? 10 : 12,
          mode: tool === 'guard_redirect' ? 'redirect' : 'throttle',
          redirect_angle: -1.2,
          queue_capacity: 16,
          mobile: isMoving,
          role,
        });
        break;
      }
      case 'ad_spot':
      case 'fun_ferris':
      case 'fun_arcade':
      case 'fun_food':
      case 'fun_chill':
      case 'fun_custom': {
        if (!pointInAnyLand(sitePt.x, sitePt.y, store.layout) || pointOverlapsOtherObjects(sitePt, store.layout)) {
          return;
        }
        if (store.activeTool === 'fun_custom') {
          const d = store.customDraft;
          store.addAdSpot({
            id: uid('fun'),
            name: d.name.trim() || 'Custom Attraction',
            kind: 'custom',
            custom_type: d.custom_type.trim(),
            color: d.color,
            x: sitePt.x,
            y: sitePt.y,
            radius: d.radius,
            pull_strength: d.pull_strength,
            dwell_seconds: d.dwell_seconds,
            capacity: Math.max(1, Math.round(d.capacity)),
            fun: d.fun,
            active: true,
          });
          break;
        }
        const meta =
          store.activeTool === 'fun_ferris'
            ? { kind: 'ferris' as const, name: 'Ferris Wheel', radius: 22, pull: 0.85, dwell: 14 }
            : store.activeTool === 'fun_arcade'
              ? { kind: 'arcade' as const, name: 'Arcade / Games', radius: 18, pull: 0.8, dwell: 12 }
              : store.activeTool === 'fun_food'
                ? { kind: 'food' as const, name: 'Food & Drinks', radius: 20, pull: 0.8, dwell: 10 }
                : store.activeTool === 'fun_chill'
                  ? { kind: 'chill' as const, name: 'Chill Lounge', radius: 18, pull: 0.7, dwell: 11 }
                  : { kind: 'ad' as const, name: 'Advertised Spot', radius: 18, pull: 0.75, dwell: 8 };
        store.addAdSpot({
          id: uid(meta.kind === 'ad' ? 'ad' : 'fun'),
          name: meta.name,
          kind: meta.kind,
          x: sitePt.x,
          y: sitePt.y,
          radius: meta.radius,
          pull_strength: meta.pull,
          dwell_seconds: meta.dwell,
          capacity: defaultAttractionCapacity(meta.kind),
          active: true,
        });
        break;
      }
      case 'gate_entrance':
      case 'gate_vip': {
        if (e.detail >= 2) return;
        const draft = fenceDraftRef.current;
        const pt = resolveDraftPoint(rawPt, draft, e.shiftKey, fixedFenceLenRef.current);
        if (!pointInOrOnAnyLand(pt.x, pt.y, store.layout)) {
          return;
        }
        if (pointHitsAnyObstacle(pt, store.layout)) {
          return;
        }
        if (draft.length === 0) {
          draft.push(pt);
          setDraftCount(1);
        } else {
          const start = draft[0];
          if (Math.hypot(pt.x - start.x, pt.y - start.y) <= 0.4) {
            return;
          }
          if (segmentCrossesAnyFence(start, pt, store.layout, draft)) {
            return;
          }
          const isVipQueue = store.activeTool === 'gate_vip';
          store.addFence({
            id: uid(isVipQueue ? 'vipqueue' : 'queue'),
            points: [start, pt],
            vip: isVipQueue,
            kind: isVipQueue ? 'vip_queue' : 'queue',
          });
          fenceDraftRef.current = [];
          appendFenceTargetRef.current = null;
          setDraftCount(0);
        }
        break;
      }
      case 'gate_parking': {
        if (!pointInAnyLand(sitePt.x, sitePt.y, store.layout)) {
          return;
        }
        const fittedParking = fitGateAtPoint(sitePt.x, sitePt.y, 18, 0, store.layout, 1);
        if (!fittedParking) {
          return;
        }
        const parkingCount = store.layout.gates.filter((g) => g.kind === 'parking').length;
        store.addGate({
          id: uid('parking'),
          name: `Parking ${parkingCount + 1}`,
          kind: 'parking',
          x: sitePt.x,
          y: sitePt.y,
          width: fittedParking.width,
          rotation: 0,
          spawn_rate: 20,
        });
        break;
      }
      case 'gate_spawn': {
        if (!pointInAnyLand(sitePt.x, sitePt.y, store.layout)) {
          return;
        }
        const fittedSpawn = fitGateAtPoint(sitePt.x, sitePt.y, 8, 0, store.layout, 1);
        if (!fittedSpawn) {
          return;
        }
        const spawnCount = store.layout.gates.filter((g) => g.kind === 'spawn').length;
        store.addGate({
          id: uid('spawn'),
          name: `Entrance ${spawnCount + 1}`,
          kind: 'spawn',
          x: sitePt.x,
          y: sitePt.y,
          width: fittedSpawn.width,
          rotation: 0,
          spawn_rate: 15,
        });
        break;
      }
      case 'gate_exit':
      case 'gate_queue': {
        if (!pointInAnyLand(sitePt.x, sitePt.y, store.layout)) {
          return;
        }
        const fittedGate = fitGateAtPoint(sitePt.x, sitePt.y, 12, 0, store.layout, 1);
        if (!fittedGate) {
          return;
        }
        const kind = store.activeTool === 'gate_queue' ? 'queue' : 'exit';
        store.addGate({
          id: uid('gate'),
          name: kind === 'exit' ? 'Exit' : 'Queue',
          kind,
          x: sitePt.x,
          y: sitePt.y,
          width: fittedGate.width,
          spawn_rate: 0,
        });
        break;
      }
    }
  };

  const handleDoubleClick = () => {
    commitActiveDraft(false);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas) {
      const rect = canvas.getBoundingClientRect();
      hoverScreenRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }

    if (isPanningRef.current) {
      viewRef.current.offsetX = panStartRef.current.ox + (e.clientX - panStartRef.current.x);
      viewRef.current.offsetY = panStartRef.current.oy + (e.clientY - panStartRef.current.y);
      return;
    }

    const store = useFestivalStore.getState();
    const rawPt = clientToWorld(e.clientX, e.clientY, { snap: false, clampSite: false });
    let pt: Vec2;
    if (
      store.activeTool === 'fence' ||
      store.activeTool === 'gate_entrance' ||
      store.activeTool === 'gate_vip'
    ) {
      pt = resolveDraftPoint(rawPt, fenceDraftRef.current, e.shiftKey, fixedFenceLenRef.current);
    } else if (store.activeTool === 'land') {
      pt = resolveDraftPoint(rawPt, landDraftRef.current, e.shiftKey, null);
    } else if (store.activeTool === 'road') {
      pt = resolveDraftPoint(rawPt, roadDraftRef.current, e.shiftKey, null);
    } else {
      pt = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
      cadGuidesRef.current = { parallel: null, symmetry: null };
    }

    hoverWorldRef.current = pt;
    setCursorMeters(pt);

    if (store.mode === 'edit' && store.activeTool === 'select' && !store.editingRouteGuardId) {
      const nodeTol = Math.max(1.4, 10 / viewRef.current.scale);
      let foundNode: {
        kind: 'fence' | 'land' | 'stage';
        entityId: string;
        vertexIdx: number;
        x: number;
        y: number;
      } | null = null;

      // 1. Check custom stage vertices on selected stage
      const selStage = store.layout.stages.find((s) => s.id === store.selectedId);
      if (selStage && selStage.custom_points && selStage.custom_points.length >= 3) {
        const cx = selStage.x + selStage.width / 2;
        const cy = selStage.y + selStage.height / 2;
        const rot = selStage.rotation ?? 0;
        for (let i = 0; i < selStage.custom_points.length; i++) {
          const wp = rotatePoint(
            cx + selStage.custom_points[i].x,
            cy + selStage.custom_points[i].y,
            cx,
            cy,
            rot,
          );
          if (Math.hypot(rawPt.x - wp.x, rawPt.y - wp.y) <= nodeTol) {
            foundNode = { kind: 'stage', entityId: selStage.id, vertexIdx: i, x: wp.x, y: wp.y };
            break;
          }
        }
      }

      // 2. Check selected land parcel vertices
      if (!foundNode) {
        const selLand = getLandPolys(store.layout).find((l) => l.id === store.selectedId);
        if (selLand) {
          for (let i = 0; i < selLand.points.length; i++) {
            const p = selLand.points[i];
            if (Math.hypot(rawPt.x - p.x, rawPt.y - p.y) <= nodeTol) {
              foundNode = { kind: 'land', entityId: selLand.id, vertexIdx: i, x: p.x, y: p.y };
              break;
            }
          }
        }
      }

      // 3. Check all fence vertices
      if (!foundNode) {
        outerFence: for (const fn of store.layout.fences) {
          for (let i = 0; i < fn.points.length; i++) {
            const p = fn.points[i];
            if (Math.hypot(rawPt.x - p.x, rawPt.y - p.y) <= nodeTol) {
              foundNode = { kind: 'fence', entityId: fn.id, vertexIdx: i, x: p.x, y: p.y };
              break outerFence;
            }
          }
        }
      }

      hoverNodeRef.current = foundNode;
      if (foundNode) {
        hoverEdgeRef.current = null;
      } else {
        const hoverTol = Math.max(1.4, 9 / viewRef.current.scale);
        hoverEdgeRef.current = hitTestFenceEdge(store.layout, rawPt, hoverTol);
      }
    } else {
      hoverNodeRef.current = null;
      hoverEdgeRef.current = null;
    }

    const eDrag = draggingEdgeRef.current;
    if (eDrag) {
      const fence = store.layout.fences.find((f) => f.id === eDrag.fenceId);
      if (fence && fence.points[eDrag.edgeIndex] && fence.points[eDrag.edgeIndex + 1]) {
        let dx = rawPt.x - eDrag.startPt.x;
        let dy = rawPt.y - eDrag.startPt.y;
        if (store.snapToGrid) {
          dx = Math.round(dx);
          dy = Math.round(dy);
        }
        const nextA = clampPointToLand({ x: eDrag.origA.x + dx, y: eDrag.origA.y + dy }, store.layout);
        const nextB = clampPointToLand({ x: eDrag.origB.x + dx, y: eDrag.origB.y + dy }, store.layout);
        const nextPts = fence.points.map((p, idx) =>
          idx === eDrag.edgeIndex ? nextA : idx === eDrag.edgeIndex + 1 ? nextB : p,
        );
        store.updateFence(fence.id, nextPts);
      }
      return;
    }

    if (marqueeRef.current) {
      marqueeRef.current.current = rawPt;
      return;
    }

    const nodesDrag = draggingSelectedNodesRef.current;
    if (nodesDrag && selectedNodesRef.current.length > 0) {
      let dx = rawPt.x - nodesDrag.startPt.x;
      let dy = rawPt.y - nodesDrag.startPt.y;
      if (store.snapToGrid) {
        dx = Math.round(dx);
        dy = Math.round(dy);
      }
      const next: FestivalLayout = JSON.parse(JSON.stringify(nodesDrag.origLayout));
      const touchedStageIds = new Set<string>();
      for (const node of selectedNodesRef.current) {
        if (node.kind === 'land') {
          if (next.lands && next.lands.length > 0) {
            const land = next.lands.find(
              (l) => l.id === node.entityId || (node.entityId === '__site_boundary__' && l === next.lands![0]),
            );
            if (land && land.points[node.vertexIdx]) {
              land.points[node.vertexIdx] = {
                x: land.points[node.vertexIdx].x + dx,
                y: land.points[node.vertexIdx].y + dy,
              };
            }
            next.site_boundary = next.lands[0].points.map((p) => ({ x: p.x, y: p.y }));
          } else if (next.site_boundary[node.vertexIdx]) {
            next.site_boundary[node.vertexIdx] = {
              x: next.site_boundary[node.vertexIdx].x + dx,
              y: next.site_boundary[node.vertexIdx].y + dy,
            };
          }
        } else if (node.kind === 'fence') {
          const f = next.fences.find((x) => x.id === node.entityId);
          if (f && f.points[node.vertexIdx]) {
            const p = clampPointToLand(
              { x: f.points[node.vertexIdx].x + dx, y: f.points[node.vertexIdx].y + dy },
              store.layout,
            );
            f.points[node.vertexIdx] = p;
          }
        } else if (node.kind === 'stage') {
          const s = next.stages.find((x) => x.id === node.entityId);
          if (s && s.custom_points && s.custom_points[node.vertexIdx]) {
            const rot = s.rotation ?? 0;
            const localDelta = rotatePoint(dx, dy, 0, 0, -rot);
            s.custom_points[node.vertexIdx] = {
              x: s.custom_points[node.vertexIdx].x + localDelta.x,
              y: s.custom_points[node.vertexIdx].y + localDelta.y,
            };
            touchedStageIds.add(s.id);
          }
        }
      }
      // Re-center any custom stages whose vertices were dragged so other vertices stay pinned
      for (const sid of touchedStageIds) {
        const s = next.stages.find((x) => x.id === sid);
        if (s && s.custom_points && s.custom_points.length >= 3) {
          const minX = Math.min(...s.custom_points.map((p) => p.x));
          const maxX = Math.max(...s.custom_points.map((p) => p.x));
          const minY = Math.min(...s.custom_points.map((p) => p.y));
          const maxY = Math.max(...s.custom_points.map((p) => p.y));
          const midX = (minX + maxX) / 2;
          const midY = (minY + maxY) / 2;
          const cx = s.x + s.width / 2;
          const cy = s.y + s.height / 2;
          const newCenter = rotatePoint(cx + midX, cy + midY, cx, cy, s.rotation ?? 0);
          const newW = Math.max(4, Math.round((maxX - minX) * 10) / 10);
          const newH = Math.max(4, Math.round((maxY - minY) * 10) / 10);
          s.x = Math.round((newCenter.x - newW / 2) * 10) / 10;
          s.y = Math.round((newCenter.y - newH / 2) * 10) / 10;
          s.width = newW;
          s.height = newH;
          s.custom_points = s.custom_points.map((p) => ({
            x: Math.round((p.x - midX) * 10) / 10,
            y: Math.round((p.y - midY) * 10) / 10,
          }));
        }
      }
      store.applyLayoutSnapshot(next);
      return;
    }

    const axisDrag = draggingAxisRef.current;
    if (axisDrag) {
      let dx = axisDrag.axis === 'x' ? rawPt.x - axisDrag.startPt.x : 0;
      let dy = axisDrag.axis === 'y' ? rawPt.y - axisDrag.startPt.y : 0;
      if (store.snapToGrid) {
        dx = Math.round(dx);
        dy = Math.round(dy);
      }
      const next: FestivalLayout = JSON.parse(JSON.stringify(axisDrag.origLayout));
      for (const s of next.stages) {
        if (axisDrag.ids.has(s.id)) {
          const curStage = store.layout.stages.find((x) => x.id === s.id) ?? s;
          const clamped = clampStagePositionToLand(
            curStage.x,
            curStage.y,
            s.x + dx,
            s.y + dy,
            s.width,
            s.height,
            s.rotation ?? 0,
            store.layout,
            store.snapToGrid,
            s.custom_points,
          );
          s.x = axisDrag.axis === 'x' ? clamped.x : s.x;
          s.y = axisDrag.axis === 'y' ? clamped.y : s.y;
        }
      }
      for (const g of next.guards) {
        if (axisDrag.ids.has(g.id)) {
          const p = clampPointToLand({ x: g.x + dx, y: g.y + dy }, store.layout);
          g.x = axisDrag.axis === 'x' ? p.x : g.x;
          g.y = axisDrag.axis === 'y' ? p.y : g.y;
        }
      }
      for (const a of next.ad_spots) {
        if (axisDrag.ids.has(a.id)) {
          const p = clampPointToLand({ x: a.x + dx, y: a.y + dy }, store.layout);
          a.x = axisDrag.axis === 'x' ? p.x : a.x;
          a.y = axisDrag.axis === 'y' ? p.y : a.y;
        }
      }
      for (const g of next.gates) {
        if (axisDrag.ids.has(g.id)) {
          const p = clampPointToLand({ x: g.x + dx, y: g.y + dy }, store.layout);
          g.x = axisDrag.axis === 'x' ? p.x : g.x;
          g.y = axisDrag.axis === 'y' ? p.y : g.y;
        }
      }
      for (const f of next.fences) {
        if (axisDrag.ids.has(f.id)) {
          f.points = f.points.map((p) => {
            const c = clampPointToLand({ x: p.x + dx, y: p.y + dy }, store.layout);
            return {
              x: axisDrag.axis === 'x' ? c.x : p.x,
              y: axisDrag.axis === 'y' ? c.y : p.y,
            };
          });
        }
      }
      store.applyLayoutSnapshot(next);
      return;
    }

    const gDrag = draggingGroupRef.current;
    if (gDrag) {
      let dx = rawPt.x - gDrag.startPt.x;
      let dy = rawPt.y - gDrag.startPt.y;
      if (store.snapToGrid) {
        dx = Math.round(dx);
        dy = Math.round(dy);
      }
      const next: FestivalLayout = JSON.parse(JSON.stringify(gDrag.origLayout));
      for (const s of next.stages) {
        if (gDrag.ids.has(s.id)) {
          const curStage = store.layout.stages.find((x) => x.id === s.id) ?? s;
          const clamped = clampStagePositionToLand(
            curStage.x,
            curStage.y,
            s.x + dx,
            s.y + dy,
            s.width,
            s.height,
            s.rotation ?? 0,
            store.layout,
            store.snapToGrid,
            s.custom_points,
          );
          s.x = clamped.x;
          s.y = clamped.y;
        }
      }
      for (const g of next.guards) {
        if (gDrag.ids.has(g.id)) {
          const p = clampPointToLand({ x: g.x + dx, y: g.y + dy }, store.layout);
          g.x = p.x;
          g.y = p.y;
        }
      }
      for (const a of next.ad_spots) {
        if (gDrag.ids.has(a.id)) {
          const p = clampPointToLand({ x: a.x + dx, y: a.y + dy }, store.layout);
          a.x = p.x;
          a.y = p.y;
        }
      }
      for (const g of next.gates) {
        if (gDrag.ids.has(g.id)) {
          const p = clampPointToLand({ x: g.x + dx, y: g.y + dy }, store.layout);
          g.x = p.x;
          g.y = p.y;
        }
      }
      for (const f of next.fences) {
        if (gDrag.ids.has(f.id)) {
          f.points = f.points.map((p) => clampPointToLand({ x: p.x + dx, y: p.y + dy }, store.layout));
        }
      }
      store.applyLayoutSnapshot(next);
      return;
    }

    const rotGroup = rotatingGroupRef.current;
    if (rotGroup) {
      let delta = Math.atan2(rawPt.y - rotGroup.pivot.y, rawPt.x - rotGroup.pivot.x) - rotGroup.startAngle;
      if (store.orthoMode || e.shiftKey) {
        delta = Math.round(delta / (Math.PI / 12)) * (Math.PI / 12);
      }
      rotGroup.currentDelta = delta;

      const { x: cx, y: cy } = rotGroup.pivot;
      const next: FestivalLayout = JSON.parse(JSON.stringify(rotGroup.origLayout));

      for (const s of next.stages) {
        if (rotGroup.ids.has(s.id)) {
          const nc = rotatePoint(s.x + s.width / 2, s.y + s.height / 2, cx, cy, delta);
          s.x = nc.x - s.width / 2;
          s.y = nc.y - s.height / 2;
          s.rotation = (s.rotation ?? 0) + delta;
        }
      }
      for (const g of next.guards) {
        if (rotGroup.ids.has(g.id)) {
          const np = rotatePoint(g.x, g.y, cx, cy, delta);
          g.x = np.x;
          g.y = np.y;
          g.redirect_angle += delta;
        }
      }
      for (const a of next.ad_spots) {
        if (rotGroup.ids.has(a.id)) {
          const np = rotatePoint(a.x, a.y, cx, cy, delta);
          a.x = np.x;
          a.y = np.y;
          a.rotation = (a.rotation ?? 0) + delta;
        }
      }
      for (const g of next.gates) {
        if (rotGroup.ids.has(g.id)) {
          const np = rotatePoint(g.x, g.y, cx, cy, delta);
          g.x = np.x;
          g.y = np.y;
          g.rotation = (g.rotation ?? 0) + delta;
        }
      }
      for (const f of next.fences) {
        if (rotGroup.ids.has(f.id)) {
          f.points = f.points.map((p) => rotatePoint(p.x, p.y, cx, cy, delta));
        }
      }
      if (layoutGroupValid(next, rotGroup.ids)) {
        store.applyLayoutSnapshot(next);
      }
      return;
    }

    const rotDrag = rotatingEntityRef.current;
    if (rotDrag) {
      const snapAngle = (ang: number) =>
        store.orthoMode || e.shiftKey ? Math.round(ang / (Math.PI / 12)) * (Math.PI / 12) : ang;

      if (rotDrag.kind === 'stage') {
        const s = store.layout.stages.find((x) => x.id === rotDrag.id);
        if (s) {
          const cx = s.x + s.width / 2;
          const cy = s.y + s.height / 2;
          let ang = snapAngle(Math.atan2(rawPt.y - cy, rawPt.x - cx) - Math.PI / 2);
          cadGuidesRef.current = { parallel: null, symmetry: null };
          if (!(store.orthoMode || e.shiftKey)) {
            const parRot = detectParallelRotation(s, ang, store.layout);
            if (parRot) {
              ang = parRot.snappedAngle;
              cadGuidesRef.current.parallel = parRot.guide;
            }
          }
          if (
            stageFitsInLand(
              s.x,
              s.y,
              s.width,
              s.height,
              ang,
              store.layout,
              new Set([s.id]),
              s.custom_points,
            )
          ) {
            store.updateStage(s.id, { rotation: ang });
          }
        }
      } else if (rotDrag.kind === 'gate') {
        const g = store.layout.gates.find((x) => x.id === rotDrag.id);
        if (g) {
          const ang = snapAngle(Math.atan2(rawPt.y - g.y, rawPt.x - g.x) - Math.PI / 2);
          if (!gateOverlapsObjects({ ...g, rotation: ang }, store.layout, g.id)) {
            store.updateGate(g.id, { rotation: ang });
          }
        }
      } else if (rotDrag.kind === 'ad') {
        const a = store.layout.ad_spots.find((x) => x.id === rotDrag.id);
        if (a) {
          const ang = snapAngle(Math.atan2(rawPt.y - a.y, rawPt.x - a.x) - Math.PI / 2);
          store.updateAdSpot(a.id, { rotation: ang });
        }
      }
      return;
    }

    const svDrag = draggingStageVertexRef.current;
    if (svDrag) {
      const s = store.layout.stages.find((x) => x.id === svDrag.stageId);
      if (s && s.custom_points && s.custom_points[svDrag.vertexIdx]) {
        const cx = s.x + s.width / 2;
        const cy = s.y + s.height / 2;
        const rot = s.rotation ?? 0;
        let clampedWorld = clampPointToLand(rawPt, store.layout);
        cadGuidesRef.current = { parallel: null, symmetry: null };
        const symTol = Math.min(0.65, 6 / viewRef.current.scale);
        const midTol = Math.min(0.75, 7 / viewRef.current.scale);
        const symHit = detectVertexSymmetry(clampedWorld, store.layout, symTol, {
          stageId: s.id,
          stageVertexIdx: svDrag.vertexIdx,
        });
        if (symHit) {
          clampedWorld = clampPointToLand(symHit.snapped, store.layout);
          cadGuidesRef.current.symmetry = symHit.guide;
        } else {
          const worldPoly = getStageWorldPolygon(s);
          const anchorWorld =
            worldPoly[(svDrag.vertexIdx - 1 + worldPoly.length) % worldPoly.length];
          const parHit = detectParallelSegment(
            anchorWorld,
            clampedWorld,
            store.layout,
            {
              stageId: s.id,
              stageVertexIdx: svDrag.vertexIdx,
            },
            undefined,
            1.8,
            midTol,
          );
          if (parHit) {
            if (!store.snapToGrid) {
              clampedWorld = clampPointToLand(parHit.snapped, store.layout);
              cadGuidesRef.current.parallel = parHit.guide;
            } else {
              cadGuidesRef.current.parallel = { ...parHit.guide, activeB: clampedWorld };
            }
          }
        }
        const local = rotatePoint(clampedWorld.x, clampedWorld.y, cx, cy, -rot);
        let lx = local.x - cx;
        let ly = local.y - cy;
        if (store.snapToGrid && !cadGuidesRef.current.symmetry && !cadGuidesRef.current.parallel) {
          lx = Math.round(lx);
          ly = Math.round(ly);
        }
        const nextPts = s.custom_points.map((p, idx) =>
          idx === svDrag.vertexIdx ? { x: lx, y: ly } : p,
        );
        const minX = Math.min(...nextPts.map((p) => p.x));
        const maxX = Math.max(...nextPts.map((p) => p.x));
        const minY = Math.min(...nextPts.map((p) => p.y));
        const maxY = Math.max(...nextPts.map((p) => p.y));
        const midX = (minX + maxX) / 2;
        const midY = (minY + maxY) / 2;
        const newWorldC = rotatePoint(cx + midX, cy + midY, cx, cy, rot);
        const newW = Math.max(4, Math.round((maxX - minX) * 10) / 10);
        const newH = Math.max(4, Math.round((maxY - minY) * 10) / 10);
        const centeredPts = nextPts.map((p) => ({
          x: Math.round((p.x - midX) * 10) / 10,
          y: Math.round((p.y - midY) * 10) / 10,
        }));
        store.updateStage(s.id, {
          x: Math.round((newWorldC.x - newW / 2) * 10) / 10,
          y: Math.round((newWorldC.y - newH / 2) * 10) / 10,
          width: newW,
          height: newH,
          custom_points: centeredPts,
        });
      }
      return;
    }

    const sResize = resizingStageRef.current;
    if (sResize) {
      // Transform cursor into stage's original local rotated frame so rotated resizing is rock-solid!
      const origCx = sResize.origX + sResize.origW / 2;
      const origCy = sResize.origY + sResize.origH / 2;
      const rot = sResize.origRot;
      const localMouse = rotatePoint(rawPt.x, rawPt.y, origCx, origCy, -rot);
      let mx = localMouse.x;
      let my = localMouse.y;
      if (store.snapToGrid) {
        mx = Math.round(mx);
        my = Math.round(my);
      }

      const minSize = 4;
      let left = sResize.origX;
      let top = sResize.origY;
      let right = sResize.origX + sResize.origW;
      let bottom = sResize.origY + sResize.origH;

      if (sResize.corner === 'se') {
        right = Math.max(left + minSize, mx);
        bottom = Math.max(top + minSize, my);
      } else if (sResize.corner === 'ne') {
        right = Math.max(left + minSize, mx);
        top = Math.min(bottom - minSize, my);
      } else if (sResize.corner === 'sw') {
        left = Math.min(right - minSize, mx);
        bottom = Math.max(top + minSize, my);
      } else if (sResize.corner === 'nw') {
        left = Math.min(right - minSize, mx);
        top = Math.min(bottom - minSize, my);
      }

      const newW = Math.max(minSize, Math.round((right - left) * 10) / 10);
      const newH = Math.max(minSize, Math.round((bottom - top) * 10) / 10);
      // Keep the opposite corner pinned in world space when rotated
      const newLocalCx = (left + right) / 2;
      const newLocalCy = (top + bottom) / 2;
      const newWorldCenter = rotatePoint(newLocalCx, newLocalCy, origCx, origCy, rot);
      const nx = Math.round((newWorldCenter.x - newW / 2) * 10) / 10;
      const ny = Math.round((newWorldCenter.y - newH / 2) * 10) / 10;

      const existing = store.layout.stages.find((x) => x.id === sResize.id);
      const ignoreSelf = new Set([sResize.id]);
      if (stageFitsInLand(nx, ny, newW, newH, rot, store.layout, ignoreSelf)) {
        store.updateStage(sResize.id, { x: nx, y: ny, width: newW, height: newH });
      } else if (existing) {
        let lo = 0;
        let hi = 1;
        let best = { x: existing.x, y: existing.y, w: existing.width, h: existing.height };
        for (let iter = 0; iter < 10; iter++) {
          const mid = (lo + hi) * 0.5;
          const bx = existing.x + (nx - existing.x) * mid;
          const by = existing.y + (ny - existing.y) * mid;
          const bw = Math.max(minSize, existing.width + (newW - existing.width) * mid);
          const bh = Math.max(minSize, existing.height + (newH - existing.height) * mid);
          if (stageFitsInLand(bx, by, bw, bh, rot, store.layout, ignoreSelf)) {
            lo = mid;
            best = {
              x: Math.round(bx * 10) / 10,
              y: Math.round(by * 10) / 10,
              w: Math.round(bw * 10) / 10,
              h: Math.round(bh * 10) / 10,
            };
          } else {
            hi = mid;
          }
        }
        store.updateStage(sResize.id, { x: best.x, y: best.y, width: best.w, height: best.h });
      }
      return;
    }

    const rResize = resizingRadiusRef.current;
    if (rResize) {
      if (rResize.kind === 'guard') {
        const g = store.layout.guards.find((x) => x.id === rResize.id);
        if (g) {
          const r = Math.max(4, Math.min(28, Math.round(Math.hypot(rawPt.x - g.x, rawPt.y - g.y))));
          store.updateGuard(g.id, { radius: r });
        }
      } else {
        const a = store.layout.ad_spots.find((x) => x.id === rResize.id);
        if (a) {
          const r = Math.max(6, Math.min(40, Math.round(Math.hypot(rawPt.x - a.x, rawPt.y - a.y))));
          store.updateAdSpot(a.id, { radius: r });
        }
      }
      return;
    }

    if (aimingGuardRef.current) {
      const g = store.layout.guards.find((x) => x.id === aimingGuardRef.current);
      if (g) {
        const ang = Math.atan2(rawPt.y - g.y, rawPt.x - g.x);
        store.updateGuard(g.id, { redirect_angle: ang });
      }
      return;
    }

    if (resizingGateRef.current) {
      const g = store.layout.gates.find((x) => x.id === resizingGateRef.current);
      if (g) {
        const w = Math.max(4, Math.min(30, Math.round(Math.hypot(rawPt.x - g.x, rawPt.y - g.y) * 2)));
        store.updateGate(g.id, { width: w });
      }
      return;
    }

    const wpDrag = draggingGuardWaypointRef.current;
    if (wpDrag) {
      const g = store.layout.guards.find((x) => x.id === wpDrag.guardId);
      if (g && g.patrol_route && g.patrol_route[wpDrag.waypointIdx]) {
        const clamped = clampPointToLand(
          store.snapToGrid ? { x: Math.round(rawPt.x), y: Math.round(rawPt.y) } : rawPt,
          store.layout,
        );
        const nextRoute = g.patrol_route.map((wp, idx) =>
          idx === wpDrag.waypointIdx ? clamped : wp,
        );
        store.updateGuard(g.id, { patrol_route: nextRoute });
      }
      return;
    }

    const zDrag = draggingZoneVertexRef.current;
    if (zDrag !== null) {
      const zone = (store.layout.zones ?? []).find((z) => z.id === zDrag.zoneId);
      if (zone && zone.points[zDrag.vertexIdx]) {
        const raw = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
        const snapTol = Math.max(1.0, 10 / viewRef.current.scale);
        const snap = snapToZoneAnchor(raw, store.layout, snapTol);
        const clamped = clampPointToLand(snap.point, store.layout);
        const nextPoly = zone.points.map((p, idx) => (idx === zDrag.vertexIdx ? clamped : p));
        if (!zonePolygonIntersectsExisting(nextPoly, store.layout, zone.id)) {
          store.updateZone(zone.id, { points: nextPoly }, false);
        }
      }
      return;
    }

    const lDrag = draggingLandVertexRef.current;
    if (lDrag !== null) {
      const parcel = getLandPolys(store.layout).find((l) => l.id === lDrag.landId);
      if (parcel && parcel.points[lDrag.vertexIdx]) {
        let snapped = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
        const anchor = parcel.points[(lDrag.vertexIdx - 1 + parcel.points.length) % parcel.points.length];
        cadGuidesRef.current = { parallel: null, symmetry: null };
        if (store.orthoMode || e.shiftKey) {
          snapped = applyOrtho(anchor, snapped);
        }
        const symTol = Math.min(0.65, 6 / viewRef.current.scale);
        const midTol = Math.min(0.75, 7 / viewRef.current.scale);
        const symHit = detectVertexSymmetry(snapped, store.layout, symTol, {
          landId: parcel.id,
          landVertexIdx: lDrag.vertexIdx,
        });
        if (symHit) {
          snapped = symHit.snapped;
          cadGuidesRef.current.symmetry = symHit.guide;
        } else {
          const parHit = detectParallelSegment(
            anchor,
            snapped,
            store.layout,
            {
              landId: parcel.id,
              landVertexIdx: lDrag.vertexIdx,
            },
            undefined,
            1.8,
            midTol,
          );
          if (parHit) {
            if (!store.snapToGrid) {
              snapped = parHit.snapped;
              cadGuidesRef.current.parallel = parHit.guide;
            } else {
              cadGuidesRef.current.parallel = { ...parHit.guide, activeB: snapped };
            }
          }
        }
        store.updateLand(
          parcel.id,
          { points: parcel.points.map((p, idx) => (idx === lDrag.vertexIdx ? snapped : p)) },
          false,
        );
      }
      return;
    }

    const rDrag = draggingRoadVertexRef.current;
    if (rDrag) {
      const road = (store.layout.roads ?? []).find((r) => r.id === rDrag.roadId);
      if (road && road.points[rDrag.vertexIdx]) {
        let snapped = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
        if ((store.orthoMode || e.shiftKey) && road.points.length >= 2) {
          const anchorIdx = rDrag.vertexIdx > 0 ? rDrag.vertexIdx - 1 : 1;
          snapped = applyOrtho(road.points[anchorIdx], snapped);
        }
        snapped = clampPointToLand(snapped, store.layout);
        const nextPts = road.points.map((p, idx) => (idx === rDrag.vertexIdx ? snapped : p));
        store.updateRoad(road.id, { points: nextPts });
      }
      return;
    }

    const vDrag = draggingFenceVertexRef.current;
    if (vDrag) {
      const fence = store.layout.fences.find((f) => f.id === vDrag.fenceId);
      if (fence && fence.points[vDrag.vertexIdx]) {
        let snapped = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
        cadGuidesRef.current = { parallel: null, symmetry: null };
        const anchorIdx = vDrag.vertexIdx > 0 ? vDrag.vertexIdx - 1 : 1;
        if ((store.orthoMode || e.shiftKey) && fence.points.length >= 2) {
          snapped = applyOrtho(fence.points[anchorIdx], snapped);
        }
        const symTol = Math.min(0.65, 6 / viewRef.current.scale);
        const midTol = Math.min(0.75, 7 / viewRef.current.scale);
        const symHit = detectVertexSymmetry(snapped, store.layout, symTol, {
          fenceId: fence.id,
          fenceVertexIdx: vDrag.vertexIdx,
        });
        if (symHit) {
          snapped = symHit.snapped;
          cadGuidesRef.current.symmetry = symHit.guide;
        } else if (fence.points.length >= 2 && fence.points[anchorIdx]) {
          const parHit = detectParallelSegment(
            fence.points[anchorIdx],
            snapped,
            store.layout,
            {
              fenceId: fence.id,
              fenceVertexIdx: vDrag.vertexIdx,
            },
            undefined,
            1.8,
            midTol,
          );
          if (parHit) {
            if (!store.snapToGrid) {
              snapped = parHit.snapped;
              cadGuidesRef.current.parallel = parHit.guide;
            } else {
              cadGuidesRef.current.parallel = { ...parHit.guide, activeB: snapped };
            }
          }
        }
        snapped = clampPointToLand(snapped, store.layout);

        // Move ALL coincident/merged fence vertices at this junction together so connected edges never detach
        if (vDrag.linked.length > 1) {
          const nextLayout: FestivalLayout = JSON.parse(JSON.stringify(store.layout));
          for (const link of vDrag.linked) {
            const lf = nextLayout.fences.find((f) => f.id === link.fenceId);
            if (lf && lf.points[link.vertexIdx]) {
              lf.points[link.vertexIdx] = { x: snapped.x, y: snapped.y };
            }
          }
          store.applyLayoutSnapshot(nextLayout);
          return;
        }

        const nextPts = fence.points.map((p, idx) => (idx === vDrag.vertexIdx ? snapped : p));
        // Prevent dragging a fence edge across another fence
        let crosses = false;
        if (vDrag.vertexIdx > 0) {
          crosses =
            crosses ||
            segmentCrossesAnyFence(
              nextPts[vDrag.vertexIdx - 1],
              nextPts[vDrag.vertexIdx],
              store.layout,
              [],
              fence.id,
            );
        }
        if (vDrag.vertexIdx < nextPts.length - 1) {
          crosses =
            crosses ||
            segmentCrossesAnyFence(
              nextPts[vDrag.vertexIdx],
              nextPts[vDrag.vertexIdx + 1],
              store.layout,
              [],
              fence.id,
            );
        }
        if (!crosses) {
          store.updateFence(fence.id, nextPts);
        }
      }
      return;
    }

    const fDrag = draggingWholeFenceRef.current;
    if (fDrag) {
      let dx = rawPt.x - fDrag.startPt.x;
      let dy = rawPt.y - fDrag.startPt.y;
      if (store.snapToGrid) {
        dx = Math.round(dx);
        dy = Math.round(dy);
      }
      const nextPts = fDrag.origPoints.map((p) =>
        clampPointToLand({ x: p.x + dx, y: p.y + dy }, store.layout),
      );
      store.updateFence(fDrag.fenceId, nextPts);
      return;
    }

    const drag = draggingEntityRef.current;
    if (drag) {
      let nx = rawPt.x - drag.dx;
      let ny = rawPt.y - drag.dy;
      if (store.snapToGrid) {
        nx = Math.round(nx);
        ny = Math.round(ny);
      }
      const stageMatch = store.layout.stages.find((s) => s.id === drag.id);
      if (stageMatch) {
        const clamped = clampStagePositionToLand(
          stageMatch.x,
          stageMatch.y,
          nx,
          ny,
          stageMatch.width,
          stageMatch.height,
          stageMatch.rotation ?? 0,
          store.layout,
          store.snapToGrid,
          stageMatch.custom_points,
        );
        if (clamped.x !== stageMatch.x || clamped.y !== stageMatch.y) {
          drag.moved = true;
        }
        store.updateStage(drag.id, { x: clamped.x, y: clamped.y });
      } else if (store.layout.guards.some((g) => g.id === drag.id)) {
        const p = clampPointToLand({ x: nx, y: ny }, store.layout);
        drag.moved = true;
        store.updateGuard(drag.id, { x: p.x, y: p.y });
      } else if (store.layout.ad_spots.some((a) => a.id === drag.id)) {
        const p = clampPointToLand({ x: nx, y: ny }, store.layout);
        drag.moved = true;
        store.updateAdSpot(drag.id, { x: p.x, y: p.y });
      } else if (store.layout.gates.some((g) => g.id === drag.id)) {
        const p = clampPointToLand({ x: nx, y: ny }, store.layout);
        drag.moved = true;
        store.updateGate(drag.id, { x: p.x, y: p.y });
      }
    }
  };

  const openContextMenuAt = (clientX: number, clientY: number) => {
    const store = useFestivalStore.getState();
    if (store.mode !== 'edit') return;
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const menuX = Math.min(clientX - rect.left, rect.width - 210);
    const menuY = Math.min(clientY - rect.top, rect.height - 200);
    const rawPt = clientToWorld(clientX, clientY, { snap: false, clampSite: false });
    const nodeTol = Math.max(1.5, 11 / viewRef.current.scale);
    const edgeTol = Math.max(1.5, 10 / viewRef.current.scale);

    // 1. Right-clicked on a Fence Node?
    for (const fn of store.layout.fences) {
      for (let i = 0; i < fn.points.length; i++) {
        const v = fn.points[i];
        if (Math.hypot(rawPt.x - v.x, rawPt.y - v.y) <= nodeTol) {
          // Find nearest other fence node for one-click Merge
          let nearest: { fenceId: string; vertexIdx: number; dist: number } | null = null;
          for (const ofn of store.layout.fences) {
            for (let j = 0; j < ofn.points.length; j++) {
              if (ofn.id === fn.id && j === i) continue;
              const d = Math.hypot(ofn.points[j].x - v.x, ofn.points[j].y - v.y);
              if (d <= 20 && (!nearest || d < nearest.dist)) {
                nearest = { fenceId: ofn.id, vertexIdx: j, dist: d };
              }
            }
          }

          const selectedFenceNodes = selectedNodesRef.current
            .filter((n) => n.kind === 'fence')
            .map((n) => ({ fenceId: n.entityId, vertexIdx: n.vertexIdx }));

          const actions: ContextMenuAction[] = [];
          const isOpenFence =
            fn.points.length >= 2 &&
            !(fn.points.length >= 3 && pointsClose(fn.points[0], fn.points[fn.points.length - 1], 0.25));
          const isOpenEnd = isOpenFence && (i === 0 || i === fn.points.length - 1);
          actions.push({
            label: isOpenEnd ? 'Append Fence from Here' : 'Append Edge from Node',
            onClick: () => {
              store.setActiveTool('fence');
              fenceDraftRef.current = [{ x: v.x, y: v.y }];
              appendFenceTargetRef.current = isOpenEnd
                ? {
                    fenceId: fn.id,
                    end: i === 0 ? 'start' : 'end',
                  }
                : null;
              setDraftCount(1);
            },
          });
          if (selectedFenceNodes.length >= 2) {
            actions.push({
              label: `Merge ${selectedFenceNodes.length} Selected Nodes`,
              onClick: () => {
                store.mergeFenceNodes(selectedFenceNodes);
                selectedNodesRef.current = [];
              },
            });
          }
          if (nearest) {
            const target = nearest;
            actions.push({
              label: `Merge with Nearest Node (${target.dist.toFixed(1)}m)`,
              onClick: () => {
                store.mergeFenceNodes([
                  { fenceId: fn.id, vertexIdx: i },
                  { fenceId: target.fenceId, vertexIdx: target.vertexIdx },
                ]);
              },
            });
          }
          actions.push({
            label: 'Snap Node to 1m Grid',
            onClick: () => {
              store.updateFence(
                fn.id,
                fn.points.map((p, idx) =>
                  idx === i ? { x: Math.round(p.x), y: Math.round(p.y) } : p,
                ),
              );
            },
          });
          if (fn.points.length > 2) {
            actions.push({
              label: 'Remove Node',
              danger: true,
              onClick: () => {
                store.updateFence(
                  fn.id,
                  fn.points.filter((_, idx) => idx !== i),
                );
              },
            });
          }
          actions.push({
            label: 'Delete Entire Fence',
            danger: true,
            onClick: () => store.deleteEntity(fn.id),
          });

          setContextMenu({ x: menuX, y: menuY, title: `FENCE NODE P${i + 1}`, actions });
          return;
        }
      }
    }

    // 2. Right-clicked on a Fence Edge?
    const edgeHit = hitTestFenceEdge(store.layout, rawPt, edgeTol);
    if (edgeHit) {
      const fn = store.layout.fences.find((f) => f.id === edgeHit.fenceId);
      if (fn && fn.points[edgeHit.edgeIndex] && fn.points[edgeHit.edgeIndex + 1]) {
        const a = fn.points[edgeHit.edgeIndex];
        const b = fn.points[edgeHit.edgeIndex + 1];
        const len = Math.hypot(b.x - a.x, b.y - a.y);
        store.setSelectedEdge(edgeHit);
        setContextMenu({
          x: menuX,
          y: menuY,
          title: `FENCE EDGE (${len.toFixed(1)}m)`,
          actions: [
            {
              label: 'Split Edge (Add Midpoint Node)',
              onClick: () => {
                const nextPts = [...fn.points];
                nextPts.splice(edgeHit.edgeIndex + 1, 0, {
                  x: Math.round(((a.x + b.x) / 2) * 10) / 10,
                  y: Math.round(((a.y + b.y) / 2) * 10) / 10,
                });
                store.updateFence(fn.id, nextPts);
                store.setSelectedEdge(null);
                selectedNodesRef.current = [
                  { kind: 'fence', entityId: fn.id, vertexIdx: edgeHit.edgeIndex + 1 },
                ];
                setSelectedNodesCount(1);
              },
            },
            {
              label: 'Align Edge Horizontal (0°)',
              onClick: () => {
                const avgY = Math.round((a.y + b.y) / 2);
                store.updateFence(
                  fn.id,
                  fn.points.map((p, idx) =>
                    idx === edgeHit.edgeIndex || idx === edgeHit.edgeIndex + 1
                      ? { x: p.x, y: avgY }
                      : p,
                  ),
                );
              },
            },
            {
              label: 'Align Edge Vertical (90°)',
              onClick: () => {
                const avgX = Math.round((a.x + b.x) / 2);
                store.updateFence(
                  fn.id,
                  fn.points.map((p, idx) =>
                    idx === edgeHit.edgeIndex || idx === edgeHit.edgeIndex + 1
                      ? { x: avgX, y: p.y }
                      : p,
                  ),
                );
              },
            },
            {
              label: 'Delete Edge',
              danger: true,
              onClick: () => store.deleteFenceEdge(fn.id, edgeHit.edgeIndex),
            },
            {
              label: 'Delete Entire Fence',
              danger: true,
              onClick: () => store.deleteEntity(fn.id),
            },
          ],
        });
        return;
      }
    }

    // 3. Right-clicked on a Land Parcel corner or edge?
    const lands = getLandPolys(store.layout);
    for (const land of lands) {
      for (let i = 0; i < land.points.length; i++) {
        if (Math.hypot(rawPt.x - land.points[i].x, rawPt.y - land.points[i].y) <= nodeTol) {
          store.setSelectedId(land.id);
          const actions: ContextMenuAction[] = [];
          if (land.points.length > 3) {
            actions.push({
              label: `Remove Corner C${i + 1}`,
              danger: true,
              onClick: () =>
                store.updateLand(
                  land.id,
                  { points: land.points.filter((_, idx) => idx !== i) },
                  true,
                ),
            });
          }
          actions.push({
            label: 'Delete Land Parcel',
            danger: true,
            onClick: () => store.deleteLand(land.id),
          });
          setContextMenu({ x: menuX, y: menuY, title: `${land.name.toUpperCase()} · C${i + 1}`, actions });
          return;
        }
      }
      for (let i = 0; i < land.points.length; i++) {
        const a = land.points[i];
        const b = land.points[(i + 1) % land.points.length];
        if (distToSegment(rawPt, a, b) <= edgeTol) {
          store.setSelectedId(land.id);
          setContextMenu({
            x: menuX,
            y: menuY,
            title: `${land.name.toUpperCase()} EDGE`,
            actions: [
              {
                label: 'Add Corner at Midpoint',
                onClick: () => {
                  const nextPts = [...land.points];
                  nextPts.splice(i + 1, 0, {
                    x: Math.round((a.x + b.x) / 2),
                    y: Math.round((a.y + b.y) / 2),
                  });
                  store.updateLand(land.id, { points: nextPts }, true);
                },
              },
              {
                label: 'Delete Land Parcel',
                danger: true,
                onClick: () => store.deleteLand(land.id),
              },
            ],
          });
          return;
        }
      }
    }

    // 3b. Right-clicked on a Guard Patrol Waypoint?
    for (const g of store.layout.guards) {
      if (!g.patrol_route || g.patrol_route.length === 0) continue;
      for (let wi = 0; wi < g.patrol_route.length; wi++) {
        const wp = g.patrol_route[wi];
        if (Math.hypot(rawPt.x - wp.x, rawPt.y - wp.y) <= nodeTol) {
          store.setSelectedId(g.id);
          setContextMenu({
            x: menuX,
            y: menuY,
            title: `${g.name.toUpperCase()} · WP ${wi + 1}`,
            actions: [
              {
                label: 'Continue Drawing Route',
                onClick: () => store.setEditingRouteGuardId(g.id),
              },
              {
                label: 'Remove Waypoint',
                danger: true,
                onClick: () => {
                  store.updateGuard(g.id, {
                    patrol_route: g.patrol_route!.filter((_, idx) => idx !== wi),
                  });
                },
              },
              {
                label: 'Clear Entire Patrol Route',
                danger: true,
                onClick: () => store.updateGuard(g.id, { patrol_route: [] }),
              },
            ],
          });
          return;
        }
      }
    }

    // 4. Right-clicked on a Stage, Guard, Ad Spot, or Gate?
    const entityHit = hitTest(store.layout, rawPt, edgeTol);
    if (entityHit) {
      store.setSelectedId(entityHit);
      const hitGuard = store.layout.guards.find((g) => g.id === entityHit);
      const objActions: ContextMenuAction[] = [];
      if (hitGuard && (hitGuard.mobile ?? true)) {
        objActions.push({
          label:
            hitGuard.patrol_route && hitGuard.patrol_route.length > 0
              ? 'Continue Patrol Route'
              : 'Draw Patrol Route',
          onClick: () => store.setEditingRouteGuardId(hitGuard.id),
        });
        if (hitGuard.patrol_route && hitGuard.patrol_route.length > 0) {
          objActions.push({
            label: 'Clear Patrol Route',
            danger: true,
            onClick: () => store.updateGuard(hitGuard.id, { patrol_route: [] }),
          });
        }
      }
      objActions.push(
        { label: 'Duplicate (Ctrl+D)', onClick: () => store.duplicateSelected() },
        { label: 'Rotate +90°', onClick: () => store.rotateSelectedBy(Math.PI / 2) },
        { label: 'Rotate -90°', onClick: () => store.rotateSelectedBy(-Math.PI / 2) },
        { label: 'Delete (Del)', danger: true, onClick: () => store.deleteEntity(entityHit) },
      );
      setContextMenu({
        x: menuX,
        y: menuY,
        title: hitGuard ? hitGuard.name.toUpperCase() : 'OBJECT OPTIONS',
        actions: objActions,
      });
    }
  };

  const handleMouseUp = (e?: React.MouseEvent<HTMLCanvasElement>) => {
    cadGuidesRef.current = { parallel: null, symmetry: null };
    if (dragBeforeLayoutRef.current) {
      const before = dragBeforeLayoutRef.current;
      dragBeforeLayoutRef.current = null;
      const st = useFestivalStore.getState();
      if (
        st.past.length === before.pastLen &&
        JSON.stringify(st.layout) !== JSON.stringify(before.layout)
      ) {
        st.recordSnapshot(before.layout);
      }
    }
    if (e && e.button === 2 && rightClickDownPosRef.current) {
      const moved = Math.hypot(
        e.clientX - rightClickDownPosRef.current.x,
        e.clientY - rightClickDownPosRef.current.y,
      );
      rightClickDownPosRef.current = null;
      if (moved < 5) {
        openContextMenuAt(e.clientX, e.clientY);
      }
    }
    if (marqueeRef.current) {
      const { start, current, additive } = marqueeRef.current;
      marqueeRef.current = null;
      const minX = Math.min(start.x, current.x);
      const maxX = Math.max(start.x, current.x);
      const minY = Math.min(start.y, current.y);
      const maxY = Math.max(start.y, current.y);
      if (maxX - minX > 0.5 || maxY - minY > 0.5) {
        const { layout, selectedIds: curIds, setSelectedIds } = useFestivalStore.getState();

        const mergeNodes = (
          base: { kind: 'fence' | 'land' | 'stage'; entityId: string; vertexIdx: number }[],
          added: { kind: 'fence' | 'land' | 'stage'; entityId: string; vertexIdx: number }[],
        ) => {
          const seen = new Set<string>();
          return [...base, ...added].filter((n) => {
            const key = `${n.kind}:${n.entityId}:${n.vertexIdx}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          });
        };

        // Unified Edit Mode Marquee: select items inside the box AND any fence nodes inside the box
        const hits: string[] = [];
        for (const s of layout.stages) {
          const cx = s.x + s.width / 2;
          const cy = s.y + s.height / 2;
          if (cx >= minX && cx <= maxX && cy >= minY && cy <= maxY) {
            hits.push(s.id);
          }
        }
        for (const g of layout.guards) {
          if (g.x >= minX && g.x <= maxX && g.y >= minY && g.y <= maxY) hits.push(g.id);
        }
        for (const a of layout.ad_spots) {
          if (a.x >= minX && a.x <= maxX && a.y >= minY && a.y <= maxY) hits.push(a.id);
        }
        for (const g of layout.gates) {
          if (g.x >= minX && g.x <= maxX && g.y >= minY && g.y <= maxY) hits.push(g.id);
        }

        const pickedFenceNodes: { kind: 'fence' | 'land' | 'stage'; entityId: string; vertexIdx: number }[] = [];
        const pickedFenceIds = new Set<string>();
        for (const f of layout.fences) {
          for (let i = 0; i < f.points.length; i++) {
            const p = f.points[i];
            if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) {
              pickedFenceNodes.push({ kind: 'fence', entityId: f.id, vertexIdx: i });
              pickedFenceIds.add(f.id);
            }
          }
        }

        const nextNodes = additive
          ? mergeNodes(selectedNodesRef.current, pickedFenceNodes)
          : mergeNodes([], pickedFenceNodes);
        selectedNodesRef.current = nextNodes;
        setSelectedNodesCount(nextNodes.length);

        const baseIds = additive ? curIds.filter((id) => !pickedFenceIds.has(id)) : [];
        setSelectedIds([...baseIds, ...hits]);
      }
    }

    // Resolve deferred object-vs-object collisions on drop so objects can clip
    // freely while moving and pop out of the way when released.
    const endedDrag = draggingEntityRef.current;
    if (endedDrag && endedDrag.moved) {
      const store = useFestivalStore.getState();
      const { layout, snapToGrid } = store;
      const fallback = { x: endedDrag.origX, y: endedDrag.origY };
      const st = layout.stages.find((s) => s.id === endedDrag.id);
      if (st) {
        const resolved = findNearestValidStagePosition(
          st.x,
          st.y,
          st.width,
          st.height,
          st.rotation ?? 0,
          layout,
          snapToGrid,
          new Set([st.id]),
          st.custom_points,
          fallback,
        );
        if (resolved.x !== st.x || resolved.y !== st.y) {
          store.updateStage(st.id, { x: resolved.x, y: resolved.y });
        }
      } else {
        const gd = layout.guards.find((g) => g.id === endedDrag.id);
        if (gd) {
          const resolved = findNearestValidPointPosition(
            { x: gd.x, y: gd.y },
            layout,
            snapToGrid,
            gd.id,
            fallback,
          );
          if (resolved.x !== gd.x || resolved.y !== gd.y) {
            store.updateGuard(gd.id, { x: resolved.x, y: resolved.y });
          }
        } else {
          const ad = layout.ad_spots.find((a) => a.id === endedDrag.id);
          if (ad) {
            const resolved = findNearestValidPointPosition(
              { x: ad.x, y: ad.y },
              layout,
              snapToGrid,
              ad.id,
              fallback,
            );
            if (resolved.x !== ad.x || resolved.y !== ad.y) {
              store.updateAdSpot(ad.id, { x: resolved.x, y: resolved.y });
            }
          } else {
            const gt = layout.gates.find((g) => g.id === endedDrag.id);
            if (gt) {
              const resolved = findNearestValidGatePosition(
                gt,
                layout,
                snapToGrid,
                gt.id,
                fallback,
              );
              if (resolved.x !== gt.x || resolved.y !== gt.y) {
                store.updateGate(gt.id, { x: resolved.x, y: resolved.y });
              }
            }
          }
        }
      }
    }

    const endedGroup = draggingGroupRef.current ?? draggingAxisRef.current;
    if (endedGroup) {
      const store = useFestivalStore.getState();
      if (!layoutGroupValid(store.layout, endedGroup.ids)) {
        const resolved: FestivalLayout = JSON.parse(JSON.stringify(store.layout));
        const { snapToGrid } = store;
        for (const s of resolved.stages) {
          if (!endedGroup.ids.has(s.id)) continue;
          const orig = endedGroup.origLayout.stages.find((x) => x.id === s.id);
          const pos = findNearestValidStagePosition(
            s.x,
            s.y,
            s.width,
            s.height,
            s.rotation ?? 0,
            resolved,
            snapToGrid,
            new Set([s.id]),
            s.custom_points,
            orig ? { x: orig.x, y: orig.y } : undefined,
          );
          s.x = pos.x;
          s.y = pos.y;
        }
        for (const g of resolved.guards) {
          if (!endedGroup.ids.has(g.id)) continue;
          const orig = endedGroup.origLayout.guards.find((x) => x.id === g.id);
          const pos = findNearestValidPointPosition(
            { x: g.x, y: g.y },
            resolved,
            snapToGrid,
            g.id,
            orig ? { x: orig.x, y: orig.y } : undefined,
          );
          g.x = pos.x;
          g.y = pos.y;
        }
        for (const a of resolved.ad_spots) {
          if (!endedGroup.ids.has(a.id)) continue;
          const orig = endedGroup.origLayout.ad_spots.find((x) => x.id === a.id);
          const pos = findNearestValidPointPosition(
            { x: a.x, y: a.y },
            resolved,
            snapToGrid,
            a.id,
            orig ? { x: orig.x, y: orig.y } : undefined,
          );
          a.x = pos.x;
          a.y = pos.y;
        }
        for (const gt of resolved.gates) {
          if (!endedGroup.ids.has(gt.id)) continue;
          const orig = endedGroup.origLayout.gates.find((x) => x.id === gt.id);
          const pos = findNearestValidGatePosition(
            gt,
            resolved,
            snapToGrid,
            gt.id,
            orig ? { x: orig.x, y: orig.y } : undefined,
          );
          gt.x = pos.x;
          gt.y = pos.y;
        }
        store.applyLayoutSnapshot(resolved);
      }
    }

    isPanningRef.current = false;
    draggingEntityRef.current = null;
    draggingSelectedNodesRef.current = null;
    draggingAxisRef.current = null;
    resizingStageRef.current = null;
    draggingStageVertexRef.current = null;
    resizingRadiusRef.current = null;
    rotatingEntityRef.current = null;
    rotatingGroupRef.current = null;
    aimingGuardRef.current = null;
    resizingGateRef.current = null;
    draggingGroupRef.current = null;
    draggingFenceVertexRef.current = null;
    draggingRoadVertexRef.current = null;
    draggingEdgeRef.current = null;
    draggingLandVertexRef.current = null;
    draggingZoneVertexRef.current = null;
    draggingGuardWaypointRef.current = null;
    draggingWholeFenceRef.current = null;
  };

  // Native non-passive wheel listener:
  // - Two-finger pinch (ctrlKey/metaKey) -> smooth zoom around cursor
  // - Two-finger scroll (no modifier) -> pan the canvas without zooming (matches Live Ops behavior)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;

        const prevScale = viewRef.current.scale;
        const factor = Math.max(0.75, Math.min(1.35, Math.exp(-e.deltaY * 0.01)));
        const nextScale = Math.max(1e-4, Math.min(60, prevScale * factor));
        const ratio = nextScale / prevScale;

        viewRef.current.offsetX = mx - (mx - viewRef.current.offsetX) * ratio;
        viewRef.current.offsetY = my - (my - viewRef.current.offsetY) * ratio;
        viewRef.current.scale = nextScale;
      } else {
        viewRef.current.offsetX -= e.deltaX;
        viewRef.current.offsetY -= e.deltaY;
      }
    };
    canvas.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onNativeWheel);
  }, []);

  return (
    <div ref={containerRef} className="relative flex-1 overflow-hidden bg-[#18181a]">
      <canvas
        ref={canvasRef}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
        onMouseMove={handleMouseMove}
        onMouseUp={(e) => handleMouseUp(e)}
        onMouseLeave={() => {
          handleMouseUp();
          hoverScreenRef.current = null;
          hoverNodeRef.current = null;
          hoverEdgeRef.current = null;
        }}
        onContextMenu={(e) => e.preventDefault()}
        className={`w-full h-full block ${
          mode === 'edit' && activeTool === 'pan'
            ? 'cursor-grab active:cursor-grabbing'
            : mode === 'edit' && activeTool === 'select'
              ? 'cursor-default'
              : 'cursor-crosshair'
        }`}
      />

      {/* Optional Thermal Heatmap Filter Legend (Simulate Mode) */}
      {mode === 'simulate' && showHeatmap && (
        <div className="absolute bottom-3 left-3 flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[#1a1a1d]/90 border border-[#3a3a40] backdrop-blur-sm text-[10px] font-mono text-[#d4d4d8] shadow-lg pointer-events-none">
          <span className="uppercase tracking-wider text-[#a1a1aa] font-semibold">Heat</span>
          <div
            className="w-28 h-2 rounded-full"
            style={{
              background:
                'linear-gradient(90deg, rgba(34,211,238,0.85) 0%, rgba(52,211,153,0.9) 25%, rgba(250,204,21,0.95) 55%, rgba(249,115,22,0.95) 78%, rgba(239,68,68,1) 100%)',
            }}
          />
          <span className="text-[#9e9e9e]">0 → 5+ p/m²</span>
        </div>
      )}

      {/* Active Guard Patrol Route CAD Pill */}
      {mode === 'edit' && editingRouteGuardId && (() => {
        const g = useFestivalStore.getState().layout.guards.find((x) => x.id === editingRouteGuardId);
        const count = g?.patrol_route?.length ?? 0;
        return (
          <div className="absolute top-2 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-1 rounded-md bg-[#1a1a1e]/95 border border-cyan-500/60 text-[10.5px] font-mono text-cyan-200 shadow-lg">
            <span>PATROL ROUTE · {count} wp</span>
            {count > 0 && (
              <button
                type="button"
                onClick={() =>
                  g &&
                  useFestivalStore
                    .getState()
                    .updateGuard(g.id, { patrol_route: (g.patrol_route ?? []).slice(0, -1) })
                }
                className="px-1.5 py-0.5 rounded bg-[#2a2a30] hover:bg-[#383840] text-[#e4e4e7] font-sans text-[10px]"
              >
                Undo
              </button>
            )}
            <button
              type="button"
              onClick={() => setEditingRouteGuardId(null)}
              className="px-2 py-0.5 rounded bg-cyan-400 hover:bg-cyan-300 text-[#0b1318] font-sans font-semibold text-[10px]"
            >
              Done
            </button>
          </div>
        );
      })()}

      {/* Patrol Placement Variant Switcher Pill */}
      {mode === 'edit' &&
        !editingRouteGuardId &&
        (activeTool === 'guard_redirect' || activeTool === 'guard_throttle') && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-md bg-[#1e1e22]/95 border border-cyan-500/45 shadow-lg text-[10.5px]"
          >
            <span className="text-[9.5px] font-mono uppercase tracking-wider text-cyan-300/80 pr-1.5 border-r border-[#3a3a42]">
              Place Patrol
            </span>
            <button
              type="button"
              onClick={() => useFestivalStore.getState().setActiveTool('guard_redirect')}
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded transition ${
                activeTool === 'guard_redirect'
                  ? 'bg-sky-500/25 text-sky-200 border border-sky-400/60 font-medium'
                  : 'text-[#a1a1aa] hover:text-white hover:bg-[#2c2c32] border border-transparent'
              }`}
            >
              <Compass className="w-3.5 h-3.5 text-sky-400" />
              Moving Patrol
            </button>
            <button
              type="button"
              onClick={() => useFestivalStore.getState().setActiveTool('guard_throttle')}
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded transition ${
                activeTool === 'guard_throttle'
                  ? 'bg-cyan-500/25 text-cyan-200 border border-cyan-400/60 font-medium'
                  : 'text-[#a1a1aa] hover:text-white hover:bg-[#2c2c32] border border-transparent'
              }`}
            >
              <Shield className="w-3.5 h-3.5 text-cyan-400" />
              Static Guard
            </button>
          </div>
        )}

      {/* Custom Attraction Builder: design an attraction, then click the map to place it */}
      {mode === 'edit' && activeTool === 'fun_custom' && <CustomAttractionBuilder />}

      {/* Medic Placement Variant Switcher Pill */}
      {mode === 'edit' &&
        !editingRouteGuardId &&
        (activeTool === 'guard_medic' ||
          activeTool === 'guard_medic_alarm' ||
          activeTool === 'guard_medic_patrol' ||
          activeTool === 'guard_medic_static') && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute top-2 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 px-2 py-1 rounded-md bg-[#1e1e22]/95 border border-rose-500/45 shadow-lg text-[10.5px]"
          >
            <span className="text-[9.5px] font-mono uppercase tracking-wider text-rose-300/80 pr-1.5 border-r border-[#3a3a42]">
              Place Medic
            </span>
            <button
              type="button"
              onClick={() => useFestivalStore.getState().setActiveTool('guard_medic_alarm')}
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded transition ${
                activeTool === 'guard_medic_alarm' || activeTool === 'guard_medic'
                  ? 'bg-red-500/25 text-red-200 border border-amber-400/70 font-medium'
                  : 'text-[#a1a1aa] hover:text-white hover:bg-[#2c2c32] border border-transparent'
              }`}
            >
              <Siren className="w-3.5 h-3.5 text-amber-400" />
              Alarm
            </button>
            <button
              type="button"
              onClick={() => useFestivalStore.getState().setActiveTool('guard_medic_patrol')}
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded transition ${
                activeTool === 'guard_medic_patrol'
                  ? 'bg-rose-500/25 text-rose-200 border border-rose-400/70 font-medium'
                  : 'text-[#a1a1aa] hover:text-white hover:bg-[#2c2c32] border border-transparent'
              }`}
            >
              <HeartPulse className="w-3.5 h-3.5 text-rose-400" />
              Patrol
            </button>
            <button
              type="button"
              onClick={() => useFestivalStore.getState().setActiveTool('guard_medic_static')}
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded transition ${
                activeTool === 'guard_medic_static'
                  ? 'bg-pink-900/50 text-pink-200 border border-pink-400/70 font-medium'
                  : 'text-[#a1a1aa] hover:text-white hover:bg-[#2c2c32] border border-transparent'
              }`}
            >
              <Cross className="w-3.5 h-3.5 text-pink-300" />
              Static
            </button>
          </div>
        )}

      {/* Compact Fence Length & Active Drawing CAD Pill */}
      {(activeTool === 'fence' || draftCount > 0) && (
        <div className="absolute top-2 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-[#252526]/95 border border-[#3e3e42] text-[10px] font-mono text-[#d4d4d4] shadow-md">
          {activeTool === 'fence' && (
            <div className="flex items-center gap-1">
              <span className="text-[#8a8a8e]">L:</span>
              <input
                type="number"
                min={1}
                max={200}
                placeholder="Free"
                value={fixedFenceLen}
                onChange={(e) => updateFixedFenceLen(e.target.value)}
                className="w-10 px-1 py-0.5 rounded-sm bg-[#1e1e1e] border border-[#3a3a3d] text-white text-[10px] font-mono focus:outline-none focus:border-[#666666]"
              />
              <span className="text-[#777777]">m</span>
              {['', '5', '10'].map((preset) => (
                <button
                  key={preset || 'free'}
                  onClick={() => updateFixedFenceLen(preset)}
                  className={`px-1 py-0.5 rounded-sm text-[9.5px] ${
                    fixedFenceLen === preset
                      ? 'bg-[#e5e5e5] text-[#1e1e1e] font-semibold'
                      : 'bg-[#1e1e1e] text-[#9a9a9e] hover:text-white'
                  }`}
                >
                  {preset ? `${preset}m` : 'Free'}
                </button>
              ))}
            </div>
          )}

          {draftCount > 0 && (
            <div className="flex items-center gap-1 pl-1.5 border-l border-[#3a3a3d]">
              <span className="text-[#a0a0a4]">{draftCount}pt</span>
              <button
                onClick={() => commitActiveDraft(false)}
                className="px-1.5 py-0.5 rounded-sm bg-[#e5e5e5] hover:bg-white text-[#1e1e1e] font-sans font-semibold text-[9.5px]"
              >
                Done
              </button>
              <button
                onClick={() => {
                  fenceDraftRef.current = [];
                  appendFenceTargetRef.current = null;
                  landDraftRef.current = [];
                  setDraftCount(0);
                }}
                title="Cancel (Esc)"
                className="px-1 py-0.5 rounded-sm bg-[#333336] hover:bg-[#444448] text-[#cccccc] text-[9.5px]"
              >
                ×
              </button>
            </div>
          )}
        </div>
      )}

      {/* CAD Right-Click Context Menu for Nodes, Edges & Objects */}
      {pendingZoneCut && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute top-3 left-1/2 -translate-x-1/2 z-40 w-[360px] rounded-md border border-[#3e3e46] bg-[#1f1f24]/98 backdrop-blur-md shadow-2xl p-3 text-xs text-[#e4e4e7] space-y-2.5 select-none"
        >
          <div className="flex items-center justify-between border-b border-[#323238] pb-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-white">
              Zone Cut — Color Either Side
            </span>
            <button
              type="button"
              onClick={() => setPendingZoneCut(null)}
              className="text-[11px] text-[#8a8a92] hover:text-white px-1"
            >
              ✕
            </button>
          </div>

          {(
            [
              {
                key: 'A' as const,
                enabled: pendingZoneCut.useA,
                name: pendingZoneCut.nameA,
                color: pendingZoneCut.colorA,
                area: Math.round(polygonArea(pendingZoneCut.sideA)),
              },
              {
                key: 'B' as const,
                enabled: pendingZoneCut.useB,
                name: pendingZoneCut.nameB,
                color: pendingZoneCut.colorB,
                area: Math.round(polygonArea(pendingZoneCut.sideB)),
              },
            ] as const
          ).map((side) => (
            <div
              key={side.key}
              className={`rounded-sm border p-2 space-y-1.5 transition ${
                side.enabled
                  ? 'border-[#44444e] bg-[#16161a]'
                  : 'border-[#2c2c32] bg-[#141416] opacity-55'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 cursor-pointer font-mono text-[11px] font-semibold">
                  <input
                    type="checkbox"
                    checked={side.enabled}
                    onChange={(e) =>
                      setPendingZoneCut((cur) =>
                        cur
                          ? side.key === 'A'
                            ? { ...cur, useA: e.target.checked }
                            : { ...cur, useB: e.target.checked }
                          : cur,
                      )
                    }
                    className="accent-sky-400"
                  />
                  <span>SIDE {side.key}</span>
                  <span className="text-[10px] font-normal text-[#8e8e96]">
                    ({side.area.toLocaleString()} m²)
                  </span>
                </label>
                <input
                  value={side.name}
                  disabled={!side.enabled}
                  onChange={(e) =>
                    setPendingZoneCut((cur) =>
                      cur
                        ? side.key === 'A'
                          ? { ...cur, nameA: e.target.value }
                          : { ...cur, nameB: e.target.value }
                        : cur,
                    )
                  }
                  className="w-36 bg-[#222228] border border-[#3a3a42] rounded-sm px-1.5 py-0.5 text-[11px] text-white focus:outline-none focus:border-sky-400"
                />
              </div>
              {side.enabled && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {ZONE_SWATCHES.map((swatch) => (
                    <button
                      key={swatch}
                      type="button"
                      onClick={() =>
                        setPendingZoneCut((cur) =>
                          cur
                            ? side.key === 'A'
                              ? { ...cur, colorA: swatch }
                              : { ...cur, colorB: swatch }
                            : cur,
                        )
                      }
                      style={{ backgroundColor: swatch }}
                      className={`w-4 h-4 rounded-sm border transition ${
                        side.color.toLowerCase() === swatch
                          ? 'border-white scale-110'
                          : 'border-black/40 opacity-80 hover:opacity-100'
                      }`}
                    />
                  ))}
                  <input
                    type="color"
                    value={side.color}
                    onChange={(e) =>
                      setPendingZoneCut((cur) =>
                        cur
                          ? side.key === 'A'
                            ? { ...cur, colorA: e.target.value }
                            : { ...cur, colorB: e.target.value }
                          : cur,
                      )
                    }
                    className="w-5 h-4 rounded-sm bg-transparent border border-[#3e3e42] cursor-pointer"
                  />
                </div>
              )}
            </div>
          ))}

          <div className="flex justify-end gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setPendingZoneCut(null)}
              className="px-2.5 py-1 rounded-sm text-[11px] text-[#a0a0a8] hover:text-white hover:bg-[#2d2d34]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!pendingZoneCut.useA && !pendingZoneCut.useB}
              onClick={() => {
                const store = useFestivalStore.getState();
                const canA =
                  pendingZoneCut.useA &&
                  !zonePolygonIntersectsExisting(
                    pendingZoneCut.sideA,
                    store.layout,
                    pendingZoneCut.replaceZoneId,
                  );
                const canB =
                  pendingZoneCut.useB &&
                  !zonePolygonIntersectsExisting(
                    pendingZoneCut.sideB,
                    store.layout,
                    pendingZoneCut.replaceZoneId,
                  );
                if (pendingZoneCut.replaceZoneId && (canA || canB)) {
                  store.deleteZone(pendingZoneCut.replaceZoneId);
                }
                if (canA) {
                  store.addZone(pendingZoneCut.sideA, pendingZoneCut.nameA.trim() || 'Zone A', pendingZoneCut.colorA);
                }
                if (canB) {
                  store.addZone(pendingZoneCut.sideB, pendingZoneCut.nameB.trim() || 'Zone B', pendingZoneCut.colorB);
                }
                setPendingZoneCut(null);
              }}
              className="px-3 py-1 rounded-sm bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-[#0d1117] text-[11px] font-semibold transition"
            >
              Apply
            </button>
          </div>
        </div>
      )}

      {contextMenu && (
        <div
          style={{ left: Math.max(8, contextMenu.x), top: Math.max(8, contextMenu.y) }}
          onMouseDown={(e) => e.stopPropagation()}
          className="absolute z-50 w-52 rounded-sm border border-[#3e3e42] bg-[#252526] shadow-2xl py-1 select-none"
        >
          <div className="px-2.5 py-1 text-[9px] font-mono uppercase tracking-wider text-[#808084] border-b border-[#333336]">
            {contextMenu.title}
          </div>
          {contextMenu.actions.map((act) => (
            <button
              key={act.label}
              type="button"
              onClick={() => {
                act.onClick();
                setContextMenu(null);
              }}
              className={`w-full text-left px-2.5 py-1.5 text-[11px] transition ${
                act.danger
                  ? 'text-red-400 hover:bg-red-950/50'
                  : 'text-[#d4d4d4] hover:bg-[#343438] hover:text-white'
              }`}
            >
              {act.label}
            </button>
          ))}
        </div>
      )}

      {/* Multi-Node Action Bar (Merge / Clear when 2+ nodes are selected) */}
      {selectedNodesCount >= 2 && (() => {
        const fenceNodes = selectedNodesRef.current
          .filter((n) => n.kind === 'fence')
          .map((n) => ({ fenceId: n.entityId, vertexIdx: n.vertexIdx }));
        const mergeAllowed =
          fenceNodes.length >= 2 && canMergeFenceNodes(useFestivalStore.getState().layout, fenceNodes);
        return (
        <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-[#252526]/95 border border-[#4a4a4d] text-[10px] font-mono text-[#e0e0e0] shadow-lg">
          <span>{selectedNodesCount} nodes</span>
          <button
            type="button"
            disabled={!mergeAllowed}
            title={
              mergeAllowed
                ? 'Merge selected nodes into one junction'
                : 'Cannot merge: merged edges would overlap another object or leave land'
            }
            onClick={() => {
              if (mergeAllowed) {
                useFestivalStore.getState().mergeFenceNodes(fenceNodes);
                selectedNodesRef.current = [];
                setSelectedNodesCount(0);
              }
            }}
            className="px-2 py-0.5 rounded-sm bg-[#e5e5e5] hover:bg-white text-[#1e1e1e] font-sans font-semibold text-[10px] disabled:opacity-35 disabled:cursor-not-allowed"
          >
            {mergeAllowed ? 'Merge' : 'Blocked'}
          </button>
          <button
            type="button"
            onClick={() => {
              selectedNodesRef.current = [];
              setSelectedNodesCount(0);
            }}
            className="px-1.5 py-0.5 rounded-sm bg-[#333336] hover:bg-[#444448] text-[#cccccc] text-[10px]"
            title="Clear node selection"
          >
            ×
          </button>
        </div>
        );
      })()}

      {/* Minimal AutoCAD Bottom Status Bar */}
      <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded-sm bg-[#252526]/95 border border-[#3a3a3d] text-[11px] font-mono text-[#cccccc]">
        <span className="min-w-[116px]">
          {cursorMeters ? `X:${cursorMeters.x.toFixed(0)}m  Y:${cursorMeters.y.toFixed(0)}m` : 'X:0m  Y:0m'}
        </span>
        <span className="text-[#4a4a4d]">|</span>
        <button
          onClick={() => setSnapToGrid(!snapToGrid)}
          title="Toggle 1m Grid Snap (F9)"
          className={`px-1.5 py-0.5 rounded-sm text-[10px] font-semibold ${
            snapToGrid ? 'bg-[#3e3e42] text-white' : 'text-[#7c7c7c] hover:text-[#cccccc]'
          }`}
        >
          SNAP {snapToGrid ? 'ON' : 'OFF'}
        </button>
        <button
          onClick={() => setOrthoMode(!orthoMode)}
          title="Toggle 90° Ortho Lock (F8)"
          className={`px-1.5 py-0.5 rounded-sm text-[10px] font-semibold ${
            orthoMode ? 'bg-[#3e3e42] text-white' : 'text-[#7c7c7c] hover:text-[#cccccc]'
          }`}
        >
          ORTHO {orthoMode ? 'ON' : 'OFF'}
        </button>
      </div>
    </div>
  );
});


function CustomAttractionBuilder() {
  const draft = useFestivalStore((st) => st.customDraft);
  const templates = useFestivalStore((st) => st.customTemplates);
  const setDraft = useFestivalStore((st) => st.setCustomDraft);
  const saveTemplate = useFestivalStore((st) => st.saveCustomTemplate);
  const deleteTemplate = useFestivalStore((st) => st.deleteCustomTemplate);
  const field =
    'w-full px-1.5 py-0.5 rounded-sm bg-[#141416] border border-[#3a3a42] text-[11px] text-white focus:outline-none focus:border-orange-400';
  const num = (v: string, min: number, max: number, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const throughput = (draft.capacity / Math.max(1, draft.dwell_seconds)) * 60;
  return (
    <div
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute top-2 left-1/2 -translate-x-1/2 z-20 w-[460px] rounded-md bg-[#1e1e22]/97 border border-orange-500/50 shadow-xl p-2 text-[10.5px] text-[#d4d4d8] space-y-1.5"
    >
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[9.5px] font-mono uppercase tracking-wider text-orange-300">
          <Sparkles className="w-3.5 h-3.5" /> Custom Attraction · click the map to place
        </span>
        <span className="text-[9.5px] font-mono text-[#8e8e93]">~{Math.round(throughput)} people/min</span>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        <label className="col-span-2">
          <span className="text-[9px] text-[#8e8e93]">Name</span>
          <input className={field} value={draft.name} onChange={(e) => setDraft({ name: e.target.value })} />
        </label>
        <label className="col-span-1">
          <span className="text-[9px] text-[#8e8e93]">Type</span>
          <input
            className={field}
            value={draft.custom_type}
            placeholder="Thrill Ride"
            onChange={(e) => setDraft({ custom_type: e.target.value })}
          />
        </label>
        <label className="col-span-1">
          <span className="text-[9px] text-[#8e8e93]">Colour</span>
          <input
            type="color"
            className="w-full h-[22px] rounded-sm bg-[#141416] border border-[#3a3a42]"
            value={draft.color}
            onChange={(e) => setDraft({ color: e.target.value })}
          />
        </label>
        <label>
          <span className="text-[9px] text-[#8e8e93]">Capacity (at once)</span>
          <input
            type="number"
            min={1}
            max={500}
            className={field}
            value={draft.capacity}
            onChange={(e) => setDraft({ capacity: num(e.target.value, 1, 500, draft.capacity) })}
          />
        </label>
        <label>
          <span className="text-[9px] text-[#8e8e93]">Ride / visit (s)</span>
          <input
            type="number"
            min={2}
            max={600}
            className={field}
            value={draft.dwell_seconds}
            onChange={(e) => setDraft({ dwell_seconds: num(e.target.value, 2, 600, draft.dwell_seconds) })}
          />
        </label>
        <label>
          <span className="text-[9px] text-[#8e8e93]">Size radius (m)</span>
          <input
            type="number"
            min={4}
            max={60}
            className={field}
            value={draft.radius}
            onChange={(e) => setDraft({ radius: num(e.target.value, 4, 60, draft.radius) })}
          />
        </label>
        <label>
          <span className="text-[9px] text-[#8e8e93]">Fun level</span>
          <select
            className={field}
            value={draft.fun}
            onChange={(e) => setDraft({ fun: Number(e.target.value) })}
          >
            <option value={0.04}>Low</option>
            <option value={0.065}>Medium</option>
            <option value={0.09}>High</option>
            <option value={0.12}>Thrilling</option>
          </select>
        </label>
        <label className="col-span-3">
          <span className="text-[9px] text-[#8e8e93]">Pull (how much people want it): {Math.round(draft.pull_strength * 100)}%</span>
          <input
            type="range"
            min={0.1}
            max={1}
            step={0.05}
            className="w-full accent-orange-400"
            value={draft.pull_strength}
            onChange={(e) => setDraft({ pull_strength: Number(e.target.value) })}
          />
        </label>
        <button
          type="button"
          onClick={saveTemplate}
          className="self-end flex items-center justify-center gap-1 py-1 rounded-sm bg-orange-500/20 hover:bg-orange-500/35 border border-orange-400/60 text-orange-200 font-medium"
        >
          <Save className="w-3 h-3" /> Save design
        </button>
      </div>
      {templates.length > 0 && (
        <div className="flex flex-wrap gap-1 pt-1 border-t border-[#33333a]">
          {templates.map((t) => (
            <span
              key={t.name}
              className="flex items-center gap-1 pl-1.5 pr-0.5 py-0.5 rounded-sm border border-[#3a3a42] bg-[#151517]"
            >
              <button
                type="button"
                onClick={() => setDraft({ ...t })}
                className="flex items-center gap-1 hover:text-white"
                title={`${t.custom_type || 'Custom'} · cap ${t.capacity} · ${t.dwell_seconds}s`}
              >
                <span className="w-2 h-2 rounded-full" style={{ background: t.color }} />
                {t.name}
              </button>
              <button
                type="button"
                onClick={() => deleteTemplate(t.name)}
                className="p-0.5 text-[#7a7a80] hover:text-red-400"
                title="Delete design"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
