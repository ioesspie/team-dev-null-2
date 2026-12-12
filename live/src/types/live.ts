import type { FestivalLayout, Vec2 } from '@sim/types/festival';
import type { RiskLevel } from '../constants';

export type DataMode = 'mock' | 'replay' | 'live';
export type SourceStatus = 'connected' | 'stale' | 'offline';
export type LiveTool = 'select' | 'medic';

export interface CellCoord {
  x: number; // column 0..199
  y: number; // row 0..149
}

export interface CameraDef {
  id: string;
  name: string;
  /** End-exclusive venue grid cell bounding box: [x0, y0, x1, y1] */
  bbox: [number, number, number, number];
}

export interface VenueZone {
  id: string;
  name: string;
  shortName: string;
  kind: 'stage_bowl' | 'plaza' | 'corridor' | 'vip' | 'amenity' | 'entrance';
  /** Polygon in grid cell coordinates (X right, Y down). */
  polygon: Vec2[];
  /** Label anchor in grid cell coordinates. */
  labelPos: Vec2;
  /** Relative baseline commercial visibility weight (for Ad-Value index). */
  adWeight: number;
}

export interface EmergencyCorridor {
  id: 'C1' | 'C2' | 'C3';
  name: string;
  /** Centerline polyline in grid cell coordinates. */
  polyline: Vec2[];
  /** Half-width in cells for corridor bonus & monitoring. */
  halfWidthCells: number;
  zoneId: string;
}

export interface AmbulanceGate {
  id: string;
  name: string;
  cell: CellCoord;
  preferredCorridor: 'C1' | 'C2' | 'C3';
}

export interface MedicalPost {
  id: string;
  name: string;
  cell: CellCoord;
}

export interface VenueConfig {
  id: string;
  name: string;
  subtitle: string;
  gridWidth: number;
  gridHeight: number;
  cellSizeM: number;
  /** Underlying Tidewatch CAD layout (400m x 300m, Y-down in Live Mode). */
  cadLayout: FestivalLayout;
  zones: VenueZone[];
  corridors: EmergencyCorridor[];
  ambulanceGates: AmbulanceGate[];
  medicalPosts: MedicalPost[];
  cameras: CameraDef[];
}

export interface TickSummary {
  tick: number;
  festivalTime: string;
  totalAttendance: number;
  peakDensity: number;
}

export interface DensityTick {
  tick: number;
  festivalTime: string;
  timestampMs: number;
  /** Row-major float32 [150 * 200], values in people per 2m x 2m cell. */
  grid: Float32Array;
  width: number;
  height: number;
  sourceMode: DataMode;
  summary?: {
    totalAttendance: number;
    peakDensity: number;
  };
}

export interface FrameIndexEntry {
  tick: number;
  cameraId: string;
  frameUrl: string;
  heatmapUrl?: string;
  metaUrl?: string;
  predictedCount?: number;
  groundTruthCount?: number;
}

export interface DensitySource {
  readonly mode: DataMode;
  init(): Promise<void>;
  getTickCount(): number;
  getTimelineSummaries(): TickSummary[];
  getTick(tick: number): Promise<DensityTick>;
  getLatestTick(): Promise<DensityTick>;
  getFrameEntry?(tick: number, cameraId: string): FrameIndexEntry | null;
  dispose(): void;
}

export interface RouteResult {
  gateId: string;
  gateName: string;
  corridorHint: string;
  reachable: boolean;
  path: CellCoord[];
  distanceM: number;
  etaSec: number;
  peakDensity: number;
  meanDensity: number;
  totalCost: number;
  blockedReason?: string;
}

export interface IncidentBeacon {
  id: string;
  cell: CellCoord;
  label: string;
  placedAtTime: string;
  placedAtTick: number;
}

export interface RerouteEvent {
  tick: number;
  festivalTime: string;
  previousGateName: string;
  previousCorridor: string;
  newGateName: string;
  newCorridor: string;
  reason: string;
  previousPath: CellCoord[];
}

export interface DispatchPlan {
  incident: IncidentBeacon;
  primary: RouteResult | null;
  alternatives: RouteResult[];
  allRoutes: RouteResult[];
  lastReroute: RerouteEvent | null;
  rerouteHistory: RerouteEvent[];
}

export type AlertType = 'crush_risk' | 'bottleneck' | 'corridor_blocked';
export type AlertSeverity = 'critical' | 'high' | 'warning';

export interface LiveAlert {
  id: string;
  type: AlertType;
  severity: AlertSeverity;
  zoneId: string;
  location: string;
  cell: CellCoord;
  currentDensity: number;
  trendPer10m: number;
  timestamp: string;
  recommendation: string;
}

export interface ZoneTelemetry {
  zoneId: string;
  name: string;
  shortName: string;
  headcount: number;
  areaM2: number;
  coveredAreaM2: number;
  effectiveDensity: number;
  peakDensity: number;
  riskLevel: RiskLevel;
  inflowPerMin: number;
  outflowPerMin: number;
  forecast10mDensity: number;
  forecast10mRisk: RiskLevel;
  centroid: CellCoord;
}

export interface LayerVisibility {
  heatmap: boolean;
  zones: boolean;
  corridors: boolean;
  flowArrows: boolean;
  densityGrid: boolean;
  cameraCoverage: boolean;
}

export interface CameraView {
  offsetX: number;
  offsetY: number;
  scale: number; // pixels per meter
}

export interface ToastMessage {
  id: string;
  level: 'info' | 'warning' | 'error';
  title: string;
  detail?: string;
  timestampMs: number;
}
