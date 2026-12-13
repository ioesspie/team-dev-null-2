import type {
  FestivalLayout,
  FestivalScenario,
  SimConfig,
  SimFrame,
  TelemetrySnapshot,
} from '../types/festival';

type FrameListener = (frame: SimFrame) => void;
type TelemetryListener = (telemetry: TelemetrySnapshot) => void;
type LayoutSyncListener = (layout: FestivalLayout) => void;
type StatusListener = (connected: boolean) => void;

const EMBED_MAX_CROWD_SIZE = 800;

function isEmbedSimMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('embed') === 'true';
  } catch {
    return false;
  }
}

function clampSimConfig(config: SimConfig): SimConfig {
  if (isEmbedSimMode() && config.target_crowd_size > EMBED_MAX_CROWD_SIZE) {
    return { ...config, target_crowd_size: EMBED_MAX_CROWD_SIZE };
  }
  return config;
}

const WS_URL = import.meta.env.VITE_WS_URL ?? 'ws://localhost:3001/ws/sim';

export class SimClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private frameListeners = new Set<FrameListener>();
  private telemetryListeners = new Set<TelemetryListener>();
  private layoutSyncListeners = new Set<LayoutSyncListener>();
  private statusListeners = new Set<StatusListener>();
  public latestFrame: SimFrame | null = null;
  public prevFrame: SimFrame | null = null;
  public frameTimestamp = 0;
  public frameIntervalMs = 33.3;

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const ws = new WebSocket(WS_URL);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      this.statusListeners.forEach((cb) => cb(true));
    };

    ws.onclose = () => {
      this.statusListeners.forEach((cb) => cb(false));
      this.ws = null;
      if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = window.setTimeout(() => this.connect(), 1500);
    };

    ws.onerror = () => {
      ws.close();
    };

    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        const frame = decodeBinaryFrame(ev.data);
        if (frame) {
          const now = performance.now();
          if (this.frameTimestamp > 0) {
            const dt = now - this.frameTimestamp;
            if (dt >= 10 && dt <= 120) {
              this.frameIntervalMs = this.frameIntervalMs * 0.7 + dt * 0.3;
            }
          }
          this.prevFrame = this.latestFrame;
          this.latestFrame = frame;
          this.frameTimestamp = now;
          this.frameListeners.forEach((cb) => cb(frame));
        }
      } else if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'telemetry' && msg.data) {
            this.telemetryListeners.forEach((cb) => cb(msg.data as TelemetrySnapshot));
          } else if (msg.type === 'layout_sync' && msg.layout) {
            this.layoutSyncListeners.forEach((cb) => cb(msg.layout as FestivalLayout));
          }
        } catch {
          // ignore malformed messages
        }
      }
    };
  }

  private send(payload: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  loadLayout(layout: FestivalLayout) {
    const safeLayout = isEmbedSimMode()
      ? { ...layout, config: clampSimConfig(layout.config) }
      : layout;
    this.send({ type: 'load_layout', layout: safeLayout });
  }

  start() {
    this.send({ type: 'start' });
  }

  pause() {
    this.send({ type: 'pause' });
  }

  reset() {
    this.send({ type: 'reset' });
  }

  setSpeed(multiplier: number) {
    this.send({ type: 'set_speed', multiplier });
  }

  updateAdSpot(id: string, active?: boolean, pull_strength?: number) {
    this.send({ type: 'update_ad_spot', id, active, pull_strength });
  }

  toggleStage(id: string, active: boolean) {
    this.send({ type: 'toggle_stage', id, active });
  }

  setEvacuating(evacuating: boolean) {
    this.send({ type: 'set_evacuating', evacuating });
  }

  setExplorationMode(enabled: boolean) {
    this.send({ type: 'set_exploration_mode', enabled });
  }

  setScenario(scenario: FestivalScenario) {
    this.send({ type: 'set_scenario', scenario });
  }

  triggerIncident() {
    this.send({ type: 'trigger_incident' });
  }

  updateConfig(config: SimConfig) {
    this.send({ type: 'update_config', config: clampSimConfig(config) });
  }

  onFrame(cb: FrameListener) {
    this.frameListeners.add(cb);
    return () => {
      this.frameListeners.delete(cb);
    };
  }

  onTelemetry(cb: TelemetryListener) {
    this.telemetryListeners.add(cb);
    return () => {
      this.telemetryListeners.delete(cb);
    };
  }

  onLayoutSync(cb: LayoutSyncListener) {
    this.layoutSyncListeners.add(cb);
    return () => {
      this.layoutSyncListeners.delete(cb);
    };
  }

  onStatus(cb: StatusListener) {
    this.statusListeners.add(cb);
    return () => {
      this.statusListeners.delete(cb);
    };
  }
}

function decodeBinaryFrame(buf: ArrayBuffer): SimFrame | null {
  if (buf.byteLength < 16) return null;
  const view = new DataView(buf);
  const agentCount = view.getUint32(0, true);
  const hmCols = view.getUint16(4, true);
  const hmRows = view.getUint16(6, true);
  const simTimeSec = view.getFloat32(8, true);
  const flags = view.getUint32(12, true);

  const expectedBytes = 16 + agentCount * 10 + hmCols * hmRows;
  if (buf.byteLength < expectedBytes) return null;

  const positions = new Float32Array(agentCount * 2);
  const states = new Uint8Array(agentCount);
  const personalities = new Uint8Array(agentCount);

  let offset = 16;
  for (let i = 0; i < agentCount; i++) {
    positions[i * 2] = view.getFloat32(offset, true);
    positions[i * 2 + 1] = view.getFloat32(offset + 4, true);
    states[i] = view.getUint8(offset + 8);
    personalities[i] = view.getUint8(offset + 9);
    offset += 10;
  }

  const heatmapLen = hmCols * hmRows;
  const heatmap = new Uint8Array(buf, offset, heatmapLen);
  offset += heatmapLen;

  let guardPositions = new Float32Array(0);
  if (offset + 2 <= buf.byteLength) {
    const guardCount = view.getUint16(offset, true);
    offset += 2;
    if (offset + guardCount * 8 <= buf.byteLength) {
      guardPositions = new Float32Array(guardCount * 2);
      for (let i = 0; i < guardCount; i++) {
        guardPositions[i * 2] = view.getFloat32(offset, true);
        guardPositions[i * 2 + 1] = view.getFloat32(offset + 4, true);
        offset += 8;
      }
    }
  }

  return {
    agentCount,
    hmCols,
    hmRows,
    simTimeSec,
    running: (flags & 1) !== 0,
    evacuating: (flags & 2) !== 0,
    positions,
    states,
    personalities,
    heatmap,
    guardPositions,
  };
}

export const simClient = new SimClient();
