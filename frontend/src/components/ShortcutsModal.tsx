import { X } from 'lucide-react';
import { useFestivalStore } from '../store/useFestivalStore';

const GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: 'Drawing & Tools',
    items: [
      ['V / Esc', 'Select / Cancel'],
      ['B', 'Draw Land Boundary'],
      ['L / F', 'Draw Fence Line'],
      ['X', 'Cut Edge / Delete Item'],
      ['1 / S', 'Place Main Stage'],
      ['2', 'Place Second Stage'],
      ['3', 'Place DJ / Tent Stage'],
      ['G', 'Place Throttle Guard'],
      ['R', 'Place Redirect Guard'],
      ['A', 'Place Advertised Spot'],
      ['I / E', 'Place Entrance Gate'],
      ['O', 'Place Exit Gate'],
      ['Del / Backspace', 'Delete Selected'],
    ],
  },
  {
    title: 'CAD & Navigation',
    items: [
      ['F8 / Hold Shift', 'Ortho Mode (90° Lock)'],
      ['F9', 'Toggle 1m Grid Snap'],
      ['Space + Drag / Right-Drag', 'Pan Infinite Canvas'],
      ['Scroll / + / -', 'Zoom In / Out'],
      ['0 / Home', 'Zoom to Fit Site'],
      ['Ctrl+Z / Ctrl+Y', 'Undo / Redo'],
    ],
  },
  {
    title: 'Simulation',
    items: [
      ['Tab', 'Switch Blueprint ↔ Simulate'],
      ['Space', 'Play / Pause (in Sim Mode)'],
      ['H', 'Toggle Density Heatmap'],
      ['P', 'Toggle Status / Personality Color'],
      ['?', 'Toggle This Cheat Sheet'],
    ],
  },
];

export function ShortcutsModal() {
  const { showShortcuts, setShowShortcuts } = useFestivalStore();
  if (!showShortcuts) return null;

  return (
    <div
      onClick={() => setShowShortcuts(false)}
      className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-sm border border-[#3c3c3c] bg-[#252526] shadow-2xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-[#333333] pb-3">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#e5e5e5]">
              Keyboard Shortcuts
            </h2>
            <p className="text-[11px] text-[#8a8a8a]">CAD & Simulation Hotkeys</p>
          </div>
          <button
            onClick={() => setShowShortcuts(false)}
            className="p-1 rounded-sm text-[#8a8a8a] hover:text-white hover:bg-[#333336]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {GROUPS.map((g) => (
            <div key={g.title} className="space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9e9e9e]">
                {g.title}
              </div>
              <div className="space-y-1.5">
                {g.items.map(([key, desc]) => (
                  <div key={key} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-[#cccccc]">{desc}</span>
                    <kbd className="shrink-0 px-1.5 py-0.5 rounded-sm bg-[#1e1e1e] border border-[#3e3e40] text-[10px] font-mono text-[#e5e5e5]">
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
