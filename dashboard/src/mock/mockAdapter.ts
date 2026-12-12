import type {
  AdZoneMetrics,
  AlertItem,
  DensityFrame,
  RouteResponse,
  TimelineSparkPoint,
  Venue,
  ZoneMetrics,
} from '../types/contracts';
import type { TidewatchApiAdapter } from '../api/types';
import { computeMockEmergencyRoute } from './astarRouter';
import {
  computeMockAds,
  computeMockAlerts,
  computeMockTimelineOverview,
  computeMockZoneMetrics,
  generateMockDensityFrame,
} from './densityGenerator';
import { createMockVenue, getMockTimeline } from './venueData';

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
}

/**
 * Fully offline Mock API adapter implementing the exact same contract as `LiveApiAdapter`.
 * Zero mock logic ever leaks into UI components.
 */
export class MockApiAdapter implements TidewatchApiAdapter {
  readonly mode = 'mock' as const;

  async getVenue(signal?: AbortSignal): Promise<Venue> {
    checkAborted(signal);
    return createMockVenue();
  }

  async getTimeline(signal?: AbortSignal): Promise<number[]> {
    checkAborted(signal);
    return getMockTimeline();
  }

  async getTimelineOverview(signal?: AbortSignal): Promise<TimelineSparkPoint[]> {
    checkAborted(signal);
    return computeMockTimelineOverview(createMockVenue());
  }

  async getDensity(t: number, venue: Venue, signal?: AbortSignal): Promise<DensityFrame> {
    checkAborted(signal);
    return generateMockDensityFrame(t, venue);
  }

  async getZones(t: number, signal?: AbortSignal): Promise<ZoneMetrics[]> {
    checkAborted(signal);
    return computeMockZoneMetrics(t, createMockVenue());
  }

  async getAlerts(t: number, signal?: AbortSignal): Promise<AlertItem[]> {
    checkAborted(signal);
    return computeMockAlerts(t, createMockVenue());
  }

  async getRoute(
    entryId: string,
    x: number,
    y: number,
    t: number,
    venue: Venue,
    signal?: AbortSignal,
  ): Promise<RouteResponse> {
    checkAborted(signal);
    const density = generateMockDensityFrame(t, venue);
    return computeMockEmergencyRoute(x, y, t, venue, density, entryId);
  }

  async postIncident(
    x: number,
    y: number,
    t: number,
    venue: Venue,
    signal?: AbortSignal,
  ): Promise<RouteResponse> {
    checkAborted(signal);
    const density = generateMockDensityFrame(t, venue);
    return computeMockEmergencyRoute(x, y, t, venue, density);
  }

  async getAds(fromT: number, toT: number, signal?: AbortSignal): Promise<AdZoneMetrics[]> {
    checkAborted(signal);
    return computeMockAds(fromT, toT, createMockVenue());
  }
}
