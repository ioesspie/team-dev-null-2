import type { DensityFrame, DensitySourceUnits, FlowVector } from '../types/contracts';

export interface DecodeDensityOptions {
  expectedT: number;
  width: number;
  height: number;
  cell_m: number;
  defaultSourceUnits: DensitySourceUnits;
}

export class DensityDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DensityDecodeError';
  }
}

interface DensityEnvelope {
  t?: number;
  width?: number;
  height?: number;
  units?: DensitySourceUnits;
  encoding?: 'float32_base64' | 'json_1d' | 'json_2d';
  data?: string | number[] | number[][];
  grid?: string | number[] | number[][];
  flow_vectors?: FlowVector[];
}

function decodeBase64Float32(b64: string): Float32Array {
  const binary = atob(b64);
  if (binary.length % 4 !== 0) {
    throw new DensityDecodeError(
      `Invalid base64 float32 byte length (${binary.length}): must be divisible by 4.`,
    );
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Float32Array(bytes.buffer);
}

function flatten2D(grid: number[][], expectedWidth: number, expectedHeight: number): Float32Array {
  if (grid.length !== expectedHeight) {
    throw new DensityDecodeError(
      `2D density grid height mismatch: expected ${expectedHeight}, got ${grid.length}.`,
    );
  }
  const out = new Float32Array(expectedWidth * expectedHeight);
  let idx = 0;
  for (let y = 0; y < expectedHeight; y++) {
    const row = grid[y];
    if (!Array.isArray(row) || row.length !== expectedWidth) {
      throw new DensityDecodeError(
        `2D density grid row ${y} width mismatch: expected ${expectedWidth}, got ${row?.length}.`,
      );
    }
    for (let x = 0; x < expectedWidth; x++) {
      out[idx++] = row[x];
    }
  }
  return out;
}

/**
 * Computes coarse crowd flow vectors from density gradients if the backend did not supply explicit velocity vectors.
 */
function deriveGradientFlow(
  ppm2: Float32Array,
  width: number,
  height: number,
  stride = 12,
): FlowVector[] {
  const vectors: FlowVector[] = [];
  for (let y = stride; y < height - stride; y += stride) {
    for (let x = stride; x < width - stride; x += stride) {
      const center = ppm2[y * width + x];
      if (center < 0.35) continue;
      const gx = ppm2[y * width + (x + 2)] - ppm2[y * width + (x - 2)];
      const gy = ppm2[(y + 2) * width + x] - ppm2[(y - 2) * width + x];
      const mag = Math.hypot(gx, gy);
      if (mag > 0.08) {
        vectors.push({
          x,
          y,
          vx: gx * 2.4,
          vy: gy * 2.4,
          magnitude: Math.min(mag * 1.6, 3.0),
        });
      }
    }
  }
  return vectors;
}

/**
 * Independent density decoder supporting:
 *  1) Raw binary ArrayBuffer (little-endian IEEE 754 float32)
 *  2) JSON envelope { t?, width?, height?, units?, encoding?, data|grid }
 *  3) Raw JSON 1D array (length = width * height)
 *  4) Raw JSON 2D array (height x width)
 *
 * Explicitly validates dimensions, length, timestamp, numeric finiteness,
 * and unit conversion (people_per_cell -> ppl/m² via division by cell_m^2).
 */
export function decodeDensityPayload(
  payload: ArrayBuffer | Float32Array | number[] | number[][] | DensityEnvelope,
  options: DecodeDensityOptions,
): DensityFrame {
  const { expectedT, width, height, cell_m, defaultSourceUnits } = options;

  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new DensityDecodeError(`Invalid venue dimensions: ${width}x${height}`);
  }
  if (!Number.isFinite(cell_m) || cell_m <= 0) {
    throw new DensityDecodeError(`Invalid cell size: ${cell_m}m`);
  }

  const expectedCells = width * height;
  let rawValues: Float32Array;
  let sourceUnits: DensitySourceUnits = defaultSourceUnits;
  let frameT = expectedT;
  let explicitFlow: FlowVector[] | undefined;

  if (payload instanceof ArrayBuffer) {
    if (payload.byteLength !== expectedCells * 4) {
      throw new DensityDecodeError(
        `Binary float32 byte length mismatch: expected ${expectedCells * 4} bytes (${width}x${height}x4), got ${payload.byteLength}.`,
      );
    }
    rawValues = new Float32Array(payload);
  } else if (payload instanceof Float32Array) {
    rawValues = payload;
  } else if (Array.isArray(payload)) {
    if (payload.length > 0 && Array.isArray(payload[0])) {
      rawValues = flatten2D(payload as number[][], width, height);
    } else {
      rawValues = Float32Array.from(payload as number[]);
    }
  } else if (payload && typeof payload === 'object') {
    const env = payload as DensityEnvelope;
    if (typeof env.t === 'number') {
      if (Math.abs(env.t - expectedT) > 1) {
        throw new DensityDecodeError(
          `Density timestamp mismatch: requested t=${expectedT}s, received t=${env.t}s.`,
        );
      }
      frameT = env.t;
    }
    if (typeof env.width === 'number' && env.width !== width) {
      throw new DensityDecodeError(
        `Density width mismatch: venue expects ${width}, payload reports ${env.width}.`,
      );
    }
    if (typeof env.height === 'number' && env.height !== height) {
      throw new DensityDecodeError(
        `Density height mismatch: venue expects ${height}, payload reports ${env.height}.`,
      );
    }
    if (env.units === 'ppm2' || env.units === 'people_per_cell') {
      sourceUnits = env.units;
    }
    explicitFlow = env.flow_vectors;

    const inner = env.data ?? env.grid;
    if (typeof inner === 'string') {
      rawValues = decodeBase64Float32(inner);
    } else if (Array.isArray(inner)) {
      if (inner.length > 0 && Array.isArray(inner[0])) {
        rawValues = flatten2D(inner as number[][], width, height);
      } else {
        rawValues = Float32Array.from(inner as number[]);
      }
    } else {
      throw new DensityDecodeError('Density JSON envelope missing `data` or `grid` field.');
    }
  } else {
    throw new DensityDecodeError('Unsupported density payload type.');
  }

  if (rawValues.length !== expectedCells) {
    throw new DensityDecodeError(
      `Density length mismatch: expected ${expectedCells} cells (${width}x${height}), got ${rawValues.length}.`,
    );
  }

  const cellAreaM2 = cell_m * cell_m;
  const ppm2 = new Float32Array(expectedCells);
  let peakPpm2 = 0;
  let totalPeople = 0;

  for (let i = 0; i < expectedCells; i++) {
    const raw = rawValues[i];
    if (!Number.isFinite(raw)) {
      throw new DensityDecodeError(`Non-finite density value at cell index ${i}: ${raw}`);
    }
    const clamped = raw < 0 ? 0 : raw;
    const densityPpm2 = sourceUnits === 'people_per_cell' ? clamped / cellAreaM2 : clamped;
    ppm2[i] = densityPpm2;
    if (densityPpm2 > peakPpm2) peakPpm2 = densityPpm2;
    totalPeople += densityPpm2 * cellAreaM2;
  }

  return {
    t: frameT,
    width,
    height,
    cell_m,
    units: 'ppm2',
    sourceUnits,
    data: ppm2,
    peakPpm2,
    totalPeople,
    flowVectors: explicitFlow ?? deriveGradientFlow(ppm2, width, height),
  };
}
