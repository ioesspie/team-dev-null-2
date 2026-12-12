"""Tidewatch (team-dev-null-main) Compatibility Adapter.

Translates between Tidewatch's meter-based FestivalLayout / Uint8 heatmap
(density * 32 per 2.0m x 2.0m cell) and Hackstage's VenueLayout / DensityFrame
without modifying team-dev-null-main.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Optional

import numpy as np
from pydantic import BaseModel, Field

from contracts.schemas import DensityFrame, VenueAsset, VenueLayout


class TidewatchAnalyzeRequest(BaseModel):
    """Payload matching team-dev-null-main's FestivalLayout + optional heatmap."""

    layout: dict[str, Any]
    tick: int = Field(default=0, ge=0)
    heatmap_u8: Optional[list[int]] = Field(
        default=None,
        description="Optional flattened Uint8Array (density * 32 per 2.0m x 2.0m cell).",
    )
    hm_cols: Optional[int] = None
    hm_rows: Optional[int] = None
    origin_x_m: Optional[float] = None
    origin_y_m: Optional[float] = None


def tidewatch_layout_to_venue(tw_layout: dict[str, Any], cell_size_m: float = 2.0) -> VenueLayout:
    """Convert Tidewatch FestivalLayout (meters) into Hackstage VenueLayout (2.0m cells)."""
    width_m = float(tw_layout.get("width", 120.0))
    height_m = float(tw_layout.get("height", 90.0))
    grid_w = max(10, int(round(width_m / cell_size_m)))
    grid_h = max(10, int(round(height_m / cell_size_m)))

    assets: list[VenueAsset] = []

    def _clamp_cell(val_m: float, limit: int) -> int:
        return max(0, min(limit - 1, int(round(val_m / cell_size_m))))

    # Stages (center x, y in Tidewatch -> top-left cell)
    for st in tw_layout.get("stages", []):
        w_cells = max(1, int(round(float(st.get("width", 10.0)) / cell_size_m)))
        h_cells = max(1, int(round(float(st.get("height", 6.0)) / cell_size_m)))
        cx_m = float(st.get("x", width_m / 2.0))
        cy_m = float(st.get("y", height_m / 4.0))
        gx = max(0, min(grid_w - w_cells, int(round((cx_m / cell_size_m) - w_cells / 2.0))))
        gy = max(0, min(grid_h - h_cells, int(round((cy_m / cell_size_m) - h_cells / 2.0))))
        kind = st.get("kind", "main")
        assets.append(
            VenueAsset(
                id=str(st.get("id", f"stage_{len(assets)}")),
                name=str(st.get("name", "Stage")),
                asset_type="vip_deck" if kind == "vip" else "stage",
                grid_x=gx,
                grid_y=gy,
                width_cells=w_cells,
                height_cells=h_cells,
                rotation_deg=float(st.get("rotation", 0.0)),
                capacity_per_tick=int(st.get("capacity", 800)),
                is_walkable=(kind == "vip"),
                metadata={"tidewatch_kind": kind, "popularity": st.get("popularity", 1.0)},
            )
        )

    # Gates (entrance, vip_entrance, exit)
    for gate in tw_layout.get("gates", []):
        kind = gate.get("kind", "exit")
        w_cells = max(2, int(round(float(gate.get("width", 6.0)) / cell_size_m)))
        gx = _clamp_cell(float(gate.get("x", width_m / 2.0)), grid_w)
        gy = _clamp_cell(float(gate.get("y", height_m - 4.0)), grid_h)
        gx = min(gx, max(0, grid_w - w_cells))
        spawn_rate = float(gate.get("spawn_rate", 35.0))
        assets.append(
            VenueAsset(
                id=str(gate.get("id", f"gate_{len(assets)}")),
                name=str(gate.get("name", "Gate")),
                asset_type="exit_gate" if kind == "exit" else "security_checkpoint",
                grid_x=gx,
                grid_y=gy,
                width_cells=w_cells,
                height_cells=2 if gy + 2 <= grid_h else 1,
                rotation_deg=float(gate.get("rotation", 0.0)),
                throughput_per_min=round(spawn_rate * 60.0 * 0.4, 1),
                is_walkable=True,
                metadata={"tidewatch_kind": kind},
            )
        )

    # AdSpots -> bar_food attractions
    for ad in tw_layout.get("ad_spots", []):
        gx = _clamp_cell(float(ad.get("x", 10.0)), grid_w)
        gy = _clamp_cell(float(ad.get("y", 10.0)), grid_h)
        assets.append(
            VenueAsset(
                id=str(ad.get("id", f"ad_{len(assets)}")),
                name=str(ad.get("name", "Ad Spot")),
                asset_type="bar_food",
                grid_x=min(gx, max(0, grid_w - 2)),
                grid_y=min(gy, max(0, grid_h - 2)),
                width_cells=2,
                height_cells=2,
                is_walkable=True,
                metadata={"pull_strength": ad.get("pull_strength", 0.7)},
            )
        )

    # Ensure at least 1 medical_tent marker if Tidewatch layout has none
    if not any(a.asset_type == "medical_tent" for a in assets):
        assets.append(
            VenueAsset(
                id="medical_auto_hub",
                name="Medical Hub (Auto-Mapped)",
                asset_type="medical_tent",
                grid_x=max(0, grid_w - 4),
                grid_y=1,
                width_cells=3,
                height_cells=3,
                capacity_per_tick=100,
                throughput_per_min=40.0,
                is_walkable=True,
            )
        )

    return VenueLayout(
        venue_id="tidewatch_live",
        venue_name="Tidewatch CAD Layout",
        year="2026",
        grid_width=grid_w,
        grid_height=grid_h,
        cell_size_m=cell_size_m,
        assets=assets,
        notes="Converted from team-dev-null-main FestivalLayout.",
    )


def heatmap_u8_to_density_frame(
    heatmap_u8: list[int],
    cols: int,
    rows: int,
    tick: int = 0,
    cell_size_m: float = 2.0,
) -> DensityFrame:
    """Decode Tidewatch Uint8Array (density * 32) into DensityFrame (people/m^2)."""
    arr = np.array(heatmap_u8, dtype=np.float32).reshape((rows, cols)) / 32.0
    return DensityFrame(
        tick=tick,
        timestamp=datetime.now(timezone.utc).isoformat(),
        source_mode="json_snapshot",
        model_name="tidewatch-rust-sim-heatmap",
        grid_width=cols,
        grid_height=rows,
        cell_size_m=cell_size_m,
        density_grid=np.round(arr, 3).tolist(),
    )


def density_frame_to_heatmap_u8(frame: DensityFrame) -> list[int]:
    """Encode DensityFrame (people/m^2) into Tidewatch Uint8Array (density * 32)."""
    arr = np.array(frame.density_grid, dtype=np.float32) * 32.0
    return np.clip(np.round(arr), 0, 255).astype(np.uint8).flatten().tolist()
