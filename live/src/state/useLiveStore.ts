import type { FestivalLayout } from '@sim/types/festival';
import { create } from 'zustand';
import {
  buildZoneCellIndices,
  computeAdValueAnalytics,
  computeZoneTelemetry,
  evaluateAlerts,
  type AdValueZoneRow,
  type ZoneCellIndex,
  type ZoneHistorySample,
} from '../alerts/analytics';
import {
  BOTTLENECK_TICK,
  LIVE_CONTEXT_STORAGE_KEY,
  SIM_SESSION_STORAGE_KEY,
  tickToFestivalTime,
} from '../constants';
import {
  BEACH_PLEASE_VENUE,
  adaptSimulatorLayoutToVenue,
  buildCameraCoverageMask,
} from '../data/venue';
import {
  createDispatchPlan,
  updateDispatchForNewTick,
} from '../routing/astar';
import {
  buildLiveNavGrid,
  snapToNearestWalkable,
  type LiveNavGrid,
} from '../routing/navGrid';
import { LiveSource } from '../sources/LiveSource';
import { MockSource } from '../sources/MockSource';
import { ReplaySource } from '../sources/ReplaySource';
import type {
  CameraView,
  CellCoord,
  DataMode,
  DensitySource,
  DensityTick,
  DispatchPlan,
  FrameIndexEntry,
  LayerVisibility,
  LiveAlert,
  LiveTool,
  SourceStatus,
  TickSummary,
  ToastMessage,
  VenueConfig,
  ZoneTelemetry,
} from '../types/live';

export type InspectorTab = 'ops' | 'stats' | 'ads' | 'proof';
export type AdTimeWindowId = 'now' | 'full' | 'warmup' | 'headliner';

export const AD_TIME_WINDOWS: Record<
  AdTimeWindowId,
  { id: AdTimeWindowId; label: string; shortLabel: string; fromTick: number; toTick: number }
> = {
  now: { id: 'now', label: 'Current Heatmap', shortLabel: 'Live Now', fromTick: -1, toTick: -1 },
  full: { id: 'full', label: 'Full Evening (20:00–23:30)', shortLabel: '20:00–23:30', fromTick: 0, toTick: 42 },
  warmup: { id: 'warmup', label: 'Warm-up (20:00–21:00)', shortLabel: '20:00–21:00', fromTick: 0, toTick: 12 },
  headliner: { id: 'headliner', label: 'Headliner Peak (21:15–22:15)', shortLabel: '21:15–22:15', fromTick: 15, toTick: 27 },
};

interface LiveStoreState {
  venue: VenueConfig;
  navGrid: LiveNavGrid;
  coverageMask: Uint8Array;
  zoneIndices: ZoneCellIndex[];

  dataMode: DataMode;
  sourceStatus: SourceStatus;
  lastUpdateMs: number;
  lastError: string | null;
  liveFollowLatest: boolean;

  currentTickIndex: number;
  tickCount: number;
  summaries: TickSummary[];
  currentTick: DensityTick | null;
  isPlaying: boolean;
  playbackSpeed: 0.5 | 1 | 2;

  activeTool: LiveTool;
  layers: LayerVisibility;
  heatmapOpacity: number;
  selectedZoneId: string | null;
  selectedCameraId: string;
  selectedAlternativeGateId: string | null;
  adWindowId: AdTimeWindowId;

  dispatch: DispatchPlan | null;
  alerts: LiveAlert[];
  zoneTelemetry: ZoneTelemetry[];
  adValueRows: AdValueZoneRow[];
  activeFrameEntry: FrameIndexEntry | null;

  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  toasts: ToastMessage[];

  cameraFocus: { cell: CellCoord; scale?: number; nonce: number } | null;
  fitViewNonce: number;
  zoomCommand: { delta: number; nonce: number } | null;
  lastCameraView: CameraView | null;

  // Actions
  initialize: () => Promise<void>;
  setDataMode: (mode: DataMode) => Promise<void>;
  retryLiveConnection: () => Promise<void>;
  pollLiveTick: () => Promise<void>;
  seekToIndex: (index: number) => Promise<void>;
  stepForward: (ticks?: number) => Promise<void>;
  togglePlay: () => void;
  setPlaybackSpeed: (speed: 0.5 | 1 | 2) => void;
  setLiveFollowLatest: (follow: boolean) => void;

  setActiveTool: (tool: LiveTool) => void;
  toggleLayer: (key: keyof LayerVisibility) => void;
  setHeatmapOpacity: (opacity: number) => void;
  setSelectedZoneId: (zoneId: string | null) => void;
  setSelectedCameraId: (camId: string) => void;
  setSelectedAlternativeGateId: (gateId: string | null) => void;
  setAdWindowId: (windowId: AdTimeWindowId) => Promise<void>;
  setInspectorOpen: (open: boolean) => void;
  setInspectorTab: (tab: InspectorTab) => void;

  placeIncident: (cell: CellCoord, label?: string) => void;
  clearIncident: () => void;
  runC2ToC3Demo: () => Promise<void>;

  focusOnCell: (cell: CellCoord, scale?: number) => void;
  triggerFitView: () => void;
  triggerZoom: (delta: number) => void;
  setLastCameraView: (view: CameraView) => void;

  loadSimulatorSessionLayout: () => void;
  importLayoutJson: (layout: FestivalLayout, name?: string) => Promise<void>;
  resetCanonicalVenue: () => void;

  addToast: (level: ToastMessage['level'], title: string, detail?: string) => void;
  dismissToast: (id: string) => void;
}

let activeSource: DensitySource | null = null;
const zoneHistory = new Map<string, ZoneHistorySample[]>();

function initialDataMode(): DataMode {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const qMode = params.get('mode');
    if (qMode === 'mock' || qMode === 'replay' || qMode === 'live') return qMode;
  }
  const envMode = import.meta.env?.VITE_DATA_MODE;
  if (envMode === 'replay' || envMode === 'live') return envMode;
  return 'mock';
}

function createSource(mode: DataMode, venue: VenueConfig): DensitySource {
  if (mode === 'replay') {
    const baseUrl = import.meta.env?.VITE_REPLAY_BASE_URL || '/fixtures/default';
    return new ReplaySource(baseUrl);
  }
  if (mode === 'live') {
    return new LiveSource();
  }
  return new MockSource(venue);
}

const initialVenue = BEACH_PLEASE_VENUE;
const initialNav = buildLiveNavGrid(initialVenue);
const initialMask = buildCameraCoverageMask(initialVenue);
const initialZoneIdx = buildZoneCellIndices(initialVenue);

export const useLiveStore = create<LiveStoreState>((set, get) => {
  const pushToast = (level: ToastMessage['level'], title: string, detail?: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({
      toasts: [{ id, level, title, detail, timestampMs: Date.now() }, ...s.toasts].slice(0, 4),
    }));
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
      }, 6000);
    }
  };

  const recomputeAdValueWindow = async (windowId: AdTimeWindowId) => {
    const state = get();
    const win = AD_TIME_WINDOWS[windowId];
    const grids: Float32Array[] = [];

    if (windowId === 'now') {
      if (state.currentTick) {
        grids.push(state.currentTick.grid);
      }
    } else if (activeSource && state.summaries.length > 0 && state.dataMode !== 'live') {
      const matching = state.summaries.filter(
        (s) => s.tick >= win.fromTick && s.tick <= win.toTick,
      );
      const targets = matching.length > 0 ? matching : state.summaries;
      for (const s of targets) {
        try {
          const td = await activeSource.getTick(s.tick);
          grids.push(td.grid);
        } catch {
          // skip unreadable tick
        }
      }
    }

    if (grids.length === 0 && state.currentTick) {
      grids.push(state.currentTick.grid);
    }

    const adRows = computeAdValueAnalytics(grids, state.coverageMask, state.zoneIndices);
    set({ adWindowId: windowId, adValueRows: adRows });
  };

  const applyDensityTick = (tickData: DensityTick, tickIndex: number) => {
    const state = get();
    const { venue, navGrid, coverageMask, zoneIndices, dispatch, selectedCameraId } = state;

    const tel = computeZoneTelemetry(tickData.grid, coverageMask, zoneIndices, zoneHistory);
    for (const z of tel) {
      const arr = zoneHistory.get(z.zoneId) ?? [];
      arr.push({
        tick: tickData.tick,
        headcount: z.headcount,
        effectiveDensity: z.effectiveDensity,
        peakDensity: z.peakDensity,
      });
      zoneHistory.set(z.zoneId, arr.slice(-4));
    }

    const alerts = evaluateAlerts(tel, venue, tickData.festivalTime);

    let nextDispatch = dispatch;
    let nextSelectedAlt = state.selectedAlternativeGateId;
    if (dispatch) {
      const prevRerouteCount = dispatch.rerouteHistory.length;
      nextDispatch = updateDispatchForNewTick(
        dispatch,
        venue,
        navGrid,
        tickData.grid,
        tickData.tick,
        tickData.festivalTime,
      );
      if (
        nextDispatch.rerouteHistory.length > prevRerouteCount &&
        nextDispatch.lastReroute
      ) {
        nextSelectedAlt = null;
        pushToast(
          'warning',
          `Automatic Emergency Reroute → ${nextDispatch.lastReroute.newCorridor}`,
          nextDispatch.lastReroute.reason,
        );
      }
    }

    const frameEntry = activeSource?.getFrameEntry
      ? activeSource.getFrameEntry(tickData.tick, selectedCameraId)
      : null;

    set({
      currentTickIndex: tickIndex,
      currentTick: tickData,
      zoneTelemetry: tel,
      alerts,
      dispatch: nextDispatch,
      selectedAlternativeGateId: nextSelectedAlt,
      activeFrameEntry: frameEntry,
      lastUpdateMs: Date.now(),
      lastError: null,
      sourceStatus:
        state.dataMode === 'live' && activeSource instanceof LiveSource
          ? activeSource.getHealthStatus()
          : 'connected',
    });

    if (state.adWindowId === 'now') {
      const adRows = computeAdValueAnalytics([tickData.grid], coverageMask, zoneIndices);
      set({ adValueRows: adRows });
    } else if (state.adValueRows.length === 0 || state.dataMode === 'live') {
      void recomputeAdValueWindow(state.adWindowId);
    }
  };

  return {
    venue: initialVenue,
    navGrid: initialNav,
    coverageMask: initialMask,
    zoneIndices: initialZoneIdx,

    dataMode: initialDataMode(),
    sourceStatus: 'connected',
    lastUpdateMs: Date.now(),
    lastError: null,
    liveFollowLatest: true,

    currentTickIndex: 12, // 21:00 (pre-bottleneck start for immediate demo clarity)
    tickCount: 43,
    summaries: [],
    currentTick: null,
    isPlaying: false,
    playbackSpeed: 1,

    activeTool: 'select',
    layers: {
      heatmap: true,
      zones: true,
      corridors: true,
      flowArrows: true,
      densityGrid: false,
      cameraCoverage: false,
    },
    heatmapOpacity: 0.78,
    selectedZoneId: null,
    selectedCameraId: initialVenue.cameras[2]?.id ?? initialVenue.cameras[0].id,
    selectedAlternativeGateId: null,
    adWindowId: 'now',

    dispatch: null,
    alerts: [],
    zoneTelemetry: [],
    adValueRows: [],
    activeFrameEntry: null,

    inspectorOpen: true,
    inspectorTab: 'ops',
    toasts: [],

    cameraFocus: null,
    fitViewNonce: 0,
    zoomCommand: null,
    lastCameraView: null,

    initialize: async () => {
      // 1. Check URL hash (#layout=...) passed directly from CAD Builder for instant zero-race sync
      let syncedLayout: FestivalLayout | null = null;
      let syncedName = 'Synced Builder Layout';

      if (typeof window !== 'undefined' && window.location.hash.includes('layout=')) {
        try {
          const rawHash = window.location.hash.replace(/^#/, '');
          const hashParams = new URLSearchParams(rawHash);
          const rawLayout = hashParams.get('layout');
          if (rawLayout) {
            const parsed = JSON.parse(decodeURIComponent(rawLayout)) as
              | FestivalLayout
              | { name?: string; layout?: FestivalLayout };
            if ('layout' in parsed && parsed.layout) {
              syncedLayout = parsed.layout;
              if (parsed.name) syncedName = parsed.name;
            } else if ('stages' in parsed) {
              syncedLayout = parsed;
            }
          }
        } catch {
          // ignore malformed hash
        }
      }

      // 2. Otherwise pull active Builder layout JSON from Rust backend (:3001/api/layout)
      if (!syncedLayout) {
        const rustCandidates: string[] = [];
        if (typeof window !== 'undefined' && window.location?.origin?.startsWith('http')) {
          rustCandidates.push(window.location.origin.replace(/\/+$/, ''));
        }
        if (!rustCandidates.includes('http://localhost:3001')) {
          rustCandidates.push('http://localhost:3001');
        }
        for (const apiBase of rustCandidates) {
          try {
            const res = await fetch(`${apiBase}/api/layout`, { cache: 'no-store' });
            if (res.ok) {
              const layout = (await res.json()) as FestivalLayout;
              const isBareStarterStub =
                layout &&
                layout.width <= 140 &&
                Array.isArray(layout.stages) &&
                layout.stages.length <= 1 &&
                (!Array.isArray(layout.zones) || layout.zones.length === 0);
              if (layout && Array.isArray(layout.stages) && !isBareStarterStub) {
                syncedLayout = layout;
                break;
              }
            }
          } catch {
            // Try next candidate; if offline keep default BEACH_PLEASE_VENUE
          }
        }
      }

      if (syncedLayout && Array.isArray(syncedLayout.stages)) {
        const adapted = adaptSimulatorLayoutToVenue(syncedLayout, syncedName);
        const navGrid = buildLiveNavGrid(adapted);
        const coverageMask = buildCameraCoverageMask(adapted);
        const zoneIndices = buildZoneCellIndices(adapted);
        set({
          venue: adapted,
          navGrid,
          coverageMask,
          zoneIndices,
          selectedCameraId: adapted.cameras[0]?.id ?? 'cam-full-1',
        });
      }

      const mode = get().dataMode;
      await get().setDataMode(mode);

      // Place a default demonstration incident on a walkable cell
      const cur = get();
      if (!cur.dispatch && cur.currentTick) {
        const fallbackX = Math.min(cur.venue.gridWidth - 10, Math.round(cur.venue.gridWidth * 0.48));
        const fallbackY = Math.min(cur.venue.gridHeight - 10, Math.round(cur.venue.gridHeight * 0.65));
        const snapped = snapToNearestWalkable(cur.navGrid, { x: fallbackX, y: fallbackY });
        if (snapped) {
          cur.placeIncident(snapped, cur.venue.id === BEACH_PLEASE_VENUE.id ? 'Central Spine South (J)' : 'Central Plaza');
        }
      }

      // Restore optional zone from URL query
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const z = params.get('zone');
        if (z && cur.venue.zones.some((vz) => vz.id === z)) {
          set({ selectedZoneId: z });
        }
      }
    },

    setDataMode: async (mode: DataMode) => {
      if (activeSource) {
        activeSource.dispose();
        activeSource = null;
      }
      zoneHistory.clear();
      const venue = get().venue;
      const source = createSource(mode, venue);
      activeSource = source;

      set({
        dataMode: mode,
        isPlaying: false,
        lastError: null,
        liveFollowLatest: mode === 'live',
      });

      try {
        await source.init();
        if (mode === 'live') {
          const latest = await source.getLatestTick();
          const summaries = source.getTimelineSummaries();
          set({
            summaries,
            tickCount: Math.max(1, summaries.length),
            sourceStatus: 'connected',
          });
          applyDensityTick(latest, Math.max(0, summaries.length - 1));
          pushToast('info', 'Connected to LIVE backend', `Tick ${latest.tick} (${latest.festivalTime})`);
        } else {
          const summaries = source.getTimelineSummaries();
          const startIdx = mode === 'mock' ? Math.min(12, summaries.length - 1) : 0;
          set({
            summaries,
            tickCount: summaries.length,
            sourceStatus: 'connected',
          });
          const firstTick = await source.getTick(
            mode === 'replay' ? (summaries[startIdx]?.tick ?? 0) : startIdx,
          );
          applyDensityTick(firstTick, startIdx);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to initialize density source';
        set({
          sourceStatus: 'offline',
          lastError: msg,
        });
        pushToast(
          'error',
          `${mode.toUpperCase()} source unavailable`,
          msg,
        );
      }
    },

    retryLiveConnection: async () => {
      const mode = get().dataMode;
      await get().setDataMode(mode);
    },

    pollLiveTick: async () => {
      const state = get();
      if (state.dataMode !== 'live' || !(activeSource instanceof LiveSource)) return;
      try {
        const latest = await activeSource.getLatestTick();
        const summaries = activeSource.getTimelineSummaries();
        set({
          summaries: [...summaries],
          tickCount: summaries.length,
          sourceStatus: activeSource.getHealthStatus(),
        });
        if (state.liveFollowLatest) {
          applyDensityTick(latest, Math.max(0, summaries.length - 1));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Live poll failed';
        const status = activeSource.getHealthStatus();
        set({ sourceStatus: status, lastError: msg });
      }
    },

    seekToIndex: async (index: number) => {
      if (!activeSource) return;
      const state = get();
      const count = state.summaries.length;
      if (count === 0) return;
      const clamped = Math.max(0, Math.min(count - 1, Math.round(index)));

      // In LIVE mode, scrubbing backward detaches live-follow until operator clicks "Follow Live"
      if (state.dataMode === 'live') {
        set({ liveFollowLatest: clamped === count - 1 });
      }

      try {
        const targetTickNum = state.summaries[clamped]?.tick ?? clamped;
        const tickData = await activeSource.getTick(targetTickNum);
        applyDensityTick(tickData, clamped);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid or missing tick';
        set({ lastError: msg });
        pushToast('warning', `Skipped invalid tick #${clamped}`, msg);
      }
    },

    stepForward: async (ticks = 1) => {
      const state = get();
      if (state.summaries.length === 0) return;
      const next = (state.currentTickIndex + ticks) % state.summaries.length;
      await get().seekToIndex(next);
    },

    togglePlay: () => set((s) => ({ isPlaying: !s.isPlaying })),
    setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),
    setLiveFollowLatest: (follow) => {
      set({ liveFollowLatest: follow });
      if (follow) {
        const count = get().summaries.length;
        if (count > 0) void get().seekToIndex(count - 1);
      }
    },

    setActiveTool: (tool) => set({ activeTool: tool }),
    toggleLayer: (key) =>
      set((s) => ({ layers: { ...s.layers, [key]: !s.layers[key] } })),
    setHeatmapOpacity: (opacity) =>
      set({ heatmapOpacity: Math.max(0.1, Math.min(1, opacity)) }),
    setSelectedZoneId: (zoneId) => {
      set({ selectedZoneId: zoneId });
      if (zoneId) {
        const z = get().zoneIndices.find((zi) => zi.zone.id === zoneId);
        if (z) get().focusOnCell(z.centroid);
      }
    },
    setSelectedCameraId: (camId) => {
      const curTick = get().currentTick;
      const frameEntry =
        curTick && activeSource?.getFrameEntry
          ? activeSource.getFrameEntry(curTick.tick, camId)
          : null;
      set({ selectedCameraId: camId, activeFrameEntry: frameEntry });
    },
    setSelectedAlternativeGateId: (gateId) => set({ selectedAlternativeGateId: gateId }),
    setAdWindowId: async (windowId) => {
      await recomputeAdValueWindow(windowId);
    },
    setInspectorOpen: (open) => set({ inspectorOpen: open }),
    setInspectorTab: (tab) => {
      set({ inspectorTab: tab });
      if (tab === 'ads') {
        void recomputeAdValueWindow(get().adWindowId);
      }
    },

    placeIncident: (cell, label) => {
      const state = get();
      const snapped = snapToNearestWalkable(state.navGrid, cell, 6);
      if (!snapped) {
        pushToast('warning', 'Cannot place incident here', 'Location is blocked by a physical barrier.');
        return;
      }
      if (!state.currentTick) {
        pushToast('warning', 'No density grid loaded yet', 'Wait for data source before placing an incident.');
        return;
      }

      const nearestZone = state.venue.zones.find((z) => {
        const zi = state.zoneIndices.find((idx) => idx.zone.id === z.id);
        return zi?.cellIndices.includes(snapped.y * state.venue.gridWidth + snapped.x);
      });

      const incident = {
        id: `inc-${Date.now()}`,
        cell: snapped,
        label: label ?? (nearestZone ? nearestZone.name : `Cell (${snapped.x}, ${snapped.y})`),
        placedAtTime: state.currentTick.festivalTime,
        placedAtTick: state.currentTick.tick,
      };

      const plan = createDispatchPlan(
        incident,
        state.venue,
        state.navGrid,
        state.currentTick.grid,
      );

      set({ dispatch: plan, selectedAlternativeGateId: null });
      if (!plan.primary) {
        pushToast('error', 'No reachable ambulance route', 'All gates are currently blocked by barriers or ≥ 5.0 ppl/m² density.');
      } else {
        pushToast(
          'info',
          `Dispatched via ${plan.primary.gateName}`,
          `Corridor ${plan.primary.corridorHint} · ETA ${plan.primary.etaSec}s · ${plan.primary.distanceM}m`,
        );
      }
    },

    clearIncident: () => set({ dispatch: null }),

    runC2ToC3Demo: async () => {
      const state = get();
      if (state.dataMode !== 'mock') {
        await state.setDataMode('mock');
      }
      set({ isPlaying: false });
      zoneHistory.clear();

      // Step 1: Jump to 21:00 (tick 12) and place incident at Central Spine South (J)
      await get().seekToIndex(12);
      get().placeIncident({ x: 96, y: 98 }, 'Central Spine South (J) · Demo');

      // Step 2: Advance through 21:25 -> 21:30 -> 21:35 so history, forecasts, and auto-reroute fire cleanly
      await get().seekToIndex(17);
      await get().seekToIndex(18);
      await get().seekToIndex(BOTTLENECK_TICK);
      get().focusOnCell({ x: 112, y: 86 });
    },

    focusOnCell: (cell, scale) =>
      set((s) => ({
        cameraFocus: { cell, scale, nonce: (s.cameraFocus?.nonce ?? 0) + 1 },
      })),

    triggerFitView: () => set((s) => ({ fitViewNonce: s.fitViewNonce + 1 })),
    triggerZoom: (delta) =>
      set((s) => ({
        zoomCommand: { delta, nonce: (s.zoomCommand?.nonce ?? 0) + 1 },
      })),

    setLastCameraView: (view) => {
      set({ lastCameraView: view });
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(
            LIVE_CONTEXT_STORAGE_KEY,
            JSON.stringify({
              camera: view,
              selectedZoneId: get().selectedZoneId,
              dataMode: get().dataMode,
              tick: get().currentTick?.tick ?? 0,
            }),
          );
        } catch {
          // ignore storage quota errors
        }
      }
    },

    loadSimulatorSessionLayout: () => {
      if (typeof window === 'undefined') return;
      try {
        const raw = localStorage.getItem(SIM_SESSION_STORAGE_KEY);
        if (!raw) {
          pushToast('warning', 'No Simulator CAD session found', 'Open the CAD Simulator first to save a layout.');
          return;
        }
        const parsed = JSON.parse(raw) as { projectName?: string; layout?: FestivalLayout };
        if (!parsed?.layout || !Array.isArray(parsed.layout.stages)) {
          pushToast('error', 'Invalid Simulator session', 'Could not read stages from tidewatch_session_v1.');
          return;
        }
        const adapted = adaptSimulatorLayoutToVenue(
          parsed.layout,
          parsed.projectName || 'Simulator CAD Layout',
        );
        const nav = buildLiveNavGrid(adapted);
        const mask = buildCameraCoverageMask(adapted);
        const zIdx = buildZoneCellIndices(adapted);
        set({
          venue: adapted,
          navGrid: nav,
          coverageMask: mask,
          zoneIndices: zIdx,
          dispatch: null,
        });
        pushToast('info', 'Loaded CAD Simulator layout', adapted.name);
        get().triggerFitView();
      } catch (err) {
        pushToast('error', 'Failed to read Simulator layout', err instanceof Error ? err.message : undefined);
      }
    },

    importLayoutJson: async (layout, name) => {
      try {
        if (!layout || !Array.isArray(layout.stages)) {
          pushToast('error', 'Invalid festival JSON', 'File must contain a valid festival layout with stages.');
          return;
        }
        const label = name?.trim() || 'Imported Festival Layout';
        const adapted = adaptSimulatorLayoutToVenue(layout, label);
        const nav = buildLiveNavGrid(adapted);
        const mask = buildCameraCoverageMask(adapted);
        const zIdx = buildZoneCellIndices(adapted);
        zoneHistory.clear();
        set({
          venue: adapted,
          navGrid: nav,
          coverageMask: mask,
          zoneIndices: zIdx,
          selectedZoneId: null,
          dispatch: null,
          selectedAlternativeGateId: null,
        });

        try {
          localStorage.setItem(
            SIM_SESSION_STORAGE_KEY,
            JSON.stringify({ projectName: label, layout }),
          );
        } catch {
          // ignore storage quota errors
        }

        // Rebuild active source for the new venue so heatmap, zones & ads match immediately
        const mode = get().dataMode;
        const src = createSource(mode, adapted);
        activeSource = src;
        await src.init();
        const summaries = src.getTimelineSummaries();
        const targetIdx = Math.min(get().currentTickIndex, Math.max(0, summaries.length - 1));
        set({ summaries, tickCount: summaries.length });
        const tickNum = summaries[targetIdx]?.tick ?? 0;
        const td = await src.getTick(tickNum);
        applyDensityTick(td, targetIdx);
        get().triggerFitView();
        pushToast('info', 'Imported festival layout', label);
      } catch (err) {
        pushToast('error', 'Failed to import JSON', err instanceof Error ? err.message : undefined);
      }
    },

    resetCanonicalVenue: () => {
      const nav = buildLiveNavGrid(BEACH_PLEASE_VENUE);
      const mask = buildCameraCoverageMask(BEACH_PLEASE_VENUE);
      const zIdx = buildZoneCellIndices(BEACH_PLEASE_VENUE);
      set({
        venue: BEACH_PLEASE_VENUE,
        navGrid: nav,
        coverageMask: mask,
        zoneIndices: zIdx,
      });
      pushToast('info', 'Restored Beach, Please! venue layout');
      get().triggerFitView();
    },

    addToast: pushToast,
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  };
});

/** Export current incident, route history, and zone telemetry as JSON or CSV. */
export function buildExportPayload(format: 'json' | 'csv'): { filename: string; mime: string; content: string } {
  const s = useLiveStore.getState();
  const timeSlug = (s.currentTick?.festivalTime ?? tickToFestivalTime(0)).replace(':', '');

  if (format === 'json') {
    const payload = {
      exportedAt: new Date().toISOString(),
      venue: s.venue.name,
      dataMode: s.dataMode,
      tick: s.currentTick?.tick ?? null,
      festivalTime: s.currentTick?.festivalTime ?? null,
      dispatch: s.dispatch,
      alerts: s.alerts,
      zoneTelemetry: s.zoneTelemetry,
    };
    return {
      filename: `tidewatch-live-ops-${timeSlug}.json`,
      mime: 'application/json',
      content: JSON.stringify(payload, null, 2),
    };
  }

  const lines: string[] = [
    'type,id,name,metric_1,metric_2,metric_3,status_or_reason',
  ];
  for (const z of s.zoneTelemetry) {
    lines.push(
      `zone,${z.zoneId},"${z.name}",${z.headcount} ppl,${z.effectiveDensity} ppl/m2,${z.peakDensity} peak,${z.riskLevel}`,
    );
  }
  for (const a of s.alerts) {
    lines.push(
      `alert,${a.id},"${a.location}",${a.type},${a.currentDensity} ppl/m2,+${a.trendPer10m}/10m,${a.severity}`,
    );
  }
  if (s.dispatch?.primary) {
    const p = s.dispatch.primary;
    lines.push(
      `dispatch,${p.gateId},"${p.gateName}",${p.corridorHint},${p.etaSec}s,${p.distanceM}m,"peak ${p.peakDensity} ppl/m2"`,
    );
  }
  if (s.dispatch) {
    for (const r of s.dispatch.rerouteHistory) {
      lines.push(
        `reroute,tick-${r.tick},"${r.previousGateName} -> ${r.newGateName}",${r.previousCorridor}->${r.newCorridor},${r.festivalTime},,"${r.reason.replace(/"/g, '""')}"`,
      );
    }
  }

  return {
    filename: `tidewatch-live-ops-${timeSlug}.csv`,
    mime: 'text/csv;charset=utf-8',
    content: lines.join('\n'),
  };
}
