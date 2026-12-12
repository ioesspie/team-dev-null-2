# Proposed Integration Hooks (Do Not Apply Automatically)

Per the strict **ADD, DON'T MODIFY** rule, no existing tracked files in `frontend/` or `backend/` were edited.
This document records the exact, minimal diffs needed if the simulator maintainer wishes to add a one-click **LIVE** mode button inside the existing simulator UI.

---

## Hook 1: Add a "LIVE" Mode Button in `frontend/src/components/TopBar.tsx`

### Why an additive alternative is insufficient
`frontend/src/components/TopBar.tsx` owns the top mode-switcher (`CAD | SIM`). While Live Mode already provides a one-click **"Back to Simulator"** button and reads the simulator's `localStorage` session (`tidewatch_session_v1`), adding a reciprocal **"LIVE"** tab directly inside the simulator's header requires editing `TopBar.tsx`.

### Standalone additive alternative currently implemented
- Live Mode runs as a standalone entry point at `http://localhost:5174` (`cd live && npm run dev`).
- Live Mode's top bar includes a **"Back to Simulator"** button linking to `VITE_SIMULATOR_URL` (`http://localhost:5173`) and passing camera/zone context via query parameters + `localStorage`.

### Proposed Diff for `frontend/src/components/TopBar.tsx`
```diff
--- a/frontend/src/components/TopBar.tsx
+++ b/frontend/src/components/TopBar.tsx
@@ -16,6 +16,7 @@ import {
   SlidersHorizontal,
   Undo2,
   Upload,
+  Radio,
 } from 'lucide-react';
 import { PRESETS } from '../presets/presets';
 import { saveRecentProject } from '../services/recents';
@@ -177,6 +178,17 @@ export function TopBar() {
             <Play className="w-3 h-3" />
             SIM
           </button>
+          <a
+            href={`${import.meta.env.VITE_LIVE_MODE_URL ?? 'http://localhost:5174'}?from=sim`}
+            title="Open Tidewatch Live Operations Mode"
+            className="px-3 py-1 rounded text-[11px] font-medium flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 hover:bg-[#232328] transition"
+          >
+            <Radio className="w-3 h-3" />
+            LIVE
+          </a>
         </div>
       </div>
```

---

## Hook 2 (Optional): Ignore `frontend/tsconfig.tsbuildinfo` in `.gitignore`

### Why
`frontend/tsconfig.tsbuildinfo` is currently tracked in git, causing `npm run build` (`tsc -b`) in `frontend/` to dirty the working tree.

### Proposed Diff for `.gitignore`
```diff
--- a/.gitignore
+++ b/.gitignore
@@ -5,3 +5,4 @@ backend/target/
 frontend/node_modules/
 frontend/dist/
 frontend/.vite/
+frontend/tsconfig.tsbuildinfo
+live/node_modules/
+live/dist/
```
