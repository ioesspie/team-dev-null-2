import type { Venue, ZoneDefinition } from '../types/contracts';

export const MOCK_VENUE_WIDTH = 200;
export const MOCK_VENUE_HEIGHT = 150;
export const MOCK_CELL_M = 2; // 400m x 300m Costinești · Nibiru festival grounds
export const MOCK_TIMELINE_START_S = 0; // 20:00
export const MOCK_TIMELINE_END_S = 210 * 60; // 23:30 (12,600s)
export const MOCK_TIMELINE_STEP_S = 60; // 1-minute resolution

interface RectObstacle {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Non-walkable physical structures matching the Beach, Please! Costinești · Nibiru Festival Map:
 * stage decks (A, B, C, D, E, F), VIP structure, central vendor islands, and perimeter fences.
 * Kept cleanly inside walkable_mask so A* routing and incident placement respect every barrier.
 */
export const MOCK_OBSTACLES: RectObstacle[] = [
  // Stage A — Beach, Please! Main Stage deck (south-west) + catwalk/runway base
  { x0: 14, y0: 129, x1: 68, y1: 142 },
  { x0: 39, y0: 118, x1: 43, y1: 129 },

  // Stage C — Nibiru Arena deck (south-center)
  { x0: 78, y0: 130, x1: 118, y1: 141 },

  // Stage B — Essence Stage deck (north-east corner, stepped diagonal approximation)
  { x0: 162, y0: 10, x1: 184, y1: 19 },
  { x0: 172, y0: 19, x1: 192, y1: 28 },
  { x0: 180, y0: 28, x1: 195, y1: 35 },

  // Stage F — north-west stage booth
  { x0: 34, y0: 8, x1: 58, y1: 16 },

  // Stage E — hyPe Area stage deck (south-east block)
  { x0: 144, y0: 132, x1: 168, y1: 141 },

  // Central Spine / Sponsor Booth Block (creates realistic chokepoint between Stage A lawn & Eclipse Plaza)
  { x0: 69, y0: 66, x1: 75, y1: 79 },
  { x0: 69, y0: 87, x1: 75, y1: 99 },

  // West VIP deck structure edge & First Aid compound building
  { x0: 8, y0: 76, x1: 13, y1: 106 },
  { x0: 6, y0: 50, x1: 12, y1: 63 },

  // Central Domes / Eclipse Stage FOH hub
  { x0: 106, y0: 66, x1: 113, y1: 73 },

  // North promenade vendor back-of-house strip
  { x0: 74, y0: 8, x1: 138, y1: 14 },
];

function buildWalkableMask(width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  mask.fill(1);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // Outer perimeter fence (with diagonal corner bevels matching Costinești / Henri Coandă / Emil Costinescu St)
      const isPerimeter = x < 4 || x >= width - 4 || y < 5 || y >= height - 5;
      if (isPerimeter) {
        mask[y * width + x] = 0;
        continue;
      }

      // Emil Costinescu Street eastern curve / treeline boundary on far east edge
      if (x > 188 && y > 58 && y < 118) {
        mask[y * width + x] = 0;
      }
    }
  }

  // Stamp structural obstacles
  for (const obs of MOCK_OBSTACLES) {
    for (let y = Math.max(0, obs.y0); y < Math.min(height, obs.y1); y++) {
      for (let x = Math.max(0, obs.x0); x < Math.min(width, obs.x1); x++) {
        mask[y * width + x] = 0;
      }
    }
  }

  // Carve walkable ambulance & fast-lane gate throats at the 3 festival entries
  const gateOpenings: RectObstacle[] = [
    { x0: 4, y0: 6, x1: 22, y1: 20 }, // NW Entrance / Fast Lane
    { x0: 184, y0: 62, x1: 200, y1: 74 }, // Emil Costinescu St Service Gate (East)
    { x0: 174, y0: 128, x1: 196, y1: 149 }, // SE Entrance / Henri Coandă Fast Lane
  ];
  for (const g of gateOpenings) {
    for (let y = Math.max(0, g.y0); y < Math.min(height, g.y1); y++) {
      for (let x = Math.max(0, g.x0); x < Math.min(width, g.x1); x++) {
        mask[y * width + x] = 1;
      }
    }
  }

  return mask;
}

/**
 * Zones faithfully mapped to the Beach, Please! Costinești · Nibiru Festival Map:
 *  - Stage A (Beach, Please! Stage) — bottom-left huge open field
 *  - Stage B (Essence Stage) — top-right angled stage
 *  - Stage C (Nibiru Arena) — bottom-center arena
 *  - Stage D (The Fool Stand-Up Comedy) — south-east of central plaza
 *  - Stage E (hyPe Area) — bottom-right enclosed neon arena
 *  - Stage F — top-left stage enclosure
 *  - Eclipse Music Spot (Q) & Central Domes (T) — center hub
 *  - Central Spine & Sponsor Strip (J) — corridor between Stage A and Eclipse Plaza
 *  - West VIP Zone — west flank of Beach, Please! Stage
 *  - The Bus (S) & West Lawn — north of Stage A
 *  - North Food & Drinks Promenade (R) — top vendor strip
 *  - LIDL Zone — east side below Essence Stage
 *  - NW Entrance / Fast Lane & SE Entrance / Henri Coandă
 */
const ZONES: ZoneDefinition[] = [
  {
    id: 'main-stage',
    name: 'Beach, Please! Stage (A)',
    shortName: 'STAGE A',
    category: 'stage',
    polygon: [
      [25, 76],
      [68, 76],
      [68, 128],
      [25, 128],
    ],
    label_pos: [46, 102],
    area_m2: 8944,
    capacity: 28000,
  },
  {
    id: 'essence-stage',
    name: 'Essence Stage (B)',
    shortName: 'ESSENCE (B)',
    category: 'stage',
    polygon: [
      [142, 16],
      [172, 16],
      [186, 38],
      [148, 48],
    ],
    label_pos: [162, 32],
    area_m2: 4680,
    capacity: 13500,
  },
  {
    id: 'nibiru-arena',
    name: 'Nibiru Arena (C)',
    shortName: 'NIBIRU (C)',
    category: 'stage',
    polygon: [
      [76, 98],
      [120, 98],
      [120, 129],
      [76, 129],
    ],
    label_pos: [98, 114],
    area_m2: 5456,
    capacity: 15000,
  },
  {
    id: 'hype-stage-e',
    name: 'Stage E · hyPe Area',
    shortName: 'STAGE E / HYPE',
    category: 'stage',
    polygon: [
      [130, 96],
      [170, 96],
      [170, 132],
      [130, 132],
    ],
    label_pos: [150, 114],
    area_m2: 5760,
    capacity: 14000,
  },
  {
    id: 'stage-f',
    name: 'Stage F Plaza',
    shortName: 'STAGE F',
    category: 'stage',
    polygon: [
      [34, 16],
      [64, 16],
      [64, 38],
      [34, 38],
    ],
    label_pos: [49, 27],
    area_m2: 2640,
    capacity: 6800,
  },
  {
    id: 'eclipse-plaza',
    name: 'Eclipse & Domes Plaza (Q/T)',
    shortName: 'ECLIPSE PLAZA',
    category: 'plaza',
    polygon: [
      [84, 42],
      [152, 42],
      [152, 82],
      [84, 82],
    ],
    label_pos: [120, 62],
    area_m2: 10880,
    capacity: 16500,
  },
  {
    id: 'the-fool-d',
    name: 'The Fool Comedy (D)',
    shortName: 'THE FOOL (D)',
    category: 'plaza',
    polygon: [
      [118, 82],
      [154, 82],
      [154, 96],
      [118, 96],
    ],
    label_pos: [136, 89],
    area_m2: 2016,
    capacity: 3800,
  },
  {
    id: 'central-spine',
    name: 'Central Spine & Strip (J)',
    shortName: 'CENTRAL SPINE',
    category: 'bridge',
    polygon: [
      [66, 48],
      [84, 48],
      [84, 98],
      [66, 98],
    ],
    label_pos: [75, 73],
    area_m2: 3600,
    capacity: 6400,
  },
  {
    id: 'vip-west',
    name: 'West VIP Zone',
    shortName: 'VIP ZONE',
    category: 'vip',
    polygon: [
      [12, 70],
      [25, 70],
      [25, 114],
      [12, 114],
    ],
    label_pos: [19, 92],
    area_m2: 2288,
    capacity: 3200,
  },
  {
    id: 'the-bus-west',
    name: 'The Bus (S) & West Lawn',
    shortName: 'THE BUS (S)',
    category: 'bar',
    polygon: [
      [24, 44],
      [66, 44],
      [66, 74],
      [24, 74],
    ],
    label_pos: [45, 59],
    area_m2: 5040,
    capacity: 8400,
  },
  {
    id: 'north-promenade',
    name: 'North Food & Drinks (R)',
    shortName: 'FOOD & DRINKS',
    category: 'food',
    polygon: [
      [66, 16],
      [140, 16],
      [140, 38],
      [66, 38],
    ],
    label_pos: [103, 27],
    area_m2: 6512,
    capacity: 9800,
  },
  {
    id: 'lidl-zone',
    name: 'LIDL Zone (East)',
    shortName: 'LIDL ZONE',
    category: 'food',
    polygon: [
      [164, 44],
      [190, 44],
      [190, 62],
      [164, 62],
    ],
    label_pos: [177, 53],
    area_m2: 1872,
    capacity: 3600,
  },
  {
    id: 'nw-entrance',
    name: 'NW Entrance & Fast Lane',
    shortName: 'NW GATE',
    category: 'gate',
    polygon: [
      [6, 10],
      [32, 10],
      [32, 42],
      [6, 42],
    ],
    label_pos: [19, 26],
    area_m2: 3328,
    capacity: 6500,
  },
  {
    id: 'se-entrance',
    name: 'SE Gate · Henri Coandă',
    shortName: 'SE GATE',
    category: 'gate',
    polygon: [
      [170, 106],
      [192, 106],
      [192, 140],
      [170, 140],
    ],
    label_pos: [181, 123],
    area_m2: 2992,
    capacity: 6200,
  },
];

let cachedVenue: Venue | null = null;

export function createMockVenue(): Venue {
  if (cachedVenue) return cachedVenue;
  cachedVenue = {
    id: 'beach-please-2027',
    name: 'Beach Please 2027',
    subtitle: 'Costinești · Nibiru',
    cell_m: MOCK_CELL_M,
    width: MOCK_VENUE_WIDTH,
    height: MOCK_VENUE_HEIGHT,
    walkable_mask: buildWalkableMask(MOCK_VENUE_WIDTH, MOCK_VENUE_HEIGHT),
    zones: ZONES,
    emergency: {
      entries: [
        {
          id: 'entry-nw',
          name: 'NW Fast Lane Gate',
          x: 10,
          y: 12,
          road_access: 'North Access / Fast Lane',
        },
        {
          id: 'entry-east',
          name: 'Emil Costinescu St Gate',
          x: 192,
          y: 68,
          road_access: 'Emil Costinescu Street',
        },
        {
          id: 'entry-se',
          name: 'SE Gate · Henri Coandă',
          x: 182,
          y: 138,
          road_access: 'Henri Coandă Blvd',
        },
      ],
      medical_posts: [
        { id: 'med-alpha', name: 'Main First Aid (+)', x: 16, y: 56 },
        { id: 'med-bravo', name: 'Eclipse Plaza Med Post', x: 118, y: 66 },
      ],
      corridors: [
        {
          id: 'corr-c1',
          name: 'Corridor C1 — West Spine (Gate → First Aid → Stage A)',
          width_cells: 4,
          path: [
            [10, 12],
            [24, 38],
            [18, 56],
            [36, 86],
            [46, 108],
          ],
        },
        {
          id: 'corr-c2',
          name: 'Corridor C2 — Central Spine (Promenade → Strip J → Nibiru)',
          width_cells: 4,
          path: [
            [10, 12],
            [68, 36],
            [78, 68],
            [78, 92],
            [98, 114],
          ],
        },
        {
          id: 'corr-c3',
          name: 'Corridor C3 — Emil Costinescu East Perimeter',
          width_cells: 5,
          path: [
            [182, 138],
            [176, 104],
            [178, 68],
            [162, 42],
            [134, 34],
            [86, 36],
          ],
        },
      ],
    },
    cameras: [
      { id: 'cam-01', name: 'Tower 01 — Stage A Pit', x: 42, y: 92, heading_deg: 180, fov_deg: 80, range_cells: 36 },
      { id: 'cam-02', name: 'Tower 02 — Central Spine J', x: 76, y: 64, heading_deg: 170, fov_deg: 85, range_cells: 30 },
      { id: 'cam-03', name: 'Tower 03 — Nibiru Arena C', x: 98, y: 102, heading_deg: 180, fov_deg: 75, range_cells: 32 },
      { id: 'cam-04', name: 'Tower 04 — Eclipse & Essence', x: 138, y: 50, heading_deg: 45, fov_deg: 90, range_cells: 38 },
    ],
    gates_open_min: 20 * 60,
  };
  return cachedVenue;
}

export function getMockTimeline(): number[] {
  const arr: number[] = [];
  for (let t = MOCK_TIMELINE_START_S; t <= MOCK_TIMELINE_END_S; t += MOCK_TIMELINE_STEP_S) {
    arr.push(t);
  }
  return arr;
}
