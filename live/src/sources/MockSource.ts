import {
  BOTTLENECK_TICK,
  CELL_AREA_M2,
  CELL_M,
  GRID_CELLS,
  GRID_H,
  GRID_W,
  TIMELINE_TICK_COUNT,
  tickToFestivalTime,
} from '../constants';
import { BEACH_PLEASE_VENUE, buildCameraCoverageMask } from '../data/venue';
import type { DensitySource, DensityTick, FrameIndexEntry, TickSummary, VenueConfig } from '../types/live';

interface GaussianBlob {
  cx: number;
  cy: number;
  sx: number;
  sy: number;
  /** Peak density in people / m² */
  peakPplM2: number;
}

/**
 * Deterministic procedural crowd density generator for 20:00 -> 23:30 (43 ticks, 5-min step).
 *
 * Key operational arc:
 * - 20:00–21:00 (ticks 0..12): Warm-up. Crowds build at Stage A, Stage B, Arena C, Food Promenade.
 *   Central Spine (J) / Corridor C2 stays clear (~0.8–1.5 ppl/m²), making NW Fast Lane Gate -> C2
 *   the fastest emergency route into the central/south-central venue.
 * - 21:05–21:30 (ticks 13..18): Headliner pre-surge. Rapidly rising inflow into Central Spine (J)
 *   triggers bottleneck & 10-min corridor_blocked forecast alerts ahead of 21:35.
 * - 21:35–22:05 (ticks 19..25): Deterministic Headliner Bottleneck on Central Spine (J) / Corridor C2.
 *   Density across the C2 choke exceeds 5.0 ppl/m² (critical/impassable), forcing automatic A*
 *   emergency rerouting via Corridor C3 (Emil Costinescu St Gate).
 * - 22:10–23:30 (ticks 26..42): Crowd redistributes toward Eclipse Plaza, Stage E, and SE egress.
 */
export function generateMockGridForTick(
  tick: number,
  coverageMask: Uint8Array,
): { grid: Float32Array; totalAttendance: number; peakDensity: number } {
  const t = Math.max(0, Math.min(TIMELINE_TICK_COUNT - 1, Math.round(tick)));
  const progress = t / (TIMELINE_TICK_COUNT - 1); // 0..1

  // Overall festival attendance wave: rises from 0.35 at 20:00 -> 1.0 around 21:45 -> 0.55 at 23:30
  const eveningWave =
    0.35 + 0.65 * Math.exp(-Math.pow((t - 21) / 14, 2));

  // Headliner bottleneck surge centered around tick 19..23 (21:35..21:55)
  // Carefully tuned so:
  // - ticks 0..14: C2 density <= 1.2 ppl/m² (stewarded clear corridor)
  // - ticks 15..18: C2 rises monotonically from 1.9 -> 4.45 ppl/m² (triggers bottleneck + corridor_blocked forecast)
  // - tick 19 (21:35): C2 crosses 5.6+ ppl/m² across the full corridor width (impassable!)
  // - ticks 20..24: stays critical (5.3..6.0 ppl/m²), then eases after 22:05
  let c2Surge = 0;
  if (t >= 15 && t <= 28) {
    if (t < BOTTLENECK_TICK) {
      const ramp = [0, 0.75, 1.45, 2.25, 3.1]; // t=14..18 strictly monotonic, peak ~4.45 at t=18
      c2Surge = ramp[t - 14] ?? 0;
    } else if (t <= 23) {
      c2Surge = 5.45 + 0.45 * Math.sin(((t - BOTTLENECK_TICK) / 4) * Math.PI);
    } else {
      const k = 1 - (t - 23) / 6;
      c2Surge = Math.max(0, 5.1 * k);
    }
  }

  // East LIDL / Stage E corridor has active warm-up foot traffic before 21:30 (so NW->C2 clearly wins),
  // then thins out during the headliner set so Corridor C3 is cleanly passable at 21:35.
  const eastFootTraffic =
    t < 18 ? 3.15 - 0.03 * Math.abs(t - 10) : 1.45 + 0.35 * Math.exp(-Math.pow((t - 28) / 8, 2));

  const blobs: GaussianBlob[] = [
    // Main Stage A Bowl — massive headliner crowd
    {
      cx: 96,
      cy: 39,
      sx: 24,
      sy: 13,
      peakPplM2: 1.9 + 2.85 * eveningWave + (t >= 18 && t <= 24 ? 0.45 : 0),
    },
    // Essence Stage B Lawn
    {
      cx: 156,
      cy: 40,
      sx: 19,
      sy: 12,
      peakPplM2: 1.1 + 2.2 * Math.exp(-Math.pow((t - 16) / 13, 2)),
    },
    // Nibiru Arena C
    {
      cx: 44,
      cy: 75,
      sx: 14,
      sy: 15,
      peakPplM2: 1.0 + 2.1 * Math.exp(-Math.pow((t - 24) / 14, 2)),
    },
    // West VIP Zone
    {
      cx: 64,
      cy: 64,
      sx: 12,
      sy: 14,
      peakPplM2: 0.9 + 1.5 * eveningWave,
    },
    // North Food & Drinks Promenade (R)
    {
      cx: 134,
      cy: 25,
      sx: 16,
      sy: 8,
      peakPplM2: 1.2 + 1.9 * Math.exp(-Math.pow((t - 12) / 12, 2)),
    },
    // LIDL Zone (East) — moderate traffic early, clears during headliner so C3 is viable
    {
      cx: 166,
      cy: 68,
      sx: 16,
      sy: 12,
      peakPplM2: eastFootTraffic,
    },
    // Eclipse & Domes Plaza (Q/T)
    {
      cx: 103,
      cy: 111,
      sx: 22,
      sy: 13,
      peakPplM2: 1.1 + 2.4 * Math.exp(-Math.pow((t - 25) / 14, 2)),
    },
    // Stage E · hyPe Area
    {
      cx: 156,
      cy: 99,
      sx: 18,
      sy: 14,
      peakPplM2: t < 18 ? 2.65 : 0.9 + 1.9 * Math.exp(-Math.pow((t - 27) / 12, 2)),
    },
    // The Fool Stand-Up (D)
    {
      cx: 48,
      cy: 114,
      sx: 14,
      sy: 12,
      peakPplM2: 0.6 + 1.2 * Math.exp(-Math.pow((t - 15) / 15, 2)),
    },
    // NW Entrance & Fast Lane (arrival surge early, clears later)
    {
      cx: 30,
      cy: 26,
      sx: 14,
      sy: 10,
      peakPplM2: 0.5 + 1.8 * Math.exp(-Math.pow((t - 6) / 10, 2)),
    },
    // SE Gate · Henri Coandă (egress surge late evening)
    {
      cx: 168,
      cy: 130,
      sx: 16,
      sy: 9,
      peakPplM2: 0.5 + 2.3 * Math.pow(progress, 1.8),
    },
  ];

  // Central Spine (J) / Corridor C2 base + deterministic headliner bottleneck
  blobs.push({
    cx: 98,
    cy: 74,
    sx: 12.5,
    sy: 13.5,
    peakPplM2: 0.55 + 0.55 * eveningWave + c2Surge,
  });

  // Secondary choke lobes inside C2 barriers at 21:35+ to ensure solid impassable band across C2
  if (t >= BOTTLENECK_TICK && c2Surge > 1.0) {
    blobs.push({
      cx: 98,
      cy: 64,
      sx: 13.0,
      sy: 8.5,
      peakPplM2: c2Surge * 0.92,
    });
    blobs.push({
      cx: 98,
      cy: 83,
      sx: 13.0,
      sy: 8.0,
      peakPplM2: c2Surge * 0.85,
    });
  }

  const grid = new Float32Array(GRID_CELLS);
  let totalPeople = 0;
  let peakPplM2 = 0;

  for (let y = 0; y < GRID_H; y++) {
    const rowOff = y * GRID_W;
    for (let x = 0; x < GRID_W; x++) {
      const idx = rowOff + x;
      // Cells outside all camera bboxes have NO DATA (stored as 0 in grid, masked in UI/analytics)
      if (coverageMask[idx] === 0) {
        grid[idx] = 0;
        continue;
      }

      // Subtle deterministic ambient floor + spatial variation
      let densityPplM2 =
        0.18 +
        0.12 * eveningWave +
        0.06 * Math.sin(x * 0.17 + t * 0.25) * Math.cos(y * 0.19 - t * 0.18);

      for (let b = 0; b < blobs.length; b++) {
        const blob = blobs[b];
        const dx = (x - blob.cx) / blob.sx;
        const dy = (y - blob.cy) / blob.sy;
        const d2 = dx * dx + dy * dy;
        if (d2 < 9.0) {
          densityPplM2 += blob.peakPplM2 * Math.exp(-0.5 * d2);
        }
      }

      // Smooth Gaussian corridor modulation (no hard rectangular edges or dark chunks):
      // 1) During the 21:35 bottleneck (t=18..25), stewards keep Corridor C3 (east/south bypass)
      //    flowing smoothly by smoothly attenuating excess crowding along the C3 centerline.
      if (t >= 18 && t <= 25) {
        const dxC3 = (x - 162) / 22;
        const dyC3 = (y - 96) / 18;
        const c3Bell = Math.exp(-0.5 * (dxC3 * dxC3 + dyC3 * dyC3));
        if (c3Bell > 0.08) {
          const targetCap = 0.95 + (1 - c3Bell) * 2.4;
          densityPplM2 = Math.min(densityPplM2, targetCap);
        }
      }

      // 2) Before 21:30 (t < 15), stewards keep the NW Fast Lane -> Central Spine (C2) lane
      //    smoothly metered so NW->C2 is the optimal early route without sharp box artifacts.
      if (t < 15) {
        // Distance to C2 centerline segment from (12,18) -> (98,56) -> (98,96)
        const distTop =
          x >= 8 && x <= 104
            ? Math.abs(y - (18 + ((x - 12) / 86) * 38))
            : 999;
        const distSpine = y >= 48 && y <= 98 ? Math.abs(x - 98) : 999;
        const dLane = Math.min(distTop, distSpine);
        if (dLane < 22) {
          const laneBell = Math.exp(-0.5 * Math.pow(dLane / 10, 2));
          densityPplM2 = densityPplM2 * (1 - 0.72 * laneBell) + 0.55 * 0.72 * laneBell;
        }
        // Smooth warm-up foot-traffic swell across East/SE promenade before headliner pulls crowd north
        const dxSE = (x - 154) / 36;
        const dySE = (y - 104) / 32;
        const seBell = Math.exp(-0.5 * (dxSE * dxSE + dySE * dySE));
        densityPplM2 += 1.65 * seBell;
      }

      if (densityPplM2 < 0) densityPplM2 = 0;
      if (densityPplM2 > 6.8) densityPplM2 = 6.8;

      if (densityPplM2 > peakPplM2) peakPplM2 = densityPplM2;
      const cellPeople = densityPplM2 * CELL_AREA_M2;
      grid[idx] = cellPeople;
      totalPeople += cellPeople;
    }
  }

  return {
    grid,
    totalAttendance: Math.round(totalPeople),
    peakDensity: Number(peakPplM2.toFixed(2)),
  };
}

export function generateCustomVenueGridForTick(
  tick: number,
  venue: VenueConfig,
  coverageMask: Uint8Array,
): { grid: Float32Array; totalAttendance: number; peakDensity: number } {
  const t = Math.max(0, Math.min(TIMELINE_TICK_COUNT - 1, Math.round(tick)));
  const eveningWave = 0.35 + 0.65 * Math.exp(-Math.pow((t - 21) / 14, 2));
  const headlinerSurge = Math.exp(-Math.pow((t - 21) / 4.2, 2));

  const blobs: GaussianBlob[] = [];
  const cellM = venue.cellSizeM || CELL_M;

  // Crowd clusters in front of every Builder stage
  for (let i = 0; i < venue.cadLayout.stages.length; i++) {
    const st = venue.cadLayout.stages[i];
    const cx = (st.x + st.width * 0.5) / cellM;
    const cy = Math.min(GRID_H - 6, (st.y + st.height + 14) / cellM);
    const isMain = st.kind === 'main' || i === 0;
    const peak = isMain
      ? 2.2 * eveningWave + 3.4 * headlinerSurge
      : 1.8 * eveningWave + 1.1 * (1 - headlinerSurge * 0.4);
    blobs.push({
      cx,
      cy,
      sx: Math.max(10, (st.width / cellM) * 0.65),
      sy: Math.max(9, (st.height / cellM) * 0.9),
      peakPplM2: peak,
    });
  }

  // Secondary clusters at Builder ad spots / attractions
  for (const ad of venue.cadLayout.ad_spots) {
    blobs.push({
      cx: ad.x / cellM,
      cy: ad.y / cellM,
      sx: 9,
      sy: 9,
      peakPplM2: (0.9 + (ad.pull_strength ?? 0.5) * 1.1) * eveningWave,
    });
  }

  // Fallback center cluster if canvas is empty
  if (blobs.length === 0) {
    blobs.push({ cx: GRID_W * 0.5, cy: GRID_H * 0.5, sx: 22, sy: 18, peakPplM2: 3.2 * eveningWave });
  }

  const grid = new Float32Array(GRID_CELLS);
  let totalPeople = 0;
  let peakPplM2 = 0;

  for (let y = 0; y < GRID_H; y++) {
    const rowOff = y * GRID_W;
    for (let x = 0; x < GRID_W; x++) {
      const idx = rowOff + x;
      if (coverageMask[idx] === 0) {
        grid[idx] = 0;
        continue;
      }

      let densityPplM2 = 0.08 * eveningWave;
      for (let b = 0; b < blobs.length; b++) {
        const blob = blobs[b];
        const dx = (x - blob.cx) / blob.sx;
        const dy = (y - blob.cy) / blob.sy;
        const dist2 = dx * dx + dy * dy;
        if (dist2 < 10) {
          densityPplM2 += blob.peakPplM2 * Math.exp(-0.5 * dist2);
        }
      }

      if (densityPplM2 > 6.6) densityPplM2 = 6.6;
      if (densityPplM2 > peakPplM2) peakPplM2 = densityPplM2;
      const cellPeople = densityPplM2 * CELL_AREA_M2;
      grid[idx] = cellPeople;
      totalPeople += cellPeople;
    }
  }

  return {
    grid,
    totalAttendance: Math.round(totalPeople),
    peakDensity: Number(peakPplM2.toFixed(2)),
  };
}

export class MockSource implements DensitySource {
  readonly mode = 'mock' as const;
  private venue: VenueConfig;
  private coverageMask: Uint8Array;
  private cache = new Map<number, DensityTick>();
  private summaries: TickSummary[] = [];

  constructor(venue: VenueConfig = BEACH_PLEASE_VENUE) {
    this.venue = venue;
    this.coverageMask = buildCameraCoverageMask(venue);
  }

  private generateTick(t: number) {
    if (this.venue.id !== BEACH_PLEASE_VENUE.id) {
      return generateCustomVenueGridForTick(t, this.venue, this.coverageMask);
    }
    return generateMockGridForTick(t, this.coverageMask);
  }

  async init(): Promise<void> {
    if (this.summaries.length > 0) return;
    // Precompute timeline summaries deterministically (fast: 43 ticks)
    const list: TickSummary[] = [];
    for (let t = 0; t < TIMELINE_TICK_COUNT; t++) {
      const generated = this.generateTick(t);
      const festivalTime = tickToFestivalTime(t);
      list.push({
        tick: t,
        festivalTime,
        totalAttendance: generated.totalAttendance,
        peakDensity: generated.peakDensity,
      });
      this.cache.set(t, {
        tick: t,
        festivalTime,
        timestampMs: Date.now(),
        grid: generated.grid,
        width: GRID_W,
        height: GRID_H,
        sourceMode: 'mock',
        summary: {
          totalAttendance: generated.totalAttendance,
          peakDensity: generated.peakDensity,
        },
      });
    }
    this.summaries = list;
  }

  getTickCount(): number {
    return TIMELINE_TICK_COUNT;
  }

  getTimelineSummaries(): TickSummary[] {
    return this.summaries;
  }

  async getTick(tick: number): Promise<DensityTick> {
    if (this.summaries.length === 0) await this.init();
    const clamped = Math.max(0, Math.min(TIMELINE_TICK_COUNT - 1, Math.round(tick)));
    const cached = this.cache.get(clamped);
    if (cached) {
      return { ...cached, timestampMs: Date.now() };
    }
    const generated = this.generateTick(clamped);
    const entry: DensityTick = {
      tick: clamped,
      festivalTime: tickToFestivalTime(clamped),
      timestampMs: Date.now(),
      grid: generated.grid,
      width: GRID_W,
      height: GRID_H,
      sourceMode: 'mock',
      summary: {
        totalAttendance: generated.totalAttendance,
        peakDensity: generated.peakDensity,
      },
    };
    this.cache.set(clamped, entry);
    return entry;
  }

  async getLatestTick(): Promise<DensityTick> {
    return this.getTick(BOTTLENECK_TICK);
  }

  getFrameEntry(tick: number, cameraId: string): FrameIndexEntry | null {
    const cam = this.venue.cameras.find((c) => c.id === cameraId);
    if (!cam) return null;
    const cached = this.cache.get(Math.max(0, Math.min(TIMELINE_TICK_COUNT - 1, tick)));
    let predictedCount = 0;
    if (cached) {
      const [x0, y0, x1, y1] = cam.bbox;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          predictedCount += cached.grid[y * GRID_W + x];
        }
      }
    }
    const rounded = Math.round(predictedCount);
    return {
      tick,
      cameraId,
      frameUrl: '',
      predictedCount: rounded,
      groundTruthCount: Math.round(rounded * 0.97 + 14),
    };
  }

  dispose(): void {
    this.cache.clear();
  }
}
