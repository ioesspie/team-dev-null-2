import { describe, expect, it } from 'vitest';
import {
  BOTTLENECK_TICK,
  CELL_AREA_M2,
  GRID_CELLS,
  GRID_W,
  IMPASSABLE_DENSITY_PPL_M2,
} from '../src/constants';
import { BEACH_PLEASE_VENUE } from '../src/data/venue';
import {
  computeAllGateRoutes,
  createDispatchPlan,
  findCrowdAwareRoute,
  updateDispatchForNewTick,
} from '../src/routing/astar';
import { buildLiveNavGrid } from '../src/routing/navGrid';
import { MockSource } from '../src/sources/MockSource';

describe('Crowd-Aware A* Emergency Routing', () => {
  const nav = buildLiveNavGrid(BEACH_PLEASE_VENUE);

  it('finds a valid path avoiding physical barriers', () => {
    const emptyGrid = new Float32Array(GRID_CELLS);
    const gate = BEACH_PLEASE_VENUE.ambulanceGates[0];
    const incident = { x: 98, y: 106 };

    const route = findCrowdAwareRoute(gate.cell, incident, nav, emptyGrid, gate);
    expect(route.reachable).toBe(true);
    expect(route.path.length).toBeGreaterThan(10);
    expect(route.distanceM).toBeGreaterThan(0);
    expect(route.etaSec).toBeGreaterThan(0);

    // Every single cell on the path must be physically walkable
    for (const pt of route.path) {
      expect(nav.blocked[pt.y * GRID_W + pt.x]).toBe(0);
    }
  });

  it('treats red density cells (>= 5.0 ppl/m²) as strictly impassable', () => {
    const grid = new Float32Array(GRID_CELLS);
    // Create a red wall completely across Corridor C2 between the two fences (x=82..114, y=68..76)
    for (let y = 68; y <= 76; y++) {
      for (let x = 82; x <= 114; x++) {
        grid[y * GRID_W + x] = 5.5 * CELL_AREA_M2;
      }
    }

    const gate = BEACH_PLEASE_VENUE.ambulanceGates[0];
    const incident = { x: 98, y: 104 };
    const route = findCrowdAwareRoute(gate.cell, incident, nav, grid, gate);
    expect(route.reachable).toBe(true);

    // No intermediate cell along the path may have density >= 5.0 ppl/m²
    for (let i = 0; i < route.path.length - 1; i++) {
      const pt = route.path[i];
      const d = grid[pt.y * GRID_W + pt.x] / CELL_AREA_M2;
      expect(d).toBeLessThan(IMPASSABLE_DENSITY_PPL_M2);
    }
  });

  it('increases route cost when crowd density increases', () => {
    const lowGrid = new Float32Array(GRID_CELLS);
    const medGrid = new Float32Array(GRID_CELLS);
    lowGrid.fill(0.5 * CELL_AREA_M2);
    medGrid.fill(3.2 * CELL_AREA_M2);

    const gate = BEACH_PLEASE_VENUE.ambulanceGates[0];
    const incident = { x: 98, y: 98 };
    const rLow = findCrowdAwareRoute(gate.cell, incident, nav, lowGrid, gate);
    const rMed = findCrowdAwareRoute(gate.cell, incident, nav, medGrid, gate);

    expect(rLow.reachable).toBe(true);
    expect(rMed.reachable).toBe(true);
    expect(rMed.totalCost).toBeGreaterThan(rLow.totalCost * 2);
    expect(rMed.etaSec).toBeGreaterThan(rLow.etaSec);
  });

  it('computes routes from all 3 ambulance gates and ranks primary vs alternatives', () => {
    const grid = new Float32Array(GRID_CELLS);
    const routes = computeAllGateRoutes({ x: 98, y: 98 }, BEACH_PLEASE_VENUE, nav, grid);
    expect(routes.length).toBe(3);
    expect(routes.every((r) => r.reachable)).toBe(true);
    expect(routes[0].totalCost).toBeLessThanOrEqual(routes[1].totalCost + 50);
  });

  it('executes deterministic 21:35 C2 -> C3 automatic rerouting scenario', async () => {
    const mock = new MockSource(BEACH_PLEASE_VENUE);
    await mock.init();

    // Incident at south edge of Central Spine (J) / Eclipse Plaza north approach
    const incident = {
      id: 'inc-demo',
      cell: { x: 96, y: 98 },
      label: 'Central Spine South (J)',
      placedAtTime: '21:00',
      placedAtTick: 12,
    };

    // At 21:00 (tick 12), Central Spine (J) / Corridor C2 is clear -> NW Fast Lane Gate via C2 wins
    const tickEarly = await mock.getTick(12);
    const initialPlan = createDispatchPlan(incident, BEACH_PLEASE_VENUE, nav, tickEarly.grid);
    expect(initialPlan.primary).not.toBeNull();
    expect(initialPlan.primary!.corridorHint).toBe('C2');
    expect(initialPlan.primary!.gateId).toBe('gate-nw-fast-lane');
    expect(initialPlan.alternatives.length).toBeGreaterThanOrEqual(1);

    // Advance to 21:35 (BOTTLENECK_TICK = 19) -> C2 hits >= 5.0 ppl/m² -> auto-reroutes via C3
    const tickBottleneck = await mock.getTick(BOTTLENECK_TICK);
    const updatedPlan = updateDispatchForNewTick(
      initialPlan,
      BEACH_PLEASE_VENUE,
      nav,
      tickBottleneck.grid,
      BOTTLENECK_TICK,
      tickBottleneck.festivalTime,
    );

    expect(updatedPlan.primary).not.toBeNull();
    expect(updatedPlan.primary!.corridorHint).toBe('C3');
    expect(updatedPlan.lastReroute).not.toBeNull();
    expect(updatedPlan.lastReroute!.previousCorridor).toBe('C2');
    expect(updatedPlan.lastReroute!.newCorridor).toBe('C3');
    expect(updatedPlan.lastReroute!.reason.length).toBeGreaterThan(10);
    // Replacement route must not cross any red cell
    expect(updatedPlan.primary!.peakDensity).toBeLessThan(IMPASSABLE_DENSITY_PPL_M2);
  });
});
