import { create } from 'zustand';
import type {
  AdSpot,
  AppMode,
  ColorMode,
  CustomAttractionTemplate,
  EditorTool,
  Fence,
  FestivalLayout,
  Gate,
  Guard,
  LandParcel,
  Road,
  SimConfig,
  Stage,
  TelemetrySnapshot,
  Vec2,
  Zone,
} from '../types/festival';
import { PRESETS } from '../presets/presets';
import {
  canMergeFenceNodes,
  gateOverlapsObjects,
  layoutGroupValid,
  pointInAnyLand,
  pointOverlapsOtherObjects,
  stageFitsInLand,
} from '../utils/geometry';

const CUSTOM_TEMPLATES_KEY = 'tidewatch.customAttractions.v1';

export const DEFAULT_CUSTOM_ATTRACTION: CustomAttractionTemplate = {
  name: 'Bungee Jump',
  custom_type: 'Thrill Ride',
  capacity: 4,
  dwell_seconds: 20,
  radius: 16,
  pull_strength: 0.8,
  fun: 0.09,
  color: '#f97316',
};

function loadCustomTemplates(): CustomAttractionTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomTemplates(list: CustomAttractionTemplate[]) {
  try {
    localStorage.setItem(CUSTOM_TEMPLATES_KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked: templates just won't persist */
  }
}

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

interface ClipboardData {
  stages: Stage[];
  fences: Fence[];
  guards: Guard[];
  ad_spots: AdSpot[];
  gates: Gate[];
}

export interface SelectedEdge {
  fenceId: string;
  edgeIndex: number;
}

export interface SimLayerVisibility {
  crowd: boolean;
  staff: boolean;
  roads: boolean;
  areaZones: boolean;
  fences: boolean;
  stages: boolean;
  adSpots: boolean;
  zones: boolean;
  incidents: boolean;
}

export const DEFAULT_SIM_LAYERS: SimLayerVisibility = {
  crowd: true,
  staff: true,
  roads: true,
  areaZones: true,
  fences: true,
  stages: true,
  adSpots: true,
  zones: true,
  incidents: true,
};

interface FestivalState {
  page: 'landing' | 'workspace';
  projectName: string;
  layout: FestivalLayout;
  past: FestivalLayout[];
  future: FestivalLayout[];
  clipboard: ClipboardData | null;
  pasteCount: number;

  mode: AppMode;
  activeTool: EditorTool;
  selectedId: string | null;
  selectedIds: string[];
  selectedEdge: SelectedEdge | null;
  editingRouteGuardId: string | null;
  snapToGrid: boolean;
  orthoMode: boolean;
  showHeatmap: boolean;
  showZones: boolean;
  simLayers: SimLayerVisibility;
  showSettings: boolean;
  showShortcuts: boolean;
  colorMode: ColorMode;
  fitViewNonce: number;

  connected: boolean;
  telemetry: TelemetrySnapshot | null;
  saveStatus: 'saved' | 'saving';

  /** Attraction currently being designed / placed with the Custom Attraction tool */
  customDraft: CustomAttractionTemplate;
  /** Saved custom attraction designs (persisted in the browser) */
  customTemplates: CustomAttractionTemplate[];
  setCustomDraft: (patch: Partial<CustomAttractionTemplate>) => void;
  saveCustomTemplate: () => void;
  deleteCustomTemplate: (name: string) => void;

  setPage: (page: 'landing' | 'workspace') => void;
  setProjectName: (name: string) => void;
  setSaveStatus: (status: 'saved' | 'saving') => void;
  setMode: (mode: AppMode) => void;
  setActiveTool: (tool: EditorTool) => void;
  setSelectedId: (id: string | null) => void;
  setSelectedIds: (ids: string[]) => void;
  setSelectedEdge: (edge: SelectedEdge | null) => void;
  setEditingRouteGuardId: (id: string | null) => void;
  toggleSelectedId: (id: string) => void;
  setSnapToGrid: (snap: boolean) => void;
  setOrthoMode: (ortho: boolean) => void;
  setShowHeatmap: (show: boolean) => void;
  setShowZones: (show: boolean) => void;
  toggleSimLayer: (layer: keyof SimLayerVisibility) => void;
  resetSimLayers: () => void;
  setShowSettings: (show: boolean) => void;
  setShowShortcuts: (show: boolean) => void;
  setColorMode: (mode: ColorMode) => void;
  triggerFitView: () => void;

  setConnected: (connected: boolean) => void;
  setTelemetry: (telemetry: TelemetrySnapshot) => void;

  loadLayout: (layout: FestivalLayout, recordHistory?: boolean) => void;
  syncLayoutFromServer: (layout: FestivalLayout) => void;
  loadPreset: (presetId: string) => void;
  undo: () => void;
  redo: () => void;
  recordSnapshot: (before?: FestivalLayout) => void;

  updateSiteBoundary: (points: Vec2[], recordHistory?: boolean) => void;
  addLand: (points: Vec2[], name?: string) => void;
  updateLand: (id: string, patch: Partial<LandParcel>, recordHistory?: boolean) => void;
  deleteLand: (id: string) => void;
  addZone: (points: Vec2[], name?: string, color?: string) => void;
  updateZone: (id: string, patch: Partial<Zone>, recordHistory?: boolean) => void;
  deleteZone: (id: string) => void;
  addStage: (stage: Stage) => void;
  updateStage: (id: string, patch: Partial<Stage>) => void;
  addFence: (fence: Fence) => void;
  updateFence: (id: string, points: Vec2[]) => void;
  updateFenceMeta: (id: string, patch: Partial<Pick<Fence, 'kind' | 'vip'>>) => void;
  deleteFenceEdge: (id: string, edgeIndex: number) => void;
  mergeFenceNodes: (nodes: { fenceId: string; vertexIdx: number }[]) => void;
  addRoad: (road: Road) => void;
  updateRoad: (id: string, patch: Partial<Road>) => void;
  updateRoadEdgeWidth: (id: string, edgeIndex: number, width: number) => void;
  addGuard: (guard: Guard) => void;
  updateGuard: (id: string, patch: Partial<Guard>) => void;
  addAdSpot: (ad: AdSpot) => void;
  updateAdSpot: (id: string, patch: Partial<AdSpot>) => void;
  addGate: (gate: Gate) => void;
  updateGate: (id: string, patch: Partial<Gate>) => void;
  updateConfig: (patch: Partial<SimConfig>) => void;
  deleteEntity: (id: string) => void;
  deleteEntities: (ids: string[]) => void;
  copySelected: () => void;
  pasteClipboard: () => void;
  duplicateSelected: () => void;
  nudgeSelected: (dx: number, dy: number) => void;
  rotateSelectedBy: (deltaRad: number) => void;
  applyLayoutSnapshot: (layout: FestivalLayout) => void;
}

function normalizeLands(layout: FestivalLayout): FestivalLayout {
  if (!Array.isArray(layout.lands)) {
    layout.lands =
      Array.isArray(layout.site_boundary) && layout.site_boundary.length >= 3
        ? [{ id: 'land-1', name: 'Land 1', points: deepClone(layout.site_boundary) }]
        : [];
  }
  layout.site_boundary = layout.lands[0]?.points ? deepClone(layout.lands[0].points) : [];
  return layout;
}

export const SESSION_STORAGE_KEY = 'tidewatch_session_v1';

interface SavedSession {
  page: 'landing' | 'workspace';
  mode: AppMode;
  projectName: string;
  layout: FestivalLayout;
}

function loadSavedSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedSession>;
    if (
      parsed &&
      parsed.layout &&
      Array.isArray(parsed.layout.stages) &&
      Array.isArray(parsed.layout.fences)
    ) {
      return {
        page: parsed.page === 'workspace' ? 'workspace' : 'landing',
        mode: parsed.mode === 'simulate' ? 'simulate' : 'edit',
        projectName: typeof parsed.projectName === 'string' ? parsed.projectName : 'Untitled Scheme',
        layout: normalizeLands(parsed.layout),
      };
    }
  } catch {
    // ignore corrupt storage
  }
  return null;
}

export const EMBED_MAX_CROWD_SIZE = 800;
export const HOSTED_MAX_CROWD_SIZE = 2000;

export function isEmbedMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('embed') === 'true';
  } catch {
    return false;
  }
}

export function isHostedWebMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const host = window.location.hostname.toLowerCase();
    return host === 'tidewatch.iancujelea.com' || host.endsWith('.iancujelea.com');
  } catch {
    return false;
  }
}

export function getMaxCrowdSize(defaultMax = 5000): number {
  if (isEmbedMode()) return EMBED_MAX_CROWD_SIZE;
  if (isHostedWebMode()) return Math.min(defaultMax, HOSTED_MAX_CROWD_SIZE);
  return defaultMax;
}

export function clampCrowdSizeForMode(size: number, defaultMax = 5000): number {
  const max = getMaxCrowdSize(defaultMax);
  return Math.max(10, Math.min(max, Math.round(size)));
}

function clampLayoutForMode(layout: FestivalLayout): FestivalLayout {
  const max = getMaxCrowdSize(5000);
  if (layout.config.target_crowd_size > max) {
    layout.config.target_crowd_size = max;
  }
  return layout;
}

export function createEmptyLayout(): FestivalLayout {
  return {
    width: 120,
    height: 80,
    site_boundary: [],
    lands: [],
    zones: [],
    stages: [],
    fences: [],
    roads: [],
    guards: [],
    ad_spots: [],
    gates: [],
    config: {
      target_crowd_size: isEmbedMode() ? EMBED_MAX_CROWD_SIZE : 1200,
      difficult_ratio: 0.3,
      vip_ratio: 0.1,
      injury_density_threshold: 4.5,
      injury_exposure_seconds: 2.5,
      speed_multiplier: 1.0,
      exploration_mode: false,
      scenario: 'normal',
    },
  };
}

const embeddedOnBoot = isEmbedMode();
const savedSession = embeddedOnBoot ? null : loadSavedSession();
const initialLayout = clampLayoutForMode(savedSession ? savedSession.layout : createEmptyLayout());

function commit(state: FestivalState, nextLayout: FestivalLayout): Partial<FestivalState> {
  const past = [...state.past.slice(-29), deepClone(state.layout)];
  return { layout: nextLayout, past, future: [] };
}

export const useFestivalStore = create<FestivalState>((set) => ({
  page: embeddedOnBoot ? 'workspace' : (savedSession?.page ?? 'landing'),
  projectName: savedSession?.projectName ?? 'Untitled Scheme',
  layout: initialLayout,
  past: [],
  future: [],
  clipboard: null,
  pasteCount: 0,

  mode: savedSession?.mode ?? 'edit',
  activeTool: 'select',
  selectedId: null,
  selectedIds: [],
  selectedEdge: null,
  editingRouteGuardId: null,
  snapToGrid: true,
  orthoMode: false,
  showHeatmap: false,
  showZones: true,
  simLayers: { ...DEFAULT_SIM_LAYERS },
  showSettings: false,
  showShortcuts: false,
  colorMode: 'status',
  fitViewNonce: 0,

  connected: false,
  telemetry: null,
  saveStatus: 'saved',

  customDraft: { ...DEFAULT_CUSTOM_ATTRACTION },
  customTemplates: loadCustomTemplates(),
  setCustomDraft: (patch) => set((state) => ({ customDraft: { ...state.customDraft, ...patch } })),
  saveCustomTemplate: () =>
    set((state) => {
      const name = state.customDraft.name.trim() || 'Custom Attraction';
      const tpl = { ...state.customDraft, name };
      const list = [...state.customTemplates.filter((t) => t.name !== name), tpl];
      saveCustomTemplates(list);
      return { customTemplates: list, customDraft: tpl };
    }),
  deleteCustomTemplate: (name) =>
    set((state) => {
      const list = state.customTemplates.filter((t) => t.name !== name);
      saveCustomTemplates(list);
      return { customTemplates: list };
    }),

  setPage: (page) => set({ page }),
  setProjectName: (projectName) => set({ projectName }),
  setSaveStatus: (saveStatus) => set({ saveStatus }),
  setMode: (mode) =>
    set({ mode, selectedId: null, selectedIds: [], selectedEdge: null, editingRouteGuardId: null }),
  setActiveTool: (activeTool) => set({ activeTool, editingRouteGuardId: null }),
  setSelectedId: (selectedId) =>
    set({ selectedId, selectedIds: selectedId ? [selectedId] : [], selectedEdge: null }),
  setSelectedIds: (ids) => {
    const unique = Array.from(new Set(ids));
    set({
      selectedIds: unique,
      selectedId: unique.length === 1 ? unique[0] : null,
      selectedEdge: null,
    });
  },
  setSelectedEdge: (selectedEdge) =>
    set({ selectedEdge, selectedId: null, selectedIds: [], editingRouteGuardId: null }),
  setEditingRouteGuardId: (editingRouteGuardId) =>
    set((state) => ({
      editingRouteGuardId,
      activeTool: editingRouteGuardId ? 'select' : state.activeTool,
      selectedId: editingRouteGuardId ?? state.selectedId,
      selectedIds: editingRouteGuardId ? [editingRouteGuardId] : state.selectedIds,
      selectedEdge: null,
    })),
  toggleSelectedId: (id) =>
    set((state) => {
      const uniqueCur = Array.from(new Set(state.selectedIds));
      const exists = uniqueCur.includes(id);
      const next = exists
        ? uniqueCur.filter((x) => x !== id)
        : [...uniqueCur, id];
      return {
        selectedIds: next,
        selectedId: next.length === 1 ? next[0] : null,
        selectedEdge: null,
      };
    }),
  setSnapToGrid: (snapToGrid) => set({ snapToGrid }),
  setOrthoMode: (orthoMode) => set({ orthoMode }),
  setShowHeatmap: (showHeatmap) => set({ showHeatmap }),
  setShowZones: (showZones) => set({ showZones }),
  toggleSimLayer: (layer) =>
    set((s) => ({
      simLayers: { ...s.simLayers, [layer]: !s.simLayers[layer] },
    })),
  resetSimLayers: () => set({ simLayers: { ...DEFAULT_SIM_LAYERS } }),
  setShowSettings: (showSettings) => set({ showSettings }),
  setShowShortcuts: (showShortcuts) => set({ showShortcuts }),
  setColorMode: (colorMode) => set({ colorMode }),
  triggerFitView: () => set((s) => ({ fitViewNonce: s.fitViewNonce + 1 })),

  setConnected: (connected) => set({ connected }),
  setTelemetry: (telemetry) => set({ telemetry }),

  loadLayout: (layout, recordHistory = true) =>
    set((state) => {
      const next = normalizeLands(deepClone(layout));
      if (recordHistory) {
        return { ...commit(state, next), selectedId: null, selectedIds: [], selectedEdge: null };
      }
      return { layout: next, selectedId: null, selectedIds: [], selectedEdge: null };
    }),

  updateSiteBoundary: (points, recordHistory = false) =>
    set((state) => {
      const next = normalizeLands(deepClone(state.layout));
      if (next.lands && next.lands.length > 0) {
        next.lands[0].points = points.map((p) => ({ x: p.x, y: p.y }));
      } else if (points.length >= 3) {
        next.lands = [{ id: 'land-1', name: 'Land 1', points: points.map((p) => ({ x: p.x, y: p.y })) }];
      }
      next.site_boundary = points.map((p) => ({ x: p.x, y: p.y }));
      return recordHistory ? commit(state, next) : { layout: next };
    }),

  addLand: (points, name) =>
    set((state) => {
      if (points.length < 3) return state;
      const next = normalizeLands(deepClone(state.layout));
      const lands = next.lands ?? [];
      const id = `land-${Math.random().toString(36).slice(2, 7)}`;
      const parcel: LandParcel = {
        id,
        name: name ?? `Land ${lands.length + 1}`,
        points: points.map((p) => ({ x: p.x, y: p.y })),
      };
      lands.push(parcel);
      next.lands = lands;
      next.site_boundary = lands[0]?.points ?? [];
      return { ...commit(state, next), selectedId: id, selectedIds: [id], selectedEdge: null };
    }),

  updateLand: (id, patch, recordHistory = false) =>
    set((state) => {
      const next = normalizeLands(deepClone(state.layout));
      const target = next.lands?.find((l) => l.id === id);
      if (!target) return state;
      Object.assign(target, patch);
      next.site_boundary = next.lands?.[0]?.points ?? [];
      return recordHistory ? commit(state, next) : { layout: next };
    }),

  deleteLand: (id) =>
    set((state) => {
      const next = normalizeLands(deepClone(state.layout));
      next.lands = (next.lands ?? []).filter((l) => l.id !== id);
      next.site_boundary = next.lands[0]?.points ?? [];
      return {
        ...commit(state, next),
        selectedId: state.selectedId === id ? null : state.selectedId,
        selectedIds: state.selectedIds.filter((x) => x !== id),
      };
    }),

  addZone: (points, name, color) =>
    set((state) => {
      if (points.length < 3) return state;
      const next = deepClone(state.layout);
      const zones = next.zones ?? [];
      const palette = ['#38bdf8', '#a855f7', '#10b981', '#f59e0b', '#f43f5e', '#06b6d4', '#eab308'];
      const id = `zone-${Math.random().toString(36).slice(2, 7)}`;
      const zone: Zone = {
        id,
        name: name ?? `Zone ${zones.length + 1}`,
        color: color ?? palette[zones.length % palette.length],
        points: points.map((p) => ({ x: p.x, y: p.y })),
        opacity: 0.16,
      };
      zones.push(zone);
      next.zones = zones;
      return { ...commit(state, next), selectedId: id, selectedIds: [id], selectedEdge: null };
    }),

  updateZone: (id, patch, recordHistory = false) =>
    set((state) => {
      const next = deepClone(state.layout);
      const target = next.zones?.find((z) => z.id === id);
      if (!target) return state;
      Object.assign(target, patch);
      return recordHistory ? commit(state, next) : { layout: next };
    }),

  deleteZone: (id) =>
    set((state) => {
      const next = deepClone(state.layout);
      next.zones = (next.zones ?? []).filter((z) => z.id !== id);
      return {
        ...commit(state, next),
        selectedId: state.selectedId === id ? null : state.selectedId,
        selectedIds: state.selectedIds.filter((x) => x !== id),
      };
    }),

  syncLayoutFromServer: (layout) =>
    set({ layout: clampLayoutForMode(normalizeLands(deepClone(layout))) }),

  loadPreset: (presetId) =>
    set((state) => {
      const found = PRESETS.find((p) => p.id === presetId);
      if (!found) return state;
      return {
        ...commit(state, clampLayoutForMode(normalizeLands(deepClone(found.layout)))),
        selectedId: null,
        selectedIds: [],
        selectedEdge: null,
      };
    }),

  undo: () =>
    set((state) => {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      return {
        layout: deepClone(previous),
        past: state.past.slice(0, -1),
        future: [deepClone(state.layout), ...state.future.slice(0, 29)],
        selectedId: null,
        selectedIds: [],
        selectedEdge: null,
      };
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      return {
        layout: deepClone(next),
        past: [...state.past.slice(-29), deepClone(state.layout)],
        future: state.future.slice(1),
        selectedId: null,
        selectedIds: [],
        selectedEdge: null,
      };
    }),

  recordSnapshot: (before) =>
    set((state) => ({
      past: [...state.past.slice(-29), deepClone(before ?? state.layout)],
      future: [],
    })),

  addStage: (stage) =>
    set((state) => {
      const next = deepClone(state.layout);
      next.stages.push(stage);
      return { ...commit(state, next), selectedId: stage.id };
    }),

  updateStage: (id, patch) =>
    set((state) => {
      const next = deepClone(state.layout);
      const item = next.stages.find((s) => s.id === id);
      if (!item) return state;
      Object.assign(item, patch);
      const spatialChanged =
        patch.x !== undefined ||
        patch.y !== undefined ||
        patch.width !== undefined ||
        patch.height !== undefined ||
        patch.rotation !== undefined ||
        patch.custom_points !== undefined;
      if (
        spatialChanged &&
        !stageFitsInLand(
          item.x,
          item.y,
          item.width,
          item.height,
          item.rotation ?? 0,
          next,
          new Set([id]),
          item.custom_points,
        )
      ) {
        return state;
      }
      return { layout: next };
    }),

  addFence: (fence) =>
    set((state) => {
      const next = deepClone(state.layout);
      const pts = fence.points;
      if (pts.length < 2) return state;

      const END_TOL = 0.25;
      const near = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) <= END_TOL;
      const isClosed = (arr: Vec2[]) => arr.length >= 3 && near(arr[0], arr[arr.length - 1]);
      const dedupePts = (arr: Vec2[]): Vec2[] => {
        const out: Vec2[] = [];
        for (const p of arr) {
          const prev = out[out.length - 1];
          if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.05) {
            out.push({ x: p.x, y: p.y });
          }
        }
        return out;
      };

      const newKind = fence.kind ?? 'fence';
      const findOpenEndpointMatch = (
        pt: Vec2,
      ): { fence: Fence; end: 'start' | 'end' } | null => {
        if (newKind !== 'fence') return null;
        for (const existing of next.fences) {
          if ((existing.kind ?? 'fence') !== 'fence') continue;
          if (existing.points.length < 2 || isClosed(existing.points)) continue;
          if (near(pt, existing.points[existing.points.length - 1])) {
            return { fence: existing, end: 'end' };
          }
          if (near(pt, existing.points[0])) {
            return { fence: existing, end: 'start' };
          }
        }
        return null;
      };

      // If the newly drawn fence isn't already a standalone closed loop,
      // automatically append/weld it onto matching open endpoints of existing fences.
      if (!isClosed(pts)) {
        const startMatch = findOpenEndpointMatch(pts[0]);
        const endMatch = findOpenEndpointMatch(pts[pts.length - 1]);

        if (startMatch && endMatch && startMatch.fence.id === endMatch.fence.id && startMatch.end !== endMatch.end) {
          // Closing an existing open fence into a loop
          const target = startMatch.fence;
          if (startMatch.end === 'end') {
            const combined = dedupePts([...target.points, ...pts.slice(1)]);
            combined[combined.length - 1] = { ...target.points[0] };
            target.points = combined;
          } else {
            const combined = dedupePts([...pts.slice(1).reverse(), ...target.points]);
            combined[0] = { ...target.points[target.points.length - 1] };
            target.points = combined;
          }
          return { ...commit(state, next), selectedId: target.id, selectedIds: [target.id] };
        }

        if (
          startMatch &&
          endMatch &&
          startMatch.fence.id !== endMatch.fence.id &&
          Boolean(startMatch.fence.vip) === Boolean(endMatch.fence.vip)
        ) {
          // Bridging two existing open fences into one continuous polyline
          const fA = startMatch.fence;
          const fB = endMatch.fence;
          const ptsA = startMatch.end === 'start' ? [...fA.points].reverse() : [...fA.points];
          const ptsB = endMatch.end === 'end' ? [...fB.points].reverse() : [...fB.points];
          fA.points = dedupePts([...ptsA, ...pts.slice(1, -1), ...ptsB]);
          next.fences = next.fences.filter((f) => f.id !== fB.id);
          return { ...commit(state, next), selectedId: fA.id, selectedIds: [fA.id] };
        }

        if (startMatch) {
          const target = startMatch.fence;
          target.points =
            startMatch.end === 'end'
              ? dedupePts([...target.points, ...pts.slice(1)])
              : dedupePts([...pts.slice(1).reverse(), ...target.points]);
          return { ...commit(state, next), selectedId: target.id, selectedIds: [target.id] };
        }

        if (endMatch) {
          const target = endMatch.fence;
          target.points =
            endMatch.end === 'end'
              ? dedupePts([...target.points, ...pts.slice(0, -1).reverse()])
              : dedupePts([...pts.slice(0, -1), ...target.points]);
          return { ...commit(state, next), selectedId: target.id, selectedIds: [target.id] };
        }
      }

      next.fences.push(fence);
      return { ...commit(state, next), selectedId: fence.id, selectedIds: [fence.id] };
    }),

  updateFence: (id, points) =>
    set((state) => {
      const next = deepClone(state.layout);
      const item = next.fences.find((f) => f.id === id);
      if (!item) return state;
      item.points = points.map((p) => ({ x: p.x, y: p.y }));
      return { layout: next };
    }),

  updateFenceMeta: (id, patch) =>
    set((state) => {
      const next = deepClone(state.layout);
      const item = next.fences.find((f) => f.id === id);
      if (!item) return state;
      Object.assign(item, patch);
      return commit(state, next);
    }),

  deleteFenceEdge: (id, edgeIndex) =>
    set((state) => {
      const next = deepClone(state.layout);
      const idx = next.fences.findIndex((f) => f.id === id);
      if (idx === -1) return state;
      const orig = next.fences[idx];
      const pts = orig.points;
      if (edgeIndex < 0 || edgeIndex >= pts.length - 1) return state;

      // Remove original fence and replace with any remaining >=2-point halves
      next.fences.splice(idx, 1);
      const left = pts.slice(0, edgeIndex + 1);
      const right = pts.slice(edgeIndex + 1);
      if (left.length >= 2) {
        next.fences.push({
          id: `${id}-a-${Math.random().toString(36).slice(2, 5)}`,
          points: left,
          vip: orig.vip,
          kind: orig.kind,
        });
      }
      if (right.length >= 2) {
        next.fences.push({
          id: `${id}-b-${Math.random().toString(36).slice(2, 5)}`,
          points: right,
          vip: orig.vip,
          kind: orig.kind,
        });
      }
      return {
        ...commit(state, next),
        selectedId: state.selectedId === id ? null : state.selectedId,
        selectedEdge: state.selectedEdge?.fenceId === id ? null : state.selectedEdge,
      };
    }),

  mergeFenceNodes: (nodes) =>
    set((state) => {
      if (nodes.length < 2) return state;
      if (!canMergeFenceNodes(state.layout, nodes)) return state;
      const next = deepClone(state.layout);

      // Compute average midpoint of all target nodes
      const coords: Vec2[] = [];
      for (const n of nodes) {
        const f = next.fences.find((x) => x.id === n.fenceId);
        if (f && f.points[n.vertexIdx]) {
          coords.push(f.points[n.vertexIdx]);
        }
      }
      if (coords.length < 2) return state;
      const mid: Vec2 = {
        x: Math.round((coords.reduce((s, p) => s + p.x, 0) / coords.length) * 10) / 10,
        y: Math.round((coords.reduce((s, p) => s + p.y, 0) / coords.length) * 10) / 10,
      };

      // Special clean case: merging endpoints of 2 different fences welds them into 1 polyline!
      if (nodes.length === 2 && nodes[0].fenceId !== nodes[1].fenceId) {
        const fA = next.fences.find((x) => x.id === nodes[0].fenceId);
        const fB = next.fences.find((x) => x.id === nodes[1].fenceId);
        if (fA && fB && (fA.kind ?? 'fence') === (fB.kind ?? 'fence')) {
          const aStart = nodes[0].vertexIdx === 0;
          const aEnd = nodes[0].vertexIdx === fA.points.length - 1;
          const bStart = nodes[1].vertexIdx === 0;
          const bEnd = nodes[1].vertexIdx === fB.points.length - 1;
          if ((aStart || aEnd) && (bStart || bEnd)) {
            const ptsA = aStart ? [...fA.points].reverse() : [...fA.points];
            const ptsB = bEnd ? [...fB.points].reverse() : [...fB.points];
            ptsA[ptsA.length - 1] = mid;
            const mergedPts = [...ptsA, ...ptsB.slice(1)];
            fA.points = mergedPts;
            next.fences = next.fences.filter((x) => x.id !== fB.id);
            return { ...commit(state, next), selectedId: fA.id, selectedIds: [fA.id], selectedEdge: null };
          }
        }
      }

      // General case: move all selected nodes to midpoint and deduplicate consecutive identical vertices
      for (const n of nodes) {
        const f = next.fences.find((x) => x.id === n.fenceId);
        if (f && f.points[n.vertexIdx]) {
          f.points[n.vertexIdx] = { x: mid.x, y: mid.y };
        }
      }
      next.fences = next.fences
        .map((f) => {
          const deduped: Vec2[] = [];
          for (const p of f.points) {
            const prev = deduped[deduped.length - 1];
            if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.05) {
              deduped.push(p);
            }
          }
          return { ...f, points: deduped };
        })
        .filter((f) => f.points.length >= 2);

      return { ...commit(state, next), selectedEdge: null };
    }),

  addRoad: (road) =>
    set((state) => {
      const next = deepClone(state.layout);
      if (!next.roads) next.roads = [];
      const pts = road.points.map((p) => ({ x: p.x, y: p.y }));
      if (pts.length < 2) return state;

      // Helper: project a point onto segment a->b
      const projectToSeg = (p: Vec2, a: Vec2, b: Vec2): { pt: Vec2; dist: number; t: number } => {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const lenSq = dx * dx + dy * dy;
        if (lenSq < 1e-6) return { pt: { ...a }, dist: Math.hypot(p.x - a.x, p.y - a.y), t: 0 };
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
        const proj = { x: a.x + dx * t, y: a.y + dy * t };
        return { pt: proj, dist: Math.hypot(p.x - proj.x, p.y - proj.y), t };
      };

      // Snap start & end of the new road cleanly onto any existing road centerline it touches (T-junction union!)
      for (const endIdx of [0, pts.length - 1]) {
        const p = pts[endIdx];
        let bestDist = Infinity;
        let bestSnap: Vec2 | null = null;
        for (const existing of next.roads) {
          const snapR = Math.max(2.0, (existing.width ?? 6) * 0.55);
          for (let i = 0; i < existing.points.length - 1; i++) {
            const hit = projectToSeg(p, existing.points[i], existing.points[i + 1]);
            if (hit.dist <= snapR && hit.dist < bestDist) {
              bestDist = hit.dist;
              bestSnap = {
                x: Math.round(hit.pt.x * 10) / 10,
                y: Math.round(hit.pt.y * 10) / 10,
              };
            }
          }
        }
        if (bestSnap) {
          pts[endIdx] = bestSnap;
        }
      }

      // Build explicit per-edge widths for the new road
      const baseW = road.width ?? 6;
      const newWidths: number[] = Array.from(
        { length: pts.length - 1 },
        (_, i) => road.edge_widths?.[i] ?? baseW,
      );
      const getRoadWidths = (r: Road) =>
        Array.from({ length: Math.max(0, r.points.length - 1) }, (_, i) => r.edge_widths?.[i] ?? r.width ?? 6);

      // If start or end meets an open endpoint of an existing road (any width!), unite into one component!
      const near = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y) <= 1.4;
      for (const existing of next.roads) {
        if (existing.points.length < 2) continue;
        const exW = getRoadWidths(existing);
        const exStart = existing.points[0];
        const exEnd = existing.points[existing.points.length - 1];
        if (near(pts[0], exEnd)) {
          existing.points = [...existing.points, ...pts.slice(1)];
          existing.edge_widths = [...exW, ...newWidths];
          return { ...commit(state, next), selectedId: existing.id, selectedIds: [existing.id] };
        }
        if (near(pts[0], exStart)) {
          existing.points = [...pts.slice(1).reverse(), ...existing.points];
          existing.edge_widths = [...newWidths.slice().reverse(), ...exW];
          return { ...commit(state, next), selectedId: existing.id, selectedIds: [existing.id] };
        }
        if (near(pts[pts.length - 1], exStart)) {
          existing.points = [...pts.slice(0, -1), ...existing.points];
          existing.edge_widths = [...newWidths, ...exW];
          return { ...commit(state, next), selectedId: existing.id, selectedIds: [existing.id] };
        }
        if (near(pts[pts.length - 1], exEnd)) {
          existing.points = [...existing.points, ...pts.slice(0, -1).reverse()];
          existing.edge_widths = [...exW, ...newWidths.slice().reverse()];
          return { ...commit(state, next), selectedId: existing.id, selectedIds: [existing.id] };
        }
      }

      next.roads.push({ ...road, points: pts, edge_widths: newWidths });
      return { ...commit(state, next), selectedId: road.id, selectedIds: [road.id] };
    }),

  updateRoad: (id, patch) =>
    set((state) => {
      const next = deepClone(state.layout);
      const item = (next.roads ?? []).find((r) => r.id === id);
      if (!item) return state;
      Object.assign(item, patch);
      if (patch.width !== undefined && !patch.edge_widths) {
        // Updating base width resets uniform edge widths
        item.edge_widths = Array.from({ length: Math.max(0, item.points.length - 1) }, () => patch.width!);
      }
      return { layout: next };
    }),

  updateRoadEdgeWidth: (id, edgeIndex, width) =>
    set((state) => {
      const next = deepClone(state.layout);
      const item = (next.roads ?? []).find((r) => r.id === id);
      if (!item || edgeIndex < 0 || edgeIndex >= item.points.length - 1) return state;
      const widths = Array.from(
        { length: item.points.length - 1 },
        (_, i) => item.edge_widths?.[i] ?? item.width ?? 6,
      );
      widths[edgeIndex] = Math.max(2, Math.min(20, width));
      item.edge_widths = widths;
      return { layout: next };
    }),

  addGuard: (guard) =>
    set((state) => {
      const next = deepClone(state.layout);
      next.guards.push(guard);
      return { ...commit(state, next), selectedId: guard.id };
    }),

  updateGuard: (id, patch) =>
    set((state) => {
      const next = deepClone(state.layout);
      const item = next.guards.find((g) => g.id === id);
      if (!item) return state;
      Object.assign(item, patch);
      if (
        (patch.x !== undefined || patch.y !== undefined) &&
        (!pointInAnyLand(item.x, item.y, next) || pointOverlapsOtherObjects(item, next, id))
      ) {
        return state;
      }
      return { layout: next };
    }),

  addAdSpot: (ad) =>
    set((state) => {
      const next = deepClone(state.layout);
      next.ad_spots.push(ad);
      return { ...commit(state, next), selectedId: ad.id };
    }),

  updateAdSpot: (id, patch) =>
    set((state) => {
      const next = deepClone(state.layout);
      const item = next.ad_spots.find((a) => a.id === id);
      if (!item) return state;
      Object.assign(item, patch);
      if (
        (patch.x !== undefined || patch.y !== undefined) &&
        (!pointInAnyLand(item.x, item.y, next) || pointOverlapsOtherObjects(item, next, id))
      ) {
        return state;
      }
      return { layout: next };
    }),

  addGate: (gate) =>
    set((state) => {
      const next = deepClone(state.layout);
      next.gates.push(gate);
      return { ...commit(state, next), selectedId: gate.id };
    }),

  updateGate: (id, patch) =>
    set((state) => {
      const next = deepClone(state.layout);
      const item = next.gates.find((g) => g.id === id);
      if (!item) return state;
      Object.assign(item, patch);
      const spatialChanged =
        patch.x !== undefined ||
        patch.y !== undefined ||
        patch.width !== undefined ||
        patch.rotation !== undefined;
      if (
        spatialChanged &&
        (!pointInAnyLand(item.x, item.y, next) || gateOverlapsObjects(item, next, id))
      ) {
        return state;
      }
      return { layout: next };
    }),

  updateConfig: (patch) =>
    set((state) => {
      const next = deepClone(state.layout);
      Object.assign(next.config, patch);
      clampLayoutForMode(next);
      return { layout: next };
    }),

  deleteEntity: (id) =>
    set((state) => {
      const next = deepClone(state.layout);
      next.stages = next.stages.filter((s) => s.id !== id);
      next.fences = next.fences.filter((f) => f.id !== id);
      next.roads = (next.roads ?? []).filter((r) => r.id !== id);
      next.zones = (next.zones ?? []).filter((z) => z.id !== id);
      next.guards = next.guards.filter((g) => g.id !== id);
      next.ad_spots = next.ad_spots.filter((a) => a.id !== id);
      next.gates = next.gates.filter((g) => g.id !== id);
      const remaining = state.selectedIds.filter((x) => x !== id);
      return {
        ...commit(state, next),
        selectedIds: remaining,
        selectedId: remaining.length === 1 ? remaining[0] : null,
      };
    }),

  deleteEntities: (ids) =>
    set((state) => {
      const setIds = new Set(ids);
      if (setIds.size === 0) return state;
      const next = normalizeLands(deepClone(state.layout));
      next.stages = next.stages.filter((s) => !setIds.has(s.id));
      next.fences = next.fences.filter((f) => !setIds.has(f.id));
      next.roads = (next.roads ?? []).filter((r) => !setIds.has(r.id));
      next.guards = next.guards.filter((g) => !setIds.has(g.id));
      next.ad_spots = next.ad_spots.filter((a) => !setIds.has(a.id));
      next.gates = next.gates.filter((g) => !setIds.has(g.id));
      next.lands = (next.lands ?? []).filter((l) => !setIds.has(l.id));
      if (setIds.has('__site_boundary__')) {
        next.lands = next.lands.slice(1);
      }
      next.site_boundary = next.lands[0]?.points ?? [];
      return {
        ...commit(state, next),
        selectedId: null,
        selectedIds: [],
        selectedEdge: null,
      };
    }),

  copySelected: () =>
    set((state) => {
      const setIds = new Set(state.selectedIds.filter((id) => id !== '__site_boundary__'));
      if (setIds.size === 0) return state;
      const clipboard: ClipboardData = {
        stages: deepClone(state.layout.stages.filter((s) => setIds.has(s.id))),
        fences: deepClone(state.layout.fences.filter((f) => setIds.has(f.id))),
        guards: deepClone(state.layout.guards.filter((g) => setIds.has(g.id))),
        ad_spots: deepClone(state.layout.ad_spots.filter((a) => setIds.has(a.id))),
        gates: deepClone(state.layout.gates.filter((g) => setIds.has(g.id))),
      };
      return { clipboard, pasteCount: 0 };
    }),

  pasteClipboard: () =>
    set((state) => {
      if (!state.clipboard) return state;
      const next = deepClone(state.layout);
      const offset = (state.pasteCount + 1) * 4;
      const newIds: string[] = [];
      const mkId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 7)}`;

      for (const s of state.clipboard.stages) {
        const id = mkId('stage');
        next.stages.push({ ...deepClone(s), id, x: s.x + offset, y: s.y + offset });
        newIds.push(id);
      }
      for (const f of state.clipboard.fences) {
        const id = mkId('fence');
        next.fences.push({
          id,
          points: f.points.map((p) => ({ x: p.x + offset, y: p.y + offset })),
        });
        newIds.push(id);
      }
      for (const g of state.clipboard.guards) {
        const id = mkId('guard');
        next.guards.push({ ...deepClone(g), id, x: g.x + offset, y: g.y + offset });
        newIds.push(id);
      }
      for (const a of state.clipboard.ad_spots) {
        const id = mkId('ad');
        next.ad_spots.push({ ...deepClone(a), id, x: a.x + offset, y: a.y + offset });
        newIds.push(id);
      }
      for (const g of state.clipboard.gates) {
        const id = mkId('gate');
        next.gates.push({ ...deepClone(g), id, x: g.x + offset, y: g.y + offset });
        newIds.push(id);
      }

      if (newIds.length === 0) return state;
      return {
        ...commit(state, next),
        pasteCount: state.pasteCount + 1,
        selectedIds: newIds,
        selectedId: newIds.length === 1 ? newIds[0] : null,
      };
    }),

  duplicateSelected: () =>
    set((state) => {
      const setIds = new Set(state.selectedIds.filter((id) => id !== '__site_boundary__'));
      if (setIds.size === 0) return state;
      const next = deepClone(state.layout);
      const offset = 4;
      const newIds: string[] = [];
      const mkId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 7)}`;

      for (const s of state.layout.stages.filter((x) => setIds.has(x.id))) {
        const id = mkId('stage');
        next.stages.push({ ...deepClone(s), id, x: s.x + offset, y: s.y + offset });
        newIds.push(id);
      }
      for (const f of state.layout.fences.filter((x) => setIds.has(x.id))) {
        const id = mkId('fence');
        next.fences.push({ id, points: f.points.map((p) => ({ x: p.x + offset, y: p.y + offset })) });
        newIds.push(id);
      }
      for (const g of state.layout.guards.filter((x) => setIds.has(x.id))) {
        const id = mkId('guard');
        next.guards.push({ ...deepClone(g), id, x: g.x + offset, y: g.y + offset });
        newIds.push(id);
      }
      for (const a of state.layout.ad_spots.filter((x) => setIds.has(x.id))) {
        const id = mkId('ad');
        next.ad_spots.push({ ...deepClone(a), id, x: a.x + offset, y: a.y + offset });
        newIds.push(id);
      }
      for (const g of state.layout.gates.filter((x) => setIds.has(x.id))) {
        const id = mkId('gate');
        next.gates.push({ ...deepClone(g), id, x: g.x + offset, y: g.y + offset });
        newIds.push(id);
      }

      return {
        ...commit(state, next),
        selectedIds: newIds,
        selectedId: newIds.length === 1 ? newIds[0] : null,
      };
    }),

  nudgeSelected: (dx, dy) =>
    set((state) => {
      const setIds = new Set(state.selectedIds.filter((id) => id !== '__site_boundary__'));
      if (setIds.size === 0) return state;
      const next = deepClone(state.layout);
      for (const s of next.stages) {
        if (setIds.has(s.id)) {
          s.x += dx;
          s.y += dy;
        }
      }
      for (const f of next.fences) {
        if (setIds.has(f.id)) {
          f.points = f.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
        }
      }
      for (const g of next.guards) {
        if (setIds.has(g.id)) {
          g.x += dx;
          g.y += dy;
        }
      }
      for (const a of next.ad_spots) {
        if (setIds.has(a.id)) {
          a.x += dx;
          a.y += dy;
        }
      }
      for (const g of next.gates) {
        if (setIds.has(g.id)) {
          g.x += dx;
          g.y += dy;
        }
      }
      return { layout: next };
    }),

  rotateSelectedBy: (deltaRad) =>
    set((state) => {
      const ids = state.selectedIds.filter((id) => id !== '__site_boundary__');
      if (ids.length === 0) return state;
      const setIds = new Set(ids);
      const next = deepClone(state.layout);

      if (ids.length === 1) {
        for (const s of next.stages) {
          if (setIds.has(s.id)) s.rotation = (s.rotation ?? 0) + deltaRad;
        }
        for (const g of next.guards) {
          if (setIds.has(g.id)) g.redirect_angle = g.redirect_angle + deltaRad;
        }
        for (const a of next.ad_spots) {
          if (setIds.has(a.id)) a.rotation = (a.rotation ?? 0) + deltaRad;
        }
        for (const g of next.gates) {
          if (setIds.has(g.id)) g.rotation = (g.rotation ?? 0) + deltaRad;
        }
        if (!layoutGroupValid(next, setIds)) return state;
        return { layout: next };
      }

      // Multi-selection: compute shared group centroid and orbit every item around it
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (const s of next.stages) {
        if (setIds.has(s.id)) {
          sx += s.x + s.width / 2;
          sy += s.y + s.height / 2;
          count++;
        }
      }
      for (const g of next.guards) {
        if (setIds.has(g.id)) {
          sx += g.x;
          sy += g.y;
          count++;
        }
      }
      for (const a of next.ad_spots) {
        if (setIds.has(a.id)) {
          sx += a.x;
          sy += a.y;
          count++;
        }
      }
      for (const g of next.gates) {
        if (setIds.has(g.id)) {
          sx += g.x;
          sy += g.y;
          count++;
        }
      }
      for (const f of next.fences) {
        if (setIds.has(f.id) && f.points.length > 0) {
          sx += f.points.reduce((acc, p) => acc + p.x, 0) / f.points.length;
          sy += f.points.reduce((acc, p) => acc + p.y, 0) / f.points.length;
          count++;
        }
      }
      if (count === 0) return state;

      const cx = sx / count;
      const cy = sy / count;
      const cos = Math.cos(deltaRad);
      const sin = Math.sin(deltaRad);
      const rotPt = (x: number, y: number) => {
        const dx = x - cx;
        const dy = y - cy;
        return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
      };

      for (const s of next.stages) {
        if (setIds.has(s.id)) {
          const nc = rotPt(s.x + s.width / 2, s.y + s.height / 2);
          s.x = nc.x - s.width / 2;
          s.y = nc.y - s.height / 2;
          s.rotation = (s.rotation ?? 0) + deltaRad;
        }
      }
      for (const g of next.guards) {
        if (setIds.has(g.id)) {
          const np = rotPt(g.x, g.y);
          g.x = np.x;
          g.y = np.y;
          g.redirect_angle += deltaRad;
        }
      }
      for (const a of next.ad_spots) {
        if (setIds.has(a.id)) {
          const np = rotPt(a.x, a.y);
          a.x = np.x;
          a.y = np.y;
          a.rotation = (a.rotation ?? 0) + deltaRad;
        }
      }
      for (const g of next.gates) {
        if (setIds.has(g.id)) {
          const np = rotPt(g.x, g.y);
          g.x = np.x;
          g.y = np.y;
          g.rotation = (g.rotation ?? 0) + deltaRad;
        }
      }
      for (const f of next.fences) {
        if (setIds.has(f.id)) {
          f.points = f.points.map((p) => rotPt(p.x, p.y));
        }
      }
      if (!layoutGroupValid(next, setIds)) return state;
      return { layout: next };
    }),

  applyLayoutSnapshot: (layout) => set({ layout }),
}));
