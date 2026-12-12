import {
  Camera,
  Crosshair,
  Flame,
  FolderSync,
  Grid,
  Layers,
  MousePointer2,
  Navigation,
  RotateCcw,
  Route,
} from 'lucide-react';
import { useLiveStore } from '../state/useLiveStore';
import type { LayerVisibility } from '../types/live';

interface LayerToggleDef {
  key: keyof LayerVisibility;
  label: string;
  short: string;
  icon: React.ComponentType<{ className?: string }>;
}

const LAYER_TOGGLES: LayerToggleDef[] = [
  { key: 'heatmap', label: 'Density Heatmap', short: 'HEAT', icon: Flame },
  { key: 'zones', label: 'Zone Polygons', short: 'ZONES', icon: Layers },
  { key: 'corridors', label: 'Emergency Corridors (C1–C3)', short: 'CORR', icon: Route },
  { key: 'flowArrows', label: 'Directional Flow Arrows', short: 'FLOW', icon: Navigation },
  { key: 'densityGrid', label: 'Density Grid (2m × 2m)', short: 'GRID', icon: Grid },
  { key: 'cameraCoverage', label: 'Camera Coverage Mask', short: 'CAMS', icon: Camera },
];

export function LiveToolRail() {
  const activeTool = useLiveStore((s) => s.activeTool);
  const layers = useLiveStore((s) => s.layers);
  const venue = useLiveStore((s) => s.venue);
  const setActiveTool = useLiveStore((s) => s.setActiveTool);
  const toggleLayer = useLiveStore((s) => s.toggleLayer);
  const loadSimulatorSessionLayout = useLiveStore((s) => s.loadSimulatorSessionLayout);
  const resetCanonicalVenue = useLiveStore((s) => s.resetCanonicalVenue);

  return (
    <aside className="relative z-20 w-14 shrink-0 border-r border-[#2e2e32] bg-[#1f1f22] py-2.5 px-1.5 flex flex-col items-center justify-between select-none overflow-y-auto">
      <div className="flex flex-col items-center gap-2 w-full">
        {/* Primary Tools */}
        <div className="text-[8px] font-mono uppercase tracking-wider text-[#6e6e74]">TOOLS</div>

        <button
          type="button"
          onClick={() => setActiveTool('select')}
          title="Select / Inspect Zone (V)"
          className={`relative w-10 h-10 rounded-md flex flex-col items-center justify-center gap-0.5 border transition ${
            activeTool === 'select'
              ? 'bg-[#313137] text-white border-[#63636e] shadow-sm'
              : 'bg-[#161618] text-[#9c9ca4] hover:text-white hover:bg-[#28282d] border-[#2e2e34]'
          }`}
        >
          {activeTool === 'select' && (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-sky-400 rounded-r" />
          )}
          <MousePointer2 className="w-4 h-4 stroke-[1.75]" />
          <span className="text-[7px] font-mono tracking-wider text-[#808084]">SEL (V)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTool('medic')}
          title="Medic Incident Tool — Click map to dispatch ambulance (I)"
          className={`relative w-10 h-10 rounded-md flex flex-col items-center justify-center gap-0.5 border transition ${
            activeTool === 'medic'
              ? 'bg-red-950/75 text-red-200 border-red-500/70 shadow-sm'
              : 'bg-[#161618] text-[#9c9ca4] hover:text-red-300 hover:bg-[#28282d] border-[#2e2e34]'
          }`}
        >
          {activeTool === 'medic' && (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-red-400 rounded-r" />
          )}
          <Crosshair className="w-4 h-4 stroke-[1.75]" />
          <span className="text-[7px] font-mono tracking-wider text-[#a0a0a6]">MED (I)</span>
        </button>

        <div className="w-8 h-px bg-[#2e2e34] my-1" />

        {/* 6 Layer Toggles */}
        <div className="text-[8px] font-mono uppercase tracking-wider text-[#6e6e74]">LAYERS</div>

        {LAYER_TOGGLES.map((item) => {
          const Icon = item.icon;
          const active = layers[item.key];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => toggleLayer(item.key)}
              title={`${item.label}: ${active ? 'ON' : 'OFF'}`}
              className={`w-10 h-10 rounded-md flex flex-col items-center justify-center gap-0.5 border transition ${
                active
                  ? 'bg-[#2a2a32] text-white border-[#52525c]'
                  : 'bg-[#161618] text-[#6a6a72] hover:text-[#cccccc] border-[#26262c]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-sky-300' : 'text-[#6a6a72]'}`} />
              <span className="text-[7px] font-mono tracking-wider">{item.short}</span>
            </button>
          );
        })}
      </div>

      {/* Bottom: CAD Layout Sync */}
      <div className="flex flex-col items-center gap-1.5 pt-2 border-t border-[#2e2e34] w-full">
        <button
          type="button"
          onClick={loadSimulatorSessionLayout}
          title="Import active CAD Simulator layout from shared localStorage session"
          className="w-10 h-9 rounded-md bg-[#161618] border border-[#2e2e34] text-[#9c9ca4] hover:text-white hover:bg-[#28282d] flex flex-col items-center justify-center gap-0.5"
        >
          <FolderSync className="w-3.5 h-3.5" />
          <span className="text-[6.5px] font-mono">CAD</span>
        </button>
        {venue.id !== 'beach-please-costinesti-2027' && (
          <button
            type="button"
            onClick={resetCanonicalVenue}
            title="Restore canonical Beach, Please! Costinești venue"
            className="w-10 h-8 rounded-md bg-[#161618] border border-[#2e2e34] text-amber-300 hover:bg-[#28282d] flex flex-col items-center justify-center"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </aside>
  );
}
