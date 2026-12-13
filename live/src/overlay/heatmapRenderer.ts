import {
  CELL_AREA_M2,
  DENSITY_THRESHOLDS,
  GRID_H,
  GRID_W,
} from '../constants';

/**
 * Smooth, luminous color ramp aligned with exact safety thresholds:
 * - < 2.0 ppl/m²:       Soft Teal-Green -> Emerald Green (#22c55e)
 * - 2.0 to < 3.5 ppl/m²: Emerald -> Warm Yellow (#eab308)
 * - 3.5 to < 5.0 ppl/m²: Yellow -> Bright Orange (#f97316)
 * - >= 5.0 ppl/m²:       Critical Crimson Red (#ef4444 / #dc2626)
 */
export function densityToRgba(pplM2: number): [number, number, number, number] {
  if (!Number.isFinite(pplM2) || pplM2 <= 0.08) return [0, 0, 0, 0];

  if (pplM2 < 1.0) {
    const t = (pplM2 - 0.08) / 0.92;
    // Gentle teal-green mist -> bright emerald-teal
    return [
      Math.round(16 + t * 18),
      Math.round(185 + t * 12),
      Math.round(150 - t * 40),
      Math.round((0.14 + t * 0.28) * 255),
    ];
  }
  if (pplM2 < DENSITY_THRESHOLDS.MODERATE) {
    const t = (pplM2 - 1.0) / (DENSITY_THRESHOLDS.MODERATE - 1.0);
    return [
      Math.round(34 + t * 46),
      Math.round(197 - t * 4),
      Math.round(110 - t * 42),
      Math.round((0.42 + t * 0.18) * 255),
    ];
  }
  if (pplM2 < DENSITY_THRESHOLDS.HIGH) {
    const t =
      (pplM2 - DENSITY_THRESHOLDS.MODERATE) /
      (DENSITY_THRESHOLDS.HIGH - DENSITY_THRESHOLDS.MODERATE);
    return [
      Math.round(80 + (234 - 80) * t),
      Math.round(193 + (179 - 193) * t),
      Math.round(68 + (8 - 68) * t),
      Math.round((0.60 + t * 0.16) * 255),
    ];
  }
  if (pplM2 < DENSITY_THRESHOLDS.CRITICAL) {
    const t =
      (pplM2 - DENSITY_THRESHOLDS.HIGH) /
      (DENSITY_THRESHOLDS.CRITICAL - DENSITY_THRESHOLDS.HIGH);
    return [
      Math.round(234 + (249 - 234) * t),
      Math.round(179 + (115 - 179) * t),
      Math.round(8 + (22 - 8) * t),
      Math.round((0.76 + t * 0.14) * 255),
    ];
  }
  // >= 5.0 ppl/m²: Critical Red (impassable)
  const excess = Math.min(1, (pplM2 - DENSITY_THRESHOLDS.CRITICAL) / 1.5);
  return [
    Math.round(239 - excess * 19),
    Math.round(68 - excess * 34),
    Math.round(68 - excess * 26),
    Math.round((0.90 + excess * 0.08) * 255),
  ];
}

/**
 * Business & Ads spatial valuation color theme driven by heatmap density:
 * - Premium (>= 72% of max): Coral Orange (#F97316)
 * - High Value (45%..71%):   Warm Amber (#F59E0B)
 * - Mid-Tier (20%..44%):     Cyan (#06B6D4)
 * - Entry / Low (< 20%):     Emerald (#10B981)
 */
export function adIndexToFill(
  priceIndex: number,
  maxIndex: number,
): { fill: string; stroke: string; badgeText: string; tierLabel: string } {
  const ratio =
    maxIndex > 1e-4 ? Math.min(1, Math.max(0, priceIndex / maxIndex)) : 0;
  if (ratio >= 0.72) {
    return {
      fill: 'rgba(249, 115, 22, 0.38)',
      stroke: '#F97316',
      badgeText: '#FDBA74',
      tierLabel: 'PREMIUM',
    };
  }
  if (ratio >= 0.45) {
    return {
      fill: 'rgba(245, 158, 11, 0.30)',
      stroke: '#F59E0B',
      badgeText: '#FCD34D',
      tierLabel: 'HIGH',
    };
  }
  if (ratio >= 0.2) {
    return {
      fill: 'rgba(6, 182, 212, 0.24)',
      stroke: '#06B6D4',
      badgeText: '#67E8F9',
      tierLabel: 'MID',
    };
  }
  return {
    fill: 'rgba(16, 185, 129, 0.18)',
    stroke: '#10B981',
    badgeText: '#6EE7B7',
    tierLabel: 'LOW',
  };
}

/**
 * Sample heatmap crowd density (ppl/m²) around a world point (in meters) within a radius.
 * Returns a blended score of peak + mean density so hotspots around an ad spot stand out clearly.
 */
export function sampleSpotHeatmapDensity(
  grid: Float32Array | null | undefined,
  coverageMask: Uint8Array,
  xMeters: number,
  yMeters: number,
  radiusMeters: number,
): number {
  if (!grid || grid.length === 0) return 0;
  const cx = xMeters / 2.0;
  const cy = yMeters / 2.0;
  const rCells = Math.max(3, Math.ceil(Math.max(radiusMeters, 8) / 2.0));
  const x0 = Math.max(0, Math.floor(cx - rCells));
  const x1 = Math.min(GRID_W - 1, Math.ceil(cx + rCells));
  const y0 = Math.max(0, Math.floor(cy - rCells));
  const y1 = Math.min(GRID_H - 1, Math.ceil(cy + rCells));
  const rSq = rCells * rCells;

  let sum = 0;
  let peak = 0;
  let count = 0;
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const rowOff = y * GRID_W;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      if (dx * dx + dy * dy > rSq) continue;
      const idx = rowOff + x;
      if (coverageMask[idx] === 0) continue;
      const d = grid[idx] / CELL_AREA_M2;
      sum += d;
      if (d > peak) peak = d;
      count++;
    }
  }
  if (count === 0) return 0;
  const mean = sum / count;
  return mean * 0.55 + peak * 0.45;
}

/**
 * Renders the 200 × 150 density grid into a 4× HD Gaussian-smoothed offscreen `<canvas>` ONCE per tick.
 * Eliminates blocky grid pixelation while keeping out-of-coverage cells fully transparent.
 */
export function renderHeatmapToOffscreen(
  offscreen: HTMLCanvasElement,
  grid: Float32Array,
  coverageMask: Uint8Array,
): void {
  const raw = document.createElement('canvas');
  raw.width = GRID_W;
  raw.height = GRID_H;
  const rawCtx = raw.getContext('2d');
  if (!rawCtx) return;

  const img = rawCtx.createImageData(GRID_W, GRID_H);
  const data = img.data;

  for (let i = 0; i < grid.length; i++) {
    const p = i * 4;
    if (coverageMask[i] === 0) {
      data[p] = 0;
      data[p + 1] = 0;
      data[p + 2] = 0;
      data[p + 3] = 0;
      continue;
    }
    const pplM2 = grid[i] / CELL_AREA_M2;
    const [r, g, b, a] = densityToRgba(pplM2);
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
    data[p + 3] = a;
  }

  rawCtx.putImageData(img, 0, 0);

  // Upscale 4× and apply smooth Gaussian blur for liquid-smooth thermal density contours
  const up = 4;
  const targetW = GRID_W * up;
  const targetH = GRID_H * up;
  if (offscreen.width !== targetW) offscreen.width = targetW;
  if (offscreen.height !== targetH) offscreen.height = targetH;
  const ctx = offscreen.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, targetW, targetH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  ctx.filter = 'blur(5px)';
  ctx.drawImage(raw, 0, 0, targetW, targetH);
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.filter = 'blur(1.5px)';
  ctx.drawImage(raw, 0, 0, targetW, targetH);
  ctx.restore();
}

/**
 * Builds a subtle, clean offscreen diagonal-hatch mask over NO-COVERAGE cells
 * so out-of-FOV perimeter regions are clearly distinguished without looking like dark glitches.
 */
export function renderNoCoverageMaskToOffscreen(
  offscreen: HTMLCanvasElement,
  coverageMask: Uint8Array,
): void {
  if (offscreen.width !== GRID_W) offscreen.width = GRID_W;
  if (offscreen.height !== GRID_H) offscreen.height = GRID_H;
  const ctx = offscreen.getContext('2d');
  if (!ctx) return;

  const img = ctx.createImageData(GRID_W, GRID_H);
  const data = img.data;

  for (let y = 0; y < GRID_H; y++) {
    const rowOff = y * GRID_W;
    for (let x = 0; x < GRID_W; x++) {
      const i = rowOff + x;
      const p = i * 4;
      if (coverageMask[i] === 1) {
        data[p + 3] = 0;
        continue;
      }
      const isStripe = (x + y) % 5 === 0;
      data[p] = isStripe ? 120 : 16;
      data[p + 1] = isStripe ? 132 : 18;
      data[p + 2] = isStripe ? 150 : 24;
      data[p + 3] = isStripe ? 70 : 45;
    }
  }

  ctx.putImageData(img, 0, 0);
}
