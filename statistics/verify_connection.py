"""End-to-end verification script for Hackstage: Master Tracker."""

from __future__ import annotations

import sys
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.main import app


def main() -> int:
    client = TestClient(app)

    checks = []

    # 1. Health check
    r = client.get("/api/health")
    assert r.status_code == 200, f"Health failed: {r.text}"
    health = r.json()
    assert health["status"] == "ok"
    checks.append(f"GET /api/health -> OK (vision={health['vision_mode']}, llm={health['llm_mode']})")

    # 2. Venue layout
    r = client.get("/api/venue/2026")
    assert r.status_code == 200
    layout = r.json()
    assert layout["cell_size_m"] == 2.0
    checks.append(f"GET /api/venue/2026 -> OK ({len(layout['assets'])} assets, 2.0m grid)")

    # 3. Safety validation
    r = client.post("/api/safety/validate", json=layout)
    assert r.status_code == 200
    safety = r.json()
    assert safety["passed"] is True, f"Safety audit failed: {safety}"
    checks.append(f"POST /api/safety/validate -> PASSED (score={safety['score_0_to_100']})")

    # 4. Tick snapshot
    r = client.get("/api/ticks/2026/5")
    assert r.status_code == 200
    snap = r.json()
    assert snap["metrics"]["total_headcount"] > 0
    checks.append(
        f"GET /api/ticks/2026/5 -> OK (headcount={snap['metrics']['total_headcount']}, "
        f"peak={snap['metrics']['peak_density_p_m2']} p/m2)"
    )

    # 5. A* Evacuation route
    r = client.post(
        "/api/route/evacuate",
        json={"year": "2026", "tick": 5, "origin_x": 30, "origin_y": 20},
    )
    assert r.status_code == 200
    route = r.json()
    assert len(route["path"]) > 0
    checks.append(
        f"POST /api/route/evacuate -> OK (to {route['target_exit_name']}, "
        f"{route['distance_m']}m, {route['estimated_time_sec']}s)"
    )

    # 6. Operator CAD Copilot
    r = client.post(
        "/api/copilot/cad",
        json={
            "venue_layout": layout,
            "metrics": snap["metrics"],
            "prompt": "Reduce main stage crowd crush risk",
        },
    )
    assert r.status_code == 200
    copilot = r.json()
    assert len(copilot["actions"]) > 0
    checks.append(f"POST /api/copilot/cad -> OK ({len(copilot['actions'])} CAD actions)")

    # 7. Guest Travel Guide
    r = client.post(
        "/api/guide/guest",
        json={
            "venue_id": "costinesti_nibiru",
            "year": "2026",
            "current_grid_x": 30,
            "current_grid_y": 35,
            "query": "Where is the nearest bar?",
            "mood": "hype",
        },
    )
    assert r.status_code == 200
    guide = r.json()
    assert guide["suggested_route"] is not None
    checks.append(f"POST /api/guide/guest -> OK (dest={guide['recommended_destination']})")

    # 8. Schemas JSON exists
    assert (ROOT / "contracts" / "schemas.json").exists()
    checks.append("contracts/schemas.json -> PRESENT")

    print("\n=== HACKSTAGE VERIFICATION PASSED ===")
    for line in checks:
        print(f"  [PASS] {line}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
