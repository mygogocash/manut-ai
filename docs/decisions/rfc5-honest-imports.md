# Item rfc5: the dynamic imports that split nothing

Rolldown warned `INEFFECTIVE_DYNAMIC_IMPORT` for 12 modules of the desktop's web build (`docs/perf-baseline.md` 9.4, row 5).
Each was in the first load anyway through a static importer, so the dynamic `import()` moved nothing out and only said
something false. After this item the same build warns 0 times. The first load (`first-load-files.mjs`, a fresh headless page
on `vite preview`) went from 5,221 KiB in 24 files to 5,214 KiB in 18 files: the six files that were left are the 0.1 KiB
stubs a dynamic import of an already-loaded module makes. The size is not the gain; the code now says what it does.
Cycles by `madge` (the command in `docs/perf-baseline.md` section 6): 6 before, 6 after, the same six, none through a
module changed here.

| Date | Decision | Why | By | Undo |
|---|---|---|---|---|
| 10 Dec 2026 | `code/laneScripts.ts` is a static import of `sessions/host.tauri.ts` (two call sites). `sessions/host.mock.ts` keeps its two dynamic imports of it. | `sessions.ts`, `previewStore.ts` and the lane script cards import it statically in the first load. The mock is stripped from a Tauri build (`stripBrowserMocks`), the warning named only `host.tauri.ts`, and the browser harness gains nothing from a change there. | Claude | Put back `await import("../code/laneScripts")` in the two methods of `host.tauri.ts`. |
| 10 Dec 2026 | `windows/openInWindow.ts` is a static import of `app/shortcuts.ts` and `sessions/term/TermMenu.tsx`. | `Palette.tsx` and `MovedLane.tsx` import it statically in the first load. Both callers were already async or `void`, so no caller changed shape. | Claude | Put back the two dynamic imports. |
| 10 Dec 2026 | `sessions/term/history.ts` is a static import of `TermMenu.tsx`. | `sessions.ts`, `engine-input.ts`, `terminals.ts` and `terminal/terms.ts` import it in the first load. | Claude | Put back the dynamic import in `changed()`. |
| 10 Dec 2026 | `terminal/state.ts` is a static import of `TermMenu.tsx` and `terminal/scripts.ts`. | Both already imported other names from it statically, so the dynamic import could not split it. | Claude | Put back the two dynamic imports. |
| 10 Dec 2026 | `windows/display.ts` is a static import of `windows/main.tsx`, and `adoptCarriedWindow` runs on a microtask (`queueMicrotask`) after `startMain` finishes. | `Palette.tsx`, `MovedLane.tsx` and `openInWindow.ts` import it in the first load. The module's top level (it installs the focus forwarder) was already evaluated before `startMain` through `App`, so its top-level timing does not change. The call still waits until the steps of `startMain` have run, as the chunk load made it wait, so the kept lane window is taken up after the session list is back (`startMain.test.ts`, "is taken up after the list is back"). | Claude | Put back `void import("./display").then(...)` and drop the `queueMicrotask`. |
| 10 Dec 2026 | `machines/client.ts` is a static import of `windows/main.tsx`, and `resumeMachines` runs on a microtask. `startMain.test.ts` now expects `resumeMachines` before `resumeRemote` in its two order tests. | `SessionsSection.tsx` and the machine pages import it in the first load. The microtask keeps the keychain read out of the first render. `resumeRemote` still waits for its chunk (its warning is not among the twelve and stays, `rfb3-real-lazy-imports.md`), so it now lands after `resumeMachines`; nothing relied on that order, the test only recorded it. | Claude | Put back the dynamic import and the old order in the test. |
| 10 Dec 2026 | `sessions/termActivity.ts`, `sessions/agents.ts`, `sessions/host.ts`, `state/store.ts` and `sessions/sessions.ts` are static imports of `lib/power.ts`; `startPower` no longer awaits a `Promise.all` of imports before starting. `power.test.ts`'s `notify` mock now spreads the real module (`importOriginal`) because the real `store.ts` needs `createNoteGate`. | `power.ts` is imported only by `App.tsx`, `Settings.slot.tsx` and `remote/state.ts`; all five are in the first load through `App` and no static edge from them leads back to `power.ts` (madge: still the same six cycles). The five had been dynamic since the fork, probably to break a cycle; madge now finds none through them, after the cycle cuts of `rf6c`, `rfb2` and `rfc2`. `startPower` now runs up to its first real `await` (`machineSetting().load()`) in the same tick instead of one tick later, which no test or comment relied on. | Claude | Put back the `Promise.all` of five `import()` calls and the old mock. |
| 10 Dec 2026 | `lib/notify.ts` is a static import of `lib/power.ts`. rfb3's reason for leaving `notify.ts` is not touched. | rfb3 left `notify.ts` because making it lazy for `store.ts`, `sessions.ts` and `terminal/state.ts` (which call `windowWatched()` and `showNote()` synchronously) needs an ordered queue. That is about making it lazy. `power.ts` is the one place that was dynamic, and the module is in the first load anyway, so making it static needs no queue and adds no cycle (`notify.ts` no longer imports `power.ts`). | Claude | Put back the two `import("./notify")` calls. |
| 10 Dec 2026 | None of the 12 was left alone, and no lazy split was made here. | The brief's second case (make the static importers lazy so the module leaves the first load) was weighed for `windows/display.ts`, `windows/openInWindow.ts` and `machines/client.ts` and is left as candidates below. | Claude | n/a |

## Candidates for a later row (not done here)

Source sizes below are the files' bytes before minifying; the built size is not measured. The build shows what a split
could not exceed: the 12 modules were never separate chunks, they were 0.1 KiB stubs, so `main` (2,268,756 B before,
2,264,468 B after, minus 4.2 KiB for the removed stubs and wrappers) holds them all.

- **`windows/display.ts` and `windows/openInWindow.ts`** (29.8 KB and 4.2 KB of source). What it would take: the
  second-window machinery is used by `Palette.tsx` (a command that opens a lane in a window), `MovedLane.tsx` (the
  second window's own page) and the shortcut and menu above. Make the Palette command and the two keys call a small
  `windows/openLazy.ts` that does `import("./openInWindow")` on use, and load `MovedLane` through the lazy page that
  already holds the second window. `display.ts` also installs the focus forwarder (`setForwarder`) at its top level,
  and `holder.ts` (imported by `notify.ts`, `store.ts`, `sessions.ts` and `termLinkOpen.tsx`) reads it, so that install has to move to a
  tiny eager module that holds only the forwarder, or the main window loses "bring the lane's window forward". Saving:
  at most about 34 KB of source, perhaps 12 to 15 KiB minified, for a change that touches the focus path of every
  lane window. Its own row, with the window and lane Playwright specs (`window-*.spec.ts`, `lane-display.spec.ts`).
- **`machines/client.ts`** (8.9 KB of source, but it pulls the machine keyring and pairing code). Its static importers
  are `SessionsSection.tsx` (the sidebar, in the first load), `MachineRows.tsx`, `MachineChat.tsx`, `MoveProject.tsx` and
  `NewMachineThread.tsx`. The sidebar rows would have to read a small store of "machines paired" that does not import the
  client, and only the machine pages load it. Saving a few KiB; not worth a row unless the whole `machines/` folder goes
  behind one lazy page, which is the larger saving (`machines/` has 24 source files).
