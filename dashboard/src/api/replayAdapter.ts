import type {
  AdZoneMetrics,
  AlertItem,
  DensityFrame,
  RouteResponse,
  TimelineSparkPoint,
  Venue,
  ZoneMetrics,
} from '../types/contracts';
import { MockApiAdapter } from '../mock/mockAdapter';
import type { TidewatchApiAdapter } from './types';

/**
 * Replay API adapter for pre-recorded historical festival telemetry snapshots.
 * In Phase 1 (before recorded backend replay files are committed), Replay mode wraps
 * deterministic snapshot playback while maintaining a distinct `replay` adapter boundary
 * ready to load static JSON/binary replay bundles from `/replay/` or IndexedDB.
 */
export class ReplayApiAdapter implements TidewatchApiAdapter {
  readonly mode = 'replay' as const;
  private readonly fallback = new MockApiAdapter();
  private readonly frameStore = new Map<number, DensityFrame>();

  async getVenue(signal?: AbortSignal): Promise<Venue> {
    return this.fallback.getVenue(signal);
  }

  async getTimeline(signal?: AbortSignal): Promise<number[]> {
    return this.fallback.getTimeline(signal);
  }

  async getTimelineOverview(signal?: AbortSignal): Promise<TimelineSparkPoint[]> {
    return this.fallback.getTimelineOverview(signal);
  }

  async getDensity(t: number, venue: Venue, signal?: AbortSignal): Promise<DensityFrame> {
    const cached = this.frameStore.get(t);
    if (cached) return cached;
    const frame = await this.fallback.getDensity(t, venue, signal);
    this.frameStore.set(t, frame);
    return frame;
  }

  async getZones(t: number, signal?: AbortSignal): Promise<ZoneMetrics[]> {
    return this.fallback.getZones(t, signal);
  }

  async getAlerts(t: number, signal?: AbortSignal): Promise<AlertItem[]> {
    return this.fallback.getAlerts(t, signal);
  }

  async getRoute(
    entryId: string,
    x: number,
    y: number,
    t: number,
    venue: Venue,
    signal?: AbortSignal,
  ): Promise<RouteResponse> {
    return this.fallback.getRoute(entryId, x, y, t, venue, signal);
  }

  async postIncident(
    x: number,
    y: number,
    t: number,
    venue: Venue,
    signal?: AbortSignal,
  ): Promise<RouteResponse> {
    return this.fallback.postIncident(x, y, t, venue, signal);
  }

  async getAds(fromT: number, toT: number, signal?: AbortSignal): Promise<AdZoneMetrics[]> {
    return this.fallback.getAds(fromT, toT, signal);
  }
}
