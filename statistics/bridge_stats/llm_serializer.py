"""Compact Spatial-to-Text Serializer for Model-Agnostic LLM Reasoning."""

from __future__ import annotations

from typing import Optional

from contracts.schemas import (
    EvacuationRoute,
    SpatialMetricsSummary,
    VenueLayout,
    VenueYear,
)


def serialize_for_operator_copilot(
    layout: VenueLayout,
    metrics: Optional[SpatialMetricsSummary],
    prompt: str,
    year_comparison_target: Optional[VenueYear] = None,
) -> str:
    """Convert 2.0m x 2.0m CAD layout + telemetry into a compact LLM briefing."""
    lines = [
        f"VENUE: {layout.venue_name} ({layout.year}) | GRID: {layout.grid_width}x{layout.grid_height} cells @ {layout.cell_size_m}m",
        f"ASSETS ({len(layout.assets)}):",
    ]
    for a in layout.assets:
        lines.append(
            f"  - {a.id} [{a.asset_type}] '{a.name}' pos=({a.grid_x},{a.grid_y}) size={a.width_cells}x{a.height_cells} cap={a.capacity_per_tick} tput={a.throughput_per_min}/min"
        )

    if metrics is not None:
        lines.extend(
            [
                f"TELEMETRY (Tick {metrics.tick}): headcount={metrics.total_headcount}, mean={metrics.mean_density_p_m2} p/m2, "
                f"peak={metrics.peak_density_p_m2} p/m2, p95={metrics.p95_density_p_m2} p/m2, "
                f"safety={metrics.overall_safety_level}, crush_risk={metrics.crush_risk_score}/100, "
                f"evac_clearance={metrics.evacuation_clearance_min} min",
                "HOTSPOTS:",
            ]
        )
        if metrics.hotspots:
            for h in metrics.hotspots[:5]:
                lines.append(
                    f"  - {h.id}: ({h.grid_x},{h.grid_y}) [{h.world_x_m}m,{h.world_y_m}m] "
                    f"density={h.density_p_m2} p/m2 [{h.safety_level}] near={h.nearest_asset_id}"
                )
        else:
            lines.append("  - None above 3.5 p/m2.")

    if year_comparison_target:
        lines.append(f"COMPARISON_TARGET_YEAR: {year_comparison_target}")

    lines.append(f"OPERATOR_PROMPT: {prompt}")
    lines.append(
        "Respond with JSON containing keys: reply (str), safety_impact_summary (str), "
        "actions (list of {action_type, target_asset_id, params, rationale, expected_density_delta_pct})."
    )
    return "\n".join(lines)


def serialize_for_guest_guide(
    layout: VenueLayout,
    metrics: Optional[SpatialMetricsSummary],
    route: Optional[EvacuationRoute],
    current_x: int,
    current_y: int,
    query: str,
    mood: str,
) -> str:
    """Convert guest coordinates, route, and stage telemetry into a compact LLM prompt."""
    stages = [a for a in layout.assets if a.asset_type == "stage"]
    bars = [a for a in layout.assets if a.asset_type == "bar_food"]

    lines = [
        f"FESTIVAL: {layout.venue_name} ({layout.year}) | GUEST_POS: cell ({current_x},{current_y}) "
        f"[{current_x * layout.cell_size_m:.0f}m, {current_y * layout.cell_size_m:.0f}m] | MOOD: {mood}",
        "STAGES: " + ", ".join(f"{s.name} ({s.id})" for s in stages),
        "FOOD/BARS: " + ", ".join(f"{b.name} ({b.id})" for b in bars),
    ]
    if metrics is not None:
        lines.append(
            f"CROWD_STATUS: {metrics.overall_safety_level} | headcount={metrics.total_headcount} | peak={metrics.peak_density_p_m2} p/m2"
        )
    if route is not None:
        lines.append(
            f"SUGGESTED_ROUTE: to {route.target_exit_name} ({route.distance_m}m, ~{route.estimated_time_sec}s, max_density={route.max_density_along_route_p_m2} p/m2)"
        )
    lines.append(f"GUEST_QUERY: {query}")
    return "\n".join(lines)
