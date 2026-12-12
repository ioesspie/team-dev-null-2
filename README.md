# HACKSTAGE — 2D Festival Builder & Crowd Simulator

A fast, intuitive **2D architectural festival schematic editor** paired with a **Rust-powered real-time crowd simulator**. Design a festival layout (stages, fences, guards, entrances/exits, and advertised spots), run the simulation, detect **crowd crush & injury hotspots**, and test how **guards** and **advertised spots** divert attendees to free up congested space.

---

## Core Features

- **2D Architectural Blueprint Editor:** Metric grid (`120m × 80m`), snap-to-grid, pan/zoom, draw fence polylines, place multiple stage types (`Main`, `Second`, `Tent`), entrances/exits, guards, and advertised spots. Local JSON save/load + built-in demo presets.
- **Crush & Injury Detection:** Real-time crowd density grid (`ppl/m²`) tracking high-pressure bottlenecks (`> 4.5–5.0 ppl/m²`). Sustained crush stress triggers injury incidents with map markers and live safety metrics.
- **Per-Person Personalities (Easygoing → Difficult):** Every attendee has individual traits affecting:
  - **Walking speed & pushing aggression** (difficult attendees rush and push harder into tight gaps, raising injury risk; easygoing attendees yield).
  - **Guard compliance** (easygoing attendees reliably obey throttle/redirect guards; difficult attendees resist).
  - **Advertised spot receptiveness** (easygoing attendees readily divert to ad spots; difficult attendees require stronger pull).
- **Guards & Advertised Spots:**
  - **Guards:** `Throttle` inflows at choke points or `Redirect` crowds toward open paths.
  - **Advertised Spots:** Configurable attraction zones (sponsors, merch, food, side attractions) that pull crowds away from bottlenecks to free up space—toggleable live during simulation.
- **MCP (Model Context Protocol) Support:** Built-in MCP server exposed by the Rust backend so AI assistants can inspect the festival schematic, read injury/density hotspots, run simulations, and automatically place or tune guards, fences, and advertised spots to optimize crowd safety.

---

## Tech Stack

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Backend & Sim Engine** | **Rust** (`axum`, `tokio`, `serde`, `rand`) | Zero-GC real-time 2D physics, flow-field pathfinding, spatial hashing, and injury/density math |
| **Frontend UI** | **React + TypeScript + Vite** | Fast dev loop, shared types, simple CAD-style layout |
| **Styling & Icons** | **Tailwind CSS + `lucide-react`** | Clean architectural toolbar, inspector, and telemetry dashboard |
| **2D Renderer** | **HTML5 Canvas 2D** | Crisp blueprint grid + 60 FPS rendering of thousands of agents & density heatmaps (outside React) |
| **State Management** | **Zustand** | Lightweight editor state, tool selection, undo/redo, JSON save/load |
| **Communication** | **WebSockets** (Binary + JSON) | Compact binary agent frames (30 Hz) + JSON control commands & KPI telemetry (5 Hz) |
| **AI / Automation** | **MCP Server** (Rust JSON-RPC / `rmcp`, HTTP SSE & stdio) | Lets external AI agents read layouts/telemetry and optimize guard & ad-spot placement |

---

## System Architecture

```mermaid
flowchart LR
    subgraph Frontend["Frontend (React + TS + HTML5 Canvas)"]
        UI["Blueprint Editor & Controls\n(Zustand Store)"]
        Canvas["2D Canvas Renderer\n(Schematic + Agents + Heatmap)"]
        WSClient["WebSocket Client"]
        UI --> Canvas
        UI --> WSClient
        WSClient --> Canvas
    end

    subgraph Backend["Backend (Rust + Axum + Tokio)"]
        WSServer["WebSocket Handler\n(/ws/sim)"]
        MCPServer["MCP Server\n(/mcp & stdio)"]
        FlowField["Flow-Field Pathfinding\n(BFS Grid)"]
        SimEngine["Crowd Physics Engine\n(Personalities + Social Force + Spatial Hash)"]
        Safety["Density & Injury Detector\n(ppl/m² + Crush Stress)"]
        WSServer --> FlowField
        MCPServer --> FlowField
        MCPServer --> Safety
        FlowField --> SimEngine
        SimEngine --> Safety
        Safety --> WSServer
    end

    WSClient <-->|"JSON commands / Binary frames (30Hz)"| WSServer
    AIAgent["External AI / MCP Client"] <-->|"MCP Tools & Resources"| MCPServer
```

---

## Planned Project Structure

```text
HACKSTAGE/
├── backend/                     # Rust simulation server (localhost:3001)
│   ├── Cargo.toml
│   └── src/
│       ├── main.rs              # Axum server, CORS, WebSocket & MCP routes
│       ├── model.rs             # FestivalLayout, Stage, Fence, Guard, AdSpot, Gate, Personality
│       ├── ws.rs                # WS session loop, JSON commands, binary frame encoding
│       ├── mcp.rs               # MCP server (tools/resources for layout editing & sim control)
│       └── sim/
│           ├── mod.rs           # Simulation runner & tick lifecycle
│           ├── grid.rs          # Obstacle rasterization (fences, stage bodies)
│           ├── flow_field.rs    # Multi-target BFS flow fields
│           ├── spatial_hash.rs  # O(N) neighbor lookup for crowd repulsion
│           ├── engine.rs        # Agent movement, personalities, guards, ad-spot diversion
│           └── metrics.rs       # Density grid (ppl/m²), crush stress, injury detection
└── frontend/                    # Vite + React + TS app (localhost:5173)
    ├── package.json
    ├── vite.config.ts
    └── src/
        ├── App.tsx              # Main CAD layout
        ├── types/festival.ts    # Shared schema matching backend/src/model.rs
        ├── store/useFestivalStore.ts
        ├── presets/presets.ts   # Demo presets (Bottleneck Demo, Dual Stage, Blank)
        ├── services/simClient.ts
        └── components/
            ├── TopBar.tsx
            ├── ToolPalette.tsx
            ├── BlueprintCanvas.tsx
            ├── InspectorPanel.tsx
            └── TelemetryPanel.tsx
```

---

## Prioritized Roadmap (Trello Backlog)

### P0 — Core MVP (Must Have First)
- [ ] **`[Shared]` Define Festival JSON Schema** — Align `Stage`, `Fence`, `Guard`, `AdSpot`, `Gate`, and `SimConfig` between Rust & TypeScript.
- [ ] **`[Backend]` Scaffold Rust Server (`axum` + WebSocket)** — Set up `/ws/sim` endpoint, CORS, and `LoadLayout` / `Start` / `Pause` / `Reset` commands.
- [ ] **`[Frontend]` Scaffold React + TS + Vite + Tailwind + Zustand** — Top Bar, Left Tool Palette, Center Canvas, Right Inspector/Telemetry panel.
- [ ] **`[Frontend]` 2D Blueprint Canvas** — `120m × 80m` metric grid, snap-to-grid, pan/zoom.
- [ ] **`[Frontend]` Blueprint Placement Tools** — Place/move/delete Stages, draw Fence polylines, place Entrances/Exits.
- [ ] **`[Sim]` Obstacle Grid & Flow-Field Pathfinding** — Rasterize fences/stages on a `1m` grid; BFS flow fields around obstacles.
- [ ] **`[Sim]` Basic Agent Movement & Spatial Hash Repulsion** — Spawn attendees from entrances, follow flow fields, `O(N)` neighbor repulsion.
- [ ] **`[Frontend]` Live Crowd Rendering via WebSocket** — Decode binary frames and render agents at 60 FPS on Canvas 2D.

### P1 — Core Differentiators (Injuries, Personalities, Guards & Ad Spots)
- [ ] **`[Sim]` Crowd Density Grid & Injury / Crush Detection** — `2m × 2m` density grid (`ppl/m²`), crush stress accumulation, `Injured` state & hotspot pins.
- [ ] **`[Sim]` Per-Person Personality System (Easygoing → Difficult)** — Individual speed, pushing aggression, guard compliance, and ad-spot receptiveness.
- [ ] **`[Sim]` Guard Mechanics (`Throttle` & `Redirect`)** — Radius influence scaling with attendee compliance.
- [ ] **`[Sim]` Advertised Spots (Crowd Diversion & Space Relief)** — Attraction zones diverting attendees based on `pull_strength × ad_receptiveness`.
- [ ] **`[Frontend]` Guard & Advertised Spot Tools + Inspector** — Place/edit radius, mode, redirect angle, pull strength, dwell time.
- [ ] **`[Frontend]` Density Heatmap, Injury Pins & Telemetry Dashboard** — Heatmap overlay, red injury markers, and live KPIs (Injured, Peak Density, At-Risk, Ad-Spot Diversions, Safety Score).

### P2 — Demo Polish & Interactive Controls
- [ ] **`[Frontend]` Live Mid-Simulation Toggles** — Toggle Advertised Spots and Stages on/off while simulating.
- [ ] **`[Frontend]` Color Mode & Crowd Temperament Controls** — Switch between *Color by Status* and *Color by Personality*, plus *Calm / Balanced / Rowdy* mix slider.
- [ ] **`[Frontend]` Built-in Presets & Local JSON Save/Load** — *"Main Stage Bottleneck (Demo)"*, *"Dual-Stage Festival"*, *"Blank Blueprint"*, plus Export/Import JSON.
- [ ] **`[Frontend]` Undo / Redo & Keyboard Shortcuts** — `V` Select, `F` Fence, `S` Stage, `G` Guard, `A` Ad Spot, `E` Gate, `Del` Delete, `Ctrl+Z` Undo.
- [ ] **`[Backend]` MCP Server Integration** — Expose MCP tools (`get_layout`, `add_guard`, `add_ad_spot`, `add_fence`, `run_sim_snapshot`, `get_injury_hotspots`) over HTTP/SSE (`/mcp`) and/or stdio so AI agents can analyze & optimize festival layouts.

### P3 — Stretch Goals
- [ ] **`[Sim]` Emergency Evacuation Mode** — Trigger alarm to route everyone to exits and track evacuation time & injuries.
- [ ] **`[Frontend]` Simulation Speed & Timeline Graphs** — `1x / 2x / 4x` speed + density/injury sparklines over time.
- [ ] **`[Backend]` Automated Rust Simulation Tests** — Verify bottleneck injuries occur without mitigation and drop when guards + ad spots are active.

---

## Team — `team-dev-null`

- Jelea Iancu - Victor
- Dumitrescu Darius - Ioan
- Varia Ana - Maria
- Cornea Radu - Andrei
- Cristea Adrian Alexandru
- Matei David - Dumitru

---

## Realism update (spawn points, attraction lines, custom attractions, medic fixes)

- **Spawn Points** (GATES → Spawn Point, hotkey `E`): click to place where people arrive. Set *Arrivals at peak* (people/s) in the inspector. Once any spawn point exists, people arrive only there (split by rate) instead of along the land edges. With no Exit gate, people leave through the spawn points.
- **Attraction capacity & lines**: every fun spot / ad spot has a *Capacity* (people served at once; defaults: Ferris 24, Arcade 12, Food 8, Chill 30, Ad 10). Extra visitors wait in a 2-wide snaking line, only people inside get the fun, impatient people give up, and longer lines make the attraction less wanted (very long lines close). Live labels in SIM show `inside/capacity · in line · ~wait`.
- **Stage crowding**: stages past ~75% of their capacity become less attractive, so people spread to other stages.
- **Custom attractions** (FUN → Custom Attraction, hotkey `X`): design name, type, capacity, ride time, size, fun level, pull and colour in the builder bar, click the map to place, and *Save design* to reuse it later.
- **Medic fixes**: medics now route back to first-aid posts with a full-map flow field (no more getting pinned against fences), can pass VIP fences, pick the nearest *reachable* post, give up on unreachable patients and retry later, and treat on the spot as a last resort instead of freezing.
