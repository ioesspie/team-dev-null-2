#!/usr/bin/env node
/**
 * Generates a compact, genuine NumPy `.npy` (float32, shape [150, 200]) replay dataset
 * under `public/fixtures/default/` matching the Tidewatch ML data contract:
 *   - density/{t}.npy
 *   - density/_report.json
 *   - frames/index.json
 *
 * Includes 9 key ticks across the evening (20:30 -> 22:30, including 21:25, 21:30, 21:35, 21:40)
 * so REPLAY mode demonstrates both smooth playback and the deterministic C2 -> C3 reroute.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../public/fixtures/default');
const densityDir = path.join(outDir, 'density');
const framesDir = path.join(outDir, 'frames');

fs.mkdirSync(densityDir, { recursive: true });
fs.mkdirSync(framesDir, { recursive: true });

const GRID_W = 200;
const GRID_H = 150;
const CELL_AREA_M2 = 4.0;
const NPY_MAGIC = [0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59];

const CAMERAS = [
  { id: 'cam-nw-stage-a', bbox: [6, 8, 134, 62] },
  { id: 'cam-ne-stage-b', bbox: [124, 8, 194, 86] },
  { id: 'cam-central-j', bbox: [16, 52, 148, 104] },
  { id: 'cam-south-eclipse', bbox: [22, 96, 194, 144] },
];

const coverageMask = new Uint8Array(GRID_W * GRID_H);
for (const cam of CAMERAS) {
  const [x0, y0, x1, y1] = cam.bbox;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      coverageMask[y * GRID_W + x] = 1;
    }
  }
}

function tickToTime(t) {
  const mins = 20 * 60 + t * 5;
  const hh = Math.floor(mins / 60) % 24;
  const mm = mins % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function encodeNpy(float32) {
  const dict = `{'descr': '<f4', 'fortran_order': False, 'shape': (${GRID_H}, ${GRID_W}), }`;
  const unpadded = 10 + dict.length + 1;
  const padded = Math.ceil(unpadded / 64) * 64;
  const header = dict + ' '.repeat(padded - unpadded) + '\n';
  const headerBytes = Buffer.from(header, 'ascii');
  const buf = Buffer.alloc(padded + float32.byteLength);
  for (let i = 0; i < NPY_MAGIC.length; i++) buf[i] = NPY_MAGIC[i];
  buf[6] = 1;
  buf[7] = 0;
  buf.writeUInt16LE(headerBytes.length, 8);
  headerBytes.copy(buf, 10);
  for (let i = 0; i < float32.length; i++) {
    buf.writeFloatLE(float32[i], padded + i * 4);
  }
  return buf;
}

function buildGrid(t) {
  const eveningWave = 0.35 + 0.65 * Math.exp(-Math.pow((t - 21) / 14, 2));
  let c2Surge = 0;
  if (t >= 14 && t <= 28) {
    if (t < 19) {
      const k = (t - 13) / 6;
      c2Surge = 4.6 * Math.pow(k, 1.55);
    } else if (t <= 23) {
      c2Surge = 5.5 + 0.4 * Math.sin(((t - 19) / 4) * Math.PI);
    } else {
      c2Surge = Math.max(0, 5.1 * (1 - (t - 23) / 6));
    }
  }
  const eastTraffic = t < 18 ? 2.45 : 1.55;

  const blobs = [
    { cx: 96, cy: 39, sx: 24, sy: 13, peak: 1.9 + 2.85 * eveningWave },
    { cx: 156, cy: 40, sx: 19, sy: 12, peak: 1.1 + 2.1 * eveningWave },
    { cx: 44, cy: 75, sx: 14, sy: 15, peak: 1.0 + 1.9 * eveningWave },
    { cx: 64, cy: 64, sx: 12, sy: 14, peak: 0.9 + 1.4 * eveningWave },
    { cx: 134, cy: 25, sx: 16, sy: 8, peak: 1.2 + 1.6 * eveningWave },
    { cx: 166, cy: 68, sx: 16, sy: 12, peak: eastTraffic },
    { cx: 103, cy: 111, sx: 22, sy: 13, peak: 1.1 + 2.2 * eveningWave },
    { cx: 156, cy: 99, sx: 15, sy: 11, peak: 0.9 + 1.7 * eveningWave },
    { cx: 98, cy: 74, sx: 12.5, sy: 13.5, peak: 0.55 + 0.55 * eveningWave + c2Surge },
  ];
  if (c2Surge > 1.0) {
    blobs.push({ cx: 98, cy: 64, sx: 13.0, sy: 8.5, peak: c2Surge * 0.92 });
    blobs.push({ cx: 98, cy: 83, sx: 13.0, sy: 8.0, peak: c2Surge * 0.85 });
  }

  const grid = new Float32Array(GRID_W * GRID_H);
  let totalPeople = 0;
  let peakDensity = 0;

  for (let y = 0; y < GRID_H; y++) {
    for (let x = 0; x < GRID_W; x++) {
      const idx = y * GRID_W + x;
      if (coverageMask[idx] === 0) continue;
      let d = 0.2 + 0.1 * eveningWave;
      for (const b of blobs) {
        const dx = (x - b.cx) / b.sx;
        const dy = (y - b.cy) / b.sy;
        const d2 = dx * dx + dy * dy;
        if (d2 < 9) d += b.peak * Math.exp(-0.5 * d2);
      }
      if (t >= 18 && t <= 25 && x >= 136 && x <= 192 && y >= 72 && y <= 116) {
        d = Math.min(d, 2.3);
      }
      if (t < 15 && x >= 84 && x <= 112 && y >= 54 && y <= 94) {
        d = Math.min(d, 1.35);
      }
      d = Math.max(0, Math.min(6.6, d));
      if (d > peakDensity) peakDensity = d;
      const people = d * CELL_AREA_M2;
      grid[idx] = people;
      totalPeople += people;
    }
  }
  return { grid, totalAttendance: Math.round(totalPeople), peakDensity: Number(peakDensity.toFixed(2)) };
}

const selectedTicks = [6, 10, 14, 17, 18, 19, 20, 22, 26, 30];
const reportTicks = [];
const frameEntries = [];

for (const t of selectedTicks) {
  const { grid, totalAttendance, peakDensity } = buildGrid(t);
  const npyBuf = encodeNpy(grid);
  fs.writeFileSync(path.join(densityDir, `${t}.npy`), npyBuf);
  reportTicks.push({
    tick: t,
    festival_time: tickToTime(t),
    total_attendance: totalAttendance,
    peak_density: peakDensity,
    file: `${t}.npy`,
  });

  for (const cam of CAMERAS) {
    const [x0, y0, x1, y1] = cam.bbox;
    let camSum = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        camSum += grid[y * GRID_W + x];
      }
    }
    frameEntries.push({
      tick: t,
      camera_id: cam.id,
      frame_path: `frames/${cam.id}_t${t}.svg`,
      predicted_count: Math.round(camSum),
      ground_truth_count: Math.round(camSum * 0.96 + 18),
    });
  }
}

fs.writeFileSync(
  path.join(densityDir, '_report.json'),
  JSON.stringify(
    {
      summary: {
        venue: 'Beach, Please! · Costinești · Nibiru',
        tick_count: reportTicks.length,
        grid_shape: [GRID_H, GRID_W],
        dtype: 'float32',
        cell_size_m: 2.0,
      },
      ticks: reportTicks,
    },
    null,
    2,
  ),
);

fs.writeFileSync(
  path.join(framesDir, 'index.json'),
  JSON.stringify({ frames: frameEntries }, null, 2),
);

console.log(`Generated ${reportTicks.length} NPY replay ticks in ${outDir}`);
