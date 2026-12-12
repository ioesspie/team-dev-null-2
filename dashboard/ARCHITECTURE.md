# Tidewatch Dashboard — Architecture

> **Status:** Phase 1 Complete (Offline Mock + Live/Replay API Adapters Ready)  
> **Scope:** Frontend spatial workspace inside `team-dev-null/dashboard/`

---

## 1. Technology Stack

| Layer | Technology | Purpose |
| --- | --- | --- |
| UI Framework | React 19 + TypeScript 5.7 | Strict typed component architecture |
| Build Tool | Vite 6 | Fast HMR dev server and production bundling |
| Styling | Tailwind CSS v4 (`@tailwindcss/vite`) | Precision dark matte CAD design tokens |
| Icons | `lucide-react` | Monochrome geometric CAD & telemetry iconography |
| Charts | Recharts 2 | Ad-pricing bar/area charts and Model Proof validation charts |
| Spatial Raster | HTML5 `<canvas>` (`ImageData` offscreen caching) | Smooth, 60fps crowd density heatmap & terrain rendering |
| Spatial Vector | Inline `<svg>` | Zones, labels, emergency corridors, flow arrows, ambulance routes, incidents |

No geographic mapping libraries (no Mapbox, Leaflet, or Google Maps) are used. All venue geometry lives in its own metric grid coordinate system.

---

## 2. Folder Structure

```text
dashboard/
├── .env.example                 # Env-driven configuration template
├── ARCHITECTURE.md              # This document
├── HANDOFF.md                   # Integration contract assumptions & next steps
├── PROGRESS.md                  # Phase tracking & verification log
├── index.html                   # Inter + JetBrains Mono fonts & dark root
├── public/
│   └── favicon.svg              # Tidewatch boom-mic + teal-to-coral wave icon
└── src/
    ├── App.tsx                  # Top-level view shell + persistent Simulator mount
    ├── main.tsx                 # React entrypoint
    ├── index.css                # Matte graphite palette, tabular-nums, sliders, route dash animation
    ├── vite-env.d.ts            # Typed import.meta.env declarations
    ├── api/
    │   ├── client.ts            # Adapter registry (mock | live | replay)
    │   ├── config.ts            # Single env-driven config (zero hardcoded localhost in UI)
    │   ├── densityDecoder.ts    # Transport-agnostic density decoder & unit converter
    │   ├── liveAdapter.ts       # FastAPI HTTP client with AbortSignal & strict error handling
    │   ├── replayAdapter.ts     # Pre-recorded snapshot playback adapter
    │   ├── routeValidator.ts    # Spatial & safety invariant validator for emergency routes
    │   └── types.ts             # Shared TidewatchApiAdapter interface
    ├── components/
    │   ├── BrandLogo.tsx        # Official Tidewatch SVG mark + tracked wordmark lockup
    │   ├── InspectorPanel.tsx   # 320px collapsible panel (Route, Alerts, Zone, Amenities)
    │   ├── TimelineScrubber.tsx # Floating NLE timeline, sparkline, speed, +5 min demo jump
    │   ├── ToolRail.tsx         # 48px CAD tool rail (V/I, 5 layer toggles, zoom controls)
    │   └── TopBar.tsx           # 44px command bar (logo, nav pills, KPIs, clock, mode pill)
    ├── hooks/
    │   └── useTidewatchData.ts  # Synchronized data loading, race-condition guards, playback, routing
    ├── mock/
    │   ├── astarRouter.ts       # Grid-based A* pathfinder with crowd penalties & >=5 ppl/m² blocking
    │   ├── densityGenerator.ts  # 20:00–23:30 Beach Please 2027 crowd, zone, alert, and ad generator
    │   ├── mockAdapter.ts       # Offline TidewatchApiAdapter implementation
    │   └── venueData.ts         # Dynamic 200x150 @ 2m coastal venue geometry & walkable_mask
    ├── spatial/
    │   ├── MetricRulers.tsx     # AutoCAD-style top & left metric rulers
    │   ├── SpatialOverlaySvg.tsx# Vector overlays sharing the exact ViewportCamera transform
    │   ├── SpatialViewport.tsx  # Unified Canvas + SVG pan/zoom viewport & zero-rerender HUD
    │   └── transform.ts         # Single authoritative grid <-> screen coordinate math
    ├── types/
    │   └── contracts.ts         # Centralized API & UI TypeScript contracts
    ├── utils/
    │   ├── format.ts            # Clock, ETA, currency, polygon centroid, point-in-polygon helpers
    │   └── thresholds.ts        # Centralized crowd-safety density thresholds & color ramp
    └── views/
        ├── BusinessAdsView.tsx  # Spatial ad value map, time filters, charts & sortable table
        ├── HomeView.tsx         # Editorial Apple/Ableton-inspired overview & live snapshot
        ├── LiveOpsView.tsx      # Full spatial operations command workspace (default view)
        ├── ModelProofView.tsx   # DLR-ACD aerial placeholder vs predicted density & metrics
        └── SimulatorView.tsx    # Persistently mounted HACKSTAGE Rust simulator iframe
```

---

## 3. Local Development & Build Commands

```bash
cd team-dev-null/dashboard

# Install dependencies
npm install

# Run local dev server (default port 5174 so it never collides with Simulator on 5173)
npm run dev

# Strict TypeScript check + production bundle
npm run build

# Preview production bundle locally
npm run preview
```

---

## 4. Environment Variables

Copy `.env.example` to `.env.local` to override defaults:

| Variable | Default | Description |
| --- | --- | --- |
| `VITE_DATA_MODE` | `mock` | Active data adapter: `mock`, `live`, or `replay` |
| `VITE_API_BASE_URL` | `http://localhost:8000` | FastAPI backend root URL (use `/api` in production) |
| `VITE_SIMULATOR_URL` | `http://localhost:5173/?embed=true` | Embedded Rust CAD & Crowd Simulator URL (use `/sim/?embed=true` in production) |
| `VITE_DENSITY_UNITS` | `people_per_cell` | Wire units returned by `GET /density?t=`: `people_per_cell` (divides by `cell_m²`) or `ppm2` (used directly) |

Zero hardcoded `localhost` URLs exist inside UI components; all URLs flow exclusively through `src/api/config.ts`.

---

## 5. Coordinate System & Density Unit Contract

### Spatial Coordinate System
- Venue dimensions (`width`, `height`, `cell_m`) are loaded dynamically from `GET /venue` — never hardcoded in rendering or interaction code.
- Coordinates are expressed in **grid-cell units**: `X` increases to the right (`0 .. width - 1`), `Y` increases downward (`0 .. height - 1`).
- Physical metric conversion is always `meters = grid_cells * venue.cell_m`.

### Unified Canvas + SVG Synchronization
- `src/spatial/transform.ts` defines the single authoritative `ViewportCamera { panX, panY, scale }` (`scale` in CSS pixels per grid cell).
- **HTML5 `<canvas>`** draws both the `walkable_mask` terrain and cached `ImageData` density heatmap using:
  ```ts
  ctx.translate(camera.panX, camera.panY);
  ctx.scale(camera.scale, camera.scale);
  ```
- **`<svg>`** renders all vector overlays inside a single `<g transform="translate(panX, panY) scale(scale)">` with inverse-scaled hairlines (`px / camera.scale`).
- **Metric Rulers** compute ticks directly from `camera.panX`, `camera.panY`, and `camera.scale / venue.cell_m`.
- **Performance:** Live cursor coordinates and local `ppl/m²` values in the bottom-left HUD pill are mutated via DOM refs on `pointermove`, producing **zero React re-renders** while moving the cursor across the map.

### Density Unit Contract (`src/api/densityDecoder.ts`)
- All rendering, alerts, and routing operate strictly in **people per square metre (`ppl/m²`)**.
- `decodeDensityPayload()` supports binary `ArrayBuffer` (little-endian IEEE 754 `float32`), base64 `float32`, JSON 1D arrays, JSON 2D arrays, and JSON envelopes `{ t, width, height, units?, data | grid }`.
- When `units === 'people_per_cell'` (default matching backend contract), each cell value is divided by `cell_m * cell_m`. When `units === 'ppm2'`, values are NOT divided again.
- Every payload is validated for length (`width * height`), dimension match, timestamp consistency, and finite numeric values before entering UI state.
- Centralized thresholds (`src/utils/thresholds.ts`):
  - `< 2.0 ppl/m²`: Safe (`#06B6D4` / `#10B981`)
  - `2.0 – 3.99 ppl/m²`: Warning (`#F59E0B`)
  - `4.0 – 4.99 ppl/m²`: High Risk (`#EF4444`)
  - `≥ 5.0 ppl/m²`: Critical / Impassable (`#DC2626`)

---

## 6. API Layer & Race-Condition Safety

- `mock`, `live`, and `replay` adapters implement the identical `TidewatchApiAdapter` interface (`src/api/types.ts`).
- `useTidewatchData` pairs `AbortController` with monotonic sequence counters (`frameSeqRef`, `routeSeqRef`) so fast timeline scrubbing or rapid `+5 min` clicks can never allow an older response to overwrite a newer timestamp.
- Emergency routes returned by `POST /incident` or `GET /route` pass through `validateRouteResponse()` (`src/api/routeValidator.ts`), checking bounds, walkability, continuity, origin alignment, timestamp consistency, and `< 5.0 ppl/m²` passability. Failed or invalid routes surface explicit failure banners rather than silent fallbacks.

---

## 7. Persistent Simulator Iframe Integration

- `SimulatorView` is mounted once in `App.tsx` and toggled solely via CSS (`flex` vs `hidden`).
- Switching between `Home`, `Live Ops`, `Business & Ads`, `Model Proof`, and `Simulator` never unmounts the `<iframe>`, preserving the live Rust WebSocket session and running simulation state.
- Includes a slim utility bar (**Reload Simulator**, **Open in New Tab**, connection badge) and an offline fallback screen when `VITE_SIMULATOR_URL` is unreachable.

---

## 8. Production Deployment Assumptions (`https://tidewatch.iancujelea.com/`)

When deployed behind a single HTTPS reverse proxy:
- `/` → Tidewatch Dashboard static bundle (`dashboard/dist`)
- `/api/` → FastAPI backend (`VITE_API_BASE_URL=/api`, `VITE_DATA_MODE=live`)
- `/sim/` → Simulator static frontend (`VITE_SIMULATOR_URL=/sim/?embed=true`)
- `/ws/sim` → Rust WebSocket engine (using `wss://` automatically under HTTPS so there are no mixed-content errors)
