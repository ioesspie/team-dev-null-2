# Tidewatch Live Mode — Backend API Contract

This document defines the HTTP & optional WebSocket contract consumed by `LiveSource` (`live/src/sources/LiveSource.ts`).
Base URL is configured via `VITE_LIVE_API_BASE_URL` (default `http://localhost:8000`).

---

## Grid & Unit Contract (Fixed)

- **Dimensions**: `GRID_W = 200`, `GRID_H = 150` (`rows = 150`, `cols = 200`, row-major `[150, 200]`).
- **Cell Size**: `CELL_M = 2.0` m (`CELL_AREA_M2 = 4.0` m², total footprint `400m × 300m`).
- **Axes**: `X` increases rightward (`0..199`), `Y` increases downward (`0..149`).
- **Values**: `float32` people per `2m × 2m` cell. Density in `ppl/m² = cell_value / 4.0`.
- **No-Coverage Cells**: Cells outside all camera bounding boxes (`venue.json` → `cameras[].bbox`) MUST NOT be treated as zero density; the UI masks them using camera coverage.

---

## Endpoints

### 1. `GET /density/latest`
Returns the latest available density tick.

**Query Parameters**:
- `format` (optional): `npy` (binary `.npy` float32 `[150, 200]`) or `json` (default).

**JSON Response (`200 OK`)**:
```json
{
  "tick": 19,
  "timestamp": "2027-07-10T21:35:00Z",
  "festival_time": "21:35",
  "shape": [150, 200],
  "dtype": "float32",
  "encoding": "base64",
  "grid_b64": "<base64-encoded 120000-byte little-endian float32 array>",
  "summary": {
    "total_attendance": 46200,
    "peak_density_ppl_m2": 5.42,
    "active_cameras": ["cam-north", "cam-central", "cam-south", "cam-east"]
  }
}
```
*Alternative binary response*: `Content-Type: application/octet-stream` containing a valid NumPy `.npy` file (`<f4`, shape `(150, 200)`), with metadata in headers:
- `X-Tidewatch-Tick: 19`
- `X-Tidewatch-Timestamp: 2027-07-10T21:35:00Z`
- `X-Tidewatch-Festival-Time: 21:35`

*Alternative plain JSON array*: `grid` as `number[]` of length `30000` (supported by `LiveSource` for easy debugging).

---

### 2. `GET /density/{t}`
Returns the density grid for historical tick index `t` (integer `>= 0`).
Same response schema as `GET /density/latest`.

**Error Responses**:
- `404 Not Found`: `{ "error": "tick_not_found", "tick": 999 }`
- `422 Unprocessable Entity`: `{ "error": "invalid_tick", "detail": "..." }`

---

### 3. `GET /alerts`
Returns backend-computed operational alerts (optional; Live Mode also runs its own deterministic client-side alert engine if the backend returns `404` or is omitted).

**Response (`200 OK`)**:
```json
{
  "tick": 19,
  "timestamp": "2027-07-10T21:35:00Z",
  "alerts": [
    {
      "id": "crush-central-spine-19",
      "type": "crush_risk",
      "severity": "critical",
      "zone_id": "zone-central-spine",
      "location": "Central Spine & Strip (J)",
      "cell": [96, 74],
      "current_density": 5.42,
      "trend_per_10m": 1.35,
      "timestamp": "21:35",
      "recommendation": "Deploy stewards to meter inflow at Corridor C2 and divert medical traffic via Corridor C3."
    }
  ]
}
```

---

### 4. `GET /route?from={x0},{y0}&to={x1},{y1}`
Computes or validates an emergency route in cell coordinates.

**Query Parameters**:
- `from`: `x,y` in grid cells (or `gate_id`)
- `to`: `x,y` in grid cells (incident destination)

**Response (`200 OK`)**:
```json
{
  "tick": 19,
  "gate_id": "gate-emil-costinescu",
  "reachable": true,
  "path": [[185, 76], [184, 76], "..."],
  "distance_m": 248.4,
  "eta_sec": 74,
  "peak_density_ppl_m2": 2.85,
  "total_cost": 162.4
}
```

---

## Update Expectations, Staleness & Error Handling

- **Update cadence**: Expected 1–5 seconds per tick in live operations.
- **Polling interval**: `LiveSource` polls `GET /density/latest` every `2000ms` (configurable).
- **WebSocket (optional)**: If `VITE_LIVE_WS_URL` is configured, `LiveSource` subscribes to JSON messages matching the `/density/latest` payload and falls back to HTTP polling on disconnect.
- **Stale threshold**: If no valid tick arrives for `> 10 seconds`, UI transitions source status to **STALE (amber)**.
- **Offline threshold**: After 3 consecutive request failures or `> 25 seconds` without data, UI transitions to **OFFLINE (red)** with a visible banner and manual **Retry** button.
- **Validation**: Grids whose length !== `30000` (`150 × 200`), contain `NaN`/`Infinity` (sanitized or rejected), or have invalid headers are rejected with a visible non-fatal warning toast — never crashing the UI.
