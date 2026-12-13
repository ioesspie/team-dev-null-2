import { useEffect, useRef, useState } from 'react';
import { getLandPolys, stagePolygon } from '@sim/utils/geometry';
import {
  AlertTriangle,
  Crosshair,
  Maximize2,
  Minus,
  Plus,
  Route,
  X,
} from 'lucide-react';
import {
  CELL_AREA_M2,
  CELL_M,
  GRID_H,
  GRID_W,
  RISK_COLORS,
  VENUE_HEIGHT_M,
  VENUE_WIDTH_M,
  classifyRisk,
} from '../constants';
import { useLiveStore } from '../state/useLiveStore';
import type { CameraView, CellCoord } from '../types/live';
import {
  adIndexToFill,
  renderHeatmapToOffscreen,
  renderNoCoverageMaskToOffscreen,
  sampleSpotHeatmapDensity,
} from './heatmapRenderer';

interface HoverInfo {
  cell: CellCoord;
  covered: boolean;
  density: number;
  blocked: boolean;
  zoneId: string | null;
  zoneName: string | null;
}

/** Trace a gently smoothed polyline through grid-cell centers so ambulance routes look fluid. */
function traceSmoothPath(
  ctx: CanvasRenderingContext2D,
  path: CellCoord[],
  cToX: (cx: number) => number,
  cToY: (cy: number) => number,
) {
  if (path.length < 2) return;
  // Subsample every 2nd point (keeping endpoints) to smooth 8-direction grid steps
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < path.length; i++) {
    if (i === 0 || i === path.length - 1 || i % 2 === 0) {
      pts.push({ x: cToX(path[i].x + 0.5), y: cToY(path[i].y + 0.5) });
    }
  }
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) * 0.5;
    const midY = (pts[i].y + pts[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last.x, last.y);
}

export function LiveMapCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const heatmapOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const maskOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<CameraView>({ offsetX: 40, offsetY: 28, scale: 2.2 });
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, origOffsetX: 0, origOffsetY: 0 });
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const initializedViewRef = useRef(false);

  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [bannerDismissedTick, setBannerDismissedTick] = useState<number | null>(null);

  const venue = useLiveStore((s) => s.venue);
  const navGrid = useLiveStore((s) => s.navGrid);
  const coverageMask = useLiveStore((s) => s.coverageMask);
  const currentTick = useLiveStore((s) => s.currentTick);
  const layers = useLiveStore((s) => s.layers);
  const heatmapOpacity = useLiveStore((s) => s.heatmapOpacity);
  const activeTool = useLiveStore((s) => s.activeTool);
  const selectedZoneId = useLiveStore((s) => s.selectedZoneId);
  const selectedAlternativeGateId = useLiveStore((s) => s.selectedAlternativeGateId);
  const inspectorTab = useLiveStore((s) => s.inspectorTab);
  const adValueRows = useLiveStore((s) => s.adValueRows);
  const zoneTelemetry = useLiveStore((s) => s.zoneTelemetry);
  const dispatch = useLiveStore((s) => s.dispatch);
  const isAdsMapMode = inspectorTab === 'ads';
  const cameraFocus = useLiveStore((s) => s.cameraFocus);
  const fitViewNonce = useLiveStore((s) => s.fitViewNonce);
  const zoomCommand = useLiveStore((s) => s.zoomCommand);
  const placeIncident = useLiveStore((s) => s.placeIncident);
  const setSelectedZoneId = useLiveStore((s) => s.setSelectedZoneId);
  const setLastCameraView = useLiveStore((s) => s.setLastCameraView);
  const triggerFitView = useLiveStore((s) => s.triggerFitView);
  const triggerZoom = useLiveStore((s) => s.triggerZoom);

  // Re-render offscreen heatmap canvas ONCE per tick (never on every RAF!)
  useEffect(() => {
    if (!currentTick) return;
    if (!heatmapOffscreenRef.current) {
      heatmapOffscreenRef.current = document.createElement('canvas');
    }
    renderHeatmapToOffscreen(heatmapOffscreenRef.current, currentTick.grid, coverageMask);
  }, [currentTick, coverageMask]);

  // Re-render offscreen no-coverage mask when venue/cameras change
  useEffect(() => {
    if (!maskOffscreenRef.current) {
      maskOffscreenRef.current = document.createElement('canvas');
    }
    renderNoCoverageMaskToOffscreen(maskOffscreenRef.current, coverageMask);
  }, [coverageMask]);

  const computeFitView = (): CameraView => {
    const el = containerRef.current;
    if (!el) return { offsetX: 30, offsetY: 20, scale: 2.0 };
    const rect = el.getBoundingClientRect();
    const pad = 36;
    const scaleX = (rect.width - pad * 2) / VENUE_WIDTH_M;
    const scaleY = (rect.height - pad * 2) / VENUE_HEIGHT_M;
    const scale = Math.max(0.6, Math.min(scaleX, scaleY));
    const offsetX = (rect.width - VENUE_WIDTH_M * scale) / 2;
    const offsetY = (rect.height - VENUE_HEIGHT_M * scale) / 2;
    return { offsetX, offsetY, scale };
  };

  // Fit-to-venue handler
  useEffect(() => {
    viewRef.current = computeFitView();
    initializedViewRef.current = true;
    setLastCameraView(viewRef.current);
  }, [fitViewNonce, venue.id, setLastCameraView]);

  // Smooth pan to clicked alert / zone
  useEffect(() => {
    if (!cameraFocus || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const targetScale = cameraFocus.scale ?? Math.max(viewRef.current.scale, 2.8);
    const wx = (cameraFocus.cell.x + 0.5) * CELL_M;
    const wy = (cameraFocus.cell.y + 0.5) * CELL_M;
    viewRef.current = {
      scale: targetScale,
      offsetX: rect.width / 2 - wx * targetScale,
      offsetY: rect.height / 2 - wy * targetScale,
    };
    setLastCameraView(viewRef.current);
  }, [cameraFocus, setLastCameraView]);

  // Keyboard / button zoom commands
  useEffect(() => {
    if (!zoomCommand || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const v = viewRef.current;
    const factor = zoomCommand.delta > 0 ? 1.22 : 1 / 1.22;
    const nextScale = Math.max(0.55, Math.min(14, v.scale * factor));
    const wx = (cx - v.offsetX) / v.scale;
    const wy = (cy - v.offsetY) / v.scale;
    viewRef.current = {
      scale: nextScale,
      offsetX: cx - wx * nextScale,
      offsetY: cy - wy * nextScale,
    };
    setLastCameraView(viewRef.current);
  }, [zoomCommand, setLastCameraView]);

  // Main 60 FPS Canvas 2D draw loop
  useEffect(() => {
    let rafId = 0;

    const draw = () => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w === 0 || h === 0) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }

      if (!initializedViewRef.current) {
        viewRef.current = computeFitView();
        initializedViewRef.current = true;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(draw);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const { offsetX, offsetY, scale } = viewRef.current;
      const mToX = (mx: number) => offsetX + mx * scale;
      const mToY = (my: number) => offsetY + my * scale;
      const cToX = (cx: number) => offsetX + cx * CELL_M * scale;
      const cToY = (cy: number) => offsetY + cy * CELL_M * scale;

      // 1. CAD Dark Background (#1e1e1e matching BlueprintCanvas)
      ctx.fillStyle = '#1a1a1d';
      ctx.fillRect(0, 0, w, h);

      // Subtle architectural metric grid (20m major lines)
      const majorStepM = 20;
      ctx.strokeStyle = 'rgba(255,255,255,0.035)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let mx = 0; mx <= VENUE_WIDTH_M; mx += majorStepM) {
        const sx = mToX(mx);
        ctx.moveTo(sx, mToY(0));
        ctx.lineTo(sx, mToY(VENUE_HEIGHT_M));
      }
      for (let my = 0; my <= VENUE_HEIGHT_M; my += majorStepM) {
        const sy = mToY(my);
        ctx.moveTo(mToX(0), sy);
        ctx.lineTo(mToX(VENUE_WIDTH_M), sy);
      }
      ctx.stroke();

      // Venue outer bounds frame
      ctx.strokeStyle = '#34343a';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(
        mToX(0),
        mToY(0),
        VENUE_WIDTH_M * scale,
        VENUE_HEIGHT_M * scale,
      );

      // 2. Site Boundary / Land Parcels (reusing @sim/utils/geometry getLandPolys)
      const lands = getLandPolys(venue.cadLayout);
      for (const land of lands) {
        ctx.beginPath();
        land.points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(mToX(pt.x), mToY(pt.y));
          else ctx.lineTo(mToX(pt.x), mToY(pt.y));
        });
        ctx.closePath();
        ctx.fillStyle = '#222226';
        ctx.fill();
        ctx.strokeStyle = '#4a4a52';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      // 3. Smooth Bilinear Density Heatmap (full opacity in Live Ops, subtle underlay in Ads mode)
      if (layers.heatmap && heatmapOffscreenRef.current) {
        ctx.save();
        ctx.globalAlpha = isAdsMapMode ? heatmapOpacity * 0.32 : heatmapOpacity;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(
          heatmapOffscreenRef.current,
          mToX(0),
          mToY(0),
          VENUE_WIDTH_M * scale,
          VENUE_HEIGHT_M * scale,
        );
        ctx.restore();
      }

      // 4. Optional 2m × 2m Density Grid Overlay
      if (!isAdsMapMode && layers.densityGrid) {
        const cellPx = CELL_M * scale;
        if (cellPx >= 3) {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
          ctx.lineWidth = 0.5;
          ctx.beginPath();
          for (let c = 0; c <= GRID_W; c++) {
            const sx = cToX(c);
            ctx.moveTo(sx, cToY(0));
            ctx.lineTo(sx, cToY(GRID_H));
          }
          for (let r = 0; r <= GRID_H; r++) {
            const sy = cToY(r);
            ctx.moveTo(cToX(0), sy);
            ctx.lineTo(cToX(GRID_W), sy);
          }
          ctx.stroke();
        }
      }

      // 5. Camera Coverage Mask (NO-DATA subtle hatching + camera bbox outlines)
      if (!isAdsMapMode && layers.cameraCoverage && maskOffscreenRef.current) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          maskOffscreenRef.current,
          mToX(0),
          mToY(0),
          VENUE_WIDTH_M * scale,
          VENUE_HEIGHT_M * scale,
        );
        ctx.restore();

        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 1;
        for (const cam of venue.cameras) {
          const [x0, y0, x1, y1] = cam.bbox;
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
          ctx.strokeRect(cToX(x0), cToY(y0), (x1 - x0) * CELL_M * scale, (y1 - y0) * CELL_M * scale);
          if (scale >= 1.2) {
            ctx.fillStyle = 'rgba(148, 163, 184, 0.65)';
            ctx.font = '600 9px ui-monospace, SFMono-Regular, monospace';
            ctx.fillText(cam.id.toUpperCase(), cToX(x0) + 4, cToY(y0) + 11);
          }
        }
        ctx.restore();
      }

      // 6. Zone Polygons (Density Mode OR Business & Ads Valuation Map Mode)
      if (isAdsMapMode || layers.zones) {
        const telById = new Map(zoneTelemetry.map((z) => [z.zoneId, z]));
        const adById = new Map(adValueRows.map((r) => [r.zoneId, r]));
        const maxAdIdx = Math.max(0.01, ...adValueRows.map((r) => r.relativeAdIndex));

        for (const zone of venue.zones) {
          const tel = telById.get(zone.id);
          const adRow = adById.get(zone.id);
          const isSelected = selectedZoneId === zone.id;

          ctx.beginPath();
          zone.polygon.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(cToX(pt.x), cToY(pt.y));
            else ctx.lineTo(cToX(pt.x), cToY(pt.y));
          });
          ctx.closePath();

          if (isAdsMapMode && adRow) {
            const adStyle = adIndexToFill(adRow.relativeAdIndex, maxAdIdx);
            ctx.save();
            ctx.fillStyle = adStyle.fill;
            ctx.fill();
            ctx.strokeStyle = isSelected ? '#ffffff' : adStyle.stroke;
            ctx.lineWidth = isSelected ? 2.4 : 1.5;
            if (!isSelected) ctx.setLineDash([5, 3]);
            ctx.stroke();
            ctx.restore();

            if (scale >= 1.0) {
              const lx = cToX(zone.labelPos.x);
              const ly = cToY(zone.labelPos.y);
              const title = zone.shortName.toUpperCase();
              const priceLine = `${adRow.relativeAdIndex.toFixed(2)}× · €${adRow.estimatedEur.toLocaleString()}`;
              ctx.font = '700 10px ui-monospace, SFMono-Regular, monospace';
              const w1 = ctx.measureText(title).width;
              ctx.font = '700 10px ui-monospace, SFMono-Regular, monospace';
              const w2 = ctx.measureText(priceLine).width;
              const boxW = Math.max(w1, w2) + 14;
              const boxH = 30;

              ctx.fillStyle = 'rgba(14, 14, 18, 0.86)';
              ctx.fillRect(lx - boxW / 2, ly - boxH / 2, boxW, boxH);
              ctx.strokeStyle = isSelected ? '#ffffff' : adStyle.stroke;
              ctx.lineWidth = 1;
              ctx.strokeRect(lx - boxW / 2, ly - boxH / 2, boxW, boxH);

              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillStyle = '#f4f4f5';
              ctx.font = '600 9.5px ui-monospace, SFMono-Regular, monospace';
              ctx.fillText(title, lx, ly - 6);
              ctx.fillStyle = adStyle.badgeText;
              ctx.font = '700 10px ui-monospace, SFMono-Regular, monospace';
              ctx.fillText(priceLine, lx, ly + 7);
              ctx.textAlign = 'start';
              ctx.textBaseline = 'alphabetic';
            }
          } else {
            const riskColor = tel ? RISK_COLORS[tel.riskLevel].hex : '#64748b';
            if (isSelected) {
              ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
              ctx.fill();
            }
            ctx.strokeStyle = isSelected ? '#38bdf8' : `${riskColor}88`;
            ctx.lineWidth = isSelected ? 2 : 1;
            ctx.stroke();

            if (scale >= 1.1) {
              const lx = cToX(zone.labelPos.x);
              const ly = cToY(zone.labelPos.y);
              ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              const label = tel
                ? `${zone.shortName} · ${tel.peakDensity.toFixed(1)}`
                : zone.shortName;
              const tw = ctx.measureText(label).width + 8;
              ctx.fillStyle = 'rgba(18, 18, 22, 0.72)';
              ctx.fillRect(lx - tw / 2, ly - 8, tw, 16);
              ctx.fillStyle = isSelected ? '#7dd3fc' : '#e5e5e5';
              ctx.fillText(label, lx, ly);
              ctx.textAlign = 'start';
              ctx.textBaseline = 'alphabetic';
            }
          }
        }
      }

      // 7. Emergency Corridors (C1, C2, C3 — Live Ops mode only)
      if (!isAdsMapMode && layers.corridors) {
        const telById = new Map(zoneTelemetry.map((z) => [z.zoneId, z]));
        for (const corr of venue.corridors) {
          const zTel = telById.get(corr.zoneId);
          const isBlocked = (zTel?.peakDensity ?? 0) >= 5.0;
          ctx.save();
          ctx.beginPath();
          corr.polyline.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(cToX(pt.x), cToY(pt.y));
            else ctx.lineTo(cToX(pt.x), cToY(pt.y));
          });
          ctx.strokeStyle = isBlocked
            ? 'rgba(239, 68, 68, 0.75)'
            : 'rgba(45, 212, 191, 0.45)';
          ctx.lineWidth = Math.max(3, 2.2 * scale);
          ctx.setLineDash([8, 6]);
          ctx.stroke();
          ctx.restore();

          // Corridor pill badge at midpoint
          const mid = corr.polyline[Math.floor(corr.polyline.length / 2)];
          if (mid) {
            const mx = cToX(mid.x);
            const my = cToY(mid.y);
            ctx.fillStyle = isBlocked ? '#7f1d1d' : '#134e4a';
            ctx.strokeStyle = isBlocked ? '#ef4444' : '#2dd4bf';
            ctx.lineWidth = 1;
            ctx.fillRect(mx - 14, my - 9, 28, 16);
            ctx.strokeRect(mx - 14, my - 9, 28, 16);
            ctx.fillStyle = '#ffffff';
            ctx.font = '700 9px ui-monospace, SFMono-Regular, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(corr.id, mx, my - 1);
            ctx.textAlign = 'start';
            ctx.textBaseline = 'alphabetic';
          }
        }
      }

      // 8. Directional Flow Arrows (sampled gradient of density field — Live Ops only)
      if (!isAdsMapMode && layers.flowArrows && currentTick) {
        const grid = currentTick.grid;
        const step = 12;
        ctx.save();
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
        ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
        ctx.lineWidth = 1.1;

        for (let y = 10; y < GRID_H - 10; y += step) {
          for (let x = 10; x < GRID_W - 10; x += step) {
            const idx = y * GRID_W + x;
            if (coverageMask[idx] === 0 || navGrid.blocked[idx] === 1) continue;
            const d = grid[idx] / CELL_AREA_M2;
            if (d < 1.1) continue;

            const gx = (grid[idx + 2] - grid[idx - 2]) / CELL_AREA_M2;
            const gy = (grid[idx + 2 * GRID_W] - grid[idx - 2 * GRID_W]) / CELL_AREA_M2;
            const mag = Math.hypot(gx, gy);
            if (mag < 0.12) continue;

            // Arrow points toward higher concentration (inflow)
            const ux = gx / mag;
            const uy = gy / mag;
            const len = Math.min(14, 5 + d * 1.8);
            const sx = cToX(x + 0.5);
            const sy = cToY(y + 0.5);
            const ex = sx + ux * len;
            const ey = sy + uy * len;

            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(ex, ey);
            ctx.stroke();

            // Arrowhead
            const head = 3.5;
            const ang = Math.atan2(uy, ux);
            ctx.beginPath();
            ctx.moveTo(ex, ey);
            ctx.lineTo(ex - head * Math.cos(ang - 0.55), ey - head * Math.sin(ang - 0.55));
            ctx.lineTo(ex - head * Math.cos(ang + 0.55), ey - head * Math.sin(ang + 0.55));
            ctx.closePath();
            ctx.fill();
          }
        }
        ctx.restore();
      }

      // 8b. Builder Colored Zones (exact color + opacity from Builder JSON)
      for (const z of venue.cadLayout.zones ?? []) {
        if (!z.points || z.points.length < 3) continue;
        ctx.save();
        ctx.beginPath();
        z.points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(mToX(pt.x), mToY(pt.y));
          else ctx.lineTo(mToX(pt.x), mToY(pt.y));
        });
        ctx.closePath();
        ctx.globalAlpha = typeof z.opacity === 'number' ? Math.max(0.08, Math.min(0.45, z.opacity)) : 0.2;
        ctx.fillStyle = z.color || '#38bdf8';
        ctx.fill();
        ctx.globalAlpha = 0.7;
        ctx.strokeStyle = z.color || '#38bdf8';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.restore();
      }

      // 8c. Builder Roads (asphalt ribbon + dashed centerline)
      for (const road of venue.cadLayout.roads ?? []) {
        if (!road.points || road.points.length < 2) continue;
        const pxPerM = Math.max(0.5, Math.abs(mToX(1) - mToX(0)));
        const roadWidthPx = Math.max(4, (road.width || 6) * pxPerM);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        road.points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(mToX(pt.x), mToY(pt.y));
          else ctx.lineTo(mToX(pt.x), mToY(pt.y));
        });
        ctx.strokeStyle = 'rgba(56, 58, 66, 0.78)';
        ctx.lineWidth = roadWidthPx;
        ctx.stroke();

        ctx.strokeStyle = 'rgba(212, 212, 216, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([6, 6]);
        ctx.stroke();
        ctx.restore();
      }

      // 9. CAD Venue Features: Stages (reusing @sim/utils/geometry stagePolygon)
      for (const stage of venue.cadLayout.stages) {
        const poly = stagePolygon(
          stage.x,
          stage.y,
          stage.width,
          stage.height,
          stage.rotation ?? 0,
          stage.custom_points,
        );
        ctx.beginPath();
        poly.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(mToX(pt.x), mToY(pt.y));
          else ctx.lineTo(mToX(pt.x), mToY(pt.y));
        });
        ctx.closePath();
        ctx.fillStyle =
          stage.kind === 'vip'
            ? '#332916'
            : stage.kind === 'main'
              ? '#2c2c34'
              : '#25252b';
        ctx.fill();
        ctx.strokeStyle =
          stage.kind === 'vip'
            ? '#f59e0b'
            : stage.kind === 'main'
              ? '#e5e5e5'
              : '#9a9aa6';
        ctx.lineWidth = stage.kind === 'main' ? 1.8 : 1.2;
        ctx.stroke();

        const cx = mToX(stage.x + stage.width / 2);
        const cy = mToY(stage.y + stage.height / 2);
        ctx.fillStyle = '#f4f4f5';
        ctx.font = '600 9.5px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(stage.name, cx, cy);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
      }

      // Physical Barrier Fences & Queue Lanes
      for (const fence of venue.cadLayout.fences) {
        if (fence.points.length < 2) continue;
        ctx.save();
        ctx.beginPath();
        fence.points.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(mToX(pt.x), mToY(pt.y));
          else ctx.lineTo(mToX(pt.x), mToY(pt.y));
        });
        const isQueue = fence.kind === 'queue' || fence.kind === 'vip_queue';
        ctx.strokeStyle =
          fence.vip || fence.kind === 'vip_queue'
            ? '#f59e0b'
            : isQueue
              ? '#38bdf8'
              : '#d4d4d8';
        ctx.lineWidth = isQueue ? 1.8 : 2.2;
        if (isQueue) ctx.setLineDash([5, 3]);
        ctx.stroke();
        ctx.restore();
      }

      // Attractions / Ad Spots (colored by live heatmap importance in Ads mode!)
      const adSpotsList = venue.cadLayout.ad_spots ?? [];
      const adSpotScores =
        isAdsMapMode && currentTick
          ? adSpotsList.map((ad) =>
              sampleSpotHeatmapDensity(
                currentTick.grid,
                coverageMask,
                ad.x,
                ad.y,
                ad.radius || 6,
              ),
            )
          : [];
      const maxSpotScore = Math.max(
        0.01,
        ...adSpotScores,
        (currentTick?.summary?.peakDensity ?? 0) * 0.65,
      );

      for (let i = 0; i < adSpotsList.length; i++) {
        const ad = adSpotsList[i];
        const ax = mToX(ad.x);
        const ay = mToY(ad.y);
        const rPx = Math.max(7, (ad.radius || 4) * Math.max(0.5, Math.abs(mToX(1) - mToX(0))));

        if (isAdsMapMode) {
          const score = adSpotScores[i] ?? 0;
          const tier = adIndexToFill(score, maxSpotScore);
          ctx.save();
          ctx.beginPath();
          ctx.arc(ax, ay, rPx, 0, Math.PI * 2);
          ctx.fillStyle = tier.fill;
          ctx.fill();
          ctx.strokeStyle = tier.stroke;
          ctx.lineWidth = 2.2;
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.font = '700 9px ui-monospace, SFMono-Regular, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ad.name, ax, ay - 5);
          ctx.fillStyle = tier.badgeText;
          ctx.font = '700 8px ui-monospace, SFMono-Regular, monospace';
          ctx.fillText(tier.tierLabel, ax, ay + 6);
          ctx.restore();
        } else {
          const kindColor =
            ad.color ||
            (ad.kind === 'food'
              ? '#fb923c'
              : ad.kind === 'ferris'
                ? '#c084fc'
                : ad.kind === 'arcade'
                  ? '#38bdf8'
                  : ad.kind === 'chill'
                    ? '#34d399'
                    : '#facc15');
          ctx.save();
          ctx.beginPath();
          ctx.arc(ax, ay, rPx, 0, Math.PI * 2);
          ctx.fillStyle = `${kindColor}28`;
          ctx.fill();
          ctx.strokeStyle = kindColor;
          ctx.lineWidth = 1.4;
          ctx.stroke();

          ctx.fillStyle = '#f4f4f5';
          ctx.font = '600 8.5px ui-monospace, SFMono-Regular, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(ad.name, ax, ay);
          ctx.restore();
        }
      }

      // All Builder Gates (entrances, VIP, exits, queues, spawns, parking)
      for (const gate of venue.cadLayout.gates ?? []) {
        const gx = mToX(gate.x);
        const gy = mToY(gate.y);
        const halfW = Math.max(6, ((gate.width || 6) * Math.max(0.5, Math.abs(mToX(1) - mToX(0)))) / 2);
        const rot = gate.rotation ?? 0;
        const gateColor =
          gate.kind === 'exit'
            ? '#fb7185'
            : gate.kind === 'vip_entrance'
              ? '#f59e0b'
              : gate.kind === 'parking'
                ? '#60a5fa'
                : gate.kind === 'spawn'
                  ? '#a78bfa'
                  : gate.kind === 'queue'
                    ? '#22d3ee'
                    : '#34d399';

        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(rot);
        ctx.strokeStyle = gateColor;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-halfW, 0);
        ctx.lineTo(halfW, 0);
        ctx.stroke();
        ctx.restore();

        ctx.save();
        ctx.fillStyle = gateColor;
        ctx.font = '600 8.5px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(gate.name, gx, gy - 6);
        ctx.restore();
      }

      // Guards & Patrol Routes
      for (const guard of venue.cadLayout.guards ?? []) {
        const isMedic =
          String(guard.role ?? '').toLowerCase().includes('medic') ||
          String(guard.mode ?? '').toLowerCase().includes('medic');
        if (guard.patrol_route && guard.patrol_route.length >= 2) {
          ctx.save();
          ctx.beginPath();
          guard.patrol_route.forEach((pt, idx) => {
            if (idx === 0) ctx.moveTo(mToX(pt.x), mToY(pt.y));
            else ctx.lineTo(mToX(pt.x), mToY(pt.y));
          });
          ctx.strokeStyle = isMedic ? 'rgba(239, 68, 68, 0.5)' : 'rgba(56, 189, 248, 0.45)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.restore();
        }
        if (!isMedic) {
          const gx = mToX(guard.x);
          const gy = mToY(guard.y);
          ctx.save();
          ctx.beginPath();
          ctx.arc(gx, gy, 5, 0, Math.PI * 2);
          ctx.fillStyle = '#0ea5e9';
          ctx.fill();
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.restore();
        }
      }

      // Medical Posts (+)
      for (const post of venue.medicalPosts) {
        const px = cToX(post.cell.x + 0.5);
        const py = cToY(post.cell.y + 0.5);
        ctx.fillStyle = '#0f172a';
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(px - 4.5, py - 1.5, 9, 3);
        ctx.fillRect(px - 1.5, py - 4.5, 3, 9);
      }

      // Ambulance Entry Gates
      const primaryGateId = dispatch?.primary?.gateId;
      for (const gate of venue.ambulanceGates) {
        const gx = cToX(gate.cell.x + 0.5);
        const gy = cToY(gate.cell.y + 0.5);
        const isPrimary = gate.id === primaryGateId;
        ctx.fillStyle = isPrimary ? '#10b981' : '#1e293b';
        ctx.strokeStyle = isPrimary ? '#6ee7b7' : '#38bdf8';
        ctx.lineWidth = isPrimary ? 2.2 : 1.5;
        ctx.beginPath();
        ctx.arc(gx, gy, isPrimary ? 8 : 6.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isPrimary ? '#ecfdf5' : '#cbd5e1';
        ctx.font = '600 9.5px ui-monospace, SFMono-Regular, monospace';
        const alignRight = gate.cell.x > GRID_W * 0.75;
        ctx.textAlign = alignRight ? 'right' : 'left';
        ctx.fillText(gate.name, gx + (alignRight ? -11 : 11), gy + 3);
        ctx.textAlign = 'start';
      }

      // 10. Emergency Routes (Live Ops mode only — supports clicking alternative routes to preview)
      if (!isAdsMapMode && dispatch) {
        const displayedRoute =
          (selectedAlternativeGateId
            ? dispatch.alternatives.find((a) => a.gateId === selectedAlternativeGateId)
            : null) ?? dispatch.primary;

        // Previous rerouted path (dashed red ghost so operator sees what was replaced)
        if (!selectedAlternativeGateId && dispatch.lastReroute && dispatch.lastReroute.previousPath.length > 1) {
          ctx.save();
          traceSmoothPath(ctx, dispatch.lastReroute.previousPath, cToX, cToY);
          ctx.strokeStyle = 'rgba(239, 68, 68, 0.55)';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([5, 6]);
          ctx.stroke();
          ctx.restore();
        }

        // Secondary / non-displayed routes (subtle dashed slate-blue)
        for (const r of dispatch.allRoutes) {
          if (!r.reachable || r.path.length < 2) continue;
          if (displayedRoute && r.gateId === displayedRoute.gateId) continue;
          ctx.save();
          traceSmoothPath(ctx, r.path, cToX, cToY);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
          ctx.lineWidth = 1.8;
          ctx.setLineDash([6, 6]);
          ctx.stroke();
          ctx.restore();
        }

        // Active displayed route (smooth glowing emerald/cyan + animated flow dashes)
        if (displayedRoute && displayedRoute.reachable && displayedRoute.path.length > 1) {
          const path = displayedRoute.path;
          const isPreviewAlt = Boolean(selectedAlternativeGateId);
          ctx.save();
          traceSmoothPath(ctx, path, cToX, cToY);
          ctx.strokeStyle = isPreviewAlt ? 'rgba(56, 189, 248, 0.35)' : 'rgba(16, 185, 129, 0.36)';
          ctx.lineWidth = 8;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.stroke();

          ctx.strokeStyle = isPreviewAlt ? '#38bdf8' : '#10b981';
          ctx.lineWidth = 3.2;
          ctx.stroke();

          // Animated directional dash overlay
          ctx.strokeStyle = '#ecfdf5';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([6, 12]);
          ctx.lineDashOffset = -(performance.now() / 32) % 18;
          ctx.stroke();
          ctx.restore();

          // Mid-route callout pill
          const midPt = path[Math.floor(path.length / 2)];
          if (midPt) {
            const mx = cToX(midPt.x + 0.5);
            const my = cToY(midPt.y + 0.5) - 16;
            const prefix = isPreviewAlt ? 'ALT ' : '';
            const text = `${prefix}${displayedRoute.corridorHint} · ETA ${displayedRoute.etaSec}s · ${displayedRoute.distanceM}m`;
            ctx.font = '700 10px ui-monospace, SFMono-Regular, monospace';
            const tw = ctx.measureText(text).width + 14;
            ctx.fillStyle = isPreviewAlt ? '#0c4a6e' : '#064e3b';
            ctx.strokeStyle = isPreviewAlt ? '#38bdf8' : '#34d399';
            ctx.lineWidth = 1.2;
            ctx.fillRect(mx - tw / 2, my - 9, tw, 18);
            ctx.strokeRect(mx - tw / 2, my - 9, tw, 18);
            ctx.fillStyle = '#ecfdf5';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(text, mx, my);
            ctx.textAlign = 'start';
            ctx.textBaseline = 'alphabetic';
          }
        }

        // Pulsing Incident Beacon
        const ix = cToX(dispatch.incident.cell.x + 0.5);
        const iy = cToY(dispatch.incident.cell.y + 0.5);
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 220);
        ctx.beginPath();
        ctx.arc(ix, iy, 10 + pulse * 8, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(239, 68, 68, ${0.4 + pulse * 0.5})`;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(ix, iy, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ef4444';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(ix - 3.5, iy - 1, 7, 2);
        ctx.fillRect(ix - 1, iy - 3.5, 2, 7);
      }

      ctx.restore();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [
    venue,
    navGrid,
    coverageMask,
    currentTick,
    layers,
    heatmapOpacity,
    selectedZoneId,
    selectedAlternativeGateId,
    isAdsMapMode,
    adValueRows,
    zoneTelemetry,
    dispatch,
  ]);

  const screenToCell = (clientX: number, clientY: number): CellCoord | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const v = viewRef.current;
    const wx = (sx - v.offsetX) / v.scale;
    const wy = (sy - v.offsetY) / v.scale;
    const cx = Math.floor(wx / CELL_M);
    const cy = Math.floor(wy / CELL_M);
    if (cx < 0 || cx >= GRID_W || cy < 0 || cy >= GRID_H) return null;
    return { x: cx, y: cy };
  };

  // Trackpad pinch-to-zoom ONLY (ignore two-finger scroll/swipe up or down).
  // Uses native non-passive listeners so browser page zoom is prevented cleanly.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const applyZoomAt = (clientX: number, clientY: number, factor: number) => {
      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const v = viewRef.current;
      const nextScale = Math.max(0.55, Math.min(14, v.scale * factor));
      const wx = (sx - v.offsetX) / v.scale;
      const wy = (sy - v.offsetY) / v.scale;
      viewRef.current = {
        scale: nextScale,
        offsetX: sx - wx * nextScale,
        offsetY: sy - wy * nextScale,
      };
      setLastCameraView(viewRef.current);
    };

    const onWheel = (e: WheelEvent) => {
      // Browsers dispatch trackpad pinch gestures as wheel events with ctrlKey=true.
      // Plain two-finger vertical/horizontal swipes have ctrlKey=false and must not zoom.
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (e.deltaY === 0) return;
      const factor = Math.max(0.82, Math.min(1.22, Math.exp(-e.deltaY * 0.01)));
      applyZoomAt(e.clientX, e.clientY, factor);
    };

    // Safari macOS dispatches WebKit gesture events for trackpad pinch-to-zoom.
    type WebKitGestureEvent = UIEvent & {
      scale: number;
      clientX: number;
      clientY: number;
    };
    let lastGestureScale = 1;

    const onGestureStart = (e: Event) => {
      e.preventDefault();
      const ge = e as WebKitGestureEvent;
      lastGestureScale = ge.scale || 1;
    };

    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const ge = e as WebKitGestureEvent;
      if (!ge.scale || lastGestureScale <= 0) return;
      const factor = ge.scale / lastGestureScale;
      lastGestureScale = ge.scale;
      applyZoomAt(ge.clientX, ge.clientY, factor);
    };

    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      lastGestureScale = 1;
    };

    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('gesturestart', onGestureStart, { passive: false });
    canvas.addEventListener('gesturechange', onGestureChange, { passive: false });
    canvas.addEventListener('gestureend', onGestureEnd, { passive: false });

    return () => {
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('gesturestart', onGestureStart);
      canvas.removeEventListener('gesturechange', onGestureChange);
      canvas.removeEventListener('gestureend', onGestureEnd);
    };
  }, [setLastCameraView]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      origOffsetX: viewRef.current.offsetX,
      origOffsetY: viewRef.current.offsetY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 3) dragRef.current.moved = true;
      viewRef.current = {
        ...viewRef.current,
        offsetX: dragRef.current.origOffsetX + dx,
        offsetY: dragRef.current.origOffsetY + dy,
      };
    }

    const cell = screenToCell(e.clientX, e.clientY);
    if (!cell || !currentTick) {
      setHoverInfo(null);
      return;
    }
    const idx = cell.y * GRID_W + cell.x;
    const covered = coverageMask[idx] === 1;
    const density = covered ? currentTick.grid[idx] / CELL_AREA_M2 : 0;
    const blocked = navGrid.blocked[idx] === 1;
    const zIdx = useLiveStore
      .getState()
      .zoneIndices.find((zi) => zi.cellIndices.includes(idx));
    setHoverInfo({
      cell,
      covered,
      density,
      blocked,
      zoneId: zIdx?.zone.id ?? null,
      zoneName: zIdx?.zone.name ?? null,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (wasMoved) {
      setLastCameraView(viewRef.current);
      return;
    }

    const cell = screenToCell(e.clientX, e.clientY);
    if (!cell) return;

    if (activeTool === 'medic') {
      placeIncident(cell);
      return;
    }

    // Select zone under cursor
    const idx = cell.y * GRID_W + cell.x;
    const zIdx = useLiveStore
      .getState()
      .zoneIndices.find((zi) => zi.cellIndices.includes(idx));
    setSelectedZoneId(zIdx ? zIdx.zone.id : null);
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length !== 2) {
      pinchRef.current = null;
      return;
    }
    e.preventDefault();
    const t0 = e.touches[0];
    const t1 = e.touches[1];
    const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    const midX = (t0.clientX + t1.clientX) / 2;
    const midY = (t0.clientY + t1.clientY) / 2;
    if (pinchRef.current && pinchRef.current.dist > 10) {
      const rect = e.currentTarget.getBoundingClientRect();
      const sx = midX - rect.left;
      const sy = midY - rect.top;
      const v = viewRef.current;
      const factor = dist / pinchRef.current.dist;
      const nextScale = Math.max(0.55, Math.min(14, v.scale * factor));
      const wx = (sx - v.offsetX) / v.scale;
      const wy = (sy - v.offsetY) / v.scale;
      viewRef.current = {
        scale: nextScale,
        offsetX: sx - wx * nextScale,
        offsetY: sy - wy * nextScale,
      };
    }
    pinchRef.current = { dist, midX, midY };
  };

  const showRerouteBanner =
    dispatch?.lastReroute &&
    bannerDismissedTick !== dispatch.lastReroute.tick;

  return (
    <div
      ref={containerRef}
      className="relative flex-1 min-w-0 min-h-0 overflow-hidden bg-[#1a1a1d] select-none"
    >
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={() => {
          dragRef.current.active = false;
          setHoverInfo(null);
        }}
        onTouchMove={handleTouchMove}
        onTouchEnd={() => {
          if (pinchRef.current) {
            setLastCameraView(viewRef.current);
          }
          pinchRef.current = null;
        }}
        className={`w-full h-full block touch-none ${
          activeTool === 'medic' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {/* Medic Tool Active Hint */}
      {!isAdsMapMode && activeTool === 'medic' && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 px-3 py-1.5 rounded-md bg-red-950/90 border border-red-500/60 text-red-100 text-xs flex items-center gap-2 shadow-lg">
          <Crosshair className="w-3.5 h-3.5 text-red-400" />
          <span>
            <strong>Medic Tool (I)</strong> — Click any walkable cell to place or move the ambulance target
          </span>
          <span className="text-[10px] font-mono text-red-300/80">[Esc to exit]</span>
        </div>
      )}

      {/* Automatic Reroute Notification Banner */}
      {!isAdsMapMode && showRerouteBanner && dispatch?.lastReroute && (
        <div className="absolute top-3 left-3 right-3 max-w-2xl mx-auto z-20 rounded-md border border-amber-500/60 bg-[#1f1f22]/95 backdrop-blur-md px-3 py-2 shadow-2xl flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="mt-0.5 p-1 rounded-sm bg-amber-500/20 text-amber-300 shrink-0">
              <Route className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                <span>
                  AUTO-REROUTED: {dispatch.lastReroute.previousCorridor} →{' '}
                  {dispatch.lastReroute.newCorridor}
                </span>
                <span className="text-[10px] font-mono text-amber-400/90">
                  @ {dispatch.lastReroute.festivalTime}
                </span>
              </div>
              <p className="text-[11px] text-[#d4d4d4] mt-0.5 leading-snug">
                {dispatch.lastReroute.reason}
              </p>
              <div className="flex items-center gap-3 mt-1 text-[10px] font-mono text-[#9e9e9e]">
                <span className="text-red-400">
                  Old: {dispatch.lastReroute.previousGateName} ({dispatch.lastReroute.previousCorridor})
                </span>
                <span>→</span>
                <span className="text-emerald-400">
                  New: {dispatch.lastReroute.newGateName} ({dispatch.lastReroute.newCorridor})
                </span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setBannerDismissedTick(dispatch.lastReroute!.tick)}
            className="p-1 rounded-sm text-[#8a8a8e] hover:text-white hover:bg-[#303036]"
            title="Dismiss banner"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Bottom-Left Floating Legend (Crowd Density in Live Ops OR Ad Importance in Ads mode) */}
      {isAdsMapMode ? (
        <div className="absolute bottom-3 left-3 z-10 rounded-md border border-orange-500/40 bg-[#1a1a1f]/94 backdrop-blur-sm px-3 py-2 text-[10px] shadow-lg space-y-1.5">
          <div className="font-mono uppercase tracking-wider text-orange-200/90">
            Ad Importance (Heatmap)
          </div>
          <div className="flex items-center gap-3 font-mono">
            <span className="flex items-center gap-1 text-orange-300">
              <i className="w-2.5 h-2.5 rounded-xs bg-[#F97316] inline-block" />
              Premium
            </span>
            <span className="flex items-center gap-1 text-amber-300">
              <i className="w-2.5 h-2.5 rounded-xs bg-[#F59E0B] inline-block" />
              High
            </span>
            <span className="flex items-center gap-1 text-cyan-300">
              <i className="w-2.5 h-2.5 rounded-xs bg-[#06B6D4] inline-block" />
              Mid
            </span>
            <span className="flex items-center gap-1 text-emerald-300">
              <i className="w-2.5 h-2.5 rounded-xs bg-[#10B981] inline-block" />
              Low
            </span>
          </div>
        </div>
      ) : (
        <div className="absolute bottom-3 left-3 z-10 rounded-md border border-[#363638] bg-[#1f1f22]/92 backdrop-blur-sm px-2.5 py-2 text-[10px] shadow-lg space-y-1.5">
          <div className="font-mono uppercase tracking-wider text-[#9a9aa0]">
            Crowd Density (ppl/m²)
          </div>
          <div className="flex items-center gap-2.5 font-mono">
            <span className="flex items-center gap-1">
              <i className="w-2.5 h-2.5 rounded-xs bg-[#22c55e] inline-block" />
              &lt;2.0 Low
            </span>
            <span className="flex items-center gap-1">
              <i className="w-2.5 h-2.5 rounded-xs bg-[#eab308] inline-block" />
              2.0–3.5 Mod
            </span>
            <span className="flex items-center gap-1">
              <i className="w-2.5 h-2.5 rounded-xs bg-[#f97316] inline-block" />
              3.5–5.0 High
            </span>
            <span className="flex items-center gap-1 text-red-400">
              <i className="w-2.5 h-2.5 rounded-xs bg-[#ef4444] inline-block" />
              ≥5.0 Critical
            </span>
            <span className="flex items-center gap-1 text-[#94a3b8]">
              <i className="w-2.5 h-2.5 rounded-xs border border-[#64748b] bg-[#1e2430] inline-block" />
              No Cam
            </span>
          </div>
        </div>
      )}

      {/* Bottom-Right Zoom & Fit Controls + Cursor Telemetry */}
      <div className="absolute bottom-3 right-3 z-10 flex flex-col items-end gap-2">
        {hoverInfo && (
          <div className="rounded-sm border border-[#363638] bg-[#1f1f22]/92 px-2.5 py-1 text-[10px] font-mono text-[#d4d4d4] flex items-center gap-2.5 shadow">
            {hoverInfo.zoneName && (
              <span className="text-sky-300 truncate max-w-[160px]">{hoverInfo.zoneName}</span>
            )}
            {hoverInfo.blocked ? (
              <span className="text-zinc-400">BARRIER</span>
            ) : !hoverInfo.covered ? (
              <span className="text-slate-400 flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 text-slate-400" />
                NO COVERAGE
              </span>
            ) : (
              <span style={{ color: RISK_COLORS[classifyRisk(hoverInfo.density)].hex }}>
                {hoverInfo.density.toFixed(2)} ppl/m² ({RISK_COLORS[classifyRisk(hoverInfo.density)].label})
              </span>
            )}
          </div>
        )}

        <div className="flex items-center rounded-md border border-[#363638] bg-[#1f1f22]/92 p-0.5 shadow-lg">
          <button
            type="button"
            onClick={() => triggerZoom(-1)}
            title="Zoom Out (-)"
            className="p-1.5 rounded-sm text-[#b0b0b6] hover:text-white hover:bg-[#303036]"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => triggerZoom(1)}
            title="Zoom In (+)"
            className="p-1.5 rounded-sm text-[#b0b0b6] hover:text-white hover:bg-[#303036]"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
          <div className="w-px h-4 bg-[#363638] mx-0.5" />
          <button
            type="button"
            onClick={triggerFitView}
            title="Fit Venue (0)"
            className="p-1.5 rounded-sm text-[#b0b0b6] hover:text-white hover:bg-[#303036]"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
