# Tidewatch — Spatial Crowd Intelligence Dashboard

Tidewatch is a festival command, safety operations, and commercial analytics web application designed for **Beach, Please! (Costinești · Nibiru)**. It combines real-time crowd density heatmaps, crowd-avoiding A\* ambulance routing, dynamic ad-space valuation, aerial ML validation, and a persistent embedded Rust CAD & crowd physics simulator into a single continuous vertically scrollable workspace.

---

## Navigation & Global Controls

- **Sticky TopBar (`44px`)**: Remains pinned at the top of the viewport with:
  - **Segmented Section Navigation** (`Home`, `Live Ops`, `Business & Ads`, `Model Proof`, `Simulator`) with smooth-scroll jumping and automatic `IntersectionObserver` scroll-spy highlighting.
  - **Live Telemetry KPIs**: Estimated total venue attendance, peak crowd density (`ppl/m²`, color-coded by safety risk), and active alert count (clicking jumps straight to Live Ops).
  - **Festival Simulation Clock**: Tracks the evening arc (`20:00 → 23:30`).
  - **Data Mode Switcher**: Cycles cleanly between:
    - `MOCK` — Offline synthetic crowd physics & A\* routing engine (zero backend required).
    - `REPLAY` — Recorded festival dataset playback.
    - `LIVE` — Connected to the FastAPI backend for real-time density, alerts, and routing.
- **Scroll Progress & Motion**: A glowing teal-to-coral progress beam tracks scroll position under the navbar, while each interactive workspace enters with GPU-accelerated 3D scroll choreography (automatically disabled if `prefers-reduced-motion` is enabled).

---

## Page Sections

### 1. Home (`#home`)
The landing overview introduces the platform and summarizes live venue status at a glance:
- **Hero & Quick Actions**: Direct smooth-scroll CTAs to launch **Live Ops**, open the **Venue Simulator**, or explore **Ad Pricing**.
- **Active Venue Snapshot Card**: Displays the active venue badge (`Beach Please 2027 · Costinești · Nibiru`), current telemetry mode, festival clock, attendance, peak density, active alerts, metric grid specs (`200 × 150 cells @ 2m`, `400m × 300m` footprint), and emergency gate/corridor counts.
- **3-Pillar Navigation Strip**: Quick-jump cards highlighting *Safety & Ambulance Routing*, *Real-Time Rust Physics Simulator*, and *Dynamic Ad-Space Pricing*.

---

### 2. Live Ops (`#live-ops`)
The primary operational command center for monitoring crowd safety and dispatching emergency medical teams across the **Beach, Please! Costinești · Nibiru** festival grounds.

#### Interactive Spatial Viewport (HTML5 Canvas + SVG)
- **Festival Map Layout**: Mapped onto a `400m × 300m` (`200 × 150` cells @ `2m/cell`) metric grid featuring:
  - **Stages**: *Beach, Please! Stage (A)*, *Essence Stage (B)*, *Nibiru Arena (C)*, *The Fool Stand-Up Comedy (D)*, *Stage E · hyPe Area*, and *Stage F Plaza*.
  - **Plazas & Amenities**: *Eclipse & Domes Plaza (Q/T)*, *Central Spine & Strip (J)*, *West VIP Zone*, *The Bus (S) & West Lawn*, *North Food & Drinks Promenade (R)*, *LIDL Zone (East)*, *NW Entrance & Fast Lane*, and *SE Gate · Henri Coandă*.
  - **Emergency Infrastructure**: 3 ambulance entry gates (*NW Fast Lane Gate*, *Emil Costinescu St Gate*, *SE Gate · Henri Coandă*), 2 medical posts (*Main First Aid `+`* and *Eclipse Plaza Med Post*), and 3 dedicated emergency corridors (`C1`, `C2`, `C3`).
- **Live Density Heatmap & Safety Thresholds**: Renders continuous crowd density in `ppl/m²` with semantic risk coloring up to the **crush-risk threshold (`≥ 5.0 ppl/m²` impassable)**.
- **Layer Toggles (Left Tool Rail)**: Toggle *Density Heatmap*, *Zone Polygons*, *Emergency Corridors*, *Directional Flow Arrows*, and *Density Grid* overlays, plus zoom/fit controls.
- **Scroll-Safe Controls**: Drag to pan, hold `⌘ / Ctrl + scroll` (or pinch) to zoom the map so normal vertical scrolling passes smoothly down the page.

#### Emergency Incident Placement & Crowd-Avoiding A\* Routing
- **Medic Tool (`I`)**: Activate the Medic tool and click anywhere walkable on the map to place a medical incident beacon.
- **Dynamic A\* Ambulance Routing**: Automatically computes the fastest crowd-avoiding route from the optimal emergency entry gate to the incident, avoiding physical stage barriers and impassable crush zones (`≥ 5.0 ppl/m²`).
- **Alternative Routes & Rerouting**: Compare primary vs. alternative entry routes in the right inspector panel. When the timeline reaches the `21:35` headliner bottleneck on **Central Spine (J) / Corridor C2**, the route dynamically recalculates around the congestion via **Corridor C3 (Emil Costinescu St)**.

#### Timeline Scrubber & Operations Inspector
- **NLE Timeline Scrubber**: Scrub across the full `20:00 → 23:30` evening with a live attendance/peak-density sparkline, play/pause (`Space`), playback speed (`0.5×`, `1×`, `2×`), and a `+5 min` quick-jump button to demo congestion escalation and rerouting.
- **Collapsible Inspector Panel (Right)**:
  - **Active Safety Alerts**: Real-time `crush_risk`, `bottleneck`, and 10-minute `corridor_blocked` forecast alerts with click-to-focus camera panning and actionable steward recommendations.
  - **Zone Telemetry**: Live headcount, effective `ppl/m²`, risk level, inflow/outflow rates, and 10-minute density forecasts for every zone.
  - **Active Dispatch Card**: Displays ETA, route distance, peak density along path, and alternative gate routes.

#### Keyboard Shortcuts
| Key | Action |
| --- | --- |
| `V` | Select / Inspect tool |
| `I` | Medic incident placement tool |
| `Esc` | Return to Select tool |
| `Space` | Play / Pause timeline |
| `0` | Fit venue map to screen |
| `+` / `-` | Zoom in / out |

---

### 3. Business & Ads (`#business-ads`)
A commercial valuation workspace that turns crowd foot-traffic telemetry into transparent sponsorship and LED ad-space pricing across every festival zone.

#### Time Window Filtering
- **Preset Windows**: Switch between *Full Evening (20:00–23:30)*, *Warm-up (20:00–21:00)*, *Headliner Peak (21:15–22:15)*, and *Late Coast (22:15–23:30)*.
- **Custom Range**: Fine-tune exact `FROM` and `TO` festival timestamps to value specific set windows or sponsor activations.

#### Split Workspace (Same Frame Height as Live Ops)
- **Left — Spatial Ad Value Map**: Interactive venue map shaded by relative commercial value across all zones, with zoom/fit controls and synchronized zone selection.
- **Right — Scrollable Commercial Analytics Panel**:
  - **Methodology Separation Banner**: Explicitly distinguishes *measured/simulated crowd activity* (person-minutes & traffic share) from *modeled indicative sponsorship valuations* (price index & EUR estimates).
  - **KPI Strip**: Total person-minutes, estimated ad inventory (`EUR`), and top-performing zone price index (`×`).
  - **Interactive Charts (Recharts)**:
    - *Estimated Price Index by Zone (`×`)* bar chart (highlights the currently selected zone).
    - *Venue Foot-Traffic Wave* area chart tracking attendance across the selected time window.
  - **Sortable Zone Valuation Table**: Sort by `Person-Min`, `Share`, `Index`, or `Est. EUR`. Clicking any zone row highlights it and smoothly focuses the spatial map on that zone.

---

### 4. Model Proof (`#model-proof`)
A validation showcase demonstrating how aerial crowd-counting ML outputs map into the dashboard's density pipeline:
- **Sample Switcher (`Sample A / B / C`)**: Compares nadir aerial festival imagery against predicted crowd density heatmaps using the exact same `ppl/m²` safety color ramp as Live Ops.
- **Accuracy Metrics**: Displays Ground Truth headcount, Predicted Count, relative Count Error `%`, `MAE`, and `RMSE`, alongside a cross-sample comparison bar chart.
- **ML Handoff Contract**: Documents the schema for plugging in real DLR-ACD aerial imagery and FastAPI `/validation` outputs without UI rework.

---

### 5. Simulator (`#simulator`)
Embeds the separate **Rust 2D CAD & Agent-Based Crowd Physics Simulator** inside a persistently mounted full-viewport frame:
- **Persistent State**: The iframe remains mounted in the DOM so scrolling through other sections never resets an active simulation.
- **Scroll-Safe Click-to-Interact**: By default, wheel scrolling passes through the frame to scroll the main page. Click inside the simulator (or **Interact** in the toolbar) to control the CAD/simulation canvas; click outside or press `Esc` to release back to page scrolling.
- **Connection Status & Fallback**: Probes `VITE_SIMULATOR_URL` and provides live status (*Mounted & Alive* / *Offline*), a **Reload Simulator** button, **Open in New Tab**, and local quick-start guidance if the simulator server is not running.

---

## Local Development

```bash
cd dashboard
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

### Environment Variables (`.env`)
Copy `.env.example` to `.env` to configure data sources:
- `VITE_DATA_MODE` — `mock` (default), `replay`, or `live`
- `VITE_API_BASE_URL` — FastAPI backend URL for `live` mode
- `VITE_SIMULATOR_URL` — URL of the embedded Rust CAD & Crowd Simulator frontend
