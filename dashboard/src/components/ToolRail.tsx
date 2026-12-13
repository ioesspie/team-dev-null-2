import {
  Crosshair,
  Flame,
  Grid3x3,
  Layers,
  Maximize2,
  MousePointer2,
  Navigation,
  Route,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ActiveTool, LayerVisibility } from '../types/contracts';

interface ToolRailProps {
  activeTool: ActiveTool;
  onSelectTool: (tool: ActiveTool) => void;
  layers: LayerVisibility;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitScreen: () => void;
}

export function ToolRail({
  activeTool,
  onSelectTool,
  layers,
  onToggleLayer,
  onZoomIn,
  onZoomOut,
  onFitScreen,
}: ToolRailProps) {
  const layerItems: {
    key: keyof LayerVisibility;
    label: string;
    title: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { key: 'heatmap', label: 'HEAT', title: 'Toggle Density Heatmap', icon: Flame },
    { key: 'zones', label: 'ZONE', title: 'Toggle Zones & Labels', icon: Layers },
    { key: 'corridors', label: 'CORR', title: 'Toggle Emergency Corridors', icon: Route },
    { key: 'flowArrows', label: 'FLOW', title: 'Toggle Crowd Flow Arrows', icon: Navigation },
    { key: 'densityGrid', label: 'GRID', title: 'Toggle Density Grid Values', icon: Grid3x3 },
  ];

  return (
    <aside
      aria-label="Spatial Tools and Layers"
      className="w-[48px] shrink-0 bg-[#121216] border-r border-white/[0.07] py-2.5 flex flex-col items-center justify-between select-none z-20"
    >
      {/* Top: Core Tools & Layer Toggles */}
      <div className="flex flex-col items-center gap-1 w-full">
        {/* SELECT (V) */}
        <button
          type="button"
          onClick={() => onSelectTool('select')}
          title="Select / Inspect Zone (V)"
          aria-pressed={activeTool === 'select'}
          className={`relative w-10 h-10 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
            activeTool === 'select'
              ? 'bg-white/[0.1] text-white shadow-inner'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
          }`}
        >
          {activeTool === 'select' && (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] bg-white rounded-r" />
          )}
          <MousePointer2 className="w-3.5 h-3.5 stroke-[1.8]" />
          <span className="text-[7px] font-mono tracking-wider">SELECT</span>
          <span className="absolute top-0.5 right-1 text-[7px] font-mono text-zinc-500">V</span>
        </button>

        {/* MEDIC (I) */}
        <button
          type="button"
          onClick={() => onSelectTool('medic')}
          title="Drop Medical Incident (I)"
          aria-pressed={activeTool === 'medic'}
          className={`relative w-10 h-10 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
            activeTool === 'medic'
              ? 'bg-red-500/20 text-red-200 ring-1 ring-red-400/50 shadow-[0_0_16px_rgba(239,68,68,0.2)]'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
          }`}
        >
          {activeTool === 'medic' && (
            <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] bg-red-400 rounded-r" />
          )}
          <Crosshair className="w-3.5 h-3.5 stroke-[1.8]" />
          <span className="text-[7px] font-mono tracking-wider">MEDIC</span>
          <span className="absolute top-0.5 right-1 text-[7px] font-mono text-zinc-500">I</span>
        </button>

        <div className="w-6 h-px bg-white/[0.08] my-1.5" />

        {/* Layer Toggles */}
        {layerItems.map((item) => {
          const Icon = item.icon;
          const on = layers[item.key];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onToggleLayer(item.key)}
              title={item.title}
              aria-pressed={on}
              className={`relative w-10 h-10 rounded-lg flex flex-col items-center justify-center gap-0.5 transition-all cursor-pointer ${
                on
                  ? 'bg-white/[0.07] text-zinc-100'
                  : 'text-zinc-500 hover:text-zinc-300 hover:bg-white/[0.03]'
              }`}
            >
              <span
                className={`absolute top-1 right-1 w-1.5 h-1.5 rounded-full transition-colors ${
                  on ? 'bg-cyan-400' : 'bg-zinc-700'
                }`}
              />
              <Icon className="w-3.5 h-3.5 stroke-[1.75]" />
              <span className="text-[7px] font-mono tracking-wider">{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* Bottom: Zoom Controls */}
      <div className="flex flex-col items-center gap-1 w-full pt-2 border-t border-white/[0.08]">
        <button
          type="button"
          onClick={onZoomIn}
          title="Zoom In (+)"
          className="w-9 h-8 rounded flex items-center justify-center text-zinc-400 hover:text-white hover:bg-[#1C1C20] transition-colors cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onZoomOut}
          title="Zoom Out (-)"
          className="w-9 h-8 rounded flex items-center justify-center text-zinc-400 hover:text-white hover:bg-[#1C1C20] transition-colors cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onFitScreen}
          title="Fit Venue to Screen (0)"
          className="relative w-9 h-8 rounded flex items-center justify-center text-zinc-400 hover:text-white hover:bg-[#1C1C20] transition-colors cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
          <span className="absolute bottom-0.5 right-0.5 text-[7px] font-mono text-zinc-500">0</span>
        </button>
      </div>
    </aside>
  );
}
