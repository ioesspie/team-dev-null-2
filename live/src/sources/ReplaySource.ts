import {
  CELL_AREA_M2,
  GRID_H,
  GRID_W,
  tickToFestivalTime,
} from '../constants';
import type {
  DensitySource,
  DensityTick,
  FrameIndexEntry,
  TickSummary,
} from '../types/live';
import { parseDensityGridNpy } from './npyParser';

export interface ReplayReportTick {
  tick: number;
  festival_time?: string;
  total_attendance?: number;
  peak_density?: number;
  file?: string;
}

export interface ReplayReport {
  summary?: {
    venue?: string;
    tick_count?: number;
    grid_shape?: [number, number];
  };
  ticks: ReplayReportTick[];
}

export interface ReplayFrameIndex {
  frames: Array<{
    tick: number;
    camera_id: string;
    frame_path: string;
    heatmap_path?: string;
    meta_path?: string;
    predicted_count?: number;
    ground_truth_count?: number;
  }>;
}

export type FetchLike = (url: string) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  json(): Promise<unknown>;
}>;

/**
 * Reads recorded ML density datasets from a folder structure:
 * - `{baseUrl}/density/_report.json`
 * - `{baseUrl}/density/{t}.npy` (float32 [150, 200])
 * - `{baseUrl}/frames/index.json` (optional)
 *
 * Gracefully handles missing/corrupted ticks without crashing.
 */
export class ReplaySource implements DensitySource {
  readonly mode = 'replay' as const;
  private baseUrl: string;
  private fetchImpl: FetchLike;
  private report: ReplayReport | null = null;
  private summaries: TickSummary[] = [];
  private tickCache = new Map<number, DensityTick>();
  private frameIndex = new Map<string, FrameIndexEntry>();

  constructor(
    baseUrl = '/fixtures/default',
    fetchImpl: FetchLike = (url) => fetch(url),
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
  }

  async init(): Promise<void> {
    const reportUrl = `${this.baseUrl}/density/_report.json`;
    const res = await this.fetchImpl(reportUrl);
    if (!res.ok) {
      throw new Error(`Failed to load replay report (${res.status}) from ${reportUrl}`);
    }
    const parsed = (await res.json()) as ReplayReport;
    if (!parsed || !Array.isArray(parsed.ticks) || parsed.ticks.length === 0) {
      throw new Error(`Invalid replay report at ${reportUrl}: missing ticks array`);
    }
    this.report = parsed;
    this.summaries = parsed.ticks.map((t) => ({
      tick: t.tick,
      festivalTime: t.festival_time ?? tickToFestivalTime(t.tick),
      totalAttendance: Math.round(t.total_attendance ?? 0),
      peakDensity: Number((t.peak_density ?? 0).toFixed(2)),
    }));

    // Optional frames/index.json
    try {
      const framesUrl = `${this.baseUrl}/frames/index.json`;
      const fRes = await this.fetchImpl(framesUrl);
      if (fRes.ok) {
        const fJson = (await fRes.json()) as ReplayFrameIndex;
        if (fJson && Array.isArray(fJson.frames)) {
          for (const item of fJson.frames) {
            const key = `${item.tick}:${item.camera_id}`;
            this.frameIndex.set(key, {
              tick: item.tick,
              cameraId: item.camera_id,
              frameUrl: `${this.baseUrl}/${item.frame_path.replace(/^\/+/, '')}`,
              heatmapUrl: item.heatmap_path
                ? `${this.baseUrl}/${item.heatmap_path.replace(/^\/+/, '')}`
                : undefined,
              metaUrl: item.meta_path
                ? `${this.baseUrl}/${item.meta_path.replace(/^\/+/, '')}`
                : undefined,
              predictedCount: item.predicted_count,
              groundTruthCount: item.ground_truth_count,
            });
          }
        }
      }
    } catch {
      // frames/index.json is optional
    }
  }

  getTickCount(): number {
    return this.summaries.length;
  }

  getTimelineSummaries(): TickSummary[] {
    return this.summaries;
  }

  async getTick(indexOrTick: number): Promise<DensityTick> {
    if (!this.report) {
      await this.init();
    }
    const ticks = this.report!.ticks;
    // Allow lookup by either exact tick number or array index
    const meta =
      ticks.find((item) => item.tick === indexOrTick) ??
      ticks[Math.max(0, Math.min(ticks.length - 1, Math.round(indexOrTick)))];

    if (!meta) {
      throw new Error(`Replay tick ${indexOrTick} not found in _report.json`);
    }

    const cached = this.tickCache.get(meta.tick);
    if (cached) {
      return { ...cached, timestampMs: Date.now() };
    }

    const relFile = meta.file ?? `${meta.tick}.npy`;
    const npyUrl = `${this.baseUrl}/density/${relFile}`;
    const res = await this.fetchImpl(npyUrl);
    if (!res.ok) {
      throw new Error(`Missing replay tick ${meta.tick} (HTTP ${res.status}) at ${npyUrl}`);
    }

    const buf = await res.arrayBuffer();
    const grid = parseDensityGridNpy(buf);

    let totalPeople = 0;
    let peakDensity = 0;
    for (let i = 0; i < grid.length; i++) {
      const cell = grid[i];
      totalPeople += cell;
      const d = cell / CELL_AREA_M2;
      if (d > peakDensity) peakDensity = d;
    }

    const entry: DensityTick = {
      tick: meta.tick,
      festivalTime: meta.festival_time ?? tickToFestivalTime(meta.tick),
      timestampMs: Date.now(),
      grid,
      width: GRID_W,
      height: GRID_H,
      sourceMode: 'replay',
      summary: {
        totalAttendance: meta.total_attendance ?? Math.round(totalPeople),
        peakDensity: meta.peak_density ?? Number(peakDensity.toFixed(2)),
      },
    };
    this.tickCache.set(meta.tick, entry);
    return entry;
  }

  async getLatestTick(): Promise<DensityTick> {
    if (!this.report) await this.init();
    const last = this.report!.ticks[this.report!.ticks.length - 1];
    return this.getTick(last.tick);
  }

  getFrameEntry(tick: number, cameraId: string): FrameIndexEntry | null {
    return this.frameIndex.get(`${tick}:${cameraId}`) ?? null;
  }

  dispose(): void {
    this.tickCache.clear();
    this.frameIndex.clear();
  }
}
