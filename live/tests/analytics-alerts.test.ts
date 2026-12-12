import { describe, expect, it } from 'vitest';
import {
  buildZoneCellIndices,
  computeAdValueAnalytics,
  computeZoneTelemetry,
  evaluateAlerts,
  type ZoneHistorySample,
} from '../src/alerts/analytics';
import { BOTTLENECK_TICK, classifyRisk } from '../src/constants';
import { BEACH_PLEASE_VENUE, buildCameraCoverageMask } from '../src/data/venue';
import { MockSource } from '../src/sources/MockSource';

describe('Zone Analytics, Forecasting & Crowd Safety Alerts', () => {
  const coverageMask = buildCameraCoverageMask(BEACH_PLEASE_VENUE);
  const zoneIndices = buildZoneCellIndices(BEACH_PLEASE_VENUE);

  it('classifies risk thresholds accurately', () => {
    expect(classifyRisk(0.5)).toBe('low');
    expect(classifyRisk(1.99)).toBe('low');
    expect(classifyRisk(2.0)).toBe('moderate');
    expect(classifyRisk(3.49)).toBe('moderate');
    expect(classifyRisk(3.5)).toBe('high');
    expect(classifyRisk(4.99)).toBe('high');
    expect(classifyRisk(5.0)).toBe('critical');
    expect(classifyRisk(6.2)).toBe('critical');
  });

  it('computes zone headcount, effective density, inflow/outflow, and 10m forecast', async () => {
    const mock = new MockSource(BEACH_PLEASE_VENUE);
    await mock.init();

    const history = new Map<string, ZoneHistorySample[]>();
    let latestTel = [] as ReturnType<typeof computeZoneTelemetry>;

    for (const t of [15, 16, 17, 18]) {
      const tick = await mock.getTick(t);
      latestTel = computeZoneTelemetry(tick.grid, coverageMask, zoneIndices, history);
      for (const z of latestTel) {
        const arr = history.get(z.zoneId) ?? [];
        arr.push({
          tick: t,
          headcount: z.headcount,
          effectiveDensity: z.effectiveDensity,
          peakDensity: z.peakDensity,
        });
        history.set(z.zoneId, arr.slice(-4));
      }
    }

    const spine = latestTel.find((z) => z.zoneId === 'zone-central-spine')!;
    expect(spine).toBeDefined();
    expect(spine.headcount).toBeGreaterThan(500);
    expect(spine.coveredAreaM2).toBeGreaterThan(0);
    expect(spine.effectiveDensity).toBeGreaterThan(1.0);
    expect(spine.inflowPerMin).toBeGreaterThan(spine.outflowPerMin);
    expect(spine.forecast10mDensity).toBeGreaterThan(spine.peakDensity);

    // Ahead of 21:35 (at tick 18 = 21:30), corridor_blocked or bottleneck should trigger
    const preAlerts = evaluateAlerts(latestTel, BEACH_PLEASE_VENUE, '21:30');
    const spinePreAlerts = preAlerts.filter((a) => a.zoneId === 'zone-central-spine');
    expect(spinePreAlerts.some((a) => a.type === 'corridor_blocked' || a.type === 'bottleneck')).toBe(
      true,
    );

    // At 21:35 (tick 19), crush_risk alert triggers on Central Spine with no duplicate keys
    const tick19 = await mock.getTick(BOTTLENECK_TICK);
    const tel19 = computeZoneTelemetry(tick19.grid, coverageMask, zoneIndices, history);
    const alerts19 = evaluateAlerts(tel19, BEACH_PLEASE_VENUE, '21:35');

    const crushAlert = alerts19.find(
      (a) => a.zoneId === 'zone-central-spine' && a.type === 'crush_risk',
    );
    expect(crushAlert).toBeDefined();
    expect(crushAlert!.severity).toBe('critical');
    expect(crushAlert!.currentDensity).toBeGreaterThanOrEqual(5.0);

    // Verify no duplicate (type, zoneId) alerts
    const ids = alerts19.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('computes Ad-Value person-minutes and relative index', async () => {
    const mock = new MockSource(BEACH_PLEASE_VENUE);
    await mock.init();
    const grids = [];
    for (let t = 12; t <= 20; t++) {
      grids.push((await mock.getTick(t)).grid);
    }
    const rows = computeAdValueAnalytics(grids, coverageMask, zoneIndices);
    expect(rows.length).toBe(BEACH_PLEASE_VENUE.zones.length);
    expect(rows[0].personMinutes).toBeGreaterThan(0);
    expect(rows[0].relativeAdIndex).toBeGreaterThan(0);
    const totalShare = rows.reduce((acc, r) => acc + r.trafficSharePct, 0);
    expect(totalShare).toBeGreaterThan(98);
    expect(totalShare).toBeLessThan(102);
  });
});
