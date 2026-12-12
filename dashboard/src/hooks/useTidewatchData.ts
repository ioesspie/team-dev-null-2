import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiAdapter } from '../api/client';
import { APP_CONFIG } from '../api/config';
import {
  computeVenueMockAlerts,
  computeVenueMockRoute,
  computeVenueMockTimelineOverview,
  computeVenueMockZoneMetrics,
  generateVenueMockDensityFrame,
  getMockTimeline,
} from '../mock/venueMockSim';
import type {
  AlertItem,
  DataMode,
  DensityFrame,
  RouteResponse,
  TimelineSparkPoint,
  Venue,
  ZoneMetrics,
} from '../types/contracts';

export type LiveSimSource = 'rust-live' | 'simulator-mock';

export interface IncidentPoint {
  x: number;
  y: number;
}

function resolveInitialDataMode(): DataMode {
  if (typeof window !== 'undefined') {
    try {
      const m = new URLSearchParams(window.location.search).get('mode');
      if (m === 'live' || m === 'replay' || m === 'mock') return m;
    } catch {
      // ignore
    }
  }
  return APP_CONFIG.dataMode;
}

export function useTidewatchData() {
  const [dataMode, setDataMode] = useState<DataMode>(resolveInitialDataMode);
  const [venue, setVenue] = useState<Venue | null>(null);
  const [timeline, setTimeline] = useState<number[]>([]);
  const [sparkline, setSparkline] = useState<TimelineSparkPoint[]>([]);

  // Default to 21:30 (5400s — Headliner start) in mock/replay; snaps to live head in live mode
  const [currentTimeS, setCurrentTimeS] = useState<number>(90 * 60);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [followLive, setFollowLive] = useState<boolean>(true);
  const [liveSyncTick, setLiveSyncTick] = useState<number>(0);
  const [sampleOverride, setSampleOverride] = useState<boolean>(false);
  const [liveSimSource, setLiveSimSource] = useState<LiveSimSource>('simulator-mock');
  const [reloadCounter, setReloadCounter] = useState<number>(0);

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

  // Monotonic sequence counters & live refs to eliminate async race conditions
  const frameSeqRef = useRef(0);
  const routeSeqRef = useRef(0);
  const venueRef = useRef<Venue | null>(null);
  venueRef.current = venue;
  const followLiveRef = useRef(followLive);
  followLiveRef.current = followLive;
  const currentTimeRef = useRef(currentTimeS);
  currentTimeRef.current = currentTimeS;
  const liveSimSourceRef = useRef(liveSimSource);
  liveSimSourceRef.current = liveSimSource;

  // Reset sampleOverride whenever switching away from LIVE mode
  useEffect(() => {
    if (dataMode !== 'live' && sampleOverride) {
      setSampleOverride(false);
    }
  }, [dataMode, sampleOverride]);

  // 1. Load Venue + Timeline + Overview whenever dataMode or sampleOverride changes
  useEffect(() => {
    const controller = new AbortController();

    setVenueLoading(true);
    setVenueError(null);
    setFrameError(null);
    setDensityFrame(null);
    setZonesMetrics([]);
    setAlerts([]);
    setActiveRoute(null);
    setRouteError(null);
    setIsPlaying(false);

    // Local Sample Overwrite inside LIVE mode (never touches the Rust Simulator's layout!)
    if (dataMode === 'live' && sampleOverride) {
      const mockAdapter = getApiAdapter('mock');
      Promise.all([
        mockAdapter.getVenue(controller.signal),
        mockAdapter.getTimeline(controller.signal),
        mockAdapter.getTimelineOverview(controller.signal),
      ])
        .then(([v, tl, sp]) => {
          if (controller.signal.aborted) return;
          setVenue(v);
          setTimeline(tl);
          setSparkline(sp);
          const preferred = 90 * 60;
          const closest = tl.reduce((prev, curr) =>
            Math.abs(curr - preferred) < Math.abs(prev - preferred) ? curr : prev,
          );
          setCurrentTimeS(closest);
          setLiveSyncTick((n) => n + 1);
          setVenueLoading(false);
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
          setVenueError(err instanceof Error ? err.message : 'Failed to load sample venue.');
          setVenueLoading(false);
        });
      return () => controller.abort();
    }

    const adapter = getApiAdapter(dataMode);
    if (dataMode === 'live') {
      setFollowLive(true);
    }

    Promise.all([
      adapter.getVenue(controller.signal),
      adapter.getTimeline(controller.signal),
      adapter.getTimelineOverview(controller.signal),
    ])
      .then(([v, tl, sp]) => {
        if (controller.signal.aborted) return;
        setVenue(v);
        if (dataMode === 'live') {
          const hasLiveStream = tl.length > 1;
          if (hasLiveStream) {
            setLiveSimSource('rust-live');
            setTimeline(tl);
            setSparkline(sp);
            setCurrentTimeS(tl[tl.length - 1]);
          } else {
            // Take the Simulator's exact venue JSON and generate a full mock simulation for it!
            const mockTl = getMockTimeline();
            const mockSp = computeVenueMockTimelineOverview(v);
            setLiveSimSource('simulator-mock');
            setTimeline(mockTl);
            setSparkline(mockSp);
            setCurrentTimeS(90 * 60);
          }
        } else {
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
        }
        setLiveSyncTick((n) => n + 1);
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
  }, [dataMode, sampleOverride, reloadCounter]);

  // 1b. Live Mode polling: sync Simulator venue JSON edits (venue.version) & live Rust stream
  useEffect(() => {
    if (dataMode !== 'live' || sampleOverride) return;
    let cancelled = false;
    let inFlight = false;
    let pollCount = 0;

    const pollOnce = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      const adapter = getApiAdapter('live');
      try {
        const [v, tl, sp] = await Promise.all([
          adapter.getVenue(),
          adapter.getTimeline(),
          adapter.getTimelineOverview(),
        ]);
        if (cancelled) return;

        const prevVenue = venueRef.current;
        const venueChanged =
          !prevVenue ||
          (typeof v.version === 'number' && v.version !== prevVenue.version) ||
          v.width !== prevVenue.width ||
          v.height !== prevVenue.height ||
          v.zones.length !== prevVenue.zones.length;

        const activeVenue = venueChanged ? v : prevVenue;
        if (venueChanged) {
          setVenue(v);
          setVenueError(null);
          setVenueLoading(false);
        }

        const hasLiveStream = tl.length > 1;
        if (hasLiveStream) {
          if (liveSimSourceRef.current !== 'rust-live') {
            setLiveSimSource('rust-live');
          }
          setTimeline(tl);
          setSparkline(sp);

          const latestT = tl[tl.length - 1];
          if (followLiveRef.current && activeVenue) {
            const seq = ++frameSeqRef.current;
            const [density, zones, activeAlerts] = await Promise.all([
              adapter.getDensity(latestT, activeVenue),
              adapter.getZones(latestT),
              adapter.getAlerts(latestT),
            ]);
            if (!cancelled && seq === frameSeqRef.current) {
              if (currentTimeRef.current !== latestT) {
                setCurrentTimeS(latestT);
              }
              setDensityFrame(density);
              setZonesMetrics(zones);
              setAlerts(activeAlerts);
              setFrameError(null);
            }
          }
        } else if (venueChanged || liveSimSourceRef.current === 'rust-live') {
          // Simulator was edited or reset -> refresh synthetic mock simulation on the Simulator's JSON
          setLiveSimSource('simulator-mock');
          setTimeline(getMockTimeline());
          setSparkline(computeVenueMockTimelineOverview(activeVenue));
          if (liveSimSourceRef.current === 'rust-live') {
            setCurrentTimeS(90 * 60);
          }
        }

        pollCount += 1;
        if (venueChanged || (hasLiveStream && pollCount % 2 === 0)) {
          setLiveSyncTick((n) => n + 1);
        }
      } catch {
        // Transient poll errors are tolerated; main error state is handled by explicit fetches
      } finally {
        inFlight = false;
      }
    };

    const timer = window.setInterval(() => {
      void pollOnce();
    }, 850);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [dataMode, sampleOverride]);

  // 2. Fetch synchronized Density + Zones + Alerts for currentTimeS (with strict race protection)
  useEffect(() => {
    if (!venue) return;
    const controller = new AbortController();
    const seq = ++frameSeqRef.current;

    setFrameError(null);

    // LIVE mode with local Sample Overwrite -> run offline MockApiAdapter (Simulator untouched!)
    if (dataMode === 'live' && sampleOverride) {
      const mockAdapter = getApiAdapter('mock');
      Promise.all([
        mockAdapter.getDensity(currentTimeS, venue, controller.signal),
        mockAdapter.getZones(currentTimeS, controller.signal),
        mockAdapter.getAlerts(currentTimeS, controller.signal),
      ])
        .then(([density, zones, activeAlerts]) => {
          if (controller.signal.aborted || seq !== frameSeqRef.current) return;
          setDensityFrame(density);
          setZonesMetrics(zones);
          setAlerts(activeAlerts);
        })
        .catch(() => {});
      return () => controller.abort();
    }

    // LIVE mode with Simulator venue JSON + generated mock simulation
    if (dataMode === 'live' && liveSimSource === 'simulator-mock') {
      const density = generateVenueMockDensityFrame(currentTimeS, venue);
      const zones = computeVenueMockZoneMetrics(currentTimeS, venue, density);
      const activeAlerts = computeVenueMockAlerts(currentTimeS, venue, density, zones);
      setDensityFrame(density);
      setZonesMetrics(zones);
      setAlerts(activeAlerts);
      return () => controller.abort();
    }

    const adapter = getApiAdapter(dataMode);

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
  }, [venue, currentTimeS, dataMode, sampleOverride, liveSimSource]);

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

    setRouteLoading(true);
    setRouteError(null);

    if (dataMode === 'live' && sampleOverride) {
      getApiAdapter('mock')
        .postIncident(incident.x, incident.y, currentTimeS, venue, controller.signal)
        .then((res) => {
          if (controller.signal.aborted || seq !== routeSeqRef.current) return;
          setActiveRoute(res);
          setRouteLoading(false);
        })
        .catch(() => {});
      return () => controller.abort();
    }

    if (dataMode === 'live' && liveSimSource === 'simulator-mock') {
      const res = computeVenueMockRoute(incident.x, incident.y, currentTimeS, venue);
      setActiveRoute(res);
      setRouteLoading(false);
      return () => controller.abort();
    }

    const adapter = getApiAdapter(dataMode);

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
  }, [venue, incident, currentTimeS, dataMode, sampleOverride, liveSimSource]);

  // 4. Playback interval (mock/replay/simulator-mock: 1 min/sec; rust-live: step through recorded frames)
  useEffect(() => {
    if (!isPlaying || timeline.length === 0) return;
    const minT = timeline[0];
    const maxT = timeline[timeline.length - 1];
    const intervalMs = Math.round(1000 / speed);

    const timer = window.setInterval(() => {
      setCurrentTimeS((prev) => {
        if (dataMode === 'live' && !sampleOverride && liveSimSource === 'rust-live') {
          const nextIdx = timeline.findIndex((ts) => ts > prev);
          if (nextIdx === -1) {
            setIsPlaying(false);
            setFollowLive(true);
            return maxT;
          }
          return timeline[nextIdx];
        }
        const next = prev + 60;
        if (next > maxT) {
          setIsPlaying(false);
          return maxT;
        }
        return Math.max(minT, next);
      });
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [isPlaying, speed, timeline, dataMode, sampleOverride, liveSimSource]);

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
      if (dataMode === 'live' && !sampleOverride && liveSimSource === 'rust-live') {
        const nearest = timeline.reduce((prev, curr) =>
          Math.abs(curr - t) < Math.abs(prev - t) ? curr : prev,
        );
        setCurrentTimeS(nearest);
        setFollowLive(nearest >= maxT);
        if (nearest < maxT) {
          setIsPlaying(false);
        }
        return;
      }
      const clamped = Math.max(minT, Math.min(maxT, Math.round(t / 60) * 60));
      setCurrentTimeS(clamped);
    },
    [timeline, dataMode, sampleOverride, liveSimSource],
  );

  const toggleFollowLive = useCallback(() => {
    setFollowLive((prev) => {
      const next = !prev;
      if (next && timeline.length > 0) {
        setIsPlaying(false);
        setCurrentTimeS(timeline[timeline.length - 1]);
      }
      return next;
    });
  }, [timeline]);

  const jumpPlus5Min = useCallback(() => {
    if (dataMode === 'live' && timeline.length > 0) {
      const span = timeline[timeline.length - 1] - timeline[0];
      if (span < 300) {
        seekTo(currentTimeS + 15);
        return;
      }
    }
    seekTo(currentTimeS + 5 * 60);
  }, [currentTimeS, seekTo, dataMode, timeline]);

  const overwriteWithSample = useCallback(() => {
    // Only overwrites the Dashboard's local Live Ops view — NEVER mutates the Rust Simulator's layout!
    setIncident(null);
    setActiveRoute(null);
    setRouteError(null);
    setSampleOverride(true);
  }, []);

  const restoreFromSimulator = useCallback(() => {
    setIncident(null);
    setActiveRoute(null);
    setRouteError(null);
    setSampleOverride(false);
    setReloadCounter((n) => n + 1);
  }, []);

  const retryLoad = useCallback(() => {
    setReloadCounter((n) => n + 1);
  }, []);

  return {
    dataMode,
    setDataMode,
    sampleOverride,
    liveSimSource,
    overwriteWithSample,
    restoreFromSimulator,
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
    followLive,
    toggleFollowLive,
    liveSyncTick,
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
