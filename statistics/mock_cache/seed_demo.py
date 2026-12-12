"""Populate multi-year (2025, 2026, 2027) layouts and 10-tick festival dataset."""

from __future__ import annotations

import sys
from pathlib import Path

# Allow running directly as `python mock_cache/seed_demo.py`
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from bridge_stats.metrics_engine import compute_spatial_metrics
from bridge_stats.vision_adapter import VisionAdapter
from contracts.schemas import TickSnapshot, VenueAsset, VenueLayout, VenueYear, export_schemas_json


def _build_year_layout(base_2026: VenueLayout, year: VenueYear) -> VenueLayout:
    if year == "2026":
        return base_2026

    assets = [a.model_copy(deep=True) for a in base_2026.assets]
    if year == "2025":
        # Historical 2025 edition: slightly narrower south exit and smaller main stage
        for a in assets:
            if a.id == "exit_gate_south_main":
                a.width_cells = 8
                a.throughput_per_min = 640.0
            elif a.id == "stage_main_nibiru":
                a.width_cells = 14
                a.capacity_per_tick = 14500
        return base_2026.model_copy(
            update={
                "year": "2025",
                "venue_name": "Beach, Please! Costinesti 2025 (Baseline)",
                "created_at": "2025-07-11T21:30:00Z",
                "notes": "2025 baseline layout prior to 2026 South Promenade widening.",
                "assets": assets,
            }
        )

    # 2027 future expansion: wider main exit + second medical hub in West
    for a in assets:
        if a.id == "exit_gate_south_main":
            a.width_cells = 14
            a.throughput_per_min = 1120.0
    assets.append(
        VenueAsset(
            id="medical_tent_west",
            name="Medical & Hydration Hub West",
            asset_type="medical_tent",
            grid_x=4,
            grid_y=4,
            width_cells=5,
            height_cells=4,
            capacity_per_tick=140,
            throughput_per_min=50.0,
            is_walkable=True,
            metadata={"ambulances": 2},
        )
    )
    return base_2026.model_copy(
        update={
            "year": "2027",
            "venue_name": "Nibiru / Beach, Please! Costinesti 2027 (Expanded)",
            "created_at": "2027-07-10T21:30:00Z",
            "notes": "2027 expanded layout with dual medical hubs and 28m south promenade.",
            "assets": assets,
        }
    )


def seed_all(ticks_per_year: int = 10) -> None:
    runtime_dir = ROOT / "runtime_data"
    sample_2026 = ROOT / "contracts" / "sample_venue_2026.json"
    base_2026 = VenueLayout.model_validate_json(sample_2026.read_text(encoding="utf-8"))

    # Export schemas.json
    schemas_out = export_schemas_json(ROOT / "contracts" / "schemas.json")
    print(f"[seed] Exported contracts JSON schema -> {schemas_out}")

    vision = VisionAdapter(mode="synthetic")
    years: tuple[VenueYear, ...] = ("2025", "2026", "2027")

    for year in years:
        layout = _build_year_layout(base_2026, year)
        layout_file = runtime_dir / "layouts" / f"{year}.json"
        layout_file.parent.mkdir(parents=True, exist_ok=True)
        layout_file.write_text(layout.model_dump_json(indent=2), encoding="utf-8")

        tick_dir = runtime_dir / "ticks" / year
        tick_dir.mkdir(parents=True, exist_ok=True)

        for tick in range(ticks_per_year):
            frame = vision.infer_density(layout, tick=tick)
            metrics = compute_spatial_metrics(layout, frame)
            snapshot = TickSnapshot(
                tick=tick, layout=layout, density_frame=frame, metrics=metrics
            )
            (tick_dir / f"tick_{tick:03d}.json").write_text(
                snapshot.model_dump_json(indent=2), encoding="utf-8"
            )
        print(f"[seed] Populated {year}: layout + {ticks_per_year} ticks in {tick_dir}")


if __name__ == "__main__":
    seed_all()
