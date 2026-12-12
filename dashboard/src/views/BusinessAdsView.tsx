import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpDown,
  Info,
  Maximize2,
  TrendingUp,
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
}

type SortKey = 'price_index' | 'price_eur' | 'person_minutes' | 'share';

const TIME_WINDOWS: { id: string; label: string; fromT: number; toT: number }[] = [
  { id: 'full', label: 'Full Evening (20:00–23:30)', fromT: 0, toT: 210 * 60 },
  { id: 'warmup', label: 'Warm-up (20:00–21:00)', fromT: 0, toT: 60 * 60 },
  { id: 'headliner', label: 'Headliner Peak (21:15–22:15)', fromT: 75 * 60, toT: 135 * 60 },
  { id: 'late', label: 'Late Coast (22:15–23:30)', fromT: 135 * 60, toT: 210 * 60 },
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
}: BusinessAdsViewProps) {
  const viewportRef = useRef<SpatialViewportHandle>(null);

  const [fromT, setFromT] = useState<number>(0);
  const [toT, setToT] = useState<number>(210 * 60);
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

    // LIVE mode with local Sample Overwrite -> offline MockApiAdapter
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

    // LIVE mode with Simulator venue JSON + generated mock simulation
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
        .slice(0, 8)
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
      <div className="flex-1 flex items-center justify-center bg-[#0C0C0E] text-zinc-400 font-mono text-xs">
        Waiting for venue geometry...
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#0C0C0E] overflow-hidden">
      {/* Sub-header Bar: Embedded Frame Toolbar + Window Filters */}
      <div className="shrink-0 bg-[#141416] border-b border-white/[0.08] px-3.5 py-2 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 mr-0.5">
              <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
              <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
              <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
            </span>
            <TrendingUp className="w-3.5 h-3.5 text-orange-400" />
            <span className="text-xs font-medium text-zinc-200 tracking-tight">
              Ad Valuation Workspace
            </span>
          </div>
          <span className="h-4 w-px bg-white/[0.08]" />
          <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#0C0C0E] border border-white/[0.08]">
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
                  className={`px-2 py-1 rounded text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-white text-[#09090B]'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {w.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom From / To Selectors */}
        <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400">
          <label className="flex items-center gap-1.5">
            <span>FROM</span>
            <select
              value={fromT}
              onChange={(e) => setFromT(Math.min(Number(e.target.value), toT - 600))}
              className="bg-[#0C0C0E] border border-white/[0.12] rounded px-2 py-1 text-zinc-200 focus:outline-none"
            >
              {[0, 30, 60, 75, 90, 120, 150, 180].map((m) => (
                <option key={m} value={m * 60}>
                  {formatFestivalTime(m * 60, venue.gates_open_min)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5">
            <span>TO</span>
            <select
              value={toT}
              onChange={(e) => setToT(Math.max(Number(e.target.value), fromT + 600))}
              className="bg-[#0C0C0E] border border-white/[0.12] rounded px-2 py-1 text-zinc-200 focus:outline-none"
            >
              {[30, 60, 90, 120, 135, 165, 180, 210].map((m) => (
                <option key={m} value={m * 60}>
                  {formatFestivalTime(m * 60, venue.gates_open_min)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Main Split Workspace: Left Spatial Ad Map + Right Analytics & Sortable Table */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left: Shared Spatial Viewport in Advertising Value Mode */}
        <div className="relative flex-1 min-h-[260px] lg:min-h-0 flex flex-col border-b lg:border-b-0 lg:border-r border-white/[0.08]">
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
          >
            {/* Compact Zoom Controls Overlay */}
            <div className="absolute right-3.5 bottom-4 z-20 flex items-center gap-1 p-1 rounded-md bg-[#141416]/90 backdrop-blur-md border border-white/[0.1]">
              <button
                type="button"
                onClick={() => viewportRef.current?.zoomIn()}
                title="Zoom In"
                className="p-1.5 rounded text-zinc-300 hover:text-white hover:bg-[#1C1C20] cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => viewportRef.current?.zoomOut()}
                title="Zoom Out"
                className="p-1.5 rounded text-zinc-300 hover:text-white hover:bg-[#1C1C20] cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => viewportRef.current?.fitToScreen()}
                title="Fit to Screen"
                className="p-1.5 rounded text-zinc-300 hover:text-white hover:bg-[#1C1C20] cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </SpatialViewport>
        </div>

        {/* Right: Commercial Analytics, Methodology Disclosure, Charts & Sortable Table */}
        <div className="w-full lg:w-[520px] xl:w-[580px] shrink-0 bg-[#141416] min-h-0 overflow-y-auto p-4 space-y-4">
          {/* Mandatory Distinction Banner: Measured Crowd Activity vs. Estimated Ad Value */}
          <div className="p-3 rounded-lg bg-[#0C0C0E] border border-cyan-500/25 flex items-start gap-2.5 text-[11px] leading-relaxed">
            <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
            <div className="text-zinc-400">
              <strong className="text-zinc-200">Methodology Separation:</strong>{' '}
              <span className="text-cyan-300">Person-Minutes & Traffic Share</span> reflect{' '}
              {dataMode === 'live' ? 'measured' : 'simulated'} crowd presence.{' '}
              <span className="text-orange-300">Price Index & EUR Estimates</span> are modeled
              indicative sponsorship valuations—not actual contracted market prices.
            </div>
          </div>

          {/* KPI Strip separating Measured/Simulated Activity vs Estimated Value */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.07]">
              <div className="text-[9px] font-mono uppercase text-cyan-400">
                1 · Crowd Activity
              </div>
              <div className="text-base font-mono font-semibold tabular-nums text-white mt-1">
                {formatNumber(totalPersonMinutes)}
              </div>
              <div className="text-[10px] text-zinc-500">Total person-minutes</div>
            </div>

            <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.07]">
              <div className="text-[9px] font-mono uppercase text-orange-400">
                2 · Est. Ad Inventory
              </div>
              <div className="text-base font-mono font-semibold tabular-nums text-white mt-1">
                {formatCurrencyEur(totalEstimatedEur)}
              </div>
              <div className="text-[10px] text-zinc-500">Modeled slot estimate</div>
            </div>

            <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.07]">
              <div className="text-[9px] font-mono uppercase text-zinc-400">
                Top Zone Index
              </div>
              <div className="text-base font-mono font-semibold tabular-nums text-orange-300 mt-1">
                {topZone ? `${topZone.price_index.toFixed(1)}×` : '--'}
              </div>
              <div className="text-[10px] text-zinc-500 truncate">
                {topZone?.zone_name ?? '—'}
              </div>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/35 text-xs font-mono text-red-300">
              {error}
            </div>
          )}

          {/* Recharts Bar Chart (Price Index) + Trend Chart (Attendance Wave) */}
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.07]">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 mb-2">
                Est. Price Index by Zone (×)
              </div>
              <div className="h-[160px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barData} margin={{ top: 4, right: 6, left: -24, bottom: 20 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: '#A1A1AA', fontSize: 9, fontFamily: 'JetBrains Mono' }}
                      interval={0}
                      angle={-28}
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
                        backgroundColor: '#141416',
                        border: '1px solid rgba(255,255,255,0.14)',
                        borderRadius: 6,
                        fontSize: 11,
                        fontFamily: 'JetBrains Mono',
                      }}
                      formatter={(val: number) => [`${val.toFixed(2)}×`, 'Price Index']}
                    />
                    <Bar dataKey="price_index" radius={[3, 3, 0, 0]}>
                      {barData.map((entry) => (
                        <Cell
                          key={entry.zone_id}
                          fill={entry.zone_id === selectedZoneId ? '#FFFFFF' : '#F97316'}
                          fillOpacity={entry.zone_id === selectedZoneId ? 1 : 0.8}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.07]">
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400 mb-2">
                Venue Foot-Traffic Wave (Attendees)
              </div>
              <div className="h-[160px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trendData} margin={{ top: 4, right: 8, left: -16, bottom: 8 }}>
                    <defs>
                      <linearGradient id="adTrendFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#06B6D4" stopOpacity={0.38} />
                        <stop offset="100%" stopColor="#06B6D4" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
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
                        backgroundColor: '#141416',
                        border: '1px solid rgba(255,255,255,0.14)',
                        borderRadius: 6,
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

          {/* Sortable Commercial Zone Table */}
          <div className="rounded-lg bg-[#0C0C0E] border border-white/[0.07] overflow-hidden">
            <div className="px-3 py-2 border-b border-white/[0.08] flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                Zone Valuation Breakdown {loading ? '(Updating...)' : ''}
              </span>
              <span className="text-[10px] font-mono text-zinc-500">
                Click row to focus on map
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-white/[0.08] text-[9px] font-mono uppercase text-zinc-500">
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
                          isSel ? 'bg-white/[0.08] text-white' : 'hover:bg-white/[0.03] text-zinc-300'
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
        </div>
      </div>
    </div>
  );
}
