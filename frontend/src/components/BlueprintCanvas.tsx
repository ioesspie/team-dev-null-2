import { useEffect, useRef, useState } from 'react';
import { simClient } from '../services/simClient';
import { useFestivalStore } from '../store/useFestivalStore';
import type { Fence, FestivalLayout, Vec2 } from '../types/festival';

interface ViewTransform {
  offsetX: number;
  offsetY: number;
  scale: number; // pixels per meter
}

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

function hitTestSiteBoundary(layout: FestivalLayout, pt: Vec2, tol: number): boolean {
  const poly = layout.site_boundary;
  if (!poly || poly.length < 3) return false;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (distToSegment(pt, a, b) <= tol) return true;
  }
  return false;
}

function traceStagePath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  shape: 'rect' | 'rounded' | 'arc' | 'octagon',
  cornerRadiusPx: number,
) {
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
    // Amphitheater curved front stage deck
    const arch = Math.min(w * 0.45, h * 0.45);
    ctx.moveTo(x + w, y);
    ctx.lineTo(x + arch, y);
    ctx.quadraticCurveTo(x - arch * 0.55, y + h / 2, x + arch, y + h);
    ctx.lineTo(x + w, y + h);
    ctx.closePath();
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
  return t >= 0.001 && t <= 0.999 && u >= 0.001 && u <= 0.999;
}

function segmentCrossesAnyFence(
  a: Vec2,
  b: Vec2,
  layout: FestivalLayout,
  draftPts: Vec2[],
  ignoreFenceId?: string,
): boolean {
  for (const f of layout.fences) {
    if (ignoreFenceId && f.id === ignoreFenceId) continue;
    for (let i = 0; i < f.points.length - 1; i++) {
      if (segmentsIntersectImproperly(a, b, f.points[i], f.points[i + 1])) {
        return true;
      }
    }
  }
  // Also prevent self-intersection with earlier segments in the active draft
  for (let i = 0; i < draftPts.length - 2; i++) {
    if (segmentsIntersectImproperly(a, b, draftPts[i], draftPts[i + 1])) {
      return true;
    }
  }
  return false;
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
  const poly = layout.site_boundary;
  if (!poly || poly.length < 3) return pt;
  if (pointInPolygon(pt.x, pt.y, poly)) return pt;

  let best = poly[0];
  let bestD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const c = closestPointOnSegmentVec(pt, a, b);
    const d = Math.hypot(pt.x - c.x, pt.y - c.y);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return best;
}

function stageFitsInLand(
  x: number,
  y: number,
  w: number,
  h: number,
  rot: number,
  layout: FestivalLayout,
): boolean {
  const poly = layout.site_boundary;
  if (!poly || poly.length < 3) return true;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const corners = [
    rotatePoint(x, y, cx, cy, rot),
    rotatePoint(x + w, y, cx, cy, rot),
    rotatePoint(x + w, y + h, cx, cy, rot),
    rotatePoint(x, y + h, cx, cy, rot),
    { x: cx, y: cy },
  ];
  return corners.every((c) => pointInPolygon(c.x, c.y, poly));
}

function rotatePoint(x: number, y: number, cx: number, cy: number, angle: number): Vec2 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = x - cx;
  const dy = y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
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
    const cx = s.x + s.width / 2;
    const cy = s.y + s.height / 2;
    const local = rotatePoint(pt.x, pt.y, cx, cy, -(s.rotation ?? 0));
    if (local.x >= s.x && local.x <= s.x + s.width && local.y >= s.y && local.y <= s.y + s.height) {
      return s.id;
    }
  }
  const edgeHit = hitTestFenceEdge(layout, pt, edgeTol);
  if (edgeHit) return edgeHit.fenceId;
  if (hitTestSiteBoundary(layout, pt, edgeTol)) return '__site_boundary__';
  return null;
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
  return best;
}

function applyOrtho(prev: Vec2, pt: Vec2): Vec2 {
  if (Math.abs(pt.x - prev.x) >= Math.abs(pt.y - prev.y)) {
    return { x: pt.x, y: prev.y };
  }
  return { x: prev.x, y: pt.y };
}

export function BlueprintCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const viewRef = useRef<ViewTransform>({ offsetX: 48, offsetY: 42, scale: 8 });
  const isPanningRef = useRef(false);
  const spaceHeldRef = useRef(false);
  const panStartRef = useRef<{ x: number; y: number; ox: number; oy: number }>({
    x: 0,
    y: 0,
    ox: 0,
    oy: 0,
  });

  const draggingEntityRef = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const resizingStageRef = useRef<{
    id: string;
    corner: 'nw' | 'ne' | 'sw' | 'se';
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);
  const resizingRadiusRef = useRef<{ kind: 'guard' | 'ad'; id: string } | null>(null);
  const rotatingEntityRef = useRef<{ kind: 'stage' | 'gate' | 'ad'; id: string } | null>(null);
  const aimingGuardRef = useRef<string | null>(null);
  const resizingGateRef = useRef<string | null>(null);
  const draggingGroupRef = useRef<{
    ids: Set<string>;
    startPt: Vec2;
    origLayout: FestivalLayout;
  } | null>(null);
  const marqueeRef = useRef<{ start: Vec2; current: Vec2 } | null>(null);
  const draggingFenceVertexRef = useRef<{ fenceId: string; vertexIdx: number } | null>(null);
  const draggingLandVertexRef = useRef<number | null>(null);
  const draggingWholeFenceRef = useRef<{
    fenceId: string;
    startPt: Vec2;
    origPoints: Vec2[];
  } | null>(null);
  const fenceDraftRef = useRef<Vec2[]>([]);
  const landDraftRef = useRef<Vec2[]>([]);

  const hoverScreenRef = useRef<Vec2 | null>(null);
  const hoverWorldRef = useRef<Vec2 | null>(null);
  const osnapPointRef = useRef<Vec2 | null>(null);
  const hoverEdgeRef = useRef<{ fenceId: string; edgeIndex: number } | null>(null);

  const [cursorMeters, setCursorMeters] = useState<Vec2 | null>(null);
  const [draftCount, setDraftCount] = useState(0);
  const [fixedFenceLen, setFixedFenceLen] = useState<string>('');
  const fixedFenceLenRef = useRef<number | null>(null);

  const updateFixedFenceLen = (val: string) => {
    setFixedFenceLen(val);
    const n = Number(val);
    fixedFenceLenRef.current = val.trim() !== '' && Number.isFinite(n) && n >= 1 ? n : null;
  };

  const { activeTool, snapToGrid, setSnapToGrid, orthoMode, setOrthoMode, fitViewNonce } = useFestivalStore();

  const commitActiveDraft = (switchToSelect = false) => {
    const store = useFestivalStore.getState();
    if (fenceDraftRef.current.length >= 2) {
      // Deduplicate consecutive identical points (e.g. from double-click)
      const deduped: Vec2[] = [];
      for (const p of fenceDraftRef.current) {
        const prev = deduped[deduped.length - 1];
        if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.2) {
          deduped.push(p);
        }
      }
      if (deduped.length >= 2) {
        store.addFence({ id: uid('fence'), points: deduped });
      }
    }
    fenceDraftRef.current = [];

    if (landDraftRef.current.length >= 3) {
      store.updateSiteBoundary([...landDraftRef.current], true);
      store.setSelectedId('__site_boundary__');
      store.setActiveTool('select');
    }
    landDraftRef.current = [];
    setDraftCount(0);
    if (switchToSelect) {
      store.setActiveTool('select');
    }
  };

  // Auto-commit any active draft if user switches away from fence/land tool
  useEffect(() => {
    if (activeTool !== 'fence' && fenceDraftRef.current.length > 0) {
      commitActiveDraft(false);
    }
    if (activeTool !== 'land' && landDraftRef.current.length > 0) {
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
    const clampedScale = Math.max(2, Math.min(20, scale));
    viewRef.current = {
      scale: clampedScale,
      offsetX: (rect.width - spanW * clampedScale) / 2 - minX * clampedScale,
      offsetY: (rect.height - spanH * clampedScale) / 2 - minY * clampedScale,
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
        commitActiveDraft(false);
      } else if (e.key === 'Escape') {
        if (fenceDraftRef.current.length > 0 || landDraftRef.current.length > 0) {
          commitActiveDraft(true);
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
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const zoomAroundCenter = (factor: number) => {
    const el = containerRef.current;
    if (!el) return;
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    const prev = viewRef.current.scale;
    const next = Math.max(1.5, Math.min(40, prev * factor));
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
        showHeatmap,
        showZones,
        colorMode,
        telemetry,
      } = store;
      const selectedSet = new Set(selectedIds);
      const { offsetX, offsetY, scale } = viewRef.current;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Serious AutoCAD charcoal model-space background
      ctx.fillStyle = '#18181a';
      ctx.fillRect(0, 0, w, h);

      // Visible world bounds for infinite grid
      const worldLeft = -offsetX / scale;
      const worldRight = (w - offsetX) / scale;
      const worldTop = -offsetY / scale;
      const worldBottom = (h - offsetY) / scale;

      // Adaptive CAD grid spacing
      const minorStep = scale >= 12 ? 1 : scale >= 5 ? 2 : scale >= 2.5 ? 5 : 10;
      const majorStep = minorStep * 5;

      // Minor infinite grid
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
      ctx.lineWidth = 1;
      const startMinX = Math.floor(worldLeft / minorStep) * minorStep;
      const startMinY = Math.floor(worldTop / minorStep) * minorStep;
      for (let x = startMinX; x <= worldRight; x += minorStep) {
        const px = offsetX + x * scale;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, h);
      }
      for (let y = startMinY; y <= worldBottom; y += minorStep) {
        const py = offsetY + y * scale;
        ctx.moveTo(0, py);
        ctx.lineTo(w, py);
      }
      ctx.stroke();

      // Major infinite grid
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1;
      const startMajX = Math.floor(worldLeft / majorStep) * majorStep;
      const startMajY = Math.floor(worldTop / majorStep) * majorStep;
      for (let x = startMajX; x <= worldRight; x += majorStep) {
        const px = offsetX + x * scale;
        ctx.moveTo(px, 0);
        ctx.lineTo(px, h);
      }
      for (let y = startMajY; y <= worldBottom; y += majorStep) {
        const py = offsetY + y * scale;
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

      // Custom Editable Land / Site Boundary Polygon (omitted for Infinite Open Canvas)
      const hasLandBoundary = layout.site_boundary && layout.site_boundary.length >= 3;
      const landSelected = selectedId === '__site_boundary__';

      if (hasLandBoundary) {
        const poly = layout.site_boundary;
        // Subtly dim non-buildable area outside the land boundary using evenodd mask
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        ctx.moveTo(offsetX + poly[0].x * scale, offsetY + poly[0].y * scale);
        for (let i = 1; i < poly.length; i++) {
          ctx.lineTo(offsetX + poly[i].x * scale, offsetY + poly[i].y * scale);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
        ctx.fill('evenodd');
        ctx.restore();

        ctx.beginPath();
        ctx.moveTo(offsetX + poly[0].x * scale, offsetY + poly[0].y * scale);
        for (let i = 1; i < poly.length; i++) {
          ctx.lineTo(offsetX + poly[i].x * scale, offsetY + poly[i].y * scale);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
        ctx.fill();
        ctx.setLineDash(landSelected ? [] : [7, 5]);
        ctx.strokeStyle = landSelected ? '#e5e5e5' : 'rgba(212, 212, 216, 0.45)';
        ctx.lineWidth = landSelected ? 2 : 1.3;
        ctx.stroke();
        ctx.setLineDash([]);

        if (landSelected && mode === 'edit') {
          for (let i = 0; i < poly.length; i++) {
            const a = poly[i];
            const b = poly[(i + 1) % poly.length];
            const px = offsetX + a.x * scale;
            const py = offsetY + a.y * scale;
            ctx.beginPath();
            ctx.arc(px, py, 5.5, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.strokeStyle = '#52525b';
            ctx.lineWidth = 2;
            ctx.stroke();

            const mx = offsetX + ((a.x + b.x) / 2) * scale;
            const my = offsetY + ((a.y + b.y) / 2) * scale;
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

      // Active Land Boundary Draft Preview
      if (mode === 'edit' && landDraftRef.current.length > 0) {
        const pts = landDraftRef.current;
        ctx.beginPath();
        ctx.moveTo(offsetX + pts[0].x * scale, offsetY + pts[0].y * scale);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(offsetX + pts[i].x * scale, offsetY + pts[i].y * scale);
        }
        const hover = hoverWorldRef.current;
        if (hover) {
          ctx.lineTo(offsetX + hover.x * scale, offsetY + hover.y * scale);
        }
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.setLineDash([]);

        if (hover) {
          const last = pts[pts.length - 1];
          const segLen = Math.hypot(hover.x - last.x, hover.y - last.y);
          const mx = offsetX + ((last.x + hover.x) / 2) * scale;
          const my = offsetY + ((last.y + hover.y) / 2) * scale;
          ctx.fillStyle = '#7dd3fc';
          ctx.font = '600 11px ui-monospace, monospace';
          ctx.fillText(`${segLen.toFixed(1)}m`, mx + 6, my - 6);
        }
      }

      // Top & left infinite ruler labels
      ctx.fillStyle = '#64748b';
      ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
      for (let x = startMajX; x <= worldRight; x += majorStep) {
        const px = offsetX + x * scale;
        if (px > 26 && px < w - 20) ctx.fillText(`${x}m`, px + 3, 12);
      }
      for (let y = startMajY; y <= worldBottom; y += majorStep) {
        const py = offsetY + y * scale;
        if (py > 20 && py < h - 34) ctx.fillText(`${y}m`, 4, py - 3);
      }

      // Density Heatmap (Simulate Mode — aligned to arbitrary world origin)
      const frame = simClient.latestFrame;
      if (mode === 'simulate' && showHeatmap && frame && frame.heatmap.length > 0) {
        const hmOriginX = telemetry?.world_origin_x ?? 0;
        const hmOriginY = telemetry?.world_origin_y ?? 0;
        const hmWorldW = telemetry?.world_width ?? layout.width;
        const hmWorldH = telemetry?.world_height ?? layout.height;
        const cellW = (hmWorldW / frame.hmCols) * scale;
        const cellH = (hmWorldH / frame.hmRows) * scale;
        const baseX = offsetX + hmOriginX * scale;
        const baseY = offsetY + hmOriginY * scale;
        for (let r = 0; r < frame.hmRows; r++) {
          for (let c = 0; c < frame.hmCols; c++) {
            const raw = frame.heatmap[r * frame.hmCols + c];
            if (raw < 12) continue;
            const density = raw / 32.0;
            let color: string;
            if (density < 2.0) color = `rgba(34, 197, 94, ${0.14 + density * 0.06})`;
            else if (density < 3.5) color = `rgba(234, 179, 8, ${0.22 + (density - 2.0) * 0.08})`;
            else if (density < 4.5) color = `rgba(249, 115, 22, 0.42)`;
            else color = `rgba(239, 68, 68, 0.58)`;
            ctx.fillStyle = color;
            ctx.fillRect(baseX + c * cellW, baseY + r * cellH, cellW + 0.5, cellH + 0.5);
          }
        }
      }

      // Advertised Spots (Architectural Octagon Pavilion + Concentric Attraction Zone)
      for (const ad of layout.ad_spots) {
        const cx = offsetX + ad.x * scale;
        const cy = offsetY + ad.y * scale;
        const selected = selectedSet.has(ad.id);
        const singleSelected = selectedId === ad.id;
        const rPx = ad.radius * scale;

        if (showZones || mode === 'edit') {
          ctx.beginPath();
          ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
          ctx.fillStyle = ad.active ? 'rgba(16, 185, 129, 0.065)' : 'rgba(113, 113, 122, 0.035)';
          ctx.fill();
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = ad.active ? 'rgba(52, 211, 153, 0.55)' : 'rgba(113, 113, 122, 0.35)';
          ctx.lineWidth = selected ? 1.8 : 1.1;
          ctx.stroke();
          ctx.setLineDash([]);

          // Inner subtle beacon ring
          ctx.beginPath();
          ctx.arc(cx, cy, rPx * 0.42, 0, Math.PI * 2);
          ctx.strokeStyle = ad.active ? 'rgba(52, 211, 153, 0.22)' : 'rgba(113, 113, 122, 0.15)';
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }

        // Architectural Octagon Pavilion Icon (rotatable)
        const coreR = Math.max(7, 1.5 * scale);
        const adRot = ad.rotation ?? 0;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(adRot);
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (Math.PI / 4) * k + Math.PI / 8;
          const px = Math.cos(ang) * coreR;
          const py = Math.sin(ang) * coreR;
          if (k === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = ad.active ? 'rgba(16, 185, 129, 0.22)' : 'rgba(63, 63, 70, 0.35)';
        ctx.fill();
        ctx.strokeStyle = selected ? '#ffffff' : ad.active ? '#34d399' : '#71717a';
        ctx.lineWidth = selected ? 2 : 1.4;
        ctx.stroke();

        // Center crosshair inside pavilion
        ctx.beginPath();
        ctx.moveTo(-3, 0);
        ctx.lineTo(3, 0);
        ctx.moveTo(0, -3);
        ctx.lineTo(0, 3);
        ctx.strokeStyle = ad.active ? '#6ee7b7' : '#a1a1aa';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Rotation handle stem when selected in Edit Mode
        if (singleSelected && mode === 'edit') {
          const rotDist = coreR + 14;
          ctx.beginPath();
          ctx.moveTo(0, -coreR);
          ctx.lineTo(0, -rotDist);
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, -rotDist, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.restore();

        // Radius resize handle when selected in Edit Mode
        if (singleSelected && mode === 'edit') {
          const hx = cx + rPx;
          const hy = cy;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(hx - 4, hy - 4, 8, 8);
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(hx - 4, hy - 4, 8, 8);
          ctx.fillStyle = '#a7f3d0';
          ctx.font = '9px ui-monospace, monospace';
          ctx.fillText(`R=${ad.radius}m`, hx + 7, hy + 3);
        }

        ctx.fillStyle = ad.active ? '#a7f3d0' : '#a1a1aa';
        ctx.font = '600 9.5px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(
          `${ad.name.toUpperCase()} [${ad.active ? `${Math.round(ad.pull_strength * 100)}%` : 'OFF'}]`,
          cx,
          cy - coreR - 5,
        );
        ctx.textAlign = 'start';
      }

      // Guards (Tactical Diamond Schematic + Draggable Radius & Redirect Vector Handle)
      for (const g of layout.guards) {
        const cx = offsetX + g.x * scale;
        const cy = offsetY + g.y * scale;
        const selected = selectedSet.has(g.id);
        const singleSelected = selectedId === g.id;
        const rPx = g.radius * scale;

        if (showZones || mode === 'edit') {
          ctx.beginPath();
          ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(34, 211, 238, 0.06)';
          ctx.fill();
          ctx.setLineDash([4, 3]);
          ctx.strokeStyle = selected ? '#ffffff' : 'rgba(34, 211, 238, 0.45)';
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Redirect vector arrow (draggable tip when selected!)
        if (g.mode === 'redirect') {
          const arrowLen = Math.max(20, rPx * 0.72);
          const tx = cx + Math.cos(g.redirect_angle) * arrowLen;
          const ty = cy + Math.sin(g.redirect_angle) * arrowLen;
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
            ty - head * Math.sin(g.redirect_angle - 0.45),
          );
          ctx.lineTo(
            tx - head * Math.cos(g.redirect_angle + 0.45),
            ty - head * Math.sin(g.redirect_angle + 0.45),
          );
          ctx.closePath();
          ctx.fillStyle = '#22d3ee';
          ctx.fill();

          if (singleSelected && mode === 'edit') {
            ctx.beginPath();
            ctx.arc(tx, ty, 5.5, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.strokeStyle = '#06b6d4';
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
        }

        // Diamond tactical guard marker
        const dr = Math.max(6.5, 1.25 * scale);
        ctx.beginPath();
        ctx.moveTo(cx, cy - dr);
        ctx.lineTo(cx + dr, cy);
        ctx.lineTo(cx, cy + dr);
        ctx.lineTo(cx - dr, cy);
        ctx.closePath();
        ctx.fillStyle = 'rgba(6, 182, 212, 0.25)';
        ctx.fill();
        ctx.strokeStyle = selected ? '#ffffff' : '#22d3ee';
        ctx.lineWidth = selected ? 2 : 1.5;
        ctx.stroke();

        // Radius resize handle when selected in Edit Mode
        if (singleSelected && mode === 'edit') {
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

        ctx.fillStyle = '#a5f3fc';
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(g.mode === 'redirect' ? 'SEC [DIR]' : 'SEC [THR]', cx, cy + dr + 11);
        ctx.textAlign = 'start';
      }

      // Stages (Modeled Shapes, Rounded Borders, Rotation, 4 Corner Resize + Rotation Handle)
      for (const s of layout.stages) {
        const sw = s.width * scale;
        const sh = s.height * scale;
        const cx = offsetX + (s.x + s.width / 2) * scale;
        const cy = offsetY + (s.y + s.height / 2) * scale;
        const rot = s.rotation ?? 0;
        const shape = s.shape ?? 'rect';
        const crPx = (s.corner_radius ?? 0) * scale;
        const selected = selectedSet.has(s.id);
        const singleSelected = selectedId === s.id;

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);

        const lx = -sw / 2;
        const ly = -sh / 2;

        traceStagePath(ctx, lx, ly, sw, sh, shape, crPx);
        ctx.fillStyle = s.active ? 'rgba(228, 228, 231, 0.055)' : 'rgba(113, 113, 122, 0.035)';
        ctx.fill();

        // Clipped interior drafting pattern
        ctx.save();
        traceStagePath(ctx, lx, ly, sw, sh, shape, crPx);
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
          ctx.strokeStyle = s.active ? 'rgba(165, 180, 252, 0.14)' : 'rgba(113, 113, 122, 0.09)';
          ctx.lineWidth = 1;
          for (let d = -sh; d < sw + sh; d += 9) {
            ctx.moveTo(lx + d, ly);
            ctx.lineTo(lx + d - sh, ly + sh);
          }
          ctx.stroke();
        }
        ctx.restore();

        // Main Stage PA speaker wings
        if (s.kind === 'main' && sh > 24 && shape !== 'octagon') {
          const wingW = Math.min(8, sw * 0.18);
          const wingH = Math.min(10, sh * 0.18);
          ctx.strokeStyle = s.active ? 'rgba(165, 180, 252, 0.55)' : 'rgba(113, 113, 122, 0.35)';
          ctx.lineWidth = 1.1;
          ctx.strokeRect(lx - wingW * 0.4, ly + 4, wingW, wingH);
          ctx.strokeRect(lx - wingW * 0.4, ly + sh - wingH - 4, wingW, wingH);
        }

        const borderCol = selected
          ? '#ffffff'
          : !s.active
            ? '#52525b'
            : s.kind === 'tent'
              ? '#d946ef'
              : s.kind === 'second'
                ? '#a78bfa'
                : '#818cf8';
        traceStagePath(ctx, lx, ly, sw, sh, shape, crPx);
        ctx.strokeStyle = borderCol;
        ctx.lineWidth = selected ? 2.2 : 1.4;
        ctx.stroke();

        // 4 Corner Resize Handles + Top Rotation Stem Handle when selected in Edit Mode
        if (singleSelected && mode === 'edit') {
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

          // CAD Rotation Handle above top edge
          const stemTop = ly - 18;
          ctx.beginPath();
          ctx.moveTo(0, ly);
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

        // Dynamically fitted labels clipped strictly inside the stage box
        ctx.save();
        traceStagePath(ctx, lx, ly, sw, sh, shape, crPx);
        ctx.clip();
        drawFittedBoxLabels(
          ctx,
          s.name.toUpperCase(),
          `${s.width}×${s.height}m`,
          sw,
          sh,
          s.active ? '#f4f4f5' : '#71717a',
          '#a1a1aa',
        );
        ctx.restore();
        ctx.restore();
      }

      // Gates (Rotatable Architectural Opening Schematic + Width & Rotation Handles)
      for (const g of layout.gates) {
        const cx = offsetX + g.x * scale;
        const cy = offsetY + g.y * scale;
        const rot = g.rotation ?? 0;
        const selected = selectedSet.has(g.id);
        const singleSelected = selectedId === g.id;
        const halfH = Math.max(8, (g.width * scale) / 2);
        const barW = Math.max(5, scale * 0.7);
        const accent = g.kind === 'entrance' ? '#a3e635' : '#fb7185';

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);

        ctx.fillStyle =
          g.kind === 'entrance' ? 'rgba(163, 230, 53, 0.14)' : 'rgba(251, 113, 133, 0.14)';
        ctx.fillRect(-barW, -halfH, barW * 2, halfH * 2);

        ctx.fillStyle = selected ? '#ffffff' : accent;
        ctx.fillRect(-barW, -halfH - 2, barW * 2, 3);
        ctx.fillRect(-barW, halfH - 1, barW * 2, 3);

        ctx.beginPath();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = selected ? '#ffffff' : accent;
        ctx.lineWidth = 1.3;
        ctx.moveTo(0, -halfH);
        ctx.lineTo(0, halfH);
        ctx.stroke();
        ctx.setLineDash([]);

        if (singleSelected && mode === 'edit') {
          // Width handle on bottom pillar
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(-4, halfH - 4, 8, 8);
          ctx.strokeStyle = accent;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(-4, halfH - 4, 8, 8);

          // Rotation handle above top pillar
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

        ctx.fillStyle = accent;
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(`${g.kind === 'entrance' ? 'IN' : 'EXIT'} ${g.width}m`, 0, -halfH - 6);
        ctx.textAlign = 'start';
        ctx.restore();
      }

      // Fences (Schematic CAD Barrier Line + Post Ticks + Cut-Edge Highlight)
      const hoverEdge = hoverEdgeRef.current;
      for (const f of layout.fences) {
        if (f.points.length < 2) continue;
        const selected = selectedSet.has(f.id);
        const singleSelected = selectedId === f.id;
        ctx.lineCap = 'butt';
        ctx.lineJoin = 'miter';

        for (let i = 0; i < f.points.length - 1; i++) {
          const a = f.points[i];
          const b = f.points[i + 1];
          const isCutHover =
            mode === 'edit' &&
            activeTool === 'delete' &&
            hoverEdge &&
            hoverEdge.fenceId === f.id &&
            hoverEdge.edgeIndex === i;

          const ax = offsetX + a.x * scale;
          const ay = offsetY + a.y * scale;
          const bx = offsetX + b.x * scale;
          const by = offsetY + b.y * scale;

          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.strokeStyle = isCutHover ? '#ef4444' : selected ? '#ffffff' : '#d4d4d8';
          ctx.lineWidth = isCutHover ? 4.5 : selected ? 3 : 2.2;
          ctx.stroke();

          // Architectural fence post tick marks every ~4m
          const segLen = Math.hypot(b.x - a.x, b.y - a.y);
          if (segLen > 1 && scale >= 4) {
            const nx = -(b.y - a.y) / segLen;
            const ny = (b.x - a.x) / segLen;
            const ticks = Math.floor(segLen / 4);
            ctx.beginPath();
            ctx.strokeStyle = isCutHover ? '#fca5a5' : selected ? '#ffffff' : '#a1a1aa';
            ctx.lineWidth = 1.2;
            for (let t = 1; t <= ticks; t++) {
              const frac = (t * 4) / segLen;
              if (frac >= 0.96) break;
              const tx = ax + (bx - ax) * frac;
              const ty = ay + (by - ay) * frac;
              ctx.moveTo(tx - nx * 3.5, ty - ny * 3.5);
              ctx.lineTo(tx + nx * 3.5, ty + ny * 3.5);
            }
            ctx.stroke();
          }
        }

        // Vertex handles
        for (let i = 0; i < f.points.length; i++) {
          const pt = f.points[i];
          const px = offsetX + pt.x * scale;
          const py = offsetY + pt.y * scale;
          ctx.beginPath();
          ctx.arc(px, py, selected && mode === 'edit' ? 5.5 : 2.8, 0, Math.PI * 2);
          ctx.fillStyle = selected && mode === 'edit' ? '#ffffff' : '#fde68a';
          ctx.fill();
          if (selected && mode === 'edit') {
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }

        // Midpoint '+' split handles when single-selected
        if (singleSelected && mode === 'edit') {
          for (let i = 0; i < f.points.length - 1; i++) {
            const a = f.points[i];
            const b = f.points[i + 1];
            const mx = offsetX + ((a.x + b.x) / 2) * scale;
            const my = offsetY + ((a.y + b.y) / 2) * scale;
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

      // Active Fence Draft Preview (with live length + angle CAD readout + overlap check)
      if (mode === 'edit' && fenceDraftRef.current.length > 0) {
        const pts = fenceDraftRef.current;
        const hover = hoverWorldRef.current;
        const last = pts[pts.length - 1];
        const overlapsFence =
          hover != null && segmentCrossesAnyFence(last, hover, layout, pts);

        // Draw already-placed draft segments
        if (pts.length >= 2) {
          ctx.beginPath();
          ctx.moveTo(offsetX + pts[0].x * scale, offsetY + pts[0].y * scale);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(offsetX + pts[i].x * scale, offsetY + pts[i].y * scale);
          }
          ctx.strokeStyle = '#fcd34d';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }

        // Draw live preview segment (red if crossing/overlapping another fence)
        if (hover) {
          ctx.beginPath();
          ctx.moveTo(offsetX + last.x * scale, offsetY + last.y * scale);
          ctx.lineTo(offsetX + hover.x * scale, offsetY + hover.y * scale);
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = overlapsFence ? '#ef4444' : '#fcd34d';
          ctx.lineWidth = overlapsFence ? 2.8 : 2.2;
          ctx.stroke();
          ctx.setLineDash([]);

          const segLen = Math.hypot(hover.x - last.x, hover.y - last.y);
          const ang = Math.round((Math.atan2(hover.y - last.y, hover.x - last.x) * 180) / Math.PI);
          const mx = offsetX + ((last.x + hover.x) / 2) * scale;
          const my = offsetY + ((last.y + hover.y) / 2) * scale;
          ctx.fillStyle = overlapsFence ? '#fca5a5' : '#e4e4e7';
          ctx.font = '600 11px ui-monospace, monospace';
          ctx.fillText(
            overlapsFence ? 'CROSSING FENCE' : `${segLen.toFixed(1)}m ∠${ang}°`,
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
              const ly = offsetY + last.y * scale;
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
      if (mode === 'edit' && activeTool === 'fence' && osnapPointRef.current) {
        const sp = osnapPointRef.current;
        const sx = offsetX + sp.x * scale;
        const sy = offsetY + sp.y * scale;
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 2;
        ctx.strokeRect(sx - 5, sy - 5, 10, 10);
      }

      // Crowd Agents (Simulate Mode)
      if (mode === 'simulate' && frame && frame.agentCount > 0) {
        const dotR = Math.max(2.0, scale * 0.28);
        for (let i = 0; i < frame.agentCount; i++) {
          const ax = offsetX + frame.positions[i * 2] * scale;
          const ay = offsetY + frame.positions[i * 2 + 1] * scale;
          const st = frame.states[i];
          const pers = frame.personalities[i];

          if (st === 3) ctx.fillStyle = '#ef4444';
          else if (colorMode === 'personality') {
            if (pers < 85) ctx.fillStyle = '#2dd4bf';
            else if (pers < 170) ctx.fillStyle = '#cbd5e1';
            else ctx.fillStyle = '#e879f9';
          } else {
            if (st === 1) ctx.fillStyle = '#34d399'; // Ad spot
            else if (st === 2) ctx.fillStyle = '#fbbf24'; // At risk
            else if (st === 4) ctx.fillStyle = '#fb7185'; // Evacuating
            else if (st === 5) ctx.fillStyle = '#a78bfa'; // Queuing
            else ctx.fillStyle = '#38bdf8'; // Walking
          }
          ctx.fillRect(ax - dotR, ay - dotR, dotR * 2, dotR * 2);
        }
      }

      // Pulsing Injury Hotspot Rings
      if (mode === 'simulate' && telemetry && telemetry.injury_hotspots.length > 0) {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 220);
        for (const h of telemetry.injury_hotspots.slice(0, 8)) {
          const hx = offsetX + h.x * scale;
          const hy = offsetY + h.y * scale;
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

      // Marquee Multi-Selection Box (Arrow Tool)
      if (mode === 'edit' && marqueeRef.current) {
        const { start, current } = marqueeRef.current;
        const x1 = offsetX + Math.min(start.x, current.x) * scale;
        const y1 = offsetY + Math.min(start.y, current.y) * scale;
        const bw = Math.abs(current.x - start.x) * scale;
        const bh = Math.abs(current.y - start.y) * scale;
        ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
        ctx.fillRect(x1, y1, bw, bh);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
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
        activeTool === 'guard_throttle' ||
        activeTool === 'guard_redirect' ||
        activeTool === 'ad_spot' ||
        activeTool === 'gate_entrance' ||
        activeTool === 'gate_exit';

      if (
        mode === 'edit' &&
        hasLandBoundary &&
        isPlacementTool &&
        hoverScreenRef.current &&
        hoverWorldRef.current &&
        !pointInPolygon(hoverWorldRef.current.x, hoverWorldRef.current.y, layout.site_boundary)
      ) {
        const hs = hoverScreenRef.current;
        ctx.fillStyle = 'rgba(127, 29, 29, 0.9)';
        ctx.fillRect(hs.x + 12, hs.y - 22, 86, 16);
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1;
        ctx.strokeRect(hs.x + 12, hs.y - 22, 86, 16);
        ctx.fillStyle = '#fecaca';
        ctx.font = '600 9px ui-monospace, monospace';
        ctx.fillText('OUTSIDE LAND', hs.x + 18, hs.y - 11);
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
    let y = (clientY - rect.top - offsetY) / scale;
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
    const osnapTol = Math.max(1.2, 10 / viewRef.current.scale);
    const snappedEnd = fixedLen == null ? findEndpointSnap(store.layout, rawPt, osnapTol) : null;
    osnapPointRef.current = snappedEnd;

    let pt = snappedEnd
      ? { x: snappedEnd.x, y: snappedEnd.y }
      : store.snapToGrid
        ? { x: Math.round(rawPt.x), y: Math.round(rawPt.y) }
        : { x: rawPt.x, y: rawPt.y };

    if (draft.length > 0 && (store.orthoMode || shiftKey)) {
      pt = applyOrtho(draft[draft.length - 1], pt);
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
    // Right-click while drawing a fence or land polygon finishes & commits it (AutoCAD behavior!)
    if (e.button === 2 && (fenceDraftRef.current.length > 0 || landDraftRef.current.length > 0)) {
      commitActiveDraft(false);
      return;
    }

    // Pan on right-click, middle-click, or Space + left-click
    if (e.button === 2 || e.button === 1 || (e.button === 0 && spaceHeldRef.current)) {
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

    // Simulate Mode: click an Advertised Spot to toggle it live
    if (store.mode === 'simulate') {
      for (const ad of store.layout.ad_spots) {
        if (Math.hypot(rawPt.x - ad.x, rawPt.y - ad.y) <= Math.max(4, ad.radius * 0.35)) {
          const next = !ad.active;
          store.updateAdSpot(ad.id, { active: next });
          simClient.updateAdSpot(ad.id, next, ad.pull_strength);
          return;
        }
      }
      return;
    }

    switch (store.activeTool) {
      case 'select': {
        const handleTol = Math.max(1.4, 10 / viewRef.current.scale);

        // 0a. Check Stage rotation handle & 4 corner resize handles when a single stage is selected
        const selStage = store.layout.stages.find((s) => s.id === store.selectedId);
        if (selStage) {
          const cx = selStage.x + selStage.width / 2;
          const cy = selStage.y + selStage.height / 2;
          const rot = selStage.rotation ?? 0;
          const stemWorld = rotatePoint(
            cx,
            selStage.y - 18 / viewRef.current.scale,
            cx,
            cy,
            rot,
          );
          if (Math.hypot(rawPt.x - stemWorld.x, rawPt.y - stemWorld.y) <= handleTol) {
            rotatingEntityRef.current = { kind: 'stage', id: selStage.id };
            return;
          }

          const localPt = rotatePoint(rawPt.x, rawPt.y, cx, cy, -rot);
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
              };
              return;
            }
          }
        }

        // 0b. Check Guard radius handle & redirect arrow tip handle
        const selGuard = store.layout.guards.find((g) => g.id === store.selectedId);
        if (selGuard) {
          if (selGuard.mode === 'redirect') {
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

        // 0c. Check AdSpot rotation handle & radius handle
        const selAd = store.layout.ad_spots.find((a) => a.id === store.selectedId);
        if (selAd) {
          const coreRWorld = Math.max(7 / viewRef.current.scale, 1.5);
          const rotHandle = rotatePoint(
            selAd.x,
            selAd.y - (coreRWorld + 14 / viewRef.current.scale),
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

        // 0d. Check Gate rotation handle & width handle
        const selGate = store.layout.gates.find((g) => g.id === store.selectedId);
        if (selGate) {
          const halfW = Math.max(8 / viewRef.current.scale, selGate.width / 2);
          const rot = selGate.rotation ?? 0;
          const rotHandle = rotatePoint(
            selGate.x,
            selGate.y - halfW - 16 / viewRef.current.scale,
            selGate.x,
            selGate.y,
            rot,
          );
          if (Math.hypot(rawPt.x - rotHandle.x, rawPt.y - rotHandle.y) <= handleTol) {
            rotatingEntityRef.current = { kind: 'gate', id: selGate.id };
            return;
          }
          const widthHandle = rotatePoint(selGate.x, selGate.y + halfW, selGate.x, selGate.y, rot);
          if (Math.hypot(rawPt.x - widthHandle.x, rawPt.y - widthHandle.y) <= handleTol) {
            resizingGateRef.current = selGate.id;
            return;
          }
        }

        // 0e. Check land boundary corner & midpoint '+' handles when selected
        if (store.selectedId === '__site_boundary__' && store.layout.site_boundary.length >= 3) {
          const poly = store.layout.site_boundary;
          for (let i = 0; i < poly.length; i++) {
            if (Math.hypot(rawPt.x - poly[i].x, rawPt.y - poly[i].y) <= handleTol) {
              draggingLandVertexRef.current = i;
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
              store.updateSiteBoundary(nextPoly, true);
              draggingLandVertexRef.current = i + 1;
              return;
            }
          }
        }

        const selFence: Fence | undefined = store.layout.fences.find(
          (f) => f.id === store.selectedId,
        );
        if (selFence) {
          for (let i = 0; i < selFence.points.length; i++) {
            const v = selFence.points[i];
            if (Math.hypot(rawPt.x - v.x, rawPt.y - v.y) <= handleTol) {
              draggingFenceVertexRef.current = { fenceId: selFence.id, vertexIdx: i };
              return;
            }
          }
          for (let i = 0; i < selFence.points.length - 1; i++) {
            const a = selFence.points[i];
            const b = selFence.points[i + 1];
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            if (Math.hypot(rawPt.x - mx, rawPt.y - my) <= handleTol) {
              const nextPts = [...selFence.points];
              const inserted = store.snapToGrid
                ? { x: Math.round(mx), y: Math.round(my) }
                : { x: mx, y: my };
              nextPts.splice(i + 1, 0, inserted);
              store.updateFence(selFence.id, nextPts);
              draggingFenceVertexRef.current = { fenceId: selFence.id, vertexIdx: i + 1 };
              return;
            }
          }
        }

        const hit = hitTest(store.layout, rawPt, edgeTol);

        // Shift+Click toggles item in multi-selection
        if (e.shiftKey && hit && hit !== '__site_boundary__') {
          store.toggleSelectedId(hit);
          return;
        }

        // Empty space click -> start marquee box selection
        if (!hit) {
          store.setSelectedIds([]);
          marqueeRef.current = { start: rawPt, current: rawPt };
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
          const fn = store.layout.fences.find((f) => f.id === hit);
          if (st) draggingEntityRef.current = { id: hit, dx: rawPt.x - st.x, dy: rawPt.y - st.y };
          else if (gd) draggingEntityRef.current = { id: hit, dx: rawPt.x - gd.x, dy: rawPt.y - gd.y };
          else if (ad) draggingEntityRef.current = { id: hit, dx: rawPt.x - ad.x, dy: rawPt.y - ad.y };
          else if (gt) draggingEntityRef.current = { id: hit, dx: rawPt.x - gt.x, dy: rawPt.y - gt.y };
          else if (fn) {
            const handleTol = Math.max(1.4, 10 / viewRef.current.scale);
            const vIdx = fn.points.findIndex(
              (v) => Math.hypot(rawPt.x - v.x, rawPt.y - v.y) <= handleTol,
            );
            if (vIdx !== -1) {
              draggingFenceVertexRef.current = { fenceId: fn.id, vertexIdx: vIdx };
            } else {
              draggingWholeFenceRef.current = {
                fenceId: fn.id,
                startPt: rawPt,
                origPoints: fn.points.map((p) => ({ x: p.x, y: p.y })),
              };
            }
          }
        }
        break;
      }
      case 'delete': {
        // Delete individual fence edge first (AutoCAD Trim/Erase edge behavior!)
        const edgeHit = hitTestFenceEdge(store.layout, rawPt, edgeTol);
        if (edgeHit) {
          store.deleteFenceEdge(edgeHit.fenceId, edgeHit.edgeIndex);
          hoverEdgeRef.current = null;
          return;
        }
        const hit = hitTest(store.layout, rawPt, edgeTol);
        if (hit) store.deleteEntity(hit);
        break;
      }
      case 'land': {
        const draft = landDraftRef.current;
        const resolved = resolveDraftPoint(rawPt, draft, e.shiftKey);
        if (draft.length >= 3 && Math.hypot(resolved.x - draft[0].x, resolved.y - draft[0].y) <= 2.5) {
          commitActiveDraft(true);
          return;
        }
        draft.push(resolved);
        setDraftCount(draft.length);
        break;
      }
      case 'fence': {
        const draft = fenceDraftRef.current;
        const pt = resolveDraftPoint(rawPt, draft, e.shiftKey, fixedFenceLenRef.current);
        if (
          store.layout.site_boundary.length >= 3 &&
          !pointInPolygon(pt.x, pt.y, store.layout.site_boundary)
        ) {
          return;
        }
        const last = draft[draft.length - 1];
        if (last && segmentCrossesAnyFence(last, pt, store.layout, draft)) {
          return;
        }
        if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.2) {
          draft.push(pt);
          setDraftCount(draft.length);
        }
        break;
      }
      case 'stage_main':
      case 'stage_second':
      case 'stage_tent': {
        const kind =
          store.activeTool === 'stage_main'
            ? 'main'
            : store.activeTool === 'stage_second'
              ? 'second'
              : 'tent';
        const sw = kind === 'main' ? 16 : kind === 'second' ? 14 : 12;
        const sh = kind === 'main' ? 24 : kind === 'second' ? 18 : 12;
        const sx = Math.round(sitePt.x - sw / 2);
        const sy = Math.round(sitePt.y - sh / 2);
        if (!stageFitsInLand(sx, sy, sw, sh, 0, store.layout)) {
          return;
        }
        store.addStage({
          id: uid('stage'),
          name: kind === 'main' ? 'Main Stage' : kind === 'second' ? 'Second Stage' : 'DJ Tent',
          kind,
          x: sx,
          y: sy,
          width: sw,
          height: sh,
          capacity: kind === 'main' ? 1500 : kind === 'second' ? 900 : 500,
          popularity: kind === 'main' ? 1.0 : kind === 'second' ? 0.7 : 0.5,
          active: true,
        });
        store.setActiveTool('select');
        break;
      }
      case 'guard_throttle':
      case 'guard_redirect': {
        if (
          store.layout.site_boundary.length >= 3 &&
          !pointInPolygon(sitePt.x, sitePt.y, store.layout.site_boundary)
        ) {
          return;
        }
        const gmode = store.activeTool === 'guard_redirect' ? 'redirect' : 'throttle';
        store.addGuard({
          id: uid('guard'),
          name: gmode === 'redirect' ? 'Redirect Guard' : 'Throttle Guard',
          x: sitePt.x,
          y: sitePt.y,
          radius: 10,
          mode: gmode,
          redirect_angle: -1.2,
        });
        store.setActiveTool('select');
        break;
      }
      case 'ad_spot': {
        if (
          store.layout.site_boundary.length >= 3 &&
          !pointInPolygon(sitePt.x, sitePt.y, store.layout.site_boundary)
        ) {
          return;
        }
        store.addAdSpot({
          id: uid('ad'),
          name: 'Advertised Spot',
          x: sitePt.x,
          y: sitePt.y,
          radius: 18,
          pull_strength: 0.75,
          dwell_seconds: 9,
          active: true,
        });
        store.setActiveTool('select');
        break;
      }
      case 'gate_entrance':
      case 'gate_exit': {
        if (
          store.layout.site_boundary.length >= 3 &&
          !pointInPolygon(sitePt.x, sitePt.y, store.layout.site_boundary)
        ) {
          return;
        }
        const kind = store.activeTool === 'gate_entrance' ? 'entrance' : 'exit';
        store.addGate({
          id: uid('gate'),
          name: kind === 'entrance' ? 'Entrance Gate' : 'Exit Gate',
          kind,
          x: sitePt.x,
          y: sitePt.y,
          width: 10,
          spawn_rate: kind === 'entrance' ? 40 : 0,
        });
        store.setActiveTool('select');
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
    if (store.activeTool === 'fence') {
      pt = resolveDraftPoint(rawPt, fenceDraftRef.current, e.shiftKey, fixedFenceLenRef.current);
    } else if (store.activeTool === 'land') {
      pt = resolveDraftPoint(rawPt, landDraftRef.current, e.shiftKey, null);
    } else {
      pt = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
    }

    hoverWorldRef.current = pt;
    setCursorMeters(pt);

    if (store.mode === 'edit' && store.activeTool === 'delete') {
      const edgeTol = Math.max(1.4, 9 / viewRef.current.scale);
      hoverEdgeRef.current = hitTestFenceEdge(store.layout, rawPt, edgeTol);
    } else {
      hoverEdgeRef.current = null;
    }

    if (marqueeRef.current) {
      marqueeRef.current.current = rawPt;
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
          if (!stageFitsInLand(s.x + dx, s.y + dy, s.width, s.height, s.rotation ?? 0, store.layout)) {
            return;
          }
          s.x += dx;
          s.y += dy;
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

    const rotDrag = rotatingEntityRef.current;
    if (rotDrag) {
      const snapAngle = (ang: number) =>
        store.orthoMode || e.shiftKey ? Math.round(ang / (Math.PI / 12)) * (Math.PI / 12) : ang;

      if (rotDrag.kind === 'stage') {
        const s = store.layout.stages.find((x) => x.id === rotDrag.id);
        if (s) {
          const cx = s.x + s.width / 2;
          const cy = s.y + s.height / 2;
          const ang = snapAngle(Math.atan2(rawPt.y - cy, rawPt.x - cx) + Math.PI / 2);
          if (stageFitsInLand(s.x, s.y, s.width, s.height, ang, store.layout)) {
            store.updateStage(s.id, { rotation: ang });
          }
        }
      } else if (rotDrag.kind === 'gate') {
        const g = store.layout.gates.find((x) => x.id === rotDrag.id);
        if (g) {
          const ang = snapAngle(Math.atan2(rawPt.y - g.y, rawPt.x - g.x) + Math.PI / 2);
          store.updateGate(g.id, { rotation: ang });
        }
      } else if (rotDrag.kind === 'ad') {
        const a = store.layout.ad_spots.find((x) => x.id === rotDrag.id);
        if (a) {
          const ang = snapAngle(Math.atan2(rawPt.y - a.y, rawPt.x - a.x) + Math.PI / 2);
          store.updateAdSpot(a.id, { rotation: ang });
        }
      }
      return;
    }

    const sResize = resizingStageRef.current;
    if (sResize) {
      const snapped = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
      const minSize = 4;
      let nx = sResize.origX;
      let ny = sResize.origY;
      let nw = sResize.origW;
      let nh = sResize.origH;
      const right = sResize.origX + sResize.origW;
      const bottom = sResize.origY + sResize.origH;

      if (sResize.corner === 'se') {
        nw = Math.max(minSize, snapped.x - sResize.origX);
        nh = Math.max(minSize, snapped.y - sResize.origY);
      } else if (sResize.corner === 'ne') {
        nw = Math.max(minSize, snapped.x - sResize.origX);
        ny = Math.min(bottom - minSize, snapped.y);
        nh = bottom - ny;
      } else if (sResize.corner === 'sw') {
        nx = Math.min(right - minSize, snapped.x);
        nw = right - nx;
        nh = Math.max(minSize, snapped.y - sResize.origY);
      } else if (sResize.corner === 'nw') {
        nx = Math.min(right - minSize, snapped.x);
        ny = Math.min(bottom - minSize, snapped.y);
        nw = right - nx;
        nh = bottom - ny;
      }
      const existing = store.layout.stages.find((x) => x.id === sResize.id);
      const rx = Math.round(nx);
      const ry = Math.round(ny);
      const rw = Math.round(nw);
      const rh = Math.round(nh);
      if (stageFitsInLand(rx, ry, rw, rh, existing?.rotation ?? 0, store.layout)) {
        store.updateStage(sResize.id, { x: rx, y: ry, width: rw, height: rh });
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

    const lDrag = draggingLandVertexRef.current;
    if (lDrag !== null) {
      const poly = store.layout.site_boundary;
      if (poly[lDrag]) {
        let snapped = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
        if (store.orthoMode || e.shiftKey) {
          const anchor = poly[(lDrag - 1 + poly.length) % poly.length];
          snapped = applyOrtho(anchor, snapped);
        }
        store.updateSiteBoundary(
          poly.map((p, idx) => (idx === lDrag ? snapped : p)),
          false,
        );
      }
      return;
    }

    const vDrag = draggingFenceVertexRef.current;
    if (vDrag) {
      const fence = store.layout.fences.find((f) => f.id === vDrag.fenceId);
      if (fence && fence.points[vDrag.vertexIdx]) {
        let snapped = clientToWorld(e.clientX, e.clientY, { snap: true, clampSite: false });
        if ((store.orthoMode || e.shiftKey) && fence.points.length >= 2) {
          const anchorIdx = vDrag.vertexIdx > 0 ? vDrag.vertexIdx - 1 : 1;
          snapped = applyOrtho(fence.points[anchorIdx], snapped);
        }
        snapped = clampPointToLand(snapped, store.layout);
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
        if (stageFitsInLand(nx, ny, stageMatch.width, stageMatch.height, stageMatch.rotation ?? 0, store.layout)) {
          store.updateStage(drag.id, { x: nx, y: ny });
        }
      } else if (store.layout.guards.some((g) => g.id === drag.id)) {
        const p = clampPointToLand({ x: nx, y: ny }, store.layout);
        store.updateGuard(drag.id, { x: p.x, y: p.y });
      } else if (store.layout.ad_spots.some((a) => a.id === drag.id)) {
        const p = clampPointToLand({ x: nx, y: ny }, store.layout);
        store.updateAdSpot(drag.id, { x: p.x, y: p.y });
      } else if (store.layout.gates.some((g) => g.id === drag.id)) {
        const p = clampPointToLand({ x: nx, y: ny }, store.layout);
        store.updateGate(drag.id, { x: p.x, y: p.y });
      }
    }
  };

  const handleMouseUp = () => {
    if (marqueeRef.current) {
      const { start, current } = marqueeRef.current;
      marqueeRef.current = null;
      const minX = Math.min(start.x, current.x);
      const maxX = Math.max(start.x, current.x);
      const minY = Math.min(start.y, current.y);
      const maxY = Math.max(start.y, current.y);
      if (maxX - minX > 0.5 || maxY - minY > 0.5) {
        const { layout, setSelectedIds } = useFestivalStore.getState();
        const hits: string[] = [];
        for (const s of layout.stages) {
          if (s.x + s.width >= minX && s.x <= maxX && s.y + s.height >= minY && s.y <= maxY) {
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
        for (const f of layout.fences) {
          if (f.points.some((p) => p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY)) {
            hits.push(f.id);
          }
        }
        setSelectedIds(hits);
      }
    }

    isPanningRef.current = false;
    draggingEntityRef.current = null;
    resizingStageRef.current = null;
    resizingRadiusRef.current = null;
    rotatingEntityRef.current = null;
    aimingGuardRef.current = null;
    resizingGateRef.current = null;
    draggingGroupRef.current = null;
    draggingFenceVertexRef.current = null;
    draggingLandVertexRef.current = null;
    draggingWholeFenceRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const prevScale = viewRef.current.scale;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const nextScale = Math.max(1.5, Math.min(40, prevScale * factor));
    const ratio = nextScale / prevScale;

    viewRef.current.offsetX = mx - (mx - viewRef.current.offsetX) * ratio;
    viewRef.current.offsetY = my - (my - viewRef.current.offsetY) * ratio;
    viewRef.current.scale = nextScale;
  };

  return (
    <div ref={containerRef} className="relative flex-1 overflow-hidden bg-[#18181a]">
      <canvas
        ref={canvasRef}
        onMouseDown={handleMouseDown}
        onDoubleClick={handleDoubleClick}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          handleMouseUp();
          hoverScreenRef.current = null;
        }}
        onWheel={handleWheel}
        onContextMenu={(e) => e.preventDefault()}
        className="w-full h-full block cursor-crosshair"
      />

      {/* Fence Tool Fixed-Length & Active Drawing CAD Bar */}
      {(activeTool === 'fence' || draftCount > 0) && (
        <div className="absolute top-2.5 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-1 rounded-sm bg-[#252526]/95 border border-[#4a4a4d] text-[11px] font-mono text-[#e0e0e0] shadow-lg">
          {activeTool === 'fence' && (
            <div className="flex items-center gap-1.5 pr-2 border-r border-[#3e3e40]">
              <span className="text-[#9e9e9e]">LEN:</span>
              <input
                type="number"
                min={1}
                max={200}
                placeholder="Free"
                value={fixedFenceLen}
                onChange={(e) => updateFixedFenceLen(e.target.value)}
                className="w-14 px-1.5 py-0.5 rounded-sm bg-[#1e1e1e] border border-[#3e3e40] text-white text-[11px] font-mono focus:outline-none focus:border-[#777777]"
              />
              <span className="text-[#888888]">m</span>
              <div className="flex items-center gap-0.5 ml-1">
                {['', '5', '10', '15', '20'].map((preset) => (
                  <button
                    key={preset || 'free'}
                    onClick={() => updateFixedFenceLen(preset)}
                    className={`px-1.5 py-0.5 rounded-sm text-[10px] ${
                      fixedFenceLen === preset
                        ? 'bg-[#e5e5e5] text-[#1e1e1e] font-semibold'
                        : 'bg-[#1e1e1e] text-[#a0a0a0] hover:text-white'
                    }`}
                  >
                    {preset ? `${preset}m` : 'Free'}
                  </button>
                ))}
              </div>
            </div>
          )}

          {draftCount > 0 ? (
            <>
              <span>
                {activeTool === 'land' ? 'LAND' : 'FENCE'} ({draftCount} pts) · Right-click / Enter to finish
              </span>
              <button
                onClick={() => commitActiveDraft(false)}
                className="px-2 py-0.5 rounded-sm bg-[#e5e5e5] hover:bg-white text-[#1e1e1e] font-sans font-semibold text-[10px]"
              >
                Done
              </button>
              <button
                onClick={() => {
                  fenceDraftRef.current = [];
                  landDraftRef.current = [];
                  setDraftCount(0);
                }}
                className="px-1.5 py-0.5 rounded-sm bg-[#333336] hover:bg-[#444448] text-[#cccccc] font-sans text-[10px]"
              >
                Cancel
              </button>
            </>
          ) : (
            <span className="text-[#a0a0a0]">Click inside land to start fence</span>
          )}
        </div>
      )}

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
}
