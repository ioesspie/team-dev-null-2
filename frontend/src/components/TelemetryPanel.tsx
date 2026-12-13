import { Activity, AlertOctagon, Clock, Compass, Flame, Megaphone, Music, ShieldCheck, Users } from 'lucide-react';
import { simClient } from '../services/simClient';
import { useFestivalStore } from '../store/useFestivalStore';
import { CadSlider } from './CadControls';
import { StatisticsAuditCard } from './StatisticsAuditCard';

export function TelemetryPanel() {
  const {
    layout,
    telemetry,
    showHeatmap,
    setShowHeatmap,
    showZones,
    setShowZones,
    colorMode,
    setColorMode,
    updateConfig,
    updateAdSpot,
    updateStage,
  } = useFestivalStore();

  const isExploring = telemetry?.exploration_mode ?? Boolean(layout.config.exploration_mode);

  const injured = telemetry?.injured_count ?? 0;
  const treated = telemetry?.treated_count ?? 0;
  const atRisk = telemetry?.at_risk_count ?? 0;
  const queued = telemetry?.queued_count ?? 0;
  const peakDensity = telemetry?.peak_density ?? 0;
  const safetyScore = telemetry?.safety_score ?? 100;
  const enjoymentIndex = telemetry?.enjoyment_index ?? 80;
  const earlyLeavers = telemetry?.early_leavers ?? 0;
  const activeIncidents = telemetry?.active_incidents ?? 0;
  const totalAgents = telemetry?.total_agents ?? 0;
  const adVisits = telemetry?.ad_spot_visits ?? 0;
  const festivalTime = telemetry?.festival_time ?? 'Day 1 · 12:00';
  const festivalPhase = telemetry?.festival_phase ?? 'Early Entry';
  const arrivalPct = telemetry?.arrival_rate_pct ?? 18;

  const scoreColor =
    safetyScore >= 80
      ? 'text-emerald-400'
      : safetyScore >= 50
        ? 'text-amber-400'
        : 'text-red-400';

  const enjoymentColor =
    enjoymentIndex >= 70
      ? 'text-emerald-400'
      : enjoymentIndex >= 45
        ? 'text-amber-400'
        : 'text-red-400';

  return (
    <aside className="w-76 shrink-0 border-l border-white/[0.08] bg-[#121216] p-3 overflow-y-auto space-y-3.5 text-zinc-200">
      {/* Festival Clock & Arrival Wave */}
      <div className="rounded-xl border border-white/[0.08] bg-[#09090B] p-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-[#8a8a8a] flex items-center gap-1">
            <Clock className="w-3 h-3 text-[#a0a0a0]" />
            {festivalPhase}
          </div>
          <div className="text-lg font-bold font-mono text-white mt-0.5">{festivalTime}</div>
        </div>
        <div className="text-right text-xs">
          <div className="text-[#e0e0e0] font-mono font-medium">{queued} queued</div>
          <div className="text-[10px] font-mono text-[#8a8a8a]">Flow: {arrivalPct}%</div>
        </div>
      </div>

      {/* Safety Score Banner */}
      <div className="rounded-xl border border-white/[0.08] bg-[#09090B] p-3 flex items-center justify-between">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-[#8a8a8a] flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-[#a0a0a0]" />
            Safety Index
          </div>
          <div className={`text-xl font-bold font-mono mt-0.5 ${scoreColor}`}>{safetyScore}/100</div>
        </div>
        <div className="text-right text-xs text-[#9e9e9e]">
          <div className="flex items-center justify-end gap-1 text-white font-mono font-medium">
            <Users className="w-3 h-3 text-[#8a8a8a]" />
            {totalAgents}
            {(telemetry?.vip_count ?? 0) > 0 && (
              <span className="text-[10px] text-amber-300">({telemetry?.vip_count} VIP)</span>
            )}
          </div>
          <div className="text-[10px] font-mono">{(telemetry?.sim_time_sec ?? 0).toFixed(1)}s</div>
        </div>
      </div>

      {/* Enjoyment Index & Incidents Banner */}
      <div className="rounded-sm border border-[#363638] bg-[#1e1e1e] p-2.5 space-y-1.5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-[#8a8a8a]">
              Enjoyment Index
            </div>
            <div className={`text-xl font-bold font-mono mt-0.5 ${enjoymentColor}`}>
              {enjoymentIndex}%
            </div>
          </div>
          <div className="text-right text-[11px] font-mono space-y-0.5">
            <div className={activeIncidents > 0 ? 'text-amber-300 font-semibold' : 'text-[#8a8a8a]'}>
              {activeIncidents} {activeIncidents === 1 ? 'incident' : 'incidents'}
            </div>
            <div className="text-[#9e9e9e] text-[10px]">{earlyLeavers} left early</div>
          </div>
        </div>
        <div className="h-1.5 w-full rounded-full bg-[#2a2a2d] overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              enjoymentIndex >= 70
                ? 'bg-emerald-400'
                : enjoymentIndex >= 45
                  ? 'bg-amber-400'
                  : 'bg-red-400'
            }`}
            style={{ width: `${enjoymentIndex}%` }}
          />
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 gap-2">
        <div
          className={`rounded-sm border p-2 ${
            injured > 0
              ? 'border-red-500/60 bg-red-950/30'
              : 'border-[#363638] bg-[#1e1e1e]'
          }`}
        >
          <div className="text-[10px] uppercase text-[#8a8a8a] flex items-center gap-1">
            <AlertOctagon className={`w-3 h-3 ${injured > 0 ? 'text-red-400' : 'text-[#666666]'}`} />
            Injured
          </div>
          <div className={`text-lg font-bold font-mono mt-0.5 ${injured > 0 ? 'text-red-400' : 'text-[#e0e0e0]'}`}>
            {injured}
            {treated > 0 && (
              <span className="ml-1.5 text-[10px] font-normal text-emerald-400">
                ({treated} helped)
              </span>
            )}
          </div>
        </div>

        <div className="rounded-sm border border-[#363638] bg-[#1e1e1e] p-2">
          <div className="text-[10px] uppercase text-[#8a8a8a] flex items-center gap-1">
            <Flame className="w-3 h-3 text-amber-400" />
            Peak Density
          </div>
          <div className="text-lg font-bold font-mono mt-0.5 text-[#e5e5e5]">
            {peakDensity.toFixed(1)} <span className="text-[10px] font-normal text-[#8a8a8a]">p/m²</span>
          </div>
        </div>

        <div className="rounded-sm border border-[#363638] bg-[#1e1e1e] p-2">
          <div className="text-[10px] uppercase text-[#8a8a8a] flex items-center gap-1">
            <Activity className="w-3 h-3 text-orange-400" />
            At Risk
          </div>
          <div className="text-lg font-bold font-mono mt-0.5 text-amber-300">{atRisk}</div>
        </div>

        <div className="rounded-sm border border-[#363638] bg-[#1e1e1e] p-2">
          <div className="text-[10px] uppercase text-[#8a8a8a] flex items-center gap-1">
            <Megaphone className="w-3 h-3 text-emerald-400" />
            Ad Diverted
          </div>
          <div className="text-lg font-bold font-mono mt-0.5 text-emerald-300">{adVisits}</div>
          <div className="text-[10px] font-mono text-[#8a8a8a]">
            {telemetry?.ad_spot_visits_easygoing ?? 0}E / {telemetry?.ad_spot_visits_difficult ?? 0}D
          </div>
        </div>
      </div>

      {/* View Controls */}
      <div className="space-y-2 pt-2 border-t border-[#333333]">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8a8a8a]">
          Visualization
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-xs">
          <button
            onClick={() => setColorMode('status')}
            className={`py-1 rounded-sm border font-medium ${
              colorMode === 'status'
                ? 'bg-[#3e3e42] text-white border-[#7a7a80]'
                : 'bg-[#1e1e1e] text-[#9e9e9e] border-[#363638]'
            }`}
          >
            Color: Status
          </button>
          <button
            onClick={() => setColorMode('personality')}
            className={`py-1 rounded-sm border font-medium ${
              colorMode === 'personality'
                ? 'bg-[#3e3e42] text-white border-[#7a7a80]'
                : 'bg-[#1e1e1e] text-[#9e9e9e] border-[#363638]'
            }`}
          >
            Color: Trait
          </button>
        </div>

        {colorMode === 'status' ? (
          <div className="flex flex-wrap gap-2 text-[10px] text-[#9e9e9e] pt-0.5">
            <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-sky-400 inline-block" /> GA</span>
            <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-yellow-400 inline-block" /> VIP</span>
            <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-violet-400 inline-block" /> Queue</span>
            <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-emerald-400 inline-block" /> Ad</span>
            <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-amber-500 inline-block" /> Risk</span>
            <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-red-500 inline-block" /> Injured</span>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 text-[10px] text-[#9e9e9e] pt-0.5">
            <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-teal-400 inline-block" /> Easygoing</span>
            <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-slate-300 inline-block" /> Average</span>
            <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-full bg-fuchsia-400 inline-block" /> Difficult</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            const next = !isExploring;
            updateConfig({ exploration_mode: next });
            simClient.setExplorationMode(next);
          }}
          className={`w-full py-1.5 px-2.5 rounded-md border text-xs font-medium flex items-center justify-center gap-1.5 transition ${
            isExploring
              ? 'bg-cyan-500/20 text-cyan-200 border-cyan-500/60'
              : 'bg-[#161618] text-[#a0a0a6] border-[#34343a] hover:text-white'
          }`}
        >
          <Compass className="w-3.5 h-3.5" />
          {isExploring ? 'Exploration Mode: ON' : 'Exploration Mode: OFF'}
        </button>

        <div className="grid grid-cols-2 gap-1.5 pt-1 text-xs">
          <button
            type="button"
            onClick={() => setShowHeatmap(!showHeatmap)}
            className={`py-1.5 px-2 rounded-md border font-medium flex items-center justify-center gap-1.5 transition ${
              showHeatmap
                ? 'bg-amber-500/18 text-amber-300 border-amber-500/60'
                : 'bg-[#161618] text-[#9e9ea4] border-[#34343a] hover:text-white'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            Heatmap
          </button>
          <button
            type="button"
            onClick={() => setShowZones(!showZones)}
            className={`py-1.5 px-2 rounded-md border font-medium flex items-center justify-center gap-1.5 transition ${
              showZones
                ? 'bg-[#34343a] text-white border-[#686872]'
                : 'bg-[#161618] text-[#9e9ea4] border-[#34343a] hover:text-white'
            }`}
          >
            Zones
          </button>
        </div>
      </div>

      {/* Live Advertised Spot Controls */}
      <div className="space-y-2 pt-2 border-t border-[#333333]">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9e9e9e] flex items-center gap-1">
          <Megaphone className="w-3 h-3" />
          Advertised Spots
        </div>
        {layout.ad_spots.length === 0 ? (
          <p className="text-xs text-[#7a7a7e]">No advertised spots placed.</p>
        ) : (
          layout.ad_spots.map((ad) => (
            <div
              key={ad.id}
              className="rounded-sm border border-[#363638] bg-[#1e1e1e] p-2.5 space-y-2 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#e5e5e5] truncate">{ad.name}</span>
                <button
                  onClick={() => {
                    const next = !ad.active;
                    updateAdSpot(ad.id, { active: next });
                    simClient.updateAdSpot(ad.id, next, ad.pull_strength);
                  }}
                  className={`px-2 py-0.5 rounded-sm text-[10px] font-mono font-semibold ${
                    ad.active
                      ? 'bg-[#e5e5e5] text-[#1e1e1e]'
                      : 'bg-[#2f2f32] text-[#8a8a8a] hover:text-white'
                  }`}
                >
                  {ad.active ? 'ON' : 'OFF'}
                </button>
              </div>
              <CadSlider
                label="Pull Strength"
                displayValue={`${Math.round(ad.pull_strength * 100)}%`}
                value={ad.pull_strength}
                min={0.1}
                max={1.0}
                step={0.05}
                onChange={(v) => {
                  updateAdSpot(ad.id, { pull_strength: v });
                  simClient.updateAdSpot(ad.id, ad.active, v);
                }}
              />
            </div>
          ))
        )}
      </div>

      {/* Live Stage Controls */}
      <div className="space-y-2 pt-2 border-t border-[#333333]">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-[#9e9e9e] flex items-center gap-1">
          <Music className="w-3 h-3" />
          Stages
        </div>
        {layout.stages.map((st) => {
          const count = telemetry?.stage_counts.find((c) => c.id === st.id)?.count ?? 0;
          return (
            <div
              key={st.id}
              className="rounded-sm border border-[#363638] bg-[#1e1e1e] px-2.5 py-2 flex items-center justify-between text-xs"
            >
              <div>
                <div className="font-medium text-[#e5e5e5]">{st.name}</div>
                <div className="text-[10px] font-mono text-[#8a8a8a]">{count} heading here</div>
              </div>
              <button
                onClick={() => {
                  const next = !st.active;
                  updateStage(st.id, { active: next });
                  simClient.toggleStage(st.id, next);
                }}
                className={`px-2 py-0.5 rounded-sm text-[10px] font-mono font-semibold ${
                  st.active
                    ? 'bg-[#e5e5e5] text-[#1e1e1e]'
                    : 'bg-[#2f2f32] text-[#8a8a8a] hover:text-white'
                }`}
              >
                {st.active ? 'ON' : 'OFF'}
              </button>
            </div>
          );
        })}
      </div>
      {/* Hackstage Statistics, CAD Safety Audit & Copilot */}
      <StatisticsAuditCard />
    </aside>
  );
}
