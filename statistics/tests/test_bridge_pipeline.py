"""Comprehensive pytest suite for Hackstage: Master Tracker."""

from __future__ import annotations

import io
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from backend.main import app
from bridge_stats.metrics_engine import classify_safety_level, compute_spatial_metrics
from bridge_stats.routing_and_safety import (
    compute_evacuation_route,
    validate_cad_layout,
)
from bridge_stats.vision_adapter import VisionAdapter, build_walkable_mask
from contracts.schemas import VenueAsset, VenueLayout

SAMPLE_2026 = Path("contracts/sample_venue_2026.json")


def _load_sample_layout() -> VenueLayout:
    return VenueLayout.model_validate_json(SAMPLE_2026.read_text(encoding="utf-8"))


def test_safety_classification_thresholds() -> None:
    assert classify_safety_level(1.2) == "GREEN"
    assert classify_safety_level(2.5) == "YELLOW"
    assert classify_safety_level(4.0) == "ORANGE"
    assert classify_safety_level(5.2) == "RED"
    assert classify_safety_level(6.5) == "CRITICAL"


def test_vision_adapter_respects_walkable_mask() -> None:
    layout = _load_sample_layout()
    adapter = VisionAdapter(mode="synthetic")
    frame = adapter.infer_density(layout, tick=5)
    grid = np.array(frame.density_grid)
    mask = build_walkable_mask(layout)

    assert grid.shape == (layout.grid_height, layout.grid_width)
    # Non-walkable cells (stages, sound tower, solid bars) must have 0 density
    assert np.all(grid[~mask] == 0.0)
    assert np.max(grid[mask]) > 2.0


def test_vision_adapter_image_upload_fallback() -> None:
    layout = _load_sample_layout()
    adapter = VisionAdapter(mode="synthetic")
    img = Image.new("RGB", (64, 64), color=(180, 120, 90))
    buf = io.BytesIO()
    img.save(buf, format="PNG")

    frame = adapter.infer_density(layout, tick=3, image_bytes=buf.getvalue())
    assert frame.grid_width == layout.grid_width
    assert frame.grid_height == layout.grid_height
    assert frame.model_name == "image-luminance-fallback-v1"


def test_metrics_engine_outputs_valid_summary() -> None:
    layout = _load_sample_layout()
    adapter = VisionAdapter(mode="synthetic")
    frame = adapter.infer_density(layout, tick=6)
    summary = compute_spatial_metrics(layout, frame)

    assert summary.total_headcount > 1000
    assert summary.peak_density_p_m2 >= summary.p95_density_p_m2 >= summary.mean_density_p_m2
    assert 0.0 <= summary.crush_risk_score <= 100.0
    assert len(summary.zone_metrics) == len(layout.assets)
    assert len(summary.flow_vectors_sample) > 0


def test_safety_validator_passes_sample_2026_and_catches_violations() -> None:
    layout = _load_sample_layout()
    report = validate_cad_layout(layout)
    assert report.passed is True
    assert report.score_0_to_100 >= 90.0
    assert report.exit_coverage_pct > 95.0

    # Remove all exits and medical tents -> must fail
    broken = layout.model_copy(
        update={
            "assets": [
                a
                for a in layout.assets
                if a.asset_type not in {"exit_gate", "medical_tent"}
            ]
        }
    )
    bad_report = validate_cad_layout(broken)
    assert bad_report.passed is False
    rule_ids = {v.rule_id for v in bad_report.violations}
    assert "EXIT_MIN_COUNT" in rule_ids
    assert "MEDICAL_REQUIRED" in rule_ids


def test_safety_validator_catches_overlap() -> None:
    layout = _load_sample_layout()
    overlapping = VenueAsset(
        id="overlap_box",
        name="Illegal Overlap",
        asset_type="obstacle",
        grid_x=23,
        grid_y=5,
        width_cells=3,
        height_cells=3,
        is_walkable=False,
    )
    bad_layout = layout.model_copy(update={"assets": [*layout.assets, overlapping]})
    report = validate_cad_layout(bad_layout)
    assert report.passed is False
    assert any(v.rule_id == "ASSET_OVERLAP" for v in report.violations)


def test_evacuation_router_finds_walkable_path() -> None:
    layout = _load_sample_layout()
    adapter = VisionAdapter(mode="synthetic")
    frame = adapter.infer_density(layout, tick=5)
    mask = build_walkable_mask(layout)

    route = compute_evacuation_route(
        layout=layout,
        density_grid=frame.density_grid,
        origin_x=30,
        origin_y=18,
    )
    assert len(route.path) > 5
    assert route.distance_m > 0.0
    assert route.estimated_time_sec > 0.0
    for wp in route.path:
        assert mask[wp.grid_y, wp.grid_x]


def test_fastapi_endpoints_end_to_end() -> None:
    client = TestClient(app)

    assert client.get("/api/health").status_code == 200
    v_resp = client.get("/api/venue/2026")
    assert v_resp.status_code == 200
    layout = v_resp.json()

    t_resp = client.get("/api/ticks/2026/4")
    assert t_resp.status_code == 200
    snap = t_resp.json()
    assert snap["tick"] == 4

    c_resp = client.post(
        "/api/copilot/cad",
        json={
            "venue_layout": layout,
            "metrics": snap["metrics"],
            "prompt": "Optimize egress bottlenecks",
        },
    )
    assert c_resp.status_code == 200
    assert len(c_resp.json()["actions"]) >= 1

    g_resp = client.post(
        "/api/guide/guest",
        json={
            "venue_id": "costinesti_nibiru",
            "year": "2026",
            "current_grid_x": 30,
            "current_grid_y": 30,
            "query": "Take me to the Main Stage!",
            "mood": "hype",
        },
    )
    assert g_resp.status_code == 200
    g_data = g_resp.json()
    assert g_data["suggested_route"]["target_exit_id"] == "stage_main_nibiru"
    assert g_data["model_used"] == "astar-heatmap-router-v1"
    assert len(g_data["reply"]) > 10
    assert g_data["crowd_advisory"] in {"GREEN", "YELLOW", "ORANGE", "RED", "CRITICAL"}


def test_tidewatch_adapter_endpoint() -> None:
    client = TestClient(app)
    tw_payload = {
        "layout": {
            "width": 120.0,
            "height": 90.0,
            "stages": [
                {"id": "main_1", "name": "Main Stage", "kind": "main", "x": 60.0, "y": 15.0, "width": 24.0, "height": 10.0, "capacity": 8000}
            ],
            "gates": [
                {"id": "exit_south", "name": "South Exit", "kind": "exit", "x": 60.0, "y": 84.0, "width": 16.0, "spawn_rate": 40.0},
                {"id": "exit_east", "name": "East Exit", "kind": "exit", "x": 114.0, "y": 45.0, "width": 10.0, "spawn_rate": 30.0},
            ],
            "ad_spots": [
                {"id": "bar_1", "name": "Drink Hub", "x": 20.0, "y": 55.0, "pull_strength": 0.7}
            ],
        },
        "tick": 5,
    }
    resp = client.post("/api/tidewatch/analyze", json=tw_payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["safety_report"]["passed"] is True
    assert data["metrics"]["total_headcount"] > 0
    assert len(data["heatmap_u8"]) == data["hm_cols"] * data["hm_rows"]
    assert len(data["evacuation_route"]["path"]) > 0
