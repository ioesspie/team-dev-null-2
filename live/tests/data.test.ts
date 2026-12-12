import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CELL_AREA_M2,
  GRID_CELLS,
  GRID_H,
  GRID_W,
  cellValueToPplM2,
} from '../src/constants';
import { BEACH_PLEASE_VENUE, buildCameraCoverageMask } from '../src/data/venue';
import { MockSource } from '../src/sources/MockSource';
import { ReplaySource, type FetchLike } from '../src/sources/ReplaySource';
import {
  encodeNpyFloat32,
  parseDensityGridNpy,
  parseNpyFloat32,
} from '../src/sources/npyParser';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixtureDir = path.resolve(__dirname, '../public/fixtures/default');

function makeFsFetch(rootDir: string): FetchLike {
  return async (url: string) => {
    const rel = url.replace(/^\/fixtures\/default\/?/, '');
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) {
      return {
        ok: false,
        status: 404,
        arrayBuffer: async () => new ArrayBuffer(0),
        json: async () => ({}),
      };
    }
    const buf = fs.readFileSync(full);
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () =>
        buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
      json: async () => JSON.parse(buf.toString('utf8')),
    };
  };
}

describe('ML Data Contract & NPY Parser', () => {
  it('encodes and decodes float32 [150, 200] NPY accurately', () => {
    const src = new Float32Array(GRID_CELLS);
    src[0] = 4.0;
    src[10 * GRID_W + 25] = 20.0; // 5.0 ppl/m²
    src[GRID_CELLS - 1] = 12.5;

    const encoded = encodeNpyFloat32(src, GRID_H, GRID_W);
    const decoded = parseDensityGridNpy(encoded);

    expect(decoded.length).toBe(GRID_CELLS);
    expect(decoded[0]).toBeCloseTo(4.0, 5);
    expect(decoded[10 * GRID_W + 25]).toBeCloseTo(20.0, 5);
    expect(decoded[GRID_CELLS - 1]).toBeCloseTo(12.5, 5);
  });

  it('rejects wrong grid dimensions', () => {
    const wrong = new Float32Array(10 * 10);
    const encoded = encodeNpyFloat32(wrong, 10, 10);
    expect(() => parseDensityGridNpy(encoded)).toThrow(/Invalid density grid dimensions/);
  });

  it('rejects malformed magic header', () => {
    const bad = new Uint8Array(64).buffer;
    expect(() => parseNpyFloat32(bad)).toThrow(/magic/i);
  });

  it('converts cell people counts to people/m² using CELL_AREA_M2 = 4.0', () => {
    expect(CELL_AREA_M2).toBe(4.0);
    expect(cellValueToPplM2(0)).toBe(0);
    expect(cellValueToPplM2(8.0)).toBe(2.0);
    expect(cellValueToPplM2(20.0)).toBe(5.0);
    expect(cellValueToPplM2(-3)).toBe(0);
    expect(cellValueToPplM2(Number.NaN)).toBe(0);
  });

  it('masks cells outside camera bounding boxes (end-exclusive)', () => {
    const mask = buildCameraCoverageMask(BEACH_PLEASE_VENUE);
    expect(mask.length).toBe(GRID_CELLS);
    // (0, 0) is outside all cameras
    expect(mask[0]).toBe(0);
    // SW backstage corner (10, 130) is outside all cameras
    expect(mask[130 * GRID_W + 10]).toBe(0);
    // End-exclusive boundary check for cam-nw-stage-a [6, 8, 134, 62]
    expect(mask[8 * GRID_W + 6]).toBe(1);
    expect(mask[7 * GRID_W + 6]).toBe(0);
    // (194, 50) is outside all cameras (x1 = 194 is end-exclusive)
    expect(mask[50 * GRID_W + 194]).toBe(0);
  });

  it('loads real .npy replay fixtures and handles missing ticks safely', async () => {
    const source = new ReplaySource('/fixtures/default', makeFsFetch(fixtureDir));
    await source.init();
    expect(source.getTickCount()).toBeGreaterThanOrEqual(8);

    const tick19 = await source.getTick(19);
    expect(tick19.width).toBe(GRID_W);
    expect(tick19.height).toBe(GRID_H);
    expect(tick19.grid.length).toBe(GRID_CELLS);
    expect(tick19.festivalTime).toBe('21:35');
    expect(tick19.summary!.peakDensity).toBeGreaterThanOrEqual(5.0);

    // Missing tick file in a broken source throws a clean error instead of crashing
    const broken = new ReplaySource('/fixtures/missing', makeFsFetch(fixtureDir));
    await expect(broken.init()).rejects.toThrow(/Failed to load replay report/);
  });

  it('MockSource initializes 43 ticks (20:00 -> 23:30) deterministically', async () => {
    const mock = new MockSource(BEACH_PLEASE_VENUE);
    await mock.init();
    expect(mock.getTickCount()).toBe(43);
    const t0 = await mock.getTick(0);
    const t19 = await mock.getTick(19);
    const t42 = await mock.getTick(42);
    expect(t0.festivalTime).toBe('20:00');
    expect(t19.festivalTime).toBe('21:35');
    expect(t42.festivalTime).toBe('23:30');
    expect(t19.summary!.peakDensity).toBeGreaterThanOrEqual(5.0);
  });
});
