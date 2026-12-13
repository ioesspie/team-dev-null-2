import { useCallback, useEffect, useState } from 'react';
import {
  ExternalLink,
  Lock,
  MousePointerClick,
  RefreshCw,
  Unlock,
} from 'lucide-react';
import { APP_CONFIG } from '../api/config';

interface EmbeddedLiveViewProps {
  /** Fallback rendered seamlessly if the standalone `live/` server (:5175) is not running */
  fallback: React.ReactNode;
}

/**
 * Embeds the unified standalone `live/` app (Live Ops + AI Statistics + Ads + Proof)
 * directly inside Act 03 of the Dashboard with scroll-safe pointer gating.
 * Automatically falls back to the built-in LiveOpsView if `live/` is offline.
 */
export function EmbeddedLiveView({ fallback }: EmbeddedLiveViewProps) {
  const liveUrl = APP_CONFIG.liveAppUrl;
  const [reloadNonce, setReloadNonce] = useState(0);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'offline'>('loading');
  const [isInteractive, setIsInteractive] = useState(false);

  useEffect(() => {
    if (!isInteractive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsInteractive(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isInteractive]);

  const probeLiveApp = useCallback(async () => {
    setStatus('loading');
    try {
      await fetch(liveUrl, { mode: 'no-cors', cache: 'no-store' });
      setStatus('loaded');
    } catch {
      setStatus('offline');
    }
  }, [liveUrl]);

  useEffect(() => {
    void probeLiveApp();
  }, [probeLiveApp, reloadNonce]);

  if (status === 'offline') {
    return <>{fallback}</>;
  }

  return (
    <div
      className={`flex flex-1 flex-col min-h-0 bg-[#09090B] overflow-hidden transition-all duration-300 ${
        isInteractive ? 'ring-1 ring-inset ring-emerald-400/50' : ''
      }`}
    >
      {/* Slim Utility Bar */}
      <div className="h-[38px] shrink-0 bg-[#121216] border-b border-white/[0.07] px-4 flex items-center justify-between gap-3 text-[11px]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono ${
              status === 'loaded'
                ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/25'
                : 'bg-white/[0.05] text-zinc-400 border border-white/[0.08]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                status === 'loaded' ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500 animate-pulse'
              }`}
            />
            {status === 'loaded' ? 'Live Ops & AI Studio Ready' : 'Connecting…'}
          </span>

          {isInteractive && (
            <span className="hidden sm:inline text-[10px] font-mono text-emerald-400/80">
              Canvas active · press Esc to scroll page
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setIsInteractive((v) => !v)}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-mono transition-all cursor-pointer ${
              isInteractive
                ? 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200 hover:bg-emerald-500/25'
                : 'bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.09] text-zinc-200'
            }`}
          >
            {isInteractive ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
            <span>{isInteractive ? 'Unlock Scroll' : 'Interact'}</span>
          </button>

          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            title="Reload Live Ops"
            className="p-1.5 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300 hover:text-white transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
          </button>

          <a
            href={liveUrl.replace(/[?&]embed=true/, '')}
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

      {/* Persistent Live App Iframe + Scroll-Safe Interaction Gate */}
      <div className="relative flex-1 min-h-0 bg-[#09090B]">
        <iframe
          key={reloadNonce}
          src={liveUrl}
          title="Tidewatch Live Ops & AI Analytics Studio"
          onLoad={() => setStatus('loaded')}
          className={`w-full h-full border-0 bg-[#09090B] ${
            isInteractive ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          allow="clipboard-read; clipboard-write"
        />

        {!isInteractive && (
          <div
            onClick={() => setIsInteractive(true)}
            className="absolute inset-0 z-10 cursor-pointer flex items-center justify-center bg-black/20 hover:bg-black/10 transition-colors group"
          >
            <div className="flex items-center gap-3 px-5 py-3 rounded-full bg-[#121216]/90 backdrop-blur-xl border border-white/[0.16] group-hover:border-emerald-400/60 shadow-[0_12px_48px_rgba(0,0,0,0.75)] transition-all duration-300 group-hover:scale-[1.03]">
              <span className="w-8 h-8 rounded-full bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center text-emerald-300">
                <MousePointerClick className="w-4 h-4" />
              </span>
              <div className="text-left pr-1">
                <div className="text-xs font-semibold text-white">Click to Enter Live Ops Studio</div>
                <div className="text-[10px] font-mono text-zinc-400">
                  Press Esc anytime to resume scrolling
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
