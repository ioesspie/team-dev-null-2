import type {
  AdZoneMetrics,
  AlertItem,
  DensityFrame,
  GridPoint,
  RouteAlternative,
  RouteResponse,
  TimelineSparkPoint,
  Venue,
  ZoneMetrics,
} from '../types/contracts';
import { APP_CONFIG } from './config';
import { decodeDensityPayload } from './densityDecoder';
import { validateRouteResponse } from './routeValidator';
import type { TidewatchApiAdapter } from './types';

export class ApiError extends Error {
  readonly status?: number;
  readonly endpoint: string;

  constructor(endpoint: string, message: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.endpoint = endpoint;
  }
}

function normalizeWalkableMask(
  raw: unknown,
  width: number,
  height: number,
): Uint8Array {
  const total = width * height;
  const out = new Uint8Array(total);
  if (Array.isArray(raw)) {
    if (raw.length === height && Array.isArray(raw[0])) {
      let idx = 0;
      for (let y = 0; y < height; y++) {
        const row = raw[y] as number[];
        for (let x = 0; x < width; x++) {
          out[idx++] = row[x] ? 1 : 0;
        }
      }
      return out;
    }
    for (let i = 0; i < Math.min(total, raw.length); i++) {
      out[i] = raw[i] ? 1 : 0;
    }
    return out;
  }
  out.fill(1);
  return out;
}

function normalizeRoutePayload(
  raw: Record<string, unknown>,
  incident: { x: number; y: number },
  t: number,
  venue: Venue,
  fallbackEntryId?: string,
): RouteResponse {
  const entryId =
    typeof raw.entry_id === 'string'
      ? raw.entry_id
      : typeof raw.from === 'string'
        ? raw.from
        : fallbackEntryId || venue.emergency.entries[0]?.id || 'entry_unknown';

  const entryObj = venue.emergency.entries.find((e) => e.id === entryId);
  const path = Array.isArray(raw.path) ? (raw.path as GridPoint[]) : [];
  const rawAlts = Array.isArray(raw.alternatives)
    ? (raw.alternatives as Record<string, unknown>[])
    : [];

  const alternatives: RouteAlternative[] = rawAlts.map((alt, idx) => {
    const altEntryId =
      typeof alt.entry_id === 'string'
        ? alt.entry_id
        : typeof alt.from === 'string'
          ? alt.from
          : entryId;
    const altEntry = venue.emergency.entries.find((e) => e.id === altEntryId);
    const altPath = Array.isArray(alt.path) ? (alt.path as GridPoint[]) : [];
    return {
      id: typeof alt.id === 'string' ? alt.id : `alt-${idx + 1}`,
      label:
        typeof alt.label === 'string'
          ? alt.label
          : altEntry?.name || `Alternative ${idx + 1}`,
      entry_id: altEntryId,
      entry_name: altEntry?.name || altEntryId,
      path: altPath,
      length_m: Number(alt.length_m ?? 0),
      eta_s: Number(alt.eta_s ?? 0),
      max_ppm2_on_path: Number(alt.max_ppm2_on_path ?? 0),
      valid: alt.valid !== false && altPath.length >= 2,
      invalid_reason: typeof alt.invalid_reason === 'string' ? alt.invalid_reason : undefined,
    };
  });

  const route: RouteResponse = {
    incident,
    t: typeof raw.t === 'number' ? raw.t : t,
    entry_id: entryId,
    entry_name: entryObj?.name || entryId,
    path,
    length_m: Number(raw.length_m ?? 0),
    eta_s: Number(raw.eta_s ?? 0),
    max_ppm2_on_path: Number(raw.max_ppm2_on_path ?? 0),
    valid: raw.valid !== false && path.length >= 2,
    invalid_reason: typeof raw.invalid_reason === 'string' ? raw.invalid_reason : undefined,
    alternatives,
  };

  return validateRouteResponse(route, venue, t);
}

export class LiveApiAdapter implements TidewatchApiAdapter {
  readonly mode = 'live' as const;
  private readonly baseUrl: string;

  constructor(baseUrl = APP_CONFIG.apiBaseUrl) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private async fetchJson<T>(
    path: string,
    init?: RequestInit,
  ): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: {
          Accept: 'application/json',
          ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
          ...(init?.headers ?? {}),
        },
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      throw new ApiError(path, `Network error contacting ${url}: ${(err as Error).message}`);
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => res.statusText);
      throw new ApiError(path, `HTTP ${res.status} on ${path}: ${detail}`, res.status);
    }
    return (await res.json()) as T;
  }

  async getVenue(signal?: AbortSignal): Promise<Venue> {
    const raw = await this.fetchJson<Record<string, unknown>>('/venue', { signal });
    const width = Number(raw.width);
    const height = Number(raw.height);
    const cell_m = Number(raw.cell_m);
    if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(cell_m)) {
      throw new ApiError('/venue', 'Invalid venue dimensions returned by backend.');
    }
    const emergencyRaw = (raw.emergency ?? {}) as Record<string, unknown>;
    return {
      id: typeof raw.id === 'string' ? raw.id : 'venue-live',
      name: typeof raw.name === 'string' ? raw.name : 'Beach Please 2027',
      subtitle: typeof raw.subtitle === 'string' ? raw.subtitle : 'Coastal Venue',
      version: typeof raw.version === 'number' ? raw.version : undefined,
      width,
      height,
      cell_m,
      walkable_mask: normalizeWalkableMask(raw.walkable_mask, width, height),
      zones: Array.isArray(raw.zones) ? (raw.zones as Venue['zones']) : [],
      emergency: {
        entries: Array.isArray(emergencyRaw.entries)
          ? (emergencyRaw.entries as Venue['emergency']['entries'])
          : [],
        medical_posts: Array.isArray(emergencyRaw.medical_posts)
          ? (emergencyRaw.medical_posts as Venue['emergency']['medical_posts'])
          : [],
        corridors: Array.isArray(emergencyRaw.corridors)
          ? (emergencyRaw.corridors as Venue['emergency']['corridors'])
          : [],
      },
      cameras: Array.isArray(raw.cameras) ? (raw.cameras as Venue['cameras']) : [],
      gates_open_min: typeof raw.gates_open_min === 'number' ? raw.gates_open_min : 20 * 60,
    };
  }

  async getTimeline(signal?: AbortSignal): Promise<number[]> {
    const data = await this.fetchJson<unknown>('/timeline', { signal });
    if (Array.isArray(data)) {
      return data.map(Number).filter(Number.isFinite);
    }
    if (data && typeof data === 'object' && Array.isArray((data as { timestamps?: unknown }).timestamps)) {
      return ((data as { timestamps: unknown[] }).timestamps).map(Number).filter(Number.isFinite);
    }
    throw new ApiError('/timeline', 'Unexpected timeline response shape.');
  }

  async getTimelineOverview(signal?: AbortSignal): Promise<TimelineSparkPoint[]> {
    const timeline = await this.getTimeline(signal);
    // Optional fast summary endpoint if backend exposes it; otherwise build minimal neutral points
    try {
      const summary = await this.fetchJson<TimelineSparkPoint[]>('/timeline/summary', { signal });
      if (Array.isArray(summary) && summary.length > 0) return summary;
    } catch {
      // Fallback: populate sparkline placeholders cleanly until frames load
    }
    return timeline.map((t) => ({
      t,
      peakPpm2: 0,
      totalAttendance: 0,
      alertCount: 0,
    }));
  }

  async getDensity(t: number, venue: Venue, signal?: AbortSignal): Promise<DensityFrame> {
    const path = `/density?t=${encodeURIComponent(t)}`;
    const url = `${this.baseUrl}${path}`;
    let res: Response;
    try {
      res = await fetch(url, {
        signal,
        headers: { Accept: 'application/octet-stream, application/json' },
      });
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err;
      throw new ApiError(path, `Network error fetching density: ${(err as Error).message}`);
    }
    if (!res.ok) {
      throw new ApiError(path, `HTTP ${res.status} on ${path}`, res.status);
    }

    const contentType = res.headers.get('content-type') || '';
    const payload = contentType.includes('application/json')
      ? await res.json()
      : await res.arrayBuffer();

    return decodeDensityPayload(payload, {
      expectedT: t,
      width: venue.width,
      height: venue.height,
      cell_m: venue.cell_m,
      defaultSourceUnits: APP_CONFIG.densitySourceUnits,
    });
  }

  async getZones(t: number, signal?: AbortSignal): Promise<ZoneMetrics[]> {
    const data = await this.fetchJson<ZoneMetrics[]>(`/zones?t=${encodeURIComponent(t)}`, { signal });
    if (!Array.isArray(data)) {
      throw new ApiError('/zones', 'Expected array of zone metrics.');
    }
    return data;
  }

  async getAlerts(t: number, signal?: AbortSignal): Promise<AlertItem[]> {
    const data = await this.fetchJson<AlertItem[]>(`/alerts?t=${encodeURIComponent(t)}`, { signal });
    if (!Array.isArray(data)) {
      throw new ApiError('/alerts', 'Expected array of alerts.');
    }
    return data.map((a, idx) => ({
      ...a,
      id: a.id || `${a.kind}-${a.zone_id ?? idx}-${t}`,
      t: typeof a.t === 'number' ? a.t : t,
    }));
  }

  async getRoute(
    entryId: string,
    x: number,
    y: number,
    t: number,
    venue: Venue,
    signal?: AbortSignal,
  ): Promise<RouteResponse> {
    const path = `/route?from=${encodeURIComponent(entryId)}&to=${encodeURIComponent(`${x},${y}`)}&t=${encodeURIComponent(t)}`;
    const raw = await this.fetchJson<Record<string, unknown>>(path, { signal });
    return normalizeRoutePayload(raw, { x, y }, t, venue, entryId);
  }

  async postIncident(
    x: number,
    y: number,
    t: number,
    venue: Venue,
    signal?: AbortSignal,
  ): Promise<RouteResponse> {
    const raw = await this.fetchJson<Record<string, unknown>>('/incident', {
      method: 'POST',
      body: JSON.stringify({ x, y, t }),
      signal,
    });
    return normalizeRoutePayload(raw, { x, y }, t, venue);
  }

  async getAds(fromT: number, toT: number, signal?: AbortSignal): Promise<AdZoneMetrics[]> {
    const path = `/ads?from=${encodeURIComponent(fromT)}&to=${encodeURIComponent(toT)}`;
    const data = await this.fetchJson<AdZoneMetrics[]>(path, { signal });
    if (!Array.isArray(data)) {
      throw new ApiError('/ads', 'Expected array of ad metrics.');
    }
    return data;
  }
}
