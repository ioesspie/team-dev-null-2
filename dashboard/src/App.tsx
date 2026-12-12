import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeftRight, Cpu, FileDown, Radio, RefreshCw, TrendingUp } from 'lucide-react';
import {
  ParallaxBackdrop,
  RevealHeader,
  ScrollProgressBeam,
  ScrollStage,
} from './components/ScrollStage';
import { TopBar } from './components/TopBar';
import { useTidewatchData } from './hooks/useTidewatchData';
import type { AppView } from './types/contracts';
import { BusinessAdsView } from './views/BusinessAdsView';
import { HomeView } from './views/HomeView';
import { LiveOpsView } from './views/LiveOpsView';
import { ModelProofView } from './views/ModelProofView';
import { SimulatorView } from './views/SimulatorView';

const SECTION_IDS: AppView[] = [
  'home',
  'live-ops',
  'business-ads',
  'model-proof',
  'simulator',
];

export default function App() {
  const [activeView, setActiveView] = useState<AppView>('home');
  const [confirmSampleOpen, setConfirmSampleOpen] = useState<boolean>(false);
  const data = useTidewatchData();

  const isProgrammaticScrollRef = useRef(false);
  const scrollLockTimeoutRef = useRef<number | null>(null);

  const totalAttendance = Math.round(data.densityFrame?.totalPeople ?? 0);
  const peakPpm2 = data.densityFrame?.peakPpm2 ?? 0;

  // Handle initial hash (e.g. #live-ops or #simulator from standalone Simulator) or start at #home
  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, '') as AppView;
    if (SECTION_IDS.includes(hash) && hash !== 'home') {
      const el = document.getElementById(hash);
      if (el) {
        setActiveView(hash);
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  // Smooth-scroll section jump handler for TopBar & HomeView navigation buttons
  const handleNavigate = useCallback((view: AppView) => {
    setActiveView(view);
    isProgrammaticScrollRef.current = true;

    if (scrollLockTimeoutRef.current !== null) {
      window.clearTimeout(scrollLockTimeoutRef.current);
    }
    scrollLockTimeoutRef.current = window.setTimeout(() => {
      isProgrammaticScrollRef.current = false;
      scrollLockTimeoutRef.current = null;
    }, 700);

    const el = document.getElementById(view);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  // Listen for postMessage from embedded Simulator toolbar ("Live Ops" button)
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.data && typeof e.data === 'object' && (e.data as { type?: string }).type === 'tidewatch:jump-live-ops') {
        data.setDataMode('live');
        data.restoreFromSimulator();
        handleNavigate('live-ops');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [data.setDataMode, data.restoreFromSimulator, handleNavigate]);

  // IntersectionObserver scroll-spy to keep TopBar active pill synced with viewport
  useEffect(() => {
    const visibleHeights = new Map<AppView, number>();
    for (const id of SECTION_IDS) {
      visibleHeights.set(id, 0);
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.id as AppView;
          visibleHeights.set(id, entry.isIntersecting ? entry.intersectionRect.height : 0);
        }

        if (isProgrammaticScrollRef.current) return;

        let bestId: AppView = 'home';
        let bestHeight = -1;
        for (const id of SECTION_IDS) {
          const h = visibleHeights.get(id) ?? 0;
          if (h > bestHeight) {
            bestHeight = h;
            bestId = id;
          }
        }

        if (bestHeight > 0) {
          setActiveView(bestId);
        }
      },
      {
        rootMargin: '-44px 0px 0px 0px',
        threshold: [0, 0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 1],
      },
    );

    for (const id of SECTION_IDS) {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    }

    return () => {
      observer.disconnect();
      if (scrollLockTimeoutRef.current !== null) {
        window.clearTimeout(scrollLockTimeoutRef.current);
      }
    };
  }, []);

  return (
    <div className="min-h-screen w-full flex flex-col bg-[#0C0C0E] text-[#F4F4F5] relative">
      {/* Parallax volumetric glow & blueprint grid behind all sections */}
      <ParallaxBackdrop />

      <TopBar
        activeView={activeView}
        onSelectView={handleNavigate}
        venueName={data.venue?.name ?? 'Beach Please 2027'}
        dataMode={data.dataMode}
        onChangeDataMode={data.setDataMode}
        currentTimeS={data.currentTimeS}
        gatesOpenMin={data.venue?.gates_open_min}
        totalAttendance={totalAttendance}
        peakPpm2={peakPpm2}
        alertCount={data.alerts.length}
        isLiveConnected={!data.venueError && !data.frameError}
      />

      {/* Glowing scroll progress ribbon under TopBar */}
      <ScrollProgressBeam />

      {/* Continuous Vertically Scrollable Dashboard Sections */}
      <main className="relative z-10 flex-1 pt-[44px] scroll-smooth">
        {/* 1. Home Overview */}
        <section id="home" className="scroll-mt-[44px]">
          <HomeView
            venue={data.venue}
            dataMode={data.dataMode}
            currentTimeS={data.currentTimeS}
            totalAttendance={totalAttendance}
            peakPpm2={peakPpm2}
            alertCount={data.alerts.length}
            onNavigate={handleNavigate}
          />
        </section>

        {/* 2. Live Ops Spatial Workspace (Integrated Embedded Frame with 3D Scroll Stage) */}
        <section id="live-ops" className="scroll-mt-[44px] border-t border-white/[0.08]">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-6">
            <RevealHeader className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.2em] text-emerald-400 mb-1.5">
                  <Radio className="w-3.5 h-3.5" />
                  <span>Live Spatial Operations</span>
                </div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                  Live Ops — Crowd Telemetry & Emergency Routing
                </h2>
                <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 max-w-2xl">
                  Inspect live density heatmaps, corridor alerts, and crowd-avoiding A* ambulance
                  routes. Hold <span className="font-mono text-zinc-300">⌘ / Ctrl + scroll</span> to
                  zoom the map while page scrolling stays uninterrupted.
                </p>
              </div>
              <span className="hidden md:inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#141416] border border-white/[0.08] font-mono text-[10px] text-zinc-400">
                V Select · I Medic · Space Play/Pause · 0 Fit
              </span>
            </RevealHeader>

            <ScrollStage accent="emerald">
              <div className="h-[78vh] min-h-[600px] max-h-[820px] rounded-2xl border border-white/[0.12] bg-[#141416] shadow-2xl overflow-hidden flex flex-col">
                <div className="h-[34px] shrink-0 bg-[#141416] border-b border-white/[0.08] px-3.5 flex items-center justify-between gap-3 text-[11px]">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="flex items-center gap-1.5 mr-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
                    </span>
                    <span className="font-medium text-zinc-200 whitespace-nowrap">
                      Tidewatch Live Ops Workspace
                    </span>
                    <span className="text-white/15">|</span>
                    <span className="font-mono text-[10px] text-emerald-400 truncate">
                      {data.dataMode === 'live'
                        ? data.sampleOverride
                          ? 'SAMPLE OVERWRITE (SIMULATOR UNCHANGED)'
                          : data.liveSimSource === 'rust-live'
                            ? 'LIVE RUST STREAM'
                            : 'SIMULATOR JSON + MOCK SIM'
                        : 'INTERACTIVE CANVAS'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {data.dataMode === 'live' && !data.sampleOverride && (
                      <button
                        type="button"
                        onClick={() => setConfirmSampleOpen(true)}
                        className="flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[10px] font-mono text-amber-300 transition-colors cursor-pointer"
                        title="Overwrite current Live Ops project with the Beach Please 2027 sample (does not modify the Simulator)"
                      >
                        <FileDown className="w-3 h-3" />
                        <span>Overwrite with Sample</span>
                      </button>
                    )}
                    {data.dataMode === 'live' && data.sampleOverride && (
                      <button
                        type="button"
                        onClick={data.restoreFromSimulator}
                        className="flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[10px] font-mono text-emerald-300 transition-colors cursor-pointer"
                        title="Reload the active venue JSON from the CAD Simulator"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Reload Simulator JSON</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleNavigate('simulator')}
                      className="flex items-center gap-1 px-2 py-0.5 rounded bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-[10px] font-mono text-cyan-300 transition-colors cursor-pointer"
                      title="Jump to CAD Simulator to edit layout or control simulation"
                    >
                      <Cpu className="w-3 h-3" />
                      <span>Edit in Simulator</span>
                    </button>
                  </div>
                </div>

                <LiveOpsView
                  venue={data.venue}
                  venueLoading={data.venueLoading}
                  venueError={data.venueError}
                  frameError={data.frameError}
                  onRetryLoad={data.retryLoad}
                  dataMode={
                    data.dataMode === 'live' &&
                    !data.sampleOverride &&
                    data.liveSimSource === 'rust-live'
                      ? 'live'
                      : data.dataMode === 'live'
                        ? 'mock'
                        : data.dataMode
                  }
                  followLive={data.followLive}
                  onToggleFollowLive={data.toggleFollowLive}
                  timeline={data.timeline}
                  sparkline={data.sparkline}
                  currentTimeS={data.currentTimeS}
                  onSeek={data.seekTo}
                  onJumpPlus5Min={data.jumpPlus5Min}
                  isPlaying={data.isPlaying}
                  onTogglePlay={() => data.setIsPlaying((p) => !p)}
                  speed={data.speed}
                  onChangeSpeed={data.setSpeed}
                  densityFrame={data.densityFrame}
                  zonesMetrics={data.zonesMetrics}
                  alerts={data.alerts}
                  activeRoute={data.activeRoute}
                  routeLoading={data.routeLoading}
                  routeError={data.routeError}
                  selectedAlternativeId={data.selectedAlternativeId}
                  onSelectAlternative={data.setSelectedAlternativeId}
                  onPlaceIncident={data.placeIncident}
                  onClearIncident={data.clearIncident}
                />
              </div>
            </ScrollStage>
          </div>
        </section>

        {/* 3. Business & Dynamic Ad Pricing (Integrated Embedded Frame with 3D Scroll Stage) */}
        <section id="business-ads" className="scroll-mt-[44px] border-t border-white/[0.08]">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-6">
            <RevealHeader className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.2em] text-orange-400 mb-1.5">
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Commercial Foot-Traffic Valuation</span>
                </div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                  Business & Dynamic Ad Pricing
                </h2>
                <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 max-w-2xl">
                  Compare verified person-minutes and modeled sponsorship inventory across venue
                  zones and festival time windows.
                </p>
              </div>
            </RevealHeader>

            <ScrollStage accent="orange">
              <div className="h-[78vh] min-h-[600px] max-h-[820px] rounded-2xl border border-white/[0.12] bg-[#141416] shadow-2xl overflow-hidden flex flex-col">
                <BusinessAdsView
                  venue={data.venue}
                  dataMode={data.dataMode}
                  sparkline={data.sparkline}
                  liveSyncTick={data.liveSyncTick}
                  sampleOverride={data.sampleOverride}
                  liveSimSource={data.liveSimSource}
                />
              </div>
            </ScrollStage>
          </div>
        </section>

        {/* 4. Model Proof & Aerial Validation */}
        <section id="model-proof" className="scroll-mt-[44px] border-t border-white/[0.08]">
          <ModelProofView />
        </section>

        {/* 5. Persistent Rust CAD & Crowd Simulator (Integrated Embedded Frame with 3D Scroll Stage) */}
        <section id="simulator" className="scroll-mt-[44px] border-t border-white/[0.08]">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-6">
            <RevealHeader className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <div className="inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-400 mb-1.5">
                  <Cpu className="w-3.5 h-3.5" />
                  <span>Agent-Based Physics Engine</span>
                </div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-white">
                  Rust CAD & Crowd Simulator
                </h2>
                <p className="text-xs sm:text-sm text-zinc-400 mt-1.5 max-w-2xl">
                  Embedded 2D CAD venue editor and real-time Rust crowd physics simulator. Click
                  inside the frame to interact, or press <span className="font-mono text-zinc-300">Esc</span>{' '}
                  to return to page scrolling.
                </p>
              </div>
            </RevealHeader>

            <ScrollStage accent="cyan">
              <div className="h-[78vh] min-h-[600px] max-h-[820px] rounded-2xl border border-white/[0.12] bg-[#141416] shadow-2xl overflow-hidden flex flex-col">
                <SimulatorView
                  onJumpToLiveOps={() => {
                    if (data.dataMode !== 'live') {
                      data.setDataMode('live');
                    }
                    data.restoreFromSimulator();
                    handleNavigate('live-ops');
                  }}
                />
              </div>
            </ScrollStage>
          </div>
        </section>
      </main>

      {/* Warning Confirmation Modal before overwriting Live Ops JSON with Sample */}
      {confirmSampleOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="overwrite-sample-title"
        >
          <div className="max-w-md w-full rounded-2xl bg-[#141416] border border-amber-500/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3
                  id="overwrite-sample-title"
                  className="text-sm font-semibold text-white tracking-tight"
                >
                  Overwrite Live Ops Project with Sample?
                </h3>
                <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                  This will replace the current Live Ops venue JSON and mock simulation with the{' '}
                  <strong className="text-zinc-200">Beach Please 2027</strong> sample project.
                </p>
              </div>
            </div>

            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 text-[11px] text-emerald-200 leading-relaxed">
              <strong className="font-semibold text-emerald-300">Simulator layout is safe:</strong>{' '}
              Overwriting here only updates the Dashboard view and will <strong>not</strong> modify
              your layout in the CAD Simulator. You can click <em>Reload Simulator JSON</em> anytime
              to restore it.
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmSampleOpen(false)}
                className="px-3.5 py-2 rounded-lg bg-[#1C1C20] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-medium text-zinc-200 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmSampleOpen(false);
                  data.overwriteWithSample();
                }}
                className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#09090B] text-xs font-semibold transition-colors cursor-pointer"
              >
                Yes, Overwrite Live Ops
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Always-visible Floating Quick-Switch Pill for effortless cycling between Simulator & Live Ops */}
      <div className="fixed bottom-5 right-5 z-40 flex items-center gap-1.5">
        {activeView === 'simulator' ? (
          <button
            type="button"
            onClick={() => {
              if (data.dataMode !== 'live') {
                data.setDataMode('live');
              }
              data.restoreFromSimulator();
              handleNavigate('live-ops');
            }}
            className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#141416]/95 hover:bg-[#1C1C20] backdrop-blur-md border border-emerald-400/45 text-xs font-medium text-emerald-200 shadow-2xl transition-all cursor-pointer"
            title="Switch to LIVE mode and jump to Live Ops heatmap, alerts & emergency routing"
          >
            <Radio className="w-3.5 h-3.5 text-emerald-400" />
            <span>Jump to Live Ops</span>
            <ArrowLeftRight className="w-3 h-3 text-emerald-400/70" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => handleNavigate('simulator')}
            className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-[#141416]/95 hover:bg-[#1C1C20] backdrop-blur-md border border-cyan-400/45 text-xs font-medium text-cyan-200 shadow-2xl transition-all cursor-pointer"
            title="Jump to CAD Simulator to edit layout or control simulation"
          >
            <Cpu className="w-3.5 h-3.5 text-cyan-400" />
            <span>Jump to Simulator</span>
            <ArrowLeftRight className="w-3 h-3 text-cyan-400/70" />
          </button>
        )}
      </div>
    </div>
  );
}
