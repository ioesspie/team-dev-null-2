"""FastAPI Integration Bridge for Hackstage: Master Tracker (localhost:8000)."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from backend.live_compat import create_live_compat_router
from bridge_stats.llm_adapter import ModelAgnosticLLMAdapter
from bridge_stats.metrics_engine import compute_spatial_metrics
from bridge_stats.routing_and_safety import (
    compute_evacuation_route,
    validate_cad_layout,
)
from bridge_stats.tidewatch_adapter import (
    TidewatchAnalyzeRequest,
    density_frame_to_heatmap_u8,
    heatmap_u8_to_density_frame,
    tidewatch_layout_to_venue,
)
from bridge_stats.vision_adapter import VisionAdapter
from contracts.schemas import (
    CopilotCADRequest,
    CopilotCADResponse,
    EvacuationRoute,
    GuestGuideRequest,
    GuestGuideResponse,
    SafetyValidationReport,
    TickSnapshot,
    VenueLayout,
    VenueYear,
)

load_dotenv()

RUNTIME_DIR = Path(os.getenv("RUNTIME_DATA_DIR", "runtime_data"))
SAMPLE_2026_PATH = Path("contracts/sample_venue_2026.json")

app = FastAPI(
    title="Hackstage: Master Tracker API",
    description="Statistical Middleware, Kaggle Vision/LLM Adapter, and Safety Bridge",
    version="1.0.0",
)

cors_origins = [
    o.strip()
    for o in os.getenv(
        "CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://localhost:3001,http://127.0.0.1:3001,http://localhost:5174,http://localhost:5175",
    ).split(",")
    if o.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

vision_adapter = VisionAdapter()
llm_adapter = ModelAgnosticLLMAdapter()


class EvacuateRequest(BaseModel):
    year: VenueYear = "2026"
    tick: int = Field(default=5, ge=0)
    origin_x: int = Field(default=30, ge=0)
    origin_y: int = Field(default=20, ge=0)
    target_asset_id: Optional[str] = None


def _layout_path(year: VenueYear) -> Path:
    return RUNTIME_DIR / "layouts" / f"{year}.json"


def _tick_path(year: VenueYear, tick: int) -> Path:
    return RUNTIME_DIR / "ticks" / year / f"tick_{tick:03d}.json"


def _load_or_init_layout(year: VenueYear) -> VenueLayout:
    p = _layout_path(year)
    if p.exists():
        return VenueLayout.model_validate_json(p.read_text(encoding="utf-8"))
    if SAMPLE_2026_PATH.exists():
        base = VenueLayout.model_validate_json(SAMPLE_2026_PATH.read_text(encoding="utf-8"))
        return base.model_copy(update={"year": year})
    raise HTTPException(status_code=404, detail=f"Layout for year {year} not found.")


def _load_or_compute_tick(year: VenueYear, tick: int) -> TickSnapshot:
    tp = _tick_path(year, tick)
    if tp.exists():
        return TickSnapshot.model_validate_json(tp.read_text(encoding="utf-8"))
    layout = _load_or_init_layout(year)
    frame = vision_adapter.infer_density(layout, tick=tick)
    metrics = compute_spatial_metrics(layout, frame)
    snap = TickSnapshot(tick=tick, layout=layout, density_frame=frame, metrics=metrics)
    tp.parent.mkdir(parents=True, exist_ok=True)
    tp.write_text(snap.model_dump_json(indent=2), encoding="utf-8")
    return snap


@app.get("/api/health")
def health_check() -> dict:
    available_years = [
        y for y in ("2025", "2026", "2027") if _layout_path(y).exists()  # type: ignore[arg-type]
    ]
    return {
        "status": "ok",
        "service": "Hackstage: Master Tracker",
        "vision_mode": vision_adapter.resolve_active_mode(tick=0),
        "llm_mode": llm_adapter.resolve_active_mode(),
        "seeded_years": available_years,
    }


@app.get("/api/venue/{year}", response_model=VenueLayout)
def get_venue(year: VenueYear) -> VenueLayout:
    return _load_or_init_layout(year)


@app.post("/api/venue/{year}")
def save_venue(year: VenueYear, layout: VenueLayout) -> dict:
    updated = layout.model_copy(update={"year": year})
    p = _layout_path(year)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(updated.model_dump_json(indent=2), encoding="utf-8")
    report = validate_cad_layout(updated)
    return {"saved": True, "year": year, "safety_report": report.model_dump()}


@app.post("/api/safety/validate", response_model=SafetyValidationReport)
def validate_safety(layout: VenueLayout) -> SafetyValidationReport:
    return validate_cad_layout(layout)


@app.get("/api/ticks/{year}")
def list_ticks(year: VenueYear) -> dict:
    tdir = RUNTIME_DIR / "ticks" / year
    if not tdir.exists():
        return {"year": year, "ticks": []}
    ticks = sorted(
        int(f.stem.split("_")[1])
        for f in tdir.glob("tick_*.json")
        if f.stem.split("_")[1].isdigit()
    )
    return {"year": year, "ticks": ticks}


@app.get("/api/ticks/{year}/{tick}", response_model=TickSnapshot)
def get_tick_snapshot(year: VenueYear, tick: int) -> TickSnapshot:
    if tick < 0 or tick > 1000:
        raise HTTPException(status_code=400, detail="Tick out of valid range [0, 1000].")
    return _load_or_compute_tick(year, tick)


@app.post("/api/vision/infer", response_model=TickSnapshot)
async def infer_vision(
    year: VenueYear = Query(default="2026"),
    tick: int = Query(default=5, ge=0),
    image: Optional[UploadFile] = File(default=None),
) -> TickSnapshot:
    layout = _load_or_init_layout(year)
    image_bytes = await image.read() if image is not None else None
    frame = vision_adapter.infer_density(layout, tick=tick, image_bytes=image_bytes)
    metrics = compute_spatial_metrics(layout, frame)
    return TickSnapshot(tick=tick, layout=layout, density_frame=frame, metrics=metrics)


@app.post("/api/route/evacuate", response_model=EvacuationRoute)
def evacuate_route(req: EvacuateRequest) -> EvacuationRoute:
    snap = _load_or_compute_tick(req.year, req.tick)
    return compute_evacuation_route(
        layout=snap.layout,
        density_grid=snap.density_frame.density_grid,
        origin_x=req.origin_x,
        origin_y=req.origin_y,
        target_asset_id=req.target_asset_id,
    )


@app.post("/api/copilot/cad", response_model=CopilotCADResponse)
async def copilot_cad(req: CopilotCADRequest) -> CopilotCADResponse:
    return await llm_adapter.run_operator_copilot(req)


@app.post("/api/guide/guest", response_model=GuestGuideResponse)
async def guide_guest(req: GuestGuideRequest) -> GuestGuideResponse:
    snap = _load_or_compute_tick(req.year, tick=5)
    return await llm_adapter.run_guest_guide(
        req=req,
        layout=snap.layout,
        density_grid=snap.density_frame.density_grid,
        metrics=snap.metrics,
    )


@app.post("/api/tidewatch/analyze")
def tidewatch_analyze(req: TidewatchAnalyzeRequest) -> dict:
    """Analyze a team-dev-null-main (Tidewatch) FestivalLayout and optional Uint8 heatmap."""
    venue = tidewatch_layout_to_venue(req.layout)
    safety_report = validate_cad_layout(venue)

    if req.heatmap_u8 is not None and req.hm_cols and req.hm_rows:
        frame = heatmap_u8_to_density_frame(
            req.heatmap_u8, req.hm_cols, req.hm_rows, tick=req.tick, cell_size_m=venue.cell_size_m
        )
        frame = vision_adapter._align_frame_to_layout(frame, venue)
    else:
        frame = vision_adapter.infer_density(venue, tick=req.tick)

    metrics = compute_spatial_metrics(venue, frame)
    ox = int(round((req.origin_x_m or venue.grid_width) / venue.cell_size_m))
    oy = int(round((req.origin_y_m or venue.grid_height) / venue.cell_size_m))
    route = compute_evacuation_route(venue, frame.density_grid, origin_x=ox, origin_y=oy)

    return {
        "venue_layout": venue.model_dump(),
        "safety_report": safety_report.model_dump(),
        "metrics": metrics.model_dump(),
        "evacuation_route": route.model_dump(),
        "heatmap_u8": density_frame_to_heatmap_u8(frame),
        "hm_cols": venue.grid_width,
        "hm_rows": venue.grid_height,
    }


def _get_latest_tick_index(year: VenueYear) -> int:
    tdir = RUNTIME_DIR / "ticks" / year
    if not tdir.exists():
        return 5
    ticks = [
        int(f.stem.split("_")[1])
        for f in tdir.glob("tick_*.json")
        if f.stem.split("_")[1].isdigit()
    ]
    return max(ticks) if ticks else 5


app.include_router(
    create_live_compat_router(
        load_or_compute_tick=_load_or_compute_tick,
        load_or_init_layout=_load_or_init_layout,
        get_latest_tick_index=_get_latest_tick_index,
        get_modes=lambda: (
            vision_adapter.resolve_active_mode(tick=0),
            llm_adapter.resolve_active_mode(),
        ),
        vision_adapter=vision_adapter,
    )
)
