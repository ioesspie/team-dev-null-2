import { useEffect, useRef, useState } from 'react';
import {
  Car,
  Coffee,
  Compass,
  Crown,
  Cross,
  DoorOpen,
  FerrisWheel,
  Gamepad2,
  Hand,
  HeartPulse,
  LandPlot,
  Layers,
  ListOrdered,
  LogOut,
  Megaphone,
  MousePointer2,
  Radio,
  Route,
  Shield,
  ShieldCheck,
  Siren,
  Sparkles,
  Speaker,
  Spline,
  Tent,
  Utensils,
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
  noDrawer?: boolean;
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
      {
        id: 'zone',
        label: 'Zone Area',
        desc: 'Draw colored & named zones inside the land (snap to nodes/edges)',
        shortcut: 'Z',
        icon: Layers,
      },
    ],
  },
  {
    id: 'gates',
    label: 'GATES',
    options: [
      {
        id: 'gate_spawn',
        label: 'Spawn Point',
        desc: 'Where people arrive · set arrivals/sec in the inspector',
        shortcut: 'E',
        icon: DoorOpen,
      },
      {
        id: 'gate_parking',
        label: 'Parking Spot',
        desc: 'Car park lot · attendees arrive from here and return at closing hours',
        shortcut: 'C',
        icon: Car,
      },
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
  {
    id: 'stages',
    label: 'STAGES',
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
    id: 'helpers',
    label: 'HELPER',
    options: [
      {
        id: 'guard_redirect',
        label: 'Patrol',
        desc: 'Security guard · switch Moving / Static while placing',
        shortcut: 'R',
        icon: Shield,
      },
      {
        id: 'guard_medic_alarm',
        label: 'Medic',
        desc: 'First-aid responder · switch Alarm / Patrol / Static while placing',
        shortcut: 'M',
        icon: HeartPulse,
      },
    ],
  },
  {
    id: 'ads',
    label: 'ADS',
    noDrawer: true,
    options: [
      {
        id: 'ad_spot',
        label: 'Advertised Spot',
        desc: 'Short-stay sponsor booth that relieves congestion',
        shortcut: 'A',
        icon: Megaphone,
      },
    ],
  },
  {
    id: 'fun',
    label: 'FUN',
    options: [
      {
        id: 'fun_ferris',
        label: 'Ferris Wheel',
        desc: 'Iconic festival ride · big enjoyment boost',
        shortcut: 'F',
        icon: FerrisWheel,
      },
      {
        id: 'fun_arcade',
        label: 'Arcade / Games',
        desc: 'Interactive games booth · draws crowds & boosts fun',
        shortcut: 'J',
        icon: Gamepad2,
      },
      {
        id: 'fun_food',
        label: 'Food & Drinks',
        desc: 'Festival food court · boosts enjoyment & calms crowd',
        shortcut: 'N',
        icon: Utensils,
      },
      {
        id: 'fun_chill',
        label: 'Chill Lounge',
        desc: 'Relaxing hangout · relieves stress for peaceful fans',
        shortcut: 'C',
        icon: Coffee,
      },
      {
        id: 'fun_custom',
        label: 'Custom Attraction',
        desc: 'Design your own: name, capacity, ride time, colour',
        shortcut: 'X',
        icon: Sparkles,
      },
    ],
  },
];

const isPatrolTool = (t: EditorTool) => t === 'guard_redirect' || t === 'guard_throttle';
const isMedicTool = (t: EditorTool) =>
  t === 'guard_medic' ||
  t === 'guard_medic_alarm' ||
  t === 'guard_medic_patrol' ||
  t === 'guard_medic_static';

export function ToolPalette() {
  const { mode, activeTool, setActiveTool } = useFestivalStore();
  const [openCategoryId, setOpenCategoryId] = useState<string | null>(null);
  const [lastUsedByCategory, setLastUsedByCategory] = useState<Record<string, EditorTool>>({
    select: 'select',
    draw: 'fence',
    gates: 'gate_entrance',
    stages: 'stage_main',
    helpers: 'guard_redirect',
    ads: 'ad_spot',
    fun: 'fun_ferris',
  });
  const containerRef = useRef<HTMLDivElement>(null);

  // Keep category representative icon synced when user switches tools via hotkeys or placement pills
  useEffect(() => {
    const normalized: EditorTool = isPatrolTool(activeTool)
      ? 'guard_redirect'
      : isMedicTool(activeTool)
        ? 'guard_medic_alarm'
        : activeTool;
    for (const cat of CATEGORIES) {
      if (cat.options.some((o) => o.id === normalized)) {
        setLastUsedByCategory((prev) =>
          prev[cat.id] === normalized ? prev : { ...prev, [cat.id]: normalized },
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
      className="relative z-30 w-14 shrink-0 border-r border-white/[0.08] bg-[#121216] py-2.5 px-1.5 flex flex-col items-center gap-2 select-none"
    >
      {CATEGORIES.map((cat) => {
        const normalizedActive: EditorTool = isPatrolTool(activeTool)
          ? 'guard_redirect'
          : isMedicTool(activeTool)
            ? 'guard_medic_alarm'
            : activeTool;
        const isCatActive = cat.options.some((o) => o.id === normalizedActive);
        const repId = isCatActive
          ? normalizedActive
          : lastUsedByCategory[cat.id] ?? cat.options[0].id;
        const repOption = cat.options.find((o) => o.id === repId) ?? cat.options[0];
        const Icon =
          cat.id === 'helpers' && isCatActive
            ? activeTool === 'guard_throttle'
              ? Shield
              : activeTool === 'guard_redirect'
                ? Compass
                : activeTool === 'guard_medic_static'
                  ? Cross
                  : activeTool === 'guard_medic_patrol'
                    ? HeartPulse
                    : Siren
            : repOption.icon;
        const isOpen = openCategoryId === cat.id;
        const hasDrawer = !cat.noDrawer && cat.options.length > 1;

        return (
          <div key={cat.id} className="relative w-full flex flex-col items-center">
            <button
              type="button"
              onClick={() => {
                setActiveTool(repOption.id);
                setOpenCategoryId(hasDrawer ? (isOpen ? null : cat.id) : null);
              }}
              title={
                hasDrawer
                  ? `${repOption.label} (${repOption.shortcut}) — Click for options`
                  : `${repOption.label} (${repOption.shortcut})`
              }
              className={`relative w-10 h-10 rounded-lg flex flex-col items-center justify-center gap-0.5 border transition-all cursor-pointer ${
                isCatActive || isOpen
                  ? 'bg-white/[0.1] text-white border-cyan-400/40 shadow-[0_0_16px_rgba(6,182,212,0.14)]'
                  : 'bg-[#09090B]/70 text-zinc-400 hover:text-white hover:bg-white/[0.06] border-white/[0.07]'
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
              {hasDrawer && (
                <span
                  className="absolute bottom-0.5 right-0.5 w-0 h-0 border-l-[4px] border-l-transparent border-b-[4px] border-b-[#7a7a80]"
                  aria-hidden="true"
                />
              )}
            </button>

            {/* Flyout Popup Drawer */}
            {hasDrawer && isOpen && (
              <div className="tw-drawer-pop absolute left-full top-0 ml-2 w-60 rounded-xl border border-white/[0.12] bg-[#121216]/96 backdrop-blur-xl shadow-2xl p-1.5 space-y-1 z-50">
                <div className="px-2 py-1 text-[9px] font-mono uppercase tracking-wider text-[#7e7e82] border-b border-[#323234]">
                  {cat.label} TOOLS
                </div>
                {cat.options.map((opt) => {
                  const OptIcon = opt.icon;
                  const optActive = normalizedActive === opt.id;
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
