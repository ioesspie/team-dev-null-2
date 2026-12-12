import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiAdapter } from '../api/client';
import { APP_CONFIG } from '../api/config';
import type {
  AlertItem,
  DataMode,
  DensityFrame,
  RouteResponse,
  TimelineSparkPoint,
  Venue,
  ZoneMetrics,
} from '../types/contracts';

export interface IncidentPoint {
  x: number;
  y: number;
}

export function useTidewatchData() {
  const [dataMode, setDataMode] = useState<DataMode>(APP_CONFIG.dataMode);
  const [venue, setVenue] = useState<Venue | null>(null);
  const [timeline, setTimeline] = useState<number[]>([]);
  const [sparkline, setSparkline] = useState<TimelineSparkPoint[]>([]);

  // Default to 21:30 (5400s — Headliner start) so the initial view immediately showcases live alerts & bottlenecks
  const [currentTimeS, setCurrentTimeS] = useState<number>(90 * 60);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);

  const [densityFrame, setDensityFrame] = useState<DensityFrame | null>(null);
  const [zonesMetrics, setZonesMetrics] = useState<ZoneMetrics[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);

  const [venueLoading, setVenueLoading] = useState<boolean>(true);
  const [venueError, setVenueError] = useState<string | null>(null);
  const [frameError, setFrameError] = useState<string | null>(null);

  // Incident & Emergency Route state
  const [incident, setIncident] = useState<IncidentPoint | null>(null);
  const [activeRoute, setActiveRoute] = useState<RouteResponse | null>(null);
  const [selectedAlternativeId, setSelectedAlternativeId] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState<boolean>(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  // Monotonic sequence counters to eliminate async race conditions when scrubbing
  const frameSeqRef = useRef(0);
  const routeSeqRef = useRef(0);

  // 1. Load Venue + Timeline + Overview whenever dataMode changes
  useEffect(() => {
    const controller = new AbortController();
    const adapter = getApiAdapter(dataMode);

    setVenueLoading(true);
    setVenueError(null);
    setFrameError(null);
    setDensityFrame(null);
    setZonesMetrics([]);
    setAlerts([]);
    setActiveRoute(null);
    setRouteError(null);

    Promise.all([
      adapter.getVenue(controller.signal),
      adapter.getTimeline(controller.signal),
      adapter.getTimelineOverview(controller.signal),
    ])
      .then(([v, tl, sp]) => {
        if (controller.signal.aborted) return;
        setVenue(v);
        setTimeline(tl);
        setSparkline(sp);
        if (tl.length > 0) {
          // Keep 21:30 (5400s) if present in timeline; otherwise snap to nearest valid timestamp
          const preferred = 90 * 60;
          const closest = tl.reduce((prev, curr) =>
            Math.abs(curr - preferred) < Math.abs(prev - preferred) ? curr : prev,
          );
          setCurrentTimeS(closest);
        }
        setVenueLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setVenue(null);
        setVenueError(
          err instanceof Error
            ? err.message
            : 'Failed to load venue geometry from API.',
        );
        setVenueLoading(false);
      });

    return () => controller.abort();
  }, [dataMode]);

  // 2. Fetch synchronized Density + Zones + Alerts for currentTimeS (with strict race protection)
  useEffect(() => {
    if (!venue) return;
    const controller = new AbortController();
    const seq = ++frameSeqRef.current;
    const adapter = getApiAdapter(dataMode);

    setFrameError(null);

    Promise.all([
      adapter.getDensity(currentTimeS, venue, controller.signal),
      adapter.getZones(currentTimeS, controller.signal),
      adapter.getAlerts(currentTimeS, controller.signal),
    ])
      .then(([density, zones, activeAlerts]) => {
        if (controller.signal.aborted || seq !== frameSeqRef.current) return;
        setDensityFrame(density);
        setZonesMetrics(zones);
        setAlerts(activeAlerts);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        if (seq !== frameSeqRef.current) return;
        // Never silently retain stale data on backend failure
        setDensityFrame(null);
        setZonesMetrics([]);
        setAlerts([]);
        setFrameError(
          err instanceof Error ? err.message : 'Failed to fetch frame telemetry.',
        );
      });

    return () => controller.abort();
  }, [venue, currentTimeS, dataMode]);

  // 3. Automatically recalculate active emergency route whenever incident OR currentTimeS changes
  useEffect(() => {
    if (!venue || !incident) {
      setActiveRoute(null);
      setRouteError(null);
      setRouteLoading(false);
      return;
    }

    const controller = new AbortController();
    const seq = ++routeSeqRef.current;
    const adapter = getApiAdapter(dataMode);

    setRouteLoading(true);
    setRouteError(null);

    adapter
      .postIncident(incident.x, incident.y, currentTimeS, venue, controller.signal)
      .then((res) => {
        if (controller.signal.aborted || seq !== routeSeqRef.current) return;
        setActiveRoute(res);
        setRouteLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        if (seq !== routeSeqRef.current) return;
        // Never invent a fake route on backend failure
        setActiveRoute(null);
        setRouteError(
          err instanceof Error
            ? err.message
            : 'Emergency routing backend failed to respond.',
        );
        setRouteLoading(false);
      });

    return () => controller.abort();
  }, [venue, incident, currentTimeS, dataMode]);

  // 4. Playback interval (1x = 1 simulated minute per second, plus 0.5x / 2x)
  useEffect(() => {
    if (!isPlaying || timeline.length === 0) return;
    const minT = timeline[0];
    const maxT = timeline[timeline.length - 1];
    const intervalMs = Math.round(1000 / speed);

    const timer = window.setInterval(() => {
      setCurrentTimeS((prev) => {
        const next = prev + 60;
        if (next > maxT) {
          setIsPlaying(false);
          return maxT;
        }
        return Math.max(minT, next);
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [isPlaying, speed, timeline]);

  // Place medical incident with coordinate & walkability validation
  const placeIncident = useCallback(
    (gx: number, gy: number) => {
      if (!venue) return;
      if (gx < 0 || gx >= venue.width || gy < 0 || gy >= venue.height) {
        setIncident(null);
        setActiveRoute(null);
        setRouteError(
          `Selected point (${gx}, ${gy}) is outside venue bounds (0..${venue.width - 1}, 0..${venue.height - 1}). Click inside the walkable festival perimeter.`,
        );
        return;
      }
      if (venue.walkable_mask[gy * venue.width + gx] === 0) {
        setIncident(null);
        setActiveRoute(null);
        setRouteError(
          `Selected point (${Math.round(gx * venue.cell_m)}m, ${Math.round(gy * venue.cell_m)}m) falls inside a non-walkable structure or shoreline water. Place the incident on walkable venue terrain.`,
        );
        return;
      }
      setSelectedAlternativeId(null);
      setRouteError(null);
      setIncident({ x: gx, y: gy });
    },
    [venue],
  );

  const clearIncident = useCallback(() => {
    setIncident(null);
    setActiveRoute(null);
    setSelectedAlternativeId(null);
    setRouteError(null);
  }, []);

  const seekTo = useCallback(
    (t: number) => {
      if (timeline.length === 0) {
        setCurrentTimeS(t);
        return;
      }
      const minT = timeline[0];
      const maxT = timeline[timeline.length - 1];
      const clamped = Math.max(minT, Math.min(maxT, Math.round(t / 60) * 60));
      setCurrentTimeS(clamped);
    },
    [timeline],
  );

  const jumpPlus5Min = useCallback(() => {
    seekTo(currentTimeS + 5 * 60);
  }, [currentTimeS, seekTo]);

  const retryLoad = useCallback(() => {
    // Re-trigger load by cycling mode reference via fresh state tick
    setVenueLoading(true);
    setVenueError(null);
    const adapter = getApiAdapter(dataMode);
    Promise.all([
      adapter.getVenue(),
      adapter.getTimeline(),
      adapter.getTimelineOverview(),
    ])
      .then(([v, tl, sp]) => {
        setVenue(v);
        setTimeline(tl);
        setSparkline(sp);
        setVenueLoading(false);
      })
      .catch((err: unknown) => {
        setVenueError(err instanceof Error ? err.message : 'Retry failed.');
        setVenueLoading(false);
      });
  }, [dataMode]);

  return {
    dataMode,
    setDataMode,
    venue,
    timeline,
    sparkline,
    currentTimeS,
    seekTo,
    jumpPlus5Min,
    isPlaying,
    setIsPlaying,
    speed,
    setSpeed,
    densityFrame,
    zonesMetrics,
    alerts,
    venueLoading,
    venueError,
    frameError,
    retryLoad,
    incident,
    placeIncident,
    clearIncident,
    activeRoute,
    selectedAlternativeId,
    setSelectedAlternativeId,
    routeLoading,
    routeError,
  };
}
