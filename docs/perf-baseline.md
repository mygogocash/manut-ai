# Performance baseline and refactor plan

Measured on 7 Dec 2026 (Bangkok morning) on `alpha` at `45a6cea5b` (Merge #381, item 238h). The owner asked on 5 Dec for a
refactor for performance, lightness and structure once the open pull requests merge, "measure first, small PRs". This
file is the measurement and the plan. **No product code was changed to produce it.** About 30 pull requests are still
merging, so every number here is a snapshot: run the commands again before a refactor starts, and again after it.

How to read the numbers:

- **Sizes are exact and repeatable.** A bundle, a binary or a worker is the same bytes each time it is built from the same
  commit.
- **Times are not.** This Mac (18 cores, 36 GiB) was running other sessions' builds the whole time, with a load average of
  18 to 36. Local wall times are an upper bound, and the page timings below vary by a factor of four between runs. CI times
  (section 4) come from GitHub's runners and are the steadier ones. Every time says which kind it is.
- Tools: Node 26.14.0, pnpm 12.23.0, Vite 8.3.8 (Rolldown), cargo 1.100.1, Playwright 1.65.1 (Chromium build 1255, headless).
- Everything built into a scratch folder with `--outDir`; the worktree stayed clean.

The small tools used (all read-only) are in `docs/perf-baseline/`. `$B` below means that folder, and `$OUT` a scratch
folder of your choice.

## 1. Desktop web bundle (`apps/desktop`)

Build (1.4 s for Vite, 5.4 s for `tsc -b` before it; 2324 modules):

```sh
cd apps/desktop
pnpm exec tsc -b
pnpm exec vite build --sourcemap --outDir $OUT/desktop-dist --emptyOutDir
node $B/sizes.mjs $OUT/desktop-dist 30            # every emitted file, raw and gzip
node $B/closure.mjs $OUT/desktop-dist index.html  # what index.html loads before running anything
```

`pnpm --filter @manut/desktop build` is `tsc -b && vite build` into `dist/`; the commands above are the same build with a
sourcemap and another folder.

Totals of the emitted files (no sourcemaps): **52 JS files, 6,942 KiB raw, 2,111 KiB gzip**; 11 CSS files, 435 KiB raw,
81 KiB gzip; 16 woff2 fonts, 1,873 KiB; 5 notification sounds (wav), 1,412 KiB; the whole folder is 10,663 KiB.

The nine largest chunks:

| chunk | raw KiB | gzip KiB | what is in it |
|---|---:|---:|---|
| `base-*.js` | 2,083 | 612 | **All four languages' dictionaries (1,838 KiB of it: en 405, ja 536, ko 480, zh 417)** and react-dom (202) |
| `main-*.js` | 1,806 | 521 | The app's pages and most of its code; 1,593 KiB is our own source, the rest markdown (micromark, mdast, about 120 KiB) and qrcode (21) |
| `CodeMirrorFile-*.js` | 633 | 221 | CodeMirror and the Lezer grammars (loads only when a file opens) |
| `store-*.js` | 409 | 125 | The store, the HTTP and the mock runtimes |
| `main-*.css` | 372 | 65 | All the app's CSS in one file |
| `xterm-*.js` | 333 | 80 | The terminal (lazy) |
| `sessions-*.js` | 324 | 110 | Sessions |
| `host-*.js` | 278 | 90 | Includes `sessions/host.mock.ts` (72 KiB) |
| `addon-webgl-*.js` | 245 | 67 | Terminal renderer (lazy) |

Largest modules in the main chunk (`source-map-explorer`, per source file): `sessions/SessionsSection.tsx` 37.7 KiB,
`runs/boxView.ts` 28.1, `remote/serve.ts` 27.2, `pages/PeoplePane.tsx` 21.6, `chat/parts/Composer.tsx` 20.8,
`pages/CustomizePage.tsx` 20.6, `canvas/JobCanvas.tsx` 19.4, `pages/TeamPage.tsx` 19.3. In `base`, the biggest files after
react-dom are the dictionaries: `ja/lane.ts` 28.1 KiB, `ja/machines.ts` 27.6, `ko/machines.ts` 26.4. In `store`:
`runtime/mock/host.ts` 45.5 KiB, `runtime/http/host.ts` 41.5, `state/createStore.ts` 33.9.

```sh
# Rolldown's sourcemaps need --no-border-checks, or source-map-explorer stops on a column it reads as Infinity.
pnpm dlx source-map-explorer $OUT/desktop-dist/assets/main-*.js --no-border-checks --json $OUT/sme-main.json
node $B/sme-sum.mjs $OUT/sme-main.json             # by package, then by file
```

**What the page loads before it first renders.** `index.html` loads only 4 files (19.9 KiB raw, 7.8 KiB gzip), but the
entry then imports the app, and a fresh page in a browser (`vite preview` of the build) pulled these (36 requests):

| first-load file | raw KiB |
|---|---:|
| base (dictionaries, react-dom) | 2,083 |
| main | 1,806 |
| store | 409 |
| sessions | 324 |
| host | 278 |
| SplitView (the terminal view; its xterm and CodeMirror halves stay lazy) | 169 |
| door | 113 |
| everything else (about 20 small files) | about 256 |

(The page also loads the 372 KiB main CSS and 63 KiB of other CSS across ten files.) That is **5,438 KiB, about 5.3 MiB, of JavaScript
parsed on every start**, of which the three languages the person is not using are
about 1.4 MiB (ja, ko, zh) and the mock and fake runtimes about 160 KiB (host.mock 72, runtime/mock/host 46,
mockAcpRegistry 19, seed 12, buddy 10). Everything shown is raw; the app is served from the Tauri bundle, not the
network, so the cost is parse and run time, not transfer.

**Duplicates in the bundle: none.** `node $B/dups.mjs $OUT/desktop-dist` reads every sourcemap: 112 distinct packages, none
in two versions, no module emitted into two chunks. Rolldown warns of three dynamic imports that do nothing because the
same module is also imported statically (`remote/state.ts`, `lib/notify.ts`, `sessions/SplitView.tsx`); they are in the
plan below. `pnpm dedupe --check` (lockfile) reports nothing to change.

## 2. The web app (`apps/web`)

```sh
cd apps/web
pnpm exec vite build --sourcemap --outDir $OUT/web-dist --emptyOutDir        # 1.3 s, 373 modules
node $B/sizes.mjs $OUT/web-dist 20
node $B/closure.mjs $OUT/web-dist index.html       # the ops console, "/"
node $B/closure.mjs $OUT/web-dist app/index.html   # the owner's web app, "/app/"
node $B/dups.mjs $OUT/web-dist
```

Totals: 7 JS files, 1,512 KiB raw, 427 KiB gzip; 3 CSS, 104 KiB raw, 21 KiB gzip; 4 icons, 42 KiB.

| chunk | raw KiB | gzip KiB | notes |
|---|---:|---:|---|
| `fonts-*.js` | 675 | 207 | Misnamed: the chunk both pages share. react-dom 202, **`api/fake.ts` 65**, `machine-client/remote.ts` 31, `strings.ts` 21, `mobile-ui/strings/mac.ts` 20, `MacTab.tsx` 17, `api/client.ts` 15 |
| `main-*.js` | 380 | 102 | The ops console. **`ops/words.ts` is 83.6 KiB** of it, then `PeopleView.tsx` 20, `GateView.tsx` 14, qrcode 21 |
| `xterm-*.js` | 333 | 80 | Lazy |
| `OwnerShell-*.js` | 118 | 34 | The mobile shell, `mobile-ui` 70 KiB of it (lazy behind its switch) |
| `app/sw.js` | 4 | 2 | The service worker |

First load: `/` is **1,055 KiB raw, 310 KiB gzip** (main plus the shared chunk); `/app/` is **675 KiB raw, 208 KiB gzip**
before `OwnerShell` is fetched. Both pages carry the practice-mode fake (`api/fake.ts`, 3,379 lines) and the machine
client in the shared chunk. Duplicates: none (7 packages in the bundle). Circular imports in `apps/web/src`: none once
type-only imports are ignored.

## 3. Desktop Rust (`apps/desktop/src-tauri`)

There is no `[profile]` anywhere in the repo, so the release build is Cargo's default (opt-level 3, no LTO, 16 codegen
units, symbols kept, unwinding panics). `build.rs` needs `../dist`, so the web build was copied there for the run and
removed after.

```sh
cd apps/desktop/src-tauri
CARGO_BUILD_JOBS=8 CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target-perfm" cargo build --release --locked --timings
ls -l "$HOME/Library/Caches/manut-ai-cargo-target-perfm/release/manut"
cargo tree -d --locked        # duplicate crates, macOS host target
```

| measure | value |
|---|---|
| Release binary `manut` | **41,472,624 B (39.5 MiB)**, not stripped |
| The same, after `strip -x` | 29,261,480 B (27.9 MiB), minus 29 percent |
| Cold release build (this Mac, under load) | 3 min 11 s wall, 682 s of CPU, 551 compile units |
| Source | `src-tauri/src`: 154,238 lines across the crate, one crate (`manut`, plus a `lib` of the same name) |

Experiment, in a second folder, with environment variables and no file changed:
`CARGO_PROFILE_RELEASE_LTO=thin CARGO_PROFILE_RELEASE_STRIP=symbols cargo build --release --locked` gave **29,677,120 B
(28.3 MiB)** in 4 min 7 s. So the size win is the stripping, and thin LTO added nothing to it (it was 0.4 MiB larger than
stripping alone) while the build took about a third longer. LTO is not worth it here.

The slowest units from `--timings` (CPU seconds; `target/cargo-timings/cargo-timing.html`):

| # | unit | s |
|---|---|---:|
| 1 | `manut` 0.1.2 (our crate, one unit) | 116.8 |
| 2 | `tauri-utils` 2.11.0 | 32.2 (a second unit 10.8) |
| 3 | `rustls` 0.23.46 | 20.7 |
| 4 | `objc2-foundation` 0.3.2 | 20.4 |
| 5 | `tauri` 2.13.0 | 19.5 |
| 6 | `objc2-app-kit` 0.3.2 | 14.1 |
| 7 | `regex-automata` 0.4.19 | 14.0 |
| 8 | `reqwest` 0.13.5 | 13.5 |
| 9 | `tokio` 1.54.1 | 11.2 |
| 10 | `regex-syntax` 0.8.12 | 7.9 |

Our own crate is a single 117 s unit of the 191 s wall time, and it is the serial tail of the build: everything else
finishes first and waits for it. (CI caches the dependencies, so for a pull request `manut` is most of the 227 to 295 s
the Rust jobs take.) Duplicates (`cargo tree -d`, macOS): `base64` 0.21 and 0.23, `core-foundation` 0.9 and 0.10,
`getrandom` three versions, `hashbrown` 0.12 and 0.17, `indexmap` 1 and 2, `keyboard-types` 0.7 and 0.8, `miniz_oxide`
0.8 and 0.9, `syn` 2 and 3, `thiserror` 1 and 2. `thiserror` 1, `nix` 0.28 and `filedescriptor` come from `portable-pty`,
the rest from Tauri's own tree; none is ours to remove today, so none is in the plan.

## 4. Tests

### Vitest, per package (local, under load)

```sh
OUT=$OUT bash $B/time-tests.sh      # from the repo root; wall per package in $OUT/vt/wall.tsv, one JSON report each
node $B/pw-top.mjs <folder>         # for Playwright reports, below
```

| package | wall s | tests | files |
|---|---:|---:|---:|
| `apps/desktop` | **108.3** | 13,774 | 888 |
| `apps/phone` | 44.1 | 217 | 22 |
| `apps/api` (real workerd) | 43.2 | 2,315 | 127 |
| `apps/web` | 19.0 | 2,054 | 88 |
| the 24 `packages/*` together | 35.6 (largest: machine-client 5.6, mobile-ui 4.9, approval-core 4.4) | | |

`apps/api` exited 1 in this run: `test/chat-links.test.ts` ("hiding details takes amounts of money ...") asserted
`expected 1524 to be less than 1000` ms, a time limit that a loaded Mac misses. It passes on CI. It is a timing
assertion, not a logic one, and is in the plan below.

The 20 slowest vitest files (wall inside the run; one file can be waiting for a worker):

| # | file | s | tests |
|---|---|---:|---:|
| 1 | desktop `src/runs/boxView.test.ts` | **84.7** | 84 |
| 2 | phone `test/PhoneFrame.test.tsx` | 39.6 | 43 |
| 3 | api `test/shop-feed.test.ts` | 21.4 | 43 |
| 4 | web `test/MakeRoutineForm.test.tsx` | 15.2 | 76 |
| 5 | phone `test/PhoneShell.test.tsx` | 14.8 | 15 |
| 6 | phone `test/PhoneSettings.test.tsx` | 12.1 | 12 |
| 7 | desktop `src/jobs/helperRuns.test.ts` | 7.2 | 61 |
| 8 | web `test/ConsoleNoCustomerWords.test.tsx` | 6.5 | 10 |
| 9 | api `test/authority-history.property.test.ts` | 6.4 | 4 |
| 10 | phone `test/PhoneChat.test.tsx` | 6.1 | 6 |
| 11 | phone `test/PhoneVoice.test.tsx` | 5.9 | 5 |
| 12 | web `test/ShopsView.test.tsx` | 5.6 | 48 |
| 13 | api `test/workflow-hooks.test.ts` | 5.5 | 104 |
| 14 | api `test/pilot.test.ts` | 5.4 | 77 |
| 15 | desktop `src/sessions/attach.test.ts` | 5.3 | 12 |
| 16 | api `test/chat.test.ts` | 5.2 | 44 |
| 17 | desktop `src/code/notLooked.test.ts` | 4.8 | 4 |
| 18 | web `test/RoutinesView.test.tsx` | 4.7 | 60 |
| 19 | phone `test/spike.test.ts` | 4.4 | 2 |
| 20 | api `test/chat-links.test.ts` | 4.2 | 35 |

One file, `boxView.test.ts`, is 78 percent of the desktop package's wall time (84.7 of 108.3 s); the next desktop file is
7.2 s. The 887 others run alongside it, so how long they take alone was not measured.

### Desktop Playwright, slowest files

Source: the newest full CI run, 47724875488 (branch `feat/member-face`, 7 Dec 2026, green), whose eight shard reports hold
2,565 tests in 301 spec files and 6,229 test-seconds in all (retries included):

```sh
gh run download 47724875488 -D $OUT/pw -n playwright-results-1 -n playwright-results-2 ... -n playwright-results-8
node $B/pw-top.mjs $OUT/pw
```

| # | spec file | s |
|---|---|---:|
| 1 | `panel-max.ts` (the shared body of the four `panel-max-slide-*` specs; 12 tests of 35 to 40 s each, "20 actual hits") | **422.8** |
| 2 | `chat-drawing.ts` (shared body of the chat-drawing specs) | 173.4 |
| 3 | `term-restore.spec.ts` | 139.5 |
| 4 | `runs.spec.ts` | 107.5 |
| 5 | `term-resume-fail.spec.ts` | 85.9 |
| 6 | `team-page.spec.ts` | 80.7 |
| 7 | `panel-max.spec.ts` | 74.0 |
| 8 | `term-park.spec.ts` | 73.5 |
| 9 | `home-box.spec.ts` | 70.8 |
| 10 | `term-look.spec.ts` | 64.3 |
| 11 | `google-sheets.spec.ts` | 63.2 |
| 12 | `bot-restart.spec.ts` | 63.0 |
| 13 | `chat-box.spec.ts` | 61.9 |
| 14 | `accounts.spec.ts` | 60.8 |
| 15 | `term-inline-resize.spec.ts` | 60.8 |
| 16 | `lane-view.spec.ts` | 59.4 |
| 17 | `people.spec.ts` | 52.7 |
| 18 | `automations-plugins.spec.ts` | 51.4 |
| 19 | `kit-lanes.spec.ts` | 50.8 |
| 20 | `preview-run.spec.ts` | 49.3 |

`apps/desktop/e2e/timings.json` (what the shards are balanced by) was last written on 1 Dec and covers 272 of the
342 files in `e2e/`, so the balance is stale; `node .github/scripts/e2e-timings.mjs <three run ids>` rewrites it.
Web on phones, same run (WebKit report, 874 tests): `owner-pages.spec.ts` 675.6 s of the 1,693 test-seconds, then
`link-languages.spec.ts` 251.0, `shell.spec.ts` 105.9, `sites-data.spec.ts` 77.2.

### CI: the slowest jobs

Two sets, because on alpha's own pushes only the Rust halves ran (what `.github/scripts/changed-areas.mjs` decides was not
checked here), while pull-request and dispatched runs ran everything.

```sh
gh api "repos/mygogocash/manut-ai/actions/workflows/ci.yml/runs?branch=alpha&event=push&per_page=12"
gh api "repos/mygogocash/manut-ai/actions/runs/<id>/jobs?per_page=100" --jq '.jobs[] | [.name,.conclusion,((.completed_at|fromdateiso8601)-(.started_at|fromdateiso8601))] | @tsv'
```

Last 10 `alpha` pushes (47726148291 back to 47711330052; three were docs-only and finished in 23 to 24 s): a run
takes 5.5 to 6 minutes when Rust runs (one took 16 minutes, from a queue wait), and only these jobs ran:

| job | runs | mean s | min | max |
|---|---:|---:|---:|---:|
| Desktop Rust (macOS, 1 of 2) | 7 | 295 | 286 | 304 |
| Desktop Rust (macOS, 2 of 2) | 7 | 255 | 253 | 257 |
| Desktop Rust (Linux) | 7 | 227 | 221 | 231 |
| What changed | 10 | 15 | 12 | 39 |
| CI result | 10 | 7 | 6 | 8 |

Last 6 successful full runs (pull-request and dispatched runs, 6 to 7 Dec; the longest, 47724875488, took 10 min 38 s):

| job | mean s | max s |
|---|---:|---:|
| **Web on phones (WebKit)** | **594** | 600 |
| **Web on phones (Chromium)** | **570** | 576 |
| Desktop Playwright, slowest shard (3 of 8) | 320 | 331 |
| Desktop Playwright, the other seven shards | 262 to 312 | 335 |
| Desktop Rust (macOS, 1 of 2) | 288 | 288 (one run) |
| Desktop Rust (macOS, 2 of 2) | 252 | 252 |
| Desktop Rust (Linux) | 228 | 236 |
| Desktop tests | 173 | 181 |
| Web tests | 83 | 86 |
| API tests | 78 | 83 |
| Package tests | 34 | 36 |
| Lint | 32 | 34 |
| Typecheck | 31 | 33 |

Inside those: "Web on phones" spends 572 of its 594 s in "Run the specs" (874 tests, three workers, so 1,693
test-seconds over three workers is already balanced); a desktop shard spends 295 of its 320 s in "Run the shard";
"Desktop tests" spends 146 of its 173 s in vitest. **The wall time of a full run is set by Web on phones, 594 s, with the
next job at 331 s.**

## 5. Startup

### Desktop page, first render in a browser

```sh
cd apps/desktop && pnpm exec vite preview --outDir dist --port 5399 &     # after copying the build to dist/
node $B/first-render.mjs http://localhost:5399/ 7                          # cold context each time, medians
node $B/first-load-files.mjs http://localhost:5399/                        # every JS and CSS file the page pulled
```

Seven cold loads of the production build in headless Chromium, in the browser harness's runtime (no Tauri), on the busy
Mac: first paint 36 ms (median), **first contentful paint 680 ms** (range 252 to 952), DOMContentLoaded 15 ms, load 64 ms,
and **the root holding real content at 651 ms** (range 232 to 922). 36 requests, 5.4 MiB of JavaScript, 417 KiB of CSS,
29 KiB of fonts. The spread is the machine's load; the byte counts are exact and are the figure to track.

### API worker script size

```sh
cd apps/api && pnpm exec wrangler deploy --dry-run --outdir $OUT/api-out
pnpm dlx source-map-explorer $OUT/api-out/index.js --no-border-checks --json $OUT/sme-api.json && node $B/sme-sum.mjs $OUT/sme-api.json
```

`index.js` is **1,567,085 B (1.49 MiB), 356,795 B (348 KiB) gzip**; the sourcemap is 3.9 MB. Cloudflare documents a
10 MB compressed limit for a paid Worker (not re-checked today), so the margin is large; the cost of size is cold-start
parse time, which was not measured. Our own code is 1,401
KiB of it and the shared packages about 90 KiB. The biggest files: `task-object.ts` 107 KiB, `index.ts` 84, `relay-object.ts`
57, `pilot.ts` 57, `sign-in-vault.ts` 52, `company-object.ts` 42, `hook-object.ts` 38, `web-session.ts` 37. No third-party
package is big enough to list.

## 6. Structure

Counts are for tracked `.ts`, `.tsx` and `.rs` files, excluding `.d.ts` and the i18n snapshots (about 4,170 files). A Rust
file's line count includes its `#[cfg(test)]` module.

```sh
git ls-files | grep -E '\.(ts|tsx|rs)$' | grep -v '/i18n/snapshot/\|\.d\.ts$' | xargs wc -l | sort -nr | head -32
```

Source lines (without tests): desktop `src` 222,717, `src-tauri/src` 154,238, `apps/api` 46,021, `apps/web` 31,244,
`packages` 31,450, `apps/phone` 1,580. Tests are another 305,107 lines of unit tests and 78,686 of browser specs.

The 30 largest source files:

| # | lines | file |
|---|---:|---|
| 1 | 5,112 | `src-tauri/src/lane.rs` |
| 2 | 4,478 | `src-tauri/src/acp_chat.rs` |
| 3 | 4,385 | `src-tauri/src/mcp_servers.rs` |
| 4 | 4,141 | `src-tauri/src/agent_chat/live.rs` |
| 5 | 4,083 | `src-tauri/src/sessions.rs` |
| 6 | 4,054 | `src-tauri/src/lib.rs` |
| 7 | 3,941 | `src-tauri/src/windows.rs` |
| 8 | 3,876 | `apps/desktop/src/sessions/sessions.ts` |
| 9 | 3,379 | `apps/web/src/api/fake.ts` |
| 10 | 2,749 | `apps/api/src/task-object.ts` |
| 11 | 2,740 | `apps/desktop/src/sessions/host.mock.ts` |
| 12 | 2,735 | `apps/web/src/ops/words.ts` |
| 13 | 2,630 | `apps/api/src/index.ts` |
| 14 | 2,559 | `src-tauri/src/running.rs` |
| 15 | 2,551 | `src-tauri/src/remote_door.rs` |
| 16 | 2,484 | `src-tauri/src/accounts.rs` |
| 17 | 2,418 | `src-tauri/src/turn_files.rs` |
| 18 | 2,379 | `src-tauri/src/outpost/step.rs` |
| 19 | 2,173 | `src-tauri/src/review.rs` |
| 20 | 2,171 | `src-tauri/src/agent_chat/claude.rs` |
| 21 | 2,137 | `apps/desktop/src/runtime/http/host.ts` |
| 22 | 2,120 | `src-tauri/src/agent_config.rs` |
| 23 | 2,079 | `apps/desktop/src/state/createStore.ts` |
| 24 | 1,993 | `src-tauri/src/preview_view.rs` |
| 25 | 1,988 | `src-tauri/src/simulators.rs` |
| 26 | 1,980 | `src-tauri/src/providers.rs` |
| 27 | 1,977 | `src-tauri/src/computer/room.rs` |
| 28 | 1,915 | `src-tauri/src/agent_chat/codex.rs` |
| 29 | 1,885 | `packages/machine-client/src/remote.ts` |
| 30 | 1,873 | `apps/api/src/pilot.ts` |

Most imports (import or re-export lines): the four `i18n/<lang>.ts` files (about 199 each, one per area, by design),
then `sessions/sessions.ts` 84, `sessions/SessionView.tsx` 77, `app/App.tsx` 63, `sessions/SessionsSection.tsx` 58,
`apps/api/src/index.ts` 55, `palette/Palette.tsx` 47, `code/Lanes.tsx` 47, `settings/Settings.slot.tsx` 44. In Rust, `use`
lines: `agent_chat/live.rs` 49, `agent_chat/adopt.rs` 36, `mcp_servers.rs` 34, `running.rs` 33, `remote_door.rs` 31.

Circular imports, ignoring type-only imports (`docs/perf-baseline/madgerc.json`, copied to `.madgerc` in the folder
`madge` runs from, since madge has no flag for it):

```sh
cp $B/madgerc.json $OUT/.madgerc && cd $OUT       # madge reads .madgerc from where it runs
pnpm dlx madge --circular --extensions ts,tsx --ts-config <repo>/apps/desktop/tsconfig.json --exclude '\.test\.|/e2e/|/test/' <repo>/apps/desktop/src
```

| app | files | cycles | the knot |
|---|---:|---:|---|
| `apps/desktop` | 1,945 | **22** | One long ring through `state/store.ts`, `chat/cards/respond.ts`, `windows/laneProjection.ts`, `computer/computer.ts`, `lib/power.ts`, `sessions/sessions.ts` (appearing in 6 to 8 cycles each), plus `lib/power.ts` and `lib/notify.ts` pointing at each other, `app/menuClose.ts` and `app/shortcuts.ts` with `sessions/SplitView.tsx`, `tasks/pulls.ts` with `tasks/host.ts`, and three terminal-image files |
| `apps/api` | 116 | **11** | `pilot-store.ts` is in 10 of them: `audit-log.ts` and `routine-store.ts` import it and it imports them back, through `memory-store.ts`, `people-store.ts`, `update-store.ts`; also `chat-store.ts` and `chat-link-store.ts` |
| `apps/web` | 299 | 0 | (29 when type-only imports count: each `strings.<lang>.ts` imports the type of its `strings.ts`, which is harmless) |
| `packages/*` | | 0 except `machine-client` | `remote.ts` and `move.ts` with each other |

Three of the desktop's cycle edges are the same three that Rolldown reports as dynamic imports that cannot split:
`lib/power.ts` to `lib/notify.ts`, `app/menuClose.ts` to `sessions/SplitView.tsx`, and `remote/state.ts`.

## 7. Refactor plan, largest gain per risk first

Each is one pull request, one idea, and none starts before the pull requests it touches have merged. "Gain" is what the
numbers above predict, not something yet seen; each PR must measure its own gain with the commands above and put the
before and after in its description. Items 1 to 3 need no product decision and can start the moment merging calms down.

| # | PR | The one idea | Expected gain | Risk | Files |
|---|---|---|---|---|---|
| 1 | **Strip the release binary** | `[profile.release] strip = "symbols"`. Do not turn on LTO (measured above: no size gain, +30 percent build) | Binary 39.5 to about 28 MiB (minus 29 percent), so a smaller download for the updater and the installer; build time unchanged | Very low: crash reports lose function names. Check the nightly's `verify-release.mjs` still passes and whether any step reads symbols | `apps/desktop/src-tauri/Cargo.toml` |
| 2 | **Make `runs/boxView.test.ts` cheap** | Find why 84 tests take 85 s (it checks layouts, probably many large ones per test) and build each layout once per file or shrink the sizes the property loop covers | Desktop vitest 108 s toward the 7 s of the next-slowest file plus the time the other 887 need (not measured alone); the CI job "Desktop tests" (146 s of vitest) shortens by up to about 75 s; every helper's `vitest run` gets faster | Low: a test-only change, but it must keep every case it asserts | `apps/desktop/src/runs/boxView.test.ts` (and `boxView.ts` only if it recomputes) |
| 3 | **Shard "Web on phones"** | Add a shard matrix (2 per engine) the way the desktop's 8 shards work, or split `owner-pages.spec.ts` (676 s: scheme x state x text scale) into files the runner can balance | The longest job in a full run 594 to about 300 s, so a full run goes from 10.5 to about 6 minutes, the wall time of a merge | Low: a workflow change. It uses more runner minutes, which counts as spending, so the owner decides | `.github/workflows/ci.yml`, `apps/web/e2e/owner-pages.spec.ts`, `apps/web/playwright.config.ts` |
| 4 | **Load the other languages when they are chosen** | Keep `en` in the bundle; `ja`, `ko`, `zh` become dynamic imports loaded before the language is set (the first-run language is read before the first render, so a non-English start awaits one small chunk) | First-render JS 5.3 to about 3.9 MiB (minus 1.4 MiB raw, about 400 KiB gzip by proportion, not measured); less to parse on every start for English users | Medium: `DICT` is read synchronously in many places, `setLanguage` becomes async, and `i18n.test.ts`, `oneModule.ts` (dev server), the i18n e2e specs and the snapshot step read all four. Needs its own test that a language switch shows no key names | `apps/desktop/src/i18n/index.ts`, `i18n/oneModule.ts`, `state/createStore.ts`, `i18n/*.test.ts`, `e2e/i18n-zh.spec.ts` |
| 5 | **Keep mocks and fakes out of production** | Import `runtime/mock/*`, `sessions/host.mock.ts`, `mockAcpRegistry` and the web's `api/fake.ts` only behind a build-time constant (the existing `define` flags show the way), so the shipped bundle never holds them | Desktop minus about 160 KiB raw from the first load; web `/` and `/app/` first load minus 65 KiB raw each | Medium: the web's practice mode is a feature that uses the fake in production, so the web half needs the owner's word first; the desktop half (browser harness and Playwright keep it) is low | `apps/desktop/src/runtime/*`, `apps/desktop/src/sessions/host.ts`, `apps/desktop/vite.config.ts`, `apps/web/src/api/*`, `apps/web/vite.config.ts` |
| 6 | **Cut the three cycle edges that also stop code-splitting** | One edge each, three small PRs: `lib/power.ts` to `lib/notify.ts`; `chat/cards/respond.ts` to `windows/laneProjection.ts` (the root of 8 of the 22 cycles); the api's `audit-log.ts` to `pilot-store.ts` (the root of 8 of its 11) | Structure, not speed: each named edge sits in 8 cycles (counted in the `madge` output), so desktop goes from 22 to 14 (one more edge, `power` to `notify`, removes another), the api from 11 to 3, and Rolldown's three ineffective dynamic imports can then take effect. No size change by itself | Low to medium: init order changes with a cycle's removal, so run the whole desktop suite and the api's | `lib/power.ts`, `lib/notify.ts`, `chat/cards/respond.ts`, `windows/laneProjection.ts`, `apps/api/src/audit-log.ts`, `pilot-store.ts` |
| 7 | **Make the terminal view really lazy** | After 6, put `sessions/SplitView.tsx` (169 KiB raw plus 23 KiB CSS) behind one `React.lazy` boundary used by all four importers, instead of one dynamic and four static imports | First-render JS minus about 190 KiB raw; the terminal view loads when a session opens | Medium: a brief empty frame while it loads on first open; the session and terminal e2e specs must show none | `sessions/SplitView.tsx`, `SessionView.tsx`, `SessionPlans.tsx`, `SessionsSection.tsx`, `terminal/Panel.tsx`, `app/menuClose.ts` |
| 8 | **Re-encode the app's sounds and Symbols Nerd Font** | Five wav files (1,412 KiB) to AAC (the same on WKWebView), and subset the Symbols Nerd Font (1.2 MiB woff2) to the glyphs the terminal and lanes use | About 2 MiB less in `dist`, less in the binary and every update; no startup change (both are lazy) | Low to medium: a missing glyph or a sound that will not play on one platform. Ogg is not an option on Safari | `apps/desktop/src/assets/sounds/*.wav`, `src/assets/fonts/SymbolsNerdFontMono-Regular.woff2`, the code that names them |
| 9 | **Route-level lazy pages for the desktop** | The pages `main` holds (`PeoplePane`, `TeamPage`, `CustomizePage`, `ConnectionsPane`, `WorkflowsPage`, `Automations`, `TasksPage`, `Settings.slot`, about 150 KiB of the 1,806, and what they import) load when opened | First-render JS minus about 150 KiB raw at least (the sum of the eight named files; what only they import adds more, not measured) | Medium: each page's first open shows a short wait; many e2e specs open a page and assert at once | `app/App.tsx` and the page entries |
| 10 | **Split the web's shared chunk** | Name it for what it is and keep `api/client.ts` and `machine-client` out of the page that does not use them, with `output.codeSplitting` groups; split `ops/words.ts` (84 KiB, 2,735 lines) by view | `/app/` first load minus about 70 KiB raw; `/` minus about 100 | Low to medium | `apps/web/vite.config.ts`, `apps/web/src/ops/words.ts` |
| 11 | **Fix the three timing-bound tests and three slow files** | Replace `chat-links.test.ts`'s `< 1000` ms assertion with a count of work done; speed up `phone/PhoneFrame.test.tsx` (40 s), `api/shop-feed.test.ts` (21 s), `web/MakeRoutineForm.test.tsx` (15 s) | Removes a failure that appears only under load; phone vitest 44 to about 20 s, api 43 to about 30 s | Low | those four test files |
| 12 | **Refresh `e2e/timings.json` and split `panel-max.ts`** | Run `e2e-timings.mjs` on three green runs; give the twelve 35-second "20 actual hits" tests two or three files so shards can place them | The slowest desktop shard 320 s toward the mean of about 290 s (minus 10 percent) | Low | `apps/desktop/e2e/timings.json`, `e2e/panel-max*.ts` |
| 13 | **Break the `manut` crate up** | Move the pure, widely used modules (mask, approval and journal pieces, anything without Tauri types) into one or two workspace crates so rustc compiles them in parallel and CI can reuse their cache | Rust jobs 230 to 295 s down by perhaps a quarter, and an edit in one module no longer rebuilds 154,000 lines | **High**: a large mechanical move that conflicts with almost every open Rust pull request. Do it last, one crate per PR | `apps/desktop/src-tauri/Cargo.toml`, new `crates/*`, moved `src/*.rs` |
| 14 | **Split the biggest files** | `lane.rs` (5,112), `acp_chat.rs` (4,478), `mcp_servers.rs` (4,385), `sessions/sessions.ts` (3,876) and `state/createStore.ts` (2,079) into folders by concern, tests moving with the code; no behavior change | Structure: files under about 1,500 lines, review diffs that touch one concern, and (for Rust) finer incremental builds | High for conflicts, low for behavior. After 13, and one file per PR | the files named |

Not planned, and why: LTO (no size gain, slower build); deduplicating Rust or JavaScript dependencies (the bundle has none,
and the Rust duplicates come from Tauri and `portable-pty`); minifier or target changes (the build already takes 1.4 s and
is minified); more desktop Playwright shards (the shards are not the longest job; item 3 is).

## 8. Order, and when to measure again

1 to 3 first, in any order, because each is independent and small. Then 6, then 4, 5 and 7 together as the "lighter start"
series, then 8 to 12. 13 and 14 only when no Rust pull request is open. After each, run section 1 or 2 (size), section 4
(time) or section 5 (startup) again and write the new numbers under the pull request's description; update this file only
when a whole series has merged, so it keeps saying where the baseline was.

What this baseline did not measure, and how to: a Tauri window's real first paint (needs a window on the owner's screen,
which a helper must not open); `cargo test` build and run time (CI's three Rust jobs above are the figure); memory use at
idle; and the nightly's real `.dmg` size (`.claude/skills/release-desktop/` has `verify-release.mjs`, which reads a release's files).

## 9. Measured again on 10 Dec 2026

Sections 1 to 8 above are the baseline and stay as written. This section is the same commands run again on `alpha` at
`ecfae942f` (Merge #1032), after items 1, 2, 4 (as rfb1), 5, 6, 8 to 12 and the A, B, C and D series merged (the plan's
item 7 was done inside rfb3, see below). **No product code was changed to produce it.** Everything was built into a scratch folder with
`--outDir`; the worktree stayed clean. Tools as before (Node 26.14.0, Vite 8.3.8, Playwright 1.65.1).

How to read it, as in the baseline:

- **Sizes are exact.** Local times are an upper bound. This time the Mac was much quieter: load average 3.3 to 4.4 for the
  builds (the baseline ran at 18 to 36), rising to 15 while my own vitest run was going. So local times below are **not
  comparable** with the baseline's, and are marked "local". CI times come from GitHub.
- CI figures are from the three newest runs in which every job ran (all eight Playwright shards, both phone engines, all
  three Rust jobs): 48505492406, 48501427774 and 48498423902, all pull requests into `alpha` on 10 Dec (382, 745 and 390 s
  of wall time; the 745 s one waited in a queue and its jobs ran 10 to 40 percent slower than the other two). Where a
  figure is one number, it is the mean of the three; the range is next to it.
- Not measured, and why: the release binary (section 3 asks for `cargo build --release`, and the brief for this item
  names sections 1, 2, 4 and 5 only), so the binary's size is the figure item 1 reported in its own title (#667, 27.1 MiB,
  against 39.5 here), not mine; first paint inside a Tauri window (needs the owner's screen); the web app's circular
  imports (section 6 for `apps/web`; it had none).

### 9.1 Sizes, before and after

Desktop web bundle (section 1):

| measure | 7 Dec | 10 Dec | change |
|---|---:|---:|---|
| JS files | 52 | 95 | more, smaller chunks (pages, languages, markdown and the code editor load when used) |
| JS raw / gzip, all chunks | 6,942 / 2,111 KiB | 7,474 / 2,277 KiB | +532 / +166 KiB: the sum of what *can* load grew 8 percent, what *does* load fell (next row) |
| CSS files, raw / gzip | 11 files, 435 / 81 KiB | 23 files, 461 / 92 KiB | pages' CSS now travels with their chunk |
| woff2 fonts | 1,873 KiB | 1,123 KiB | minus 751 (Symbols Nerd Font 1.2 MiB to 450 KiB, item 8) |
| notification sounds | 5 wav, 1,412 KiB | 5 m4a, 145 KiB | minus 1,267 (item 8) |
| the whole folder (`sizes.mjs`, no maps) | 10,663 KiB | 9,204 KiB | **minus 1,459 KiB (minus 13.7 percent)** |
| `index.html` first load | 4 files, 19.9 raw / 7.8 gzip | 2 files, 19.2 / 7.1 | about the same |
| duplicates in the bundle | none, 112 packages | none, 113 packages | |
| ineffective dynamic imports (Rolldown warnings) | 3 | **12** | worse: see 9.4 |

The five biggest chunks now: `main` 2,215 KiB raw (706 gzip), `ja` 602 (157), `ko` 538 (152), `zh` 466 (150), `i18n` (the
English dictionary) 464 (138). Then `Settings.slot` 359 (97), `xterm` 333, `main.css` 327 (58), `base` 306 (98, react-dom now
alone; it was 2,083 with the four dictionaries), `CodeMirrorFile` 295 (it was 633: the language packs load on the first
file, rfb7), `addon-webgl` 245, `MarkdownRender` 180 (lazy). `main` grew from 1,806 to 2,215 because the old `store`, `sessions` and `host`
chunks (409 + 324 + 278 KiB) are no longer separate: together the old four were 2,817 KiB, now `main` plus `state` (105) and
`mock` (103) are 2,423.

**What the page requests through network idle** (`first-load-files.mjs` records every response until Playwright's `networkidle`, not until the first render: the Welcome screen's language preload, for one, runs in an effect after the first render commits; 24 requests against 36 before):

| | 7 Dec | 10 Dec |
|---|---:|---:|
| JavaScript, as the script counts it (browser build, first run, every language preloaded) | 5,438 KiB | **4,880 KiB** (minus 558, minus 10 percent) |
| the same without `ja`, `ko` and `zh` (a person who keeps one language) | about 4,004 (baseline less its 1.4 MiB) | **3,273 KiB** (minus 731, minus 18 percent) |
| CSS | 435 KiB | 340 KiB (`main` 327, `base` 10, terminal 4) |
| fonts | 29 KiB | not re-read (the script lists only JS and CSS) |

The second row is computed (4,880 less the three dictionaries, 1,606 KiB), not measured: the Welcome screen's language
picker calls `usePreloadLangs`, so a **fresh page in the harness fetches all four dictionaries anyway**, which is rfb1's
own decision (a first run shows the picker). A returning person with the picker closed should not fetch them, and a
measurement of that page needs a language already stored in the page, which the harness does not set. The baseline's
5,438 KiB included all four, so the first row is the like-for-like one. `runtime/mock/*` (103 KiB, `mock-*.js`) is still in
that first load: item 5 stripped `sessions/host.mock.ts`, `mockAcpRegistry` and `code/mockMoved.ts` from a Tauri build
(the `host` chunk went from 278 to 0.1 KiB), but the in-memory runtime the browser build runs on stays, and this
measurement is the browser build.

Local first render (7 cold loads, headless Chromium, `vite preview`, load 3.3): the root held real content at a median of
**156 ms** (range 156 to 190; baseline 651 ms at load 18 to 36), first paint 40 ms (36), load event 7 ms (64). First
contentful paint printed `null` on every run, so the script's last lines crash on it; the numbers above are from its
per-run output. **This is a faster Mac as much as a lighter page**; do not credit the refactor with the whole 4x. The
bytes are the figure to track.

Web app (section 2):

| measure | 7 Dec | 10 Dec | change |
|---|---:|---:|---|
| JS files, raw / gzip | 7 files, 1,512 / 427 KiB | 27 files, 2,234 / 678 KiB | what can load grew 48 percent (the console, owner shell, practice mode and machine client are each a chunk now) |
| CSS raw / gzip | 104 / 21 KiB | 108 / 22 KiB | |
| **`/` first load** | 1,055 KiB raw, 310 gzip | **403 KiB raw, 121 gzip** | **minus 652 KiB (minus 62 percent)** |
| **`/app/` first load** | 675 KiB raw, 208 gzip | **483 KiB raw, 153 gzip** | **minus 192 KiB (minus 28 percent)** |
| duplicates | none | none (32 packages) | |

API worker (section 5): `index.js` **959,458 B (937 KiB), 275,580 B gzip**, from 1,567,085 B and 356,795 B gzip: minus 39
percent raw, minus 23 percent gzip. The sourcemap is 4.6 MB (3.9 before). Item A1 did it (the worker now ships minified);
the plan of section 7 did not list it.

Source (section 6, tracked `.ts`, `.tsx` and `.rs` without tests): desktop `src` 252,801 lines (222,717), `src-tauri/src`
**180,491 (154,238, plus 17 percent)**, `apps/api` 51,615 (46,021), `apps/web` 29,666 (31,244), `packages` 45,799 (31,450),
`apps/phone` 1,736 (1,580). The crate grew 26,000 lines in three days while the plan said to split it.

Circular imports (section 6, same `madge` command; the web was not re-run):

| app | 7 Dec | 10 Dec |
|---|---:|---:|
| `apps/desktop` | 22 (2,103 files now, 1,945 then) | **6**: `tasks/pulls.ts` and `tasks/host.ts` with `pullReview.ts` and `pullStack.ts` (3 cycles), `chat/box/contextReader.ts` and `scope.ts` with `sessions/sessions.ts` (2), `code/Lanes.tsx` with `LaneRowLine.tsx` (1) |
| `apps/api` | 11 | **1**: `chat-store.ts` and `chat-link-store.ts` |
| `packages/machine-client` | 1 | 0 (rfmc) |

### 9.2 Tests and CI, before and after

Vitest, local (load 4 to 15, not comparable with the baseline's 18 to 36; the test counts are exact):

| package | 7 Dec: wall s, tests, files | 10 Dec: wall s, tests, files |
|---|---|---|
| `apps/desktop` | 108.3, 13,774, 888 | **58.4**, 15,893, 1,022 |
| `apps/phone` | 44.1, 217, 22 | **13.6**, 261, 25 |
| `apps/api` | 43.2, 2,315, 127 (1 timing failure) | **29.0**, 2,620, 147 (all pass) |
| `apps/web` | 19.0, 2,054, 88 | 15.9, 2,233, 98 |
| the 24 `packages/*` | 35.6 | 23.0 |

The slowest files now: desktop `boxView.generated.test.ts` 17.3 s (the same cases as the old 84.7 s file, in three files
that run side by side, with `boxView.seeded.test.ts` 10.0), web `WebSearch.test.tsx` 13.3, phone `PhoneSettings.test.tsx`
11.7 (12.1 before, untouched), api `growth-check.test.ts` 6.1, `shop-feed.test.ts` 5.8 (21.4), `chat-links.test.ts` 4.1
(4.2, and its `< 1000` ms assertion is gone), then nothing above 5 s. `PhoneFrame.test.tsx` (39.6) and
`MakeRoutineForm.test.tsx` (15.2, now 2.6) left the top 20. Every test passed. The stderr files of api, phone and the packages
were empty; web's holds one jsdom canvas note, and desktop's holds 174 KB of the tests' own console output (not read through).

Desktop Playwright (the slowest files, 2,734 tests in 324 spec files and 6,768 test-seconds in all, run 48505492406; it
was 2,565 tests, 301 files, 6,229 s): `panel-max.ts` 420.1 s (422.8; the slide specs are now four files, but the sum of
their bodies is the same, the gain is that shards can place them), `chat-drawing.ts` 167.1 (173.4), `team-page.spec.ts`
117.2 (80.7, it grew), `runs.spec.ts` 88.9 (107.5), `panel-max.spec.ts` 79.3, `term-park.spec.ts` 75.4. The twelve
"20 actual hits" tests still take 34 to 38 s each.

Web on phones, the same run: WebKit 916 tests, 847 test-seconds (it was 874 tests, 1,693 s): `owner-pages.spec.ts` **337.6 s
(675.6)**, `link-languages.spec.ts` 151.6 (251.0), `shell.spec.ts` 38.1 (105.9). Chromium 557 test-seconds, `owner-pages` 246.1.

CI jobs, mean of the three full runs (range in brackets; baseline is the mean of the six full runs of 6 to 7 Dec):

| job | 7 Dec | 10 Dec |
|---|---:|---:|
| **Web on phones (WebKit)** | 594 | **328** (313 to 356) |
| **Web on phones (Chromium)** | 570 | **236** (220 to 266) |
| Desktop Playwright, slowest shard | 320 | 359 (345 to 376; the eight shards' mean was 322, 352 and 322 in the three runs) |
| Desktop Playwright, mean of the other shards | 262 to 312 | 292 to 358 |
| Desktop Rust (macOS, 1 of 2) | 288 | **356** (337 to 387) |
| Desktop Rust (macOS, 2 of 2) | 252 | 295 (268 to 310) |
| Desktop Rust (Linux) | 228 | 275 (248 to 320) |
| Desktop tests | 173 | **234** (231 to 237) |
| API tests | 78 | 115 (91 to 161) |
| Web tests | 83 | 74 (64 to 89) |
| Package tests | 34 | 44 (35 to 57) |
| Lint | 32 | 46 (39 to 58) |
| Typecheck | 31 | 42 (31 to 60) |
| a whole full run | 10 min 38 s (longest), 8 to 10 min typical | 6 min 22 s and 6 min 30 s (the quiet two), 12 min 25 s (the queued one) |

Alpha's own pushes (only the Rust halves ran; the last four, 48507030286, 48504503102, 48499805035, 48497375649):
macOS 1 of 2 372, 307, 382, 309 s (mean 343; 295 before), macOS 2 of 2 284, 310, 307, 267 (292; 255), Linux 248, 243, 245, 240
(244; 227).

Inside the jobs: "Desktop tests" spends 156 to 164 s in vitest (146 before) **and a new step, `node --test` of the
`.github/scripts/*.test.mjs` files, takes 54 to 58 s**, which is most of the job's rise from 173 to 234 s. Locally, run one file at a time
at load 8, `lead-merge.test.mjs` took 185 s and `auto-merge.test.mjs` 34 s; every other file took 7 s or less. "Web on phones (WebKit)" spends 285 to 290 s in "Run the specs" (572 before). The Rust jobs spend 306 to 314
s in `cargo test` (half 1 of 2).

### 9.3 What each merged refactor predicted, and what it gave

| # | what | predicted (section 7) | measured on 10 Dec |
|---|---|---|---|
| 1 | Strip the release binary (#667) | 39.5 to about 28 MiB, build time unchanged | **As predicted**, per its own title: 27.1 MiB. Not re-measured here (no release build) |
| 2 | Split `boxView.test.ts` (#668) | Desktop vitest 108 s toward 7 s of the next file; "Desktop tests" shorter by up to 75 s | **Local: yes** (the file went from 84.7 s to three files of 17.3, 10.0 and under 5 s; desktop 108 to 58 s, 15 percent more tests, quieter Mac). **CI: no.** The job rose from 173 to 234 s and its vitest step from 146 to 156 to 164 s, because the suite grew from 13,774 to 15,893 tests and a 54 to 58 s `node --test` step was added. The refactor gave nothing visible in the job's time |
| 3 | Shard Web on phones | Longest job 594 to about 300 s | **Not done, and its goal is met without it**: item rfwe (a pre-built in-memory server, DOM read caching) and the test-seconds halving took WebKit to 328 s and Chromium to 236 s |
| 4 | Load other languages when chosen (rfb1) | First-render JS 5.3 to about 3.9 MiB (minus 1.4 MiB) | **Partly.** `base` fell from 2,083 to 306 KiB and the page loads 558 KiB less in the first-run harness (minus 10 percent), 731 KiB less if the three languages stay unloaded. The first run's picker preloads all four, so the 1.4 MiB saving only appears for a person who never opens a picker |
| 5 | Keep mocks out of production (#776, rfb6 for the web) | Desktop minus about 160 KiB; web minus 65 KiB each | **Desktop: about 90 of 160.** `host.mock.ts`, `mockAcpRegistry` and `mockMoved` are gone from a Tauri build (the `host` chunk is 0.1 KiB), but `runtime/mock/*` (103 KiB) is still shipped. **Web: more than predicted**, the practice mode is lazy (107 KiB `fake` chunk), part of the 652 and 192 KiB cuts below |
| 6 | Cut the cycle edges (rf6c, rfb2, rfc2, rfcycles, rfmc) | Desktop 22 to 14, api 11 to 3 | **Better**: desktop 22 to 6, api 11 to 1, machine-client 1 to 0. But the Rolldown warning count for ineffective dynamic imports **rose from 3 to 12** |
| 7 | Terminal view really lazy (rfb3, #738) | First-render JS minus about 190 KiB | **Done.** `SplitView` is in the `SessionView` chunk (92 KiB), which is not in the first load. `splitActions.tsx` holds what the sidebar needs |
| 8 | Re-encode sounds and the Nerd Font (#764) | About 2 MiB less in `dist` | **As predicted**: 2,018 KiB (1,267 sounds, 751 fonts) |
| 9 | Lazy pages (#770) | First-render JS minus about 150 KiB at least | **Done and larger than the floor.** `Settings.slot` (359 KiB), `CustomizePage` (72), `TeamPage` (59), `PeoplePane` (48), `TasksPage` (43) and others are separate chunks; together with 5 and 7 the first-load JS without the dictionaries went from about 4,004 to 3,273 KiB. The split between 5, 7 and 9 was not measured one by one |
| 10 | Web shared chunk and `words.ts` (#774) | `/app/` minus about 70 KiB, `/` minus about 100 | **Much more than predicted**: `/app/` minus 192 KiB, `/` minus 652 KiB (with rfb6) |
| 11 | Timing-bound tests and three slow files (#775 and the rf*t series) | Phone 44 to about 20 s, api 43 to about 30 s | **Met or beaten** (local): phone 13.6 s, api 29.0 s, web 15.9 s; `shop-feed` 21.4 to 5.8, `MakeRoutineForm` 15.2 to 2.6, `PhoneFrame` out of the top 20; `chat-links`'s time limit is gone |
| 12 | Refresh `timings.json`, split `panel-max.ts` (#768) | Slowest shard 320 s toward about 290 s | **No gain.** The slowest shard is 345 to 376 s and the shard mean 322 to 352 s (shards of the older runs were 262 to 312). The suite grew by 169 tests and 23 spec files, so the spread to the mean is smaller than it was, but the job did not get shorter. `timings.json` should be refreshed again |
| A1 | API worker minified (#729, not in the plan) | none stated | 1,567,085 to 959,458 B (minus 39 percent) |
| A, B, C, D series, the rest | Dead exports, warnings, file splits (rfc6a, b, c), phone and web imports | Structure | Not size or time. `rfa5`, `rfa5b` and `rfa5c` made the crate build with no warnings; CI now fails on a new one |

Where it gave less than predicted, or nothing: item 2 in CI (the job grew, see 9.2), item 5 on the desktop (about 90 KiB,
not 160), item 12 (no change in the slowest shard), the Rolldown warning count (3 to 12), and the Rust jobs, which got
**slower** (macOS 1 of 2 from 288 to 356 s, Linux from 228 to 275 s) while the crate grew from 154,238 to 180,491 lines. No
refactor in the series was aimed at them; item 13 is.

### 9.4 What is left, ranked again

The wall time of a full run is now flat, not set by one job: Desktop Rust (macOS, 1 of 2) 337 to 387 s, the slowest Playwright
shard 345 to 376 s, WebKit 313 to 356 s, and "Desktop tests" 231 to 237 s, with the rest under 120 s. Taking any single job
down by half moves the whole run by 10 to 30 s only, so items that cut one job are worth less than they were on 7 Dec. In
order of gain per risk:

| # | PR | The one idea | Expected gain | Risk | Files |
|---|---|---|---|---|---|
| 1 | **Do not preload every language at the first run** (new) | `usePreloadLangs` fetches `ja`, `ko` and `zh` (1,606 KiB raw, 459 KiB gzip) as soon as the Welcome picker shows. Fetch them when the picker opens or a person points at it, and one language at a time, so the page the person starts on holds only English | First load 4,880 to about 3,273 KiB raw (minus 33 percent) on a first run that starts in English (a first run that starts in `ja`, `ko` or `zh` still loads its own dictionary, 466 to 602 KiB, so it saves about 1,000 to 1,140 KiB), without touching rfb1's switching. A first-run person on a slow disk also parses 1.6 MiB less | Low to medium: the picker's switch must still be instant (a wait on first pick of one language, shown with the existing loading state); needs a test that the dictionaries other than the one `readLang` selected are not requested at the Welcome screen and that a pick still shows words, not key names. On a first run whose system language is `ja`, `ko` or `zh`, `readLang` selects that language and `ready` loads its dictionary at boot, so that one stays loaded | `apps/desktop/src/i18n/index.ts` (`preloadLangs`, `usePreloadLangs`), the Welcome screen, `i18n/*.test.ts` |
| 2 | **Time the 54 to 58 s `node --test` step** (new) | `lead-merge.test.mjs` took 185 s locally under load and `auto-merge.test.mjs` 34 s. Find what they wait on (a real timer, a spawned `git` or `gh`) and fake it, or run the step as its own CI job beside "Desktop tests" | "Desktop tests" 234 to about 180 s (back to what it was) if the tests are made faster; the run's wall time is unchanged while Rust is the longest. Faking the timers cuts real runner time; moving the step to its own job only shortens "Desktop tests", since the new job runs the same tests and needs its own setup, so it saves no runner minutes (it can make a targeted rerun do less) | Low: test-only, scripts under `.github/scripts`; keep every case | `.github/scripts/lead-merge.test.mjs`, `auto-merge.test.mjs`, `.github/workflows/ci.yml` |
| 3 | **Refresh `e2e/timings.json` again** (12 repeated) | Run `node .github/scripts/e2e-timings.mjs 48505492406 48501427774 48498423902` and commit the file. The suite grew 169 tests and 23 files since the last write on 7 Dec, so the shards are unbalanced again (slowest 345 to 376 s, mean 322 to 352) | Slowest shard toward its mean: minus 15 to 30 s on the longest shard | Very low: a data file | `apps/desktop/e2e/timings.json` |
| 4 | **Break the `manut` crate up** (13, same idea, now bigger) | Pure, widely used modules into one or two workspace crates so rustc compiles them in parallel and CI reuses their cache. Start with what has no Tauri types | The Rust jobs are now the longest of a full run (macOS 1 of 2 at 356 s, Linux 275 s, 306 to 314 s of it in `cargo test`) and the crate is 17 percent bigger than on 7 Dec. Perhaps minus a quarter, 356 to about 270 s, which is the one change that shortens a whole full run by more than 30 s | **High**: a large mechanical move that conflicts with every open Rust pull request; do it last, one crate per PR, when none is open | `apps/desktop/src-tauri/Cargo.toml`, new `crates/*`, moved `src/*.rs` |
| 5 | **Make the twelve ineffective dynamic imports honest** (new) | Rolldown names 12: `lib/notify.ts`, `state/store.ts`, `terminal/state.ts`, `sessions/agents.ts`, `host.ts`, `sessions.ts`, `termActivity.ts`, `term/history.ts`, `code/laneScripts.ts`, `windows/display.ts`, `windows/openInWindow.ts`, `machines/client.ts`. For each, either make the one dynamic import static (it splits nothing) or remove the static importers behind the lazy page. Three need a decision: `notify.ts` was left by rfb3 for a stated reason | Structure and a smaller `main` (2,215 KiB), by up to about 100 KiB if `windows/*` and `machines/client` go out of `main`; mostly clearer code, since a dynamic import that splits nothing says something false | Medium: each one changes init order. One PR per import, the whole desktop suite for each | the files named, each importer |
| 6 | **Drop `runtime/mock/*` from a Tauri build** (5, the rest) | `mock-*.js` (103 KiB) is in the first load of every build. It cannot be dropped from a Tauri build: Practice is the default when no runtime setting is saved (`readRuntimeSetting` in `runtime/setting.ts`), and its adapter loads `runtime/mock` on connect (`loadPracticeRuntime` in `runtime/index.ts`). The scope is only what Practice does not need: fixtures or helpers in `mock` that only the browser harness or tests use, moved behind `__MANUT_MOCKS__` as `host.mock.ts` is | Not measured; less than the 103 KiB, which Practice mode still needs. Measure which part of the chunk Practice reads before counting a saving | Medium: Practice must keep working with no setting saved, in the Tauri build as in the browser, so a test connects with an empty setting and asserts Practice's data | `apps/desktop/src/runtime/*`, `vite.config.ts` |
| 7 | **Split the biggest files** (14) | `lane.rs` 5,114, `lib.rs` 4,708 (4,054 before), `agent_chat/live.rs` 4,542, `acp_chat.rs` 4,485, `mcp_servers.rs` 4,425, `sessions.rs` 4,280, `sessions/sessions.ts` 4,164, `windows.rs` 4,001, `task-object.ts` 3,163 (2,749). Also new in the top 30: `preview.rs` 2,485, `runtime/mock/host.ts` 2,560, `boxView.ts` 2,091, `PhoneFrame.tsx` 1,927 | Structure: files under about 1,500 lines. `lib.rs` grew by 16 percent in three days, the fastest of them. After 13, one file per PR | High for conflicts, low for behavior | the files named |
| 8 | **Shard Web on phones** (3) | Not worth it now: WebKit is 328 s, level with Rust and the shards. Reopen only if it grows past 400 s | None on the run's wall time | n/a | n/a |

Two things the numbers show that were not in the plan: the Rust jobs are the only ones that got slower by a large
margin (macOS 1 of 2 plus 68 s), and the last four alpha pushes show the same, so the cost is the crate's growth and not
one run; and the whole-folder size is lower by 1.5 MiB while what a person can load is bigger (JS 6.9 to 7.5 MiB), which
is the right trade only while the first load keeps falling, so item 1 here is the one to keep measuring.

Order: 1 to 3 first (each small, independent, and none touches Rust), then 5 and 6 together as the last of the lighter
start, then 4 and 7 only when no Rust pull request is open. Measure again after 4, and after 1 (section 1 and 5 commands)
before updating this file.
