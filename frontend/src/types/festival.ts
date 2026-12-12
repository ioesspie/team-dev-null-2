export interface Vec2 {
  x: number;
  y: number;
}

export type StageKind = 'main' | 'second' | 'tent' | 'vip';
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
  /** Per-corner border radii in meters: [TL, TR, BR, BL] or one per custom_points vertex */
  corner_radii?: number[];
  /** Optional custom polygon vertices in stage-local coordinates relative to stage center */
  custom_points?: Vec2[];
  shape?: StageShape;
  capacity: number;
  popularity: number;
  active: boolean;
}

export type FenceKind = 'fence' | 'queue' | 'vip_queue';

export interface Fence {
  id: string;
  points: Vec2[];
  vip?: boolean;
  kind?: FenceKind;
}

export type GuardMode = 'throttle' | 'redirect';

export type GuardRole = 'security' | 'medic' | 'medic_alarm' | 'medic_patrol' | 'medic_static';

export interface Guard {
  id: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  mode: GuardMode;
  redirect_angle: number;
  queue_capacity?: number;
  mobile?: boolean;
  patrol_route?: Vec2[];
  role?: GuardRole;
}

export type AdSpotKind = 'ad' | 'ferris' | 'arcade' | 'food' | 'chill' | 'custom';

export interface AdSpot {
  id: string;
  name: string;
  kind?: AdSpotKind;
  x: number;
  y: number;
  radius: number;
  rotation?: number;
  pull_strength: number;
  dwell_seconds: number;
  active: boolean;
  /** People served at the same time (0 / missing = realistic default for the kind) */
  capacity?: number;
  /** Custom attraction type label, e.g. "Bungee Jump" */
  custom_type?: string;
  /** Display colour (#rrggbb) for custom attractions */
  color?: string;
  /** Enjoyment gained per second while being served (0 / missing = default) */
  fun?: number;
}

/** A reusable attraction design built in the editor (placed with the Custom Attraction tool). */
export interface CustomAttractionTemplate {
  name: string;
  custom_type: string;
  capacity: number;
  dwell_seconds: number;
  radius: number;
  pull_strength: number;
  fun: number;
  color: string;
}

export type GateKind = 'entrance' | 'vip_entrance' | 'exit' | 'queue' | 'spawn' | 'parking';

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

export type FestivalScenario =
  | 'normal'
  | 'headliner_rush'
  | 'weather_storm'
  | 'stage_changeover'
  | 'panic_stampede'
  | 'heatwave'
  | 'vip_spillover';

export interface SimConfig {
  target_crowd_size: number;
  difficult_ratio: number;
  vip_ratio?: number;
  injury_density_threshold: number;
  injury_exposure_seconds: number;
  speed_multiplier: number;
  exploration_mode?: boolean;
  scenario?: FestivalScenario;
}

export interface Road {
  id: string;
  name: string;
  points: Vec2[];
  width: number;
  edge_widths?: number[];
}

export interface LandParcel {
  id: string;
  name: string;
  points: Vec2[];
}

export interface Zone {
  id: string;
  name: string;
  color: string;
  points: Vec2[];
  opacity?: number;
}

export interface FestivalLayout {
  width: number;
  height: number;
  site_boundary: Vec2[];
  lands?: LandParcel[];
  zones?: Zone[];
  stages: Stage[];
  fences: Fence[];
  roads?: Road[];
  guards: Guard[];
  ad_spots: AdSpot[];
  gates: Gate[];
  config: SimConfig;
}

export interface IncidentMarker {
  x: number;
  y: number;
  kind: string;
  radius: number;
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
  /** Attractions: people waiting in line */
  queued?: number;
  capacity?: number;
  /** Attractions: estimated wait (s) for someone joining now */
  wait_sec?: number;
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
  exploration_mode?: boolean;
  scenario?: FestivalScenario;
  total_agents: number;
  vip_count?: number;
  queued_count: number;
  injured_count: number;
  treated_count?: number;
  at_risk_count: number;
  peak_density: number;
  ad_spot_visits: number;
  ad_spot_visits_easygoing: number;
  ad_spot_visits_difficult: number;
  currently_at_ad_spots: number;
  safety_score: number;
  enjoyment_index?: number;
  early_leavers?: number;
  active_incidents?: number;
  incident_markers?: IncidentMarker[];
  injury_hotspots: InjuryHotspot[];
  stage_counts: EntityCount[];
  ad_spot_counts: EntityCount[];
  entrance_counts?: EntityCount[];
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
  /** Packed Float32Array [gx0, gy0, gx1, gy1, ...] for live patrolling guards */
  guardPositions: Float32Array;
}

export type AppMode = 'edit' | 'simulate';

export type EditorTool =
  | 'select'
  | 'pan'
  | 'land'
  | 'zone'
  | 'fence'
  | 'road'
  | 'stage_main'
  | 'stage_second'
  | 'stage_tent'
  | 'stage_vip'
  | 'guard_throttle'
  | 'guard_redirect'
  | 'guard_medic'
  | 'guard_medic_alarm'
  | 'guard_medic_patrol'
  | 'guard_medic_static'
  | 'ad_spot'
  | 'fun_ferris'
  | 'fun_arcade'
  | 'fun_food'
  | 'fun_chill'
  | 'fun_custom'
  | 'gate_spawn'
  | 'gate_parking'
  | 'gate_entrance'
  | 'gate_vip'
  | 'gate_exit'
  | 'gate_queue';

export type ColorMode = 'status' | 'personality';
