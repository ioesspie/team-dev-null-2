"""Single-source-of-truth Pydantic v2 contracts for Hackstage: Master Tracker.

Shared between:
- Upstream Kaggle Vision & LLM models (Teammate B)
- Statistical Middleware & Safety Engine (bridge_stats)
- Downstream React + Three.js 3D CAD Editor & Simulator (Teammate A)
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

VenueYear = Literal["2025", "2026", "2027"]

AssetType = Literal[
    "stage",
    "exit_gate",
    "medical_tent",
    "bar_food",
    "vip_deck",
    "sound_tower",
    "sanitation",
    "security_checkpoint",
    "obstacle",
    "walkway",
]

SafetyLevel = Literal["GREEN", "YELLOW", "ORANGE", "RED", "CRITICAL"]


class VenueAsset(BaseModel):
    """A 3D CAD object placed on the 2.0m x 2.0m spatial festival grid."""

    id: str = Field(..., description="Unique asset identifier (e.g. 'stage_main_01').")
    name: str = Field(..., description="Human-readable label.")
    asset_type: AssetType
    grid_x: int = Field(..., ge=0, description="Top-left X cell index on grid.")
    grid_y: int = Field(..., ge=0, description="Top-left Y cell index on grid.")
    width_cells: int = Field(..., ge=1, description="Width in 2.0m grid cells.")
    height_cells: int = Field(..., ge=1, description="Depth/height in 2.0m grid cells.")
    rotation_deg: float = Field(default=0.0, description="Yaw rotation in degrees.")
    capacity_per_tick: int = Field(default=0, ge=0, description="Nominal crowd capacity.")
    throughput_per_min: float = Field(
        default=0.0, ge=0.0, description="Gate/corridor throughput in people/min."
    )
    is_walkable: bool = Field(
        default=False, description="Whether crowd agents can traverse this asset's cells."
    )
    metadata: dict[str, Any] = Field(default_factory=dict)


class VenueLayout(BaseModel):
    """Complete multi-year CAD layout for Beach, Please! / Nibiru (Costinesti)."""

    venue_id: str = Field(default="costinesti_nibiru")
    venue_name: str = Field(default="Beach, Please! / Nibiru Costinesti")
    year: VenueYear = Field(default="2026")
    grid_width: int = Field(default=60, ge=10, le=500)
    grid_height: int = Field(default=45, ge=10, le=500)
    cell_size_m: float = Field(default=2.0, gt=0.0)
    assets: list[VenueAsset] = Field(default_factory=list)
    created_at: str = Field(default="2026-07-10T20:00:00Z")
    notes: str = Field(default="")


class DensityFrame(BaseModel):
    """Spatial crowd density matrix (people per square meter) for a single tick."""

    tick: int = Field(..., ge=0)
    timestamp: str
    source_mode: Literal["onnx", "torch", "json_snapshot", "synthetic"] = "synthetic"
    model_name: str = Field(default="synthetic-gaussian-v1")
    grid_width: int = Field(..., ge=10)
    grid_height: int = Field(..., ge=10)
    cell_size_m: float = Field(default=2.0, gt=0.0)
    density_grid: list[list[float]] = Field(
        ...,
        description="2D matrix [grid_height][grid_width] in people/m^2.",
    )


class ZoneMetric(BaseModel):
    """Aggregated crowd statistics around a specific venue asset."""

    asset_id: str
    asset_name: str
    asset_type: AssetType
    cell_count: int = Field(..., ge=0)
    total_headcount: float = Field(..., ge=0.0)
    mean_density_p_m2: float = Field(..., ge=0.0)
    peak_density_p_m2: float = Field(..., ge=0.0)
    safety_level: SafetyLevel
    utilization_pct: float = Field(..., ge=0.0)


class HotspotAlert(BaseModel):
    """Localized crowd crush or bottleneck alert."""

    id: str
    grid_x: int
    grid_y: int
    world_x_m: float
    world_y_m: float
    density_p_m2: float
    safety_level: SafetyLevel
    nearest_asset_id: Optional[str] = None
    message: str


class FlowSample(BaseModel):
    """Subsampled crowd velocity/gradient vector for 3D visualization."""

    grid_x: int
    grid_y: int
    vx: float
    vy: float


class SpatialMetricsSummary(BaseModel):
    """Full statistical telemetry computed by bridge_stats.metrics_engine."""

    tick: int
    timestamp: str
    total_headcount: int = Field(..., ge=0)
    mean_density_p_m2: float = Field(..., ge=0.0)
    peak_density_p_m2: float = Field(..., ge=0.0)
    p95_density_p_m2: float = Field(..., ge=0.0)
    overall_safety_level: SafetyLevel
    crush_risk_score: float = Field(..., ge=0.0, le=100.0)
    evacuation_clearance_min: float = Field(..., ge=0.0)
    zone_metrics: list[ZoneMetric] = Field(default_factory=list)
    hotspots: list[HotspotAlert] = Field(default_factory=list)
    flow_vectors_sample: list[FlowSample] = Field(default_factory=list)


class RouteWaypoint(BaseModel):
    """Single waypoint along a crowd-aware A* path."""

    grid_x: int
    grid_y: int
    world_x_m: float
    world_y_m: float


class EvacuationRoute(BaseModel):
    """Density-penalized A* route from an origin cell to the safest exit or target."""

    origin_x: int
    origin_y: int
    target_exit_id: str
    target_exit_name: str
    path: list[RouteWaypoint] = Field(default_factory=list)
    distance_m: float = Field(..., ge=0.0)
    estimated_time_sec: float = Field(..., ge=0.0)
    max_density_along_route_p_m2: float = Field(..., ge=0.0)
    is_safe: bool


class SafetyRuleFinding(BaseModel):
    """Individual safety audit violation or warning."""

    rule_id: str
    severity: Literal["VIOLATION", "WARNING"]
    message: str
    asset_id: Optional[str] = None
    grid_x: Optional[int] = None
    grid_y: Optional[int] = None


class SafetyValidationReport(BaseModel):
    """Pre-simulation CAD safety audit report."""

    venue_id: str
    year: VenueYear
    passed: bool
    score_0_to_100: float = Field(..., ge=0.0, le=100.0)
    violations: list[SafetyRuleFinding] = Field(default_factory=list)
    warnings: list[SafetyRuleFinding] = Field(default_factory=list)
    exit_coverage_pct: float = Field(..., ge=0.0, le=100.0)
    min_exit_width_m: float = Field(..., ge=0.0)
    total_exit_throughput_per_min: float = Field(..., ge=0.0)


class CADActionSuggestion(BaseModel):
    """Structured CAD modification proposed by the Operator Copilot."""

    action_type: Literal[
        "move_asset",
        "add_asset",
        "resize_asset",
        "widen_corridor",
        "reroute_crowd",
        "info",
    ]
    target_asset_id: Optional[str] = None
    params: dict[str, Any] = Field(default_factory=dict)
    rationale: str
    expected_density_delta_pct: float = 0.0


class CopilotCADRequest(BaseModel):
    """Request payload for the Operator CAD Copilot."""

    venue_layout: VenueLayout
    metrics: Optional[SpatialMetricsSummary] = None
    prompt: str = Field(..., min_length=1)
    year_comparison_target: Optional[VenueYear] = None


class CopilotCADResponse(BaseModel):
    """Response payload from the Operator CAD Copilot."""

    reply: str
    model_used: str
    mode: str
    actions: list[CADActionSuggestion] = Field(default_factory=list)
    safety_impact_summary: str


class GuestGuideRequest(BaseModel):
    """Request payload for the Guest Performative Travel Guide."""

    venue_id: str = "costinesti_nibiru"
    year: VenueYear = "2026"
    current_grid_x: int = Field(default=30, ge=0)
    current_grid_y: int = Field(default=38, ge=0)
    query: str = Field(..., min_length=1)
    mood: str = Field(default="hype")


class GuestGuideResponse(BaseModel):
    """Response payload from the Guest Performative Travel Guide."""

    reply: str
    persona: str
    model_used: str
    recommended_destination: Optional[str] = None
    suggested_route: Optional[EvacuationRoute] = None
    crowd_advisory: str


class TickSnapshot(BaseModel):
    """Complete cached snapshot for a single simulation tick."""

    tick: int
    layout: VenueLayout
    density_frame: DensityFrame
    metrics: SpatialMetricsSummary


class MasterSchemaBundle(BaseModel):
    """Root bundle used to export all contracts to schemas.json."""

    venue_layout: VenueLayout
    density_frame: DensityFrame
    spatial_metrics: SpatialMetricsSummary
    evacuation_route: EvacuationRoute
    safety_report: SafetyValidationReport
    copilot_request: CopilotCADRequest
    copilot_response: CopilotCADResponse
    guest_request: GuestGuideRequest
    guest_response: GuestGuideResponse
    tick_snapshot: TickSnapshot


def export_schemas_json(output_path: str | Path = "contracts/schemas.json") -> Path:
    """Export combined JSON Schema for all contracts."""
    target = Path(output_path)
    target.parent.mkdir(parents=True, exist_ok=True)
    schema = MasterSchemaBundle.model_json_schema()
    target.write_text(json.dumps(schema, indent=2), encoding="utf-8")
    return target


if __name__ == "__main__":
    out = export_schemas_json()
    print(f"Exported JSON schemas to {out.resolve()}")
