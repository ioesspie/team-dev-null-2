import type { DataMode } from '../types/contracts';
import { MockApiAdapter } from '../mock/mockAdapter';
import { APP_CONFIG } from './config';
import { LiveApiAdapter } from './liveAdapter';
import { ReplayApiAdapter } from './replayAdapter';
import type { TidewatchApiAdapter } from './types';

const adapters: Record<DataMode, TidewatchApiAdapter> = {
  mock: new MockApiAdapter(),
  live: new LiveApiAdapter(APP_CONFIG.apiBaseUrl),
  replay: new ReplayApiAdapter(),
};

export function getApiAdapter(mode: DataMode = APP_CONFIG.dataMode): TidewatchApiAdapter {
  return adapters[mode];
}
