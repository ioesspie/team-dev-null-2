import type { GridPoint, RouteAlternative, RouteResponse, Venue } from '../types/contracts';
import { DENSITY_THRESHOLDS } from '../utils/thresholds';

export interface RouteValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Validates that an emergency route satisfies spatial & operational invariants:
 * - Non-empty path with at least 2 points
 * - All coordinates finite and within venue grid bounds
 * - Cells along path are walkable according to venue.walkable_mask
 * - Continuous path steps (no teleporting across the map)
 * - Origin matches a declared emergency entry point (within tolerance)
 * - Timestamp consistency with active frame
 */
export function validatePathGeometry(
  path: GridPoint[],
  venue: Venue,
  entryId: string,
  maxPpm2?: number,
): RouteValidationResult {
  if (!Array.isArray(path) || path.length < 2) {
    return { valid: false, reason: 'No passable path returned.' };
  }

  const entry = venue.emergency.entries.find((e) => e.id === entryId);
  if (!entry) {
    return { valid: false, reason: `Unknown emergency entry point "${entryId}".` };
  }

  // Verify start proximity to emergency entry
  const [sx, sy] = path[0];
  if (Math.hypot(sx - entry.x, sy - entry.y) > 4) {
    return {
      valid: false,
      reason: `Route origin (${sx}, ${sy}) does not align with entry "${entry.name}".`,
    };
  }

  let nonWalkableCount = 0;
  for (let i = 0; i < path.length; i++) {
    const pt = path[i];
    if (!Array.isArray(pt) || pt.length < 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
      return { valid: false, reason: `Invalid coordinate at waypoint ${i}.` };
    }
    const cx = Math.round(pt[0]);
    const cy = Math.round(pt[1]);
    if (cx < 0 || cx >= venue.width || cy < 0 || cy >= venue.height) {
      return { valid: false, reason: `Waypoint (${cx}, ${cy}) lies outside venue bounds.` };
    }
    if (venue.walkable_mask[cy * venue.width + cx] === 0) {
      nonWalkableCount++;
    }
    if (i > 0) {
      const prev = path[i - 1];
      const stepDist = Math.hypot(pt[0] - prev[0], pt[1] - prev[1]);
      // Allow reasonable simplified polyline segments (up to 6 cells), reject wild jumps
      if (stepDist > 8) {
        return {
          valid: false,
          reason: `Discontinuous jump (${stepDist.toFixed(1)} cells) between waypoints ${i - 1} and ${i}.`,
        };
      }
    }
  }

  if (nonWalkableCount > 0) {
    return {
      valid: false,
      reason: `Route crosses ${nonWalkableCount} non-walkable / blocked structure cell(s).`,
    };
  }

  if (typeof maxPpm2 === 'number' && maxPpm2 >= DENSITY_THRESHOLDS.CRITICAL_MIN) {
    return {
      valid: false,
      reason: `Route blocked by critical density (${maxPpm2.toFixed(1)} ppl/m² ≥ ${DENSITY_THRESHOLDS.CRITICAL_MIN} ppl/m²).`,
    };
  }

  return { valid: true };
}

export function validateRouteResponse(
  route: RouteResponse,
  venue: Venue,
  expectedT: number,
): RouteResponse {
  if (Math.abs(route.t - expectedT) > 1) {
    return {
      ...route,
      valid: false,
      invalid_reason: `Stale route timestamp (got t=${route.t}s, active t=${expectedT}s).`,
    };
  }

  const primaryCheck = route.valid
    ? validatePathGeometry(route.path, venue, route.entry_id, route.max_ppm2_on_path)
    : { valid: false, reason: route.invalid_reason || 'Route unavailable.' };

  const validatedAlts: RouteAlternative[] = (route.alternatives || []).map((alt) => {
    if (!alt.valid) return alt;
    const altCheck = validatePathGeometry(alt.path, venue, alt.entry_id, alt.max_ppm2_on_path);
    return {
      ...alt,
      valid: altCheck.valid,
      invalid_reason: altCheck.reason ?? alt.invalid_reason,
    };
  });

  return {
    ...route,
    valid: primaryCheck.valid,
    invalid_reason: primaryCheck.reason ?? route.invalid_reason,
    alternatives: validatedAlts,
  };
}
