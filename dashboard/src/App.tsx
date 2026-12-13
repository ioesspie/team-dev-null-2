import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowUp, FileDown, RefreshCw } from 'lucide-react';
import { BrandLogo } from './components/BrandLogo';
import { DesktopLiveShell } from './components/DesktopLiveShell';
import { DownloadSection } from './components/DownloadSection';
import {
  ParallaxBackdrop,
  ScrollProgressBeam,
  ScrollStage,
} from './components/ScrollStage';
import { SideStoryRail, StoryChapterHeader } from './components/StoryChapter';
import { TopBar } from './components/TopBar';
import { useTidewatchData } from './hooks/useTidewatchData';
import type { AppView } from './types/contracts';
import { EmbeddedLiveView } from './views/EmbeddedLiveView';
import { HomeView } from './views/HomeView';
import { HostInsightsView } from './views/HostInsightsView';
import { LiveOpsView } from './views/LiveOpsView';
import { ModelProofView } from './views/ModelProofView';
import { SimulatorView } from './views/SimulatorView';
import { WhyUsView } from './views/WhyUsView';

// Narrative story flow: Prologue -> 00 Why Us -> 01 Design -> 02 Vision -> 03 Live Ops -> 04 Host Insights
const SECTION_IDS: AppView[] = [
  'home',
  'why-us',
  'simulator',
  'model-proof',
  'live-ops',
  'business-ads',
  'download',
];

function isStandaloneLiveMode(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.pathname.startsWith('/live')) return true;
  try {
    return new URLSearchParams(window.location.search).get('app') === 'live';
  } catch {
    return false;
  }
}

export default function App() {
  if (isStandaloneLiveMode()) {
    return <DesktopLiveShell />;
  }

  return <DashboardStoryApp />;
}

function DashboardStoryApp() {
  const [activeView, setActiveView] = useState<AppView>('home');
  const [confirmSampleOpen, setConfirmSampleOpen] = useState<boolean>(false);
  const data = useTidewatchData();

  const isProgrammaticScrollRef = useRef(false);
  const scrollLockTimeoutRef = useRef<number | null>(null);

  const peakPpm2 = data.densityFrame?.peakPpm2 ?? 0;

  // Handle initial URL hash (e.g. #live-ops or #simulator) or start cleanly at Prologue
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

  // Smooth-scroll section jump handler
  const handleNavigate = useCallback((view: AppView) => {
    setActiveView(view);
    isProgrammaticScrollRef.current = true;

    if (scrollLockTimeoutRef.current !== null) {
      window.clearTimeout(scrollLockTimeoutRef.current);
    }
    scrollLockTimeoutRef.current = window.setTimeout(() => {
      isProgrammaticScrollRef.current = false;
      scrollLockTimeoutRef.current = null;
    }, 750);

    if (view === 'home') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const el = document.getElementById(view);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  // Listen for postMessage from embedded Simulator toolbar
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (
        e.data &&
        typeof e.data === 'object' &&
        (e.data as { type?: string }).type === 'tidewatch:jump-live-ops'
      ) {
        data.setDataMode('live');
        data.restoreFromSimulator();
        handleNavigate('live-ops');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [data.setDataMode, data.restoreFromSimulator, handleNavigate]);

  // IntersectionObserver scroll-spy to keep TopBar & SideStoryRail synced with active chapter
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
        rootMargin: '-52px 0px 0px 0px',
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
    <div className="min-h-screen w-full flex flex-col bg-[#09090B] text-[#F4F4F5] relative">
      {/* Parallax volumetric ambient glow & CAD grid */}
      <ParallaxBackdrop />

      <TopBar
        activeView={activeView}
        onSelectView={handleNavigate}
        dataMode={data.dataMode}
        onChangeDataMode={data.setDataMode}
        currentTimeS={data.currentTimeS}
        gatesOpenMin={data.venue?.gates_open_min}
        peakPpm2={peakPpm2}
        alertCount={data.alerts.length}
        isLiveConnected={!data.venueError && !data.frameError}
      />

      {/* Multi-act glowing scroll progress beam */}
      <ScrollProgressBeam />

      {/* Minimal floating right-edge chapter rail (2xl+) */}
      <SideStoryRail activeView={activeView} onNavigate={handleNavigate} />

      <main className="relative z-10 flex-1 pt-[52px]">
        {/* PROLOGUE: Cinematic Hero + Story Arc */}
        <section id="home" className="scroll-mt-[52px]">
          <HomeView onNavigate={handleNavigate} />
        </section>

        {/* ACT 00: WHY US (Preventing Real-World Festival Crowd Tragedies) */}
        <section id="why-us" className="scroll-mt-[52px]">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pb-20">
            <StoryChapterHeader
              step="00"
              eyebrow="Why Us"
              title="Crowd tragedies are preventable."
              subtitle="Untested barriers + blind live ops = fatal crushes. Tidewatch fixes both."
              kind="why"
            />

            <ScrollStage accent="rose">
              <WhyUsView onNavigate={handleNavigate} />
            </ScrollStage>
          </div>
        </section>

        {/* ACT 01: DESIGN & SIMULATE (CAD Blueprint + Rust Physics) */}
        <section id="simulator" className="scroll-mt-[52px]">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pb-20">
            <StoryChapterHeader
              step="01"
              eyebrow="Innovate & Blueprint"
              title="Design your venue. Stress-test the crowd before gates open."
              subtitle="Sketch stages, fences, guards, and ad spots on a metric CAD canvas — then fire up the Rust crowd physics engine to spot bottlenecks before a single ticket is scanned."
              kind="design"
            />

            <ScrollStage accent="cyan">
              <div className="h-[78vh] min-h-[600px] max-h-[840px] flex flex-col overflow-hidden">
                <SimulatorView />
              </div>
            </ScrollStage>
          </div>
        </section>

        {/* ACT 02: PERCEIVE & VERIFY (Vision AI Density Model) */}
        <section id="model-proof" className="scroll-mt-[52px]">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pb-20">
            <StoryChapterHeader
              step="02"
              eyebrow="See Through Vision AI"
              title="Turn raw aerial cameras into live crowd heatmaps."
              subtitle="When the festival starts, our neural density model converts drone and pillar-camera photos into real-time head counts and spatial heatmaps directly in the browser."
              kind="vision"
            />

            <ScrollStage accent="violet">
              <ModelProofView />
            </ScrollStage>
          </div>
        </section>

        {/* ACT 03: COMMAND LIVE OPS (Real-time Telemetry + A* Emergency Routing) */}
        <section id="live-ops" className="scroll-mt-[52px]">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pb-20">
            <StoryChapterHeader
              step="03"
              eyebrow="Protect in Real Time"
              title="Spot crushes early. Route paramedics through the safest path."
              subtitle="Monitor live crowd pressure across every corridor, scrub forward in time, and drop a medical incident pin to compute dynamic crowd-avoiding A* ambulance routes."
              kind="protect"
            />

            <ScrollStage accent="emerald">
              <div className="h-[78vh] min-h-[600px] max-h-[840px] flex flex-col overflow-hidden">
                <EmbeddedLiveView
                  fallback={
                    <>
                      {/* Contextual sync bar shown ONLY in LIVE mode when using built-in fallback */}
                      {data.dataMode === 'live' && (
                        <div className="h-[36px] shrink-0 bg-[#121216] border-b border-white/[0.07] px-3.5 flex items-center justify-between gap-3 text-[11px]">
                          <div className="flex items-center gap-2 font-mono text-[10px] text-emerald-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                            <span>
                              {data.sampleOverride
                                ? 'BEACH PLEASE SAMPLE OVERRIDE (SIMULATOR SAFE)'
                                : data.liveSimSource === 'rust-live'
                                  ? 'STREAMING LIVE FROM RUST ENGINE'
                                  : 'SYNCED WITH SIMULATOR LAYOUT'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {!data.sampleOverride ? (
                              <button
                                type="button"
                                onClick={() => setConfirmSampleOpen(true)}
                                className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/12 hover:bg-amber-500/22 border border-amber-500/35 text-[10px] font-mono text-amber-300 transition-colors cursor-pointer"
                              >
                                <FileDown className="w-3 h-3" />
                                <span>Load Sample Venue</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={data.restoreFromSimulator}
                                className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/12 hover:bg-emerald-500/22 border border-emerald-500/35 text-[10px] font-mono text-emerald-300 transition-colors cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                                <span>Restore Simulator Layout</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}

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
                    </>
                  }
                />
              </div>
            </ScrollStage>
          </div>
        </section>

        {/* ACT 04: HOST INSIGHTS (How Festival Organizers Use Tidewatch) */}
        <section id="business-ads" className="scroll-mt-[52px]">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 pb-20">
            <StoryChapterHeader
              step="04"
              eyebrow="For Festival Hosts"
              title="Safer crowds. Smarter festivals."
              subtitle="Before gates open, during the show, and for next year's layout."
              kind="insights"
            />

            <ScrollStage accent="orange">
              <HostInsightsView onNavigate={handleNavigate} />
            </ScrollStage>
          </div>
        </section>

        {/* FINALE: DOWNLOAD DESKTOP BUNDLE */}
        <section id="download" className="scroll-mt-[52px] border-t border-white/[0.06] pt-14">
          <DownloadSection />
        </section>

        {/* Clean Narrative Finale Footer */}
        <footer className="border-t border-white/[0.07] bg-[#09090B]/80 backdrop-blur-md">
          <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-10 flex flex-col sm:flex-row items-center justify-between gap-4">
            <BrandLogo variant="topbar" />
            <p className="text-xs text-zinc-500 font-mono">
              Design · Perceive · Protect · Monetize — Built by team-dev-null
            </p>
            <button
              type="button"
              onClick={() => handleNavigate('home')}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-medium text-zinc-200 transition-all hover:-translate-y-0.5 cursor-pointer"
            >
              <ArrowUp className="w-3.5 h-3.5 text-cyan-400" />
              <span>Back to Top</span>
            </button>
          </div>
        </footer>
      </main>

      {/* Confirmation Modal before loading Sample Venue in LIVE mode */}
      {confirmSampleOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="overwrite-sample-title"
        >
          <div className="max-w-md w-full rounded-2xl bg-[#121216] border border-amber-500/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3
                  id="overwrite-sample-title"
                  className="text-sm font-semibold text-white tracking-tight"
                >
                  Load Beach Please 2027 Sample?
                </h3>
                <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                  Temporarily switches Live Ops to the sample venue without changing your layout in
                  the CAD Simulator. You can restore your layout anytime.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmSampleOpen(false)}
                className="px-3.5 py-2 rounded-lg bg-[#1A1A20] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-medium text-zinc-200 transition-colors cursor-pointer"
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
                Load Sample
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
