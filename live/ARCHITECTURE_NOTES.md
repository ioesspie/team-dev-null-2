# Tidewatch Live Mode — Architecture Notes

Verified against the repository on branch `feature/live-mode` (branched from `live-mode` at `04d4dfa`, containing latest `origin/main` `febb7f6`).

---

## 1. Build System & Repository Structure

The repository (`team-dev-null/`) is a two-tier web + Rust application:

| Directory | Stack | Purpose |
|---|---|---|
| `backend/` | Rust 2021 (`axum 0.8`, `tokio 1`, `serde 1`, `serde_json 1`, `rand 0.8`, `futures-util 0.3`, `tower-http 0.6`) | Real-time 2D crowd physics engine, WebSocket server (`ws://localhost:3001/ws/sim`), HTTP health (`GET /api/health`), and MCP server (`POST /mcp`, `--mcp-stdio`). |
| `frontend/` | React 19, TypeScript ~5.7.2, Vite 6.1, Tailwind CSS v4 (`@tailwindcss/vite`), Zustand 5.0.3, `lucide-react 0.469` | 2D CAD Blueprint editor & live simulation visualizer on `http://localhost:5173`. |
| `dashboard/` | Contains `README.md` describing the Beach, Please! Costinești · Nibiru operational spec (no source code on this branch). | Reference spec for venue zones, gates, corridors, and dashboard sections. |

### Exact Build & Run Commands (Existing Simulator)
- **Backend**: `cd backend && cargo run` (tests: `cargo test`, build: `cargo build`). *Note: `cargo`/`rustc` are not installed in this environment.*
- **Frontend**: `cd frontend && npm ci && npm run dev` (build: `npm run build`, preview: `npm run preview`).
- **Important tracked file note**: `frontend/tsconfig.tsbuildinfo` is tracked in git and gets rewritten when `tsc -b` runs; it must remain untouched.

---

## 2. Venue Layout & Data Structures

### Existing CAD Layout (`frontend/src/types/festival.ts` & `backend/src/model.rs`)
- `FestivalLayout`: `{ width, height, site_boundary: Vec2[], lands?: LandParcel[], stages: Stage[], fences: Fence[], guards: Guard[], ad_spots: AdSpot[], gates: Gate[], config: SimConfig }`.
- `Stage`: `{ id, name, kind ('main'|'second'|'tent'|'vip'), x, y, width, height, rotation?, corner_radius?, corner_radii?, custom_points?, shape?, capacity, popularity, active }`.
- `Fence`: `{ id, points: Vec2[], vip? }` (polyline barriers).
- `Gate`: `{ id, name, kind ('entrance'|'vip_entrance'|'exit'|'queue'), x, y, width, rotation?, spawn_rate }`.
- `Guard`, `AdSpot`, `LandParcel`: operational/commercial entities.
- Presets live in `frontend/src/presets/presets.ts` (`bottleneck-demo`, `dual-stage`, `blank`), all sized `120m × 80m`.
- Persistence: JSON export/import in `TopBar.tsx`, plus `localStorage` under `SESSION_STORAGE_KEY = 'tidewatch_session_v1'` (`{ page, mode, projectName, layout }`) and recents in `frontend/src/services/recents.ts`.

### Discrepancy & Bridge to Live Mode Venue Contract
- The existing simulator `FestivalLayout` does **not** yet have first-class fields for `zones` (named monitoring polygons), `corridors` (`C1`, `C2`, `C3`), `medical_posts`, `ambulance_gates`, or `cameras: [{ id, bbox: [x0, y0, x1, y1] }]`.
- **Solution**: Live Mode defines a canonical `venue.json` for **Beach, Please! (Costinești · Nibiru)** (`400m × 300m`, `200 × 150` cells @ `2m/cell`) that embeds a valid `FestivalLayout` (stages A–F, perimeter land parcel, physical barrier fences, gates) alongside Live Mode operational layers (`zones`, `corridors` C1/C2/C3, `ambulance_gates` — NW Fast Lane Gate, Emil Costinescu St Gate, SE Gate – Henri Coandă, `medical_posts`, and `cameras` with end-exclusive cell `bbox`).
- Live Mode can also import any existing simulator `FestivalLayout` JSON or read the active CAD session from `localStorage` (`tidewatch_session_v1`), adapting its coordinates into the `200 × 150` grid when needed.

---

## 3. Grid Architecture & Coordinate Discrepancies

### ML / Live Mode Contract
- `GRID_W = 200`, `GRID_H = 150`, `CELL_M = 2.0`, `CELL_AREA_M2 = 4.0` → `400m × 300m`.
- Row-major `[150, 200]` (`float32`), rows = `Y` increasing **downward** (screen/image coordinates), columns = `X` increasing **rightward**.
- Cell values = people per `2m × 2m` cell → `people_per_m2 = cell_value / 4.0`.

### Existing Simulator Grid (`backend/src/sim/grid.rs`, `metrics.rs`, `BlueprintCanvas.tsx`)
- `NavGrid` uses `cell_size = 1.0m` (configurable); `DensityTracker` uses `2m × 2m` cells (`area = 4.0 m²`, matching `CELL_M = 2.0`!).
- Default simulator presets are `120m × 80m` (60×40 density cells), whereas Live Mode's ML contract is fixed at `400m × 300m` (`200 × 150` cells).
- **Y-axis discrepancy**: `BlueprintCanvas.tsx` uses **Y-up** world coordinates (`screenY = offsetY - worldY * scale`), whereas the ML density grid contract specifies **Y-down** (`y = 0` at north/top, increasing downward).
- **Resolution in Live Mode**: Live Mode's canvas renderer operates natively in the ML contract's **Y-down** coordinate system (`screenX = offsetX + cellX * CELL_M * scale`, `screenY = offsetY + cellY * CELL_M * scale`), while any imported Y-up `FestivalLayout` from the CAD simulator is cleanly mapped via `y_live = layout.height - y_cad` with scale normalization if dimensions differ.

---

## 4. Rendering Architecture

- Existing simulator uses **HTML5 Canvas 2D** (`frontend/src/components/BlueprintCanvas.tsx`) with a `ViewTransform` (`{ offsetX, offsetY, scale }`), `devicePixelRatio` scaling, pan/zoom, and `requestAnimationFrame` loop.
- Existing heatmap in `BlueprintCanvas.tsx` (lines 2118–2179) draws per-cell radial gradients directly on every frame (`globalCompositeOperation = 'screen'`). There is **no** offscreen heatmap buffer yet.
- **Live Mode optimization**: Render the `200 × 150` density grid into a dedicated offscreen `<canvas>` (`200 × 150` `ImageData`) **once per tick**, then composite it onto the main viewport canvas with `imageSmoothingEnabled = true` (`imageSmoothingQuality = 'high'`) for smooth bilinear interpolation at 60 FPS without per-frame grid iteration! Optional grid overlay draws crisp `2m` cell lines when enabled.

---

## 5. UI Architecture & Theme Tokens

Directly inspected from `frontend/src/index.css`, `TopBar.tsx`, `ToolPalette.tsx`, `TelemetryPanel.tsx`, `CadControls.tsx`:
- **Framework**: React 19 + Tailwind CSS v4 + `lucide-react`.
- **Dark-only CAD theme**:
  - Canvas/App background: `#1e1e1e`
  - Panel/TopBar/Rail surface: `#1f1f22`
  - Inset card/input surface: `#161618` / `#1e1e1e`
  - Borders: `#2e2e32`, `#34343a`, `#363638`, `#3a3a3d`
  - Primary text: `#e5e5e5` / `#ffffff`; secondary text: `#d4d4d4`, `#9e9e9e`, `#8a8a8a`, `#7a7a7e`
  - Typography: `Inter, ui-sans-serif, system-ui, sans-serif` for UI, `ui-monospace, SFMono-Regular, monospace` (`font-mono`) for KPIs, coordinates, badges, and shortcuts.
  - Radii: `rounded-sm` (cards/buttons) and `rounded-md` (mode switches/tool tiles).
  - Top bar height: `h-11` (`44px`). Left tool rail width: `w-14` (`56px`). Right inspector width: `w-76` / `w-80` (`304px–320px`).
- **Directly reused UI modules**:
  - `frontend/src/index.css` (imported directly so theme and monochrome CAD range sliders match 1:1)
  - `frontend/src/components/TidewatchLogo.tsx`
  - `frontend/src/components/CadControls.tsx` (`CadSlider`, `CadStepper`)

---

## 6. Existing Algorithms

- `backend/src/sim/grid.rs`: `NavGrid` rasterizes rotated stage OBBs, fence line segments, and land boundaries into a boolean obstacle grid.
- `backend/src/sim/flow_field.rs`: 8-connected BFS/Dijkstra flow field with diagonal corner-cutting prevention (`1.0` cardinal, `1.4142135` diagonal). **No A\* algorithm exists in the repository.**
- `backend/src/sim/metrics.rs`: `DensityTracker` computes `ppl/m²` on `2m × 2m` cells (`count / 4.0`).
- `frontend/src/utils/geometry.ts`: `pointInPolygon`, `distToSegment`, `rotatePoint`, `stagePolygon`, `gateSegment`, `getLandPolys` — **directly reusable in TypeScript** for polygon-to-grid zone telemetry and obstacle rasterization!

---

## 7. Backend & Data Architecture

- Existing backend (`backend/src/main.rs`) has `/api/health`, `/ws/sim` (binary agent frames + JSON telemetry), and `/mcp`.
- No existing `MOCK`/`REPLAY`/`LIVE` density endpoints exist yet in `backend/`.
- Live Mode will define `live/CONTRACT.md` and `live/.env.example` (`VITE_LIVE_API_BASE_URL`, `VITE_SIMULATOR_URL`, `VITE_DATA_MODE`) so the backend team can implement `/density/latest`, `/density/{t}`, `/alerts`, `/route` independently.

---

## 8. Integration Plan (Add-Only)

- **Standalone Vite entry point under `live/`** (`live/package.json`, `live/vite.config.ts`, `live/index.html`, port `5174`).
- **Direct imports from `../frontend/src/`** via Vite path alias `@sim`:
  - `@sim/types/festival`
  - `@sim/utils/geometry`
  - `@sim/presets/presets`
  - `@sim/components/TidewatchLogo`
  - `@sim/components/CadControls`
  - `@sim/index.css`
- **Zero modifications to any tracked file**.
- Proposed simulator-side integration (adding a one-click `LIVE` tab in `frontend/src/components/TopBar.tsx` and reading shared camera/venue state) is documented with exact diffs in `live/PROPOSED_HOOKS.md`.
- Context preservation between Simulator and Live Mode uses URL query params (`?x=&y=&zoom=&zone=&mode=`) + `localStorage` (`tidewatch_live_context_v1` & reading `tidewatch_session_v1`).

---

## 9. Phased Implementation Plan & Technical Risks

1. **Phase 1 — Foundation**: Scaffold `live/` Vite+React+TS+Vitest project, shared `constants.ts` (grid + risk thresholds), `venue.json` (Beach, Please! Costinești · Nibiru), NPY float32 parser, `DensitySource` interface, `MockSource` (20:00–23:30 with deterministic 21:35 C2 bottleneck), `ReplaySource` (with fixture dataset + generator tool), `LiveSource` (polling + SSE/WS fallback + stale/offline tracking), `CONTRACT.md`, `.env.example`, `PROPOSED_HOOKS.md`.
2. **Phase 2 — Visualization**: Offscreen bilinear heatmap renderer, camera coverage mask (diagonal hatching for no-data cells), CAD venue canvas renderer (stages, zones, barriers, gates, corridors C1–C3, medical posts, flow arrows, optional density grid), pan/zoom/pinch/fit camera, layer controls, and NLE timeline (`20:00 → 23:30`, attendance + peak-density sparklines, `0.5×/1×/2×`, `+5 min`, `Space`).
3. **Phase 3 — Emergency Operations**: Walkability rasterizer (reusing `@sim/utils/geometry`), 8-connected crowd-aware A\* router (`≥ 5.0 ppl/m²` impassable, density cost penalty, corridor preference, multi-gate comparison across NW Fast Lane, Emil Costinescu St, SE Henri Coandă), Medic incident tool (`I`), automatic rerouting with hysteresis & explicit reason banner, and Alerts engine (`crush_risk`, `bottleneck`, 10-min `corridor_blocked` linear trend forecast) with deduplication & click-to-pan.
4. **Phase 4 — Operations Dashboard**: Top KPI bar (Attendance, Peak Density, Active Alerts, Festival Clock, `MOCK`/`REPLAY`/`LIVE` switch, Connected/Stale/Offline indicator, Back to Simulator link), collapsible Right Inspector (Active Alerts, Zone Telemetry with polygon-to-grid headcount/density/inflow/outflow/10m forecast, Active Dispatch), keyboard shortcuts (`V`, `I`, `Esc`, `Space`, `0`, `+`, `-`) with input-field guard.
5. **Phase 5 — Additional Features & Verification**: Ad-Value Analytics tab (person-minutes & relative index clearly separated from monetary pricing), Model-Proof panel (camera drone frame preview, predicted heatmap, predicted headcount), JSON/CSV export for incident/route/telemetry logs, comprehensive Vitest suite, production build verification, and git hygiene check.

### Key Risks & Mitigations
- **Tracked `frontend/tsconfig.tsbuildinfo`**: Never run `tsc -b` inside `frontend/` without restoring it, or verify `git diff --stat` is empty.
- **No `cargo` in environment**: Rust backend tests/build cannot be executed locally; clearly documented in final report.
- **Y-up vs Y-down**: Documented and handled cleanly in coordinate adapter.
