import {
  Compass,
  LandPlot,
  LogIn,
  LogOut,
  Megaphone,
  MousePointer2,
  Radio,
  Scissors,
  Shield,
  Speaker,
  Spline,
  Tent,
} from 'lucide-react';
import { useFestivalStore } from '../store/useFestivalStore';
import type { EditorTool } from '../types/festival';

interface ToolItem {
  id: EditorTool;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}

const TOOLS: ToolItem[] = [
  { id: 'select', label: 'Select / Move / Resize', shortcut: 'V', icon: MousePointer2 },
  { id: 'land', label: 'Draw Land Boundary', shortcut: 'B', icon: LandPlot },
  { id: 'fence', label: 'Draw Fence Barrier', shortcut: 'L', icon: Spline },
  { id: 'delete', label: 'Cut Edge / Delete', shortcut: 'X', icon: Scissors },
  { id: 'stage_main', label: 'Main Stage', shortcut: '1', icon: Radio },
  { id: 'stage_second', label: 'Second Stage', shortcut: '2', icon: Speaker },
  { id: 'stage_tent', label: 'DJ / Tent Stage', shortcut: '3', icon: Tent },
  { id: 'guard_throttle', label: 'Security (Throttle)', shortcut: 'G', icon: Shield },
  { id: 'guard_redirect', label: 'Security (Redirect)', shortcut: 'R', icon: Compass },
  { id: 'ad_spot', label: 'Advertised Spot', shortcut: 'A', icon: Megaphone },
  { id: 'gate_entrance', label: 'Entrance Gate', shortcut: 'I', icon: LogIn },
  { id: 'gate_exit', label: 'Exit Gate', shortcut: 'O', icon: LogOut },
];

export function ToolPalette() {
  const { mode, activeTool, setActiveTool } = useFestivalStore();

  if (mode === 'simulate') {
    return null;
  }

  return (
    <aside className="w-12 shrink-0 border-r border-[#333333] bg-[#252526] py-2 flex flex-col items-center gap-1 overflow-y-auto select-none">
      {TOOLS.map((t, idx) => {
        const Icon = t.icon;
        const active = activeTool === t.id;
        return (
          <div key={t.id} className="w-full flex flex-col items-center">
            {idx === 4 || idx === 7 || idx === 10 ? (
              <div className="w-6 h-px bg-[#363638] my-1" />
            ) : null}
            <button
              onClick={() => setActiveTool(t.id)}
              title={`${t.label} (${t.shortcut})`}
              className={`relative w-9 h-9 rounded-sm flex items-center justify-center transition ${
                active
                  ? 'bg-[#37373a] text-white'
                  : 'text-[#9a9a9e] hover:text-white hover:bg-[#2f2f32]'
              }`}
            >
              {active && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-white rounded-r" />
              )}
              <Icon className="w-4 h-4 stroke-[1.75]" />
              <span className="absolute bottom-0.5 right-0.5 text-[8px] font-mono text-[#76767a]">
                {t.shortcut}
              </span>
            </button>
          </div>
        );
      })}
    </aside>
  );
}
