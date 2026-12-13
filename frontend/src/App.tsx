import { useEffect, useState } from 'react';
import { BlueprintCanvas } from './components/BlueprintCanvas';
import { InspectorPanel } from './components/InspectorPanel';
import { LandingPage } from './components/LandingPage';
import { ShortcutsModal } from './components/ShortcutsModal';
import { TelemetryPanel } from './components/TelemetryPanel';
import { TidewatchLogo } from './components/TidewatchLogo';
import { ToolPalette } from './components/ToolPalette';
import { TopBar } from './components/TopBar';
import { saveRecentProject } from './services/recents';
import { simClient, type SessionLimitInfo } from './services/simClient';
import { isEmbedMode, SESSION_STORAGE_KEY, useFestivalStore } from './store/useFestivalStore';

export default function App() {
  const embedded = isEmbedMode();
  const page = useFestivalStore((s) => s.page);
  const mode = useFestivalStore((s) => s.mode);
  const connected = useFestivalStore((s) => s.connected);
  const telemetry = useFestivalStore((s) => s.telemetry);
  const [booting, setBooting] = useState(!embedded);
  const [sessionLimit, setSessionLimit] = useState<SessionLimitInfo | null>(null);

  useEffect(() => {
    if (embedded) {
      if (useFestivalStore.getState().page !== 'workspace') {
        useFestivalStore.getState().setPage('workspace');
      }
      return;
    }
    const t = window.setTimeout(() => setBooting(false), 380);
    return () => window.clearTimeout(t);
  }, [embedded]);

  useEffect(() => {
    const unsubStatus = simClient.onStatus((isConn) => {
      useFestivalStore.getState().setConnected(isConn);
      if (isConn) {
        const cur = useFestivalStore.getState();
        // When embedded on the Dashboard site, start empty without clobbering an active standalone Simulator layout
        // on `:3001` until the user actually edits or starts simulating inside the embedded canvas.
        if (!embedded) {
          simClient.loadLayout(cur.layout);
        }
        if (cur.page === 'workspace' && cur.mode === 'simulate') {
          simClient.start();
        }
      }
    });
    const unsubTel = simClient.onTelemetry((tel) => {
      useFestivalStore.getState().setTelemetry(tel);
    });
    const unsubLayout = simClient.onLayoutSync((layout) => {
      useFestivalStore.getState().syncLayoutFromServer(layout);
    });
    const unsubLimit = simClient.onSessionLimit((info) => {
      setSessionLimit(info);
    });

    simClient.connect();

    return () => {
      unsubStatus();
      unsubTel();
      unsubLayout();
      unsubLimit();
    };
  }, []);

  // Auto-save full session state (page, mode, projectName, layout) so reload restores exactly where you were
  useEffect(() => {
    let timer: number | null = null;
    let prevLayout = useFestivalStore.getState().layout;
    let prevName = useFestivalStore.getState().projectName;
    let prevPage = useFestivalStore.getState().page;
    let prevMode = useFestivalStore.getState().mode;

    const persistSession = () => {
      const cur = useFestivalStore.getState();
      const name = cur.projectName.trim() || 'Untitled Scheme';
      if (cur.page === 'workspace') {
        saveRecentProject(name, cur.layout);
        if (cur.mode === 'edit' && cur.connected) {
          simClient.loadLayout(cur.layout);
        }
      }
      try {
        localStorage.setItem(
          SESSION_STORAGE_KEY,
          JSON.stringify({
            page: cur.page,
            mode: cur.mode,
            projectName: name,
            layout: cur.layout,
          }),
        );
      } catch {
        // ignore quota errors
      }
      useFestivalStore.getState().setSaveStatus('saved');
    };

    const unsub = useFestivalStore.subscribe((state) => {
      const pageOrModeChanged = state.page !== prevPage || state.mode !== prevMode;
      const contentChanged = state.layout !== prevLayout || state.projectName !== prevName;
      if (!pageOrModeChanged && !contentChanged) return;

      prevLayout = state.layout;
      prevName = state.projectName;
      prevPage = state.page;
      prevMode = state.mode;

      if (pageOrModeChanged) {
        persistSession();
        return;
      }

      if (state.saveStatus !== 'saving') {
        useFestivalStore.getState().setSaveStatus('saving');
      }
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(persistSession, 150);
    });

    const onBeforeUnload = () => persistSession();
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      unsub();
      if (timer !== null) {
        window.clearTimeout(timer);
        persistSession();
      }
    };
  }, []);

  // Global AutoCAD & Simulation Hotkeys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')
      ) {
        return;
      }

      const store = useFestivalStore.getState();

      // Copy / Paste / Duplicate / Select All / Save Export
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === 'z') {
          e.preventDefault();
          if (e.shiftKey) store.redo();
          else store.undo();
          return;
        }
        if (key === 'y') {
          e.preventDefault();
          store.redo();
          return;
        }
        if (key === 'c' && store.mode === 'edit') {
          e.preventDefault();
          store.copySelected();
          return;
        }
        if (key === 'v' && store.mode === 'edit') {
          e.preventDefault();
          store.pasteClipboard();
          return;
        }
        if (key === 'd' && store.mode === 'edit') {
          e.preventDefault();
          store.duplicateSelected();
          return;
        }
        if (key === 'a' && store.mode === 'edit') {
          e.preventDefault();
          const allIds = [
            ...store.layout.stages.map((s) => s.id),
            ...store.layout.fences.map((f) => f.id),
            ...store.layout.guards.map((g) => g.id),
            ...store.layout.ad_spots.map((a) => a.id),
            ...store.layout.gates.map((g) => g.id),
          ];
          store.setSelectedIds(allIds);
          return;
        }
        if (key === 's') {
          e.preventDefault();
          const clean = store.projectName.trim() || 'tidewatch-scheme';
          saveRecentProject(clean, store.layout);
          const slug =
            clean.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') ||
            'tidewatch-scheme';
          const blob = new Blob([JSON.stringify(store.layout, null, 2)], {
            type: 'application/json',
          });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${slug}.json`;
          a.click();
          URL.revokeObjectURL(url);
          return;
        }
        if (key === '0') {
          e.preventDefault();
          store.triggerFitView();
          return;
        }
      }

      // Function keys (AutoCAD standards)
      if (e.key === 'F8') {
        e.preventDefault();
        store.setOrthoMode(!store.orthoMode);
        return;
      }
      if (e.key === 'F9') {
        e.preventDefault();
        store.setSnapToGrid(!store.snapToGrid);
        return;
      }

      // Toggle Cheat Sheet (?)
      if (e.key === '?') {
        e.preventDefault();
        store.setShowShortcuts(!store.showShortcuts);
        return;
      }

      // Escape closes modal or resets tool to select
      if (e.key === 'Escape') {
        if (store.showShortcuts) {
          store.setShowShortcuts(false);
          return;
        }
        store.setActiveTool('select');
        store.setSelectedId(null);
        return;
      }

      // Tab toggles CAD <-> Simulate mode
      if (e.key === 'Tab') {
        e.preventDefault();
        if (store.mode === 'edit') {
          store.setMode('simulate');
          simClient.loadLayout(store.layout);
          simClient.start();
        } else {
          simClient.pause();
          store.setMode('edit');
        }
        return;
      }

      // Zoom to Fit (0 or Home)
      if (e.key === '0' || e.key === 'Home') {
        e.preventDefault();
        store.triggerFitView();
        return;
      }

      // Simulate Mode Hotkeys
      if (store.mode === 'simulate') {
        if (e.code === 'Space') {
          e.preventDefault();
          const running = store.telemetry?.running ?? false;
          if (running) simClient.pause();
          else simClient.start();
        } else if (e.key.toLowerCase() === 'h') {
          store.setShowHeatmap(!store.showHeatmap);
        } else if (e.key.toLowerCase() === 'p') {
          store.setColorMode(store.colorMode === 'status' ? 'personality' : 'status');
        } else if (e.key.toLowerCase() === 'z') {
          store.setShowZones(!store.showZones);
        }
        return;
      }

      // Arrow key precision nudging (1m, or 5m with Shift)
      const nudgeStep = e.shiftKey ? 5 : 1;
      if (e.key === 'ArrowLeft' && store.selectedIds.length > 0) {
        e.preventDefault();
        store.nudgeSelected(-nudgeStep, 0);
        return;
      }
      if (e.key === 'ArrowRight' && store.selectedIds.length > 0) {
        e.preventDefault();
        store.nudgeSelected(nudgeStep, 0);
        return;
      }
      if (e.key === 'ArrowUp' && store.selectedIds.length > 0) {
        e.preventDefault();
        store.nudgeSelected(0, nudgeStep);
        return;
      }
      if (e.key === 'ArrowDown' && store.selectedIds.length > 0) {
        e.preventDefault();
        store.nudgeSelected(0, -nudgeStep);
        return;
      }

      // Quick 15° rotation ([ / ])
      if (e.key === '[' && store.selectedIds.length > 0) {
        e.preventDefault();
        store.rotateSelectedBy(-Math.PI / 12);
        return;
      }
      if (e.key === ']' && store.selectedIds.length > 0) {
        e.preventDefault();
        store.rotateSelectedBy(Math.PI / 12);
        return;
      }

      // Toggle Simulation Settings panel (M)
      if (e.key.toLowerCase() === 'm') {
        store.setShowSettings(!store.showSettings);
        return;
      }

      // Blueprint Mode Tool Hotkeys
      switch (e.key.toLowerCase()) {
        case 'v':
          store.setActiveTool('select');
          break;
        case 'h':
          store.setActiveTool('pan');
          break;
        case 'b':
          store.setActiveTool('land');
          break;
        case 'z':
          store.setActiveTool('zone');
          break;
        case 'l':
        case 'f':
          store.setActiveTool('fence');
          break;
        case 'w':
          store.setActiveTool('road');
          break;
        case 'k':
          store.setActiveTool('gate_vip');
          break;
        case '1':
        case 's':
          store.setActiveTool('stage_main');
          break;
        case '2':
          store.setActiveTool('stage_second');
          break;
        case '3':
          store.setActiveTool('stage_tent');
          break;
        case '4':
          store.setActiveTool('stage_vip');
          break;
        case 'g':
          store.setActiveTool('guard_throttle');
          break;
        case 'r':
          store.setActiveTool('guard_redirect');
          break;
        case 'm':
          store.setActiveTool('guard_medic_alarm');
          break;
        case 'p':
          store.setActiveTool('guard_medic_patrol');
          break;
        case 'u':
          store.setActiveTool('guard_medic_static');
          break;
        case 'a':
          store.setActiveTool('ad_spot');
          break;
        case 'i':
          store.setActiveTool('gate_entrance');
          break;
        case 'o':
          store.setActiveTool('gate_exit');
          break;
        case 'q':
          store.setActiveTool('gate_queue');
          break;
        case 'e':
          store.setActiveTool('gate_spawn');
          break;
        case 'c':
          store.setActiveTool('gate_parking');
          break;
        case 'x':
          store.setActiveTool('fun_custom');
          break;
        case 'delete':
        case 'backspace':
          if (store.selectedEdge) {
            e.preventDefault();
            store.deleteFenceEdge(store.selectedEdge.fenceId, store.selectedEdge.edgeIndex);
          } else if (store.selectedIds.length > 1) {
            e.preventDefault();
            store.deleteEntities(store.selectedIds);
          } else if (store.selectedId) {
            e.preventDefault();
            if (
              store.selectedId === '__site_boundary__' ||
              store.layout.lands?.some((l) => l.id === store.selectedId)
            ) {
              const targetId =
                store.selectedId === '__site_boundary__'
                  ? (store.layout.lands?.[0]?.id ?? '__site_boundary__')
                  : store.selectedId;
              store.deleteLand(targetId);
            } else {
              store.deleteEntity(store.selectedId);
            }
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (booting) {
    return (
      <div className="h-screen w-screen bg-[#1e1e1e] text-[#d4d4d4] flex flex-col items-center justify-center gap-3 select-none">
        <TidewatchLogo className="w-10 h-10 text-white animate-pulse" />
        <div className="text-xs font-semibold tracking-[0.22em] text-white">TIDEWATCH</div>
        <div className="w-36 h-0.5 bg-[#303033] overflow-hidden rounded-full">
          <div className="h-full w-1/2 bg-[#d4d4d4] animate-pulse" />
        </div>
        <div className="text-[10px] font-mono text-[#7a7a7e]">RESTORING WORKSPACE…</div>
      </div>
    );
  }

  if (page === 'landing' && !embedded) {
    return <LandingPage />;
  }

  const showSimLoading = mode === 'simulate' && (!connected || !telemetry);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#09090B] text-[#e4e4e7] overflow-hidden">
      <TopBar />
      <div className="relative flex-1 flex min-h-0">
        <ToolPalette />
        <BlueprintCanvas />
        {mode === 'edit' ? <InspectorPanel /> : <TelemetryPanel />}

        {showSimLoading && (
          <div className="absolute inset-0 z-40 bg-[#09090B]/88 backdrop-blur-sm flex flex-col items-center justify-center gap-2.5 select-none px-4 text-center">
            <TidewatchLogo className="w-8 h-8 text-white animate-pulse" />
            {sessionLimit ? (
              <>
                <div className="text-xs font-mono tracking-wider text-amber-300">
                  SIMULATION SLOTS FULL ({sessionLimit.activeSessions} / {sessionLimit.maxSessions})
                </div>
                <div className="text-[11px] font-mono text-[#a1a1aa] max-w-md">
                  {sessionLimit.message} Retrying automatically…
                </div>
                <button
                  onClick={() => simClient.retryNow()}
                  className="mt-1 px-3 py-1 rounded-sm bg-white/10 hover:bg-white/20 border border-white/15 text-[11px] font-mono text-white transition"
                >
                  Retry Now
                </button>
              </>
            ) : (
              <>
                <div className="text-xs font-mono tracking-wider text-white">
                  {connected ? 'INITIALIZING SIMULATION…' : 'CONNECTING TO RUST ENGINE…'}
                </div>
                <div className="text-[10px] font-mono text-[#8a8a8e]">
                  {connected
                    ? 'Building flow fields & crowd physics'
                    : 'Waiting for simulation engine connection'}
                </div>
              </>
            )}
          </div>
        )}
      </div>
      <ShortcutsModal />
    </div>
  );
}
