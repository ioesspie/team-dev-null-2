import { useEffect, useRef, useState } from 'react';
import { AlertOctagon, RefreshCw } from 'lucide-react';
import { InspectorPanel } from '../components/InspectorPanel';
import { TimelineScrubber } from '../components/TimelineScrubber';
import { ToolRail } from '../components/ToolRail';
import { SpatialViewport, type SpatialViewportHandle } from '../spatial/SpatialViewport';
import type {
  ActiveTool,
  AlertItem,
  DataMode,
  DensityFrame,
  LayerVisibility,
  RouteResponse,
  TimelineSparkPoint,
  Venue,
  ZoneMetrics,
} from '../types/contracts';

interface LiveOpsViewProps {
  venue: Venue | null;
  venueLoading: boolean;
  venueError: string | null;
  frameError: string | null;
  onRetryLoad: () => void;
  dataMode: DataMode;
  followLive: boolean;
  onToggleFollowLive: () => void;
  timeline: number[];
  sparkline: TimelineSparkPoint[];
  currentTimeS: number;
  onSeek: (t: number) => void;
  onJumpPlus5Min: () => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  speed: 0.5 | 1 | 2;
  onChangeSpeed: (s: 0.5 | 1 | 2) => void;
  densityFrame: DensityFrame | null;
  zonesMetrics: ZoneMetrics[];
  alerts: AlertItem[];
  activeRoute: RouteResponse | null;
  routeLoading: boolean;
  routeError: string | null;
  selectedAlternativeId: string | null;
  onSelectAlternative: (altId: string | null) => void;
  onPlaceIncident: (gx: number, gy: number) => void;
  onClearIncident: () => void;
  directWheelZoom?: boolean;
}

export function LiveOpsView({
  venue,
  venueLoading,
  venueError,
  frameError,
  onRetryLoad,
  dataMode,
  followLive,
  onToggleFollowLive,
  timeline,
  sparkline,
  currentTimeS,
  onSeek,
  onJumpPlus5Min,
  isPlaying,
  onTogglePlay,
  speed,
  onChangeSpeed,
  densityFrame,
  zonesMetrics,
  alerts,
  activeRoute,
  routeLoading,
  routeError,
  selectedAlternativeId,
  onSelectAlternative,
  onPlaceIncident,
  onClearIncident,
  directWheelZoom = false,
}: LiveOpsViewProps) {
  const viewportRef = useRef<SpatialViewportHandle>(null);

  const [activeTool, setActiveTool] = useState<ActiveTool>('select');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>('main-stage');
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false);

  // Keep selected zone valid when venue geometry changes (e.g. switching MOCK <-> LIVE or editing layout)
  useEffect(() => {
    if (!venue) return;
    if (selectedZoneId && venue.zones.some((z) => z.id === selectedZoneId)) return;
    setSelectedZoneId(venue.zones[0]?.id ?? null);
  }, [venue, selectedZoneId]);
  const [layers, setLayers] = useState<LayerVisibility>({
    heatmap: true,
    zones: true,
    corridors: true,
    flowArrows: false,
    densityGrid: false,
  });

  const toggleLayer = (key: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Global Live Ops Keyboard Shortcuts: V, I, Escape, Space, 0, +, -
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        // Allow Spacebar even if range slider is focused? No, let range input handle arrows, only ignore text fields
        if (target.tagName !== 'INPUT' || (target as HTMLInputElement).type !== 'range') {
          return;
        }
      }

      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === 'v') {
        setActiveTool('select');
      } else if (key === 'i') {
        setActiveTool('medic');
      } else if (key === 'escape') {
        setActiveTool('select');
      } else if (e.code === 'Space') {
        e.preventDefault();
        onTogglePlay();
      } else if (key === '0') {
        e.preventDefault();
        viewportRef.current?.fitToScreen();
      } else if (e.key === '+' || e.key === '=') {
        viewportRef.current?.zoomIn();
      } else if (e.key === '-') {
        viewportRef.current?.zoomOut();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onTogglePlay]);

  if (venueLoading) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#0C0C0E] text-zinc-400 font-mono text-xs gap-2.5">
        <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
        <span>Loading venue geometry & spatial telemetry...</span>
      </div>
    );
  }

  if (venueError || !venue) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#0C0C0E] p-6">
        <div className="max-w-md w-full rounded-xl bg-[#141416] border border-red-500/35 p-6 space-y-3">
          <div className="flex items-center gap-2 text-red-400 font-semibold text-sm">
            <AlertOctagon className="w-4 h-4 shrink-0" />
            <span>Failed to Load Venue</span>
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed font-mono">
            {venueError || 'Backend returned an empty venue payload.'}
          </p>
          <p className="text-[11px] text-zinc-500">
            Verify that your Tidewatch Rust backend (<code className="text-zinc-300">:3001</code>) is
            reachable or switch the top-right status pill back to{' '}
            <strong className="text-zinc-300">MOCK</strong> mode for offline operation.
          </p>
          <button
            type="button"
            onClick={onRetryLoad}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white text-[#09090B] text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex min-h-0 min-w-0 bg-[#0C0C0E] overflow-hidden">
      {/* Left 48px CAD Tool & Layer Rail */}
      <ToolRail
        activeTool={activeTool}
        onSelectTool={setActiveTool}
        layers={layers}
        onToggleLayer={toggleLayer}
        onZoomIn={() => viewportRef.current?.zoomIn()}
        onZoomOut={() => viewportRef.current?.zoomOut()}
        onFitScreen={() => viewportRef.current?.fitToScreen()}
      />

      {/* Central Spatial Viewport (~80% of workspace) */}
      <SpatialViewport
        ref={viewportRef}
        venue={venue}
        mode="density"
        layers={layers}
        activeTool={activeTool}
        densityFrame={densityFrame}
        zonesMetrics={zonesMetrics}
        alerts={alerts}
        selectedZoneId={selectedZoneId}
        onSelectZone={setSelectedZoneId}
        onPlaceIncident={(gx, gy) => {
          onPlaceIncident(gx, gy);
          setActiveTool('select');
        }}
        activeRoute={activeRoute}
        selectedAlternativeId={selectedAlternativeId}
        onSelectAlternative={onSelectAlternative}
        directWheelZoom={directWheelZoom}
      >
        {/* Frame Error Banner (if live density/alerts fetch failed) */}
        {frameError && (
          <div className="absolute top-12 left-1/2 -translate-x-1/2 z-30 max-w-lg px-4 py-2 rounded-lg bg-red-950/90 border border-red-500/50 text-xs text-red-200 flex items-center gap-2 shadow-xl">
            <AlertOctagon className="w-4 h-4 text-red-400 shrink-0" />
            <span className="font-mono">{frameError}</span>
          </div>
        )}

        {/* Floating Bottom NLE Timeline Scrubber */}
        <TimelineScrubber
          timeline={timeline}
          currentTimeS={currentTimeS}
          onSeek={onSeek}
          isPlaying={isPlaying}
          onTogglePlay={onTogglePlay}
          speed={speed}
          onChangeSpeed={onChangeSpeed}
          onJumpPlus5Min={onJumpPlus5Min}
          sparkline={sparkline}
          gatesOpenMin={venue.gates_open_min}
          dataMode={dataMode}
          followLive={followLive}
          onToggleFollowLive={onToggleFollowLive}
        />
      </SpatialViewport>

      {/* Right 320px Collapsible Operations Inspector */}
      <InspectorPanel
        collapsed={inspectorCollapsed}
        onToggleCollapse={() => setInspectorCollapsed((c) => !c)}
        venue={venue}
        zonesMetrics={zonesMetrics}
        alerts={alerts}
        selectedZoneId={selectedZoneId}
        onSelectZone={(id) => setSelectedZoneId(id)}
        onFocusPoint={(gx, gy) => viewportRef.current?.focusOnGrid(gx, gy)}
        activeRoute={activeRoute}
        routeLoading={routeLoading}
        routeError={routeError}
        selectedAlternativeId={selectedAlternativeId}
        onSelectAlternative={onSelectAlternative}
        onClearIncident={onClearIncident}
        onActivateMedicTool={() => setActiveTool('medic')}
      />
    </div>
  );
}
