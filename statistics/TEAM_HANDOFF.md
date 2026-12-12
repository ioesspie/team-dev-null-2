# Hackstage: Master Tracker — Team Handoff & Integration Guide

## Architecture Overview
- **Middleware & API (`localhost:8000`):** FastAPI + `bridge_stats` statistical engine, A* density-penalized router, pre-sim CAD safety validator, and model-agnostic Kaggle adapters.
- **Spatial Standard:** Every coordinate across Teammate A (Three.js 3D CAD), Teammate B (Kaggle Vision/LLM), and this backend uses a **2.0 m × 2.0 m** grid (`cell_size_m = 2.0`, default `60 × 45` cells = `120 m × 90 m`).
- **Contracts:** All request/response payloads are defined in `contracts/schemas.py` and exported to `contracts/schemas.json`.

## Quick Start
```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
pip install -r requirements.txt
python mock_cache/seed_demo.py
uvicorn backend.main:app --reload --port 8000
```

## Key Endpoints for Teammate A (Frontend `/frontend` React + Vite + Three.js)
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service health, active Vision/LLM modes, loaded years |
| `GET` | `/api/venue/{year}` | Fetch `VenueLayout` (`2025`, `2026`, `2027`) |
| `POST` | `/api/venue/{year}` | Save edited 3D CAD `VenueLayout` |
| `POST` | `/api/safety/validate` | Run pre-simulation CAD safety audit (`SafetyValidationReport`) |
| `GET` | `/api/ticks/{year}` | List available cached ticks (`0..9`) |
| `GET` | `/api/ticks/{year}/{tick}` | Fetch `TickSnapshot` (layout + density_grid + metrics) |
| `POST` | `/api/vision/infer` | Run Vision Adapter on uploaded image or synthetic/snapshot tick |
| `POST` | `/api/route/evacuate` | Compute density-penalized A* evacuation route |
| `POST` | `/api/copilot/cad` | Operator CAD Copilot (spatial analysis + structured CAD actions) |
| `POST` | `/api/guide/guest` | Guest Performative Travel Guide (crowd-aware directions + vibe) |

## Safety Thresholds (Fruin / Still Crowd Density Standard)
- `GREEN`: `< 2.0` people/m²
- `YELLOW`: `2.0 – 3.49` people/m²
- `ORANGE`: `3.5 – 4.49` people/m²
- `RED`: `4.5 – 5.99` people/m²
- `CRITICAL`: `>= 6.0` people/m²
