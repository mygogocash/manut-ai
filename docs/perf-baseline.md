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
