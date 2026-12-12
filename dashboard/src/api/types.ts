import type {
  AdZoneMetrics,
  AlertItem,
  DataMode,
  DensityFrame,
  RouteResponse,
  TimelineSparkPoint,
  Venue,
  ZoneMetrics,
} from '../types/contracts';

export interface TidewatchApiAdapter {
  readonly mode: DataMode;

  getVenue(signal?: AbortSignal): Promise<Venue>;
  getTimeline(signal?: AbortSignal): Promise<number[]>;
  getTimelineOverview(signal?: AbortSignal): Promise<TimelineSparkPoint[]>;
  getDensity(t: number, venue: Venue, signal?: AbortSignal): Promise<DensityFrame>;
  getZones(t: number, signal?: AbortSignal): Promise<ZoneMetrics[]>;
  getAlerts(t: number, signal?: AbortSignal): Promise<AlertItem[]>;
  getRoute(
    entryId: string,
    x: number,
    y: number,
    t: number,
    venue: Venue,
    signal?: AbortSignal,
  ): Promise<RouteResponse>;
  postIncident(
    x: number,
    y: number,
    t: number,
    venue: Venue,
    signal?: AbortSignal,
  ): Promise<RouteResponse>;
  getAds(fromT: number, toT: number, signal?: AbortSignal): Promise<AdZoneMetrics[]>;
}
