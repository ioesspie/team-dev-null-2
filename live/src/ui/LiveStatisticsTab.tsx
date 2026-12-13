import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';

const STATS_BASE_URL = (
  import.meta.env.VITE_LIVE_API_BASE_URL || 'http://localhost:8000'
).replace(/\/+$/, '');

type SafetyLevel = 'GREEN' | 'YELLOW' | 'ORANGE' | 'RED' | 'CRITICAL';

interface LiveStatsPayload {
  tick: number;
  year: string;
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
  const [data, setData] = useState<LiveStatsPayload | null>(null);
  const [copilot, setCopilot] = useState<CopilotResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  if (error && !data) {
    return (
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
    );
  }

  if (!data) {
    return <div className="text-[11px] text-[#8e8e94] p-2">Loading Hackstage statistics…</div>;
  }

  const { metrics, safety_report: report } = data;

  return (
    <div className="space-y-3">
      {/* Header + Mode Badges */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/35 text-[9px] font-mono uppercase text-cyan-300">
            vision:{data.vision_mode}
          </span>
          <span className="px-1.5 py-0.5 rounded bg-zinc-700/40 border border-zinc-600/40 text-[9px] font-mono uppercase text-zinc-300">
            tick #{data.tick}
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
            {report.passed ? (
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-red-400" />
            )}
            <span className="text-xs font-semibold text-white">
              CAD Safety {Math.round(report.score_0_to_100)}/100
            </span>
          </div>
          <span
            className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${
              LEVEL_BADGE[metrics.overall_safety_level]
            }`}
          >
            {metrics.overall_safety_level}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
          <div className="rounded bg-[#111114] px-2 py-1.5">
            <div className="text-[#7c7c84]">CRUSH RISK</div>
            <div className="text-sm font-bold text-white">{metrics.crush_risk_score.toFixed(1)}/100</div>
          </div>
          <div className="rounded bg-[#111114] px-2 py-1.5">
            <div className="text-[#7c7c84]">P95 DENSITY</div>
            <div className="text-sm font-bold text-white">{metrics.p95_density_p_m2.toFixed(2)} p/m²</div>
          </div>
          <div className="rounded bg-[#111114] px-2 py-1.5">
            <div className="text-[#7c7c84]">EVAC CLEAR</div>
            <div className="text-xs font-semibold text-white">{metrics.evacuation_clearance_min.toFixed(1)} min</div>
          </div>
          <div className="rounded bg-[#111114] px-2 py-1.5">
            <div className="text-[#7c7c84]">EXIT FLOW</div>
            <div className="text-xs font-semibold text-white">
              {Math.round(report.total_exit_throughput_per_min)}/min
            </div>
          </div>
        </div>
      </div>

      {/* Safety Findings */}
      {(report.violations.length > 0 || report.warnings.length > 0) && (
        <div className="space-y-1">
          <div className="text-[10px] font-mono uppercase tracking-wider text-[#8e8e94]">
            CAD Findings ({report.violations.length} violations, {report.warnings.length} warnings)
          </div>
          {report.violations.slice(0, 3).map((v, idx) => (
            <div
              key={`${v.rule_id}-${idx}`}
              className="rounded-sm border border-red-500/40 bg-red-950/25 px-2 py-1.5 text-[10px] text-red-200 flex items-start gap-1.5"
            >
              <AlertTriangle className="w-3 h-3 text-red-400 shrink-0 mt-0.5" />
              <span>{v.message}</span>
            </div>
          ))}
          {report.warnings.slice(0, 2).map((w, idx) => (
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
      {metrics.zone_metrics.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-[#8e8e94]">
            Zone Utilization
          </div>
          <div className="space-y-1 max-h-44 overflow-y-auto pr-0.5">
            {metrics.zone_metrics.slice(0, 8).map((z) => (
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
    </div>
  );
}
