# Tidewatch Dashboard — Phase 1 Handoff

> **Branch:** `website` inside `team-dev-null/`  
> **Boundary Compliance:** All edits live exclusively under `team-dev-null/dashboard/`. No files in `contracts/`, `ml/`, `sim/`, `analytics/`, or the Rust simulator were created or modified.

---

## 1. Implemented Features (Phase 1)

- **Top Command Bar (44px):** Official Tidewatch SVG mark (boom microphone stand + teal-to-coral wave) + `T I D E W A T C H` lockup, venue badge (`Beach Please 2027`), 5-view segmented pill switcher, live tabular KPIs (Attendance, Peak `ppl/m²`, Active Alerts), festival clock (`20:00` → `23:30`), and interactive `• MOCK` / `• REPLAY` / `• LIVE` mode pill.
- **View 0 — Home (`HomeView.tsx`):** Minimalist editorial showcase with hero lockup, pitch headline, live venue snapshot card, CTAs to Live Ops / Simulator / Ads, and 3-pillar interactive summary strip.
- **View 1 — Live Ops (`LiveOpsView.tsx`, Default View):**
  - 48px CAD left tool rail (`V` Select, `I` Medic, 5 functional layer toggles: Heatmap, Zones & Labels, Emergency Corridors, Crowd Flow Arrows, Density Grid Values, plus Zoom In/Out/Fit `0`).
  - Unified HTML5 Canvas + SVG spatial viewport with AutoCAD-style metric rulers, smooth pan & cursor-anchored wheel zoom, and zero-rerender floating bottom-left coordinate HUD (`X`, `Y`, `CELL`, `ZOOM`, live `ppl/m²`).
  - Floating bottom NLE timeline scrubber with Play/Pause (`Space`), `0.5x / 1x / 2x` speeds, prominent **`+5 min`** quick-jump button, clickable milestone chips, and inline crowd-density sparkline.
  - 320px collapsible right Operations Inspector: Emergency Route (origin, ETA, distance, max density, clickable alternatives, Clear button, mandatory medic verification notice), Active Alerts (click to pan & focus), Selected Zone telemetry, and live Amenity Ranking (Bars, Food, Toilets).
- **View 2 — Business & Ads (`BusinessAdsView.tsx`):** Reuses the exact same `SpatialViewport` switched to commercial `price_index` / `price_eur` spatial choropleth, time-window presets & custom `from`/`to` selectors, Recharts bar + foot-traffic wave charts, sortable zone table, and explicit separation of measured/simulated crowd activity vs. modeled ad estimates.
- **View 3 — Model Proof (`ModelProofView.tsx`):** Side-by-side DLR-ACD aerial placeholder vs. predicted density heatmap across 3 selectable benchmark frames with Ground Truth, Predicted Count, Error %, MAE, RMSE, comparison chart, and clear placeholder labeling.
- **View 4 — Simulator (`SimulatorView.tsx`):** Persistently mounted `<iframe>` (CSS `hidden`/`flex` toggle so tab switching never resets the Rust sim), reload/new-tab utility strip, and clean offline fallback UI.
- **Offline Mock Engine (`src/mock/`):** Full `200 × 150` @ `2m` coastal venue (`Beach Please 2027`), 20:00–23:30 crowd arc (including 21:30 Headliner red peak, Stage Bridge bottleneck, Corridor C2 10-min congestion forecast with *"Open overflow gate"*), and real grid-based A* emergency pathfinder that respects `walkable_mask`, penalizes density (`1 + k * density^1.55`), treats `≥ 5.0 ppl/m²` as impassable, computes alternatives, and visibly reroutes on `+5 min`.

---

## 2. Keyboard Shortcuts (Live Ops)

| Key | Action |
| --- | --- |
| `V` | Select / Inspect Zone tool |
| `I` | Drop Medical Incident tool (crosshair cursor) |
| `Esc` | Cancel Medic tool back to Select |
| `Space` | Play / Pause timeline playback |
| `0` | Fit venue to viewport |
| `+` / `-` | Zoom in / Zoom out |
| Wheel / Drag | Zoom toward cursor / Pan canvas |

---

## 3. API Contract Assumptions to Confirm with Backend (Claude / FastAPI)

Because `contracts/` did not exist on the `website` branch during Phase 1, the frontend implemented the following explicit assumptions in `src/types/contracts.ts`, `src/api/densityDecoder.ts`, and `src/api/liveAdapter.ts`:

1. **`GET /density?t=` Wire Format (HIGHEST PRIORITY TO CONFIRM):**
   - `densityDecoder.ts` currently supports **all 4 formats automatically**:
     - Raw binary `application/octet-stream` (little-endian IEEE 754 `float32`, length `width * height * 4` bytes)
     - JSON envelope `{ t, width, height, units?: "people_per_cell" | "ppm2", data: "<base64-float32>" | number[] | number[][] }`
     - Raw JSON 1D `number[]` of length `width * height`
     - Raw JSON 2D `number[][]` of shape `[height][width]`
   - **Unit Conversion Assumption:** Default `VITE_DENSITY_UNITS=people_per_cell` divides values by `cell_m * cell_m`. If the backend returns `ppl/m²` directly, either include `"units": "ppm2"` in the JSON envelope or set `VITE_DENSITY_UNITS=ppm2`.
2. **`GET /venue` Shape:**
   - Expects `{ width, height, cell_m, walkable_mask, zones[], emergency: { entries[], medical_posts[], corridors[] }, cameras[] }`.
   - `walkable_mask` accepts either flat 1D array (`width * height`) or 2D array (`height × width`) of `0/1` or booleans.
   - Zone polygons are assumed to be arrays of `[x, y]` pairs in **grid-cell coordinates** (`X` right, `Y` down).
3. **`GET /timeline` Shape:**
   - Accepts either raw `number[]` (seconds since gates open, e.g. `[0, 60, ..., 12600]`) or `{ timestamps: number[] }`.
   - Optional `GET /timeline/summary` endpoint is queried opportunistically for the timeline sparkline; if absent (404), the UI degrades cleanly without error.
4. **`POST /incident` & `GET /route`:**
   - `POST /incident` sends `{ x, y, t }` (in grid-cell units + active timestamp `t`) and expects `{ entry_id | from, path: [[x, y], ...], length_m, eta_s, max_ppm2_on_path, alternatives[] }`.
   - `GET /route?from=<entry_id>&to=<x,y>&t=` returns the same schema.
   - If the backend cannot find a valid route, return `{ valid: false, invalid_reason: "...", path: [], alternatives: [] }` or an HTTP 422/404 — the UI will render an explicit blocked/invalid route banner rather than fabricating a path.
5. **`GET /alerts?t=`:**
   - Expects `[{ id?, kind: "bottleneck" | "corridor_blocked" | "crush_risk", zone_id?, corridor_id?, cells?, severity, message, action, t?, forecast_min?, focus? }]`.
6. **`GET /ads?from=&to=`:**
   - Expects `[{ zone_id, zone_name, category, person_minutes, share, price_index, price_eur, avg_ppm2?, peak_ppm2? }]`.

---

## 4. Unresolved Integration Dependencies & Known Limitations

- **Simulator `?embed=true` Query Param:** The existing CAD/SIM frontend on `origin/main` (`frontend/src/App.tsx`) defaults to `page = 'landing'`. In Phase 2, adding a 3-line check in the simulator app for `new URLSearchParams(window.location.search).get('embed') === 'true'` to skip its landing page and boot straight into the CAD/SIM workspace will make the embedded iframe even cleaner.
- **Model Proof Assets:** `ModelProofView.tsx` currently uses deterministic procedural aerial placeholders matching the DLR-ACD format. Swap with real dataset PNGs + predicted density maps once `ml/` exports validation artifacts.
- **Replay Mode Persistence:** `ReplayApiAdapter` currently wraps deterministic snapshot caching over mock frames. Point it at a recorded static bundle (`/replay/session.json`) once backend replay dumps are generated.
- **Bundle Size Advisory:** Recharts contributes to a ~778 kB main JS chunk (`222 kB` gzip). In Phase 2, lazy-loading `BusinessAdsView` and `ModelProofView` via `React.lazy` can drop initial Live Ops bundle size below 250 kB.

---

## 5. Recommended Next Steps for Subsequent Orchestrators

1. Confirm `GET /density?t=` wire format & units with the FastAPI backend owner and test `VITE_DATA_MODE=live` against `http://localhost:8000`.
2. Add `?embed=true` auto-workspace support to the Rust Simulator frontend (`origin/main:frontend/src/App.tsx`).
3. Swap `ModelProofView.tsx` placeholder data with real DLR-ACD validation imagery and metrics from `ml/`.
4. Configure reverse-proxy routing on `https://tidewatch.iancujelea.com/` (`/`, `/api/`, `/sim/`, `/ws/sim`) with production env vars.
