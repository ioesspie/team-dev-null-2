import type { FestivalLayout } from '../types/festival';

export interface PresetDefinition {
  id: string;
  name: string;
  description: string;
  layout: FestivalLayout;
}

export const PRESETS: PresetDefinition[] = [
  {
    id: 'bottleneck-demo',
    name: 'Main Stage Bottleneck (Demo)',
    description: 'Narrow fenced corridor causing crush risk — activate the Ad Spot or add a Guard to clear it.',
    layout: {
      width: 120,
      height: 80,
      site_boundary: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 80 },
        { x: 0, y: 80 },
      ],
      stages: [
        {
          id: 'stage-main',
          name: 'Main Stage',
          kind: 'main',
          x: 96,
          y: 26,
          width: 16,
          height: 28,
          capacity: 1500,
          popularity: 1.0,
          active: true,
        },
      ],
      fences: [
        {
          id: 'fence-top',
          points: [
            { x: 42, y: 6 },
            { x: 56, y: 37 },
            { x: 66, y: 37 },
          ],
        },
        {
          id: 'fence-bottom',
          points: [
            { x: 42, y: 74 },
            { x: 56, y: 43 },
            { x: 66, y: 43 },
          ],
        },
      ],
      guards: [],
      ad_spots: [
        {
          id: 'ad-promo',
          name: 'Sponsor Chill & Free Water',
          x: 34,
          y: 20,
          radius: 24,
          pull_strength: 0.75,
          dwell_seconds: 10,
          active: false,
        },
      ],
      gates: [
        {
          id: 'gate-in-1',
          name: 'West Entrance',
          kind: 'entrance',
          x: 8,
          y: 40,
          width: 10,
          spawn_rate: 45,
        },
        {
          id: 'gate-out-1',
          name: 'South Exit',
          kind: 'exit',
          x: 80,
          y: 74,
          width: 10,
          spawn_rate: 0,
        },
      ],
      config: {
        target_crowd_size: 1200,
        difficult_ratio: 0.35,
        injury_density_threshold: 4.5,
        injury_exposure_seconds: 2.5,
        speed_multiplier: 1.0,
      },
    },
  },
  {
    id: 'dual-stage',
    name: 'Dual-Stage Festival Grounds',
    description: 'Main Stage, Second Stage, and DJ Tent with central advertised lounge & security marshals.',
    layout: {
      width: 120,
      height: 80,
      site_boundary: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 80 },
        { x: 0, y: 80 },
      ],
      stages: [
        {
          id: 'stage-main',
          name: 'Main Stage',
          kind: 'main',
          x: 98,
          y: 10,
          width: 16,
          height: 24,
          capacity: 1400,
          popularity: 1.0,
          active: true,
        },
        {
          id: 'stage-second',
          name: 'Sunset Stage',
          kind: 'second',
          x: 96,
          y: 52,
          width: 14,
          height: 20,
          capacity: 900,
          popularity: 0.7,
          active: true,
        },
        {
          id: 'stage-tent',
          name: 'Techno Tent',
          kind: 'tent',
          x: 46,
          y: 8,
          width: 14,
          height: 12,
          capacity: 500,
          popularity: 0.5,
          active: true,
        },
      ],
      fences: [
        {
          id: 'fence-divider',
          points: [
            { x: 64, y: 38 },
            { x: 88, y: 42 },
          ],
        },
        {
          id: 'fence-entry-chute',
          points: [
            { x: 24, y: 20 },
            { x: 24, y: 34 },
          ],
        },
      ],
      guards: [
        {
          id: 'guard-1',
          name: 'Entry Throttle',
          x: 28,
          y: 40,
          radius: 9,
          mode: 'throttle',
          redirect_angle: 0,
        },
      ],
      ad_spots: [
        {
          id: 'ad-food',
          name: 'Food Court & Merch Alley',
          x: 54,
          y: 62,
          radius: 18,
          pull_strength: 0.65,
          dwell_seconds: 9,
          active: true,
        },
        {
          id: 'ad-vip',
          name: 'Brand Activation Zone',
          x: 56,
          y: 30,
          radius: 15,
          pull_strength: 0.55,
          dwell_seconds: 7,
          active: true,
        },
      ],
      gates: [
        {
          id: 'gate-in-west',
          name: 'Main Gate',
          kind: 'entrance',
          x: 8,
          y: 40,
          width: 12,
          spawn_rate: 55,
        },
        {
          id: 'gate-out-south',
          name: 'Emergency South Exit',
          kind: 'exit',
          x: 60,
          y: 76,
          width: 12,
          spawn_rate: 0,
        },
      ],
      config: {
        target_crowd_size: 1600,
        difficult_ratio: 0.3,
        injury_density_threshold: 4.5,
        injury_exposure_seconds: 2.5,
        speed_multiplier: 1.0,
      },
    },
  },
  {
    id: 'blank',
    name: 'Blank Blueprint (120m × 80m)',
    description: 'Empty architectural grid with one entrance and one exit ready to design from scratch.',
    layout: {
      width: 120,
      height: 80,
      site_boundary: [
        { x: 0, y: 0 },
        { x: 120, y: 0 },
        { x: 120, y: 80 },
        { x: 0, y: 80 },
      ],
      stages: [],
      fences: [],
      guards: [],
      ad_spots: [],
      gates: [
        {
          id: 'gate-in-1',
          name: 'Main Entrance',
          kind: 'entrance',
          x: 8,
          y: 40,
          width: 10,
          spawn_rate: 40,
        },
        {
          id: 'gate-out-1',
          name: 'South Exit',
          kind: 'exit',
          x: 60,
          y: 74,
          width: 10,
          spawn_rate: 0,
        },
      ],
      config: {
        target_crowd_size: 1000,
        difficult_ratio: 0.3,
        injury_density_threshold: 4.5,
        injury_exposure_seconds: 2.5,
        speed_multiplier: 1.0,
      },
    },
  },
];
