"""Statistical Crowd Metrics Engine for Hackstage: Master Tracker.

Computes Fruin / Keith Still crowd safety levels, headcounts, zone utilization,
crush risk scores, local maxima hotspots, and subsampled pressure-gradient flow vectors.
"""

from __future__ import annotations

import numpy as np

from bridge_stats.vision_adapter import build_walkable_mask
from contracts.schemas import (
    DensityFrame,
    FlowSample,
    HotspotAlert,
    SafetyLevel,
    SpatialMetricsSummary,
    VenueAsset,
    VenueLayout,
    ZoneMetric,
)


def classify_safety_level(density_p_m2: float) -> SafetyLevel:
    """Classify crowd density (people/m^2) using Fruin / Still thresholds."""
    if density_p_m2 < 2.0:
        return "GREEN"
    if density_p_m2 < 3.5:
        return "YELLOW"
    if density_p_m2 < 4.5:
        return "ORANGE"
    if density_p_m2 < 6.0:
        return "RED"
    return "CRITICAL"


def _asset_sampling_box(
    asset: VenueAsset, grid_w: int, grid_h: int, halo_cells: int = 3
) -> tuple[int, int, int, int]:
    """Return bounding box around an asset; expands into front/halo for solid assets."""
    x0 = max(0, asset.grid_x - halo_cells)
    y0 = max(0, asset.grid_y - halo_cells)
    x1 = min(grid_w, asset.grid_x + asset.width_cells + halo_cells)
    y1 = min(grid_h, asset.grid_y + asset.height_cells + halo_cells)
    return x0, y0, x1, y1


def compute_spatial_metrics(
    layout: VenueLayout, frame: DensityFrame
) -> SpatialMetricsSummary:
    """Compute complete spatial statistics from a VenueLayout and DensityFrame."""
    grid = np.array(frame.density_grid, dtype=np.float64)
    walkable_mask = build_walkable_mask(layout)
    cell_area_m2 = layout.cell_size_m * layout.cell_size_m

    walkable_densities = grid[walkable_mask]
    if walkable_densities.size == 0:
        walkable_densities = np.array([0.0], dtype=np.float64)

    total_headcount = int(round(float(np.sum(walkable_densities) * cell_area_m2)))
    mean_density = float(np.mean(walkable_densities))
    peak_density = float(np.max(walkable_densities))
    p95_density = float(np.percentile(walkable_densities, 95))

    # Crush risk score (0-100): weighted blend of peak density, high-density area ratio, and p95
    high_risk_ratio = float(np.mean(walkable_densities >= 4.0))
    crush_risk_score = min(
        100.0,
        round((peak_density / 7.0) * 50.0 + (p95_density / 5.0) * 25.0 + high_risk_ratio * 100.0, 2),
    )

    total_exit_throughput = sum(
        a.throughput_per_min for a in layout.assets if a.asset_type == "exit_gate"
    )
    evacuation_clearance_min = round(
        total_headcount / max(total_exit_throughput, 120.0), 2
    )

    # Zone metrics per asset
    zone_metrics: list[ZoneMetric] = []
    for asset in layout.assets:
        x0, y0, x1, y1 = _asset_sampling_box(asset, layout.grid_width, layout.grid_height)
        sub_grid = grid[y0:y1, x0:x1]
        sub_mask = walkable_mask[y0:y1, x0:x1]
        vals = sub_grid[sub_mask]
        if vals.size == 0:
            z_mean, z_peak, z_headcount = 0.0, 0.0, 0.0
        else:
            z_mean = float(np.mean(vals))
            z_peak = float(np.max(vals))
            z_headcount = float(np.sum(vals) * cell_area_m2)

        cap = asset.capacity_per_tick if asset.capacity_per_tick > 0 else max(1, int(vals.size * cell_area_m2 * 2.5))
        util_pct = round(min(200.0, (z_headcount / cap) * 100.0), 1)

        zone_metrics.append(
            ZoneMetric(
                asset_id=asset.id,
                asset_name=asset.name,
                asset_type=asset.asset_type,
                cell_count=int(vals.size),
                total_headcount=round(z_headcount, 1),
                mean_density_p_m2=round(z_mean, 3),
                peak_density_p_m2=round(z_peak, 3),
                safety_level=classify_safety_level(z_peak),
                utilization_pct=util_pct,
            )
        )

    # Hotspot detection (top local peaks >= 3.5 p/m^2 separated by >= 4 cells)
    hotspots = _detect_hotspots(layout, grid, walkable_mask, threshold=3.5, min_dist_cells=4)

    # Subsampled pressure-relief flow vectors (negative gradient of density)
    gy, gx = np.gradient(grid)
    flow_samples: list[FlowSample] = []
    step = 6
    for y in range(2, layout.grid_height - 2, step):
        for x in range(2, layout.grid_width - 2, step):
            if not walkable_mask[y, x]:
                continue
            vx = float(-gx[y, x])
            vy = float(-gy[y, x])
            mag = float(np.hypot(vx, vy))
            if mag > 0.05:
                flow_samples.append(
                    FlowSample(
                        grid_x=x,
                        grid_y=y,
                        vx=round(vx / mag, 3),
                        vy=round(vy / mag, 3),
                    )
                )

    return SpatialMetricsSummary(
        tick=frame.tick,
        timestamp=frame.timestamp,
        total_headcount=total_headcount,
        mean_density_p_m2=round(mean_density, 3),
        peak_density_p_m2=round(peak_density, 3),
        p95_density_p_m2=round(p95_density, 3),
        overall_safety_level=classify_safety_level(peak_density),
        crush_risk_score=crush_risk_score,
        evacuation_clearance_min=evacuation_clearance_min,
        zone_metrics=zone_metrics,
        hotspots=hotspots,
        flow_vectors_sample=flow_samples,
    )


def _detect_hotspots(
    layout: VenueLayout,
    grid: np.ndarray,
    walkable_mask: np.ndarray,
    threshold: float = 3.5,
    min_dist_cells: int = 4,
    max_hotspots: int = 8,
) -> list[HotspotAlert]:
    candidates = np.argwhere((grid >= threshold) & walkable_mask)
    if candidates.size == 0:
        return []

    # Sort descending by density
    values = grid[candidates[:, 0], candidates[:, 1]]
    order = np.argsort(-values)
    selected: list[HotspotAlert] = []

    for idx in order:
        y, x = int(candidates[idx, 0]), int(candidates[idx, 1])
        val = float(grid[y, x])
        if any(
            (x - h.grid_x) ** 2 + (y - h.grid_y) ** 2 < min_dist_cells**2
            for h in selected
        ):
            continue

        nearest_id = _find_nearest_asset_id(layout, x, y)
        level = classify_safety_level(val)
        selected.append(
            HotspotAlert(
                id=f"hotspot_{len(selected) + 1:02d}",
                grid_x=x,
                grid_y=y,
                world_x_m=round((x + 0.5) * layout.cell_size_m, 2),
                world_y_m=round((y + 0.5) * layout.cell_size_m, 2),
                density_p_m2=round(val, 3),
                safety_level=level,
                nearest_asset_id=nearest_id,
                message=f"{level} crowd pocket ({val:.2f} p/m^2) near {nearest_id or 'open ground'}.",
            )
        )
        if len(selected) >= max_hotspots:
            break

    return selected


def _find_nearest_asset_id(layout: VenueLayout, gx: int, gy: int) -> str | None:
    best_id: str | None = None
    best_dist = float("inf")
    for asset in layout.assets:
        cx = asset.grid_x + asset.width_cells / 2.0
        cy = asset.grid_y + asset.height_cells / 2.0
        d = (gx - cx) ** 2 + (gy - cy) ** 2
        if d < best_dist:
            best_dist = d
            best_id = asset.id
    return best_id
