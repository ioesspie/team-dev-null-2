/**
 * In-browser crowd density inference with onnxruntime-web (WASM, CPU). No server needed.
 *
 * Mirrors ml/tidewatch_ml/infer.py (DensityPredictor) so the browser and Python give the
 * same count for the same image and scale:
 *   - input  "image":   float32 [1, 3, H, W], RGB / 255, ImageNet mean/std, zero-padded so
 *                       H and W are multiples of 32 (padding is 0 in normalised space)
 *   - output "density": float32 [1, 1, H/8, W/8]; divide by DENSITY_SCALE (100) to get
 *                       people per output cell; the sum is the head count
 *   - large images are run in 1536 px tiles, like the Python predictor
 *
 * To use a newer model, replace public/models/model.onnx (or set VITE_MODEL_URL).
 */
import { INFERNO } from './inferno';

type Ort = typeof import('onnxruntime-web/wasm');
type Session = import('onnxruntime-web/wasm').InferenceSession;

export const MODEL_URL: string = import.meta.env.VITE_MODEL_URL || '/models/model.onnx';
const WASM_URL = '/ort/ort-wasm-simd-threaded.wasm';

export const DENSITY_SCALE = 100;
export const OUTPUT_STRIDE = 8;
const PAD_MULTIPLE = 32;
const TILE = 1536;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** Largest side the browser will run at; bigger photos are scaled down to this. */
export const MAX_SIDE = 2048;

let ortPromise: Promise<Ort> | null = null;
let sessionPromise: Promise<Session> | null = null;

function loadOrt(): Promise<Ort> {
  if (!ortPromise) {
    ortPromise = import('onnxruntime-web/wasm').then((ort) => {
      ort.env.wasm.wasmPaths = { wasm: WASM_URL };
      // Multi-threading needs cross-origin isolation headers; fall back to 1 thread without.
      ort.env.wasm.numThreads = self.crossOriginIsolated
        ? Math.min(4, navigator.hardwareConcurrency || 1)
        : 1;
      return ort;
    });
  }
  return ortPromise;
}

/** Loads (once) and returns the model session. Safe to call repeatedly. */
export function loadModel(): Promise<Session> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await loadOrt();
      const res = await fetch(MODEL_URL);
      if (!res.ok) {
        throw new Error(`Model not found at ${MODEL_URL} (HTTP ${res.status}). Put model.onnx in dashboard/public/models/.`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      // A missing file in Vite dev returns index.html with HTTP 200; ONNX files never start with '<'.
      if (bytes[0] === 0x3c) {
        throw new Error(`Model not found at ${MODEL_URL}. Put model.onnx in dashboard/public/models/.`);
      }
      return ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    })();
    sessionPromise.catch(() => {
      sessionPromise = null; // allow a retry after fixing the file
    });
  }
  return sessionPromise;
}

export interface DensityResult {
  /** People per output cell, row-major, size gridW x gridH (1/8 of the model input). */
  density: Float32Array;
  gridW: number;
  gridH: number;
  /** Size of the image the model actually saw. */
  inputW: number;
  inputH: number;
  /** Resize factor applied to the original photo. */
  scale: number;
  count: number;
  /** Highest people-per-cell value (one cell = 8x8 input pixels). */
  peak: number;
  ms: number;
}

/** Scale used by "Auto": run at original size, but cap the longest side at 1536 (one tile). */
export function autoScale(w: number, h: number): number {
  return Math.min(1, TILE / Math.max(w, h));
}

/**
 * Runs the model on an image. `scale` resizes the photo first, like `--scale` in infer.py:
 * below 1 helps when people look large (low drone), above 1 when they look tiny.
 */
export async function predictDensity(
  img: CanvasImageSource & { width: number; height: number },
  scale: number,
): Promise<DensityResult> {
  const t0 = performance.now();
  const session = await loadModel();
  const ort = await loadOrt();

  let s = scale;
  if (Math.max(img.width, img.height) * s > MAX_SIDE) s = MAX_SIDE / Math.max(img.width, img.height);
  const w = Math.max(32, Math.round(img.width * s));
  const h = Math.max(32, Math.round(img.height * s));

  const px = resizeRGBA(readPixels(img), img.width, img.height, w, h);

  const H = h + ((PAD_MULTIPLE - (h % PAD_MULTIPLE)) % PAD_MULTIPLE);
  const W = w + ((PAD_MULTIPLE - (w % PAD_MULTIPLE)) % PAD_MULTIPLE);
  const st = OUTPUT_STRIDE;
  const outW = W / st;
  const outH = H / st;
  const out = new Float32Array(outW * outH);

  for (let ty = 0; ty < H; ty += TILE) {
    for (let tx = 0; tx < W; tx += TILE) {
      const th = Math.min(TILE, H - ty);
      const tw = Math.min(TILE, W - tx);
      const plane = th * tw;
      const data = new Float32Array(3 * plane); // zeros = padding
      for (let y = 0; y < th; y++) {
        const sy = ty + y;
        if (sy >= h) break;
        for (let x = 0; x < tw; x++) {
          const sx = tx + x;
          if (sx >= w) break;
          const p = (sy * w + sx) * 4;
          const q = y * tw + x;
          data[q] = (px[p] / 255 - MEAN[0]) / STD[0];
          data[plane + q] = (px[p + 1] / 255 - MEAN[1]) / STD[1];
          data[2 * plane + q] = (px[p + 2] / 255 - MEAN[2]) / STD[2];
        }
      }
      const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, th, tw]) };
      const result = await session.run(feeds);
      const den = result[session.outputNames[0]];
      const dd = den.data as Float32Array;
      const dh = den.dims[2];
      const dw = den.dims[3];
      for (let y = 0; y < dh; y++) {
        for (let x = 0; x < dw; x++) {
          out[(ty / st + y) * outW + tx / st + x] = dd[y * dw + x] / DENSITY_SCALE;
        }
      }
      den.dispose?.();
    }
  }

  // Crop the padding away: ceil(h/8) x ceil(w/8), like the Python predictor.
  const gridW = Math.ceil(w / st);
  const gridH = Math.ceil(h / st);
  const density = new Float32Array(gridW * gridH);
  let count = 0;
  let peak = 0;
  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const v = out[y * outW + x];
      density[y * gridW + x] = v;
      count += v;
      if (v > peak) peak = v;
    }
  }

  return { density, gridW, gridH, inputW: w, inputH: h, scale: s, count, peak, ms: performance.now() - t0 };
}

// --------------------------------------------------------------------------- resizing

function readPixels(img: CanvasImageSource & { width: number; height: number }): Uint8ClampedArray {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, img.width, img.height).data;
}

/** One pass of PIL's BILINEAR resample along one axis (antialiased triangle filter). */
function resampleWeights(inSize: number, outSize: number) {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const support = filterscale;
  const starts = new Int32Array(outSize);
  const counts = new Int32Array(outSize);
  const kmax = Math.ceil(support) * 2 + 1;
  const weights = new Float64Array(outSize * kmax);
  for (let o = 0; o < outSize; o++) {
    const center = (o + 0.5) * scale;
    const xmin = Math.max(Math.trunc(center - support + 0.5), 0);
    const xmax = Math.min(Math.trunc(center + support + 0.5), inSize) - xmin;
    let ww = 0;
    for (let j = 0; j < xmax; j++) {
      const t = Math.abs((j + xmin - center + 0.5) / filterscale);
      const wgt = t < 1 ? 1 - t : 0;
      weights[o * kmax + j] = wgt;
      ww += wgt;
    }
    if (ww !== 0) for (let j = 0; j < xmax; j++) weights[o * kmax + j] /= ww;
    starts[o] = xmin;
    counts[o] = xmax;
  }
  return { starts, counts, weights, kmax };
}

/**
 * Resizes RGBA pixels the way PIL's Image.resize(..., BILINEAR) does (horizontal pass, then
 * vertical, 8-bit in between), so the model sees the same pixels as the Python predictor.
 * The browser's own canvas scaling differs enough to shift counts on small people.
 */
function resizeRGBA(src: Uint8ClampedArray, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  if (sw === dw && sh === dh) return src;
  const hz = resampleWeights(sw, dw);
  const tmp = new Uint8ClampedArray(dw * sh * 4);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < dw; x++) {
      const s0 = hz.starts[x];
      const n = hz.counts[x];
      const k = x * hz.kmax;
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < n; j++) {
        const wgt = hz.weights[k + j];
        const p = (y * sw + s0 + j) * 4;
        r += src[p] * wgt;
        g += src[p + 1] * wgt;
        b += src[p + 2] * wgt;
      }
      const q = (y * dw + x) * 4;
      tmp[q] = Math.round(r);
      tmp[q + 1] = Math.round(g);
      tmp[q + 2] = Math.round(b);
      tmp[q + 3] = 255;
    }
  }
  const vt = resampleWeights(sh, dh);
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const s0 = vt.starts[y];
    const n = vt.counts[y];
    const k = y * vt.kmax;
    for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0;
      for (let j = 0; j < n; j++) {
        const wgt = vt.weights[k + j];
        const p = ((s0 + j) * dw + x) * 4;
        r += tmp[p] * wgt;
        g += tmp[p + 1] * wgt;
        b += tmp[p + 2] * wgt;
      }
      const q = (y * dw + x) * 4;
      out[q] = Math.round(r);
      out[q + 1] = Math.round(g);
      out[q + 2] = Math.round(b);
      out[q + 3] = 255;
    }
  }
  return out;
}

// --------------------------------------------------------------------------- rendering

/** Colour scale top: 99.5th percentile of the density, as in infer.py heatmap_rgba. */
export function densityVmax(den: Float32Array): number {
  const sorted = Float32Array.from(den).sort();
  if (sorted.length === 0) return 1e-6;
  // numpy percentile with linear interpolation
  const pos = 0.995 * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(sorted.length - 1, lo + 1);
  const v = sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  return Math.max(v, 1e-6);
}

/**
 * Small RGBA image at density resolution, transparent where empty (infer.py heatmap_rgba).
 * Draw it scaled up over the photo with image smoothing on for the overlay.
 */
export function heatmapOverlayCanvas(r: DensityResult, vmax: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = r.gridW;
  c.height = r.gridH;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(r.gridW, r.gridH);
  for (let i = 0; i < r.density.length; i++) {
    const v = Math.min(1, Math.max(0, r.density[i] / vmax));
    const k = Math.floor(v * 255) * 3;
    img.data[i * 4] = INFERNO[k];
    img.data[i * 4 + 1] = INFERNO[k + 1];
    img.data[i * 4 + 2] = INFERNO[k + 2];
    img.data[i * 4 + 3] = Math.floor(Math.min(1, v * 3) * 200);
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * Heatmap alone on black at (outW, outH) (infer.py heatmap_black): density values are
 * upsampled smoothly first, then coloured, so it stays crisp at any size.
 */
export function heatmapBlackCanvas(r: DensityResult, vmax: number, outW: number, outH: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(outW, outH);
  const { density, gridW, gridH } = r;
  const sx = gridW / outW;
  const sy = gridH / outH;
  for (let y = 0; y < outH; y++) {
    const fy = Math.min(gridH - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(gridH - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < outW; x++) {
      const fx = Math.min(gridW - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(gridW - 1, x0 + 1);
      const wx = fx - x0;
      const a = density[y0 * gridW + x0] * (1 - wx) + density[y0 * gridW + x1] * wx;
      const b = density[y1 * gridW + x0] * (1 - wx) + density[y1 * gridW + x1] * wx;
      const v = Math.min(1, Math.max(0, (a * (1 - wy) + b * wy) / vmax));
      const k = Math.floor(v * 255) * 3;
      const p = (y * outW + x) * 4;
      img.data[p] = INFERNO[k];
      img.data[p + 1] = INFERNO[k + 1];
      img.data[p + 2] = INFERNO[k + 2];
      img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
