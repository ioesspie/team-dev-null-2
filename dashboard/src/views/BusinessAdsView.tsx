import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Maximize2,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { getApiAdapter } from '../api/client';
import type { LiveSimSource } from '../hooks/useTidewatchData';
import { computeVenueMockAds } from '../mock/venueMockSim';
import { SpatialViewport, type SpatialViewportHandle } from '../spatial/SpatialViewport';
import type {
  AdZoneMetrics,
  DataMode,
  LayerVisibility,
  TimelineSparkPoint,
  Venue,
} from '../types/contracts';
import {
  computePolygonCentroid,
  formatCurrencyEur,
  formatFestivalTime,
  formatNumber,
  formatPercent,
} from '../utils/format';

interface BusinessAdsViewProps {
  venue: Venue | null;
  dataMode: DataMode;
  sparkline: TimelineSparkPoint[];
  liveSyncTick?: number;
  sampleOverride?: boolean;
  liveSimSource?: LiveSimSource;
  directWheelZoom?: boolean;
}

type SortKey = 'price_index' | 'price_eur' | 'person_minutes' | 'share';

const TIME_WINDOWS: { id: string; label: string; fromT: number; toT: number }[] = [
  { id: 'full', label: 'Full Night', fromT: 0, toT: 210 * 60 },
  { id: 'warmup', label: 'Warm-up', fromT: 0, toT: 60 * 60 },
  { id: 'headliner', label: 'Headliner', fromT: 75 * 60, toT: 135 * 60 },
  { id: 'late', label: 'Late Coast', fromT: 135 * 60, toT: 210 * 60 },
];

const AD_LAYERS: LayerVisibility = {
  heatmap: false,
  zones: true,
  corridors: false,
  flowArrows: false,
  densityGrid: false,
};

export function BusinessAdsView({
  venue,
  dataMode,
  sparkline,
  liveSyncTick = 0,
  sampleOverride = false,
  liveSimSource = 'simulator-mock',
  directWheelZoom = false,
}: BusinessAdsViewProps) {
  const viewportRef = useRef<SpatialViewportHandle>(null);

  const [fromT, setFromT] = useState<number>(0);
  const [toT, setToT] = useState<number>(210 * 60);
  const [showCustomRange, setShowCustomRange] = useState<boolean>(false);
  const [adData, setAdData] = useState<AdZoneMetrics[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>('main-stage');
  const [sortKey, setSortKey] = useState<SortKey>('price_index');
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const hasLoadedOnceRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);

    if (dataMode === 'live' && sampleOverride) {
      getApiAdapter('mock')
        .getAds(fromT, toT, controller.signal)
        .then((rows) => {
          if (controller.signal.aborted) return;
          hasLoadedOnceRef.current = true;
          setAdData(rows);
          setLoading(false);
        })
        .catch(() => {});
      return () => controller.abort();
    }

    if (dataMode === 'live' && liveSimSource === 'simulator-mock') {
      if (venue) {
        hasLoadedOnceRef.current = true;
        setAdData(computeVenueMockAds(fromT, toT, venue));
        setLoading(false);
      }
      return () => controller.abort();
    }

    const adapter = getApiAdapter(dataMode);
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    }

    adapter
      .getAds(fromT, toT, controller.signal)
      .then((rows) => {
        if (controller.signal.aborted) return;
        hasLoadedOnceRef.current = true;
        setAdData(rows);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err as Error)?.name === 'AbortError') return;
        setAdData([]);
        setError(err instanceof Error ? err.message : 'Failed to load ad valuation metrics.');
        setLoading(false);
      });

    return () => controller.abort();
  }, [fromT, toT, dataMode, liveSyncTick, sampleOverride, liveSimSource, venue]);

  const sortedAds = useMemo(() => {
    const copy = [...adData];
    copy.sort((a, b) => {
      const diff = a[sortKey] - b[sortKey];
      return sortAsc ? diff : -diff;
    });
    return copy;
  }, [adData, sortKey, sortAsc]);

  const totalPersonMinutes = useMemo(
    () => adData.reduce((s, r) => s + r.person_minutes, 0),
    [adData],
  );
  const totalEstimatedEur = useMemo(
    () => adData.reduce((s, r) => s + r.price_eur, 0),
    [adData],
  );
  const topZone = sortedAds[0] ?? null;

  const trendData = useMemo(() => {
    return sparkline
      .filter((p) => p.t >= fromT && p.t <= toT)
      .map((p) => ({
        time: formatFestivalTime(p.t, venue?.gates_open_min),
        attendance: p.totalAttendance,
        peakPpm2: p.peakPpm2,
      }));
  }, [sparkline, fromT, toT, venue?.gates_open_min]);

  const barData = useMemo(
    () =>
      [...adData]
        .sort((a, b) => b.price_index - a.price_index)
        .slice(0, 7)
        .map((r) => ({
          name: r.zone_name.replace('Coastal ', '').replace(' Plaza', ''),
          price_index: r.price_index,
          price_eur: r.price_eur,
          zone_id: r.zone_id,
        })),
    [adData],
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((a) => !a);
    else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  if (!venue) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[#09090B] text-zinc-400 font-mono text-xs">
        Loading venue insights…
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#09090B] overflow-hidden">
      {/* Streamlined Window Filter Strip */}
      <div className="shrink-0 bg-[#121216] border-b border-white/[0.07] px-4 py-2 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1 p-0.5 rounded-full bg-[#09090B] border border-white/[0.08]">
          {TIME_WINDOWS.map((w) => {
            const active = fromT === w.fromT && toT === w.toT;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  setFromT(w.fromT);
                  setToT(w.toT);
                }}
                className={`px-3 py-1 rounded-full text-[11px] font-medium transition-all cursor-pointer ${
                  active
                    ? 'bg-white text-[#09090B] shadow-xs'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {w.label}
              </button>
            );
          })}
        </div>

        {/* Compact Range Readout + Optional Custom Time Pickers */}
        <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400">
          {showCustomRange ? (
            <div className="flex items-center gap-1.5">
              <select
                aria-label="From Time"
                value={fromT}
                onChange={(e) => setFromT(Math.min(Number(e.target.value), toT - 600))}
                className="bg-[#09090B] border border-white/[0.12] rounded-full px-2.5 py-1 text-[10.5px] text-zinc-200 focus:outline-none"
              >
                {[0, 30, 60, 75, 90, 120, 150, 180].map((m) => (
                  <option key={m} value={m * 60}>
                    {formatFestivalTime(m * 60, venue.gates_open_min)}
                  </option>
                ))}
              </select>
              <span className="text-zinc-600">→</span>
              <select
                aria-label="To Time"
                value={toT}
                onChange={(e) => setToT(Math.max(Number(e.target.value), fromT + 600))}
                className="bg-[#09090B] border border-white/[0.12] rounded-full px-2.5 py-1 text-[10.5px] text-zinc-200 focus:outline-none"
              >
                {[30, 60, 90, 120, 135, 165, 180, 210].map((m) => (
                  <option key={m} value={m * 60}>
                    {formatFestivalTime(m * 60, venue.gates_open_min)}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span className="text-[10.5px] text-zinc-400 tabular-nums">
              {formatFestivalTime(fromT, venue.gates_open_min)} –{' '}
              {formatFestivalTime(toT, venue.gates_open_min)}
            </span>
          )}

          <button
            type="button"
            onClick={() => setShowCustomRange((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[10px] transition-colors cursor-pointer ${
              showCustomRange
                ? 'bg-orange-500/15 border-orange-400/40 text-orange-200'
                : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-zinc-300'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span>Custom</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace: Left Spatial Ad Map + Right Analytics & Sortable Table */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left: Spatial Ad Value Choropleth */}
        <div className="relative flex-1 min-h-[260px] lg:min-h-0 flex flex-col border-b lg:border-b-0 lg:border-r border-white/[0.07]">
          <SpatialViewport
            ref={viewportRef}
            venue={venue}
            mode="ads"
            layers={AD_LAYERS}
            activeTool="select"
            densityFrame={null}
            zonesMetrics={[]}
            adMetrics={adData}
            alerts={[]}
            selectedZoneId={selectedZoneId}
            onSelectZone={setSelectedZoneId}
            activeRoute={null}
            selectedAlternativeId={null}
            directWheelZoom={directWheelZoom}
          >
            <div className="absolute right-3.5 bottom-4 z-20 flex items-center gap-1 p-1 rounded-full bg-[#121216]/90 backdrop-blur-md border border-white/[0.1]">
              <button
                type="button"
                onClick={() => viewportRef.current?.zoomIn()}
                title="Zoom In"
                className="p-1.5 rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => viewportRef.current?.zoomOut()}
                title="Zoom Out"
                className="p-1.5 rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => viewportRef.current?.fitToScreen()}
                title="Fit to Screen"
                className="p-1.5 rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </SpatialViewport>
        </div>

        {/* Right: KPIs, Charts & Sortable Table */}
        <div className="w-full lg:w-[500px] xl:w-[560px] shrink-0 bg-[#121216] min-h-0 overflow-y-auto p-4 space-y-4">
          {/* KPI Strip */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-[#09090B] border border-white/[0.07]">
              <div className="text-[9px] font-mono uppercase text-cyan-400">Crowd Exposure</div>
              <div className="text-base font-mono font-semibold tabular-nums text-white mt-1">
                {formatNumber(totalPersonMinutes)}
              </div>
              <div className="text-[10px] text-zinc-500">person-min</div>
            </div>

            <div className="p-3 rounded-xl bg-[#09090B] border border-white/[0.07]">
              <div className="text-[9px] font-mono uppercase text-orange-400">Est. Inventory</div>
              <div className="text-base font-mono font-semibold tabular-nums text-white mt-1">
                {formatCurrencyEur(totalEstimatedEur)}
              </div>
              <div className="text-[10px] text-zinc-500">modeled slots</div>
            </div>

            <div className="p-3 rounded-xl bg-[#09090B] border border-white/[0.07]">
              <div className="text-[9px] font-mono uppercase text-zinc-400">Prime Zone</div>
              <div className="text-base font-mono font-semibold tabular-nums text-orange-300 mt-1">
                {topZone ? `${topZone.price_index.toFixed(1)}×` : '--'}
              </div>
              <div className="text-[10px] text-zinc-500 truncate">
                {topZone?.zone_name ?? '—'}
              </div>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/35 text-xs font-mono text-red-300">
              {error}
            </div>
          )}

          {/* Charts */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-xl bg-[#09090B] border border-white/[0.07]">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 mb-2">
                Zone Price Index (×)
              </div>
              <div className="h-[155px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barData} margin={{ top: 4, right: 6, left: -24, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: '#A1A1AA', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                      interval={0}
                      angle={-26}
                      textAnchor="end"
                      axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: '#71717A', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#121216',
                        border: '1px solid rgba(255,255,255,0.14)',
                        borderRadius: 8,
                        fontSize: 11,
                        fontFamily: 'JetBrains Mono',
                      }}
                      formatter={(val: number) => [`${val.toFixed(2)}×`, 'Price Index']}
                    />
                    <Bar dataKey="price_index" radius={[4, 4, 0, 0]}>
                      {barData.map((entry) => (
                        <Cell
                          key={entry.zone_id}
                          fill={entry.zone_id === selectedZoneId ? '#FFFFFF' : '#F97316'}
                          fillOpacity={entry.zone_id === selectedZoneId ? 1 : 0.82}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#09090B] border border-white/[0.07]">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 mb-2">
                Foot-Traffic Wave
              </div>
              <div className="h-[155px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trendData} margin={{ top: 4, right: 8, left: -16, bottom: 8 }}>
                    <defs>
                      <linearGradient id="adTrendFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#06B6D4" stopOpacity={0.38} />
                        <stop offset="100%" stopColor="#06B6D4" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                    <XAxis
                      dataKey="time"
                      tick={{ fill: '#71717A', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                      axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                      tickLine={false}
                      minTickGap={22}
                    />
                    <YAxis
                      tick={{ fill: '#71717A', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: number) => `${Math.round(v / 1000)}k`}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#121216',
                        border: '1px solid rgba(255,255,255,0.14)',
                        borderRadius: 8,
                        fontSize: 11,
                        fontFamily: 'JetBrains Mono',
                      }}
                      formatter={(val: number) => [formatNumber(val), 'Active Crowd']}
                    />
                    <Area
                      type="monotone"
                      dataKey="attendance"
                      stroke="#06B6D4"
                      strokeWidth={1.8}
                      fill="url(#adTrendFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Sortable Zone Valuation Table */}
          <div className="rounded-xl bg-[#09090B] border border-white/[0.07] overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-white/[0.07] flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                Zone Valuation {loading ? '· Updating…' : ''}
              </span>
              <span className="text-[10px] font-mono text-zinc-500">Click row to focus</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-white/[0.07] text-[9px] font-mono uppercase text-zinc-500">
                    <th className="py-2 px-3">Zone</th>
                    <th className="py-2 px-2 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('person_minutes')}
                        className="inline-flex items-center gap-1 hover:text-zinc-200 cursor-pointer"
                      >
                        Person-Min
                        <ArrowUpDown className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="py-2 px-2 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('share')}
                        className="inline-flex items-center gap-1 hover:text-zinc-200 cursor-pointer"
                      >
                        Share
                        <ArrowUpDown className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="py-2 px-2 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('price_index')}
                        className="inline-flex items-center gap-1 hover:text-zinc-200 cursor-pointer"
                      >
                        Index
                        <ArrowUpDown className="w-2.5 h-2.5" />
                      </button>
                    </th>
                    <th className="py-2 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('price_eur')}
                        className="inline-flex items-center gap-1 hover:text-zinc-200 cursor-pointer"
                      >
                        Est. EUR
                        <ArrowUpDown className="w-2.5 h-2.5" />
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono tabular-nums">
                  {sortedAds.map((row) => {
                    const isSel = selectedZoneId === row.zone_id;
                    return (
                      <tr
                        key={row.zone_id}
                        onClick={() => {
                          setSelectedZoneId(row.zone_id);
                          const zd = venue.zones.find((z) => z.id === row.zone_id);
                          if (zd) {
                            const [cx, cy] = zd.label_pos ?? computePolygonCentroid(zd.polygon);
                            viewportRef.current?.focusOnGrid(cx, cy);
                          }
                        }}
                        className={`cursor-pointer transition-colors ${
                          isSel
                            ? 'bg-white/[0.08] text-white'
                            : 'hover:bg-white/[0.03] text-zinc-300'
                        }`}
                      >
                        <td className="py-2 px-3 font-sans">
                          <div className="font-medium text-zinc-100">{row.zone_name}</div>
                          <div className="text-[9px] font-mono uppercase text-zinc-500">
                            {row.category}
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right text-cyan-300">
                          {formatNumber(row.person_minutes)}
                        </td>
                        <td className="py-2 px-2 text-right text-zinc-400">
                          {formatPercent(row.share)}
                        </td>
                        <td className="py-2 px-2 text-right font-semibold text-orange-300">
                          {row.price_index.toFixed(2)}×
                        </td>
                        <td className="py-2 px-3 text-right text-zinc-100">
                          {formatCurrencyEur(row.price_eur)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Subtle Honest Methodology Footnote */}
          <p className="text-[10px] text-zinc-500 leading-relaxed px-0.5">
            Person-minutes reflect {dataMode === 'live' ? 'measured' : 'simulated'} crowd presence;
            EUR figures are modeled indicative sponsorship estimates.
          </p>
        </div>
      </div>
    </div>
  );
}
