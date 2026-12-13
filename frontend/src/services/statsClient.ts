import type { FestivalLayout, SimFrame } from '../types/festival';

const STATS_API_URL = (
  import.meta.env.VITE_STATS_API_URL ?? 'http://localhost:8000'
).replace(/\/+$/, '');

export type SafetyLevel = 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'CRITICAL';

export interface SafetyRuleFinding {
  rule_id: string;
  severity: 'VIOLATION' | 'WARNING';
  message: string;
  asset_id?: string | null;
}

export interface SafetyValidationReport {
  venue_id: string;
  year: string;
  passed: boolean;
  score_0_to_100: number;
  violations: SafetyRuleFinding[];
  warnings: SafetyRuleFinding[];
  exit_coverage_pct: number;
  min_exit_width_m: number;
  total_exit_throughput_per_min: number;
}

export interface ZoneMetric {
  asset_id: string;
  asset_name: string;
  asset_type: string;
  total_headcount: number;
  mean_density_p_m2: number;
  peak_density_p_m2: number;
  safety_level: SafetyLevel;
  utilization_pct: number;
}

export interface HotspotAlert {
  id: string;
  grid_x: number;
  grid_y: number;
  density_p_m2: number;
  safety_level: SafetyLevel;
  nearest_asset_id?: string | null;
  message: string;
}

export interface SpatialMetricsSummary {
  tick: number;
  timestamp: string;
  total_headcount: number;
  mean_density_p_m2: number;
  peak_density_p_m2: number;
  p95_density_p_m2: number;
  overall_safety_level: SafetyLevel;
  crush_risk_score: number;
  evacuation_clearance_min: number;
  zone_metrics: ZoneMetric[];
  hotspots: HotspotAlert[];
}

export interface EvacuationRouteSummary {
  target_exit_id: string;
  target_exit_name: string;
  distance_m: number;
  estimated_time_sec: number;
  max_density_along_route_p_m2: number;
  is_safe: boolean;
}

export interface TidewatchAnalyzeResponse {
  venue_layout: Record<string, unknown>;
  safety_report: SafetyValidationReport;
  metrics: SpatialMetricsSummary;
  evacuation_route: EvacuationRouteSummary;
}

export interface CADActionSuggestion {
  action_type: string;
  target_asset_id?: string | null;
  params: Record<string, unknown>;
  rationale: string;
  expected_density_delta_pct: number;
}

export interface CopilotCADResponse {
  reply: string;
  model_used: string;
  mode: string;
  actions: CADActionSuggestion[];
  safety_impact_summary: string;
}

export interface StatsHealthResponse {
  status: string;
  service: string;
  vision_mode: string;
  llm_mode: string;
  seeded_years: string[];
}

export async function fetchStatsHealth(signal?: AbortSignal): Promise<StatsHealthResponse> {
  const res = await fetch(`${STATS_API_URL}/api/health`, { signal });
  if (!res.ok) throw new Error(`Health check failed (${res.status})`);
  return res.json();
}

export async function analyzeTidewatchLayout(
  layout: FestivalLayout,
  frame?: SimFrame | null,
  signal?: AbortSignal,
): Promise<TidewatchAnalyzeResponse> {
  const payload: Record<string, unknown> = {
    layout,
    tick: frame ? Math.floor(frame.simTimeSec) : 0,
  };
  if (frame && frame.heatmap.length > 0 && frame.hmCols > 0 && frame.hmRows > 0) {
    payload.heatmap_u8 = Array.from(frame.heatmap);
    payload.hm_cols = frame.hmCols;
    payload.hm_rows = frame.hmRows;
  }

  const res = await fetch(`${STATS_API_URL}/api/tidewatch/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) throw new Error(`Analyze failed (${res.status})`);
  return res.json();
}

export async function syncLiveLayout(layout: FestivalLayout): Promise<void> {
  await fetch(`${STATS_API_URL}/api/live/layout`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(layout),
  }).catch(() => {
    // Non-fatal if statistics backend is offline
  });
}

export async function runCadCopilot(
  venueLayout: Record<string, unknown>,
  metrics: SpatialMetricsSummary | null,
  prompt: string,
  signal?: AbortSignal,
): Promise<CopilotCADResponse> {
  const res = await fetch(`${STATS_API_URL}/api/copilot/cad`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      venue_layout: venueLayout,
      metrics,
      prompt,
    }),
    signal,
  });
  if (!res.ok) throw new Error(`Copilot failed (${res.status})`);
  return res.json();
}
