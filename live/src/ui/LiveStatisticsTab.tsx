import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  Film,
  Image as ImageIcon,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useLiveStore } from '../state/useLiveStore';

const STATS_BASE_URL = (
  import.meta.env.VITE_LIVE_API_BASE_URL || 'http://localhost:8000'
).replace(/\/+$/, '');

type SafetyLevel = 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'CRITICAL';

interface LiveStatsPayload {
  tick: number;
  year: string;
  source?: string;
  vision_mode: string;
  llm_mode: string;
  venue_layout: Record<string, unknown>;
  metrics: {
    total_headcount: number;
    mean_density_p_m2: number;
    peak_density_p_m2: number;
    p95_density_p_m2: number;
    overall_safety_level: SafetyLevel;
    crush_risk_score: number;
    evacuation_clearance_min: number;
    zone_metrics: {
      asset_id: string;
      asset_name: string;
      asset_type: string;
      total_headcount: number;
      peak_density_p_m2: number;
      safety_level: SafetyLevel;
      utilization_pct: number;
    }[];
    hotspots: {
      id: string;
      density_p_m2: number;
      safety_level: SafetyLevel;
      message: string;
    }[];
  };
  safety_report: {
    passed: boolean;
    score_0_to_100: number;
    violations: { rule_id: string; message: string }[];
    warnings: { rule_id: string; message: string }[];
    exit_coverage_pct: number;
    total_exit_throughput_per_min: number;
  };
}

interface CopilotResponse {
  reply: string;
  mode: string;
  actions: { action_type: string; rationale: string }[];
}

const LEVEL_BADGE: Record<SafetyLevel, string> = {
  GREEN: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  YELLOW: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  ORANGE: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
  RED: 'bg-red-500/15 text-red-300 border-red-500/40',
  CRITICAL: 'bg-rose-600/25 text-rose-200 border-rose-500/60',
};

export function LiveStatisticsTab({ tick }: { tick: number }) {
  const venue = useLiveStore((s) => s.venue);
  const selectedCameraId = useLiveStore((s) => s.selectedCameraId);
  const setDataMode = useLiveStore((s) => s.setDataMode);
  const dataMode = useLiveStore((s) => s.dataMode);

  const [data, setData] = useState<LiveStatsPayload | null>(null);
  const [copilot, setCopilot] = useState<CopilotResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Video / Image ONNX Live Feed state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaKind, setMediaKind] = useState<'image' | 'video' | null>(null);
  const [targetScope, setTargetScope] = useState<'full' | 'camera'>('full');
  const [streamingVideo, setStreamingVideo] = useState(false);
  const [ingestBusy, setIngestBusy] = useState(false);
  const [ingestStatus, setIngestStatus] = useState<string | null>(null);

  const selectedCam =
    venue.cameras.find((c) => c.id === selectedCameraId) ?? venue.cameras[0];

  const fetchStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const clampedTick = Math.max(0, Math.min(1000, Math.floor(tick)));
      const res = await fetch(`${STATS_BASE_URL}/api/live/stats?year=2026&tick=${clampedTick}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Statistics API unavailable');
    } finally {
      setLoading(false);
    }
  }, [tick]);

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  // Clean up object URL on unmount/change
  useEffect(() => {
    return () => {
      if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    };
  }, [mediaUrl]);

  const sendBlobToOnnx = useCallback(
    async (blob: Blob, filename = 'frame.jpg') => {
      setIngestBusy(true);
      try {
        const form = new FormData();
        form.append('image', blob, filename);
        if (targetScope === 'camera' && selectedCam) {
          form.append('bbox', selectedCam.bbox.join(','));
          form.append('camera_id', selectedCam.id);
        }
        const res = await fetch(`${STATS_BASE_URL}/api/live/ingest-frame`, {
          method: 'POST',
          body: form,
        });
        if (!res.ok) throw new Error(`Ingest HTTP ${res.status}`);
        const out = await res.json();
        setIngestStatus(
          `ONNX tick #${out.tick} · ${out.density?.summary?.total_attendance?.toLocaleString() ?? 0} ppl · peak ${out.density?.summary?.peak_density_ppl_m2 ?? 0} p/m²`,
        );
        if (dataMode !== 'live') {
          setDataMode('live');
        }
        await fetchStats();
      } catch (err) {
        setIngestStatus(err instanceof Error ? err.message : 'Frame ingest failed');
      } finally {
        setIngestBusy(false);
      }
    },
    [targetScope, selectedCam, dataMode, setDataMode, fetchStats],
  );

  // Capture & send 1 frame per second while video is streaming
  useEffect(() => {
    if (!streamingVideo || mediaKind !== 'video') return;
    const id = window.setInterval(() => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.paused || video.ended || video.videoWidth === 0) return;
      canvas.width = Math.min(640, video.videoWidth);
      canvas.height = Math.round((canvas.width / video.videoWidth) * video.videoHeight);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (blob) void sendBlobToOnnx(blob, 'video-frame.jpg');
        },
        'image/jpeg',
        0.82,
      );
    }, 1100);
    return () => window.clearInterval(id);
  }, [streamingVideo, mediaKind, sendBlobToOnnx]);

  const handleFileChange = (file: File | undefined) => {
    if (!file) return;
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    const url = URL.createObjectURL(file);
    setMediaUrl(url);
    if (file.type.startsWith('video/')) {
      setMediaKind('video');
      setStreamingVideo(true);
      setIngestStatus('Video loaded — streaming frames to ONNX…');
    } else {
      setMediaKind('image');
      setStreamingVideo(false);
      void sendBlobToOnnx(file, file.name);
    }
  };

  const handleSyncRustSim = async () => {
    setIngestBusy(true);
    try {
      const res = await fetch(`${STATS_BASE_URL}/api/live/sync-sim`, { method: 'POST' });
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(msg || `HTTP ${res.status}`);
      }
      const out = await res.json();
      setIngestStatus(
        `Synced Rust Sim · ${out.summary?.total_attendance?.toLocaleString() ?? 0} ppl · peak ${out.summary?.peak_density_ppl_m2 ?? 0} p/m²`,
      );
      if (dataMode !== 'live') setDataMode('live');
      await fetchStats();
    } catch (err) {
      setIngestStatus(
        err instanceof Error ? err.message : 'Rust sim (:3001) not reachable',
      );
    } finally {
      setIngestBusy(false);
    }
  };

  const handleResetLive = async () => {
    setStreamingVideo(false);
    await fetch(`${STATS_BASE_URL}/api/live/reset`, { method: 'POST' }).catch(() => {});
    setIngestStatus('Reset to seeded venue ticks');
    await fetchStats();
  };

  const handleCopilot = async () => {
    if (!data) return;
    setCopilotLoading(true);
    try {
      const res = await fetch(`${STATS_BASE_URL}/api/copilot/cad`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          venue_layout: data.venue_layout,
          metrics: data.metrics,
          prompt: 'Summarize active crush risks and propose immediate crowd-control actions.',
        }),
      });
      if (!res.ok) throw new Error(`Copilot HTTP ${res.status}`);
      setCopilot(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Copilot failed');
    } finally {
      setCopilotLoading(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Live Video / Image ONNX Feed Ingest */}
      <div className="rounded-sm border border-cyan-500/35 bg-[#121920] p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5" />
            Live ONNX Feed
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTargetScope('full')}
              className={`px-1.5 py-0.5 rounded text-[9px] font-mono ${
                targetScope === 'full'
                  ? 'bg-cyan-400 text-[#09090b] font-semibold'
                  : 'bg-[#1c252e] text-zinc-400 hover:text-white'
              }`}
            >
              Full Map
            </button>
            <button
              type="button"
              onClick={() => setTargetScope('camera')}
              className={`px-1.5 py-0.5 rounded text-[9px] font-mono ${
                targetScope === 'camera'
                  ? 'bg-cyan-400 text-[#09090b] font-semibold'
                  : 'bg-[#1c252e] text-zinc-400 hover:text-white'
              }`}
              title={selectedCam ? `Project onto ${selectedCam.name}` : 'Project onto selected camera'}
            >
              Cam Zone
            </button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*,image/*"
          className="hidden"
          onChange={(e) => handleFileChange(e.target.files?.[0])}
        />
        <canvas ref={canvasRef} className="hidden" />

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={ingestBusy}
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-sm bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-500/40 text-cyan-100 text-[10px] font-medium disabled:opacity-50"
          >
            <Upload className="w-3 h-3" />
            Video / Photo
          </button>
          <button
            type="button"
            onClick={() => void handleSyncRustSim()}
            disabled={ingestBusy}
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-sm bg-[#1f242c] hover:bg-[#2a313c] border border-white/10 text-zinc-200 text-[10px] font-medium disabled:opacity-50"
            title="Pull live heatmap from Rust simulator (:3001)"
          >
            <Cpu className="w-3 h-3 text-emerald-400" />
            Sync Sim
          </button>
        </div>

        {mediaUrl && mediaKind === 'video' && (
          <div className="space-y-1.5">
            <video
              ref={videoRef}
              src={mediaUrl}
              autoPlay
              loop
              muted
              playsInline
              className="w-full h-28 object-cover rounded border border-white/10 bg-black"
            />
            <div className="flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => {
                  const v = videoRef.current;
                  if (!v) return;
                  if (streamingVideo) {
                    v.pause();
                    setStreamingVideo(false);
                  } else {
                    void v.play();
                    setStreamingVideo(true);
                  }
                }}
                className="flex-1 flex items-center justify-center gap-1 py-1 rounded bg-[#1d2833] hover:bg-[#263544] text-[10px] text-cyan-200 font-mono"
              >
                {streamingVideo ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                {streamingVideo ? 'Pause Stream' : 'Resume Stream'}
              </button>
              <button
                type="button"
                onClick={() => void handleResetLive()}
                className="px-2 py-1 rounded bg-[#252529] hover:bg-[#323238] text-[10px] text-zinc-300"
                title="Reset live feed"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {mediaUrl && mediaKind === 'image' && (
          <div className="relative">
            <img
              src={mediaUrl}
              alt="Uploaded aerial frame"
              className="w-full h-24 object-cover rounded border border-white/10"
            />
            <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-mono text-cyan-300 flex items-center gap-1">
              <ImageIcon className="w-2.5 h-2.5" /> ONNX frame
            </span>
          </div>
        )}

        {ingestStatus && (
          <div className="text-[10px] font-mono text-cyan-200/90 leading-snug truncate" title={ingestStatus}>
            {ingestStatus}
          </div>
        )}
      </div>

      {error && !data && (
        <div className="rounded-sm border border-amber-500/35 bg-amber-950/20 p-3 text-[11px] text-amber-200 space-y-2">
          <div className="font-semibold">Statistics backend offline ({STATS_BASE_URL})</div>
          <div className="text-[10px] text-amber-200/80">{error}</div>
          <button
            type="button"
            onClick={() => void fetchStats()}
            className="px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 text-[10px] font-mono"
          >
            Retry
          </button>
        </div>
      )}

      {data && (
        <>
          {/* Header + Mode Badges */}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-[9px] font-mono uppercase text-cyan-300">
                vision:{data.vision_mode}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-zinc-700/40 border border-zinc-600/40 text-[9px] font-mono uppercase text-zinc-300">
                {data.source || 'seeded'} · #{data.tick}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void fetchStats()}
              disabled={loading}
              className="p-1 rounded bg-[#27272c] hover:bg-[#34343b] text-[#b4b4bc] hover:text-white disabled:opacity-40"
              title="Refresh statistics"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {/* CAD Safety Audit + Fruin Level */}
          <div className="rounded-sm border border-[#363638] bg-[#18181b] p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                {data.safety_report.passed ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-red-400" />
                )}
                <span className="text-xs font-semibold text-white">
                  CAD Safety {Math.round(data.safety_report.score_0_to_100)}/100
                </span>
              </div>
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${
                  LEVEL_BADGE[data.metrics.overall_safety_level]
                }`}
              >
                {data.metrics.overall_safety_level}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
              <div className="rounded bg-[#111114] px-2 py-1.5">
                <div className="text-[#7c7c84]">CRUSH RISK</div>
                <div className="text-sm font-bold text-white">
                  {data.metrics.crush_risk_score.toFixed(1)}/100
                </div>
              </div>
              <div className="rounded bg-[#111114] px-2 py-1.5">
                <div className="text-[#7c7c84]">P95 DENSITY</div>
                <div className="text-sm font-bold text-white">
                  {data.metrics.p95_density_p_m2.toFixed(2)} p/m²
                </div>
              </div>
              <div className="rounded bg-[#111114] px-2 py-1.5">
                <div className="text-[#7c7c84]">EVAC CLEAR</div>
                <div className="text-xs font-semibold text-white">
                  {data.metrics.evacuation_clearance_min.toFixed(1)} min
                </div>
              </div>
              <div className="rounded bg-[#111114] px-2 py-1.5">
                <div className="text-[#7c7c84]">EXIT FLOW</div>
                <div className="text-xs font-semibold text-white">
                  {Math.round(data.safety_report.total_exit_throughput_per_min)}/min
                </div>
              </div>
            </div>
          </div>

          {/* Safety Findings */}
          {(data.safety_report.violations.length > 0 || data.safety_report.warnings.length > 0) && (
            <div className="space-y-1">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#8e8e94]">
                CAD Findings ({data.safety_report.violations.length} violations,{' '}
                {data.safety_report.warnings.length} warnings)
              </div>
              {data.safety_report.violations.slice(0, 3).map((v, idx) => (
                <div
                  key={`${v.rule_id}-${idx}`}
                  className="rounded-sm border border-red-500/40 bg-red-950/25 px-2 py-1.5 text-[10px] text-red-200 flex items-start gap-1.5"
                >
                  <AlertTriangle className="w-3 h-3 text-red-400 shrink-0 mt-0.5" />
                  <span>{v.message}</span>
                </div>
              ))}
              {data.safety_report.warnings.slice(0, 2).map((w, idx) => (
                <div
                  key={`${w.rule_id}-${idx}`}
                  className="rounded-sm border border-amber-500/30 bg-amber-950/20 px-2 py-1.5 text-[10px] text-amber-200 flex items-start gap-1.5"
                >
                  <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                  <span>{w.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* Zone Metrics */}
          {data.metrics.zone_metrics.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-[#8e8e94]">
                Zone Utilization
              </div>
              <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
                {data.metrics.zone_metrics.slice(0, 8).map((z) => (
                  <div
                    key={z.asset_id}
                    className="rounded-sm bg-[#161618] border border-[#2c2c32] px-2 py-1.5 flex items-center justify-between text-[10px]"
                  >
                    <div className="truncate pr-2">
                      <div className="text-zinc-200 font-medium truncate">{z.asset_name}</div>
                      <div className="text-[#7e7e86] font-mono">
                        {Math.round(z.total_headcount)} ppl · {z.peak_density_p_m2.toFixed(2)} p/m²
                      </div>
                    </div>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[9px] font-mono shrink-0 ${
                        LEVEL_BADGE[z.safety_level]
                      }`}
                    >
                      {z.safety_level}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Operator Copilot */}
          <button
            type="button"
            onClick={() => void handleCopilot()}
            disabled={copilotLoading}
            className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-sm bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[11px] font-medium disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {copilotLoading ? 'Analyzing live tick…' : 'Ask Operator Copilot'}
          </button>

          {copilot && (
            <div className="rounded-sm border border-cyan-500/30 bg-[#101820] p-2.5 space-y-1.5 text-[11px]">
              <div className="text-[10px] font-mono uppercase text-cyan-300">
                Copilot ({copilot.mode})
              </div>
              <p className="text-zinc-200 leading-relaxed">{copilot.reply}</p>
              {copilot.actions.slice(0, 3).map((a, i) => (
                <div
                  key={`${a.action_type}-${i}`}
                  className="rounded bg-black/30 px-2 py-1 text-[10px] text-cyan-100/90 border border-white/[0.06]"
                >
                  <span className="font-mono text-cyan-300">{a.action_type}</span>: {a.rationale}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
