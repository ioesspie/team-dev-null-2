import { FastForward, Pause, Play, Radio } from 'lucide-react';
import type { DataMode, TimelineSparkPoint } from '../types/contracts';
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
  dataMode?: DataMode;
  followLive?: boolean;
  onToggleFollowLive?: () => void;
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
  dataMode = 'mock',
  followLive = false,
  onToggleFollowLive,
}: TimelineScrubberProps) {
  const minT = timeline.length > 0 ? timeline[0] : 0;
  const maxT = timeline.length > 0 ? timeline[timeline.length - 1] : dataMode === 'live' ? 0 : 210 * 60;
  const span = Math.max(1, maxT - minT);
  const isLiveShort = dataMode === 'live' && span < 600;
  const sliderStep = isLiveShort ? 1 : 60;
  const progressPct =
    maxT <= minT ? 100 : Math.min(100, Math.max(0, ((currentTimeS - minT) / span) * 100));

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
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-[min(92%,780px)] rounded-2xl bg-[#121216]/90 backdrop-blur-xl border border-white/[0.12] px-4 py-2.5 shadow-[0_16px_48px_rgba(0,0,0,0.7)] select-none">
      <div className="flex items-center gap-3">
        {/* Play / Pause */}
        <button
          type="button"
          onClick={onTogglePlay}
          title="Play / Pause Timeline (Space)"
          className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center transition-all cursor-pointer ${
            isPlaying
              ? 'bg-white text-[#09090B] shadow-[0_0_18px_rgba(255,255,255,0.3)]'
              : 'bg-white/[0.08] text-white hover:bg-white hover:text-[#09090B] border border-white/[0.1]'
          }`}
        >
          {isPlaying ? (
            <Pause className="w-3.5 h-3.5 fill-current" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
          )}
        </button>

        {/* Speed Selector */}
        <div className="flex items-center p-0.5 rounded-full bg-[#09090B] border border-white/[0.08] shrink-0">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => onChangeSpeed(s)}
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono tabular-nums transition-all cursor-pointer ${
                speed === s
                  ? 'bg-white text-[#09090B] font-semibold'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {s}x
            </button>
          ))}
        </div>

        {/* Follow Live Toggle (LIVE mode) OR +5 min Quick-Jump Button */}
        {dataMode === 'live' && onToggleFollowLive ? (
          <button
            type="button"
            onClick={onToggleFollowLive}
            title={
              followLive
                ? 'Tracking live Rust simulator head automatically'
                : 'Click to jump to live head and follow real-time simulation updates'
            }
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono font-semibold transition-all cursor-pointer shrink-0 ${
              followLive
                ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30'
                : 'bg-[#1C1C20] border-white/[0.12] text-zinc-300 hover:text-white hover:border-emerald-400/40'
            }`}
          >
            <Radio className={`w-3 h-3 ${followLive ? 'text-emerald-400 animate-pulse' : 'text-zinc-400'}`} />
            <span>{followLive ? 'LIVE' : 'Follow Live'}</span>
          </button>
        ) : (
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
        )}

        {/* Current Time Readout */}
        <div className="w-14 text-right font-mono text-[13px] font-semibold text-white tabular-nums shrink-0">
          {isLiveShort ? `T+${Math.round(currentTimeS)}s` : formatFestivalTime(currentTimeS, gatesOpenMin)}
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
              max={Math.max(minT, maxT)}
              step={sliderStep}
              value={Math.min(Math.max(currentTimeS, minT), Math.max(minT, maxT))}
              onChange={(e) => onSeek(Number(e.target.value))}
              className="tw-slider relative z-10 w-full h-full opacity-95"
            />
          </div>

          {/* Clickable Milestone Markers */}
          {isLiveShort ? (
            <div className="flex items-center justify-between text-[9px] font-mono text-zinc-500">
              <span>Start (T+{Math.round(minT)}s)</span>
              <span className="text-zinc-400">
                {timeline.length} live frame{timeline.length === 1 ? '' : 's'} buffered
              </span>
              <button
                type="button"
                onClick={() => onSeek(maxT)}
                className={`hover:text-zinc-200 transition-colors cursor-pointer ${
                  followLive ? 'text-emerald-300 font-semibold' : ''
                }`}
              >
                Live Head (T+{Math.round(maxT)}s)
              </button>
            </div>
          ) : (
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
          )}
        </div>
      </div>
    </div>
  );
}
