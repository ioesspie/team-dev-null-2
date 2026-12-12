import { FastForward, Pause, Play } from 'lucide-react';
import type { TimelineSparkPoint } from '../types/contracts';
import { formatFestivalTime } from '../utils/format';

interface TimelineScrubberProps {
  timeline: number[];
  currentTimeS: number;
  onSeek: (t: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  speed: 0.5 | 1 | 2;
  onChangeSpeed: (s: 0.5 | 1 | 2) => void;
  onJumpPlus5Min: () => void;
  sparkline: TimelineSparkPoint[];
  gatesOpenMin?: number;
}

const SPEEDS: (0.5 | 1 | 2)[] = [0.5, 1, 2];

const DEMO_MARKERS: { label: string; t: number }[] = [
  { label: '20:00 Gates', t: 0 },
  { label: '20:30 Warmup', t: 30 * 60 },
  { label: '21:30 Headliner', t: 90 * 60 },
  { label: '22:30 Sunset', t: 150 * 60 },
  { label: '23:30 Egress', t: 210 * 60 },
];

export function TimelineScrubber({
  timeline,
  currentTimeS,
  onSeek,
  isPlaying,
  onTogglePlay,
  speed,
  onChangeSpeed,
  onJumpPlus5Min,
  sparkline,
  gatesOpenMin = 20 * 60,
}: TimelineScrubberProps) {
  const minT = timeline.length > 0 ? timeline[0] : 0;
  const maxT = timeline.length > 0 ? timeline[timeline.length - 1] : 210 * 60;
  const span = Math.max(1, maxT - minT);
  const progressPct = Math.min(100, Math.max(0, ((currentTimeS - minT) / span) * 100));

  // Build SVG sparkline path from sparkline peakPpm2 values
  const sparkW = 360;
  const sparkH = 22;
  const maxPeak = Math.max(6.0, ...sparkline.map((p) => p.peakPpm2));

  const sparkPath =
    sparkline.length > 1
      ? sparkline
          .map((pt, i) => {
            const x = ((pt.t - minT) / span) * sparkW;
            const y = sparkH - Math.min(1, pt.peakPpm2 / maxPeak) * (sparkH - 3) - 1.5;
            return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ')
      : '';

  const sparkArea =
    sparkline.length > 1
      ? `${sparkPath} L${sparkW},${sparkH} L0,${sparkH} Z`
      : '';

  return (
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-[min(92%,780px)] rounded-xl bg-[#141416]/90 backdrop-blur-md border border-white/[0.11] px-3.5 py-2.5 shadow-2xl select-none">
      <div className="flex items-center gap-3">
        {/* Play / Pause */}
        <button
          type="button"
          onClick={onTogglePlay}
          title="Play / Pause Timeline (Space)"
          className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
            isPlaying
              ? 'bg-white text-[#09090B]'
              : 'bg-[#1C1C20] text-white hover:bg-white hover:text-[#09090B] border border-white/[0.1]'
          }`}
        >
          {isPlaying ? (
            <Pause className="w-3.5 h-3.5 fill-current" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
          )}
        </button>

        {/* Speed Selector */}
        <div className="flex items-center p-0.5 rounded-md bg-[#0C0C0E] border border-white/[0.08] shrink-0">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onChangeSpeed(s)}
              className={`px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono tabular-nums transition-colors cursor-pointer ${
                speed === s
                  ? 'bg-white text-[#09090B] font-semibold'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {s}x
            </button>
          ))}
        </div>

        {/* Prominent +5 min Quick-Jump Button (critical for live demo route recalculation) */}
        <button
          type="button"
          onClick={onJumpPlus5Min}
          disabled={currentTimeS >= maxT}
          title="Jump forward 5 simulated minutes to observe crowd shift & ambulance rerouting"
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gradient-to-r from-cyan-500/20 to-orange-500/20 hover:from-cyan-500/30 hover:to-orange-500/30 border border-cyan-400/40 text-[11px] font-mono font-semibold text-white transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <FastForward className="w-3 h-3 text-cyan-300" />
          <span>+5 min</span>
        </button>

        {/* Current Time Readout */}
        <div className="w-12 text-right font-mono text-[13px] font-semibold text-white tabular-nums shrink-0">
          {formatFestivalTime(currentTimeS, gatesOpenMin)}
        </div>

        {/* Sparkline + Scrubbable Slider Track */}
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <div className="relative h-[24px] w-full flex items-end">
            {/* Inline Crowd Density Sparkline */}
            {sparkline.length > 1 && (
              <svg
                viewBox={`0 0 ${sparkW} ${sparkH}`}
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                <defs>
                  <linearGradient id="twSparkGrad" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.35" />
                    <stop offset="46%" stopColor="#EF4444" stopOpacity="0.45" />
                    <stop offset="75%" stopColor="#F97316" stopOpacity="0.4" />
                    <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.3" />
                  </linearGradient>
                  <linearGradient id="twSparkStroke" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#06B6D4" />
                    <stop offset="46%" stopColor="#EF4444" />
                    <stop offset="75%" stopColor="#F97316" />
                    <stop offset="100%" stopColor="#F59E0B" />
                  </linearGradient>
                </defs>
                <path d={sparkArea} fill="url(#twSparkGrad)" />
                <path
                  d={sparkPath}
                  fill="none"
                  stroke="url(#twSparkStroke)"
                  strokeWidth="1.4"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
            )}

            {/* Vertical Playhead Line */}
            <div
              className="absolute top-0 bottom-0 w-px bg-white/80 pointer-events-none"
              style={{ left: `${progressPct}%` }}
            />

            {/* Accessible Range Input */}
            <input
              type="range"
              aria-label="Festival Timeline Scrubber"
              min={minT}
              max={maxT}
              step={60}
              value={currentTimeS}
              onChange={(e) => onSeek(Number(e.target.value))}
              className="tw-slider relative z-10 w-full h-full opacity-95"
            />
          </div>

          {/* Clickable Milestone Markers */}
          <div className="flex items-center justify-between text-[9px] font-mono text-zinc-500">
            {DEMO_MARKERS.map((m) => {
              const active = Math.abs(currentTimeS - m.t) <= 180;
              return (
                <button
                  key={m.t}
                  type="button"
                  onClick={() => onSeek(m.t)}
                  className={`hover:text-zinc-200 transition-colors cursor-pointer ${
                    active ? 'text-cyan-300 font-semibold' : ''
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
