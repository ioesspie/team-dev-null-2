import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BarChart3, RefreshCw, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { simClient } from '../services/simClient';
import {
  analyzeTidewatchLayout,
  fetchStatsHealth,
  runCadCopilot,
  type CopilotCADResponse,
  type SafetyLevel,
  type StatsHealthResponse,
  type TidewatchAnalyzeResponse,
} from '../services/statsClient';
import { useFestivalStore } from '../store/useFestivalStore';

const LEVEL_STYLES: Record<SafetyLevel, string> = {
  GREEN: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  YELLOW: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  ORANGE: 'bg-orange-500/15 text-orange-300 border-orange-500/40',
  RED: 'bg-red-500/15 text-red-300 border-red-500/40',
  CRITICAL: 'bg-rose-600/25 text-rose-200 border-rose-500/60',
};

export function StatisticsAuditCard() {
  const layout = useFestivalStore((s) => s.layout);
  const [health, setHealth] = useState<StatsHealthResponse | null>(null);
  const [analysis, setAnalysis] = useState<TidewatchAnalyzeResponse | null>(null);
  const [copilot, setCopilot] = useState<CopilotCADResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [copilotLoading, setCopilotLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runAnalysis = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, res] = await Promise.all([
        fetchStatsHealth().catch(() => null),
        analyzeTidewatchLayout(layout, simClient.latestFrame),
      ]);
      if (h) setHealth(h);
      setAnalysis(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Statistics API offline (:8000)');
    } finally {
      setLoading(false);
    }
  }, [layout]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void runAnalysis();
    }, 350);
    return () => window.clearTimeout(timer);
  }, [runAnalysis]);

  const handleAskCopilot = async () => {
    if (!analysis) return;
    setCopilotLoading(true);
    try {
      const res = await runCadCopilot(
        analysis.venue_layout,
        analysis.metrics,
        'Identify the highest crush risk bottlenecks in this layout and suggest concrete CAD improvements.',
      );
      setCopilot(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Copilot request failed');
    } finally {
      setCopilotLoading(false);
    }
  };

  const report = analysis?.safety_report;
  const metrics = analysis?.metrics;
  const evac = analysis?.evacuation_route;

  return (
    <div className="space-y-2.5 pt-2 border-t border-[#333333]">
      <div className="flex items-center justify-between">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9e9e9e] flex items-center gap-1.5">
          <BarChart3 className="w-3.5 h-3.5 text-cyan-400" />
          Statistics & CAD Audit
        </div>
        <div className="flex items-center gap-1.5">
          {health && (
            <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-[9px] font-mono uppercase text-cyan-300">
              {health.vision_mode}
            </span>
          )}
          <button
            onClick={() => void runAnalysis()}
            disabled={loading}
            title="Refresh statistics audit"
            className="p-1 rounded bg-[#252529] hover:bg-[#323238] text-[#b0b0b8] hover:text-white disabled:opacity-40"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && !analysis && (
        <div className="rounded-sm border border-amber-500/30 bg-amber-950/20 px-2.5 py-2 text-[11px] text-amber-200/90">
          Statistics API offline (`:8000`). Start `statistics` uvicorn server to view CAD audit & Fruin metrics.
        </div>
      )}

      {report && metrics && (
        <div className="space-y-2">
          {/* Fruin Level + Audit Score */}
          <div className="rounded-sm border border-[#363638] bg-[#1a1a1d] p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                {report.passed ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-red-400" />
                )}
                <span className="text-xs font-semibold text-white">
                  Audit {Math.round(report.score_0_to_100)}/100
                </span>
              </div>
              <span
                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${
                  LEVEL_STYLES[metrics.overall_safety_level]
                }`}
              >
                {metrics.overall_safety_level}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
              <div className="rounded bg-[#111114] px-2 py-1">
                <div className="text-[#8a8a8a]">Crush Risk</div>
                <div className="text-white font-semibold">{metrics.crush_risk_score.toFixed(1)}/100</div>
              </div>
              <div className="rounded bg-[#111114] px-2 py-1">
                <div className="text-[#8a8a8a]">P95 Density</div>
                <div className="text-white font-semibold">{metrics.p95_density_p_m2.toFixed(2)} p/m²</div>
              </div>
              <div className="rounded bg-[#111114] px-2 py-1">
                <div className="text-[#8a8a8a]">Evac Clear</div>
                <div className="text-white font-semibold">{metrics.evacuation_clearance_min.toFixed(1)} min</div>
              </div>
              <div className="rounded bg-[#111114] px-2 py-1">
                <div className="text-[#8a8a8a]">Exit Flow</div>
                <div className="text-white font-semibold">{Math.round(report.total_exit_throughput_per_min)}/min</div>
              </div>
            </div>

            {evac && (
              <div className="text-[10px] text-[#a8a8b2] flex items-center justify-between pt-1 border-t border-white/[0.06]">
                <span>Evac → {evac.target_exit_name}</span>
                <span className="font-mono text-white">
                  {Math.round(evac.distance_m)}m · {Math.round(evac.estimated_time_sec)}s
                </span>
              </div>
            )}
          </div>

          {/* Violations & Warnings */}
          {(report.violations.length > 0 || report.warnings.length > 0) && (
            <div className="space-y-1">
              {report.violations.slice(0, 3).map((v, i) => (
                <div
                  key={`${v.rule_id}-${i}`}
                  className="rounded-sm border border-red-500/40 bg-red-950/25 px-2 py-1.5 text-[10px] text-red-200 flex items-start gap-1.5"
                >
                  <AlertTriangle className="w-3 h-3 text-red-400 shrink-0 mt-0.5" />
                  <span>{v.message}</span>
                </div>
              ))}
              {report.warnings.slice(0, 2).map((w, i) => (
                <div
                  key={`${w.rule_id}-${i}`}
                  className="rounded-sm border border-amber-500/30 bg-amber-950/20 px-2 py-1.5 text-[10px] text-amber-200 flex items-start gap-1.5"
                >
                  <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                  <span>{w.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* Operator Copilot */}
          <button
            onClick={() => void handleAskCopilot()}
            disabled={copilotLoading}
            className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-sm bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-[11px] font-medium disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {copilotLoading ? 'Analyzing layout...' : 'Ask CAD Copilot'}
          </button>

          {copilot && (
            <div className="rounded-sm border border-cyan-500/30 bg-[#101820] p-2.5 space-y-1.5 text-[11px]">
              <div className="text-[10px] font-mono uppercase text-cyan-300 flex justify-between">
                <span>Copilot ({copilot.mode})</span>
                <span>{copilot.actions.length} actions</span>
              </div>
              <p className="text-zinc-200 leading-relaxed">{copilot.reply}</p>
              {copilot.actions.slice(0, 3).map((act, idx) => (
                <div
                  key={`${act.action_type}-${idx}`}
                  className="rounded bg-black/30 px-2 py-1 text-[10px] text-cyan-100/90 border border-white/[0.06]"
                >
                  <span className="font-mono text-cyan-300">{act.action_type}</span>: {act.rationale}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
