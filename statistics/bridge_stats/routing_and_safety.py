"""Pre-Simulation CAD Safety Validator & Density-Penalized A* Evacuation Router."""

from __future__ import annotations

import heapq
import math
from collections import deque
from typing import Optional

import numpy as np

from bridge_stats.vision_adapter import build_walkable_mask
from contracts.schemas import (
    EvacuationRoute,
    RouteWaypoint,
    SafetyRuleFinding,
    SafetyValidationReport,
    VenueAsset,
    VenueLayout,
)


def validate_cad_layout(layout: VenueLayout) -> SafetyValidationReport:
    """Audit a 2.0m x 2.0m CAD layout for festival crowd-safety compliance."""
    violations: list[SafetyRuleFinding] = []
    warnings: list[SafetyRuleFinding] = []

    exits = [a for a in layout.assets if a.asset_type == "exit_gate"]
    medicals = [a for a in layout.assets if a.asset_type == "medical_tent"]
    stages = [a for a in layout.assets if a.asset_type == "stage"]

    # Rule 1: At least 2 independent exit gates
    if len(exits) < 2:
        violations.append(
            SafetyRuleFinding(
                rule_id="EXIT_MIN_COUNT",
                severity="VIOLATION",
                message=f"Layout has {len(exits)} exit gate(s); minimum 2 required for safe egress.",
            )
        )

    # Rule 2: Minimum exit gate width >= 4.0m (2 cells)
    exit_widths_m = [
        max(e.width_cells, e.height_cells) * layout.cell_size_m for e in exits
    ]
    min_exit_width_m = min(exit_widths_m) if exit_widths_m else 0.0
    for e in exits:
        effective_span_m = max(e.width_cells, e.height_cells) * layout.cell_size_m
        if effective_span_m < 4.0:
            violations.append(
                SafetyRuleFinding(
                    rule_id="EXIT_MIN_WIDTH",
                    severity="VIOLATION",
                    asset_id=e.id,
                    grid_x=e.grid_x,
                    grid_y=e.grid_y,
                    message=f"Exit '{e.name}' span is {effective_span_m:.1f}m (< 4.0m minimum).",
                )
            )

    # Rule 3: At least 1 medical hub
    if len(medicals) < 1:
        violations.append(
            SafetyRuleFinding(
                rule_id="MEDICAL_REQUIRED",
                severity="VIOLATION",
                message="At least 1 medical_tent hub is required on the festival ground.",
            )
        )

    # Rule 4: Bounds and non-walkable overlap check
    occupied: dict[tuple[int, int], str] = {}
    for asset in layout.assets:
        if (
            asset.grid_x < 0
            or asset.grid_y < 0
            or asset.grid_x + asset.width_cells > layout.grid_width
            or asset.grid_y + asset.height_cells > layout.grid_height
        ):
            violations.append(
                SafetyRuleFinding(
                    rule_id="ASSET_OUT_OF_BOUNDS",
                    severity="VIOLATION",
                    asset_id=asset.id,
                    grid_x=asset.grid_x,
                    grid_y=asset.grid_y,
                    message=f"Asset '{asset.name}' extends outside {layout.grid_width}x{layout.grid_height} grid.",
                )
            )
            continue

        if not asset.is_walkable:
            for y in range(asset.grid_y, asset.grid_y + asset.height_cells):
                for x in range(asset.grid_x, asset.grid_x + asset.width_cells):
                    if (x, y) in occupied:
                        violations.append(
                            SafetyRuleFinding(
                                rule_id="ASSET_OVERLAP",
                                severity="VIOLATION",
                                asset_id=asset.id,
                                grid_x=x,
                                grid_y=y,
                                message=f"Solid asset '{asset.name}' overlaps '{occupied[(x, y)]}' at ({x}, {y}).",
                            )
                        )
                        break
                    occupied[(x, y)] = asset.id

    # Rule 5: Stage-to-exit clearance (>= 10.0m)
    for st in stages:
        st_cx = (st.grid_x + st.width_cells / 2.0) * layout.cell_size_m
        st_cy = (st.grid_y + st.height_cells / 2.0) * layout.cell_size_m
        for ex in exits:
            ex_cx = (ex.grid_x + ex.width_cells / 2.0) * layout.cell_size_m
            ex_cy = (ex.grid_y + ex.height_cells / 2.0) * layout.cell_size_m
            dist_m = math.hypot(st_cx - ex_cx, st_cy - ex_cy)
            if dist_m < 10.0:
                warnings.append(
                    SafetyRuleFinding(
                        rule_id="STAGE_EXIT_PROXIMITY",
                        severity="WARNING",
                        asset_id=st.id,
                        message=f"Stage '{st.name}' is only {dist_m:.1f}m from exit '{ex.name}' (< 10.0m).",
                    )
                )

    # Rule 6: Exit throughput vs total stage capacity
    total_stage_cap = sum(s.capacity_per_tick for s in stages)
    total_exit_throughput = sum(e.throughput_per_min for e in exits)
    if total_stage_cap > 0 and total_exit_throughput > 0:
        est_clear_min = total_stage_cap / total_exit_throughput
        if est_clear_min > 25.0:
            warnings.append(
                SafetyRuleFinding(
                    rule_id="EGRESS_CLEARANCE_SLOW",
                    severity="WARNING",
                    message=f"Nominal stage-capacity egress time is {est_clear_min:.1f} min (> 25.0 min target).",
                )
            )

    # Rule 7: Reachability (BFS from all exit cells across walkable mask)
    exit_coverage_pct = _compute_exit_coverage_pct(layout, exits)
    if exit_coverage_pct < 85.0:
        violations.append(
            SafetyRuleFinding(
                rule_id="WALKABLE_ISOLATION",
                severity="VIOLATION",
                message=f"Only {exit_coverage_pct:.1f}% of walkable cells can reach an exit gate.",
            )
        )

    penalty = len(violations) * 22.0 + len(warnings) * 6.0
    score = max(0.0, round(100.0 - penalty, 1))
    passed = len(violations) == 0

    return SafetyValidationReport(
        venue_id=layout.venue_id,
        year=layout.year,
        passed=passed,
        score_0_to_100=score,
        violations=violations,
        warnings=warnings,
        exit_coverage_pct=round(exit_coverage_pct, 1),
        min_exit_width_m=round(min_exit_width_m, 2),
        total_exit_throughput_per_min=round(total_exit_throughput, 1),
    )


def _compute_exit_coverage_pct(layout: VenueLayout, exits: list[VenueAsset]) -> float:
    mask = build_walkable_mask(layout)
    total_walkable = int(np.sum(mask))
    if total_walkable == 0 or not exits:
        return 0.0

    visited = np.zeros_like(mask, dtype=bool)
    q: deque[tuple[int, int]] = deque()
    for ex in exits:
        for y in range(max(0, ex.grid_y), min(layout.grid_height, ex.grid_y + ex.height_cells)):
            for x in range(max(0, ex.grid_x), min(layout.grid_width, ex.grid_x + ex.width_cells)):
                if mask[y, x] and not visited[y, x]:
                    visited[y, x] = True
                    q.append((x, y))

    while q:
        cx, cy = q.popleft()
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = cx + dx, cy + dy
            if 0 <= nx < layout.grid_width and 0 <= ny < layout.grid_height:
                if mask[ny, nx] and not visited[ny, nx]:
                    visited[ny, nx] = True
                    q.append((nx, ny))

    return float(np.sum(visited)) / float(total_walkable) * 100.0


def compute_evacuation_route(
    layout: VenueLayout,
    density_grid: list[list[float]],
    origin_x: int,
    origin_y: int,
    target_asset_id: Optional[str] = None,
) -> EvacuationRoute:
    """Run density-penalized 8-directional A* from (origin_x, origin_y) to an exit or target."""
    mask = build_walkable_mask(layout)
    grid = np.array(density_grid, dtype=np.float64)
    w, h = layout.grid_width, layout.grid_height

    ox = max(0, min(w - 1, origin_x))
    oy = max(0, min(h - 1, origin_y))
    if not mask[oy, ox]:
        ox, oy = _nearest_walkable_cell(mask, ox, oy)

    if target_asset_id:
        targets = [a for a in layout.assets if a.id == target_asset_id]
    else:
        targets = [a for a in layout.assets if a.asset_type == "exit_gate"]

    if not targets:
        return EvacuationRoute(
            origin_x=ox,
            origin_y=oy,
            target_exit_id="none",
            target_exit_name="No Target Available",
            path=[],
            distance_m=0.0,
            estimated_time_sec=0.0,
            max_density_along_route_p_m2=0.0,
            is_safe=False,
        )

    best_route: Optional[EvacuationRoute] = None
    for target in targets:
        goal_x, goal_y = _target_anchor_cell(target, mask)
        route = _astar_single(layout, mask, grid, ox, oy, goal_x, goal_y, target)
        if route is not None:
            if best_route is None or route.estimated_time_sec < best_route.estimated_time_sec:
                best_route = route

    if best_route is None:
        t0 = targets[0]
        return EvacuationRoute(
            origin_x=ox,
            origin_y=oy,
            target_exit_id=t0.id,
            target_exit_name=t0.name,
            path=[],
            distance_m=0.0,
            estimated_time_sec=0.0,
            max_density_along_route_p_m2=float(grid[oy, ox]),
            is_safe=False,
        )
    return best_route


def _nearest_walkable_cell(mask: np.ndarray, ox: int, oy: int) -> tuple[int, int]:
    h, w = mask.shape
    ys, xs = np.where(mask)
    if xs.size == 0:
        return ox, oy
    dists = (xs - ox) ** 2 + (ys - oy) ** 2
    idx = int(np.argmin(dists))
    return int(xs[idx]), int(ys[idx])


def _target_anchor_cell(asset: VenueAsset, mask: np.ndarray) -> tuple[int, int]:
    cx = min(mask.shape[1] - 1, max(0, asset.grid_x + asset.width_cells // 2))
    cy = min(mask.shape[0] - 1, max(0, asset.grid_y + asset.height_cells // 2))
    if mask[cy, cx]:
        return cx, cy
    return _nearest_walkable_cell(mask, cx, cy)


def _astar_single(
    layout: VenueLayout,
    mask: np.ndarray,
    grid: np.ndarray,
    ox: int,
    oy: int,
    gx: int,
    gy: int,
    target: VenueAsset,
) -> Optional[EvacuationRoute]:
    w, h = layout.grid_width, layout.grid_height
    cell_m = layout.cell_size_m

    neighbors = [
        (1, 0, 1.0),
        (-1, 0, 1.0),
        (0, 1, 1.0),
        (0, -1, 1.0),
        (1, 1, math.sqrt(2.0)),
        (1, -1, math.sqrt(2.0)),
        (-1, 1, math.sqrt(2.0)),
        (-1, -1, math.sqrt(2.0)),
    ]

    open_heap: list[tuple[float, int, int]] = [(0.0, ox, oy)]
    g_score: dict[tuple[int, int], float] = {(ox, oy): 0.0}
    came_from: dict[tuple[int, int], tuple[int, int]] = {}

    while open_heap:
        _, cx, cy = heapq.heappop(open_heap)
        if (cx, cy) == (gx, gy):
            cells = _reconstruct_path(came_from, (gx, gy))
            return _build_route_model(layout, grid, cells, ox, oy, target)

        current_g = g_score[(cx, cy)]
        for dx, dy, step_mult in neighbors:
            nx, ny = cx + dx, cy + dy
            if not (0 <= nx < w and 0 <= ny < h) or not mask[ny, nx]:
                continue
            d_val = float(grid[ny, nx])
            # Penalize dense crowd pockets heavily so routes steer around crushes
            crowd_penalty = 1.0 + 2.5 * (max(0.0, d_val) ** 1.5)
            tentative_g = current_g + step_mult * cell_m * crowd_penalty
            if tentative_g < g_score.get((nx, ny), float("inf")):
                came_from[(nx, ny)] = (cx, cy)
                g_score[(nx, ny)] = tentative_g
                h_cost = math.hypot(gx - nx, gy - ny) * cell_m
                heapq.heappush(open_heap, (tentative_g + h_cost, nx, ny))

    return None


def _reconstruct_path(
    came_from: dict[tuple[int, int], tuple[int, int]], current: tuple[int, int]
) -> list[tuple[int, int]]:
    path = [current]
    while current in came_from:
        current = came_from[current]
        path.append(current)
    path.reverse()
    return path


def _build_route_model(
    layout: VenueLayout,
    grid: np.ndarray,
    cells: list[tuple[int, int]],
    ox: int,
    oy: int,
    target: VenueAsset,
) -> EvacuationRoute:
    cell_m = layout.cell_size_m
    waypoints = [
        RouteWaypoint(
            grid_x=x,
            grid_y=y,
            world_x_m=round((x + 0.5) * cell_m, 2),
            world_y_m=round((y + 0.5) * cell_m, 2),
        )
        for x, y in cells
    ]

    distance_m = 0.0
    total_time_sec = 0.0
    max_density = 0.0
    for i in range(1, len(cells)):
        x0, y0 = cells[i - 1]
        x1, y1 = cells[i]
        seg_m = math.hypot(x1 - x0, y1 - y0) * cell_m
        distance_m += seg_m
        d = float(grid[y1, x1])
        max_density = max(max_density, d)
        # Walking speed drops from 1.35 m/s in open space down to 0.35 m/s in crush
        speed_mps = max(0.35, 1.35 - 0.18 * d)
        total_time_sec += seg_m / speed_mps

    return EvacuationRoute(
        origin_x=ox,
        origin_y=oy,
        target_exit_id=target.id,
        target_exit_name=target.name,
        path=waypoints,
        distance_m=round(distance_m, 2),
        estimated_time_sec=round(total_time_sec, 1),
        max_density_along_route_p_m2=round(max_density, 3),
        is_safe=max_density < 4.5,
    )
