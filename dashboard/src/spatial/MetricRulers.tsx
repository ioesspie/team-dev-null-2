import { useEffect, useRef } from 'react';
import type { ViewportCamera } from './transform';

interface MetricRulersProps {
  width: number;
  height: number;
  cellM: number;
  camera: ViewportCamera;
  cursorGridRef: React.MutableRefObject<{ x: number; y: number } | null>;
}

const RULER_SIZE = 22;

function pickMetricStep(pxPerMeter: number): number {
  const candidates = [5, 10, 20, 25, 50, 100, 200];
  for (const step of candidates) {
    if (step * pxPerMeter >= 58) return step;
  }
  return 200;
}

/**
 * Crisp AutoCAD/Photoshop-style top & left metric rulers synchronized to the single ViewportCamera.
 */
export function MetricRulers({ width, height, cellM, camera }: MetricRulersProps) {
  const topCanvasRef = useRef<HTMLCanvasElement>(null);
  const leftCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    const pxPerMeter = camera.scale / cellM;
    const majorStepM = pickMetricStep(pxPerMeter);
    const minorStepM = majorStepM / 5;

    // Top horizontal ruler
    const topEl = topCanvasRef.current;
    if (topEl && width > 0) {
      topEl.width = Math.round(width * dpr);
      topEl.height = Math.round(RULER_SIZE * dpr);
      const ctx = topEl.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#141416';
        ctx.fillRect(0, 0, width, RULER_SIZE);

        const startM = Math.floor((-camera.panX / pxPerMeter) / minorStepM) * minorStepM;
        const endM = Math.ceil(((width - camera.panX) / pxPerMeter) / minorStepM) * minorStepM;

        ctx.font = '500 9px "JetBrains Mono", monospace';
        ctx.textBaseline = 'top';

        for (let m = startM; m <= endM; m += minorStepM) {
          const sx = Math.round(camera.panX + m * pxPerMeter) + 0.5;
          if (sx < 0 || sx > width) continue;
          const isMajor = Math.abs(m % majorStepM) < 0.001;
          ctx.strokeStyle = isMajor ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.09)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sx, isMajor ? 5 : 14);
          ctx.lineTo(sx, RULER_SIZE);
          ctx.stroke();

          if (isMajor) {
            ctx.fillStyle = m === 0 ? '#22D3EE' : '#71717A';
            ctx.fillText(`${m}m`, sx + 3, 4);
          }
        }
      }
    }

    // Left vertical ruler
    const leftEl = leftCanvasRef.current;
    if (leftEl && height > 0) {
      leftEl.width = Math.round(RULER_SIZE * dpr);
      leftEl.height = Math.round(height * dpr);
      const ctx = leftEl.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#141416';
        ctx.fillRect(0, 0, RULER_SIZE, height);

        const startM = Math.floor((-camera.panY / pxPerMeter) / minorStepM) * minorStepM;
        const endM = Math.ceil(((height - camera.panY) / pxPerMeter) / minorStepM) * minorStepM;

        ctx.font = '500 9px "JetBrains Mono", monospace';
        ctx.textBaseline = 'top';

        for (let m = startM; m <= endM; m += minorStepM) {
          const sy = Math.round(camera.panY + m * pxPerMeter) + 0.5;
          if (sy < 0 || sy > height) continue;
          const isMajor = Math.abs(m % majorStepM) < 0.001;
          ctx.strokeStyle = isMajor ? 'rgba(255,255,255,0.24)' : 'rgba(255,255,255,0.09)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(isMajor ? 5 : 14, sy);
          ctx.lineTo(RULER_SIZE, sy);
          ctx.stroke();

          if (isMajor) {
            ctx.save();
            ctx.translate(3, sy + 3);
            ctx.rotate(Math.PI / 2);
            ctx.fillStyle = m === 0 ? '#22D3EE' : '#71717A';
            ctx.fillText(`${m}m`, 0, -9);
            ctx.restore();
          }
        }
      }
    }
  }, [width, height, cellM, camera]);

  return (
    <>
      {/* Corner origin badge */}
      <div
        className="absolute top-0 left-0 z-20 flex items-center justify-center bg-[#141416] border-r border-b border-white/[0.08] text-[8px] font-mono text-zinc-500 select-none pointer-events-none"
        style={{ width: RULER_SIZE, height: RULER_SIZE }}
      >
        m
      </div>
      {/* Top metric ruler */}
      <canvas
        ref={topCanvasRef}
        className="absolute top-0 z-20 border-b border-white/[0.08] pointer-events-none"
        style={{ left: RULER_SIZE, width, height: RULER_SIZE }}
      />
      {/* Left metric ruler */}
      <canvas
        ref={leftCanvasRef}
        className="absolute left-0 z-20 border-r border-white/[0.08] pointer-events-none"
        style={{ top: RULER_SIZE, width: RULER_SIZE, height }}
      />
    </>
  );
}

export const METRIC_RULER_OFFSET = RULER_SIZE;
