# Item rfc1: the first run's Welcome fetches no other language until a person reaches for the picker

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 10 Dec 2026 | Welcome calls `preloadLangs()` from its language group's `onFocus` and `onPointerEnter`, not from a mount effect. A keyboard user, a tap or a click (a button takes focus) and a pointer over the group all count. A pick made before the dictionaries arrive still works because `switchLang` loads then switches and drops a stale pick; the picker has no busy state and none was added, and `setLanguage` returning false keeps the current language with no message, as before. | `perf-baseline.md` 9.4 row 1: the mount preload fetched `ja`, `ko` and `zh` on every first run, including for people who never open the picker. `preloadLangs` skips what is in place and shares an in-flight fetch, so a second reach requests nothing. The cost: a first pick after reaching, on a slow link, waits for its one dictionary instead of finding it in place. | Claude | Put `useEffect(() => { if (screen === "welcome") preloadLangs(); }, [screen])` back in `OnboardingView` and drop the two handlers; `WelcomeLangs.test.tsx` then fails its three "nothing before the reach" checks. |
| 10 Dec 2026 | A first run that starts in a saved or system language other than English is unchanged: `ready` (`i18n/index.ts`) loads that one dictionary before the first render. Checked in `i18n/lazy.test.ts` ("is in place when `ready` settles ... no other language is fetched"). | The brief asked to confirm it still holds; nothing below `usePreloadLangs` changed. | Claude | Nothing to undo. |

## Measure

`vite build` of the desktop into a scratch `--outDir` (no `--sourcemap`; 2324 modules) emits the same chunks before and
after, since only when they are requested changed. The three dictionary chunks are separate files that `index.html` does
not load (it loads `index-*.js` and `rolldown-runtime-*.js`):

| Chunk | Raw | Gzip |
| --- | --- | --- |
| `ja-*.js` | 616.37 kB | 162.00 kB |
| `ko-*.js` | 551.21 kB | 156.64 kB |
| `zh-*.js` | 477.63 kB | 155.04 kB |
| Total | 1,645 kB (1,606 KiB) | 473.7 kB (459 KiB at 1,024 B) |

- Before: Welcome's first load requested all three, 459 KiB gzip, on every first run, as soon as Welcome showed.
- After: Welcome's first load requests none of them in a window that starts in English. A window that starts in another
  language still requests that one, as before. The other languages are requested once when the picker is focused or a
  pointer is over it.
- How this was seen: by `onboarding/WelcomeLangs.test.tsx`, which counts loader calls (zero on render, one each after a
  focus, none more after a second). The app's window was not opened and no network trace was taken, so the request counts
  are the loaders' calls, not bytes on the wire.
