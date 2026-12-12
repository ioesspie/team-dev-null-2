export interface Vec2 {
  x: number;
  y: number;
}

export type StageKind = 'main' | 'second' | 'tent';
export type StageShape = 'rect' | 'rounded' | 'arc' | 'octagon';

export interface Stage {
  id: string;
  name: string;
  kind: StageKind;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  corner_radius?: number;
  shape?: StageShape;
  capacity: number;
  popularity: number;
  active: boolean;
}

export interface Fence {
  id: string;
  points: Vec2[];
}

export type GuardMode = 'throttle' | 'redirect';

export interface Guard {
  id: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  mode: GuardMode;
  redirect_angle: number;
  queue_capacity?: number;
}

export interface AdSpot {
  id: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  rotation?: number;
  pull_strength: number;
  dwell_seconds: number;
  active: boolean;
}

export type GateKind = 'entrance' | 'exit';

export interface Gate {
  id: string;
  name: string;
  kind: GateKind;
  x: number;
  y: number;
  width: number;
  rotation?: number;
  spawn_rate: number;
}

export interface SimConfig {
  target_crowd_size: number;
  difficult_ratio: number;
  injury_density_threshold: number;
  injury_exposure_seconds: number;
  speed_multiplier: number;
}

export interface FestivalLayout {
  width: number;
  height: number;
  site_boundary: Vec2[];
  stages: Stage[];
  fences: Fence[];
  guards: Guard[];
  ad_spots: AdSpot[];
  gates: Gate[];
  config: SimConfig;
}

export interface InjuryHotspot {
  x: number;
  y: number;
  count: number;
  peak_density: number;
}

export interface EntityCount {
  id: string;
  name: string;
  count: number;
}

export interface TelemetrySnapshot {
  tick: number;
  sim_time_sec: number;
  festival_time: string;
  festival_phase: string;
  arrival_rate_pct: number;
  world_origin_x?: number;
  world_origin_y?: number;
  world_width?: number;
  world_height?: number;
  running: boolean;
  evacuating: boolean;
  total_agents: number;
  queued_count: number;
  injured_count: number;
  at_risk_count: number;
  peak_density: number;
  ad_spot_visits: number;
  ad_spot_visits_easygoing: number;
  ad_spot_visits_difficult: number;
  currently_at_ad_spots: number;
  safety_score: number;
  injury_hotspots: InjuryHotspot[];
  stage_counts: EntityCount[];
  ad_spot_counts: EntityCount[];
}

export interface SimFrame {
  agentCount: number;
  hmCols: number;
  hmRows: number;
  simTimeSec: number;
  running: boolean;
  evacuating: boolean;
  /** Packed Float32Array [x0, y0, x1, y1, ...] */
  positions: Float32Array;
  /** Uint8Array: 0=walking, 1=ad_spot, 2=at_risk, 3=injured, 4=evacuating */
  states: Uint8Array;
  /** Uint8Array: 0..255 (easygoing -> difficult) */
  personalities: Uint8Array;
  /** Uint8Array: density * 32 per 2m x 2m cell */
  heatmap: Uint8Array;
}

export type AppMode = 'edit' | 'simulate';

export type EditorTool =
  | 'select'
  | 'land'
  | 'fence'
  | 'stage_main'
  | 'stage_second'
  | 'stage_tent'
  | 'guard_throttle'
  | 'guard_redirect'
  | 'ad_spot'
  | 'gate_entrance'
  | 'gate_exit'
  | 'delete';

export type ColorMode = 'status' | 'personality';
