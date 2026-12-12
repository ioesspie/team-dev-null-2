import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  ExternalLink,
  MousePointerClick,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { APP_CONFIG } from '../api/config';

interface SimulatorViewProps {
  onJumpToLiveOps?: () => void;
}

/**
 * Persistent Embedded Rust CAD & Crowd Simulator View.
 * Mounted permanently as its own full-viewport section in the vertical scroll flow
 * so scrolling never unmounts or resets the running Rust simulation.
 */
export function SimulatorView({ onJumpToLiveOps }: SimulatorViewProps) {
  const simulatorUrl = APP_CONFIG.simulatorUrl;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'offline'>('loading');
  const [isInteractive, setIsInteractive] = useState(false);

  // Only release iframe interaction when the user explicitly clicks "Unlock Page Scroll (Esc)" or presses Escape
  useEffect(() => {
    if (!isInteractive) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsInteractive(false);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isInteractive]);

  // Lightweight reachability check when visible or reloaded so offline state is cleanly surfaced
  const probeSimulator = useCallback(async () => {
    setStatus('loading');
    try {
      // `no-cors` fetch resolves if TCP/HTTP server is listening, rejects immediately on connection refused
      await fetch(simulatorUrl, { mode: 'no-cors', cache: 'no-store' });
      setStatus('loaded');
    } catch {
      setStatus('offline');
    }
  }, [simulatorUrl]);

  useEffect(() => {
    // Run initial probe once on mount (or reload)
    void probeSimulator();
  }, [probeSimulator, reloadNonce]);

  const handleReload = () => {
    setReloadNonce((n) => n + 1);
  };

  return (
    <div
      ref={wrapperRef}
      className={`flex flex-1 flex-col min-h-0 bg-[#0C0C0E] overflow-hidden transition-shadow ${
        isInteractive ? 'ring-1 ring-inset ring-cyan-400/50' : ''
      }`}
    >
      {/* Slim Non-Intrusive Utility Strip */}
      <div className="h-[34px] shrink-0 bg-[#141416] border-b border-white/[0.08] px-3.5 flex items-center justify-between gap-3 text-[11px]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex items-center gap-1.5 mr-0.5">
            <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
            <span className="w-2.5 h-2.5 rounded-full bg-white/[0.12]" />
          </span>
          <Cpu className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="font-medium text-zinc-200 whitespace-nowrap">
            TideBuilder
          </span>
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono uppercase ${
              status === 'loaded'
                ? 'bg-emerald-500/15 text-emerald-300'
                : status === 'offline'
                  ? 'bg-amber-500/15 text-amber-300'
                  : 'bg-zinc-800 text-zinc-400'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                status === 'loaded'
                  ? 'bg-emerald-400'
                  : status === 'offline'
                    ? 'bg-amber-400'
                    : 'bg-zinc-500 animate-pulse'
              }`}
            />
            {status === 'loaded' ? 'Mounted & Alive' : status === 'offline' ? 'Offline' : 'Connecting'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onJumpToLiveOps && (
            <button
              type="button"
              onClick={() => {
                setIsInteractive(false);
                onJumpToLiveOps();
              }}
              className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[10px] font-mono text-emerald-300 transition-colors cursor-pointer"
              title="Switch to LIVE mode and jump to Live Ops heatmap & routing"
            >
              <Radio className="w-3 h-3" />
              <span>Inspect in Live Ops</span>
            </button>
          )}
          {status !== 'offline' && (
            <button
              type="button"
              onClick={() => setIsInteractive((v) => !v)}
              className={`flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-mono transition-colors cursor-pointer ${
                isInteractive
                  ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/25'
                  : 'bg-[#1C1C20] hover:bg-white/[0.12] border-white/[0.08] text-zinc-200'
              }`}
              title={
                isInteractive
                  ? 'Release pointer so mouse wheel scrolls the main page (Esc)'
                  : 'Enable mouse & wheel interaction inside the simulator'
              }
            >
              <MousePointerClick className="w-3 h-3" />
              <span>{isInteractive ? 'Unlock Page Scroll (Esc)' : 'Interact'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleReload}
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#1C1C20] hover:bg-white/[0.12] border border-white/[0.08] text-[10px] font-mono text-zinc-200 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Reload Simulator</span>
          </button>

          <a
            href={simulatorUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 px-2 py-1 rounded bg-[#1C1C20] hover:bg-white/[0.12] border border-white/[0.08] text-[10px] font-mono text-zinc-200 transition-colors"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Open in New Tab</span>
          </a>
        </div>
      </div>

      {/* Persistent Full-Bleed Iframe + Scroll-Safe Overlay + Clean Offline Fallback */}
      <div className="relative flex-1 min-h-0 bg-[#0C0C0E]">
        <iframe
          key={reloadNonce}
          src={simulatorUrl}
          title="Tidewatch Rust CAD & Crowd Simulator"
          onLoad={() => setStatus((prev) => (prev === 'offline' ? 'offline' : 'loaded'))}
          className={`w-full h-full border-0 bg-[#0C0C0E] ${
            status === 'offline'
              ? 'opacity-0 pointer-events-none'
              : isInteractive
                ? 'opacity-100 pointer-events-auto'
                : 'opacity-100 pointer-events-none'
          }`}
          allow="clipboard-read; clipboard-write"
        />

        {/* Press-to-Enable overlay: blocks all iframe hover/wheel/drag until clicked so page scrolling stays 100% smooth */}
        {status !== 'offline' && !isInteractive && (
          <div
            onClick={() => setIsInteractive(true)}
            className="absolute inset-0 z-10 cursor-pointer flex items-center justify-center bg-black/25 hover:bg-black/15 backdrop-blur-[1px] transition-all group"
          >
            <div className="flex flex-col items-center gap-1.5 px-5 py-3 rounded-2xl bg-[#141416]/95 backdrop-blur-md border border-white/[0.16] group-hover:border-cyan-400/60 shadow-2xl transition-all group-hover:scale-[1.02]">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-white">
                <MousePointerClick className="w-4 h-4 text-cyan-400" />
                <span>Press to Enable Simulator</span>
              </div>
              <span className="text-[10px] font-mono text-zinc-400">
                Click to pan, pinch-zoom &amp; place · Website scroll stays free
              </span>
            </div>
          </div>
        )}

        {status === 'offline' && (
          <div className="absolute inset-0 flex items-center justify-center p-6 bg-[#0C0C0E]">
            <div className="max-w-lg w-full rounded-xl bg-[#141416] border border-white/[0.1] p-6 space-y-4 shadow-2xl">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-white">
                    Simulator Server Not Reachable
                  </h2>
                  <p className="text-[11px] font-mono text-zinc-500">{simulatorUrl}</p>
                </div>
              </div>

              <p className="text-xs text-zinc-400 leading-relaxed">
                The separate Rust-powered 2D CAD & Crowd Simulator isn&apos;t responding at the
                configured <code className="text-cyan-300 font-mono">VITE_SIMULATOR_URL</code>.
                Your Live Ops workspace remains fully operational in the meantime.
              </p>

              <div className="p-3 rounded-lg bg-[#0C0C0E] border border-white/[0.07] text-[11px] font-mono text-zinc-400 space-y-1">
                <div className="text-zinc-300 font-semibold">Local Quick Start:</div>
                <div>1. Start the Rust simulator engine & frontend on port 5173</div>
                <div>2. Or configure VITE_SIMULATOR_URL=/sim/?embed=true in production</div>
              </div>

              <div className="flex items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleReload}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-[#09090B] text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry Connection
                </button>
                <a
                  href={simulatorUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1C1C20] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium text-zinc-200 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Direct URL
                </a>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
