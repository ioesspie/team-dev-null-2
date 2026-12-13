export type DataMode = 'mock' | 'live' | 'replay';
export type DensitySourceUnits = 'people_per_cell' | 'ppm2';
export type RiskLevel = 'safe' | 'warning' | 'high' | 'critical';
export type AlertKind = 'bottleneck' | 'corridor_blocked' | 'crush_risk';
export type AlertSeverity = 'low' | 'medium' | 'high' | 'critical';

export type ZoneCategory =
  | 'stage'
  | 'bar'
  | 'food'
  | 'toilet'
  | 'bridge'
  | 'plaza'
  | 'vip'
  | 'gate'
  | 'beach'
  | 'other';

export type GridPoint = [number, number]; // [x, y] in grid-cell coordinates

export interface ZoneDefinition {
  id: string;
  name: string;
  shortName?: string;
  category: ZoneCategory;
  /** Polygon vertices in grid-cell coordinates [x, y] */
  polygon: GridPoint[];
  /** Optional explicit label anchor in grid-cell coordinates */
  label_pos?: GridPoint;
  area_m2?: number;
  capacity?: number;
}

export interface EmergencyEntry {
  id: string;
  name: string;
  x: number;
  y: number;
  road_access?: string;
}

export interface MedicalPost {
  id: string;
  name: string;
  x: number;
  y: number;
}

export interface EmergencyCorridor {
  id: string;
  name: string;
  path: GridPoint[];
  width_cells?: number;
}

export interface CameraDefinition {
  id: string;
  name: string;
  x: number;
  y: number;
  heading_deg?: number;
  fov_deg?: number;
  range_cells?: number;
}

export interface Venue {
  id: string;
  name: string;
  subtitle: string;
  /** Monotonically increasing layout version from live Rust simulator */
  version?: number;
  cell_m: number;
  width: number;
  height: number;
  /** Normalized flat walkable mask of length width * height (1 = walkable, 0 = blocked) */
  walkable_mask: Uint8Array;
  zones: ZoneDefinition[];
  emergency: {
    entries: EmergencyEntry[];
    medical_posts: MedicalPost[];
    corridors: EmergencyCorridor[];
  };
  cameras: CameraDefinition[];
  /** Optional gates-open base timestamp in minutes from midnight (default 20:00 = 1200) */
  gates_open_min?: number;
}

export interface FlowVector {
  /** Grid-cell coordinates */
  x: number;
  y: number;
  /** Velocity / flux direction in grid cells per minute */
  vx: number;
  vy: number;
  magnitude: number;
}

export interface DensityFrame {
  t: number;
  width: number;
  height: number;
  cell_m: number;
  /** Always normalized to people per square metre (ppl/m^2) for rendering */
  units: 'ppm2';
  sourceUnits: DensitySourceUnits;
  /** Flat row-major Float32Array of length width * height (index = y * width + x) */
  data: Float32Array;
  peakPpm2: number;
  totalPeople: number;
  flowVectors: FlowVector[];
}

export interface ZoneMetrics {
  zone_id: string;
  count: number;
  ppm2: number;
  level: RiskLevel;
  inflow: number;
  outflow: number;
  dwell_person_min: number;
  forecast_10min: number;
}

export interface AlertItem {
  id: string;
  kind: AlertKind;
  zone_id?: string;
  corridor_id?: string;
  cells?: GridPoint[];
  severity: AlertSeverity;
  message: string;
  action: string;
  t: number;
  forecast_min?: number;
  focus?: GridPoint;
}

export interface RouteAlternative {
  id: string;
  label: string;
  entry_id: string;
  entry_name: string;
  path: GridPoint[];
  length_m: number;
  eta_s: number;
  max_ppm2_on_path: number;
  valid: boolean;
  invalid_reason?: string;
}

export interface RouteResponse {
  incident: { x: number; y: number };
  t: number;
  entry_id: string;
  entry_name: string;
  path: GridPoint[];
  length_m: number;
  eta_s: number;
  max_ppm2_on_path: number;
  valid: boolean;
  invalid_reason?: string;
  alternatives: RouteAlternative[];
}

export interface AdZoneMetrics {
  zone_id: string;
  zone_name: string;
  category: ZoneCategory;
  person_minutes: number;
  share: number;
  price_index: number;
  price_eur: number;
  avg_ppm2: number;
  peak_ppm2: number;
}

export interface TimelineSparkPoint {
  t: number;
  peakPpm2: number;
  totalAttendance: number;
  alertCount: number;
}

export type AppView =
  | 'home'
  | 'why-us'
  | 'live-ops'
  | 'business-ads'
  | 'model-proof'
  | 'simulator'
  | 'download';

export type ActiveTool = 'select' | 'medic';

export interface LayerVisibility {
  heatmap: boolean;
  zones: boolean;
  corridors: boolean;
  flowArrows: boolean;
  densityGrid: boolean;
}
