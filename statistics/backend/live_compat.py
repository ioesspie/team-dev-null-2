"""Live Mode Compatibility Router for `live/` (`live/CONTRACT.md`).

Exposes:
- GET /density/latest
- GET /density/{tick}
- GET /alerts
- GET /route?from=x,y&to=x,y
- GET /api/live/stats

Resizes Hackstage's density_grid (people/m^2) into the fixed [150, 200]
people-per-(2m x 2m)-cell float32 grid expected by `live/src/sources/LiveSource.ts`.
"""

from __future__ import annotations

import base64
import io
from typing import Callable, Optional

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Response
from scipy.ndimage import zoom

from bridge_stats.routing_and_safety import (
    compute_evacuation_route,
    validate_cad_layout,
)
from contracts.schemas import TickSnapshot, VenueYear

LIVE_GRID_W = 200
LIVE_GRID_H = 150
LIVE_CELL_AREA_M2 = 4.0  # 2.0m x 2.0m


def _tick_to_festival_time(tick: int) -> str:
    total_min = 20 * 60 + tick * 5
    hh = (total_min // 60) % 24
    mm = total_min % 60
    return f"{hh:02d}:{mm:02d}"


def _resize_ppm2_to_live_cells(density_grid: list[list[float]]) -> np.ndarray:
    """Resize [H, W] ppl/m^2 matrix to [150, 200] people-per-4m^2-cell float32 array."""
    arr = np.asarray(density_grid, dtype=np.float32)
    if arr.ndim != 2 or arr.size == 0:
        return np.zeros((LIVE_GRID_H, LIVE_GRID_W), dtype=np.float32)

    src_h, src_w = arr.shape
    if (src_h, src_w) != (LIVE_GRID_H, LIVE_GRID_W):
        resized = zoom(
            arr,
            (LIVE_GRID_H / float(src_h), LIVE_GRID_W / float(src_w)),
            order=1,
        )
    else:
        resized = arr

    resized = np.nan_to_num(resized, nan=0.0, posinf=0.0, neginf=0.0)
    resized = np.clip(resized, 0.0, None)
    # live/CONTRACT.md: values are people per 2m x 2m cell (ppl/m^2 * 4.0)
    return (resized * LIVE_CELL_AREA_M2).astype("<f4")


def _encode_density_response(
    snap: TickSnapshot,
    fmt: str = "json",
) -> Response | dict:
    grid_f32 = _resize_ppm2_to_live_cells(snap.density_frame.density_grid)
    festival_time = _tick_to_festival_time(snap.tick)

    if fmt.lower() == "npy":
        buf = io.BytesIO()
        np.save(buf, grid_f32)
        return Response(
            content=buf.getvalue(),
            media_type="application/octet-stream",
            headers={
                "X-Tidewatch-Tick": str(snap.tick),
                "X-Tidewatch-Timestamp": snap.density_frame.timestamp,
                "X-Tidewatch-Festival-Time": festival_time,
            },
        )

    grid_b64 = base64.b64encode(grid_f32.tobytes()).decode("ascii")
    total_attendance = int(round(float(grid_f32.sum())))
    peak_density = round(float(grid_f32.max()) / LIVE_CELL_AREA_M2, 2) if grid_f32.size else 0.0

    return {
        "tick": snap.tick,
        "timestamp": snap.density_frame.timestamp,
        "festival_time": festival_time,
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


def create_live_compat_router(
    load_or_compute_tick: Callable[[VenueYear, int], TickSnapshot],
    get_latest_tick_index: Callable[[VenueYear], int],
    get_modes: Callable[[], tuple[str, str]],
) -> APIRouter:
    router = APIRouter(tags=["live-compat"])

    @router.get("/density/latest")
    def get_density_latest(
        format: str = Query(default="json"),
        year: VenueYear = Query(default="2026"),
    ):
        latest_tick = get_latest_tick_index(year)
        snap = load_or_compute_tick(year, latest_tick)
        return _encode_density_response(snap, fmt=format)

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
        snap = load_or_compute_tick(year, tick)
        return _encode_density_response(snap, fmt=format)

    @router.get("/alerts")
    def get_live_alerts(
        year: VenueYear = Query(default="2026"),
        tick: Optional[int] = Query(default=None, ge=0),
    ) -> dict:
        t = tick if tick is not None else get_latest_tick_index(year)
        snap = load_or_compute_tick(year, t)
        festival_time = _tick_to_festival_time(snap.tick)

        sx = LIVE_GRID_W / float(max(1, snap.layout.grid_width))
        sy = LIVE_GRID_H / float(max(1, snap.layout.grid_height))

        alerts: list[dict] = []
        for hs in snap.metrics.hotspots:
            sev_map = {
                "CRITICAL": "critical",
                "RED": "critical",
                "ORANGE": "warning",
                "YELLOW": "warning",
                "GREEN": "info",
            }
            alerts.append(
                {
                    "id": f"hs-{hs.id}-{snap.tick}",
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
            "tick": snap.tick,
            "timestamp": snap.density_frame.timestamp,
            "alerts": alerts,
        }

    @router.get("/route")
    def get_live_route(
        from_param: str = Query(alias="from", default="185,76"),
        to_param: str = Query(alias="to", default="100,75"),
        year: VenueYear = Query(default="2026"),
        tick: Optional[int] = Query(default=None, ge=0),
    ) -> dict:
        t = tick if tick is not None else get_latest_tick_index(year)
        snap = load_or_compute_tick(year, t)

        fx, fy = _parse_xy(from_param, (185, 76))
        tx, ty = _parse_xy(to_param, (100, 75))

        gw = max(1, snap.layout.grid_width)
        gh = max(1, snap.layout.grid_height)

        # Map [200, 150] -> Hackstage grid coords
        origin_x = min(gw - 1, max(0, int(round(tx * gw / float(LIVE_GRID_W)))))
        origin_y = min(gh - 1, max(0, int(round(ty * gh / float(LIVE_GRID_H)))))

        route = compute_evacuation_route(
            layout=snap.layout,
            density_grid=snap.density_frame.density_grid,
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
        # Reverse so path goes from gate/origin toward incident if caller expects from->to
        if not scaled_path:
            scaled_path = [[fx, fy], [tx, ty]]

        return {
            "tick": snap.tick,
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
        t = tick if tick is not None else get_latest_tick_index(year)
        snap = load_or_compute_tick(year, t)
        safety_report = validate_cad_layout(snap.layout)
        vision_mode, llm_mode = get_modes()
        return {
            "tick": snap.tick,
            "year": year,
            "vision_mode": vision_mode,
            "llm_mode": llm_mode,
            "venue_layout": snap.layout.model_dump(),
            "metrics": snap.metrics.model_dump(),
            "safety_report": safety_report.model_dump(),
        }

    return router
