import { FastForward, Pause, Play, Radio } from 'lucide-react';
import { BOTTLENECK_TICK, DENSITY_THRESHOLDS } from '../constants';
import { useLiveStore } from '../state/useLiveStore';

/**
 * Bottom NLE-style Timeline covering 20:00 -> 23:30:
 * - Attendance sparkline + Peak-density sparkline
 * - Scrubber with 21:35 bottleneck marker
 * - Play/Pause (Space), 0.5x / 1x / 2x speed, +5 min jump
 * - Clear Historical vs Live Follow distinction in LIVE mode
 */
export function TimelineBar() {
  const summaries = useLiveStore((s) => s.summaries);
  const currentTickIndex = useLiveStore((s) => s.currentTickIndex);
  const currentTick = useLiveStore((s) => s.currentTick);
  const isPlaying = useLiveStore((s) => s.isPlaying);
  const playbackSpeed = useLiveStore((s) => s.playbackSpeed);
  const dataMode = useLiveStore((s) => s.dataMode);
  const liveFollowLatest = useLiveStore((s) => s.liveFollowLatest);

  const togglePlay = useLiveStore((s) => s.togglePlay);
  const setPlaybackSpeed = useLiveStore((s) => s.setPlaybackSpeed);
  const seekToIndex = useLiveStore((s) => s.seekToIndex);
  const stepForward = useLiveStore((s) => s.stepForward);
  const setLiveFollowLatest = useLiveStore((s) => s.setLiveFollowLatest);

  const count = Math.max(1, summaries.length);
  const maxAtt = Math.max(1, ...summaries.map((s) => s.totalAttendance));
  const maxPeak = Math.max(6.0, ...summaries.map((s) => s.peakDensity));

  const svgW = 500;
  const svgH = 34;

  const attPoints = summaries
    .map((s, idx) => {
      const x = count > 1 ? (idx / (count - 1)) * svgW : 0;
      const y = svgH - (s.totalAttendance / maxAtt) * (svgH - 6) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const peakPoints = summaries
    .map((s, idx) => {
      const x = count > 1 ? (idx / (count - 1)) * svgW : 0;
      const y = svgH - (s.peakDensity / maxPeak) * (svgH - 6) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const critLineY = svgH - (DENSITY_THRESHOLDS.CRITICAL / maxPeak) * (svgH - 6) - 2;
  const cursorX = count > 1 ? (currentTickIndex / (count - 1)) * svgW : 0;

  const bottleneckIdx = summaries.findIndex((s) => s.tick === BOTTLENECK_TICK);
  const bottleneckX =
    bottleneckIdx >= 0 && count > 1 ? (bottleneckIdx / (count - 1)) * svgW : null;

  const isHistoricalLive = dataMode === 'live' && !liveFollowLatest;

  return (
    <footer className="h-16 shrink-0 border-t border-[#2e2e32] bg-[#1f1f22] px-3 flex items-center gap-3 select-none">
      {/* Transport Controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={togglePlay}
          title="Play / Pause (Space)"
          className={`px-2.5 py-1 rounded-sm text-[11px] font-medium flex items-center gap-1.5 border transition ${
            isPlaying
              ? 'bg-[#333336] text-white border-[#555558]'
              : 'bg-[#e5e5e7] text-[#141416] border-[#e5e5e7]'
          }`}
        >
          {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
          {isPlaying ? 'Pause' : 'Play'}
        </button>

        <div className="flex items-center rounded-sm bg-[#161618] border border-[#34343a] p-0.5">
          {([0.5, 1, 2] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => setPlaybackSpeed(sp)}
              className={`px-1.5 py-0.5 text-[10px] rounded-sm font-mono transition ${
                playbackSpeed === sp
                  ? 'bg-[#45454a] text-white'
                  : 'text-[#8a8a8e] hover:text-white'
              }`}
            >
              {sp}×
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void stepForward(1)}
          title="Jump +5 minutes (next tick)"
          className="px-2 py-1 rounded-sm bg-[#161618] border border-[#34343a] text-[10px] font-mono text-[#d4d4d4] hover:text-white hover:border-[#55555c] flex items-center gap-1"
        >
          <FastForward className="w-3 h-3" />
          +5m
        </button>
      </div>

      {/* Sparklines & Scrubber */}
      <div className="flex-1 min-w-0 flex flex-col gap-0.5">
        <div className="flex items-center justify-between text-[10px] font-mono text-[#8a8a8e]">
          <div className="flex items-center gap-3">
            <span>{summaries[0]?.festivalTime ?? '20:00'}</span>
            <span className="flex items-center gap-1 text-sky-400">
              <i className="w-2 h-0.5 bg-sky-400 inline-block" /> Attendance
            </span>
            <span className="flex items-center gap-1 text-amber-400">
              <i className="w-2 h-0.5 bg-amber-400 inline-block" /> Peak ppl/m²
            </span>
            {bottleneckIdx >= 0 && (
              <button
                type="button"
                onClick={() => void seekToIndex(bottleneckIdx)}
                className="text-red-400 hover:text-red-300 underline decoration-dotted"
                title="Jump to 21:35 Headliner Bottleneck"
              >
                21:35 C2 Surge
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {isHistoricalLive && (
              <button
                type="button"
                onClick={() => setLiveFollowLatest(true)}
                className="px-1.5 py-0.5 rounded-sm bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 flex items-center gap-1 hover:bg-emerald-500/30"
              >
                <Radio className="w-2.5 h-2.5 animate-pulse" />
                Jump to Live
              </button>
            )}
            <span className="text-white font-semibold">
              {currentTick?.festivalTime ?? '20:00'}
            </span>
            <span>{summaries[summaries.length - 1]?.festivalTime ?? '23:30'}</span>
          </div>
        </div>

        <div className="relative h-9 flex items-center">
          {summaries.length > 1 && (
            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full pointer-events-none rounded-sm bg-[#161618] border border-[#2e2e34]"
            >
              {/* 5.0 ppl/m² critical threshold line */}
              <line
                x1={0}
                x2={svgW}
                y1={critLineY}
                y2={critLineY}
                stroke="rgba(239,68,68,0.35)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              {/* 21:35 bottleneck marker */}
              {bottleneckX !== null && (
                <line
                  x1={bottleneckX}
                  x2={bottleneckX}
                  y1={0}
                  y2={svgH}
                  stroke="rgba(239,68,68,0.55)"
                  strokeWidth="1.2"
                />
              )}
              {/* Attendance sparkline */}
              <polyline
                fill="none"
                stroke="#38bdf8"
                strokeWidth="1.3"
                strokeOpacity="0.7"
                points={attPoints}
              />
              {/* Peak density sparkline */}
              <polyline
                fill="none"
                stroke="#f59e0b"
                strokeWidth="1.5"
                points={peakPoints}
              />
              {/* Playhead */}
              <line
                x1={cursorX}
                x2={cursorX}
                y1={0}
                y2={svgH}
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            </svg>
          )}
          <input
            type="range"
            aria-label="Festival timeline scrubber"
            min={0}
            max={Math.max(0, count - 1)}
            step={1}
            value={currentTickIndex}
            onChange={(e) => void seekToIndex(Number(e.target.value))}
            className="relative z-10 w-full opacity-0 hover:opacity-40 cursor-pointer h-full"
          />
        </div>
      </div>

      {/* Mode Badge (Historical Playback vs Live Stream) */}
      <div className="shrink-0 text-right font-mono text-[10px] min-w-[96px]">
        <div
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm border ${
            dataMode === 'live' && liveFollowLatest
              ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
              : dataMode === 'live'
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                : 'bg-[#161618] border-[#34343a] text-[#9e9ea4]'
          }`}
        >
          {dataMode === 'live' && liveFollowLatest
            ? 'LIVE STREAM'
            : dataMode === 'live'
              ? 'HISTORICAL'
              : dataMode === 'replay'
                ? 'REPLAY NPY'
                : 'MOCK SIM'}
        </div>
        <div className="text-[#7a7a7e] mt-0.5">
          Tick {currentTick?.tick ?? 0} / {Math.max(0, count - 1)}
        </div>
      </div>
    </footer>
  );
}
