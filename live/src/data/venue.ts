import type { FestivalLayout, Vec2 } from '@sim/types/festival';
import { CELL_M, GRID_H, GRID_W, VENUE_HEIGHT_M, VENUE_WIDTH_M } from '../constants';
import type { VenueConfig } from '../types/live';

/**
 * Canonical Beach, Please! (Costinești · Nibiru) venue layout on the fixed
 * 400m × 300m (200 × 150 cells @ 2m/cell) ML density grid.
 *
 * Uses the exact `FestivalLayout` schema from `@sim/types/festival` for CAD
 * stages, barriers (fences), gates, and site boundary, extended with Live Mode
 * monitoring zones, emergency corridors (C1, C2, C3), ambulance gates, medical
 * posts, and drone camera coverage bounding boxes.
 */
export const BEACH_PLEASE_VENUE: VenueConfig = {
  id: 'beach-please-costinesti-2027',
  name: 'Beach, Please! · Costinești · Nibiru',
  subtitle: '400m × 300m · 200 × 150 cells @ 2m',
  gridWidth: GRID_W,
  gridHeight: GRID_H,
  cellSizeM: CELL_M,
  cadLayout: {
    width: VENUE_WIDTH_M,
    height: VENUE_HEIGHT_M,
    site_boundary: [
      { x: 12, y: 12 },
      { x: 388, y: 12 },
      { x: 388, y: 288 },
      { x: 12, y: 288 },
    ],
    lands: [
      {
        id: 'land-nibiru',
        name: 'Costinești · Nibiru Grounds',
        points: [
          { x: 12, y: 12 },
          { x: 388, y: 12 },
          { x: 388, y: 288 },
          { x: 12, y: 288 },
        ],
      },
    ],
    // Stage coordinates are in meters (Y-down, matching ML grid * CELL_M)
    stages: [
      {
        id: 'stage-a',
        name: 'Beach, Please! Stage (A)',
        kind: 'main',
        x: 160,
        y: 22,
        width: 56,
        height: 22,
        shape: 'rect',
        capacity: 22000,
        popularity: 1.0,
        active: true,
      },
      {
        id: 'stage-b',
        name: 'Essence Stage (B)',
        kind: 'second',
        x: 326,
        y: 44,
        width: 34,
        height: 22,
        shape: 'rounded',
        capacity: 9500,
        popularity: 0.72,
        active: true,
      },
      {
        id: 'stage-c',
        name: 'Nibiru Arena (C)',
        kind: 'second',
        x: 24,
        y: 122,
        width: 28,
        height: 44,
        shape: 'octagon',
        capacity: 8500,
        popularity: 0.68,
        active: true,
      },
      {
        id: 'stage-d',
        name: 'The Fool Stand-Up (D)',
        kind: 'tent',
        x: 28,
        y: 218,
        width: 28,
        height: 24,
        shape: 'rounded',
        capacity: 3200,
        popularity: 0.35,
        active: true,
      },
      {
        id: 'stage-e',
        name: 'Stage E · hyPe Area',
        kind: 'tent',
        x: 334,
        y: 174,
        width: 32,
        height: 24,
        shape: 'arc',
        capacity: 4800,
        popularity: 0.45,
        active: true,
      },
      {
        id: 'stage-f',
        name: 'Stage F Plaza',
        kind: 'vip',
        x: 170,
        y: 256,
        width: 44,
        height: 20,
        shape: 'rect',
        capacity: 5200,
        popularity: 0.48,
        active: true,
      },
    ],
    // Physical crowd-control barriers (in meters) creating realistic channelized spines
    // while leaving Corridor C1 (north), Corridor C2 (central spine), and Corridor C3 (east/south) open.
    fences: [
      {
        id: 'fence-c2-west',
        points: [
          { x: 168, y: 112 },
          { x: 168, y: 186 },
        ],
      },
      {
        id: 'fence-c2-east',
        points: [
          { x: 224, y: 112 },
          { x: 224, y: 186 },
        ],
      },
      {
        id: 'fence-vip-divider',
        vip: true,
        points: [
          { x: 96, y: 84 },
          { x: 96, y: 168 },
          { x: 126, y: 168 },
        ],
      },
      {
        id: 'fence-east-baffle',
        points: [
          { x: 292, y: 102 },
          { x: 292, y: 146 },
        ],
      },
      {
        id: 'fence-south-baffle',
        points: [
          { x: 104, y: 234 },
          { x: 150, y: 234 },
        ],
      },
    ],
    guards: [],
    ad_spots: [
      {
        id: 'ad-north-promenade',
        name: 'North Food & Drinks LED',
        x: 266,
        y: 52,
        radius: 18,
        pull_strength: 0.6,
        dwell_seconds: 10,
        active: true,
      },
      {
        id: 'ad-lidl-east',
        name: 'LIDL Zone Activation',
        x: 318,
        y: 126,
        radius: 20,
        pull_strength: 0.7,
        dwell_seconds: 12,
        active: true,
      },
    ],
    gates: [
      {
        id: 'gate-nw-fast-lane',
        name: 'NW Fast Lane Gate',
        kind: 'entrance',
        x: 20,
        y: 36,
        width: 14,
        spawn_rate: 60,
      },
      {
        id: 'gate-emil-costinescu',
        name: 'Emil Costinescu St Gate',
        kind: 'entrance',
        x: 382,
        y: 152,
        width: 14,
        spawn_rate: 45,
      },
      {
        id: 'gate-se-henri-coanda',
        name: 'SE Gate – Henri Coandă',
        kind: 'exit',
        x: 374,
        y: 274,
        width: 16,
        spawn_rate: 0,
      },
    ],
    config: {
      target_crowd_size: 48000,
      difficult_ratio: 0.3,
      injury_density_threshold: 5.0,
      injury_exposure_seconds: 2.5,
      speed_multiplier: 1.0,
    },
  },
  // Zones in grid cell coordinates (0..200 x 0..150)
  zones: [
    {
      id: 'zone-stage-a',
      name: 'Beach, Please! Stage Bowl (A)',
      shortName: 'Stage A',
      kind: 'stage_bowl',
      polygon: [
        { x: 64, y: 22 },
        { x: 128, y: 22 },
        { x: 128, y: 56 },
        { x: 64, y: 56 },
      ],
      labelPos: { x: 96, y: 39 },
      adWeight: 1.85,
    },
    {
      id: 'zone-stage-b',
      name: 'Essence Stage Lawn (B)',
      shortName: 'Stage B',
      kind: 'stage_bowl',
      polygon: [
        { x: 132, y: 20 },
        { x: 184, y: 20 },
        { x: 184, y: 54 },
        { x: 132, y: 54 },
      ],
      labelPos: { x: 156, y: 40 },
      adWeight: 1.3,
    },
    {
      id: 'zone-stage-c',
      name: 'Nibiru Arena (C)',
      shortName: 'Arena C',
      kind: 'stage_bowl',
      polygon: [
        { x: 26, y: 54 },
        { x: 62, y: 54 },
        { x: 62, y: 96 },
        { x: 26, y: 96 },
      ],
      labelPos: { x: 44, y: 75 },
      adWeight: 1.25,
    },
    {
      id: 'zone-west-vip',
      name: 'West VIP Zone',
      shortName: 'West VIP',
      kind: 'vip',
      polygon: [
        { x: 48, y: 36 },
        { x: 80, y: 36 },
        { x: 80, y: 84 },
        { x: 48, y: 84 },
      ],
      labelPos: { x: 64, y: 66 },
      adWeight: 1.6,
    },
    {
      id: 'zone-central-spine',
      name: 'Central Spine & Strip (J)',
      shortName: 'Spine (J)',
      kind: 'corridor',
      polygon: [
        { x: 84, y: 56 },
        { x: 112, y: 56 },
        { x: 112, y: 94 },
        { x: 84, y: 94 },
      ],
      labelPos: { x: 98, y: 75 },
      adWeight: 1.75,
    },
    {
      id: 'zone-north-food',
      name: 'North Food & Drinks Promenade (R)',
      shortName: 'Food (R)',
      kind: 'amenity',
      polygon: [
        { x: 112, y: 14 },
        { x: 156, y: 14 },
        { x: 156, y: 36 },
        { x: 112, y: 36 },
      ],
      labelPos: { x: 134, y: 24 },
      adWeight: 1.4,
    },
    {
      id: 'zone-lidl-east',
      name: 'LIDL Zone (East)',
      shortName: 'LIDL East',
      kind: 'amenity',
      polygon: [
        { x: 148, y: 54 },
        { x: 186, y: 54 },
        { x: 186, y: 82 },
        { x: 148, y: 82 },
      ],
      labelPos: { x: 167, y: 68 },
      adWeight: 1.5,
    },
    {
      id: 'zone-eclipse-plaza',
      name: 'Eclipse & Domes Plaza (Q/T)',
      shortName: 'Eclipse Q/T',
      kind: 'plaza',
      polygon: [
        { x: 74, y: 94 },
        { x: 132, y: 94 },
        { x: 132, y: 126 },
        { x: 74, y: 126 },
      ],
      labelPos: { x: 103, y: 110 },
      adWeight: 1.55,
    },
    {
      id: 'zone-stage-d',
      name: 'The Fool Stand-Up (D) & West Lawn',
      shortName: 'Comedy (D)',
      kind: 'stage_bowl',
      polygon: [
        { x: 24, y: 98 },
        { x: 70, y: 98 },
        { x: 70, y: 132 },
        { x: 24, y: 132 },
      ],
      labelPos: { x: 47, y: 115 },
      adWeight: 0.9,
    },
    {
      id: 'zone-stage-e',
      name: 'Stage E · hyPe Area',
      shortName: 'hyPe (E)',
      kind: 'stage_bowl',
      polygon: [
        { x: 136, y: 84 },
        { x: 184, y: 84 },
        { x: 184, y: 116 },
        { x: 136, y: 116 },
      ],
      labelPos: { x: 158, y: 100 },
      adWeight: 1.15,
    },
    {
      id: 'zone-nw-entrance',
      name: 'NW Entrance & Fast Lane',
      shortName: 'NW Gate',
      kind: 'entrance',
      polygon: [
        { x: 8, y: 10 },
        { x: 56, y: 10 },
        { x: 56, y: 44 },
        { x: 8, y: 44 },
      ],
      labelPos: { x: 32, y: 26 },
      adWeight: 1.2,
    },
    {
      id: 'zone-se-gate',
      name: 'SE Gate · Henri Coandă',
      shortName: 'SE Gate',
      kind: 'entrance',
      polygon: [
        { x: 142, y: 118 },
        { x: 192, y: 118 },
        { x: 192, y: 142 },
        { x: 142, y: 142 },
      ],
      labelPos: { x: 168, y: 130 },
      adWeight: 1.05,
    },
  ],
  corridors: [
    {
      id: 'C1',
      name: 'Corridor C1 · North Fast Lane',
      polyline: [
        { x: 12, y: 18 },
        { x: 58, y: 18 },
        { x: 76, y: 28 },
        { x: 132, y: 28 },
        { x: 170, y: 22 },
      ],
      halfWidthCells: 4,
      zoneId: 'zone-nw-entrance',
    },
    {
      id: 'C2',
      name: 'Corridor C2 · Central Spine (J)',
      polyline: [
        { x: 14, y: 20 },
        { x: 64, y: 46 },
        { x: 98, y: 56 },
        { x: 98, y: 94 },
        { x: 102, y: 112 },
      ],
      halfWidthCells: 6,
      zoneId: 'zone-central-spine',
    },
    {
      id: 'C3',
      name: 'Corridor C3 · Emil Costinescu Bypass',
      polyline: [
        { x: 190, y: 76 },
        { x: 160, y: 78 },
        { x: 144, y: 98 },
        { x: 128, y: 112 },
        { x: 104, y: 112 },
      ],
      halfWidthCells: 5,
      zoneId: 'zone-lidl-east',
    },
  ],
  ambulanceGates: [
    {
      id: 'gate-nw-fast-lane',
      name: 'NW Fast Lane Gate',
      cell: { x: 12, y: 18 },
      preferredCorridor: 'C2',
    },
    {
      id: 'gate-emil-costinescu',
      name: 'Emil Costinescu St Gate',
      cell: { x: 190, y: 76 },
      preferredCorridor: 'C3',
    },
    {
      id: 'gate-se-henri-coanda',
      name: 'SE Gate – Henri Coandă',
      cell: { x: 186, y: 136 },
      preferredCorridor: 'C3',
    },
  ],
  medicalPosts: [
    {
      id: 'med-main',
      name: 'Main First Aid (+)',
      cell: { x: 134, y: 74 },
    },
    {
      id: 'med-eclipse',
      name: 'Eclipse Plaza Med Post',
      cell: { x: 102, y: 116 },
    },
  ],
  // End-exclusive camera bounding boxes in venue grid cells [x0, y0, x1, y1].
  // Note: outer edges (x < 6, x >= 194, y < 8, y >= 144) and SW backstage corner (x < 22, y >= 118)
  // are intentionally outside camera coverage to exercise NO-DATA masking.
  cameras: [
    { id: 'cam-nw-stage-a', name: 'CAM-01 · NW & Main Stage A', bbox: [6, 8, 134, 62] },
    { id: 'cam-ne-stage-b', name: 'CAM-02 · North Food & Stage B', bbox: [124, 8, 194, 86] },
    { id: 'cam-central-j', name: 'CAM-03 · Central Spine (J) & Arena C', bbox: [16, 52, 148, 104] },
    { id: 'cam-south-eclipse', name: 'CAM-04 · Eclipse Plaza & SE Gate', bbox: [22, 96, 194, 144] },
  ],
};

/**
 * Compute boolean camera coverage mask of length GRID_W * GRID_H.
 * True if cell (x, y) is inside at least one camera bbox (end-exclusive: x0 <= x < x1 && y0 <= y < y1).
 */
export function buildCameraCoverageMask(venue: VenueConfig): Uint8Array {
  const mask = new Uint8Array(venue.gridWidth * venue.gridHeight);
  for (const cam of venue.cameras) {
    const [rawX0, rawY0, rawX1, rawY1] = cam.bbox;
    const x0 = Math.max(0, Math.min(venue.gridWidth, Math.floor(rawX0)));
    const y0 = Math.max(0, Math.min(venue.gridHeight, Math.floor(rawY0)));
    const x1 = Math.max(0, Math.min(venue.gridWidth, Math.floor(rawX1)));
    const y1 = Math.max(0, Math.min(venue.gridHeight, Math.floor(rawY1)));
    for (let y = y0; y < y1; y++) {
      const rowOff = y * venue.gridWidth;
      for (let x = x0; x < x1; x++) {
        mask[rowOff + x] = 1;
      }
    }
  }
  return mask;
}

/**
 * Adapt an imported Tidewatch CAD Simulator `FestivalLayout` (which uses Y-up
 * coordinates and arbitrary metric dimensions such as 120m × 80m) onto the
 * fixed 400m × 300m Y-down Live Mode grid while preserving stages, fences, and gates.
 */
export function adaptSimulatorLayoutToVenue(
  simLayout: FestivalLayout,
  name = 'Imported CAD Layout',
): VenueConfig {
  const srcW = Math.max(10, simLayout.width || 120);
  const srcH = Math.max(10, simLayout.height || 80);
  const sx = VENUE_WIDTH_M / srcW;
  const sy = VENUE_HEIGHT_M / srcH;

  const mapPt = (p: Vec2): Vec2 => ({
    x: p.x * sx,
    y: (srcH - p.y) * sy,
  });

  const scaleMin = Math.min(sx, sy);

  const adaptedCad: FestivalLayout = {
    ...simLayout,
    width: VENUE_WIDTH_M,
    height: VENUE_HEIGHT_M,
    site_boundary: (simLayout.site_boundary ?? []).map(mapPt),
    lands: simLayout.lands?.map((l) => ({
      ...l,
      points: l.points.map(mapPt),
    })),
    zones: simLayout.zones?.map((z) => ({
      ...z,
      points: z.points.map(mapPt),
    })),
    roads: simLayout.roads?.map((r) => ({
      ...r,
      points: r.points.map(mapPt),
      width: (r.width || 6) * scaleMin,
      edge_widths: r.edge_widths?.map((ew) => ew * scaleMin),
    })),
    stages: (simLayout.stages ?? []).map((s) => ({
      ...s,
      x: s.x * sx,
      y: (srcH - s.y - s.height) * sy,
      width: s.width * sx,
      height: s.height * sy,
      rotation: s.rotation ? -s.rotation : 0,
      custom_points: s.custom_points?.map((cp) => ({
        x: cp.x * sx,
        y: -cp.y * sy,
      })),
    })),
    fences: (simLayout.fences ?? []).map((f) => ({
      ...f,
      points: f.points.map(mapPt),
    })),
    gates: (simLayout.gates ?? []).map((g) => ({
      ...g,
      x: g.x * sx,
      y: (srcH - g.y) * sy,
      width: (g.width || 6) * scaleMin,
      rotation: g.rotation ? -g.rotation : 0,
    })),
    ad_spots: (simLayout.ad_spots ?? []).map((a) => ({
      ...a,
      x: a.x * sx,
      y: (srcH - a.y) * sy,
      radius: (a.radius || 4) * scaleMin,
      rotation: a.rotation ? -a.rotation : 0,
    })),
    guards: (simLayout.guards ?? []).map((g) => ({
      ...g,
      x: g.x * sx,
      y: (srcH - g.y) * sy,
      radius: (g.radius || 3) * scaleMin,
      patrol_route: g.patrol_route?.map(mapPt),
    })),
  };

  const toGridPts = (pts: Vec2[]): Vec2[] =>
    pts.map((p) => ({ x: p.x / CELL_M, y: p.y / CELL_M }));

  const centroid = (pts: Vec2[]): Vec2 => {
    if (pts.length === 0) return { x: GRID_W * 0.5, y: GRID_H * 0.5 };
    let sxSum = 0;
    let sySum = 0;
    for (const p of pts) {
      sxSum += p.x;
      sySum += p.y;
    }
    return { x: sxSum / pts.length, y: sySum / pts.length };
  };

  const clampM = (v: number, max: number) => Math.max(0, Math.min(max, v));
  const rectPolyM = (x0: number, y0: number, x1: number, y1: number): Vec2[] => {
    const lx = clampM(Math.min(x0, x1), VENUE_WIDTH_M);
    const rx = clampM(Math.max(x0, x1), VENUE_WIDTH_M);
    const ty = clampM(Math.min(y0, y1), VENUE_HEIGHT_M);
    const by = clampM(Math.max(y0, y1), VENUE_HEIGHT_M);
    return toGridPts([
      { x: lx, y: ty },
      { x: rx, y: ty },
      { x: rx, y: by },
      { x: lx, y: by },
    ]);
  };

  const adaptedZones = [
    // 1. Named CAD Zones
    ...(simLayout.zones ?? []).map((z, idx) => {
      const poly = toGridPts(z.points.map(mapPt));
      const fullName = z.name || `Zone ${idx + 1}`;
      return {
        id: z.id || `zone-${idx}`,
        name: fullName,
        shortName: fullName.slice(0, 14),
        kind: 'plaza' as const,
        polygon: poly,
        labelPos: centroid(poly),
        adWeight: 1.15,
      };
    }),
    // 2. Stages (expanded by viewing apron so standing audience around the stage is captured)
    ...adaptedCad.stages.map((st, idx) => {
      const padX = Math.max(10, 10 * sx);
      const padY = Math.max(8, 8 * sy);
      const poly = rectPolyM(
        st.x - padX,
        st.y - padY,
        st.x + st.width + padX,
        st.y + st.height + padY,
      );
      const fullName = st.name || `Stage ${idx + 1}`;
      return {
        id: st.id || `stage-zone-${idx}`,
        name: fullName,
        shortName: fullName.slice(0, 14),
        kind: 'stage_bowl' as const,
        polygon: poly,
        labelPos: centroid(poly),
        adWeight: st.kind === 'main' ? 1.8 : st.kind === 'vip' ? 1.55 : 1.35,
      };
    }),
    // 3. Ad Spots & Attractions (Food, Ferris, Arcade, Chill, Sponsorships)
    ...(adaptedCad.ad_spots ?? []).map((ad, idx) => {
      const r = Math.max(10, Math.min(24, (ad.radius || 6) * 1.4));
      const pts: Vec2[] = [];
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        pts.push({
          x: clampM(ad.x + Math.cos(ang) * r, VENUE_WIDTH_M),
          y: clampM(ad.y + Math.sin(ang) * r, VENUE_HEIGHT_M),
        });
      }
      const poly = toGridPts(pts);
      const fullName = ad.name || `Ad Spot ${idx + 1}`;
      return {
        id: ad.id || `ad-zone-${idx}`,
        name: fullName,
        shortName: fullName.slice(0, 14),
        kind: 'plaza' as const,
        polygon: poly,
        labelPos: { x: ad.x / CELL_M, y: ad.y / CELL_M },
        adWeight: ad.kind === 'ad' ? 1.5 : 1.3,
      };
    }),
    // 4. Gates (Entrances, Exits, VIP Entries, Queues — high-visibility chokepoints)
    ...(adaptedCad.gates ?? []).map((g, idx) => {
      const halfW = Math.max(10, (g.width || 6) * 0.85);
      const halfH = Math.max(9, 6 * sy);
      const poly = rectPolyM(g.x - halfW, g.y - halfH, g.x + halfW, g.y + halfH);
      const fullName = g.name || `Gate ${idx + 1}`;
      return {
        id: g.id || `gate-zone-${idx}`,
        name: fullName,
        shortName: fullName.slice(0, 14),
        kind: 'entrance' as const,
        polygon: poly,
        labelPos: { x: g.x / CELL_M, y: g.y / CELL_M },
        adWeight: g.kind === 'vip_entrance' ? 1.4 : 1.15,
      };
    }),
    // 5. Roads / Promenades (corridor ad inventory along walkways)
    ...(adaptedCad.roads ?? [])
      .filter((r) => r.points && r.points.length >= 2)
      .map((r, idx) => {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const pt of r.points) {
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.y > maxY) maxY = pt.y;
        }
        const pad = Math.max(6, (r.width || 6) * 0.7);
        const poly = rectPolyM(minX - pad, minY - pad, maxX + pad, maxY + pad);
        const fullName = r.name || `Promenade ${idx + 1}`;
        return {
          id: r.id || `road-zone-${idx}`,
          name: fullName,
          shortName: fullName.slice(0, 14),
          kind: 'corridor' as const,
          polygon: poly,
          labelPos: centroid(poly),
          adWeight: 1.2,
        };
      }),
  ];

  // Derive emergency ambulance gates strictly from the Builder's gates (or 2 clean perimeter entries if none)
  const clampCellX = (m: number) => Math.max(2, Math.min(GRID_W - 3, Math.round(m / CELL_M)));
  const clampCellY = (m: number) => Math.max(2, Math.min(GRID_H - 3, Math.round(m / CELL_M)));

  const ambulanceGates = adaptedCad.gates.slice(0, 4).map((g, idx) => ({
    id: g.id || `builder-gate-${idx + 1}`,
    name: g.name || `Gate ${idx + 1}`,
    cell: { x: clampCellX(g.x), y: clampCellY(g.y) },
    preferredCorridor: (['C1', 'C2', 'C3'][idx % 3] as 'C1' | 'C2' | 'C3'),
  }));

  // Derive medical posts strictly from Builder medics (check both role and mode)
  const medicalPosts = adaptedCad.guards
    .filter((g) => {
      const roleStr = String(g.role ?? '').toLowerCase();
      const modeStr = String(g.mode ?? '').toLowerCase();
      return roleStr.includes('medic') || modeStr.includes('medic');
    })
    .map((g, idx) => ({
      id: g.id || `med-${idx + 1}`,
      name: g.name || `First Aid #${idx + 1}`,
      cell: { x: clampCellX(g.x), y: clampCellY(g.y) },
    }));

  return {
    id: `imported-${Date.now()}`,
    name,
    subtitle: `${srcW}m × ${srcH}m Builder Layout`,
    gridWidth: GRID_W,
    gridHeight: GRID_H,
    cellSizeM: CELL_M,
    cadLayout: adaptedCad,
    zones: adaptedZones,
    corridors: [],
    ambulanceGates,
    medicalPosts,
    cameras: [
      { id: 'cam-full-1', name: 'CAM-01 · Full Venue', bbox: [0, 0, GRID_W, GRID_H] },
    ],
  };
}
