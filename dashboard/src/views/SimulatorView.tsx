import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Lock,
  MousePointerClick,
  RefreshCw,
  Unlock,
} from 'lucide-react';
import { APP_CONFIG } from '../api/config';

/**
 * Persistent Embedded Rust CAD & Crowd Simulator View.
 * Mounted permanently in Act 01 so scrolling never unmounts or resets the running Rust simulation.
 */
export function SimulatorView() {
  const simulatorUrl = APP_CONFIG.simulatorUrl;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'offline'>('loading');
  const [isInteractive, setIsInteractive] = useState(false);

  // Release iframe pointer capture on Escape so page scrolling resumes cleanly
  useEffect(() => {
    if (!isInteractive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsInteractive(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isInteractive]);

  const probeSimulator = useCallback(async () => {
    setStatus('loading');
    try {
      await fetch(simulatorUrl, { mode: 'no-cors', cache: 'no-store' });
      setStatus('loaded');
    } catch {
      setStatus('offline');
    }
  }, [simulatorUrl]);

  useEffect(() => {
    void probeSimulator();
  }, [probeSimulator, reloadNonce]);

  const handleReload = () => setReloadNonce((n) => n + 1);

  return (
    <div
      ref={wrapperRef}
      className={`flex flex-1 flex-col min-h-0 bg-[#09090B] overflow-hidden transition-all duration-300 ${
        isInteractive ? 'ring-1 ring-inset ring-cyan-400/50' : ''
      }`}
    >
      {/* Minimal Utility Strip — zero fake chrome, only real actions */}
      <div className="h-[38px] shrink-0 bg-[#121216] border-b border-white/[0.07] px-4 flex items-center justify-between gap-3 text-[11px]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono ${
              status === 'loaded'
                ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/25'
                : status === 'offline'
                  ? 'bg-amber-500/12 text-amber-300 border border-amber-500/25'
                  : 'bg-white/[0.05] text-zinc-400 border border-white/[0.08]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                status === 'loaded'
                  ? 'bg-emerald-400 animate-pulse'
                  : status === 'offline'
                    ? 'bg-amber-400'
                    : 'bg-zinc-500 animate-pulse'
              }`}
            />
            {status === 'loaded' ? 'TideBuilder Ready' : status === 'offline' ? 'Simulator Offline' : 'Connecting…'}
          </span>

          {isInteractive && (
            <span className="hidden sm:inline text-[10px] font-mono text-cyan-400/80">
              Canvas active · press Esc to scroll page
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {status !== 'offline' && (
            <button
              type="button"
              onClick={() => setIsInteractive((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-mono transition-all cursor-pointer ${
                isInteractive
                  ? 'bg-cyan-500/15 border-cyan-400/45 text-cyan-200 hover:bg-cyan-500/25'
                  : 'bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.09] text-zinc-200'
              }`}
              title={isInteractive ? 'Unlock page scrolling (Esc)' : 'Click to interact inside simulator'}
            >
              {isInteractive ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
              <span>{isInteractive ? 'Unlock Scroll' : 'Interact'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleReload}
            title="Reload Simulator"
            className="p-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300 hover:text-white transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
          </button>

          <a
            href={simulatorUrl.replace(/[?&]embed=true/, '')}
            target="_blank"
            rel="noopener noreferrer"
            title="Open Fullscreen in New Tab"
            className="flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-[10px] font-mono text-zinc-300 hover:text-white transition-colors"
          >
            <ExternalLink className="w-3 h-3" />
            <span className="hidden sm:inline">Full Screen</span>
          </a>
        </div>
      </div>

      {/* Persistent Full-Bleed Iframe + Scroll-Safe Interaction Gate */}
      <div className="relative flex-1 min-h-0 bg-[#09090B]">
        <iframe
          key={reloadNonce}
          src={simulatorUrl}
          title="Tidewatch Rust CAD & Crowd Simulator"
          onLoad={() => setStatus((prev) => (prev === 'offline' ? 'offline' : 'loaded'))}
          className={`w-full h-full border-0 bg-[#09090B] transition-opacity duration-500 ${
            status === 'offline'
              ? 'opacity-0 pointer-events-none'
              : isInteractive
                ? 'opacity-100 pointer-events-auto'
                : 'opacity-100 pointer-events-none'
          }`}
          allow="clipboard-read; clipboard-write"
        />

        {/* Sleek scroll-safe activation pill */}
        {status !== 'offline' && !isInteractive && (
          <div
            onClick={() => setIsInteractive(true)}
            className="absolute inset-0 z-10 cursor-pointer flex items-center justify-center bg-black/20 hover:bg-black/10 transition-colors group"
          >
            <div className="flex items-center gap-3 px-5 py-3 rounded-full bg-[#121216]/90 backdrop-blur-xl border border-white/[0.16] group-hover:border-cyan-400/60 shadow-[0_12px_48px_rgba(0,0,0,0.75)] transition-all duration-300 group-hover:scale-[1.03]">
              <span className="w-8 h-8 rounded-full bg-cyan-500/15 border border-cyan-400/40 flex items-center justify-center text-cyan-300">
                <MousePointerClick className="w-4 h-4" />
              </span>
              <div className="text-left pr-1">
                <div className="text-xs font-semibold text-white">Click to Enter CAD Studio</div>
                <div className="text-[10px] font-mono text-zinc-400">
                  Press Esc anytime to resume scrolling
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Clean Offline Fallback */}
        {status === 'offline' && (
          <div className="absolute inset-0 flex items-center justify-center p-6 bg-[#09090B]">
            <div className="max-w-md w-full rounded-2xl bg-[#121216] border border-white/[0.1] p-6 space-y-4 shadow-2xl text-center">
              <div className="w-11 h-11 mx-auto rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center text-amber-400">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-white">CAD Simulator Not Running</h3>
                <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">
                  Start the local CAD frontend on <code className="text-cyan-300 font-mono">:5173</code>{' '}
                  and Rust engine on <code className="text-cyan-300 font-mono">:3001</code> to build
                  and simulate live inside this canvas.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleReload}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white text-[#09090B] text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry
                </button>
                <a
                  href={simulatorUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium text-zinc-200 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Direct
                </a>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
