# Refactor #9: Load secondary desktop pages lazily on first open

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | Excluded `apps/desktop/src/settings/Settings.slot.tsx` from the eager `import.meta.glob` in `apps/desktop/src/features.ts` and loaded it with `React.lazy` inside `apps/desktop/src/app/SettingsView.tsx`, keeping `SettingsWindow` eager with `<PageFallback testId="settings-loading" />` and moving focus from `settings-window` to the selected tab on first lazy mount in `Settings.slot.tsx` | Settings opens only on demand; excluding it from the eager glob keeps `Settings.slot.tsx`, all 19 Settings sub-pages (including `WorkflowsPage`), `PeoplePane`, `ConsentPane`, and `SecurityPane` out of the first-render bundle while keeping `SettingsWindow`'s focus trap and Escape working immediately and keeping synchronous `renderToString(<Settings />)` coverage tests intact | Claude | Restore the single `"./**/*.slot.tsx"` eager glob in `apps/desktop/src/features.ts`, revert `apps/desktop/src/app/SettingsView.tsx` to render `slots.settings`, and remove the focus-handoff `useEffect` in `apps/desktop/src/settings/Settings.slot.tsx` |
| 7 Dec 2026 | Loaded the 11 secondary routes (`NeedsPage`, `TeamPage`, `CodePage`, `ArtifactsPage`, `CustomizePage`, `HistoryPage`, `AutomationsPage`, `PluginsPage`, `TasksPage`, `UpdatesPage`, `ActivityPage`) and `CanvasHost` lazily via `React.lazy` in `apps/desktop/src/app/App.tsx`, keeping `HomePage`, `Chat`, and `Onboarding` eager, latching `CanvasHost` mounted after its first open, and showing a quiet `role="status"` `PageFallback` (`apps/desktop/src/app/PageFallback.tsx` and `.page-loading` in `app.css`) while a route chunk resolves | Keeps first render fast for Home, Chat, and Welcome without spinners or custom motion rules, avoids touching `JobCanvas.tsx` (owned by open PRs), keeps `CanvasHost` mounted after first use so closing the canvas preserves host subscriptions, and removes secondary page JS and CSS from initial load | Claude | Replace the `lazy(...)` declarations, `canvasMounted` latch, and `<Suspense>` wrappers in `apps/desktop/src/app/App.tsx` with static imports, delete `apps/desktop/src/app/PageFallback.tsx`, and remove `.page-loading` in `apps/desktop/src/app/app.css` |
| 7 Dec 2026 | Split pure helpers and metadata imported by startup callers out of lazy page modules (`pages/shopOffered.ts`, `pages/automationDeliver.ts`, `pages/pluginAdds.ts`, `pages/RoutineFormView.tsx`, `pages/historyDays.ts`, `settings/pageList.ts`), re-exporting them from the original page files and updating `Palette.tsx`, `palette/registry.ts`, `ChatCards.tsx`, `Bring.tsx`, and `palette/chats.ts` to import the leaf modules | Any remaining static import from a startup caller (even a small predicate or formatting helper) prevents Rolldown from moving a page module out of `main-*.js`; keeping re-exports in the page files and avoiding edits to `PeoplePane.tsx`, `ConsentPane.tsx`, `SecurityPane.tsx`, and `WorkflowsPage.tsx` preserves full test compatibility and avoids open PR conflicts | Claude | Inline the extracted functions back into `Automations.tsx`, `Plugins.tsx`, `CustomizePage.tsx`, and `HistoryPage.tsx`, restore startup imports in `Palette.tsx`, `palette/registry.ts`, `ChatCards.tsx`, `Bring.tsx`, and `palette/chats.ts`, and delete the 6 extracted helper files and `apps/desktop/src/app/lazyPages.test.tsx` |

## Measured bundle and first-load impact (`docs/perf-baseline.md` Section 7 #9)

Measured on `origin/alpha` (`8f77607cc`) before and after this change using `vite build --sourcemap`, `node docs/perf-baseline/sizes.mjs`, and `node docs/perf-baseline/first-load-files.mjs` against `vite preview` in headless Chromium:

| Metric | Before (`origin/alpha`) | After (`chore/rf9-lazy-pages`) | Delta |
| --- | ---: | ---: | ---: |
| First-load total (`first-load-files.mjs`, JS + CSS) | 5,903 KiB (15 requests) | 5,059 KiB (16 requests) | **-844 KiB (-14.3%)** |
| First-load raw JS (sum of loaded `.js` files) | 5,484.6 KiB | 4,731.8 KiB | **-752.8 KiB (-13.7%)** |
| First-load raw CSS (sum of loaded `.css` files) | 418.4 KiB | 327.7 KiB | **-90.7 KiB (-21.7%)** |
| `assets/main-*.js` (raw / gzip) | 3,311.5 / 1,003.6 KiB | 2,462.3 / 779.9 KiB | **-849.2 raw / -223.7 gzip KiB** |
| `assets/main-*.css` (raw / gzip) | 406.3 / 70.7 KiB | 315.6 / 56.0 KiB | **-90.7 raw / -14.7 gzip KiB** |
| Total dist `.js` files / raw / gzip | 53 files / 6,992.4 / 2,113.9 KiB | 81 files / 7,017.9 / 2,143.5 KiB | +28 lazy chunks / +25.5 KiB wrapper overhead |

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
