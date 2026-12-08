# Refactor #9: Load secondary desktop pages lazily on first open

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | Excluded `apps/desktop/src/settings/Settings.slot.tsx` from the eager `import.meta.glob` in `apps/desktop/src/features.ts` and loaded it with `retryableLazy` + `LazyBoundary` inside `apps/desktop/src/app/SettingsView.tsx`, keeping `SettingsWindow` eager with `<PageFallback testId="settings-loading" />`, waiting for `.st-nav` in `apps/desktop/e2e/start.ts` (`settingsArrived`), and moving focus from `settings-window` to the selected tab on first lazy mount in `Settings.slot.tsx` | Settings opens only on demand; excluding it from the eager glob keeps `Settings.slot.tsx`, all 19 Settings sub-pages (including `WorkflowsPage`), `PeoplePane`, `ConsentPane`, and `SecurityPane` out of the first-render bundle while keeping `SettingsWindow`'s focus trap, Escape close, retryable load isolation, and E2E arrival synchronization working immediately and keeping synchronous `renderToString(<Settings />)` coverage tests intact | Claude | Restore the single `"./**/*.slot.tsx"` eager glob in `apps/desktop/src/features.ts`, revert `apps/desktop/src/app/SettingsView.tsx` to render `slots.settings`, remove the focus-handoff `useEffect` in `apps/desktop/src/settings/Settings.slot.tsx`, remove the `.st-nav` wait from `settingsArrived` in `apps/desktop/e2e/start.ts`, and update or remove the Settings checks in `apps/desktop/src/app/lazyPages.test.tsx` and `apps/desktop/src/app/settingsInert.test.tsx` |
| 7 Dec 2026 | Loaded the 11 secondary routes (`NeedsPage`, `TeamPage`, `CodePage`, `ArtifactsPage`, `CustomizePage`, `HistoryPage`, `AutomationsPage`, `PluginsPage`, `TasksPage`, `UpdatesPage`, `ActivityPage`) and `CanvasHost` lazily via `retryableLazy` + `LazyBoundary` (`source="page"`) in `apps/desktop/src/app/App.tsx`, keeping `HomePage`, `Chat`, and `Onboarding` eager, mounting `CanvasHost` only while a canvas is open while capturing the canvas opener element before Suspense, and showing a quiet `role="status"` `PageFallback` (`apps/desktop/src/app/PageFallback.tsx` and `.page-loading` in `app.css`) while a route chunk resolves | Keeps first render fast for Home, Chat, and Welcome without spinners or custom motion rules, isolates failed chunk imports to the active route with fresh retryable `lazy()` promises, avoids touching `JobCanvas.tsx` or `CanvasHost.tsx` (owned by open PRs), preserves opener focus across initial canvas Suspense, and removes secondary page JS and CSS from initial load | Claude | Replace `LAZY_SECONDARY_PAGES`, `CanvasHost`, `canvasOpener`, and `<LazyBoundary>` in `apps/desktop/src/app/App.tsx` with static imports, remove `PageFallback` imports from `apps/desktop/src/app/SettingsView.tsx` (if row 1 is also reverted) before deleting `apps/desktop/src/app/PageFallback.tsx`, remove `.page-loading` in `apps/desktop/src/app/app.css`, and revert `apps/desktop/src/app/settingsInert.test.tsx` and `apps/desktop/src/app/lazyPages.test.tsx` |
| 7 Dec 2026 | Split pure helpers and metadata imported by startup callers out of lazy page modules (`pages/shopOffered.ts`, `pages/automationDeliver.ts`, `pages/pluginAdds.ts`, `pages/RoutineFormView.tsx` importing `./customize.css`, `pages/historyDays.ts`, `settings/pageList.ts`), re-exporting them from the original page files and updating `Palette.tsx`, `palette/registry.ts`, `ChatCards.tsx`, `Bring.tsx`, and `palette/chats.ts` to import the leaf modules | Any remaining static import from a startup caller (even a small predicate or formatting helper) prevents Rolldown from moving a page module out of `main-*.js`; importing `./customize.css` in `RoutineFormView.tsx` keeps Automations' New routine form styled before Customize loads, and keeping re-exports while avoiding edits to `PeoplePane.tsx`, `ConsentPane.tsx`, `SecurityPane.tsx`, and `WorkflowsPage.tsx` preserves test compatibility and avoids open PR conflicts | Claude | Inline the extracted functions back into `Automations.tsx`, `Plugins.tsx`, `CustomizePage.tsx`, and `HistoryPage.tsx`, restore startup imports in `Palette.tsx`, `palette/registry.ts`, `ChatCards.tsx`, `Bring.tsx`, and `palette/chats.ts`, and delete the 6 extracted helper files and `apps/desktop/src/app/lazyPages.test.tsx` |

## Measured bundle and first-load impact (`docs/perf-baseline.md` Section 7 #9)

Measured on `origin/alpha` (`8f77607cc`) before and after this change using `vite build --sourcemap`, `node docs/perf-baseline/sizes.mjs`, and `node docs/perf-baseline/first-load-files.mjs` against `vite preview` in headless Chromium:

| Metric | Before (`origin/alpha`) | After (`chore/rf9-lazy-pages`) | Delta |
| --- | ---: | ---: | ---: |
| First-load total (`first-load-files.mjs`, JS + CSS) | 5,903 KiB (15 requests) | 5,060 KiB (16 requests) | **-843 KiB (-14.3%)** |
| First-load raw JS (sum of loaded `.js` files) | 5,484.6 KiB | 4,732.4 KiB | **-752.2 KiB (-13.7%)** |
| First-load raw CSS (sum of loaded `.css` files) | 418.4 KiB | 327.7 KiB | **-90.7 KiB (-21.7%)** |
| `assets/main-*.js` (raw / gzip) | 3,311.5 / 1,003.6 KiB | 2,462.9 / 780.2 KiB | **-848.6 raw / -223.4 gzip KiB** |
| `assets/main-*.css` (raw / gzip) | 406.3 / 70.7 KiB | 315.6 / 56.0 KiB | **-90.7 raw / -14.7 gzip KiB** |
| Total dist `.js` files / raw / gzip | 53 files / 6,992.4 / 2,113.9 KiB | 81 files / 7,018.5 / 2,143.9 KiB | +28 lazy chunks / +26.1 KiB wrapper overhead |

Notable lazy chunks now absent from first-load sourcemaps (`main`, `base`, `state`, `holds`, `index`, `terminalWords` all verified 0 hits for every split page):

| Lazy chunk | Raw KiB | Gzip KiB |
| --- | ---: | ---: |
| `Settings.slot-*.js` (includes `WorkflowsPage`, `ConsentPane`, `SecurityPane`, and 19 Settings pages) | 324.6 | 87.9 |
| `CustomizePage-*.js` (includes `ConnectionsPane`, `OutpostPane`, `GooglePane`) | 60.6 | 13.6 |
| `MeView-*.js` + `TasksPage` | 56.4 | 15.8 |
| `TeamPage-*.js` | 44.5 | 13.5 |
| `PeoplePane-*.js` | 41.8 | 11.3 |
| `KitPanel-*.js` + `LaneStep-*.js` + `CodePage-*.js` | 96.9 | 31.5 |
| `CanvasHost-*.js` (includes `JobCanvas` and `CanvasPane`) | 26.4 | 8.1 |
| `Settings-*.css` | 21.5 | 4.4 |
| `ActivityPage-*.js` | 19.3 | 5.6 |
| `Automations-*.js` | 17.4 | 5.0 |
| `Plugins-*.js` | 15.0 | 4.3 |
| `ArtifactsPage-*.js` | 13.6 | 4.0 |
