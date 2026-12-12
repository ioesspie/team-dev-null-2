import { useEffect } from 'react';
import { BlueprintCanvas } from './components/BlueprintCanvas';
import { InspectorPanel } from './components/InspectorPanel';
import { LandingPage } from './components/LandingPage';
import { ShortcutsModal } from './components/ShortcutsModal';
import { TelemetryPanel } from './components/TelemetryPanel';
import { ToolPalette } from './components/ToolPalette';
import { TopBar } from './components/TopBar';
import { saveRecentProject } from './services/recents';
import { simClient } from './services/simClient';
import { useFestivalStore } from './store/useFestivalStore';

const AUTOSAVE_KEY = 'tidewatch_autosave_v1';

export default function App() {
  const page = useFestivalStore((s) => s.page);
  const mode = useFestivalStore((s) => s.mode);

  useEffect(() => {
    const unsubStatus = simClient.onStatus((connected) => {
      useFestivalStore.getState().setConnected(connected);
      if (connected) {
        simClient.loadLayout(useFestivalStore.getState().layout);
      }
    });
    const unsubTel = simClient.onTelemetry((tel) => {
      useFestivalStore.getState().setTelemetry(tel);
    });
    const unsubLayout = simClient.onLayoutSync((layout) => {
      useFestivalStore.getState().syncLayoutFromServer(layout);
    });

    simClient.connect();

    return () => {
      unsubStatus();
      unsubTel();
      unsubLayout();
    };
  }, []);

  // Auto-save layout & projectName changes to localStorage (Recent Projects + active session)
  useEffect(() => {
    let timer: number | null = null;
    let prevLayout = useFestivalStore.getState().layout;
    let prevName = useFestivalStore.getState().projectName;

    const unsub = useFestivalStore.subscribe((state) => {
      if (state.page !== 'workspace') return;
      if (state.layout === prevLayout && state.projectName === prevName) return;
      prevLayout = state.layout;
      prevName = state.projectName;

      if (state.saveStatus !== 'saving') {
        useFestivalStore.getState().setSaveStatus('saving');
      }
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const cur = useFestivalStore.getState();
        const name = cur.projectName.trim() || 'Untitled Scheme';
        saveRecentProject(name, cur.layout);
        try {
          localStorage.setItem(
            AUTOSAVE_KEY,
            JSON.stringify({ projectName: name, layout: cur.layout, updatedAt: Date.now() }),
          );
        } catch {
          // ignore quota errors
        }
        useFestivalStore.getState().setSaveStatus('saved');
      }, 600);
    });

    return () => {
      unsub();
      if (timer !== null) window.clearTimeout(timer);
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

      // Undo / Redo
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        store.redo();
        return;
      }

      // Select All (Ctrl+A) in Edit Mode
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && store.mode === 'edit') {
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
        }
        return;
      }

      // Blueprint Mode Tool Hotkeys
      switch (e.key.toLowerCase()) {
        case 'v':
          store.setActiveTool('select');
          break;
        case 'b':
          store.setActiveTool('land');
          break;
        case 'l':
        case 'f':
          store.setActiveTool('fence');
          break;
        case 'x':
          store.setActiveTool('delete');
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
        case 'g':
          store.setActiveTool('guard_throttle');
          break;
        case 'r':
          store.setActiveTool('guard_redirect');
          break;
        case 'a':
          store.setActiveTool('ad_spot');
          break;
        case 'i':
        case 'e':
          store.setActiveTool('gate_entrance');
          break;
        case 'o':
          store.setActiveTool('gate_exit');
          break;
        case 'delete':
        case 'backspace':
          if (store.selectedIds.length > 1) {
            store.deleteEntities(store.selectedIds);
          } else if (store.selectedId && store.selectedId !== '__site_boundary__') {
            store.deleteEntity(store.selectedId);
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (page === 'landing') {
    return <LandingPage />;
  }

  return (
    <div className="h-screen w-screen flex flex-col bg-[#1e1e1e] text-[#d4d4d4] overflow-hidden">
      <TopBar />
      <div className="flex-1 flex min-h-0">
        <ToolPalette />
        <BlueprintCanvas />
        {mode === 'edit' ? <InspectorPanel /> : <TelemetryPanel />}
      </div>
      <ShortcutsModal />
    </div>
  );
}
