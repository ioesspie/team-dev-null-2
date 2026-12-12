/**
 * Shared ML grid contract and crowd safety risk thresholds.
 * Single source of truth for heatmap rendering, A* routing, alerts, and analytics.
 */

export const GRID_W = 200;
export const GRID_H = 150;
export const GRID_CELLS = GRID_W * GRID_H; // 30,000
export const CELL_M = 2.0;
export const CELL_AREA_M2 = 4.0;
export const VENUE_WIDTH_M = GRID_W * CELL_M; // 400m
export const VENUE_HEIGHT_M = GRID_H * CELL_M; // 300m

/**
 * Exact crowd density risk thresholds (people / m²).
 * - < 2.0: Low (Green)
 * - 2.0 to < 3.5: Moderate (Yellow)
 * - 3.5 to < 5.0: High (Orange)
 * - >= 5.0: Critical (Red) — impassable for emergency routing
 */
export const DENSITY_THRESHOLDS = {
  MODERATE: 2.0,
  HIGH: 3.5,
  CRITICAL: 5.0,
} as const;

export const IMPASSABLE_DENSITY_PPL_M2 = DENSITY_THRESHOLDS.CRITICAL;

export type RiskLevel = 'low' | 'moderate' | 'high' | 'critical';

export function classifyRisk(pplPerM2: number): RiskLevel {
  if (pplPerM2 >= DENSITY_THRESHOLDS.CRITICAL) return 'critical';
  if (pplPerM2 >= DENSITY_THRESHOLDS.HIGH) return 'high';
  if (pplPerM2 >= DENSITY_THRESHOLDS.MODERATE) return 'moderate';
  return 'low';
}

export const RISK_COLORS: Record<
  RiskLevel,
  { hex: string; rgba: [number, number, number]; label: string; badgeClass: string }
> = {
  low: {
    hex: '#22c55e',
    rgba: [34, 197, 94],
    label: 'Low',
    badgeClass: 'text-emerald-400 bg-emerald-500/15 border-emerald-500/40',
  },
  moderate: {
    hex: '#eab308',
    rgba: [234, 179, 8],
    label: 'Moderate',
    badgeClass: 'text-yellow-300 bg-yellow-500/15 border-yellow-500/40',
  },
  high: {
    hex: '#f97316',
    rgba: [249, 115, 22],
    label: 'High',
    badgeClass: 'text-orange-400 bg-orange-500/15 border-orange-500/40',
  },
  critical: {
    hex: '#ef4444',
    rgba: [239, 68, 68],
    label: 'Critical',
    badgeClass: 'text-red-400 bg-red-500/20 border-red-500/50',
  },
};

/** Convert raw cell value (people per 2m×2m cell) to people/m². */
export function cellValueToPplM2(cellValue: number): number {
  if (!Number.isFinite(cellValue) || cellValue <= 0) return 0;
  return cellValue / CELL_AREA_M2;
}

/**
 * Festival evening timeline: 20:00 -> 23:30 (210 minutes) at 5-minute ticks (43 ticks: 0..42).
 * Tick 19 = 20:00 + 95 min = 21:35 (Headliner bottleneck scenario on Central Spine J / C2).
 */
export const TIMELINE_START_MIN = 20 * 60; // 1200 (20:00)
export const TIMELINE_END_MIN = 23 * 60 + 30; // 1410 (23:30)
export const TIMELINE_STEP_MIN = 5;
export const TIMELINE_TICK_COUNT =
  Math.floor((TIMELINE_END_MIN - TIMELINE_START_MIN) / TIMELINE_STEP_MIN) + 1; // 43
export const BOTTLENECK_TICK = 19; // 21:35

export function tickToFestivalTime(tick: number): string {
  const clamped = Math.max(0, Math.min(TIMELINE_TICK_COUNT - 1, Math.round(tick)));
  const totalMin = TIMELINE_START_MIN + clamped * TIMELINE_STEP_MIN;
  const hh = Math.floor(totalMin / 60) % 24;
  const mm = totalMin % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function festivalTimeToTick(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  const total = h * 60 + m;
  return Math.max(
    0,
    Math.min(TIMELINE_TICK_COUNT - 1, Math.round((total - TIMELINE_START_MIN) / TIMELINE_STEP_MIN)),
  );
}

/** Source reliability thresholds (milliseconds). */
export const SOURCE_STALE_MS = 10_000;
export const SOURCE_OFFLINE_MS = 25_000;

/** Rerouting hysteresis: trigger reroute if cost rises by >= 22% or route crosses critical cell. */
export const REROUTE_COST_INCREASE_RATIO = 0.22;
export const REROUTE_MIN_IMPROVEMENT_RATIO = 0.08;

/** Ambulance speeds (m/s) used for ETA calculation. */
export const AMBULANCE_BASE_SPEED_MPS = 4.5; // ~16 km/h in clear corridor
export const AMBULANCE_MIN_SPEED_MPS = 0.9; // crawling through dense crowd

/** Shared storage keys for Simulator <-> Live Mode context handoff. */
export const LIVE_CONTEXT_STORAGE_KEY = 'tidewatch_live_context_v1';
export const SIM_SESSION_STORAGE_KEY = 'tidewatch_session_v1';
