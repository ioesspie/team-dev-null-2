import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import type {
  ActiveTool,
  AdZoneMetrics,
  AlertItem,
  DensityFrame,
  LayerVisibility,
  RouteResponse,
  Venue,
  ZoneMetrics,
} from '../types/contracts';
import { densityToRGBA } from '../utils/thresholds';
import { METRIC_RULER_OFFSET, MetricRulers } from './MetricRulers';
import { SpatialOverlaySvg } from './SpatialOverlaySvg';
import {
  computeFitCamera,
  focusCameraOnGrid,
  screenToGrid,
  type ViewportCamera,
  zoomCameraAt,
} from './transform';

export interface SpatialViewportHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fitToScreen: () => void;
  focusOnGrid: (gx: number, gy: number) => void;
}

interface SpatialViewportProps {
  venue: Venue;
  mode: 'density' | 'ads';
  layers: LayerVisibility;
  activeTool: ActiveTool;
  densityFrame: DensityFrame | null;
  zonesMetrics: ZoneMetrics[];
  adMetrics?: AdZoneMetrics[];
  alerts: AlertItem[];
  selectedZoneId: string | null;
  onSelectZone: (zoneId: string | null) => void;
  onPlaceIncident?: (gx: number, gy: number) => void;
  activeRoute: RouteResponse | null;
  selectedAlternativeId: string | null;
  onSelectAlternative?: (altId: string | null) => void;
  /** When true (standalone desktop app), plain mouse-wheel zooms directly without needing Ctrl/Cmd */
  directWheelZoom?: boolean;
  children?: React.ReactNode;
}

/**
 * Unified HTML5 Canvas + SVG CAD Spatial Viewport.
 * - Single authoritative ViewportCamera shared between Canvas heatmap, MetricRulers, and SVG overlay.
 * - Zero React re-renders on mouse move (HUD coordinates update directly via DOM refs).
 */
export const SpatialViewport = forwardRef<SpatialViewportHandle, SpatialViewportProps>(
  function SpatialViewport(
    {
      venue,
      mode,
      layers,
      activeTool,
      densityFrame,
      zonesMetrics,
      adMetrics,
      alerts,
      selectedZoneId,
      onSelectZone,
      onPlaceIncident,
      activeRoute,
      selectedAlternativeId,
      onSelectAlternative,
      directWheelZoom = false,
      children,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasWrapRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const heatmapOffscreenRef = useRef<HTMLCanvasElement | null>(null);
    const terrainOffscreenRef = useRef<HTMLCanvasElement | null>(null);
    const hudCoordRef = useRef<HTMLSpanElement>(null);
    const hudPpmRef = useRef<HTMLSpanElement>(null);
    const cursorGridRef = useRef<{ x: number; y: number } | null>(null);

    const [size, setSize] = useState({ width: 960, height: 640 });
    const [camera, setCamera] = useState<ViewportCamera>(() =>
      computeFitCamera(venue.width, venue.height, 960, 640),
    );
    const cameraRef = useRef(camera);
    cameraRef.current = camera;
    const panRafRef = useRef<number | null>(null);
    const pendingPanRef = useRef<{ panX: number; panY: number } | null>(null);
    const hasInitialFitRef = useRef(false);
    const prevVenueDimsRef = useRef<{ w: number; h: number }>({
      w: venue.width,
      h: venue.height,
    });

    // Auto-refit camera if venue grid dimensions change (e.g. MOCK <-> LIVE or land resized),
    // while preserving user's pan/zoom when only obstacles/zones change within the same bounds.
    useEffect(() => {
      if (
        prevVenueDimsRef.current.w !== venue.width ||
        prevVenueDimsRef.current.h !== venue.height
      ) {
        prevVenueDimsRef.current = { w: venue.width, h: venue.height };
        setCamera(computeFitCamera(venue.width, venue.height, size.width, size.height, 48));
      }
    }, [venue.width, venue.height, size.width, size.height]);
    const dragRef = useRef<{
      active: boolean;
      moved: boolean;
      startX: number;
      startY: number;
      origPanX: number;
      origPanY: number;
    }>({ active: false, moved: false, startX: 0, startY: 0, origPanX: 0, origPanY: 0 });

    const [isPanning, setIsPanning] = useState(false);

    // Measure container cleanly via ResizeObserver
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = Math.max(200, Math.floor(entry.contentRect.width - METRIC_RULER_OFFSET));
          const h = Math.max(200, Math.floor(entry.contentRect.height - METRIC_RULER_OFFSET));
          setSize({ width: w, height: h });
          if (!hasInitialFitRef.current) {
            hasInitialFitRef.current = true;
            setCamera(computeFitCamera(venue.width, venue.height, w, h, 48));
          }
        }
      });
      ro.observe(el);
      return () => ro.disconnect();
    }, [venue.width, venue.height]);

    // Pre-render smooth HD venue terrain onto an upscaled offscreen canvas (eliminates blocky nearest-neighbor pixels!)
    useEffect(() => {
      const raw = document.createElement('canvas');
      raw.width = venue.width;
      raw.height = venue.height;
      const rawCtx = raw.getContext('2d');
      if (!rawCtx) return;
      const img = rawCtx.createImageData(venue.width, venue.height);
      const data = img.data;

      for (let y = 0; y < venue.height; y++) {
        for (let x = 0; x < venue.width; x++) {
          const idx = y * venue.width + x;
          const p = idx * 4;
          if (venue.walkable_mask[idx] === 1) {
            // Walkable ground: deep obsidian surface
            data[p] = 19;
            data[p + 1] = 20;
            data[p + 2] = 26;
            data[p + 3] = 255;
          } else if (y >= Math.floor(venue.height * 0.87)) {
            // Coastal shoreline water along south border with subtle depth gradient
            const depth = Math.min(1, (y - venue.height * 0.87) / Math.max(1, venue.height * 0.13));
            data[p] = Math.round(9 - depth * 3);
            data[p + 1] = Math.round(28 - depth * 8);
            data[p + 2] = Math.round(40 - depth * 8);
            data[p + 3] = 255;
          } else {
            // Structural obstacle / stage deck / perimeter fence
            data[p] = 34;
            data[p + 1] = 36;
            data[p + 2] = 46;
            data[p + 3] = 255;
          }
        }
      }
      rawCtx.putImageData(img, 0, 0);

      // Upscale 3x with smooth anti-aliased filtering so terrain edges look crisp on Retina displays
      const scale = 3;
      const hd = document.createElement('canvas');
      hd.width = venue.width * scale;
      hd.height = venue.height * scale;
      const hdCtx = hd.getContext('2d');
      if (hdCtx) {
        hdCtx.imageSmoothingEnabled = true;
        hdCtx.imageSmoothingQuality = 'high';
        hdCtx.drawImage(raw, 0, 0, hd.width, hd.height);
        terrainOffscreenRef.current = hd;
      } else {
        terrainOffscreenRef.current = raw;
      }
    }, [venue]);

    // Render silky-smooth Gaussian-blurred HD density heatmap offscreen canvas whenever densityFrame changes
    useEffect(() => {
      if (!densityFrame) return;
      const raw = document.createElement('canvas');
      raw.width = densityFrame.width;
      raw.height = densityFrame.height;
      const rawCtx = raw.getContext('2d');
      if (!rawCtx) return;

      const img = rawCtx.createImageData(densityFrame.width, densityFrame.height);
      const out = img.data;
      const src = densityFrame.data;

      for (let i = 0; i < src.length; i++) {
        const [r, g, b, a] = densityToRGBA(src[i]);
        const p = i * 4;
        out[p] = r;
        out[p + 1] = g;
        out[p + 2] = b;
        out[p + 3] = a;
      }
      rawCtx.putImageData(img, 0, 0);

      // Upscale 4x + Gaussian blur so crowd density looks liquid-smooth instead of blocky grid pixels
      const up = 4;
      const targetW = densityFrame.width * up;
      const targetH = densityFrame.height * up;
      let off = heatmapOffscreenRef.current;
      if (!off || off.width !== targetW || off.height !== targetH) {
        off = document.createElement('canvas');
        off.width = targetW;
        off.height = targetH;
        heatmapOffscreenRef.current = off;
      }
      const ctx = off.getContext('2d');
      if (!ctx) return;

      ctx.clearRect(0, 0, targetW, targetH);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.save();
      ctx.filter = 'blur(5px)';
      ctx.drawImage(raw, 0, 0, targetW, targetH);
      ctx.restore();
      // Subtle crisp core pass so sharp bottlenecks stay accurate while edges stay silky
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.filter = 'blur(1.5px)';
      ctx.drawImage(raw, 0, 0, targetW, targetH);
      ctx.restore();
    }, [densityFrame]);

    // Draw main HTML5 Canvas scene (background grid, terrain, heatmap) using shared camera transform
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.round(size.width * dpr);
      const targetH = Math.round(size.height * dpr);
      // Only resize backing buffer when dimensions actually change (avoids GPU texture reallocation on every drag frame!)
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0C0C0E';
      ctx.fillRect(0, 0, size.width, size.height);

      // Draw subtle architectural grid in screen space derived from camera
      const pxPerMeter = camera.scale / venue.cell_m;
      const gridStepM = pxPerMeter >= 2.2 ? 10 : 25;
      const majorStepM = 50;

      const startXM = Math.floor((-camera.panX / pxPerMeter) / gridStepM) * gridStepM;
      const endXM = Math.ceil(((size.width - camera.panX) / pxPerMeter) / gridStepM) * gridStepM;
      const startYM = Math.floor((-camera.panY / pxPerMeter) / gridStepM) * gridStepM;
      const endYM = Math.ceil(((size.height - camera.panY) / pxPerMeter) / gridStepM) * gridStepM;

      for (let mx = startXM; mx <= endXM; mx += gridStepM) {
        const sx = Math.round(camera.panX + mx * pxPerMeter) + 0.5;
        ctx.strokeStyle =
          mx === 0
            ? 'rgba(6, 182, 212, 0.25)'
            : mx % majorStepM === 0
              ? 'rgba(255, 255, 255, 0.055)'
              : 'rgba(255, 255, 255, 0.022)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sx, 0);
        ctx.lineTo(sx, size.height);
        ctx.stroke();
      }
      for (let my = startYM; my <= endYM; my += gridStepM) {
        const sy = Math.round(camera.panY + my * pxPerMeter) + 0.5;
        ctx.strokeStyle =
          my === 0
            ? 'rgba(6, 182, 212, 0.25)'
            : my % majorStepM === 0
              ? 'rgba(255, 255, 255, 0.055)'
              : 'rgba(255, 255, 255, 0.022)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, sy);
        ctx.lineTo(size.width, sy);
        ctx.stroke();
      }

      // Switch to authoritative grid-cell world transform (identical to SVG <g>)
      ctx.save();
      ctx.translate(camera.panX, camera.panY);
      ctx.scale(camera.scale, camera.scale);

      // 1. Base venue terrain (smooth HD anti-aliased terrain surface)
      if (terrainOffscreenRef.current) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(terrainOffscreenRef.current, 0, 0, venue.width, venue.height);
      }

      // 2. Smooth density heatmap overlay
      if (mode === 'density' && layers.heatmap && heatmapOffscreenRef.current) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(heatmapOffscreenRef.current, 0, 0, venue.width, venue.height);
      }

      // Subtle internal metric grid over venue terrain
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
      ctx.lineWidth = 1 / camera.scale;
      const cellStep = Math.round(20 / venue.cell_m);
      ctx.beginPath();
      for (let x = cellStep; x < venue.width; x += cellStep) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, venue.height);
      }
      for (let y = cellStep; y < venue.height; y += cellStep) {
        ctx.moveTo(0, y);
        ctx.lineTo(venue.width, y);
      }
      ctx.stroke();

      ctx.restore();
    }, [size, camera, venue, mode, layers.heatmap, densityFrame]);

    // Imperative zoom / fit / focus controls
    const fitToScreen = useCallback(() => {
      setCamera(computeFitCamera(venue.width, venue.height, size.width, size.height, 48));
    }, [venue.width, venue.height, size.width, size.height]);

    const zoomIn = useCallback(() => {
      setCamera((c) => zoomCameraAt(c, size.width / 2, size.height / 2, 1.28));
    }, [size.width, size.height]);

    const zoomOut = useCallback(() => {
      setCamera((c) => zoomCameraAt(c, size.width / 2, size.height / 2, 1 / 1.28));
    }, [size.width, size.height]);

    const focusOnGrid = useCallback(
      (gx: number, gy: number) => {
        setCamera((c) => focusCameraOnGrid(c, gx, gy, size.width, size.height, Math.max(c.scale, 6.2)));
      },
      [size.width, size.height],
    );

    useImperativeHandle(ref, () => ({ zoomIn, zoomOut, fitToScreen, focusOnGrid }), [
      zoomIn,
      zoomOut,
      fitToScreen,
      focusOnGrid,
    ]);

    // Native wheel listener: supports macOS/Windows two-finger pinch-to-zoom (browser sets ctrlKey=true
    // without firing keydown) AND Ctrl/Cmd + scroll, while normal two-finger scroll passes through to page.
    useEffect(() => {
      const el = canvasWrapRef.current;
      if (!el) return;

      const onNativeWheel = (e: WheelEvent) => {
        if (!directWheelZoom && !e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const factor = Math.max(0.78, Math.min(1.28, Math.exp(-e.deltaY * 0.008)));
        setCamera((c) => zoomCameraAt(c, sx, sy, factor));
      };

      el.addEventListener('wheel', onNativeWheel, { passive: false });

      return () => {
        el.removeEventListener('wheel', onNativeWheel);
        if (panRafRef.current !== null) {
          window.cancelAnimationFrame(panRafRef.current);
          panRafRef.current = null;
        }
      };
    }, [directWheelZoom]);

    // Pointer down (pan via drag or middle-click; click-to-place incident in medic mode)
    const handlePointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0 && e.button !== 1) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          active: true,
          moved: false,
          startX: e.clientX,
          startY: e.clientY,
          origPanX: camera.panX,
          origPanY: camera.panY,
        };
      },
      [camera.panX, camera.panY],
    );

    const handlePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const cam = cameraRef.current;
        const rect = e.currentTarget.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        const g = screenToGrid(sx, sy, cam);
        const gx = Math.floor(g.x);
        const gy = Math.floor(g.y);
        cursorGridRef.current = { x: gx, y: gy };

        // Direct DOM update for HUD coordinates -> 0 React re-renders per mouse move!
        if (hudCoordRef.current) {
          if (gx >= 0 && gx < venue.width && gy >= 0 && gy < venue.height) {
            const mx = Math.round(gx * venue.cell_m);
            const my = Math.round(gy * venue.cell_m);
            hudCoordRef.current.textContent = `X: ${String(mx).padStart(3, ' ')}m  Y: ${String(my).padStart(3, ' ')}m`;
          } else {
            hudCoordRef.current.textContent = `X:  --m  Y:  --m`;
          }
        }
        if (hudPpmRef.current) {
          if (
            densityFrame &&
            gx >= 0 &&
            gx < venue.width &&
            gy >= 0 &&
            gy < venue.height &&
            venue.walkable_mask[gy * venue.width + gx] === 1
          ) {
            const val = densityFrame.data[gy * venue.width + gx];
            hudPpmRef.current.textContent = `${val.toFixed(2)} ppl/m²`;
          } else {
            hudPpmRef.current.textContent = '--';
          }
        }

        if (dragRef.current.active) {
          const dx = e.clientX - dragRef.current.startX;
          const dy = e.clientY - dragRef.current.startY;
          if (!dragRef.current.moved && Math.hypot(dx, dy) > 4) {
            dragRef.current.moved = true;
            setIsPanning(true);
          }
          if (dragRef.current.moved) {
            // Coalesce high-frequency pointermove events to 1 update per animation frame
            pendingPanRef.current = {
              panX: dragRef.current.origPanX + dx,
              panY: dragRef.current.origPanY + dy,
            };
            if (panRafRef.current === null) {
              panRafRef.current = window.requestAnimationFrame(() => {
                panRafRef.current = null;
                const next = pendingPanRef.current;
                if (next) {
                  setCamera((c) => ({ ...c, panX: next.panX, panY: next.panY }));
                }
              });
            }
          }
        }
      },
      [venue, densityFrame],
    );

    const handlePointerUp = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const wasMoved = dragRef.current.moved;
        dragRef.current.active = false;
        dragRef.current.moved = false;
        setIsPanning(false);

        if (!wasMoved && e.button === 0) {
          const rect = e.currentTarget.getBoundingClientRect();
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          const g = screenToGrid(sx, sy, camera);
          const gx = Math.round(g.x);
          const gy = Math.round(g.y);

          if (activeTool === 'medic' && mode === 'density' && onPlaceIncident) {
            onPlaceIncident(gx, gy);
          } else if (activeTool === 'select') {
            // Clicked empty canvas space -> deselect zone
            if (gx < 0 || gx >= venue.width || gy < 0 || gy >= venue.height) {
              onSelectZone(null);
            }
          }
        }
      },
      [activeTool, camera, mode, onPlaceIncident, onSelectZone, venue.width, venue.height],
    );

    // Compute clean percentage zoom relative to base 100% fit scale
    const fitScale = computeFitCamera(venue.width, venue.height, size.width, size.height, 48).scale;
    const zoomPercent = Math.round((camera.scale / Math.max(0.1, fitScale)) * 100);

    const cursorClass = isPanning
      ? 'cursor-grabbing'
      : activeTool === 'medic' && mode === 'density'
        ? 'cursor-crosshair'
        : 'cursor-grab';

    return (
      <div
        ref={containerRef}
        className="relative flex-1 min-w-0 min-h-0 bg-[#0C0C0E] overflow-hidden select-none"
      >
        <MetricRulers
          width={size.width}
          height={size.height}
          cellM={venue.cell_m}
          camera={camera}
          cursorGridRef={cursorGridRef}
        />

        {/* Interactive Canvas + SVG Stack */}
        <div
          ref={canvasWrapRef}
          className={`absolute overflow-hidden ${cursorClass}`}
          style={{
            left: METRIC_RULER_OFFSET,
            top: METRIC_RULER_OFFSET,
            width: size.width,
            height: size.height,
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            dragRef.current.active = false;
            setIsPanning(false);
          }}
        >
          <canvas
            ref={canvasRef}
            className="absolute inset-0 block"
            style={{ width: size.width, height: size.height }}
          />
          <SpatialOverlaySvg
            venue={venue}
            camera={camera}
            viewportWidth={size.width}
            viewportHeight={size.height}
            mode={mode}
            layers={layers}
            activeTool={activeTool}
            densityFrame={densityFrame}
            zonesMetrics={zonesMetrics}
            adMetrics={adMetrics}
            alerts={alerts}
            selectedZoneId={selectedZoneId}
            onSelectZone={(id) => onSelectZone(id)}
            activeRoute={activeRoute}
            selectedAlternativeId={selectedAlternativeId}
            onSelectAlternative={onSelectAlternative}
          />
        </div>

        {/* Floating Bottom-Left Frosted Coordinate HUD Pill */}
        <div
          className="absolute z-20 flex items-center gap-2.5 px-3 py-1.5 rounded-md bg-[#141416]/85 backdrop-blur-md border border-white/[0.1] text-[11px] font-mono text-zinc-300 tabular-nums pointer-events-none shadow-lg"
          style={{ left: METRIC_RULER_OFFSET + 14, bottom: mode === 'density' ? 86 : 16 }}
        >
          <span ref={hudCoordRef} className="whitespace-pre text-zinc-200">
            {'X:  --m  Y:  --m'}
          </span>
          <span className="text-white/15">|</span>
          <span className="text-zinc-400">CELL: {venue.cell_m}m</span>
          <span className="text-white/15">|</span>
          <span className="text-zinc-400">ZOOM: {zoomPercent}%</span>
          {mode === 'density' && (
            <>
              <span className="text-white/15">|</span>
              <span ref={hudPpmRef} className="text-cyan-400">
                --
              </span>
            </>
          )}
        </div>

        {/* Floating Top-Right Compact Density / Ad Legend Pill */}
        <div
          className="absolute z-20 flex items-center gap-3 px-3 py-1.5 rounded-md bg-[#141416]/85 backdrop-blur-md border border-white/[0.08] text-[10px] font-mono text-zinc-400 pointer-events-none"
          style={{ right: 14, top: METRIC_RULER_OFFSET + 12 }}
        >
          {mode === 'density' ? (
            <>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#06B6D4]" />
                &lt;2 Safe
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#F59E0B]" />
                2–4 Warn
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#EF4444]" />
                4–5 High
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#DC2626]" />
                ≥5 Critical
              </span>
            </>
          ) : (
            <>
              <span className="text-zinc-300 font-semibold">AD VALUE INDEX</span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                &lt;1×
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#06B6D4]" />
                1–2×
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#F59E0B]" />
                2–3×
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#F97316]" />
                3×+ Prime
              </span>
            </>
          )}
        </div>

        {/* Active Medic Tool Hint Banner */}
        {mode === 'density' && activeTool === 'medic' && (
          <div
            className="absolute z-20 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-red-500/15 backdrop-blur-md border border-red-500/40 text-xs text-red-200 pointer-events-none shadow-lg"
            style={{ top: METRIC_RULER_OFFSET + 12 }}
          >
            <span className="w-2 h-2 rounded-full bg-red-400 animate-pulse" />
            <span>
              <strong className="font-semibold text-white">MEDIC TOOL ACTIVE</strong> — Click any walkable venue cell to dispatch emergency route (ESC or V to cancel)
            </span>
          </div>
        )}

        {/* Slot for floating bottom timeline scrubber or overlays */}
        {children}
      </div>
    );
  },
);
