import { useEffect } from 'react';
import { AlertTriangle, RefreshCw, WifiOff, X } from 'lucide-react';
import { LiveMapCanvas } from './overlay/LiveMapCanvas';
import { useLiveStore } from './state/useLiveStore';
import { LiveInspector } from './ui/LiveInspector';
import { LiveToolRail } from './ui/LiveToolRail';
import { LiveTopBar } from './ui/LiveTopBar';
import { TimelineBar } from './ui/TimelineBar';

export default function App() {
  const initialize = useLiveStore((s) => s.initialize);
  const isPlaying = useLiveStore((s) => s.isPlaying);
  const playbackSpeed = useLiveStore((s) => s.playbackSpeed);
  const dataMode = useLiveStore((s) => s.dataMode);
  const sourceStatus = useLiveStore((s) => s.sourceStatus);
  const lastError = useLiveStore((s) => s.lastError);
  const toasts = useLiveStore((s) => s.toasts);
  const stepForward = useLiveStore((s) => s.stepForward);
  const pollLiveTick = useLiveStore((s) => s.pollLiveTick);
  const retryLiveConnection = useLiveStore((s) => s.retryLiveConnection);
  const setDataMode = useLiveStore((s) => s.setDataMode);
  const dismissToast = useLiveStore((s) => s.dismissToast);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // Historical / Mock playback timer
  useEffect(() => {
    if (!isPlaying) return;
    const ms = Math.round(900 / playbackSpeed);
    const id = window.setInterval(() => {
      void stepForward(1);
    }, ms);
    return () => window.clearInterval(id);
  }, [isPlaying, playbackSpeed, stepForward]);

  // LIVE mode polling loop
  useEffect(() => {
    if (dataMode !== 'live') return;
    const id = window.setInterval(() => {
      void pollLiveTick();
    }, 2000);
    return () => window.clearInterval(id);
  }, [dataMode, pollLiveTick]);

  // Global keyboard shortcuts (never intercepts input/textarea/select)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'SELECT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      const store = useLiveStore.getState();

      if (e.code === 'Space') {
        e.preventDefault();
        store.togglePlay();
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'v') {
        store.setActiveTool('select');
      } else if (key === 'i') {
        store.setActiveTool('medic');
      } else if (e.key === 'Escape') {
        store.setActiveTool('select');
        store.setSelectedZoneId(null);
      } else if (key === '0') {
        e.preventDefault();
        store.triggerFitView();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        store.triggerZoom(1);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        store.triggerZoom(-1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#09090B] text-[#e4e4e7] overflow-hidden">
      <LiveTopBar />

      {/* Visible Source Status Banner when Offline or Stale */}
      {sourceStatus !== 'connected' && (
        <div
          className={`shrink-0 px-3 py-1.5 border-b text-xs flex items-center justify-between gap-3 ${
            sourceStatus === 'offline'
              ? 'bg-red-950/75 border-red-500/50 text-red-200'
              : 'bg-amber-950/60 border-amber-500/50 text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {sourceStatus === 'offline' ? (
              <WifiOff className="w-3.5 h-3.5 text-red-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            )}
            <span className="truncate font-mono text-[11px]">
              <strong>{dataMode.toUpperCase()} {sourceStatus.toUpperCase()}:</strong>{' '}
              {lastError || 'No recent density updates received.'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void retryLiveConnection()}
              className="px-2 py-0.5 rounded-sm bg-white/10 hover:bg-white/20 text-[10px] font-mono flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              Retry
            </button>
            {dataMode !== 'mock' && (
              <button
                type="button"
                onClick={() => void setDataMode('mock')}
                className="px-2 py-0.5 rounded-sm bg-white/10 hover:bg-white/20 text-[10px] font-mono"
              >
                Switch to MOCK
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Operations Workspace */}
      <div className="relative flex-1 flex min-h-0">
        <LiveToolRail />
        <LiveMapCanvas />
        <LiveInspector />

        {/* Visible Toast Stack */}
        {toasts.length > 0 && (
          <div className="fixed bottom-20 right-4 z-50 flex flex-col gap-1.5 max-w-sm pointer-events-none">
            {toasts.map((toast) => (
              <div
                key={toast.id}
                className={`pointer-events-auto rounded-md border px-3 py-2 shadow-xl backdrop-blur-md text-xs flex items-start justify-between gap-2 ${
                  toast.level === 'error'
                    ? 'bg-red-950/92 border-red-500/60 text-red-100'
                    : toast.level === 'warning'
                      ? 'bg-amber-950/92 border-amber-500/60 text-amber-100'
                      : 'bg-[#202024]/95 border-[#44444c] text-[#e5e5e5]'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[11px]">{toast.title}</div>
                  {toast.detail && (
                    <div className="text-[10.5px] opacity-85 mt-0.5 leading-snug">
                      {toast.detail}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="p-0.5 opacity-70 hover:opacity-100 shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <TimelineBar />
    </div>
  );
}
