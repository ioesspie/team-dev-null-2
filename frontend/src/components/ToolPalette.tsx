import { useEffect, useRef, useState } from 'react';
import {
  Compass,
  Crown,
  Hand,
  HeartPulse,
  LandPlot,
  ListOrdered,
  LogOut,
  Megaphone,
  MousePointer2,
  Radio,
  Route,
  Shield,
  ShieldCheck,
  Speaker,
  Spline,
  Tent,
} from 'lucide-react';
import { useFestivalStore } from '../store/useFestivalStore';
import type { EditorTool } from '../types/festival';

interface ToolOption {
  id: EditorTool;
  label: string;
  desc: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface ToolCategory {
  id: string;
  label: string;
  options: ToolOption[];
}

const CATEGORIES: ToolCategory[] = [
  {
    id: 'select',
    label: 'EDIT',
    options: [
      {
        id: 'select',
        label: 'Edit Mode',
        desc: 'Select, move, rotate, resize & reshape',
        shortcut: 'V',
        icon: MousePointer2,
      },
      {
        id: 'pan',
        label: 'Drag to Move',
        desc: 'Click & drag to pan the canvas',
        shortcut: 'H',
        icon: Hand,
      },
    ],
  },
  {
    id: 'draw',
    label: 'DRAW',
    options: [
      {
        id: 'fence',
        label: 'Fence Barrier',
        desc: 'Blocks crowd flow (close loop at start)',
        shortcut: 'L',
        icon: Spline,
      },
      {
        id: 'road',
        label: 'Road / Walkway',
        desc: 'Preferred path over grass · goes under anything',
        shortcut: 'W',
        icon: Route,
      },
      {
        id: 'land',
        label: 'Land Boundary',
        desc: 'Define custom festival site parcel',
        shortcut: 'B',
        icon: LandPlot,
      },
    ],
  },
  {
    id: 'stages',
    label: 'STAGE',
    options: [
      {
        id: 'stage_main',
        label: 'Main Stage',
        desc: 'Large headliner stage deck',
        shortcut: '1',
        icon: Radio,
      },
      {
        id: 'stage_second',
        label: 'Second Stage',
        desc: 'Mid-size support act stage',
        shortcut: '2',
        icon: Speaker,
      },
      {
        id: 'stage_tent',
        label: 'DJ / Tent Stage',
        desc: 'Canopy tent venue',
        shortcut: '3',
        icon: Tent,
      },
      {
        id: 'stage_vip',
        label: 'VIP Stage',
        desc: 'Exclusive stage for VIP attendees only',
        shortcut: '4',
        icon: Crown,
      },
    ],
  },
  {
    id: 'flow',
    label: 'FLOW',
    options: [
      {
        id: 'guard_throttle',
        label: 'Static Guard',
        desc: 'Fixed post · keeps 10–20 ppl in safe queue',
        shortcut: 'G',
        icon: Shield,
      },
      {
        id: 'guard_redirect',
        label: 'Moving Guard',
        desc: 'Dynamic patrol · intercepts bottlenecks',
        shortcut: 'R',
        icon: Compass,
      },
      {
        id: 'guard_medic',
        label: 'Medic',
        desc: 'Patrols route · finds & heals injured attendees',
        shortcut: 'M',
        icon: HeartPulse,
      },
      {
        id: 'ad_spot',
        label: 'Advertised Spot',
        desc: 'Attractor zone to free congested space',
        shortcut: 'A',
        icon: Megaphone,
      },
    ],
  },
  {
    id: 'gates',
    label: 'GATE',
    options: [
      {
        id: 'gate_entrance',
        label: 'Queue',
        desc: 'Draw green node-to-node queue gate (connects to fences)',
        shortcut: 'I',
        icon: ListOrdered,
      },
      {
        id: 'gate_vip',
        label: 'VIP Queue',
        desc: 'Draw gold node-to-node VIP-only queue gate',
        shortcut: 'K',
        icon: ShieldCheck,
      },
      {
        id: 'gate_exit',
        label: 'Exit',
        desc: 'Off-map exit portal · people leave the map',
        shortcut: 'O',
        icon: LogOut,
      },
    ],
  },
];

export function ToolPalette() {
  const { mode, activeTool, setActiveTool } = useFestivalStore();
  const [openCategoryId, setOpenCategoryId] = useState<string | null>(null);
  const [lastUsedByCategory, setLastUsedByCategory] = useState<Record<string, EditorTool>>({
    select: 'select',
    draw: 'fence',
    stages: 'stage_main',
    flow: 'guard_throttle',
    gates: 'gate_entrance',
  });
  const containerRef = useRef<HTMLDivElement>(null);

  // Keep category representative icon synced when user switches tools via hotkeys
  useEffect(() => {
    for (const cat of CATEGORIES) {
      if (cat.options.some((o) => o.id === activeTool)) {
        setLastUsedByCategory((prev) =>
          prev[cat.id] === activeTool ? prev : { ...prev, [cat.id]: activeTool },
        );
        break;
      }
    }
  }, [activeTool]);

  // Close flyout drawer on outside click or Escape
  useEffect(() => {
    if (!openCategoryId) return;
    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpenCategoryId(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenCategoryId(null);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openCategoryId]);

  if (mode === 'simulate') {
    return null;
  }

  return (
    <aside
      ref={containerRef}
      className="relative z-30 w-14 shrink-0 border-r border-[#2e2e32] bg-[#1f1f22] py-2.5 px-1.5 flex flex-col items-center gap-2 select-none"
    >
      {CATEGORIES.map((cat) => {
        const isCatActive = cat.options.some((o) => o.id === activeTool);
        const repId = isCatActive ? activeTool : lastUsedByCategory[cat.id] ?? cat.options[0].id;
        const repOption = cat.options.find((o) => o.id === repId) ?? cat.options[0];
        const Icon = repOption.icon;
        const isOpen = openCategoryId === cat.id;

        return (
          <div key={cat.id} className="relative w-full flex flex-col items-center">
            <button
              type="button"
              onClick={() => {
                setActiveTool(repOption.id);
                setOpenCategoryId(isOpen ? null : cat.id);
              }}
              title={`${repOption.label} (${repOption.shortcut}) — Click for options`}
              className={`relative w-10 h-10 rounded-md flex flex-col items-center justify-center gap-0.5 border transition ${
                isCatActive || isOpen
                  ? 'bg-[#313137] text-white border-[#63636e] shadow-sm'
                  : 'bg-[#161618] text-[#9c9ca4] hover:text-white hover:bg-[#28282d] border-[#2e2e34]'
              }`}
            >
              {isCatActive && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 bg-sky-400 rounded-r" />
              )}
              <Icon className="w-4 h-4 stroke-[1.75]" />
              <span className="text-[7px] font-mono tracking-wider text-[#808084]">
                {cat.label}
              </span>
              {/* Classic CAD/Photoshop bottom-right flyout triangle */}
              <span
                className="absolute bottom-0.5 right-0.5 w-0 h-0 border-l-[4px] border-l-transparent border-b-[4px] border-b-[#7a7a80]"
                aria-hidden="true"
              />
            </button>

            {/* Flyout Popup Drawer */}
            {isOpen && (
              <div className="absolute left-full top-0 ml-2 w-60 rounded-md border border-[#3c3c44] bg-[#202024]/98 backdrop-blur-md shadow-2xl p-1.5 space-y-1 z-50">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-[#7e7e82] border-b border-[#323234]">
                  {cat.label} TOOLS
                </div>
                {cat.options.map((opt) => {
                  const OptIcon = opt.icon;
                  const optActive = activeTool === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setActiveTool(opt.id);
                        setLastUsedByCategory((prev) => ({ ...prev, [cat.id]: opt.id }));
                        setOpenCategoryId(null);
                      }}
                      className={`w-full text-left px-2 py-1.5 rounded-sm flex items-center justify-between gap-2 transition ${
                        optActive
                          ? 'bg-[#3a3a3e] text-white'
                          : 'text-[#cccccc] hover:bg-[#303033] hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <OptIcon className="w-4 h-4 shrink-0 text-[#d4d4d4]" />
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium truncate">{opt.label}</div>
                          <div className="text-[9.5px] text-[#8a8a8e] truncate">{opt.desc}</div>
                        </div>
                      </div>
                      <kbd className="shrink-0 px-1.5 py-0.5 rounded-sm bg-[#1e1e1e] border border-[#3c3c40] text-[9px] font-mono text-[#a0a0a4]">
                        {opt.shortcut}
                      </kbd>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </aside>
  );
}
