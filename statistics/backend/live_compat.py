"""Live Mode Compatibility Router for `live/` (`live/CONTRACT.md`).

Exposes:
- GET  /density/latest
- GET  /density/{tick}
- GET  /alerts
- GET  /route?from=x,y&to=x,y
- GET  /api/live/stats
- POST /api/live/layout         (sync Builder FestivalLayout -> Live & Statistics)
- POST /api/live/ingest-frame   (run ONNX crowd_destiny on uploaded video/image frame -> live heatmap)
- POST /api/live/sync-sim       (pull live heatmap from Rust simulator :3001 -> live heatmap)
- POST /api/live/reset          (clear live overrides and return to seeded ticks)
"""

from __future__ import annotations

import base64
import io
import os
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Optional

import httpx
import numpy as np
from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile
from scipy.ndimage import zoom

from bridge_stats.metrics_engine import compute_spatial_metrics
from bridge_stats.routing_and_safety import (
    compute_evacuation_route,
    validate_cad_layout,
)
from bridge_stats.tidewatch_adapter import tidewatch_layout_to_venue
from bridge_stats.vision_adapter import VisionAdapter
from contracts.schemas import (
    DensityFrame,
    SafetyValidationReport,
    SpatialMetricsSummary,
    TickSnapshot,
    VenueLayout,
    VenueYear,
)

LIVE_GRID_W = 200
LIVE_GRID_H = 150
LIVE_CELL_AREA_M2 = 4.0  # 2.0m x 2.0m


@dataclass
class _LiveSessionState:
    layout: Optional[VenueLayout] = None
    grid_f32: Optional[np.ndarray] = None  # [150, 200] people per 4m^2 cell
    tick: int = 0
    timestamp: str = ""
    source_label: str = "seeded"  # seeded | onnx-video | rust-sim
    metrics: Optional[SpatialMetricsSummary] = None
    safety_report: Optional[SafetyValidationReport] = None
    last_camera_id: Optional[str] = None


def _tick_to_festival_time(tick: int) -> str:
    total_min = 20 * 60 + tick * 5
    hh = (total_min // 60) % 24
    mm = total_min % 60
    return f"{hh:02d}:{mm:02d}"


def _resize_2d(arr: np.ndarray, target_h: int, target_w: int) -> np.ndarray:
    arr = np.asarray(arr, dtype=np.float32)
    if arr.ndim != 2 or arr.size == 0:
        return np.zeros((target_h, target_w), dtype=np.float32)
    src_h, src_w = arr.shape
    if (src_h, src_w) != (target_h, target_w):
        resized = zoom(arr, (target_h / float(src_h), target_w / float(src_w)), order=1)
    else:
        resized = arr
    resized = np.nan_to_num(resized, nan=0.0, posinf=0.0, neginf=0.0)
    return np.clip(resized, 0.0, None).astype("<f4")


def _resize_ppm2_to_live_cells(density_grid: list[list[float]]) -> np.ndarray:
    """Resize [H, W] ppl/m^2 matrix to [150, 200] people-per-4m^2-cell float32 array."""
    ppm2 = _resize_2d(np.asarray(density_grid, dtype=np.float32), LIVE_GRID_H, LIVE_GRID_W)
    return (ppm2 * LIVE_CELL_AREA_M2).astype("<f4")


def _live_cells_to_density_frame(
    grid_f32: np.ndarray,
    layout: VenueLayout,
    tick: int,
    timestamp: str,
    source_mode: str = "onnx",
    model_name: str = "crowd_destiny.onnx",
) -> DensityFrame:
    """Downsample [150, 200] people-per-cell grid back to layout's [H, W] ppl/m^2 DensityFrame."""
    ppm2_live = np.clip(grid_f32, 0.0, None) / LIVE_CELL_AREA_M2
    ppm2_layout = _resize_2d(ppm2_live, layout.grid_height, layout.grid_width)
    valid_mode = source_mode if source_mode in ("onnx", "torch", "json_snapshot", "synthetic") else "onnx"
    return DensityFrame(
        tick=tick,
        timestamp=timestamp,
        source_mode=valid_mode,  # type: ignore[arg-type]
        model_name=model_name,
        grid_width=layout.grid_width,
        grid_height=layout.grid_height,
        cell_size_m=layout.cell_size_m,
        density_grid=np.round(ppm2_layout, 3).tolist(),
    )


def _encode_grid_response(
    grid_f32: np.ndarray,
    tick: int,
    timestamp: str,
    fmt: str = "json",
    source_label: str = "seeded",
) -> Response | dict:
    grid_f32 = np.asarray(grid_f32, dtype="<f4")
    if grid_f32.shape != (LIVE_GRID_H, LIVE_GRID_W):
        grid_f32 = _resize_2d(grid_f32, LIVE_GRID_H, LIVE_GRID_W)
    festival_time = _tick_to_festival_time(tick)

    if fmt.lower() == "npy":
        buf = io.BytesIO()
        np.save(buf, grid_f32)
        return Response(
            content=buf.getvalue(),
            media_type="application/octet-stream",
            headers={
                "X-Tidewatch-Tick": str(tick),
                "X-Tidewatch-Timestamp": timestamp,
                "X-Tidewatch-Festival-Time": festival_time,
            },
        )

    grid_b64 = base64.b64encode(grid_f32.tobytes()).decode("ascii")
    total_attendance = int(round(float(grid_f32.sum())))
    peak_density = round(float(grid_f32.max()) / LIVE_CELL_AREA_M2, 2) if grid_f32.size else 0.0

    return {
        "tick": tick,
        "timestamp": timestamp,
        "festival_time": festival_time,
        "source": source_label,
        "shape": [LIVE_GRID_H, LIVE_GRID_W],
        "dtype": "float32",
        "encoding": "base64",
        "grid_b64": grid_b64,
        "summary": {
            "total_attendance": total_attendance,
            "peak_density_ppl_m2": peak_density,
            "active_cameras": ["cam-north", "cam-central", "cam-south", "cam-east"],
        },
    }


def _parse_xy(raw: str, default_xy: tuple[int, int]) -> tuple[int, int]:
    parts = [p.strip() for p in raw.split(",")]
    if len(parts) == 2:
        try:
            return int(round(float(parts[0]))), int(round(float(parts[1])))
        except ValueError:
            pass
    return default_xy


def _parse_bbox(raw: Optional[str]) -> Optional[tuple[int, int, int, int]]:
    if not raw:
        return None
    parts = [p.strip() for p in raw.split(",")]
    if len(parts) != 4:
        return None
    try:
        x0, y0, x1, y1 = [int(round(float(p))) for p in parts]
    except ValueError:
        return None
    x0 = max(0, min(LIVE_GRID_W - 1, x0))
    x1 = max(x0 + 1, min(LIVE_GRID_W, x1))
    y0 = max(0, min(LIVE_GRID_H - 1, y0))
    y1 = max(y0 + 1, min(LIVE_GRID_H, y1))
    return (x0, y0, x1, y1)


def create_live_compat_router(
    load_or_compute_tick: Callable[[VenueYear, int], TickSnapshot],
    load_or_init_layout: Callable[[VenueYear], VenueLayout],
    get_latest_tick_index: Callable[[VenueYear], int],
    get_modes: Callable[[], tuple[str, str]],
    vision_adapter: VisionAdapter,
) -> APIRouter:
    router = APIRouter(tags=["live-compat"])
    state = _LiveSessionState()
    rust_sim_url = os.getenv("RUST_SIM_URL", "http://localhost:3001").rstrip("/")

    def _active_layout(year: VenueYear = "2026") -> VenueLayout:
        return state.layout if state.layout is not None else load_or_init_layout(year)

    @router.get("/api/layout")
    async def proxy_active_layout() -> dict:
        """Proxy the active Builder layout JSON from the Rust simulator (:3001/api/layout)."""
        try:
            async with httpx.AsyncClient(timeout=4.0) as client:
                r = await client.get(f"{rust_sim_url}/api/layout")
                r.raise_for_status()
                return r.json()
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Could not fetch layout from simulator at {rust_sim_url}: {exc}",
            )

    @router.post("/api/live/layout")
    def sync_live_layout(layout: dict[str, Any]) -> dict:
        """Accept a Tidewatch Builder FestivalLayout and set it as the active live venue."""
        venue = tidewatch_layout_to_venue(layout)
        report = validate_cad_layout(venue)
        state.layout = venue
        state.safety_report = report
        return {
            "synced": True,
            "venue_id": venue.venue_id,
            "grid_width": venue.grid_width,
            "grid_height": venue.grid_height,
            "asset_count": len(venue.assets),
            "safety_report": report.model_dump(),
        }

    @router.post("/api/live/ingest-frame")
    async def ingest_live_frame(
        image: UploadFile = File(...),
        bbox: Optional[str] = Form(default=None),
        camera_id: Optional[str] = Form(default=None),
        year: VenueYear = Form(default="2026"),
    ) -> dict:
        """Run ONNX crowd density on a video/image frame and update the live [150, 200] heatmap."""
        image_bytes = await image.read()
        if not image_bytes:
            raise HTTPException(status_code=400, detail="Empty image upload.")

        layout = _active_layout(year)
        next_tick = state.tick + 1
        now_iso = datetime.now(timezone.utc).isoformat()

        frame = vision_adapter.infer_density(layout, tick=next_tick, image_bytes=image_bytes)
        pred_ppm2 = np.asarray(frame.density_grid, dtype=np.float32)

        parsed_bbox = _parse_bbox(bbox)
        if parsed_bbox is not None:
            x0, y0, x1, y1 = parsed_bbox
            base_grid = (
                state.grid_f32.copy()
                if state.grid_f32 is not None
                else np.zeros((LIVE_GRID_H, LIVE_GRID_W), dtype="<f4")
            )
            patch_ppm2 = _resize_2d(pred_ppm2, y1 - y0, x1 - x0)
            base_grid[y0:y1, x0:x1] = (patch_ppm2 * LIVE_CELL_AREA_M2).astype("<f4")
            live_grid = base_grid
        else:
            live_grid = _resize_ppm2_to_live_cells(frame.density_grid)

        # Recompute spatial metrics on the updated full grid
        full_frame = _live_cells_to_density_frame(
            live_grid,
            layout,
            tick=next_tick,
            timestamp=now_iso,
            source_mode=frame.source_mode,
            model_name=frame.model_name,
        )
        metrics = compute_spatial_metrics(layout, full_frame)
        safety_report = validate_cad_layout(layout)

        state.grid_f32 = live_grid
        state.tick = next_tick
        state.timestamp = now_iso
        state.source_label = f"onnx-video ({frame.source_mode})"
        state.metrics = metrics
        state.safety_report = safety_report
        state.last_camera_id = camera_id

        density_payload = _encode_grid_response(
            live_grid,
            tick=next_tick,
            timestamp=now_iso,
            fmt="json",
            source_label=state.source_label,
        )
        return {
            "ok": True,
            "tick": next_tick,
            "camera_id": camera_id,
            "bbox": list(parsed_bbox) if parsed_bbox else [0, 0, LIVE_GRID_W, LIVE_GRID_H],
            "vision_mode": frame.source_mode,
            "model_name": frame.model_name,
            "density": density_payload,
            "metrics": metrics.model_dump(),
            "safety_report": safety_report.model_dump(),
        }

    @router.post("/api/live/sync-sim")
    async def sync_from_rust_sim(year: VenueYear = Query(default="2026")) -> dict:
        """Predict crowd density as the median of Normal + Exploration modes from the simulator."""
        sim_layout_raw: Optional[dict[str, Any]] = None
        try:
            async with httpx.AsyncClient(timeout=20.0) as client:
                r = await client.get(f"{rust_sim_url}/density/predict-median")
                if r.status_code == 404:
                    r = await client.get(f"{rust_sim_url}/density")
                r.raise_for_status()
                payload = r.json()
                try:
                    lr = await client.get(f"{rust_sim_url}/api/layout", timeout=4.0)
                    if lr.status_code == 200:
                        sim_layout_raw = lr.json()
                except Exception:
                    sim_layout_raw = None
        except Exception as exc:
            raise HTTPException(
                status_code=502,
                detail=f"Could not reach simulator at {rust_sim_url}: {exc}",
            )

        w = int(payload.get("width", 0))
        h = int(payload.get("height", 0))
        raw_data = payload.get("data", [])
        if w <= 0 or h <= 0 or len(raw_data) != w * h:
            raise HTTPException(status_code=502, detail="Invalid density payload from Rust simulator.")

        arr = np.asarray(raw_data, dtype=np.float32).reshape((h, w))
        units = str(payload.get("units", "people_per_cell"))
        ppm2 = arr if units == "ppm2" else (arr / LIVE_CELL_AREA_M2)
        live_grid = (_resize_2d(ppm2, LIVE_GRID_H, LIVE_GRID_W) * LIVE_CELL_AREA_M2).astype("<f4")

        if sim_layout_raw and isinstance(sim_layout_raw.get("stages"), list):
            try:
                state.layout = tidewatch_layout_to_venue(sim_layout_raw)
            except Exception:
                pass

        layout = _active_layout(year)
        next_tick = state.tick + 1
        now_iso = datetime.now(timezone.utc).isoformat()
        full_frame = _live_cells_to_density_frame(
            live_grid,
            layout,
            tick=next_tick,
            timestamp=now_iso,
            source_mode="json_snapshot",
            model_name="rust-sim-engine",
        )
        metrics = compute_spatial_metrics(layout, full_frame)
        safety_report = validate_cad_layout(layout)

        state.grid_f32 = live_grid
        state.tick = next_tick
        state.timestamp = now_iso
        state.source_label = "rust-sim"
        state.metrics = metrics
        state.safety_report = safety_report

        return {
            "ok": True,
            "tick": next_tick,
            "source": "rust-sim",
            "summary": {
                "total_attendance": int(round(float(live_grid.sum()))),
                "peak_density_ppl_m2": round(float(live_grid.max()) / LIVE_CELL_AREA_M2, 2),
            },
            "metrics": metrics.model_dump(),
            "safety_report": safety_report.model_dump(),
        }

    @router.post("/api/live/reset")
    def reset_live_state() -> dict:
        state.grid_f32 = None
        state.tick = 0
        state.timestamp = ""
        state.source_label = "seeded"
        state.metrics = None
        state.last_camera_id = None
        return {"reset": True}

    @router.get("/density/latest")
    def get_density_latest(
        format: str = Query(default="json"),
        year: VenueYear = Query(default="2026"),
    ):
        if state.grid_f32 is not None:
            return _encode_grid_response(
                state.grid_f32,
                tick=state.tick,
                timestamp=state.timestamp or datetime.now(timezone.utc).isoformat(),
                fmt=format,
                source_label=state.source_label,
            )
        latest_tick = get_latest_tick_index(year)
        snap = load_or_compute_tick(year, latest_tick)
        grid_f32 = _resize_ppm2_to_live_cells(snap.density_frame.density_grid)
        return _encode_grid_response(
            grid_f32,
            tick=snap.tick,
            timestamp=snap.density_frame.timestamp,
            fmt=format,
            source_label="seeded",
        )

    @router.get("/density/{tick}")
    def get_density_by_tick(
        tick: int,
        format: str = Query(default="json"),
        year: VenueYear = Query(default="2026"),
    ):
        if tick < 0 or tick > 1000:
            raise HTTPException(
                status_code=422,
                detail={"error": "invalid_tick", "detail": "Tick must be in [0, 1000]."},
            )
        if state.grid_f32 is not None and tick == state.tick:
            return _encode_grid_response(
                state.grid_f32,
                tick=state.tick,
                timestamp=state.timestamp or datetime.now(timezone.utc).isoformat(),
                fmt=format,
                source_label=state.source_label,
            )
        snap = load_or_compute_tick(year, tick)
        grid_f32 = _resize_ppm2_to_live_cells(snap.density_frame.density_grid)
        return _encode_grid_response(
            grid_f32,
            tick=snap.tick,
            timestamp=snap.density_frame.timestamp,
            fmt=format,
            source_label="seeded",
        )

    @router.get("/alerts")
    def get_live_alerts(
        year: VenueYear = Query(default="2026"),
        tick: Optional[int] = Query(default=None, ge=0),
    ) -> dict:
        if state.metrics is not None and (tick is None or tick == state.tick):
            layout = _active_layout(year)
            metrics = state.metrics
            cur_tick = state.tick
            ts = state.timestamp or datetime.now(timezone.utc).isoformat()
        else:
            t = tick if tick is not None else get_latest_tick_index(year)
            snap = load_or_compute_tick(year, t)
            layout = snap.layout
            metrics = snap.metrics
            cur_tick = snap.tick
            ts = snap.density_frame.timestamp

        festival_time = _tick_to_festival_time(cur_tick)
        sx = LIVE_GRID_W / float(max(1, layout.grid_width))
        sy = LIVE_GRID_H / float(max(1, layout.grid_height))

        alerts: list[dict] = []
        for hs in metrics.hotspots:
            sev_map = {
                "CRITICAL": "critical",
                "RED": "critical",
                "ORANGE": "warning",
                "YELLOW": "warning",
                "GREEN": "info",
            }
            alerts.append(
                {
                    "id": f"hs-{hs.id}-{cur_tick}",
                    "type": "crush_risk" if hs.safety_level in ("RED", "CRITICAL") else "bottleneck",
                    "severity": sev_map.get(hs.safety_level, "warning"),
                    "zone_id": hs.nearest_asset_id or "zone-general",
                    "location": hs.nearest_asset_id or f"Cell ({hs.grid_x}, {hs.grid_y})",
                    "cell": [
                        min(LIVE_GRID_W - 1, max(0, int(round(hs.grid_x * sx)))),
                        min(LIVE_GRID_H - 1, max(0, int(round(hs.grid_y * sy)))),
                    ],
                    "current_density": round(hs.density_p_m2, 2),
                    "trend_per_10m": 0.45 if hs.density_p_m2 >= 3.5 else 0.15,
                    "timestamp": festival_time,
                    "recommendation": hs.message,
                }
            )

        return {
            "tick": cur_tick,
            "timestamp": ts,
            "alerts": alerts,
        }

    @router.get("/route")
    def get_live_route(
        from_param: str = Query(alias="from", default="185,76"),
        to_param: str = Query(alias="to", default="100,75"),
        year: VenueYear = Query(default="2026"),
        tick: Optional[int] = Query(default=None, ge=0),
    ) -> dict:
        if state.grid_f32 is not None and (tick is None or tick == state.tick):
            layout = _active_layout(year)
            cur_tick = state.tick
            density_grid = _live_cells_to_density_frame(
                state.grid_f32, layout, cur_tick, state.timestamp or ""
            ).density_grid
        else:
            t = tick if tick is not None else get_latest_tick_index(year)
            snap = load_or_compute_tick(year, t)
            layout = snap.layout
            cur_tick = snap.tick
            density_grid = snap.density_frame.density_grid

        fx, fy = _parse_xy(from_param, (185, 76))
        tx, ty = _parse_xy(to_param, (100, 75))

        gw = max(1, layout.grid_width)
        gh = max(1, layout.grid_height)

        origin_x = min(gw - 1, max(0, int(round(tx * gw / float(LIVE_GRID_W)))))
        origin_y = min(gh - 1, max(0, int(round(ty * gh / float(LIVE_GRID_H)))))

        route = compute_evacuation_route(
            layout=layout,
            density_grid=density_grid,
            origin_x=origin_x,
            origin_y=origin_y,
        )

        sx = LIVE_GRID_W / float(gw)
        sy = LIVE_GRID_H / float(gh)
        scaled_path = [
            [
                min(LIVE_GRID_W - 1, max(0, int(round(wp.grid_x * sx)))),
                min(LIVE_GRID_H - 1, max(0, int(round(wp.grid_y * sy)))),
            ]
            for wp in route.path
        ]
        if not scaled_path:
            scaled_path = [[fx, fy], [tx, ty]]

        return {
            "tick": cur_tick,
            "gate_id": route.target_exit_id,
            "reachable": len(route.path) > 0,
            "path": scaled_path,
            "distance_m": round(route.distance_m, 1),
            "eta_sec": int(round(route.estimated_time_sec)),
            "peak_density_ppl_m2": round(route.max_density_along_route_p_m2, 2),
            "total_cost": round(route.distance_m * (1.0 + route.max_density_along_route_p_m2 * 0.25), 1),
        }

    @router.get("/api/live/stats")
    def get_live_stats(
        year: VenueYear = Query(default="2026"),
        tick: Optional[int] = Query(default=None, ge=0),
    ) -> dict:
        """Rich Hackstage statistics + safety audit payload for LiveInspector."""
        vision_mode, llm_mode = get_modes()
        if state.metrics is not None and state.safety_report is not None and (tick is None or tick == state.tick):
            layout = _active_layout(year)
            return {
                "tick": state.tick,
                "year": year,
                "source": state.source_label,
                "vision_mode": vision_mode,
                "llm_mode": llm_mode,
                "venue_layout": layout.model_dump(),
                "metrics": state.metrics.model_dump(),
                "safety_report": state.safety_report.model_dump(),
            }

        t = tick if tick is not None else get_latest_tick_index(year)
        snap = load_or_compute_tick(year, t)
        safety_report = validate_cad_layout(snap.layout)
        return {
            "tick": snap.tick,
            "year": year,
            "source": "seeded",
            "vision_mode": vision_mode,
            "llm_mode": llm_mode,
            "venue_layout": snap.layout.model_dump(),
            "metrics": snap.metrics.model_dump(),
            "safety_report": safety_report.model_dump(),
        }

    return router
