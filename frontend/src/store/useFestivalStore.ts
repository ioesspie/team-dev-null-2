import { create } from 'zustand';
import type {
  AdSpot,
  AppMode,
  ColorMode,
  EditorTool,
  Fence,
  FestivalLayout,
  Gate,
  Guard,
  SimConfig,
  Stage,
  TelemetrySnapshot,
  Vec2,
} from '../types/festival';
import { PRESETS } from '../presets/presets';

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

interface FestivalState {
  page: 'landing' | 'workspace';
  projectName: string;
  layout: FestivalLayout;
  past: FestivalLayout[];
  future: FestivalLayout[];

  mode: AppMode;
  activeTool: EditorTool;
  selectedId: string | null;
  selectedIds: string[];
  snapToGrid: boolean;
  orthoMode: boolean;
  showHeatmap: boolean;
  showZones: boolean;
  showSettings: boolean;
  showShortcuts: boolean;
  colorMode: ColorMode;
  fitViewNonce: number;

  connected: boolean;
  telemetry: TelemetrySnapshot | null;
  saveStatus: 'saved' | 'saving';

  setPage: (page: 'landing' | 'workspace') => void;
  setProjectName: (name: string) => void;
  setSaveStatus: (status: 'saved' | 'saving') => void;
  setMode: (mode: AppMode) => void;
  setActiveTool: (tool: EditorTool) => void;
  setSelectedId: (id: string | null) => void;
  setSelectedIds: (ids: string[]) => void;
  toggleSelectedId: (id: string) => void;
  setSnapToGrid: (snap: boolean) => void;
  setOrthoMode: (ortho: boolean) => void;
  setShowHeatmap: (show: boolean) => void;
  setShowZones: (show: boolean) => void;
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

  updateSiteBoundary: (points: Vec2[], recordHistory?: boolean) => void;
  addStage: (stage: Stage) => void;
  updateStage: (id: string, patch: Partial<Stage>) => void;
  addFence: (fence: Fence) => void;
  updateFence: (id: string, points: Vec2[]) => void;
  deleteFenceEdge: (id: string, edgeIndex: number) => void;
  addGuard: (guard: Guard) => void;
  updateGuard: (id: string, patch: Partial<Guard>) => void;
  addAdSpot: (ad: AdSpot) => void;
  updateAdSpot: (id: string, patch: Partial<AdSpot>) => void;
  addGate: (gate: Gate) => void;
  updateGate: (id: string, patch: Partial<Gate>) => void;
  updateConfig: (patch: Partial<SimConfig>) => void;
  deleteEntity: (id: string) => void;
  deleteEntities: (ids: string[]) => void;
  applyLayoutSnapshot: (layout: FestivalLayout) => void;
}

const initialLayout = deepClone(PRESETS[0].layout);

function commit(state: FestivalState, nextLayout: FestivalLayout): Partial<FestivalState> {
  const past = [...state.past.slice(-29), deepClone(state.layout)];
  return { layout: nextLayout, past, future: [] };
}

export const useFestivalStore = create<FestivalState>((set) => ({
  page: 'landing',
  projectName: 'Main Stage Bottleneck',
  layout: initialLayout,
  past: [],
  future: [],

  mode: 'edit',
  activeTool: 'select',
  selectedId: null,
  selectedIds: [],
  snapToGrid: true,
  orthoMode: false,
  showHeatmap: true,
  showZones: true,
  showSettings: false,
  showShortcuts: false,
  colorMode: 'status',
  fitViewNonce: 0,

  connected: false,
  telemetry: null,
  saveStatus: 'saved',

  setPage: (page) => set({ page }),
  setProjectName: (projectName) => set({ projectName }),
  setSaveStatus: (saveStatus) => set({ saveStatus }),
  setMode: (mode) => set({ mode, selectedId: null, selectedIds: [] }),
  setActiveTool: (activeTool) => set({ activeTool }),
  setSelectedId: (selectedId) =>
    set({ selectedId, selectedIds: selectedId ? [selectedId] : [] }),
  setSelectedIds: (ids) =>
    set({
      selectedIds: ids,
      selectedId: ids.length === 1 ? ids[0] : null,
    }),
  toggleSelectedId: (id) =>
    set((state) => {
      const exists = state.selectedIds.includes(id);
      const next = exists
        ? state.selectedIds.filter((x) => x !== id)
        : [...state.selectedIds, id];
      return {
        selectedIds: next,
        selectedId: next.length === 1 ? next[0] : null,
      };
    }),
  setSnapToGrid: (snapToGrid) => set({ snapToGrid }),
  setOrthoMode: (orthoMode) => set({ orthoMode }),
  setShowHeatmap: (showHeatmap) => set({ showHeatmap }),
  setShowZones: (showZones) => set({ showZones }),
  setShowSettings: (showSettings) => set({ showSettings }),
  setShowShortcuts: (showShortcuts) => set({ showShortcuts }),
  setColorMode: (colorMode) => set({ colorMode }),
  triggerFitView: () => set((s) => ({ fitViewNonce: s.fitViewNonce + 1 })),

  setConnected: (connected) => set({ connected }),
  setTelemetry: (telemetry) => set({ telemetry }),

  loadLayout: (layout, recordHistory = true) =>
    set((state) => {
      const next = deepClone(layout);
      if (!Array.isArray(next.site_boundary)) {
        next.site_boundary = [];
      }
      if (recordHistory) {
        return { ...commit(state, next), selectedId: null, selectedIds: [] };
      }
      return { layout: next, selectedId: null, selectedIds: [] };
    }),

  updateSiteBoundary: (points, recordHistory = false) =>
    set((state) => {
      const next = deepClone(state.layout);
      next.site_boundary = points.map((p) => ({ x: p.x, y: p.y }));
      if (points.length >= 3) {
        const minX = Math.min(...points.map((p) => p.x));
        const maxX = Math.max(...points.map((p) => p.x));
        const minY = Math.min(...points.map((p) => p.y));
        const maxY = Math.max(...points.map((p) => p.y));
        next.width = Math.max(40, Math.ceil(maxX - minX));
        next.height = Math.max(40, Math.ceil(maxY - minY));
      }
      return recordHistory ? commit(state, next) : { layout: next };
    }),

  syncLayoutFromServer: (layout) =>
    set({ layout: deepClone(layout) }),

  loadPreset: (presetId) =>
    set((state) => {
      const found = PRESETS.find((p) => p.id === presetId);
      if (!found) return state;
      return { ...commit(state, deepClone(found.layout)), selectedId: null };
    }),

  undo: () =>
    set((state) => {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      return {
        layout: previous,
        past: state.past.slice(0, -1),
        future: [deepClone(state.layout), ...state.future.slice(0, 29)],
        selectedId: null,
      };
    }),

  redo: () =>
    set((state) => {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      return {
        layout: next,
        past: [...state.past.slice(-29), deepClone(state.layout)],
        future: state.future.slice(1),
        selectedId: null,
      };
    }),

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
      return { layout: next };
    }),

  addFence: (fence) =>
    set((state) => {
      const next = deepClone(state.layout);
      next.fences.push(fence);
      return { ...commit(state, next), selectedId: fence.id };
    }),

  updateFence: (id, points) =>
    set((state) => {
      const next = deepClone(state.layout);
      const item = next.fences.find((f) => f.id === id);
      if (!item) return state;
      item.points = points.map((p) => ({ x: p.x, y: p.y }));
      return { layout: next };
    }),

  deleteFenceEdge: (id, edgeIndex) =>
    set((state) => {
      const next = deepClone(state.layout);
      const idx = next.fences.findIndex((f) => f.id === id);
      if (idx === -1) return state;
      const pts = next.fences[idx].points;
      if (edgeIndex < 0 || edgeIndex >= pts.length - 1) return state;

      // Remove original fence and replace with any remaining >=2-point halves
      next.fences.splice(idx, 1);
      const left = pts.slice(0, edgeIndex + 1);
      const right = pts.slice(edgeIndex + 1);
      if (left.length >= 2) {
        next.fences.push({
          id: `${id}-a-${Math.random().toString(36).slice(2, 5)}`,
          points: left,
        });
      }
      if (right.length >= 2) {
        next.fences.push({
          id: `${id}-b-${Math.random().toString(36).slice(2, 5)}`,
          points: right,
        });
      }
      return {
        ...commit(state, next),
        selectedId: state.selectedId === id ? null : state.selectedId,
      };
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
      return { layout: next };
    }),

  updateConfig: (patch) =>
    set((state) => {
      const next = deepClone(state.layout);
      Object.assign(next.config, patch);
      return { layout: next };
    }),

  deleteEntity: (id) =>
    set((state) => {
      const next = deepClone(state.layout);
      next.stages = next.stages.filter((s) => s.id !== id);
      next.fences = next.fences.filter((f) => f.id !== id);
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
      const setIds = new Set(ids.filter((id) => id !== '__site_boundary__'));
      if (setIds.size === 0) return state;
      const next = deepClone(state.layout);
      next.stages = next.stages.filter((s) => !setIds.has(s.id));
      next.fences = next.fences.filter((f) => !setIds.has(f.id));
      next.guards = next.guards.filter((g) => !setIds.has(g.id));
      next.ad_spots = next.ad_spots.filter((a) => !setIds.has(a.id));
      next.gates = next.gates.filter((g) => !setIds.has(g.id));
      return {
        ...commit(state, next),
        selectedId: null,
        selectedIds: [],
      };
    }),

  applyLayoutSnapshot: (layout) => set({ layout }),
}));
