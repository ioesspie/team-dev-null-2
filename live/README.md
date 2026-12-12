# Tidewatch Live Mode

Real-time festival crowd monitoring, safety alerting, and crowd-aware A\* emergency ambulance routing built as a strictly additive extension (`live/`) to the Tidewatch 2D CAD & crowd simulator.

## Quick Start

```bash
cd live
npm install
npm run dev
```

Live Mode starts on **http://localhost:5174** with **MOCK** mode working out of the box (no backend or ML model required).

### Modes
- **MOCK**: Synthetic crowd density (20:00 → 23:30) with deterministic 21:35 headliner bottleneck on Central Spine (J) / Corridor C2 and automatic rerouting via Corridor C3.
- **REPLAY**: Reads real float32 `[150, 200]` `.npy` fixtures from `live/public/fixtures/default/` (generated via `npm run generate:fixtures`).
- **LIVE**: Polls `VITE_LIVE_API_BASE_URL` (default `http://localhost:8000`, documented in `CONTRACT.md`) with optional WebSocket push (`VITE_LIVE_WS_URL`).

### Tests & Build
```bash
cd live
npm test
npm run build
```

## Reused Simulator Modules (`@sim` → `../frontend/src`)
- `@sim/types/festival` (`FestivalLayout`, `Stage`, `Fence`, `Gate`, `Vec2`)
- `@sim/utils/geometry` (`pointInPolygon`, `distToSegment`, `stagePolygon`, `getLandPolys`)
- `@sim/components/TidewatchLogo`
- `@sim/components/CadControls` (`CadSlider`)
- `@sim/index.css` (exact Tailwind v4 + `#1e1e1e` CAD theme & monochrome range slider styling)

No existing simulator source files were copied/forked or modified. Proposed simulator-side navigation hooks are documented in `PROPOSED_HOOKS.md`.
