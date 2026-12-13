import {
  CELL_AREA_M2,
  GRID_CELLS,
  GRID_H,
  GRID_W,
  SOURCE_OFFLINE_MS,
  SOURCE_STALE_MS,
  tickToFestivalTime,
} from '../constants';
import type {
  DensitySource,
  DensityTick,
  SourceStatus,
  TickSummary,
} from '../types/live';
import { parseDensityGridNpy } from './npyParser';

interface LiveJsonPayload {
  tick: number;
  timestamp?: string;
  festival_time?: string;
  shape?: [number, number];
  dtype?: string;
  encoding?: string;
  grid_b64?: string;
  grid?: number[];
  summary?: {
    total_attendance?: number;
    peak_density_ppl_m2?: number;
  };
}

function decodeBase64Float32(b64: string): Float32Array {
  const binary = atob(b64);
  if (binary.length !== GRID_CELLS * 4) {
    throw new Error(
      `Invalid base64 grid payload: expected ${GRID_CELLS * 4} bytes, got ${binary.length}`,
    );
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const out = new Float32Array(GRID_CELLS);
  for (let i = 0; i < GRID_CELLS; i++) {
    const v = view.getFloat32(i * 4, true);
    out[i] = Number.isFinite(v) && v > 0 ? v : 0;
  }
  return out;
}

export function decodeLiveJsonPayload(payload: LiveJsonPayload): DensityTick {
  if (!payload || typeof payload.tick !== 'number') {
    throw new Error('Malformed live payload: missing numeric tick');
  }
  if (
    payload.shape &&
    (payload.shape[0] !== GRID_H || payload.shape[1] !== GRID_W)
  ) {
    throw new Error(
      `Invalid live grid shape: expected [${GRID_H}, ${GRID_W}], got [${payload.shape.join(', ')}]`,
    );
  }

  let grid: Float32Array;
  if (typeof payload.grid_b64 === 'string') {
    grid = decodeBase64Float32(payload.grid_b64);
  } else if (Array.isArray(payload.grid)) {
    if (payload.grid.length !== GRID_CELLS) {
      throw new Error(
        `Invalid live grid length: expected ${GRID_CELLS}, got ${payload.grid.length}`,
      );
    }
    grid = new Float32Array(GRID_CELLS);
    for (let i = 0; i < GRID_CELLS; i++) {
      const v = Number(payload.grid[i]);
      grid[i] = Number.isFinite(v) && v > 0 ? v : 0;
    }
  } else {
    throw new Error('Malformed live payload: expected grid_b64 or grid array');
  }

  let totalPeople = 0;
  let peakDensity = 0;
  for (let i = 0; i < grid.length; i++) {
    totalPeople += grid[i];
    const d = grid[i] / CELL_AREA_M2;
    if (d > peakDensity) peakDensity = d;
  }

  return {
    tick: payload.tick,
    festivalTime: payload.festival_time ?? tickToFestivalTime(payload.tick),
    timestampMs: payload.timestamp ? Date.parse(payload.timestamp) || Date.now() : Date.now(),
    grid,
    width: GRID_W,
    height: GRID_H,
    sourceMode: 'live',
    summary: {
      totalAttendance: payload.summary?.total_attendance ?? Math.round(totalPeople),
      peakDensity:
        payload.summary?.peak_density_ppl_m2 ?? Number(peakDensity.toFixed(2)),
    },
  };
}

/**
 * Connects to a live backend implementing `live/CONTRACT.md`
 * (`GET /density/latest`, `GET /density/{t}`, optional WebSocket push).
 * Tracks connection health (connected / stale / offline) and buffers received ticks
 * so operators can scrub backwards through live history.
 */
export class LiveSource implements DensitySource {
  readonly mode = 'live' as const;
  private baseUrl: string;
  private wsUrl: string;
  private ws: WebSocket | null = null;
  private history = new Map<number, DensityTick>();
  private summaries: TickSummary[] = [];
  private latestTickNum = 0;
  public lastSuccessMs = 0;
  public consecutiveFailures = 0;
  public lastError: string | null = null;

  constructor(
    baseUrl = import.meta.env?.VITE_LIVE_API_BASE_URL || 'http://localhost:3001',
    wsUrl = import.meta.env?.VITE_LIVE_WS_URL || '',
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.wsUrl = wsUrl.trim();
  }

  async init(): Promise<void> {
    this.lastError = null;
    if (this.wsUrl && typeof WebSocket !== 'undefined') {
      this.connectWs();
    }
  }

  private connectWs() {
    try {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          try {
            const parsed = decodeLiveJsonPayload(JSON.parse(ev.data) as LiveJsonPayload);
            this.recordTick(parsed);
          } catch (err) {
            this.lastError = err instanceof Error ? err.message : 'Invalid WS payload';
          }
        }
      };
      ws.onerror = () => {
        ws.close();
      };
    } catch {
      // HTTP polling fallback remains active
    }
  }

  private recordTick(tick: DensityTick) {
    this.lastSuccessMs = Date.now();
    this.consecutiveFailures = 0;
    this.lastError = null;
    this.history.set(tick.tick, tick);
    if (tick.tick >= this.latestTickNum) {
      this.latestTickNum = tick.tick;
    }

    const existingIdx = this.summaries.findIndex((s) => s.tick === tick.tick);
    const summary: TickSummary = {
      tick: tick.tick,
      festivalTime: tick.festivalTime,
      totalAttendance: tick.summary?.totalAttendance ?? 0,
      peakDensity: tick.summary?.peakDensity ?? 0,
    };
    if (existingIdx >= 0) {
      this.summaries[existingIdx] = summary;
    } else {
      this.summaries.push(summary);
      this.summaries.sort((a, b) => a.tick - b.tick);
    }
  }

  getHealthStatus(nowMs = Date.now()): SourceStatus {
    if (this.lastSuccessMs === 0) {
      return this.consecutiveFailures > 0 ? 'offline' : 'stale';
    }
    const age = nowMs - this.lastSuccessMs;
    if (this.consecutiveFailures >= 3 || age >= SOURCE_OFFLINE_MS) {
      return 'offline';
    }
    if (age >= SOURCE_STALE_MS) {
      return 'stale';
    }
    return 'connected';
  }

  getTickCount(): number {
    return this.summaries.length;
  }

  getTimelineSummaries(): TickSummary[] {
    return this.summaries;
  }

  private async fetchEndpoint(url: string): Promise<DensityTick> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${url}`);
      }
      const ct = res.headers.get('content-type') ?? '';
      let tick: DensityTick;
      if (ct.includes('application/octet-stream')) {
        const buf = await res.arrayBuffer();
        const grid = parseDensityGridNpy(buf);
        const tickNum = Number(res.headers.get('X-Tidewatch-Tick') ?? this.latestTickNum + 1);
        const festTime =
          res.headers.get('X-Tidewatch-Festival-Time') ?? tickToFestivalTime(tickNum);
        let total = 0;
        let peak = 0;
        for (let i = 0; i < grid.length; i++) {
          total += grid[i];
          const d = grid[i] / CELL_AREA_M2;
          if (d > peak) peak = d;
        }
        tick = {
          tick: tickNum,
          festivalTime: festTime,
          timestampMs: Date.now(),
          grid,
          width: GRID_W,
          height: GRID_H,
          sourceMode: 'live',
          summary: {
            totalAttendance: Math.round(total),
            peakDensity: Number(peak.toFixed(2)),
          },
        };
      } else {
        const json = (await res.json()) as LiveJsonPayload;
        tick = decodeLiveJsonPayload(json);
      }
      this.recordTick(tick);
      return tick;
    } catch (err) {
      this.consecutiveFailures += 1;
      const msg =
        err instanceof Error
          ? err.name === 'AbortError'
            ? `Timed out connecting to ${url}`
            : err.message
          : 'Unknown live source error';
      this.lastError = msg;
      throw new Error(msg);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchRustDensityAt(tSec: number, base = this.baseUrl): Promise<DensityTick> {
    const url = `${base}/density?t=${encodeURIComponent(String(tSec))}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    const ct = res.headers.get('content-type') ?? '';
    const grid = new Float32Array(GRID_CELLS);

    if (ct.includes('application/json')) {
      const payload = (await res.json()) as {
        t?: number;
        width?: number;
        height?: number;
        units?: string;
        data?: number[] | number[][];
      };
      const srcW = payload.width ?? GRID_W;
      const srcH = payload.height ?? GRID_H;
      const isPpm2 = payload.units === 'ppm2';
      const flat = Array.isArray(payload.data)
        ? Array.isArray(payload.data[0])
          ? (payload.data as number[][]).flat()
          : (payload.data as number[])
        : [];
      for (let y = 0; y < GRID_H; y++) {
        const sy = Math.min(srcH - 1, Math.floor((y / GRID_H) * srcH));
        for (let x = 0; x < GRID_W; x++) {
          const sx = Math.min(srcW - 1, Math.floor((x / GRID_W) * srcW));
          const raw = Number(flat[sy * srcW + sx] ?? 0);
          const ppl = Number.isFinite(raw) && raw > 0 ? (isPpm2 ? raw * CELL_AREA_M2 : raw) : 0;
          grid[y * GRID_W + x] = ppl;
        }
      }
    }

    let total = 0;
    let peak = 0;
    for (let i = 0; i < grid.length; i++) {
      total += grid[i];
      const d = grid[i] / CELL_AREA_M2;
      if (d > peak) peak = d;
    }

    const tick: DensityTick = {
      tick: Math.round(tSec),
      festivalTime: `T+${Math.round(tSec)}s`,
      timestampMs: Date.now(),
      grid,
      width: GRID_W,
      height: GRID_H,
      sourceMode: 'live',
      summary: {
        totalAttendance: Math.round(total),
        peakDensity: Number(peak.toFixed(2)),
      },
    };
    this.recordTick(tick);
    return tick;
  }

  private getFallbackBaseUrls(): string[] {
    const urls: string[] = [];
    if (typeof window !== 'undefined' && window.location?.origin?.startsWith('http')) {
      const origin = window.location.origin.replace(/\/+$/, '');
      if (origin && origin !== this.baseUrl) urls.push(origin);
    }
    if (this.baseUrl !== 'http://localhost:3001' && !urls.includes('http://localhost:3001')) {
      urls.push('http://localhost:3001');
    }
    return urls;
  }

  async getTick(tick: number): Promise<DensityTick> {
    const cached = this.history.get(tick);
    if (cached) return cached;
    try {
      return await this.fetchRustDensityAt(tick, this.baseUrl);
    } catch {
      try {
        return await this.fetchEndpoint(`${this.baseUrl}/density/${tick}`);
      } catch (primaryErr) {
        for (const fb of this.getFallbackBaseUrls()) {
          try {
            return await this.fetchRustDensityAt(tick, fb);
          } catch {
            // try next fallback
          }
        }
        throw primaryErr;
      }
    }
  }

  async getLatestTick(): Promise<DensityTick> {
    const tryRustTimeline = async (base: string): Promise<DensityTick | null> => {
      try {
        const tlRes = await fetch(`${base}/timeline`);
        if (tlRes.ok) {
          const tlJson = (await tlRes.json()) as number[] | { timestamps?: number[] };
          const arr = Array.isArray(tlJson) ? tlJson : tlJson.timestamps ?? [];
          const latestT = arr.length > 0 ? arr[arr.length - 1] : 0;
          return await this.fetchRustDensityAt(latestT, base);
        }
      } catch {
        // not available on this base
      }
      return null;
    };

    const primaryRust = await tryRustTimeline(this.baseUrl);
    if (primaryRust) return primaryRust;

    try {
      return await this.fetchEndpoint(`${this.baseUrl}/density/latest`);
    } catch (primaryErr) {
      for (const fb of this.getFallbackBaseUrls()) {
        const fbRust = await tryRustTimeline(fb);
        if (fbRust) return fbRust;
      }
      throw primaryErr;
    }
  }

  dispose(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.history.clear();
  }
}
