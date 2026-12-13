import type { DataMode, DensitySourceUnits } from '../types/contracts';

export interface AppConfig {
  dataMode: DataMode;
  apiBaseUrl: string;
  simulatorUrl: string;
  liveAppUrl: string;
  densitySourceUnits: DensitySourceUnits;
}

function parseDataMode(raw: string | undefined): DataMode {
  if (raw === 'live' || raw === 'replay' || raw === 'mock') {
    return raw;
  }
  return 'mock';
}

function parseDensityUnits(raw: string | undefined): DensitySourceUnits {
  if (raw === 'ppm2' || raw === 'people_per_cell') {
    return raw;
  }
  return 'people_per_cell';
}

/**
 * Zero hardcoded localhost strings in UI components — every endpoint and iframe URL
 * flows through this single env-driven configuration object.
 */
export const APP_CONFIG: AppConfig = {
  dataMode: parseDataMode(import.meta.env.VITE_DATA_MODE),
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL || 'http://localhost:3001').replace(/\/+$/, ''),
  simulatorUrl: import.meta.env.VITE_SIMULATOR_URL || 'http://localhost:5173/?embed=true',
  liveAppUrl: import.meta.env.VITE_LIVE_APP_URL || 'http://localhost:5175/?embed=true',
  densitySourceUnits: parseDensityUnits(import.meta.env.VITE_DENSITY_UNITS),
};
