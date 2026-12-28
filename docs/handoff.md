# Handoff: where the build stands (23 Nov 2026, about 14:45 Bangkok)

Written so a new session in any tool can continue without the earlier conversations. Read `CLAUDE.md` first
(rules and the owner's standing permissions), then this file, `docs/plan.md` and `docs/decisions/` (since item 128,
one file per item beside `archive.md`, which holds every decision made before; its `README.md` says how to add one).

## Now (28 Dec 2026): the team-first redesign, steps 3 and 4, merged

Newer than every section below; where they differ, this one holds.

- **Merged into `alpha` by the owner on 28 Dec 2026** (07:21 to 07:29 Bangkok time, head `025ea31af`), each through its
  own pull request and merge commit, with `chatJobs` still off everywhere:
  - Step 3: #1312 (`382a`) Home's team-news sentence, #1314 (`382b`) one box with a chip for who gets it, #1317
    (`382c`) Needs you and At work now under Home's box (Home's own Approve removed), #1318 (`382d`) quiet box parts.
  - Step 4: #1319 (`383a`) request-reading contract, #1320 (`383b`) job start through `runWorker`, #1321 (`383c1`) kept
    in its chat and 500-chat cap, #1323 (`383c2`) follow-up when nothing started, #1324 (`383c3a`) given-work line in
    desktop chat, #1325 (`383c3b`) late and lost answers, #1326 (`383c3c`) typed words read as a request, #1328
    (`383c4a`) full own chat (attachments, team model picker, character pill), #1329 (`383c4b`) each Home ask is its own
    chat, #1330 (`383c4c`) Recents holds chats alone, #1336 (`383c4d`) chat header with overlapping faces and row menu,
    #1337 (`383c4e`) reopen own chat on restart, #1339 (`383c5`) phone and web given-work line and 500-chat lists, #1340
    (`383d`) grouped approval card for up to three replies, #1342 (`383e`) Manut suggests one job at a time, and #1369
    pre-merge hardening fixes across #1321, #1323, #1324, #1337 and #1339.
- **Not verified against live services:** none of steps 3 and 4 has been run against the deployed API, a real LINE
  account or a live model provider.
- **Open drafts from this series, waiting for the owner:** #1311 (`385a` one answer goes back), #1322 (two unsteady
  tests and Retry focus), #1327 (`238j5` room for a picture or PDF in the desktop shell; conflicts with `alpha` and
  overlaps `own_key.rs` with K1), and #1338 (design for more than 500 chats, `383f`, reconciled onto `alpha`).
- **Needs the owner:** a look at "Watch them work" on the design canvas before step 5 (`384a`) starts; whether Manut may
  create the first spreadsheet in Drive without asking (`books_sheet`); whether to build more than 500 chats (`383f`,
  #1338) before launch (recommended: yes); a Thai speaker to review the 115 new Thai lines (`387b`); a small model
  budget to test the request-reading instruction before turning `chatJobs` on; and whether to run `github-backlog.py` to
  open the new public backlog issues.

## Now (26 Dec 2026): the team-first redesign, steps 1 and 2, merged

Newer than every section below; where they differ, this one holds.

- **Merged into `alpha` at the owner's word on 26 Dec 2026**, each through its own pull request and merge commit, in one
  push (`2920568be`). CI was green on each head, and the last one held all eight, so its run checked the tree alpha has.
  - #1302: the design as approved, the owner's answers, and items `380` to `387` (`docs/design/team-first/README.md`).
  - #1303 (`380a`) plain words, #1304 (`380b`) the approval card, #1306 (`380c`) the colour that means yes, #1308 (`381a`)
    the team in the side menu, #1309 (`381b`) Library and the wider menu, #1310 (`380d`) answering on Needs you.
  - #1307 (`385a`): messages between members, lifted from OpenBot's last Apache-2.0 copy. Nothing uses them yet.
- **Alpha's own run is green** (CI run 51879103463, on its second try: the first had one macOS job that no machine took).
  The Promote alpha workflow then merged #1313 into `main` (`39948f076`), with #1296, #1300 and #1301, which were on
  `alpha` before. Nothing deploys from `main`.
- **Open drafts, each waiting for the owner's word to merge:** #1311 (a follow-up to `385a`: a question between members is
  answered once), #1312 (`382a`, Home opens with the team's news) and #1314 (`382b`, one box that says who gets it), which
  stacks on #1312.
- **Next:** the rest of step 3 (`382c`, Needs you and At work now under the box, where Home's own Approve goes; `382d`, the
  quiet parts) and step 4 (`383a` to `383e`, Manut gives out work).
- **Needs the owner:** a look at the canvas page "Watch them work" before the desk (`384a`); whether Manut asks before it
  makes the first spreadsheet in their Drive (`383a`); and someone to read the 55 new Thai lines (`387b`).

## Now (24 Dec 2026): Phase 3 product, privacy (`332b`) and settings (`326b`) calls complete

Newer than every section below; where they differ, this one holds.

- **CodeRabbit automatic PR reviews re-enabled (`reviews.auto_review.enabled: true`)** on 24 Dec 2026 at the owner's request (`docs/decisions/2026-12-22-turbo-pipeline.md`); consolidated local CLI audits of `pre-turbo-wave-1...origin/alpha` run with free included slots only.

- **Owner-approved Phase 3 calls recorded in `docs/decisions/2026-12-24-owner-answers.md`**, both code PRs cross-reviewed by Gemini safety/UX reviewers, CI-green, merged into `alpha` (`212cbaf14`), and worktrees/branches removed:
  - **#1293 (`326b`, `#1004`, merge `c4a56bfe3`, CI `51588556830`):** Restart from Settings restores the session or Home behind the window (`resumeBoot.ts`, matching `App.tsx:135`); failed update installs/relaunches stay sticky until retried, dismissed (`upd.dismiss` across all 5 locales), channel-switched, or superseded by a newer release; `UpdateButton` binds its confirm dialog to the offered version; confirmed `#478` `putTheme`/`setLook`/`setTheme` storage-refusal contract (`docs/decisions/326b-settings-window-calls.md`).
  - **#1294 (`332b`, `#1008`, merge `212cbaf14`, CI `51591345006`):** Retired `GET /v1/admin/pilot/messages` and `GET /v1/admin/pilot/export` (`410` behind `adminGate`'s `403`); stripped `replyText`/`approvalUrl` (added real `expiresAt`) on `GET /v1/admin/pilot/actions`, omitted `draft.text` on `GET /v1/admin/workers/drafts`, redacted customer and `notUsed` facts on `GET /v1/admin/memory` and operator write echoes, blanked `passedOn[].note` on `GET /v1/admin/people`, blanked `notUsed`/customer answers on `GET /v1/admin/questions` and `POST /v1/admin/questions/answer`, enforced atomic fail-closed `403 customer_fact_owner_only` on operator customer-fact mutations and matching `remember`, guarded `WaitingReplies.tsx` `expiresAt` parsing, and removed the export button from `/ops` `ShopDataTab.tsx` (`docs/decisions/332b-console-api-privacy.md`).
  - **Policy calls closed without code changes:** `304e` (`#1002`, Option A keep Connected Buddy chat on `/v1/chat/messages`), `258c` (`#998`, keep Remove from list list-only), `239b` (`#997`, keep strict approval expiries while paused), `205e` (`#988`, decline timed terminal key reveal), `237p2` (`#993`, keep opt-in posture without unsolicited nightly LINE cards).
- **Still owner/hardware/credential-gated:** `305d` (cap agreed at 2,000 satang, waits on launch date and prod vars), `331e` (default-off "Include details" agreed, waits on prod `chatLinks`/`WEB_ORIGIN`, legal text, download URL, Apple universal links), `181`/`198` (release/nightly signing keys), `243` (Apple Developer / APNs), `183`/`184`/`191`/`193`/`283` to `288`/`290` to `292`/`237y`/`237z`/`260c`.

## Now (23 Dec 2026, late): `211b`, `233b`, Full Thai (`65`/`334` + `350` Thai/Morning Brief), and Rust Session Core (`218`/`219`) complete

Newer than every section below; where they differ, this one holds.

- **All 5 engineering completion PRs verified (`qa-ux` / `qa-safety`), CI-green, and merged into `alpha` (`0ec47c400`):**
  - **#1287 (`211b`, `#1233`, merge `c8fd2bac8`, CI `51367718189`):** Enabled `typescript/no-unnecessary-type-assertion: error` in `.oxlintrc.json` and removed 2,288 redundant casts across 633 files with zero weakened types (`docs/decisions/211b-no-unnecessary-type-assertion.md`).
  - **#1288 (`233b`, `#1234`, merge `2aaca5e59`, CI `51373038633`):** Added fail-closed `How::Refuse` rows and `hold_custom` project-file guards across all 7 remaining agents (Kimi Code, Copilot CLI, Cline, Antigravity, Grok allow rules, DeepSeek Harness, custom agents) plus Kit dial/error alignment (`docs/decisions/233b-agent-project-files-rest.md`; live-CLI checks remain under `184`).
  - **#1290 (`219a`, part of `#205`, merge `15870c9df`, CI `51377585846`):** Moved remaining turn-end follow-up effects (Start helpers, Kit reach, workflow next step, lane test lines, PR link) onto `session_core/outbox.rs` via `core_outbox_post`/`core_outbox_settle` (`main_only`, settle-once receipts, `settleOnce.test.ts` locked), and removed the temporary reload caveat line (`docs/decisions/219b-core-outbox-effects.md`).
  - **#1289 (`65`, `334`, `#1009`, `#1163`, plus `350` Thai + Morning Brief slices, merge `c3d9e4fad`, CI `51378642981`):** Full Thai dictionary across all 210 `apps/desktop/src/i18n/th/*.ts` modules (9,103 keys, zero polite particles, zero `Buddy`), `LiveWords/th.lproj`, Thai + Morning Brief across `apps/phone`, `packages/mobile-ui`, and `apps/web` `/app/`, `e2e/thai-locale.spec.ts`, and `J57` flipped to `pass` (**69/69 journeys `pass`** in `docs/ux/m5/1163/matrix-69.csv` and `README.md`; `docs/decisions/334-thai-dictionary.md`).
  - **#1291 (`218b`/`219b`, `#204`, `#205`, merge `0ec47c400`, CI `51386373820`):** Moved session mutations (`core_session_command`, atomic 0600 masked `~/.manut/sessions.json`, `session.*` journalling), detached boot restore of continuing chats, and core-owned `SteerQueue` (`main_only` `core_queue_*`, `#1122` atomic `TurnEnded` edit-back safety, `#1180` sign-out clear) into Rust `session_core/` with current generated TS bindings (`sessionTable.gen.ts`, `steerQueue.gen.ts`) and `MockCore` parity (`docs/decisions/218d-core-commands-steer-queue.md`).
- **Remaining Deferred / Owner-Gated items:** `350` owner-gated Apple `243` (Push/Associated Domains/passkeys/Universal Links) and Android `244`, `237y`/`237ya` (canvas-enabled session), `184` live-CLI checks, `#109` macOS notarization, `#187` physical iPhone checks, and production deploys.

## Now (23 Dec 2026)

Newer than every section below; where they differ, this one holds.

- **Stages 0 to 3 complete on `alpha` (`7bd26bc13`).** The turbo swarm pipeline moved CI off Depot onto free GitHub-hosted
  `ubuntu-latest` / `macos-latest` runners (#1229), paused CodeRabbit auto-review (`CR_GATE=off`, `TRAIN=8`,
  `TRAIN_SKIP_HEAD_CI=1`), drained all 28 Stage 1 built feature PRs + Dependabot Cargo #1204 (Gate G2), built and
  merged all 35 Stage 2 playable features (6 core + 29 UX items, all 5 Critical Paths, all P0 safety items, and #1163
  UX F01 69-journey validation cap in #1282, Gate G3), and completed all Stage 3 real leftovers + Dependabot #1206
  compat + read-only Swarm `qa-pass` + P1/P2 fixes (Gate G4).
- **Stage 2 merged PRs (35/35, Trains 5 to 12):**
  - Core (6): #1242 (`221l`), #1245 (`363`), #1249 (`359b`), #1250 (`368`), #1254 (`374`), #1265 (`371`).
  - UX (29): #1239 (`#1115`), #1240 (`#1114`), #1241 (`#1150` CP #1), #1243 (`#1118`), #1244 (`#1111`),
    #1246 (`#1155` CP #2), #1247 (`#1119`), #1248 (`#1123`), #1251 (`#1125`), #1252 (`#1151`), #1253 (`#1117`),
    #1255 (`#1156` CP #3), #1257 (`#1120`), #1258 (`#1122`), #1259 (`#1158` CP #4), #1260 (`#1127`),
    #1261 (`#1159`), #1262 (`#1121`), #1263 (`#1134`), #1264 (`#1162`), #1266 (`#1124`), #1268 (`#1129`),
    #1269 (`#1160` CP #5), #1271 (`#1152` P0), #1274 (`#1157`), #1275 (`#1153` P0), #1276 (`#1154` P0),
    #1279 (`#1161` P0), #1282 (`#1163` UX F01 cap). (UX #1126 and #1128 had already landed in Stage 1 via #1218 and #1219.)
- **Stage 3 merged PRs (6/6 real leftovers + Dependabot #1206 + QA fixes):**
  - Leftovers: #1270 (`203b`), #1272 (`258d`), #1273 (`247c`), #1277 (`205g`), #1278 (`293c`), #1283 (`300e`/`300f` #1238).
  - Earlier stale `started` rows marked done: `376` (#1185), `379` (#1183).
  - Dependabot npm group #1206 superseded cleanly by #1281 (all 10 npm updates + `oxlint 1.98.0`, `@codemirror/view 6.44.3`
    dedupe, `jsdom 31.3.0` default phone `matchMedia` setup); stale #1206 closed.
  - Read-only Swarm `qa-pass` completed across 4 tracks (`safety`: 0 P0 / 0 P1; `desktop`: 0 P0 / 0 P1; `ios`: 0 P0 / 0 P1
    with `aarch64-apple-ios-sim` Rust + all 8 Swift plugins verified; `webshell`: 0 P0 / 3 P1s fixed in #1284 alongside
    `photo_read_grant` `main_window_only` parity, `offer.ts` em-dash cleanup, `apps/phone/.gitignore`, and
    `e2e/thread-context.spec.ts` flake hardening).
- **Playable Checkpoints #1 and #2 verified green on `LEAD_WORKTREE`.** Desktop build, web build, and
  `RUSTFLAGS="-D warnings" cargo check --locked` all green; zero orphaned `cc-item*` worktrees remain.
- **Deferred / Needs Owner (intentionally untouched):** `237y` (Needs Owner / canvas-enabled session; `$HOME/Developer/manut-ai-artifacts`
  absent locally), `211b` (`later`), `233b` (blocked on `184`), Wave E `S1-S6` deferred, and live external/owner-gated
  items (`#1009` desktop Thai dictionary, `#109` macOS notarization, `#187` physical iPhone/APNs/passkeys, production deploys).

## Now (22 Dec 2026)

Newer than every section below; where they differ, this one holds.

- **Stage 0 landed (`d615a7282`, PR #1229).** Moved CI and CodeQL off Depot onto free GitHub-hosted `ubuntu-latest` /
  `macos-latest` runners (`docs/decisions/2026-12-22-turbo-pipeline.md`), paused CodeRabbit auto-review
  (`.coderabbit.yaml` `auto_review.enabled: false`, `CR_GATE=off`), and added opt-in `OPEN_PR_SKIP_CR=1`,
  `OPEN_PR_SKIP_CI=1`, and `TRAIN_SKIP_HEAD_CI=1` flags for `TRAIN=8` merge trains. Baseline local tag
  `pre-turbo-wave-1` marks `b2f453dca`.
- **Stage 1 drained (`d426b2987`, Gate G2).** All 28 built feature PRs merged into `alpha` via merge trains (#1188,
  #1189, #1190, #1202, #1203, #1213, #1192, #1193, #1196, #1197, #1210, #1214, #1215, #1217, #1195, #1199, #1219,
  #1186, #1200, #1220, #1221, #1226, #1212, #1218, #1198, #1191, #1227, #1201) plus Dependabot Cargo bump #1204;
  previously verified rows `109d`, `163q`, and `263c` marked done alongside `369` (#1187) and `377` (#1180). Dependabot
  npm PR #1206 is deferred to Stage 3 so `pnpm-lock.yaml` stays quiet during Stage 2.
- **Playable Checkpoint #1 verified on `LEAD_WORKTREE` (`d426b2987`).** `@manut/desktop` production build, `@manut/web`
  production build, and `RUSTFLAGS="-D warnings" cargo check --locked` all pass cleanly.
- **Disk & worktrees.** Removed dead `~/Library/Caches/manut-ai-cargo-target-377` and pruned all 37 clean merged `t3-*`
  worktrees (`18Gi` reported free on `/`). Shared Rust target lives at
  `$HOME/Library/Caches/manut-ai-cargo-target-shared`.
- **Stage 2 SW1a starting.** Launching 5 parallel builders (`#1150`, `#1115`, `#1114`, `363`, `221l`) with 2 read-only
  verifiers (`verifier-safety`, `verifier-ux`).

## Now (20 Dec 2026)

Newer than every section below; where they differ, this one holds.

- **Who leads.** This T3 Code session leads in `~/.t3/worktrees/manut-ai/lead` (`origin/alpha`), while Orca stays off
  so only one lead merges and marks (`docs/decisions/2026-12-20-owner-answers.md`).
- **Multi-provider lanes and AGY priority.** Antigravity (`gemini-4-neon`) on Fronk's prepaid package (included usage
  only, per-use billing off) is the first-choice builder and runs parallel file-disjoint builders ahead of the
  CodeRabbit queue so included credits are used before they reset. Antigravity's third-party Claude quota is exhausted
  until ~26 Dec 2026, so hard items (agent core, money, sign-in, security, approvals, native code) and hard/large
  (> 2,000 lines) pre-reviews run on Claude (`claude-opus-5-5`). Codex (`gpt-6.3-astra`, using the signed-in Codex home
  with the most usage left; `~/.codex`, `~/.codex-info-gogocash-co`, `~/.codex-personal` and `~/.codex-sub1` are
  signed in on ChatGPT Team) is the second builder only when Gemini hits its package limit or underperforms. CodeRabbit
  remains the merge gate for product PRs; docs and marks PRs merge on green CI.
- **UX roadmap (#1106) M1–M5 unblocked.** All three M0 pull requests (#1169, #1170, #1171) merged into `alpha` on
  20 Dec, and M1 through M5 now run automatically in dependency order.
- **Merged on 20 Dec (so far).** #1169 (UX R02 states), #1170 (UX U01 reuse), #1171 (UX R01 journeys), Dependabot
  #1137 (5 dev-dep minor/patch bumps) and #1139 (`@xterm/xterm` 6.1.0-beta.340). #433 (item 299 Blacksmith CI) was
  closed as superseded by #491 (Depot runners), keeping branch `chore/ci-runner`. Dependabot #1138 and #1140 were asked
  to rebase after #1137/#1139 updated `pnpm-lock.yaml`.
- **Rescued and pushed.** `fix/needs-you-states` (362, commit `3aef99187`) and `feat/diff-file-column` (367, commit
  `24a2c197f`) were committed as WIP and pushed to origin.
- **In flight.** #1180 (377, CodeRabbit fixes on Claude Opus), 367 (`feat/diff-file-column`), 369 (`fix/weblinks-truth`),
  372 (`feat/simple-owner-preview`), 379 (`docs/align-offline-approvals`), 365 (`feat/routines-states`), 366
  (`feat/rename-chat`), #1130 (`feat/ux-1130-command-groups`), #1110 (`feat/ux-1110-skip-setup`), 376
  (`chore/lead-tools-376`), and #1092 (`fix/crpm9a-stream-mask`, queued behind #1180 due to `docs/second-window.md`
  overlap).
- **Disk.** 22 verified old worktrees (all merged or clean in `alpha`) and `~/Library/Caches/manut-ai-cargo-target-221k`
  (8.6 GB) were removed; `agent-a763151939fff8229` was kept because its commit `f3bbed96e` is not an ancestor of
  `alpha`. macOS APFS Time Machine local snapshots currently hold the reclaimed blocks purgeable (~14 GiB reported
  free on `/System/Volumes/Data`).

## Now (15 Dec 2026)

Newer than every section below; where they differ, this one holds.

- **Who leads.** Since 14 Dec the lead is a bot session in Orca on the owner's Mac Studio (18 cores, 64 GB), in the
  worktree `~/.t3/worktrees/manut-ai/lead`. It merges into alpha, writes these marks and starts helpers as Orca
  workers, at most two at a time. The owner's own planning session does not merge, push to alpha or start helpers
  (`docs/decisions/2026-12-15-owner-answers.md`). The lead's detached scripts (`cr-sweep.sh`, `pipeline-q.sh`, the day
  scheduler) are not running: the lead asks CodeRabbit and merges one pull request at a time.
- **alpha reaches main by itself.** The Promote alpha workflow opens the release pull request on every green alpha and
  it merges once its own CI passes (item 200, the owner on 2 Dec: "Every green alpha"). Nothing deploys from main.
  The sections below that say the owner decides each release are older than that.
- **CodeRabbit gives about one review an hour** (14 and 15 Dec). The owner, 15 Dec: no product pull request merges
  without its review of the newest commits. So the lead queues the asks itself, product pull requests first, and
  helpers do not ask. `cr-state.sh` needs `mkdir -p /tmp/lead-cc` after a restart of the Mac (row 376).
- **Merged on 15 Dec.** 361 (#1096): a half-typed message stays in its own workspace. CodeRabbit's last six points
  on it were planned, not fixed, on the owner's choice: the sign-out one in row 377, five minor ones in 361b.
  364 (#1168): memory refuses words that look like a password, a card number or a full ID number. CodeRabbit's
  review of its last commit left no comment. What it left is row 364b.
- **In flight.** 377 (`fix/signout-clears-drafts`): a deliberate sign-out clears what is half done, started on
  15 Dec. The UX roadmap (#1106) runs from its GitHub issues, not from plan rows: its M0 is three document pull
  requests, #1169 (states), #1170 (reuse matrix) and #1171 (journeys), each merging once it passes the gate; M1
  starts with #1110 once #1169 and #1171 are on alpha, one helper. 362 (`fix/needs-you-states`) and 367
  (`feat/diff-file-column`) were started by an earlier lead and have work that is not pushed in their worktrees.
- **New rows from the owner's answers of 15 Dec.** 377 (a deliberate sign-out clears what is half done), 378 (facts
  kept before 364 that look private are no longer used) and 379 (two documents corrected). 375 and 376 came from
  the lead's own read.
- **Needs the owner.** Nothing new today. The list under "Needs the owner" below is old: check an entry before
  repeating it.

## The move to the MacBook Pro (4 Dec 2026)

The owner moved the whole operation from the Mac Studio to the MacBook Pro ("Move everything to the MacBook Pro").
`docs/moving-to-another-mac.md` is the step list and the new lead's first message; `.claude/skills/lead-merge/scripts/new-mac.sh`
sets the Mac up. On the Mac Studio the day scheduler is stopped and the other lead session is winding down (no new
helpers, its queue merged, its state written below). Carried over on 4 Dec, about 00:40 UTC:

- Branches pushed with work in progress and no pull request yet, each topped by an empty `[skip ci]` commit so the push
  ran no CI: `fix/ask-holes-2` (234b, eleven commits), `feat/make-connected` (251f), `feat/chat-in-front` (278b),
  `feat/pick-by-role` (278f), `feat/remote-save` (278i). `new-mac.sh` makes worktrees only for open pull requests, so
  make these by hand: `git -C ~/Developer/manut-ai worktree add --track -b <branch> ~/.t3/worktrees/manut-ai/<name>
  origin/<branch>`, then `pnpm install` there.
- 235 (`fix/workflow-holes`, #280): its helper was still running at 00:40 UTC with an uncommitted change in
  `src-tauri/src/lane.rs`; it pushes its own work when its turn ends. Check the branch on GitHub before rebuilding it.
- Helpers' Claude sessions (their transcripts) stay on the Mac Studio, so a helper on the new Mac starts from its
  branch, its pull request and its brief in `docs/briefs/`, not from its old session.

### The other lead session's state at the move (4 Dec, about 00:50 UTC)

That session (the fork) merged into alpha on 3 Dec, one pull request at a time on green CI: #283 (230), #282 (232), #278
(234), #302, #289 (245), #308 (278's design), #286 (259), #288 (246), #307 (251's design), #287 (249), #284 (212), #318
(238a), #310 (242), #347 (278a), #303 (oxlint 1.95.0), #346 (251a), #345 (259b), #348 (251h), #350 (278h), #352 (278e),
and #317 is not among them (below). Reviews are CodeRabbit's since the owner's word of 3 Dec ("reserve AI credits for
building"); the lead reads the diff of anything under the approval and secret rules before it merges.

What each open pull request needs:

- #355 (278c) and #291 (248): green-ready, in the queue that was running on the Mac Studio; merge each once its CI on the
  current alpha is green. #291's last red was a lint error in CodeRabbit's own fix, fixed in 54d60c11. #355's one review
  finding (a status timeout ends the catch-up) is accepted as a known limit, in a comment on the pull request.
- #317 (255): red after it took the alpha that has #350 (278h): `files.more` is no longer a dictionary key (TS2345 at
  `src/machines/Files.tsx:91` and `Files.test.tsx:105`), and `Files.test.tsx` "draws 200 paths at a time" throws reading
  `replace`. 255's dictionary edits dropped 278h's `files.more`; put it back in the four dictionaries, typecheck, push.
- #351 (278d): CodeRabbit fixed the reopen race (069647eb). Its review body also says Stop and Revoke now inherit the
  slow-answer wait (up to 2 minutes while unrelated frames arrive); they are safety controls, so they keep their own 20
  seconds before this merges. Asked of CodeRabbit in plain words on the pull request at 23:13 UTC; if no commit came, a
  small Sonnet helper does it with a test.
- #349 (251g): CodeRabbit's one finding is in its review body (the readiness cache does not key on the gh account), so
  `fix comments` skips it ("No comments left to fix"). Asked in plain words at 23:39 UTC. Low risk (251h reads the request
  again before any merge); if no commit came, fix it or write it as a follow-up and merge.
- #354 (251b): the review body found that the owner's view hides a running preview's state and its Stop. The lead's call,
  asked of CodeRabbit at 23:57 UTC: while the lane's preview is starting or running, the owner's header shows one line
  ("Preview starting" / "Preview running") with Stop; nothing when there is none. If no commit came, a Sonnet helper.
- #321 (298b, MCP slice b): round 3 done, CI green on both runs (the dispatched one ran the real-keychain tests on
  macOS). CodeRabbit was asked to review round 3 at 23:08 UTC. The lead's call on its open question is a comment on the
  pull request: the folder rule stays strict, and row 298c (written for the plan) is the way out. Read any change to
  secret handling before it merges.
- #320 (250), #356 (251e), #280 (235): their helpers were mid-task (above); #320 and #356 hold everything they did.
- #304 to #306 (xterm beta bumps): parked on purpose, green on their heads; merge when CI is quiet (the repository already
  mixes add-on betas, so moving three alone is safe).
- #358: the release of alpha into main, the owner's.

Next rows, under the owner's Sonnet-first rule until 5 Dec (Opus only for design and safety): 298c after #321, 251c and
251d after #354 (251d is an approval item: Opus), 278k (passkey: Opus); 278g and 278j wait on the owner's questions 10
and 11.

What only that session knew, for the new lead:

- CodeRabbit: `@coderabbitai fix comments` posted on the pull request fixes every unresolved review thread, and posted as
  a reply in one thread fixes that thread, CodeQL's too. A finding written only in the review body is not a thread: ask for
  it in plain words ("@coderabbitai Please make a commit on this branch for your review-body finding ..."). CodeRabbit
  does not review its own commits, so read them. With nothing to say it posts a plain comment ("No actionable comments
  were generated") instead of a review. Its plan allows 10 reviews an hour. Never `@coderabbitai autofix`: it keeps
  pushing, which fights a helper or the queue.
- The merge queue (`/tmp/lead-cc/pipeline-q.sh` with `q-add.sh`; copy them into the lead-merge skill): it merges first
  whatever is already green on the current alpha, keeps one run in flight (refreshing only the front entry), cancels the CI
  runs of entries behind the front that are not on the current alpha, re-runs a red run once, starts a run by hand on
  Dependabot's branches (CI runs on no push of theirs), and holds an entry with the reason instead of stopping. It runs
  detached with `nohup`, since tracked background tasks stop after two hours.
- GitHub's GraphQL budget is per person, shared by every session and helper: `gh api graphql -f query='{rateLimit{remaining
  resetAt}}'` shows the real one (the REST `rate_limit` reported thousands left while every GraphQL call failed).
  `finish-item.sh` needs it for `gh pr ready`, so a queue that merges while it is spent holds every entry.
- `finish-item.sh` takes only worktrees named `cc-item…`; a Dependabot branch gets one with that name.
- `.agents/` (a skills mirror a session tool writes into each worktree) is in the repository's local exclude file, since
  untracked it made `git worktree remove` refuse.

## Now (2 Dec 2026, morning): train 22 merged (99, 109, 110 and two Dependabot bumps); its reviews' points are 99c, 109a and 110a

**`alpha` is the working branch since 2 Dec (the owner).** `main` is production; `alpha` replaces `pilot/week-1`, which is
frozen at 2e330d38 (alpha started there). Each ticket's pull request merges into alpha on green CI, one pull request per
ticket and no trains; alpha goes to main through a release pull request when the owner decides. Push the lead's marks
with `git push origin HEAD:alpha` (the "Protect alpha" ruleset refuses deletion and non-fast-forward pushes, nothing
else). Since 196 (#150) the lead's scripts and skills say alpha, every item needs its own pull request, and `finish-item.sh`
leaves the remote branch for GitHub to delete after the merge (it once deleted #143's first, which closed it unmerged).

The owner moved to a Mac with 18 cores and 64 GB (an M5 Max) and asked to use all of it and every AI account to go as fast
as possible, to be asked whenever something is a bottleneck, and (later that night) to run every command without asking.
Everything is on GitHub: `pilot/week-1` holds every merge and these docs, each item in flight is on its own branch, and
`docs/briefs/README.md` lists them with their briefs. `docs/backlog.md` lists everything left.

- Merged since 29 Nov: #70, 108e, 108f, 108h, 108i, 163 to 163e, 153a's spike note, a lane-scripts test fix, 163i, and train
  13 (153b, 108k, 178, 179, and CI measuring a merge from its green item), train 14 (163f, the portable Codex runner, and
  file-editor.spec's older race fixed), train 15 (177, 153c, 153d and `claude-run.sh`), and trains 16 and 17 as
  one merge (108g, 163g, 153e, 153g, 163h and 153h, tests that never show a keychain dialog; train 16's CI failed on two
  things 153h had already fixed, so train 17 carried it), 108j on its own after two rounds of
  fixes (the door token never on the wire; queues in bytes), the host key's Debug, 180 (CI's run time: eight
  Playwright shards and the macOS Rust tests in two halves; a run alone takes about 10 minutes, and it is 18 jobs, so
  bursts queue), train 18 (153f, 153i and 163j, with every finding of five reviews; 153f's Settings is the first
  place a person can turn the terminal helper on), and train 19 (108l, the API suite's `rows.filter` line, and the
  daemon's proof deadline that failed the S2 test in most macOS runs), 163k (the bottom panel's shells in the second
  window), 163l (focus, menus and keys for the second window), 163o (the second window's review follow-ups), and train 20 (108m, three network points the
  reviews left; 153l, the daemon's startup under load), 153m (the daemon opens a program that ends at once), 163m (the second window's lifecycle), and train 21 (163p, the second window's remaining review
  points; 108n, 108m's probe tests isolated; gated on this Mac for macOS Rust when CI's macOS runners never started)), and 163n (the second window's final pass: its
  opening behind `manut.secondWindow`, off; the owner turns it on after `docs/second-window-checks.md`, item 191), the owner's #134 to #136 on GitHub (sign-in codes through Resend, Stripe's payment links, off), and train 22 (pull requests #129 to #131 and Dependabot's #71 and #72: 99's Shortcuts page and source control for one project, 109's threads started by a webhook, off, and 110's phone simulators; the webhook limiter moved off the namespace ids Stripe's had taken, to 2026112365 to 68; 163n's window spec reads Settings › Shortcuts; macOS Rust gated on this Mac while CI's macOS runners waited), and pilot into `main` again (182, pull request #142, at the owner's word,
  after main's #69 and #132 were merged into pilot; `docs/decisions/2026-12-02-owner-answers.md`).
- In flight: 186 (the owner's deletion rules, on `docs/deletion-rules-options`). The lead's helpers, as many as the
  accounts allow (the owner, 3 Dec: "as we have a lot of claude account please maximize all of it"): sub2, sub4, sub20
  and `it` (another organisation the owner asked to use); sub1 and sub9 are off for Claude Code; never Fronk's. A
  helper stopped by one account's five-hour limit resumes on another, since every account's `projects` links to
  `~/.claude/projects`. sub4 reached its weekly limit on the night of 2 to 3 Dec (it resets 6 Dec, 5am Bangkok). Since 3 Dec, about 03:00 UTC, the other lead session
  (the fork) runs the merges and the helpers' follow-ups at the owner's word ("spawn sub agents to do all of it"), while
  this session keeps the plan, the handoff and the issues. In flight (3 Dec, 16:45 UTC): #321 (298b, the app's own MCP
  servers handed to the agents), #320 (250), #318 (238a), #317 (255), #310 (242, the Live Activity), #291 (248), #287
  (249), #284 (212), #280 (235), and Dependabot's #303 to #306. Each merges alone on green CI with no
  blocker in its review; nothing of Claude's merges into `main`. The other lead session's tickets (195, 201, 200) are all in.
- `pilot/week-1` is read-only since 3 Dec ("Freeze pilot", ruleset 28602524; `docs/decisions/2026-12-03-pilot-frozen.md`).
  Until the first release, retarget any Dependabot pull request into pilot to `alpha`.
- The owner's morning steps (3 Dec): `docs/owner-setup.md` (two seats, the signing key, Apple, the Anthropic key, the
  Actions switch, the dismissal requests, the release into `main`).
- Merged into alpha (2 Dec): #143, the backlog sync editing only the board items that differ, since a sync ran out the
  owner's hourly GraphQL limit, which every session shares (checked on the real board: a run with nothing to do makes 0
  board changes); #145, item 194, the one `CI result` check `main`'s ruleset can require (on once a run into `main` has
  shown it); #151, item 99c, the Shortcuts page's review points (99d holds what its reviews left); #149, item 109a,
  what had to be fixed before webhooks are turned on (109b holds what its three reviews left, also before 192); #154, item 110a, phone
  simulators' sessions, views and refusals and the ETXTBSY test flake (110b holds what its reviews left); #150, item 196, the
  lead's routine for one pull request per ticket with alpha as the working branch (its scripts now say alpha); #160, item 99d, what
  99c's reviews left; #148, item 195, CI on alpha (from 3 Dec a push to alpha runs CI); #173, item 203, the secret and CodeQL alerts in tests; #191, item 201, macOS Rust only where it gates (item
  branches no longer wait for macOS runners); #194, item 200, alpha promoted to `main` on every green run (live once on `main`
  with the owner's token); #182, item 211, oxlint clean
  and the helper skill running `pnpm lint` before a push. On 3 Dec: #189, item 102l-4 (Buddy's real answers in dev,
  capped at $100 a month, live once the owner's key is in and dev is deployed); #183, item 110b; #176, item 207 (the
  session core study, rows 212 to 224); #192, item 209 (Bun measured, pnpm kept); #196, item 220 (desktop coverage, rows
  230 to 294); #180, item 196a (`ci-wait.sh` also searches the unfiltered run listing); #175, item 202 (CodeQL's
  product alerts); #177, item 204 (Dependabot's two); #161, item 109b (webhooks' review points; 109c holds the rest).
  The owner's "ok to all" of 3 Dec: `docs/decisions/2026-12-03-owner-answers.md`.
- Releases into `main` (3 Dec): #270 (`release/2026-12-03`, alpha at 4ebec672) by the owner's click, as a squash
  (89bcc2f5; `main` then merged back into alpha, `-s ours`); since then promote-alpha opens each release from a green
  alpha and merges it with a merge commit (#309 at 04:42, f7e955d2; #316; #322 open at 16:45), and Protect main allows
  only merge commits. Desktop 0.1.2 is published as a pre-release, unsigned (tag `desktop-v0.1.2` at main 48dfb984, 13
  files; checked by verify-release on all four platforms, the .dmg checked and the Apple silicon app launched once;
  Windows and Linux never run on a real machine): https://github.com/mygogocash/manut-ai/releases/tag/desktop-v0.1.2.
  A phone paired to a 0.1.2 Mac shows a general error for `one_preview` and `already_open` on a phone page older than
  110b; dev's pages were deployed from alpha on 3 Dec (01:30, 01:47 and 02:50 UTC), staging and production are the owner's. Since 3 Dec a pull request may merge without a second CI run
  when alpha moved only in files it does not touch (`docs/decisions/2026-12-03-disjoint-merges.md`).
- Next: 197 (`CI result` failing when an area is true but its job was skipped), after 195; 110b. Everything else waits on the
  owner (`docs/backlog.md`, "Waiting on the owner"): first 198 (the desktop updater's signing key is a repository
  secret any pushed branch's workflow can read; it belongs in a `release` environment limited to `main`) and 199 (a
  person's review of `.github/` changes before they reach `main`), then 191 (turn
  on the second window after its checks), 192 (turn on threads started by a webhook), 193 (phone simulators checked on
  a real Mac), 181 (release signing, which frees 141b and 153j), and the rest; and the owner's call on CI's macOS
  runners (helper branches without macOS Rust, alpha keeping it).
- Capacity on 1 Dec: Codex is retired (the owner: "ok so dont need to use codex anymore"):
  helpers run with `claude-run.sh` on `sub2` and `sub4`, never on Fronk's account (`~/.claude-fronk`; the owner, 1 Dec).
  The `~/.claude-info` folder is signed in as `sub3`, so `info` and `sub3` share one five-hour limit, and since the evening
  of 1 Dec the lead's own session runs there. Each reaches its five-hour limit after a few hours of Opus and leaves its work in the worktree, and a continuation
  brief picks it up after the reset. Accounts `sub1` and `sub9` belong to an organisation that has turned Claude Code off.
- CI since train 13: a push to the pilot branch is measured from the nearest green commit it holds (the merged item's or
  train's head), so a merge and its marked plan run only the docs' short jobs (`docs/decisions/2026-11-30-ci-green-trees.md`).
  Merge trains check several items with one run (lead-merge skill); a train is where items that met are fixed (train 13
  found two exports 179 removed and 178's tests import).
- This Mac, set up on 30 Nov with the owner's yes: Rust stable by rustup (cargo 1.100.1, on PATH through `~/.zshenv`); pnpm
  12.23's native binary linked, so `pnpm` and Paradev's install step work; Playwright's Chromium and WebKit installed.
  Codex is Paradev's (`~/.paradev/bin/codex`) with four signed-in homes, two of them out of credits on 30 Nov. Each Rust item
  builds in its own target folder (`~/Library/Caches/manut-ai-cargo-target-<item>`). Permission prompts are off through the
  Paradev worktree's `.claude/settings.local.json` (the committed deny rules still hold). Local Rust suites leave the keychain
  tests to CI (`cargo test --locked -- --skip keychain`; the owner, 1 Dec: "skip this",
  `docs/decisions/2026-12-01-keychain-tests-locally.md`).
- Codex's sandbox (Codex retired 1 Dec; kept for what it taught): about 24 keychain and system Rust tests fail inside it and pass in CI; launchd's 256 open files are too few
  for the API suite (the runner raises it); OpenAI's filter stops work that looks like attack tooling (177's fuzzer), which
  then goes to a Claude helper, unless the owner applies for OpenAI's Daybreak access.
- The owner allowed fast-check as a dev dependency for 178 (30 Nov). The owner's answers of 30 Nov are in
  `docs/decisions/2026-11-30-owner-answers.md`. Codex was retired by the owner on 1 Dec, so building
  and reviews are on Claude helpers.
- CodeRabbit reviews every pull request (30 Nov): treat its comments as a reviewer's (fix what is right, answer in the thread
  what is not); never change its settings or add a `.coderabbit.yaml` without asking Fronk; a review skipped for a seat goes to
  Fronk. It is not a merge gate: item branches still merge through the lead without a pull request.
- Seen and left for later: an uncaught `rows.filter is not a function` logged by the API suite from `shops-store.ts`'s wipe
  path (`dropShopRows`), older than these items; the suite passes. `pnpm lint`'s four errors are item 167h's test file.

## What this is

Manut AI: one desktop app for Thai shop owners who are not technical. A chat with Buddy, an AI team (Nam sales
chat, Pim content, Ton books, Kit engineer) that asks the owner before anything public, costly or irreversible,
and a code editor. First step is a concierge pilot over LINE: Cohort A of 10 sellers goes live on 7 December
2026; operators play the team and owners approve each reply from a link.

The owner wants speed and maximum reuse: lift whole modules from existing code before writing new code.

## Where everything is

| Thing | Where |
| --- | --- |
| This repository | `~/Developer/manut-ai`, remote `mygogocash/manut-ai` (public since 23 Nov 2026) |
| Working branch | `pilot/week-1`, draft pull request #1 into `main` |
| Dev deployment | https://dev.manut.xyz: `manut-api-dev` (the front door) and `manut-web-dev` (the pages), GoGoCash Cloudflare account |
| Console login | Cloudflare Access application "Manut AI dev console" on `/ops` and `/v1/admin`, one allowed email |
| Dev secrets | the Worker, and the owner's macOS Keychain: `manut-dev-operator-key`, `manut-dev-approval-link-secret`, `manut-dev-cred-key` |
| Cloudflare token | GitHub environment `dev` (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) |
| Implementation plan | https://claude.ai/artifact/UBrAFtxwR159AM2rxbLTMr (not reachable from T3 Code sessions) |
| Design canvas (screen spec) | https://claude.ai/artifact/Qd8PtNKK48ji7cFU4SpTsG, sources in `~/Developer/manut-ai-artifacts/app-screens/project/` |
| GoSpark (source of the backend and the rules) | `~/Developer/gospark` (clone of `mygogocash/gospark`) |
| Oh My Hermes (desktop base) | https://github.com/rlaope/oh-my-hermes, app in `apps/omher` (forked at commit `77b8646`) |
| Orca (agent protocol code, worktrees) | https://github.com/stablyai/orca |
| Night build (cloud routine) | https://claude.ai/code/routines/trig_01W1xtTKRySeLkPiqorkJohN |

## Done and pushed (all green: about 2,600 tests plus two local-Worker contracts)

- `apps/api`: GoSpark's Workers backend lifted whole, plus the LINE connector, the owner's signed approval link
  and payment records.
  - **One origin:** the API Worker is the front door and hands every page to a pages Worker over a `WEB` service
    binding. It must never get static assets: Cloudflare's asset router drops `ctx.access`, and the admin gate
    needs it.
  - **Export and delete one shop's data:** operator routes that leave an audit record of who deleted what and when.
- `apps/web`: the owner's approval page, and the operator console with a Shop data tab (export, delete by name),
  plus practice mode.
- `apps/desktop`: the Oh My Hermes fork as Manut AI, with the design canvas's side menu.
  - Rows: New, Needs you, Team, Code, Artifacts, Customize, History, Recent, the account row. Each row opens a page.
  - New opens Buddy's chat until a Home page exists.
- Packages: `approval-core`, `promptpay`, `agent-events`, `ui-kit`, and `format` (from the first night build, PR #2).
- The night build works end to end: its first run opened PR #2, which was reviewed and merged into the working branch.

## Landed since the first version of this note

- Owner-confirmed deletion of a live shop (the owner's decision): signed deletion links, run through
  `packages/approval-core`, a one-step owner page at `/delete/{token}`, and the console's waiting state.
- GitHub: CI on every pull request and push, CodeQL, Dependabot, secret scanning and push protection, and a
  `main` ruleset (pull request #4). All four code-scanning findings were fixed; two test-only findings were
  dismissed as "used in tests". No alert is open.
- The desktop's Home page (the canvas's Main board), which the app now opens on; New and the brand mark open it.
- Two real bugs behind flaky tests are fixed: pilot ids now keep their order within a millisecond, and the
  desktop's argv cache ignores a parent pid that could not be read (the macOS Rust job caught it).
- The roadmap's phases are tracked in `docs/plan.md` ("Roadmap phases and coverage"). Since then:
  - Phase 0 is answered in `docs/phase-0-spikes.md`.
  - Phase 1's gate is measured: trial starts, subscription payments, owner activity, and a Pilot gate page in
    the console (`GET /v1/admin/pilot/gate`).
  - Phase 2's model gateway holds each call's worst case against the shop's monthly cap and settles it at what
    the provider bills (`docs/model-gateway.md`). Nothing calls a model until the owner adds a key.
  - Phase 3's desktop opens on a three-step first run on a new computer (Welcome, Your shop, One channel, Your
    team).
- Dev was redeployed on 23 Nov at 17:10, and again at 21:35 with the audit log, memory, Model spend, approvals
  through approval-core and the workers; both times smoke-tested (pages, Access on every operator route, the
  session approvals route refusing without a session, no-store and frame headers).
- Dev was redeployed on 24 Nov at 03:40 from `2a8fb77`, with the People page, routines running, shop templates and
  the drafts and shops pages (pages `55687ba9`, API `45d1a91e`); smoke-tested the same way, plus the routines and
  team routes refusing without a session and the templates route behind Access.
- Dev was redeployed on 24 Nov at 04:23 from `91fc300`, with the desktop's approvals contract, several shops, the console's
  owner link and the outpost's step channel (pages `d40cf7a7`, API `a20dfc84`, the new `OUTPOST_LIMITER` bound);
  smoke-tested: the step and shop-session routes answer 401 without a credential, the admin routes are behind Access.
- Dev was redeployed on 24 Nov at 06:21 from `e2ab4e7`, with macOS notifications' package changes and the owner's link
  page naming the helper who decided (pages `c2d41d40`, API `85c2dd36`); smoke-tested: a bad link answers 404, the
  shops route 401 without a session, the approval page loads, the admin routes are behind Access.
- Dev's API was redeployed on 24 Nov at 06:51 from `8b49ff9`, with browser control's slice 2 and the begin gate's
  race fix (API `66c25549`; the pages did not change); smoke-tested: the outpost's steps and the approvals answer 401
  without a credential, a bad link 404, the admin routes are behind Access.
- Dev's API was redeployed on 24 Nov at 07:02 from `88d6b15`, with the desktop outpost's registration route (API
  `941d9565`); smoke-tested: registering, the steps and the approvals answer 401 without a session.
- Dev's API was redeployed on 24 Nov at 07:17 from `abd2333`, with an owner's shop session on the memory, consent,
  export and helpers (API `fcfcfdaf`); smoke-tested: those routes answer 401 without a session.
- Dev was redeployed on 24 Nov at 07:32 from `e6d8f5a`, with the deletion follow-up in the API and the console
  (pages `0f73ff1f`, API `9c50074a`); smoke-tested: the console and the admin routes are behind Access, the owner's
  routes answer 401 without a session, the approval page loads, and the served bundle is the one just built.
- Dev's API was redeployed on 24 Nov at 07:57 from `df6094b`, with the new-device route and the outpost's `not_run`
  (API `8ec35ae7`); smoke-tested: the devices route answers 401 without a session.
- Dev's API was redeployed on 24 Nov at 08:39 from `601192a`, with re-sealing the vault (API `d7d4e7f2`);
  smoke-tested: the route is behind Access. To rotate the vault's key, follow `docs/pilot-api.md`, "Re-sealing the
  vault after a key rotation": keep `CRED_KEY_PREVIOUS` until every shop answers `remaining` 0.
- Dev was redeployed on 24 Nov at 09:53 from `87891ce`, with the owner's vault and outposts routes (pages `704d2f11`,
  API `3c019e17`); smoke-tested: `/v1/vault/sign-ins` and `/v1/vault/outposts` answer 401 without a session.
- Dev's pages were redeployed on 24 Nov at 10:22 from `44a0c99` (pages `335dc6c5`), with the console's words for every audit action;
  smoke-tested: the console is behind Access and the approval page loads.
- Dev's API was redeployed on 24 Nov at 10:41 from `edd9ae4`, with the operator's start keeping Pause everyone (API
  `0316e338`); the admin route is behind Access.
- Dev's API was redeployed on 24 Nov at 12:12 from `fb889a2`, with sign-in by email code built and off, and its
  `AUTH_CODE_LIMITER` (API `48d340ac`); smoke-tested: both email routes answer 400 `email_not_configured`, a malformed
  body 400 `invalid_request`, Apple's exchange still refuses a bad token, and the console and admin routes are behind
  Access. The pages are unchanged since 10:22.
- Dev's API was redeployed on 24 Nov at 13:38 from `fe23fbe`, with Google Sheets for Ton's books built and off, and its
  `GOOGLE_CALLBACK_LIMITER` (API `c8f3f5b0`); smoke-tested: `/v1/google`, `/v1/google/connect` and the callback answer
  503 `google_not_configured`, email sign-in still answers `email_not_configured`, and the console and admin routes are
  behind Access. The pages are unchanged since 10:22.
- Dev was redeployed on 24 Nov at 13:45 from `a0e2fe5`, with the join page (pages `93c91c45`, API `c735118e`);
  smoke-tested: `/join/{token}` answers 200 with `no-store` and `no-referrer` (header and meta), the served bundle is the
  one just built, the approval page loads, and the console is behind Access.
- Dev's pages were redeployed on 24 Nov at 14:24 from `5dd244c`, with the owner's pages fitted to phones (pages
  `9d595c7b`); smoke-tested: every page serves the new bundle and loads, and the console is behind Access. For about a
  minute after a pages deploy a plain URL can still name the old bundle (the static assets' edge copy shows
  `cf-cache-status: HIT` whatever the page's `no-store`); a URL with a query string shows the new one at once.
- Dev was redeployed on 24 Nov at 14:33 from `52a8073`, with self-serve onboarding built and off and its
  `SELF_SERVE_SHOP_LIMITER` (pages `8d55119a`, API `2b70c478`); smoke-tested: `POST /v1/shops/new` answers 403
  `sign_ups_closed`, Google and email sign-in still answer that they are not on, every page serves the new bundle, and
  the console is behind Access.
- Dev was redeployed on 24 Nov at 15:22 from `754495b`, with the owner's web app and the shop-making journal (pages
  `03a467f6`, API `2a59734e`); smoke-tested: `/app/` loads with its own-origin script policy and `no-referrer`, its
  manifest is served, `POST /v1/web/shops` answers 403 `csrf_required` without `x-manut-web`, 403 `origin_forbidden`
  from another origin and 401 `signed_out` (with `emailSignIn: false`) from this one, and email sign-in and self-serve
  still answer that they are off.
- Dev was redeployed on 24 Nov at 15:38 from `445d47c`, with Google Sheets' two guards and its desktop row (pages
  `4ead247d`, API `17b0aeac`); smoke-tested: `/v1/google` still answers 503 `google_not_configured`, the pages and
  `/app/` load, and the console is behind Access.
- Dev was redeployed on 24 Nov at 16:49 from `0ff3d84`, with the owner adding a sign-in and changing its members (pages
  `38e22bea`, API `6e337079`); smoke-tested: `POST /v1/vault/sign-ins` and `/members` answer 401 without a session,
  the pages and `/app/` load, and the console is behind Access. The first try at 16:42 failed: this Mac's resolver
  held a failed answer for `api.cloudflare.com` for a few minutes while `dig` resolved it; Wrangler said "Unable to
  resolve Cloudflare's API hostname". Waiting it out worked; flushing the cache needs `sudo`.
- Dev's API was redeployed on 24 Nov at 17:22 from `d0670c3`, with the review's front-door fixes (API `de4ad72d`);
  smoke-tested: a `text/plain` POST from another origin answers 415 `json_required`, a JSON one
  `email_not_configured`, self-serve `sign_ups_closed`, the vault 401 without a session, and the console is behind
  Access. For about a minute after an API deploy the old version still answers some requests, as the pages' edge
  copy does; check a change again after a minute before calling it missing.
- Dev was redeployed on 24 Nov at 17:57 from `4f77bd7`, with the review's session and self-serve fixes (pages
  `19fb6c3d`, API `0dca257c`); smoke-tested: every page has a strict script policy (`script-src 'self'`; the join
  page names no other origin), self-serve answers `sign_ups_closed`, `DELETE /v1/tenant/data` answers 401 without a
  session, a `text/plain` POST 415, and the console is behind Access.
- Dev was redeployed on 24 Nov at 19:00 from `ce301c5`, with items 45 and 43 (pages `b3dba5ac`, API `9ef0a514`);
  smoke-tested: `POST /v1/vault/sign-ins/remove` and `/change` answer 401 without a session and 415 for `text/plain`,
  `GET /v1/admin/model/alerts` and `POST /v1/admin/vault/sign-ins/members` are behind Access, `/v1/google` still
  answers `google_not_configured`, and the pages, `/app/` and the join page load. The shops' TenantObjects now set an
  alarm (the model sweep); one with no alarm sets it when it next starts.
- Dev was redeployed on 24 Nov at 19:38 from `e9e9a71`, with item 44's task list (API `282a481c` first, then pages
  `ef7f070f`, since the desktop needs the new route); smoke-tested: `GET /v1/tasks`, `/v1/schedules` and
  `/v1/inbound/attention` answer 401 without a session and with a session that is not one, before any query check,
  `POST /v1/tasks` still 401, and the pages, `/app/` and the console's Access load.
- Dev's API was redeployed on 24 Nov at 20:53 from `9224fb1`, with item 48's approval lookup (API `4c340b5d`, deployed
  whole, not as a gradual rollout); smoke-tested: `GET /v1/approvals?state=open` and a decision answer 401 without a
  session, and the approval page, `/app/` and the console's Access load. The pages are unchanged since 19:38.
- Dev's pages were redeployed on 25 Nov at 02:39 from `1ea1207`, with item 50's Connections page (pages `7821c338`;
  the API is unchanged since 20:53); smoke-tested: `/` and `/app/` answer 200, and `/ops` and the admin vault and
  outpost routes answer 302 to Cloudflare Access without a key.
- Dev was redeployed on 25 Nov at 06:42 from `1e1e58c`, with item 49's two step failures (API `37beffbf`, deployed
  whole, then pages `d4e5c73c` with the console's words for them).
- Dev's API was redeployed on 25 Nov at 09:59 from `2692402`, with item 54's prune clearing the approval lookup (API
  `a9f869ba`, deployed whole; the pages are unchanged since `d4e5c73c`). Smoke-tested: the pages 200, `/ops` and
  `/v1/admin/prune` 302 to Access, and the session routes 401 with no session.
- Dev's pages were redeployed on 25 Nov at 11:47 from `caa40c3`, with item 57's Routines page in the console (pages
  `1258aef6`; the API is unchanged since 09:59). Only the pages Worker went; it has no route of its own, as the API's
  custom domain hands it the pages.
- Dev's pages were redeployed on 25 Nov at 13:05 from `8f77e43`, with item 59's Make a routine form (pages `e64ce7e6`;
  the API is unchanged since 09:59).
- Dev's API was redeployed on 25 Nov at 16:20 from `6325080`, with items 61 and 61b's live feed, switched off (API
  `19001525`, deployed whole; the pages are unchanged since `e64ce7e6`). Smoke-tested: `/v1/health` 200,
  `POST /v1/feed/ticket` 401 without a session and 415 for `text/plain`, `GET /v1/feed` 401 with no ticket and with
  one that names no shop, the approvals list 401 without a session, the pages 200 and `/ops` 302 to Access. The
  Deploy dev workflow cannot be started from `pilot/week-1` (GitHub starts a workflow by hand only when its file is
  on the default branch, and `main` does not have it yet), so dev is deployed from this Mac until the owner merges.
- The night build's queue gained shop-memory, books and routine-rules; one run was started by hand for
  slip-rules.

## The first release (25 Nov 2026)

Manut AI 0.1.1 for Mac is published as a pre-release at
https://github.com/mygogocash/manut-ai/releases/tag/desktop-v0.1.1 (the owner, 25 Nov: a download from GitHub, unsigned
for now, published by Claude once checked, and nothing to the App Store). It is Practice mode and the code editor,
for Apple silicon and Intel, with Manut AI's own mark as its icon.

- Built by the Release desktop workflow from the tag `desktop-v0.1.1` (`4e0498d`), the workflow's second run: the first,
  for `desktop-v0.1.0`, proved it end to end (one draft, both chips one after the other, a `latest.json` naming both)
  and stayed an unpublished draft because the owner saw the placeholder "M" icon in it.
- Checked before publishing: every update file's signature against the key pinned in the app (a script that reads
  the minisign signatures; `docs/releasing.md` says what it checks), both disk images opened, the version, chip,
  identifier and ad-hoc signature of each app, the icon taken out of the built app and looked at, and the Apple silicon
  app started on this Mac and left running with no crash. The Intel app was not started: this Mac is Apple silicon.
- The public download answers without a login, and `releases/latest/download/latest.json` answers 404, so an
  installed 0.1.1 is offered nothing until a full release is published.
- Not checked: what macOS shows a person who downloads it in a browser (the copy checked here came through `gh`, which
  sets no quarantine), and a real Claude Code or Codex lane started from Chat with Kit in the built app.

## Next steps, in order

1. One helper is running (24 Nov). Items 27, 28 and 29 stopped at the account's 5-hour usage limit at about 11:00
   and were sent on again at 11:17 in their own threads (`t3_thread_send`), as items 20, 21 and 24 were at 09:35. At
   13:02 items 10, 34, 35 and 36 stopped at the limit ("resets 4:10pm"); 35, 34 and 10 were sent on at 13:16 to 13:20
   and ran, and 36's follow-up stayed queued so that three work at a time; it was sent on once 34 finished.
   At 15:45 items 39 and 40 and the security review stopped at the limit again ("resets 6:10pm"), before either item
   pushed anything. At 16:02 the review and item 40 were sent on in their own threads; item 39 waits for one of them
   to finish, as three heavy helpers at once reached the limit three times on 24 Nov. A
   helper that ends its turn while its own gate runs in the background is marked finished without a report: send it on
   to wait with `t3_background_wait`.
   On 25 Nov at 16:06 the owner moved the lead from T3 Code to a Claude Code session on this Mac ("continue this
   session"). Nothing runs in T3 Code now. The two helpers that were running there (items 61b and 62) had stopped
   with their commits made but not pushed and one uncommitted edit each; the lead finished and merged both (below).
   Helpers are now that Claude Code session's own subagents, each in a worktree the lead made beside T3's
   (`~/.t3/worktrees/manut-ai/cc-item<N>-<name>`), and they stop when that session ends: check each worktree for
   commits that were never pushed before starting anything again.
   The owner asked on 25 Nov, after the first release, for the smaller desktop items that need no decision (items 68 to
   71 in `docs/plan.md`), and reported that Buddy "doesn't response" in Practice mode, where it gave a sample answer
   (item 67). Two helpers run at a time, each on its own branch from `pilot/week-1`; review each, merge it after the
   full root gate, check its decisions are in its own `docs/decisions/<item>-<short-name>.md` (since item 128; before
   then the lead added them to `docs/decisions.md`) and mark both trackers in `docs/plan.md`:
   Late on 25 Nov the owner said the account had credits to spare for the next 22 hours and to use them, and set the
   session's goal: every feature highlighted on 25 Nov, then whatever needs nothing from the owner, and an app that
   feels premium and quiet, with motion on its states and details (the canvas's Motion board is the rule:
   `docs/motion.md`, items 85a to 85i, and the 21 findings of `docs/design-audit.md`). Since then up to seven helpers
   build at once. The gate, not the building, sets the pace, so from 26 Nov a helper runs only the tests it touched,
   the type check and the Rust suite if it changed Rust, and the lead gates each item once after merging it, stacking
   items that are ready together and gating the top of the stack (`gate.sh` takes a lock, and runs the Rust suite a
   second time when it fails).
   Merged on 26 Nov by 03:00: item 77b (workflows, off by default), 83 (artifact links, switched off), 85a (the motion
   foundation) and the security fixes 86 and 87. The review of the features merged on 25 Nov had nine findings, one
   high (the Merge ask could be made for someone else's pull request with the lane's branch name), four medium and
   four low, none in the published 0.1.1; each was confirmed with a failing test and fixed, and the commits say what
   was wrong. A build may be cut again when the owner asks. The reviewer's next places to look, not yet read: MCP
   approvals keyed to the developer's folder but applied to a lane's file, whether a preview starts a repository's
   script without a click, other names for the settings that skip an agent's asks, and whether an agent can write a
   file into `~/.manut/workflows` without an ask that says what that folder is.
   Also merged by 03:30 on 26 Nov: 78a (the encrypted channel, after a second reviewer's seven fixes), 78f part 1
   (reading Tailscale's state), 84 (skills shared by a link, switched off), 85b and 85c (motion in the chats, lists
   and pages), 85e (the brand's faces), 85g (an approval's card and Needs you), 85h (Settings as one column), and
   eight browser specs brought up to the motion rules.
   A SECOND SECURITY REVIEW, read on 26 Nov over those fixes and the night's merges, found eight more problems: one
   critical or high, three high, four medium. Unlike the first review's, several are in the published 0.1.1 (how Kit's
   dial reads a command, a repository's own agent settings taking effect in a lane with no question asked, and the
   Code page's own git reads in a repository with submodules). All eight are fixed and merged as items 88 to 92 by
   08:10 on 26 Nov, each with a failing test first; the merge commits say what was wrong. The fixes are not in any
   build: 0.1.1 is still the only release, and the owner decides what its page says and when 0.1.2 is cut. Item 89 has
   one cost a developer will notice: a lane's Claude Code no longer reads the project's own settings, hooks, MCP list
   or `CLAUDE.md` (the person's own all still load); item 93 hands the project's instructions back as plain text. What
   the fixes could not rule out is in each merge commit and in `docs/code-editor.md`; the one for the owner is that at
   "edits alone" an agent may edit a test file and then run the tests without asking.
   Also merged on 26 Nov: 78b, the Mac's side of reaching it from a phone, with Settings, Sharing and access, switched
   off.
   Also merged by 09:20 on 26 Nov: item 85i (the last sweep of the design audit), item 93 (a lane's agent reads the
   project's own instructions again, as text), and four browser specs repaired, one of them a real flaw (a member's
   face sat five pixels above its ring). With these the audit's findings are all acted on but the two that wait for a
   runtime field (the chat header's tabs and cost line, the side menu's budget pill).
   A THIRD SECURITY READ that morning, over the second round's fixes and the new work, found more: one critical and
   three high in how the dial reads a command (the reader must be right for every command, since reads and checks go
   without asking at every level), one high in skills installed from a link (off by default), and several medium. They
   are items 112 to 115, being fixed the same way. The reviewer found the rest of the second round's fixes sound. A
   question for the owner comes with item 112: whether only a short list of exact commands should go without asking,
   and everything else ask.
   On 26 Nov the owner pasted T3 Code's features and asked which are here and for a plan for the rest:
   `docs/t3code-parity.md` has each of the 71 (12 here, 1 built and off, 26 in part, 32 missing) and the plan's items
   94 to 111.
   By 10:20 on 26 Nov: items 94, 95 and 96 of the T3 Code list and items 112, 113 and 115 of the third security read
   are merged, with item 78c before them. The lead reviewed each before gating and changed most: item 95 had made
   waiting the default for a message typed to a team member mid-answer and now keeps each chat's own way until the
   person picks; item 96's setting said less than Suggest sends, and its report named a test that had not been
   written; item 113's check read an indented line under a one-line value differently from a forgiving YAML reader;
   item 112 let jq print the environment. Read a helper's branch, not its report.
   Item 114 merged at 10:25 on 26 Nov, so every finding of the third security read is fixed on the branch (items 112 to
   115). A FOURTH SECURITY READ, read-only, over the day's merges reported at 11:20: four high, seven medium and several
   low, each run where it could be. They are items 116 to 118, started at once. Four reads in a row found lines the
   command reader's lists missed, so item 116 changes its structure: only options named as harmless for a program go
   without asking. The reader also found most of the rest sound (the lexer, the path checks, skill settings, the phone's
   decisions, the title run's flags) and its write-ups say what it did not examine. Until 116 to 118 merge, the
   branch still has those gaps, and the published 0.1.1 has every gap since the first read.
   Item 107 (open in an editor) merged at 11:00. THE GATE DOES NOT RUN THE BROWSER SPECS: on 26 Nov five of them were
   red in CI for hours unseen, because `gate.sh` runs unit tests, the type check and Rust only, and CI's "all shards"
   job reads success when a shard failed. They are repaired (one was real: "Effort" left in English in three
   languages). After every push of merged code, read the shard jobs: `gh run view <id> --json jobs`, and
   `gh run view <id> --log-failed` for the errors. Helpers are now told to run every spec their change touches.
   Item 106 (use outside Manut AI, off by default) merged at 11:06; Codex's compressed sessions wait for a dependency
   the owner must allow (106b).
   Items 97 (context between threads) and 98 (a drawing in the chat, with no scripts) merged at 11:50. With them every
   item of the T3 Code list that needs no owner is built but 100 and 101.
   By 13:35 on 26 Nov every finding of the FOURTH security read is fixed and merged (items 116 to 118), along with
   items 97, 98 and 100 (its first three parts) of the T3 Code list. Four reads in a row found the command reader's
   lists missing lines, so item 116 changed checks to per-program allow-lists; everyday reads are still on deny-lists
   and are the next read's first target. The lead changed item 117 twice before merging it (a private key's lines in a
   command had become visible, and then a fake key block could hide a line that runs) and found and fixed two app
   races through CI's browser shards: the command palette's highlight jumping under a resting mouse, and a page opened
   during start-up being taken away. CI's browser shards must be read after every push (see above).
   A FIFTH security read reported at 14:10 on 26 Nov: two high (a push after a branch switch could go alone; a masked
   value on a card could still hide words that run) and several medium, fixed as items 120 and 121. On the owner's
   word the app is also going to the Mac App Store in GoSpark's listing (item 119), and the GitHub 0.1.2 waits for the
   Apple Developer ID secrets, to go out as a pre-release (owner, 26 Nov).
   On 26 Nov at 16:50 the owner had the README merged to main (#22) and then the pilot itself (#1, merge commit
   `374c49ee`). The repository deletes a pull request's head branch when it merges (`delete_branch_on_merge`), so
   merging #1 deleted `pilot/week-1`; the lead pushed it back at the same commit about ten minutes later. Before the
   next pilot-to-main merge, the owner protects `pilot/week-1` or turns that setting off, or the branch goes again.
   Merging also switched on Dependabot, whose pull requests target main.
   On the evening of 26 Nov the lead moved to a new Claude Code session. Item 129 merged (each Playwright worker has
   its own stand-in; three CI shards of four workers). Item 101 is split into 101a to 101e (rows in `docs/plan.md`);
   101a (Cursor and Antigravity as chats) and 101e (the first-launch offer to bring over Claude Code and Codex work)
   merged, then 131 (GoSpark's sounds, asked for by the owner that night; the owner should listen to them on a real
   Mac), then 101b (Grok as a chat; Muse Code needs the owner). Then 132 (GoSpark's effort card, asked for by the owner
   that night) 101d (Grok and pi accounts), 101c (the ACP registry) and 104 (a snapshot of any app; the owner's steps to try it
   are 11 to 18 in `docs/computer-use.md`). Then the design of 102
   (`docs/several-agents.md`; its eight open questions answered provisionally by the lead with the design's own
   recommendations, in `docs/decisions/102-several-agents.md`, for the owner) and 102d (its pure rules). Then 102a
   (ask several agents). Then 133 (motion-lists and resilience fixed; CI now four
   shards of three Playwright workers, since four on a 4-CPU runner made specs flaky). Then 102e (the helper blocks and the
   Start helpers card, which starts nothing yet). Then 134 (the join page's countdown test, which owns its clock now).
   Then 102f (a helper lane from a snapshot). At 04:00 on 27 Nov the first account reached its weekly limit (resets
   30 Nov 17:00) with 102b, 102k and 135 mid-work; the owner signed in another account and they were sent on in their
   own threads. Then 135, 102k (chats that reach other chats), 102g (landing, shell) and 102b (the job's side-by-side
   view). Then 102c (gathered answers) and 102h (running helper lanes:
   approving a round starts it; the owner should run one small round of two helpers). Next: 102i (landings in the
   chat), 102j (reports to the lead). On 27 Nov the owner merged pull request #33 into `main`, which deleted
   `pilot/week-1` on GitHub; it was made again from `main` (f64363e4). Then the design of 103 (other programs reach chats
   through an MCP server, `docs/mcp-threads.md`; four open questions for the owner) and 103a (the door, in the shell;
   off, and nothing on the page reaches it until 103b) merged. Then 103b (Settings, the list and the let-in card) merged. Then 103c (reads and messages) and 103d (a new lane) merged, so item 103 is built. Needs the owner from 103: try it with a
   real program (Settings, MCP and Skills, Other programs: turn it on, list a chat, paste the Claude Code line, then ask that
   Claude Code to list and read the chat). The owner answered its open questions on 27 Nov (not remembered across runs, not
   from a phone, ten chats, coding chats only, cards over every page); coding chats only is built. Then 125e (the dial's reader split by program family,
   moves only) merged; 78f-2a, 78f-2b, 78f-2c and 78f-2d (the Tailscale road: the door in the shell, its switch, the phone
   trying the tailnet first, and a pairing code that names the tailnet so the relay can stay off) merged. Needs the owner
   from 78f: try it with a tailnet, an iPhone and an Android phone. 102i, 102j and 102j-2 (landings, the reports to the lead, and a
   round open when the app closed coming back held with Land what they did and Report to Kit) merged, so item 102 is built but
   for 102l (the owner's). The owner chose on 27 Nov to leave iOS for now. Then a fix (the sign-in
   vault hands browser steps out in the order they were asked for) merged, and refactor pass 1
   (`docs/decisions/2026-11-27-refactor-pass-1.md`) merged; pass 2 (`docs/decisions/2026-11-27-refactor-pass-2.md`: the steer
   queue and terminals out of sessions.ts, one money rule, the approvals index cached, and `pnpm lint`) merged too. The owner
   merged pilot/week-1 into main (#49, then #48, both squashed); pilot/week-1 was made again from main. 99a (the person's own
   keys, and worktree choices for one project) and 136 (more contrast when the system asks, a hidden window draws nothing)
   merged. Then, on the owner's answers of 27 Nov: 106b (Codex's compressed sessions, ruzstd), 111a to 111d (the MIT licence,
   Linux and Windows releases, a nightly channel; no workflow has run yet), 99b (full themes and chat width), 78d (the push
   "Your Mac needs you"; the relay is on in dev only), 137 (the side menu slides, sizes and hides; Home's mode at the top
   left) and the designs of 108 (`docs/multi-machine.md`) and 102l (`docs/connected-chat.md`) merged; 102l-1 (Buddy's chat on
   the API, off, waiting on the owner's Anthropic key) merged, and 102l-2 (the desktop's side of it: Buddy's main chat and conversations on Connected, `runtime/http/chat.ts`)
   merged too; 102l-3 (the reach cards over those conversations, `jobs/buddyReach.ts`) merged as well, so item 102 is built but for
   102l-4, the owner's key. Dev was deployed
   again on 27 Nov with the chat route, which stays off there until the operator turns `buddyChat` on. The 38 unused names
   `pnpm lint` found outside tests are removed.
   After 102l-2: on Connected, Buddy's chat has no model menu and no "no model yet" line (the runtime's `models` capability is
   off there), and the answer's line says how long Buddy took (`turn.start`'s `since`). While the API works on an
   answer the chat shows Buddy's typing bubble with no turn (`answersOnSend`), so a refused message is still only a message not sent.
   That fix merged on 27 Nov (pull request 68), with `e2e/timings.json` refreshed from its green run. Two lead sessions had
   started in the same worktree that evening; one stood back, so one lead merges. At 98% disk the shared Rust cache's
   app-crate builds (30 GB) and incremental cache were cleared. Then 102l-5 (`feat/chat-lines-apart`) started as a helper in
   its own `cc-item…` worktree, beside a sixth security read over everything merged since the fifth (26 Nov, 14:10). 108b
   stays proposed: it waits for the owner's answers to item 108's nine questions (`docs/multi-machine.md`).
   Then the owner set the goal: every feature not done yet, macOS first, then iOS, and Paradev (`ParadevAI/Paradev`, MIT)
   as a resource for the code mode (`docs/decisions/2026-11-27-macos-then-ios.md`). So 108b started after all
   (`feat/machine-levels`, on the recommended answers), with item 138, a study of Paradev for the code mode
   (`docs/paradev-parity`), whose rows from 139 come next. iOS follows the macOS items, design first. The merge scripts
   now take the lead's worktree in `LEAD_WORKTREE` (the T3 folder they named is gone).
   The SIXTH SECURITY READ (findings only, over everything merged since the fifth, 26 Nov 13:34 to 27 Nov 22:19) found no
   critical, one high, three medium and seven low; its write-up was kept outside the repository and each fix's commit says
   what was wrong. The high: oh-my-pi lanes and chats ran every tool with no card (omp's own default is `yolo`), item 139.
   The rest are items 140 to 144. Found sound: item 103's door, the Tailscale road but two lows, the phone's push, and the
   landing of helper patches.
   Item 144 (the lead's tools) merged on 28 Nov. Early on 28 Nov the account reached its five-hour limit with
   five helpers mid-work (102l-5, 108b, 138, 139, 140; only 102l-5 had commits). It reset at 02:50, and 102l-5, 139 and
   138 were sent on in their own threads; 140 and 108b wait for a slot, as five heavy helpers at once reached the limit.
   102l-5 merged at 03:08 on 28 Nov (Manut AI's note and sent-on mark are fields of a chat message, never the owner's
   words), the first merge through the fixed `finish-item.sh`; 140 was sent on in its slot.
   138 merged at 03:25 (`docs/paradev-parity.md`: Paradev, MIT, checked feature by feature for the code mode, 117 features,
   rows 145 to 166, iOS design pass last). Then 148 (terminal fixes lifted from Paradev) and 150 (find in a chat) started.
   Needs the owner from 138: CodeMirror 6 for row 165's editor, and which iOS app (111e).
   140 merged at 03:32 (a former owner can no longer finish a stopped deletion on a shop they lost); 141 started.
   The account then reached its five-hour limit again with four helpers (139, 141, 148, 150); it reset at 07:50
   and 139, 150 and 148 were sent on. 139 merged at 08:16: oh-my-pi asks before every tool, pi and OmO run only In a
   terminal (row 139b: a project's own omp hooks and extensions still run in a lane).
   150 merged at 08:35 (find in a chat: Command+F across messages and folded steps).
   148 merged at 08:50 (terminal fixes lifted from Paradev: keys back after an agent dies, Command+click on path:line
   opens the editor at that line, Ghostty's copy rules); the owner can try the link with VS Code installed. 102l-6 and 146
   started. Lead's note: push marks right after a merge, never while another item waits to merge on CI, or it must merge
   the lead's branch and run CI once more.
   141 merged at 09:02 (signing secrets in environments, a nightly key of its own; the owner's steps are under Needs the owner).
   The account's limit then stopped 102l-6, 146 and 108b; it reset at 12:50 and they were sent on at 12:55. 108b merged at 13:40 (a
   Watch or Answer level for each paired phone, checked on the Mac). On the owner's word of 28 Nov the repository's commits
   are authored as KunanonJ (its no-reply address, in the clone's own git config); item 167, a study of Paradev's interaction
   and UX for the code mode, started (`docs/decisions/2026-11-28-paradev-ux.md`).
   146 merged at 13:55 (review in the pane beside a lane: side by side, one file at a time, scopes, notes on lines, ahead
   and behind); 139b (a project's own oh-my-pi extensions and hooks) and 143 (the chat API's two lows) started.
   102l-6 merged at 14:07 (on Connected, Remove a conversation asked first, and Show older); the question's wording is
   Claude's and the owner may change it.
   The limit then stopped 167, 139b and 143 (167 and 143 had pushed green work); it reset at 17:50. 167 merged at
   18:08 (`docs/paradev-ux.md`: Paradev's eight interface principles and rows 167a to 167k, no new dependency); 167a (lanes
   in the side menu) and 167d (keys where the actions are) started, and 139b was sent on.
   143 merged at 18:21 (the shop's name masked in Buddy's prompt; CHAT_LIMITER on /v1/chat/*; the deploy is the owner's).
   139b merged at 18:33: omp chats start with --no-extensions --no-lsp, the person's own extensions and hooks passed back;
   a folder with omp custom tools, project plugins or a PI_/OMP_ line in its .env refuses the chat (a .env PI_CONFIG_FILES had
   slipped past item 139's check). 167e (the lane's next step in its top bar) started.
   167a merged at 18:50 (lanes in the side menu in the code mode, previous and next lane on Option+Command+Up/Down); 167b
   (one mark a lane) started. The design canvas boards the 167 rows touch are updated by the lead once a few have merged.
   167d merged at 19:20 (keys shown where the actions are; Command+/ opens a sheet of every key); 167g (the empty Code
   page offers the next step) started.
   The account's limit then stopped 167b, 167g and 167i (started meanwhile: search in Settings); it reset at 22:50. 167e
   merged at 22:54 (the lane's next step in its top bar: one dark button, Put up for review then Merge, each opening item
   75's one ask), and the three were sent on.
   167b merged at 23:19 (one mark a lane, and not looked at). On the owner's word the lead also runs helpers on the
   owner's other plans, so work goes on while the Claude limit is spent (`docs/decisions/2026-11-28-more-helpers.md`):
   Codex (`gpt-6.1-sol`) on 167k and 167f, and Antigravity (`gemini-4-hydrogen-xhigh`) on 154, each sandboxed in its own
   worktree, committing only; the lead pushes, waits for CI and merges as for any item.
   A SEVENTH SECURITY READ, by Codex in its read-only sandbox over today's merges (7184f913 to dacb6dfe), found two high,
   three medium and one low: items 169 to 173. Found sound: item 148's path checks and editor launch, item 139/139b's omp
   start, the phone's recheck after a passkey, the lane's git reads, item 167e's flow, the chat's note and title handling.
   Antigravity's Starter Quota ran out on its first item (resets in about five days); its item, 154, went to Codex.
   MERGE TRAIN 1 merged at 00:15 on 29 Nov: 174 (Gortex's read tools allowed, `docs/gortex.md`), 167g (the empty Code page
   offers the next step), 171 (a phone's level never widens after a newer narrowing), 167f (the lane pane and the terminal
   panel by keys) and 167k (back and forward on Command+[ and Command+]), merged one after another on one branch and checked
   by one CI run instead of one more run per item (the routine is in the lead-merge skill, section 2). The lead fixed 167f's
   and 167k's red runs (their key names written in zh, ja and ko; Command+] now goes forward). 167i (search in Settings) is
   green and merges next; 154 (CPU and memory in What keeps running, by Codex) and 173 (the merge scripts refuse a lead on
   main or a detached head) are committed and wait for their runs. Started: 172 (conversation removal through approval-core,
   Opus), and 167h and 161 on Codex, one on each of the owner's two ChatGPT accounts; 169 and 170 are still being fixed.
   MERGE TRAIN 2 merged at 06:40 on 29 Nov: 173, 167i (search in Settings) and 154 (CPU and memory, by Codex), one CI run
   with both Rust jobs green (CI finished by 00:35). The Claude limit stopped 169, 170, 172 and the lead from about 00:30;
   it reset at 03:50. From 29 Nov the owner
   wants Opus for thinking and review only, and execution on Codex (ChatGPT, two accounts) and Gemini (Antigravity, out of
   quota until about 3 Dec); `docs/decisions/2026-11-29-execution-off-claude.md`.
   Train 3 (169, 167h, 161) failed CI on two tests Codex wrote blind; 169 merged alone as train 3b at 07:05, and 167h and 161
   were fixed on their branches. The owner then left their open calls to the lead's recommendation
   (`docs/decisions/2026-11-29-owner-delegated-calls.md`): CodeMirror 6 for 165, 141c's row, Gortex not tracked, no
   Antigravity upgrade; merging to main stays the owner's, best once 170 and 172 land. Row 175 (removals outside
   approval-core, from 172's survey) added. Building on Codex: 167c, 155, 141c and 175; the canvas boards for the merged 167
   rows on a Sonnet helper.
   TRAIN 4 merged at 07:24 on 29 Nov: 172 (a conversation's removal takes an approval naming it), 167h (Viewed marks and
   more in the pane's review), 161 (several issues into lanes at once) and 170 (pi and OmO start nowhere). With 169, 171
   and 173 already in, every fix of the seventh security read is now on pilot/week-1: the point the lead named for the owner
   to merge it into main. Waiting for train 5: 141c, 167c, 155 and 175 (whose restored test found tenantDelete never pruned
   company task lists itself). Building on Codex: 164, 149, 167j and 142.
   Train 5 failed (155's spec, a preview safety spec 155 changed, three API tests on the wipe report's shape); 155 went back,
   and TRAIN 5b merged at 07:54: 175, 141c and 167c. The canvas boards for the merged 167 rows were updated (a Sonnet helper,
   backed up first). The second ChatGPT account (work) ran out of Codex credits mid-run on 147 and 145 (both saved as WIP
   commits; finishing on the first account); adding credits is the owner's call. Waiting for train 6: 167j, 142, 164, 149, 155.
   Then the first ChatGPT account ran out too; the owner chose to finish the half-built items on one Claude Sonnet helper at a
   time (147, then 145, then 157), new items waiting for credits. TRAIN 6b merged at 08:41: 142, 164, 149 and 155, after
   the lead fixed CI's findings on the train (167j left out, since fixed); 167j waits for train 7.
   Then merged alone, each green on its own push holding pilot/week-1: 147 (lanes from a branch or a pull request) and 145
   (a project's setup, teardown and run commands, asked first), both finished by Sonnet helpers from Codex's half-built
   work; 167j (the Code page's first visit); 157 (fork a lane), whose Sonnet helper also made the shell force Ask on every
   fork. The iOS design pass is in docs/ios-design.md (the owner chooses in 111e). The Claude limit stopped work again
   from about 10:30 to 11:30. Both ChatGPT accounts are still out of credits; new building waits for them (the owner's
   choice), and the lead keeps to reviews, merges and design.
   The next Codex briefs are written, with the lead's design calls, in /tmp/lead-cc/codex/ on this Mac: 176 (one module for
   removal approvals), 162 (a board of lanes), 165 (the file editor, CodeMirror 6) and 151 (a pull request's review, read only);
   start each with start-item.sh and /tmp/lead-cc/codex-run.sh once a ChatGPT account has credits.
   The owner then said the credits had reset: TRAIN 7 (176, 162) and TRAIN 8 (151, 160, 108a, 108c) merged, with the lead's
   fixes on each train for what CI found. Both accounts then ran out again within hours, and the Mac's disk filled (the
   shared Rust cache had reached 49 GB; deleted on the owner's word). Waiting for train 9: 158, 152, 165 (committed). On
   Sonnet, two at a time (the owner's choice while Codex has no credits): 159 and 156 from Codex's saved work; then 108d
   (saved work) and the 153 design draft.
   Since then trains 9 and 10, 108d, 153's design and 168 merged. At 18:20 on 29 Nov a new lead session found 108e's Sonnet
   helper stopped with its desktop screens half written: saved as a WIP commit with pilot/week-1 merged in, and finished by
   Codex (first account). Also on Codex: 163's design draft (second account). 153a's spike cannot run in Codex's sandbox
   (LaunchServices refuses to open the scratch app, `kLSNoExecutableErr`, and `ps` is denied), so it runs on one Sonnet
   helper. Merged: the approval rules' exhaustive check (pull request #70), which also stores a `null` detail as none.
   At 19:10 108e merged (CI 46259079061). 163's design is accepted by the lead (one owner, built on the six recommended
   answers, off); 163a (terminal transfer proof) is built; both go in train 11. Building: 163b (Codex), 108h next, and
   153a's spike on a Sonnet helper, resumed after the session restarted.
   TRAIN 11 merged at 19:55: 163 (the second window's design, accepted), 163a and 163b (CI 46260984084, its macOS Rust
   job green on a rerun: `lane_scripts`' removal test allowed two seconds, fixed on `fix/lane-scripts-budget`). 153a's spike
   ran (Sonnet): the daemon child survives the app's end, a bundle swap and a relaunch, and the next ad hoc build cannot
   read the keychain item; the note is in `docs/terminal-daemon.md` once merged. Codex's first ChatGPT account is out of
   credits (the owner's call); 108h was finished on the second. Next: train 12 (108h, the test fix, 153a's note).
   TRAIN 12 merged at 20:35: 108h (its buttons made 44px after the phone pass caught Update all at 34px), 153a's spike
   note, 163c (the shell's window registry and caller guard) and the lane-scripts test fix (CI 46265998288). Next: 163d
   and the rest of 108 (108f's web terminal needs the owner's yes to `@xterm/xterm` in apps/web).
   At 20:30 both ChatGPT accounts were out of Codex credits (adding credits is the owner's call). 163d and 108f stopped
   part way, saved as WIP commits, and are being finished by two Sonnet helpers, as the owner chose for this case on
   29 Nov; new items wait for credits.
   At about 22:05 the owner said "move from codex to here": building moved to Claude (Sonnet) helpers from the lead's
   session, at most three (`docs/decisions/2026-11-29-execution-off-claude.md`). 108f merged at 22:55 (CI 46279401135, then
   a docs-only re-merge). Building: 163d (finishing) and 108i (moving a project).
   163d merged at 23:12 (CI 46281372396). Every Playwright spec whose stubbed shell answers `invoke` must now answer
   `windows_bootstrap` too, or the page does not start. Building: 108i. Next: 163e (an ask's one window and single-flight
   settlement), when a helper slot frees.
   The Claude limit stopped both helpers late on 29 Nov until 02:50; they were resumed at 06:46. 163e merged at 07:51 on
   30 Nov (CI 46329844533). Building: 108i. Next: 163f (the second window itself), then 163g and 163h.
   108i merged on 30 Nov (moving a project; CI on its re-merged head). Building: 163f. Left of 108: 108g (pictures of a
   machine's preview; a Screen Recording question for the owner) and 108j (the local road, the owner's).
   On 30 Nov the owner answered: 153 all recommended, yes to 108j, yes to xterm in apps/web (108k), and the Codex
   credits had reset, so building went back to Codex at 08:30 (`docs/decisions/2026-11-30-owner-answers.md`).
   The dev relay is on with its push key pair as dev secrets, deployed to dev 27 Nov; the owner's try on an iPhone is left.
   Two Rust tests that raced under load (the MCP relay's round trip, the Grok account check) now wait for their answers, and
   the 16 hook-dependency warnings `pnpm lint` found are settled. Fonts stay 99, the owner's. From 27 Nov the owner asked for English first: new words are English, copied into ja, ko and zh. Needs the owner from 101b: Grok signed in and `permission_mode = "ask"`
   under `[ui]` in `~/.grok/config.toml` (it says always-approve, so Grok chats are refused), and Muse Code's CLI. From 101e: all 325 Codex sessions on the owner's Mac are compressed, so
   only Claude Code's conversations are offered until 106b. Needs the owner from 101a: Cursor's Approval mode set to Allowlist (it is Run Everything, so Cursor
   chats are refused), and a Cursor plan with messages left to record a real tool call. GitHub reported 7 Dependabot alerts on `main` (2 critical) at that push, for the owner to look at.
   The canvas sources moved to `~/Developer/manut-ai-artifacts` (the owner is deleting the GoSpark folders; the
   GoSpark repository stays on GitHub, so a helper that needs its code clones it read-only into `mktemp -d`).
   Running at 14:15: items 100b, 119, 120 and 121, each a subagent in its own `cc-item…` worktree.
   By 15:35 on 26 Nov items 100b, 119 (the App Store edition), 120 (the fifth read's dial fixes) and 123 (the App
   Privacy draft) are merged. Item 121 (what an ask shows) is reviewed and in its gate; 122 (icon-led menus and
   provider logos) and 124 (deleting an account inside the app, Guideline 5.1.1(v)) are running. The App Store
   upload waits for the owner's privacy and support links, the owner's answers to the App Privacy draft's open
   questions, and item 124's API in production (the owner's deploy). Joining 120 with 100b, the lead held 100b's
   GitLab test to 120's own-branch rule.
   Next, needing no owner: a fifth security read over items 116 to 118 and the new surfaces of 97, 98 and 100; item
   100b (other hosts, a new project with an ask, project icons); item 101 (more agents, first-launch import); items
   102 to 105. Needing the owner: 106b (a zstd dependency to read Codex's compressed sessions), 99 and 111 (themes,
   platforms), 78f part 2 (a tailnet and phones), and a dev redeploy for the API routes of items 83, 84 and 78b. The
   briefs the helpers were given are not kept in the repository; each item's row in `docs/plan.md` says what it is.
   On 26 Nov at 08:20 the Mac's disk was full (159 MB free) and a helper stopped: the shared Rust build cache had
   grown to 57 GB, because each worktree's build of the app's own crate is kept. The lead removed that crate's builds
   and the incremental cache (third-party crates' builds stay, so a rebuild is minutes); if the disk fills again,
   remove `debug/build/manut` and `debug/incremental` under `~/Library/Caches/manut-ai-cargo-target` while no cargo
   runs.
   The account reached its five-hour limit a second time at 03:48 on 26 Nov, with seven helpers mid-work, and reset at
   07:50; each was sent on in its own thread with its work intact, as after the first.
   At 23:55 on 25 Nov the account reached its five-hour limit and six helpers stopped mid-work; the limit reset at
   02:50 and each was sent on in its own thread, with its uncommitted work intact. From about 22:50 the Mac had also
   been sleeping fifteen minutes in every seventeen once the owner was away, which timed tests out and failed two
   gates; the lead holds it awake with `caffeinate -i -s` for ten hours from 23:26 (it changes no setting and ends by
   itself; `killall caffeinate` ends it sooner). If gates time out by about 925 seconds again, read `pmset -g log` for
   sleeps first.
   Three more gates failed that night on tests that were not wrong: the Rust tests' scratch keychain locked itself
   while the screen was locked, and two long tests passed their five seconds. All three causes are fixed, and the gate
   now runs every package to the end and each failed file once more by itself; it caught one real regression that way,
   in the stack of 85g. Each API test run also prints one uncaught `rows.filter is not a function` from
   `shops-store.ts` while every test passes: not yet read.
   Next, as each finishes: item 80 (the chat box: model, effort, approval, add context, after 67), 72 (MCP and Skills
   everywhere), 81 (voice), 82 (computer use, lifted from Orca), 73 (worktree settings), then 71, 74, 75, 69, 76, 77, and 83 and 84
   (artifacts and skills shared by a link, from two more of Orca's pages: built switched off, as they need a sign-in, an
   address of their own and the owner's words of use). Items 80 and 81 are from four more
   screenshots the owner sent that day, of another app's chat box. On 25 Nov the owner sent five screenshots of T3 Code's settings (Providers, Worktrees, Source control and
   issues, Labs, Sharing and access) with "support these features as well", and asked that the person's own MCP
   servers and Skills work seamlessly. A survey of the desktop that day is what items 72 to 79 in `docs/plan.md` are
   built from: MCP and Skills already load for Claude Code and Codex in lanes and terminals (their own home, nothing
   stripped), most settings are partly built, and reaching the app from another device (item 78) has nothing in the
   desktop and waits for the owner (a sign-in on, the relay's cost). T3 Code is MIT licensed, so helpers may lift from
   `pingdotgg/t3code` with a credit.
   The owner also asked for the worktrees and branches to be cleaned up (25 Nov): 85 merged, clean worktrees and their
   local branches were removed, and 84 merged remote branches (`feat/`, `fix/`, `test/`, `ci/`). Kept: the night build's
   `cloud/*` branches, which it reads to know which tasks are done; `feat/owner-line-cards`, which is not merged; and
   six worktrees with uncommitted or unmerged work (`test/fix-desktop-e2e-navigation`, `e2e-resume`,
   `feat/desktop-customize-brain`, `owner-line-resume`, `job-flow-resume` and one with a detached head).
   A helper's run can also fail when the API sends nothing for 10 minutes; that is not a usage limit and nothing sends
   it on. Item 50 failed so at 00:39 on 25 Nov, after its page, tests and visual check: its last commit was local only.
   Push such a commit from the helper's worktree, review it and finish what is left as the lead.
   A Stop on the lead's thread also stops its helpers, and nothing resumes them: on 25 Nov items 53 and 55 were sent on
   in their own threads (`t3_thread_send`), which keeps their context, after checking each worktree for unpushed work.
   On 25 Nov item 51's run failed with "Your organization has disabled Claude subscription access for Claude Code":
   it did not last, since a new helper started at 09:50 runs. Nothing resumes such a run; item 51's commits were all made, so the
   lead pushed its branch from its worktree. If it happens again, build as the lead and don't switch providers unasked.
   Merged at the same time: the night build's `dev-url` (PR #19) and `preview-command` (PR #20), with the lead's fix
   that also refuses a script whose `pre` or `post` script publishes.
   The security review of 24 Nov (findings only) found no critical issue, two high and three medium ones that need
   `EMAIL_SIGN_IN` or `SELF_SERVE_SHOPS` on, and three low ones; its proofs are in the review thread's report, and
   `docs/turning-on.md` says to keep both switches off until items 41 and 42 merge.
   Merged: 69 (at a shop the person only helps at, every page that is the owner's says so by name and asks the API
   nothing; a helper's session makes five kinds of request and no other; tests and browser specs only, as no sign-in
   is on), 75 (Settings, Source control; a lane put up for review and its pull request merged, each one ask that shows
   exactly what is sent and runs once, through a ledger in the shell whose runner takes a proof only the settle step
   makes; a pull that only fast-forwards a clean default branch; agent credit lines taken out of a merge's message
   on request; never yet run against a real remote), 77a (Command-K opens a palette: where to go, what to do from a short list of actions the app already offers,
   and the chats History's search finds; it has no power of its own, and a test holds it to that), 71 (the lane pane's
   Diff read from the lane's own folder through git, read only and capped, so it is there
   after a restart and shows a subagent's and a hand's edits; planned by the lead and built by Sonnet in a quarter of
   an hour, the first item under the owner's split of thinking and carrying out), 74 (Settings, Providers in every
   mode: each agent with a switch the shell enforces, a name, its program's
   path, its home, extra arguments that go last and are refused by name when they would skip an ask, and variables
   whose values are never shown again; Cursor and Antigravity added as ACP agents, never yet sent a message), 82
   (computer use for Claude Code chats: Settings, Computer reads the two macOS permissions without prompting;
   looking at an app is asked once for a chat, and every click, typed text, key and menu choice is a card of its own
   that runs once; Manut AI's own windows, System Settings, password places and a locked screen are refused; lifted from
   Orca; never run against a real window, `docs/computer-use.md` has the owner's steps), 76 (a row's menu pins, snoozes, marks done for now and archives a chat or lane, with an ask always bringing a
   row back; a lane's pull request on its row from what Tasks already read; and Claude Code's predicted next message
   in an empty box, off by default, not yet seen from a real multi-turn chat), 81 (a microphone and a voice mode in
   the chat box, with Apple's Speech framework from the shell and the Mac's
   own voices: English on the Mac, Thai through Apple after a yes, nothing recorded, an ask never answered by voice;
   `docs/voice.md` has the steps only a person with a microphone can check, and nobody has done them yet), 72 (the
   person's own MCP servers and Skills wherever an agent runs: a lane's untracked agent settings copied
   in and kept out of commits, an added account's home linked to the person's configuration and never their sign-in,
   ACP agents handed the project's approved `.mcp.json` servers, and Settings, MCP and Skills, names only; a helper's
   `CARGO_TARGET_DIR` with an unexpanded `~` once put a 3.3 GB build cache inside its worktree and a commit, rewritten
   before it was pushed, so write that path with `$HOME`), 80 (one chat box for Buddy and Kit, `apps/desktop/src/chat/box/`: a + for context, the model with its
   effort, the approval level; the shell checks each choice sent to Buddy against a fixed list, and Buddy's approval
   is Ask or Plan only), 73 (Settings, Worktrees: where a lane's folder is made, starting from the remote's latest commit, the
   branch's prefix, and clean-up for a deleted chat and a merged pull request that never forces and keeps any folder
   with work of its own; after merging a branch that adds a dependency, run `pnpm install --frozen-lockfile` in the
   other worktrees before their gate, or every desktop test fails on the missing package), 67 (Buddy answers through
   the person's own Claude Code, in Practice too: started in the lanes' chat mode with
   `--permission-mode default` named on the command line, in the empty folder `~/.manut/buddy/chat`, with Buddy's
   instructions appended to Claude Code's own, so the person's MCP servers, Skills and settings load and anything that
   acts asks first as Buddy's card; with no agent or no sign-in Buddy says so; only Claude Code, since Codex still runs
   commands it counts as safe unasked; the helper had compiled but not run the Rust tests, and the lead found two that
   pinned the old ask for an MCP tool, so run `cargo test --locked` on any branch that touches Rust), 68 (a New lane
   link in the Lanes band that opens the + menu on Chat with Kit, and "Not signed in" on the
   row of an agent the app has read as signed out: Claude Code, Codex and Grok), 70 (a schedule's time zone named beside a routine's time and next run whenever it is not this computer's,
   judged by the clock through a year and not by the zone's name; `apps/desktop/src/lib/zone.ts`), 66 (Kit as a chat from the + menu, beside the terminal: under the folder chip the menu has Chat with Kit,
   each installed agent that runs as the app's chat, then In a terminal as before; a pick opens the agent's New session
   chat, whose first message starts a lane the Lanes band lists; the first focus stays on a terminal row, so Command-N
   then Enter still starts a terminal; checked by unit tests and in a browser against the stand-in agent, and a real
   Claude Code or Codex lane started from the menu in the built app has not been seen yet), 63 (the desktop's release
   builds and the updater: `.github/workflows/release-desktop.yml` runs only by hand
   or on a `desktop-vX.Y.Z` tag, builds the Mac app for both chips one after the other into a draft release only the
   owner publishes, signed and notarized once the five Apple secrets are added and unsigned with a plain warning
   until then, keeps the Windows installer as a workflow artifact, and the app's updater is on with Manut AI's own key
   pinned and asks GitHub's latest release, which skips drafts; `docs/releasing.md`. The workflow has never run: it
   cannot be started by hand until its file is on `main`, and a `desktop-v` tag would make a public tag, so its first
   run is the owner's to start), 61 with 61b (a shop's live feed, switched off: a hibernating WebSocket per shop session that says only
   that something changed, opened with a one-use ticket of 30 seconds that the session mints in `Authorization`,
   so no session reaches a header Cloudflare's logs keep; the helper's last uncommitted edit was a probe that took
   out the mint's refusal of a body with fields, a test fails with it out, and the lead put the line back), 62
   (the Runs layout made faster without changing an answer: the lead ran every exported function of `boxView.ts`
   beside the file from before the speed-up, on every call the tests make and on 750 layouts of 150 fresh seeded
   runs, 13,254 calls in all, and every pair of answers was equal; the file takes 19 seconds here, from about 50),
   60 (the offline cache sealed at rest: AES-256-GCM in the webview's Web Crypto, a fresh nonce each write
   and the version, origin and tenant bound in, under a key made from SecRandomCopyBytes and held only in the macOS
   keychain; version 6, a version-5 file deleted unread; the key deleted whenever the kept read is forgotten; no copy
   kept where there is no keychain; both usage-limit stops resumed by themselves at 13:50; desktop only, Rust changed),
   59 (making a routine from the console: a form whose every field `@manut/routine-rules` checks, every fault
   beside its field, asked first with the routine in the API's words and its next run, then exactly the route's body;
   asks first locked on for a reply, a send, a payment or a deletion; practice world v14; pages Worker redeployed),
   58 (the preview drawn in the pane: a sandboxed frame, `allow-scripts allow-same-origin allow-forms`, of the
   lane's own running preview at a localhost address; `frame-src` widened to localhost only; a navigation hook keeps
   the app's window to its own pages and this computer's addresses; a framed page was shown to reach no command or
   plugin in a scratch Tauri program on this Mac and in a Rust test through Tauri's own check; `[::1]` and Windows
   keep Open in browser only; macOS 11 itself and the real app binary not run; desktop only, Rust changed),
   57 (the console's Routines page: a shop's routines, whose job, when, the next run or why none, the last run,
   and its team, with pause, resume, remove and Pause everyone each asked first in its row; no making of routines yet;
   practice world v13; only the pages Worker is redeployed),
   53 (the preview itself, first slice: Start in a lane's Preview view runs the command `preview-command`
   chooses, as arguments, in the lane's own folder only, refused with `changed` if `package.json` moved since; the
   environment starts empty, takes what a dev server needs and sets each secret to its sample; `dev-url` finds the
   address, Open hands only a loopback address to the system browser, Stop ends the process group, and the app
   quitting, a reload or the lane closing stops it too; macOS and Linux only; Rust changed, desktop only, no deploy),
   55 (how a request that left was decided: when an ask leaves the connected desktop's open approvals with no
   answer from this app, one `state=recent` read for its shop, with that shop's own session, closes the card as approved
   or declined by whom, withdrawn, ended or timed out, or as before when it cannot say; at most 4 seconds; desktop only),
   56 (the outpost sets switches and check boxes a page draws itself, `role="switch"` or `role="checkbox"`
   with `aria-checked`, as it sets a check box, and refuses one half on, disabled or read-only; local pages in WebKit
   and Chromium only; the Rust tests run in CI, as `step.rs` changed only inside its `FIELDS` script),
   54 (the retention prune clears the approval lookup's entries of the requests it removes: the task notes
   the ids before it deletes them, reports them gone through the lookup's own report, and keeps what did not land
   for its next prune, the prune answering `prune_incomplete` with `approval-lookup` meanwhile; the API changed, so
   the next dev deploy carries it),
   51 (the pane beside a lane: Diff lists each file the session changed, from the chat's own steps, so a
   rewound turn's files leave it; Preview says the app has no preview yet and shows the Sample rows; Tests shows the
   last run's result, when, and its command with any key masked before it is cut, never its output; mocha, Playwright
   Test and `unittest` are read with the same pass rule, a flaky Playwright test counting as passed as its exit status
   does; desktop only, so nothing to deploy),
   52 (Show older on the connected desktop: History and the activity log say when a shop has more than its
   newest 50 tasks and read 25 more at a time from the list's cursor, with the shop's own session; the older pages live
   in memory only and the offline cache stays at version 5; the minute's read carries the tasks it pushes out into them,
   and lets them go only when 50 or more tasks were made between two reads; desktop only, so nothing to deploy),
   49 (the outpost on real-world forms: on macOS a hook of the outpost's own in front of wry's navigation
   delegate tells a frame from the page, so a refused frame fails no read and stops a write before its press with
   `navigation_refused`, nothing sent; fields in open shadow roots, check boxes, radio buttons and editors; every field
   read back before the press; a settings page that keeps its form read back after a fresh load; a sign-in over two
   pages, the password typed only on a page of the sign-in's own origins that asks for it, and `sign_in_interrupted`
   when a site asks for more; local pages only, and the owner's trial checklist is in `docs/browser-control.md`),
   50 (the console's Connections page: a shop's sign-ins and outposts from the admin vault routes, each list
   with its own failure; remove a sign-in, change who may use it, remove an outpost and give it a new credential, each
   asked first in its row; the credential shown once and held only in the page's state; no password typed in the
   console; practice world version 12; no API change, so only the pages Worker is redeployed),
   48 (a per-shop approval lookup in the TenantObject, written by the task object before a request opens,
   so `GET /v1/approvals` reads only the tasks it names and deciding finds its task in one read; approval-core's
   records stay the only truth; old shops build the lookup 25 tasks per read, walking every task until it is done;
   deploy dev plainly, never as a gradual rollout, so no old task object opens a request without an entry),
   47 (each coding lane in a git worktree of its own under `~/.manut/lanes`, on a branch made from the
   developer's, so lanes work at once and the developer's folder never moves; a folder goes only when its record, its
   path and git's own list agree it is the app's, never pruned, and forced only after the person's yes to what goes;
   Kit no longer sees the developer's uncommitted changes, and the chat says how many stayed behind), 46 (the owner's memory and routines on the connected desktop: remember, confirm, correct and forget a
   fact, make and remove a team routine, each change bound to the shop its list was read for; it also fixed the
   Connected Playwright stubs item 44 had left serving only the export, which failed nine `google-sheets` specs and one
   `make-shop` spec in CI on `d74eaf1`. The root gate runs no Playwright: when a merge changes what Connected reads, run
   the Connected specs that stub the API before pushing), 44 (`GET /v1/tasks`, the session's own tasks newest first, 25 a page with a stable cursor, each task
   answering for itself in its own object; an owner's shop session also reads `/v1/schedules` and
   `/v1/inbound/attention`; the connected desktop reads the newest 50 tasks instead of the export, with cache version
   5, and a screens test pinned from the export-based code), 43 (the model gateway's sweep and alerts: the shop's TenantObject now has an alarm, a list of jobs, which
   charges a reservation nothing settled a minute after it expires; each month notes 80% and 100% of its cap once, from
   charged spend only, with `model.cap_near` and `model.cap_reached` in the audit log; the console's Model spend page lists
   the shops near or at their caps from rows kept in AuthObject beside the registry, `GET /v1/admin/model/alerts`), 45 (the owner removes a sign-in, and changes its account or addresses, from the app: `POST /v1/vault/sign-ins/remove`
   and `/change` through the vault's own operations; a change that could send a saved password somewhere new needs it typed
   again in the same change, and only taking addresses away may keep it; the operator's `POST /v1/admin/vault/sign-ins/members`
   through the owner's vault operation), 39 (Bring it back after a rewind: `turn_files.rs` keeps the files from just before a rewind the agent agreed
   to until the next turn starts, puts them back with no file changed by hand since overwritten unless the person
   unticks it, and never through a link; the chat is not brought back, since neither agent has a message for it; the
   main-moved note reads each lane's own base and shows on its row), 42 (the review's sessions and self-serve: 20 self-serve shops a Bangkok day, a self-serve shop's team waiting
   until an operator counts it in, a per-tenant session index and a swept auth object, paged shop scans, a limit on
   `DELETE /v1/tenant/data`, the web app's shop cookies needing the sign-in, ten sessions a helper and a limit on opening
   them, and a strict script policy on every page; `SHOP_SESSION_LIMITER` took 2026112349 to 52), 41 (the review's front door: limits per IPv4 address or IPv6 /64, JSON-only POSTs, code emails capped per
   source (20 a day) and in all (300), an address's own limit per source, `email:` sessions refused on the lifted routes
   and the shop routes answering a non-shop 404, test keys only on a `.test` origin, the deploy check reading every
   block; Apple sessions still reach the lifted routes and must not when Apple sign-in is turned on), 40 (the owner adds a sign-in and changes who may use it, from the app: `POST /v1/vault/sign-ins` and
   `/members`, through the vault's own operations), 37 (Google Sheets on the desktop: Customize › Connections' row, the append shown whole before Approve, a
   month already sent asked again only with words that say so, and a shop's deletion revoking its Google token first),
   38 (a shop make is journalled first and the same request finishes the same shop, nothing is listed until
   whole, and a self-serve slot is never lost; `docs/pilot-api.md`, "A make that stops part way"), 17 (the owner's web app at `/app/`: `__Host-` HttpOnly SameSite=Strict cookies read only by five routes
   under `/v1/web/`, which need `x-manut-web` and this origin; a service worker that caches the shell only, never `/v1`;
   `docs/web-app.md`), 36 (self-serve onboarding, built and off: `POST /v1/shops/new`, three shops an account, `sign_ups_closed`
   until `SELF_SERVE_SHOPS` is on, left out of the pilot gate unless an operator counts it in), 35 (the owner's pages on phones: Playwright in `apps/web/e2e` on four phones, run in CI as "Web on phones";
   it found and fixed a 34px button and a long name that widened the page; the join page's states are added by item
   17), 10 (the join page at `/join/{token}`, with the web's sign-in by email code kept in the page's memory
   only, `no-referrer` and `no-store`, and no request to another origin), 34 (Google Sheets for Ton's books, built and off: the owner's Google sign-in with `drive.file` only, the
   append asked as an owner-only command and sent once; the broker now sends an operation only through a connection of
   its own provider; turning it on is in `docs/connectors.md` 4b), 33 (the desktop's sign-in by email code in Settings › Developer, kept and refreshed as Apple's is), 32
   (Settings › People for the owner: helpers, invite links to copy, Cancel, Remove, cover dates; the
   new-device notification opens it), 31 (sign-in by a code sent by email, built and off: both routes answer `email_not_configured` until
   `EMAIL_SIGN_IN` is on, a sender is bound and `APPROVAL_LINK_SECRET` is set; the dev deploy check now refuses any `TEST_`
   var), 26 (rewinding a turn, files and chat together: `turn_files.rs` keeps each turn's files as git trees under
   `refs/manut/snapshots` or an owner-only copy, and never writes through a link; a lane now says when the files went
   back), 28 (what keeps running, with its age, its ports and Stop; `running.rs` reads only the process trees under
   the app's own sessions, and Stop checks each process again by its start time before each signal), 29 (a preview with sample values, and main moving while Kit worked, with Let Kit merge and Show me both;
   the shell's `git_moved.rs` only reads), 27 (Kit's lanes on their own branches, with Checked, Tests failed and
   Reverted; `lane.rs` makes a lane's branch with `git checkout -b`), items 2 and 3 (routines running, shop templates), 5 (the desktop answering approvals), 6 (macOS
   notifications on `notify-rules`), 7 (several shops, the API side) and its console owner link and session end, the
   desktop's switcher with one Needs you across the shops (several shops, slice 2), 13 (an owner's shop session on
   the shop's memory, consent and export, and managing helpers; slice 4), 8a
   (the outpost's step channel), 23 (re-sealing the vault after a key rotation, `POST /v1/admin/vault/reseal`, and a
   worker's list of its sign-ins), 16 (a shop whose deletion stopped stays listed and can be finished), 8b (the outpost in the desktop shell; its Rust tests run in CI, and a shared target
   folder for local Rust builds is `~/Library/Caches/manut-ai-cargo-target`), browser control's slice 2 (a write asked for first, and the begin gate's race fixed),
   9 (desktop leftovers), 19 (this Mac's outpost registered and run for the shop the switcher shows, and shown once
   on Connections), 20 (the connected desktop shows a shop the person owns whole, and pauses routines and
   everyone), 24 (the console's words for every audit action, held by a test that reads `audit-log.ts`),
   25 (each coding ask carries the agent's own tool, command and paths; Kit reads those, and a word the shell would
   expand asks), 21 (Customize › Connections for the owner: sign-ins with Change, outposts with Rename and
   Remove), 18 (the code editor's states for developers: Kit's dial, command asks, reads outside the
   project blocked, keys in changes; `docs/code-editor.md`), 12 (a browser write shown word for word, then submitted by the outpost), 15 (a helper's new
   device as an alert), 11 (the Playwright follow-up, #17: every spec runs, in six
   CI shards), 14 (the owner's link page naming the helper who decided), the Playwright revival (#15) and
   `notify-rules` (#16).
2. The night build's queue is empty: `env-example` (`9fa8151`), `dev-url` (PR #19) and `preview-command` (PR #20) were
   merged on 25 Nov, all three for the code editor's preview itself (item 53), which is the first to import them. Add pure
   packages to `docs/plan.md` as the phases need them; a run that finds the queue empty stops and says so.
3. Next, from the December list in `docs/plan.md`, as slots free (two heavy helpers at a time on this Mac; three or four
   at once swapped hard and reached the usage limit on 24 and 25 Nov):
   - the desktop's first release, which is Practice mode and the code editor on the Mac (the owner, 25 Nov; the
     owner's Apple Developer account is the business's, an organization; sign-in and a model key are not needed for
     now), has everything built that it waited for: item 66 (Kit as a chat from the + menu, beside the terminal, the
     owner's choice) and item 63 (the release builds and the updater, whose key's owner's copy is in
     `~/manut-ai-updater-key`) merged on 25 Nov. What is left is the release workflow's first run and the owner's
     steps ("Needs the owner", the Mac release). Item 65 (a Thai dictionary for the
     desktop) is parked: on 25 Nov the owner said Thai is not needed yet. Item 64 (Apple sessions refused on the lifted routes, which turning
     Sign in with Apple on needs first) is parked until sign-in is wanted;
   - candidates that need no owner:
     - a helper's own session on the desktop (`docs/runtime-adapter.md`, "Next slices" 4);
     - a schedule's time zone shown when it is not this computer's (the same list);
     - the lane pane's Diff read from the lane folder's own git, so a restart does not start it empty, and a subagent's
       own edits in it (`docs/code-editor.md`, "Left for later");
     - keychain support on Windows and Linux, for the session and the sealed cache: CI has no Windows runner, so it
       would be built untested there;
   - the cloud outpost, once the owner approves its cost (`docs/browser-control.md`);
   - item 30 (Kit's dial in a terminal): the owner chose both on 25 Nov, so Kit's chat lanes come from the + menu
     (item 66) and the dial in a terminal stays a later idea.
   - Checked 24 Nov: the rate limiters' namespace ids in `apps/api/wrangler.jsonc` (2026112301 to 2026112332) clash
     with no other Worker in the Cloudflare account, whose other limiters use only 1001 and 1002. Items 31 to 42 took
     2026112333 to 2026112352 (four each: dev, staging, production and the top level); pick the next limiter's ids
     from 2026112353 up.
   Parked by the owner: LINE (`feat/owner-line-cards` holds owner cards and the morning brief, not reviewed or
   merged) and payments (the owner's billing page, anything new about payments, slips or refunds).
4. The dry run on dev with two test shops: a LINE message in, a draft, approval on the web, the reply out, an
   audit row. It waits for a test LINE Official Account. Turn on `officeInbound`, `officeCloud` and
   `officeExternalWrites` for dev only when that exists. Redeploy dev after the next merges.
5. Deletion: a stopped wipe now keeps the shop listed (item 16). Left: a deletion run through the session route keeps
   no pilot deletion record, and a shop mid-deletion still counts in the pilot gate (the owner's call).
6. Keep these docs, and where a session can reach them, the plan doc and the design canvas, in step with what lands.

## Needs the owner

- Terminals that live through a quit and an update (item 153's design, `docs/terminal-daemon.md`, 29 Nov): ten open questions,
  each with a recommendation in its "Open questions" section (quit behaviour, lanes mid-turn, a time limit for kept sessions,
  previews, keep-awake, 108's update rule, a switch before signed builds, exact screen restore, platforms, the helper's name).
  Only the scratch spike (153a) goes ahead before the owner's word.
  ANSWERED 30 Nov: all ten as recommended; the spike ran (153a), and 153b to 153i go ahead. 153j still needs the owner: the
  organization's Team ID and a real hand-over across two signed builds.

- The iOS app (item 111e, from the design pass in `docs/ios-design.md`, 29 Nov): keep the installed web app through the pilot
  (recommended), or make a store app now with Tauri 2's iOS target, the business's developer account, iOS 17 and up, and
  whether Android comes in the same step.

Every switch that turns a built part on, and what each needs from the owner, is in `docs/turning-on.md`.

- **Signing secrets into GitHub Environments (item 141, `docs/releasing.md`):** make environment `release` (you as
  required reviewer, administrators' bypass off, allowed on `main` and tags `desktop-v*`) and `nightly` (allowed on `main`);
  move `TAURI_SIGNING_PRIVATE_KEY`, its password and the five `APPLE_*` secrets into `release` and delete the repository
  copies; make a nightly key pair (`pnpm --filter @manut/desktop exec tauri signer generate -w ~/manut-ai-nightly-key/nightly.key`):
  the key and its password as `nightly` secrets `NIGHTLY_SIGNING_PRIVATE_KEY` and `_PASSWORD`, the `.pub` as the repository
  variable `NIGHTLY_UPDATER_PUBKEY`. Until then a release job names an environment with no secrets, and the nightly fails
  before building and says why. This replaces your 27 Nov decision that the nightly signs with the stable key; say if you
  want that back. Also yours: row 141c, whether a stable build's update row offers Nightly at all.
- **Manut AI on more than one machine (item 108, `docs/multi-machine.md`, "Open questions for the owner"):** nine
  questions, each with a recommendation (a local-network road, the relay's cost, Macs only, a terminal from afar, others'
  devices, pairing from afar, when updates install, agents reaching other machines, and the consent words). On the
  owner's goal of 27 Nov the phases are built on the recommended answers, switched off; say if any answer should differ.
  The consent words, a second Mac, a real phone and any new dependency stay the owner's.
  ANSWERED 30 Nov: yes to the local road (108j, as recommended) and yes to `@xterm/xterm` in apps/web (new item 108k).
- **Confirm the console behind Access:** open https://dev.manut.xyz/ops, log in with the emailed code, and
  paste the operator key (`security find-generic-password -s manut-dev-operator-key -w | pbcopy`). The shop
  list should load. That proves the admin gate gets `ctx.access` on the deployed front door.
- **Merge pull request #1 into `main`** when happy. That also switches on Dependabot, the weekly CodeQL scan, the
  Deploy dev button and the Release desktop button, because GitHub reads those from the default branch.
- **The signed Mac release, 0.1.2 (`docs/releasing.md`):** add five GitHub Actions secrets from the business's Apple
  Developer account (`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`;
  the doc says where each comes from). Then set the version to 0.1.2, push the tag `desktop-v0.1.2`, check the draft and
  publish it as a full release: that is what offers the update to every installed 0.1.1. The signed path of the
  workflow has not run yet. Any other release made in this repository must be marked a pre-release, or the updater
  finds no `latest.json`.
- **Voice (item 81, `docs/voice.md`):** try the microphone and voice mode in a built app and say whether Thai is good
  enough: recognition for Thai goes through Apple's servers on this Mac (the app asks first), and the only Thai voice
  here is Kanya. Adding Thai to the Mac's Dictation might let it run on the Mac alone. macOS asks for the microphone
  and speech recognition again after every update until builds are signed.
- **Source control (item 75):** it has never pushed, opened or merged against a real remote. In a built app, put a
  lane of a test repository up for review and merge it, and read each ask against what GitHub then shows.
- **Computer use (item 82, `docs/computer-use.md`):** it has never run against a real window. In a built app, turn on
  Accessibility and screen capture from Settings, Computer, then have Buddy look at TextEdit, type a line (No once,
  then Allow once) and press Command-S, and check that Command-Q, System Settings and Manut AI itself are refused with
  no card. Both grants are lost at each update until builds are signed. A Claude Code too old to know `--plugin-dir`
  would fail to start a chat once Accessibility is on.
- **Reaching your Mac from your phone (`docs/remote-access.md`):** the first version needs no sign-in. It needs the
  owner's yes to the relay (`RELAY_ENABLED` on dev, then production; about $5 a month on Cloudflare's Workers Paid
  plan, with a thousand paired Macs about $1 above it), the consent notice's words naming the business that runs
  it, and a look on a real iPhone.
- **The 0.1.0 draft:** an unpublished draft release and the tag `desktop-v0.1.0` are left from the first build, which had
  the placeholder icon. Nothing uses them; delete both on GitHub, or say so and the lead does.
- **A test LINE Official Account** for the dry run (later, by the owner's choice).
- **Staging and production in a separate Cloudflare account** before they exist. A Cloudflare token cannot be
  limited to one Worker.
- **After a week of green CI,** require the checks on `main`; the command is in pull request #4.
- **pnpm 12 writes a two-document lockfile** that GitHub's dependency graph cannot read, so npm packages get no
  Dependabot alerts. The fix (`pmOnFail: ignore`) changes the lockfile and how pnpm is pinned.
- **From `docs/connectors.md`:** each approved reply is a LINE push, which counts against the shop's monthly
  quota (300 on the free plan). Shopee chat is closed to third parties. Lazada and Meta need applications started now.
- **A look at the approval page on a real phone.**
- **Model gateway (money): not wanted yet.** On 25 Nov the owner said people bring their own model: on the desktop
  each person signs in to their own coding agent with its CLI's login, or sets their own API key in that CLI, and
  the app reads which (`src-tauri/src/accounts.rs`). The cloud team members (Nam, Pim and Ton) keep drafting with the
  stand-in model until the owner wants them real. Then: an Anthropic API key from a paid account, as a Worker secret;
  the exchange rate (default ฿35.00 a dollar) and each shop's monthly cap (default ฿200); a check of the prices in
  `docs/model-gateway.md` against Anthropic's pricing page.
- **The gate's rules:** shops that ask for deletion leave the cohort (keeping them needs a snapshot at deletion);
  subscription payments are deleted with the shop (whether Manut AI must keep its own billing records is a legal
  question); a payment before day 15 counts as paid.
- **First run:** who writes the Thai copy; whether the Team screen gets the practice-mode switch that step 3's
  canvas text promises.
- **Mission Control's words:** a native speaker's check of the new Korean, Japanese and Chinese strings; the
  activity log's "Kept for 12 months, then deleted for good" is a policy promise the API must keep before any
  shop sees it.
- **The offline cache's contents:** the desktop keeps reply drafts, recipients' LINE ids and schedule prompts in an
  owner-only file for up to 7 days, sealed since December item 60 (AES-GCM, its key only in the keychain and deleted at
  sign-out, `docs/runtime-adapter.md`); say if 7 days is wrong.
- **Workers:** whether drafts should age out after 7 days like the messages they quote; whether the owner can end
  practice mode early and whether 3 days is right.
- **Routines' switches:** `officeRoutines` and `officeCloud` are off in every environment, so each routine run is
  written down as `skipped` (`routines_off`) until someone turns them on with `PUT /v1/admin/flags`. Real drafts
  also need the model key, which the owner does not want yet; stock routines need a stock feed; "Send the books" only drafts until FlowAccount is
  connected. The console's new words (New shop, First week) need Thai copy.
- **Night replies:** the canvas's routine "Every night after 21:00: Answer order-status questions" reads as Nam
  replying alone; the rules (and CLAUDE.md) make every reply to a customer ask first, so the desktop shows
  "Asks first" on it. Say if night replies about order status may go without asking.
- **Settle how an operator confirms an owner's link code before any real owner is linked.** Since item 13, a linked
  owner account gets the shop's whole export (customers' messages and LINE names, helpers' emails), can change
  consent and can remove helpers, so a wrong link now costs more. Also: whether helpers may read any of the memory
  (none today); and the words for giving and withdrawing consent in the app are legal terms.
- **Helpers:** a real sign-in for them (LINE Login is parked; email sign-in needs a sending service, which may
  cost money; today only an email Apple verified can accept an invite); whether helpers' decisions should count
  toward the pilot gate (they do not now).
- **The console's first page:** it opens on the first shop's messages; say if it should open on the new Shops
  overview instead.
- **Notifications (item 6):** try a built app, not `tauri dev` (dev borrows Terminal's identity), to see the
  Approve and Look first buttons; the new window and badge permissions take effect at the next Tauri build. Quiet
  hours are on from the first run, 22:00 to 08:00 Bangkok time, with no time zone picker; say if they should start
  off. The Dock number now counts only what waits for an answer, not unread automation answers.
- **From items 12 and 15:** the first real browser write on a real site (a Shopee chat reply, say) reaches a real
  customer, so it needs the owner's go-ahead and a supervised trial. A long LINE reply no longer offers Approve in a
  notification (only one line of at most 72 columns does). A browser write's sentence is the API's English in every
  language, since translating it would make the app's words what gets approved. The new-device alert says "remove
  access", but the app has no People screen yet, and "Notify me" off silences it: say if a security alert should ring
  regardless.
- **From item 18 (the code editor):** whether Kit's lanes are a chat (as the canvas's Code board draws) or a terminal
  (the 16 November decision); the dial reaches only chat sessions today. Also: a real GitHub account (projects from
  GitHub, checks on a pull request), a real sign-in to Claude Code, where developers' secrets live (the shop's vault
  or this Mac's keychain), and a native speaker's check of the new Korean, Japanese and Chinese words.
- **Connections for Ton's books (`docs/connectors.md`, 4a and 4b):** FlowAccount's Open API is by application
  (form.flowaccount.com/request-openapi, as an app partner for the OpenID flow), a 30-day sandbox first, and each shop
  needs its own Pro Business plan (฿457 a month, or ฿5,490 a year). Google Sheets needs a Google Cloud project of the
  owner's with an OAuth client for the `drive.file` scope only, which needs no Google review.
- **The cloud outpost** (`docs/browser-control.md`, "Next slices", 2): Cloudflare's hosted browser comes with Workers
  Paid (10 browser hours and 10 concurrent browsers a month included, then $0.09 an hour); ten pilot shops would cost
  about $8 a month above the plan. It needs the plan and the spending, and the owner's word that shops' sites may be
  reached from Cloudflare's addresses.
- **Pause everyone (from item 20):** the API stops routines and new jobs (the operator's start too, since 24 Nov),
  but a job already running finishes and a request in Needs you can still expire; the canvas says everyone stops at
  the next safe point and nothing expires. Decide whether the API should match the canvas, or the canvas the API.
- **Sign-in, the biggest blocker:** `docs/sign-in-options.md` compares Sign in with Apple ($99 a year), a code sent by
  email (Cloudflare Email Service, about 3,000 emails a month with Workers Paid, then $0.35 a thousand) and LINE Login
  (free, parked), and recommends codes by email first. The owner chooses.
- **Sign-in for owners:** the desktop's connected runtime works only with a pasted test token against a local API
  today. A real sign-in needs an Apple developer team (Sign in with Apple for `xyz.manut.desktop`, team-signed
  builds, `APPLE_CLIENT_ID` on the Worker), or LINE Login, which is parked with LINE. Also: how an owner's
  identity links to their pilot shop (no session can read a `pilot:` tenant yet).

## Known flaky tests (they fail only under heavy load)

- `e2e/panel-max.spec.ts:186` "restore-slide double-click whose second press lands on bare header background maximises 10
  of 10" (from 99c): failed on its first try and its retry on 203's push run 46929000141, shard 6, 2 Dec 17:15 UTC, during
  GitHub's Actions outage; the resizer was still sliding in rounds 9 and 1. Row 245.
- The `CodeMirrorFile` test flaked under load in 211's local runs, before its change (211's report).
- API suite tests timing out at 5000 ms in workerd under CI load (session-index property, account deletion, chat R1,
  relay alarm, shop feed): alpha's run went red twice on 3 Dec, and re-running the failed jobs passed (the fork's report).
  If it keeps happening, those suites want a longer timeout.
- Rust `local_door::tests::a_failed_start_leaves_no_door_and_closes_the_old_one` (`src/local_door.rs:393`) on CI's
  macOS runner: failed once on 204's run 46935141499 and on 241's first attempt of run 46942572618 (2 Dec), passed on
  re-runs. It checks a closed port with one raw 300 ms connect where its sibling waits through
  `remote_door::nothing_listens`. Fixed by row 295 (#290, 3 Dec).
- Rust `terminal_daemon`'s 3-second SIGTERM exit check: failed once on an earlier head of 207 (2 Dec), passed on a re-run.
  Fixed by row 295 (#290, 3 Dec): the limit is 30 s.
- Rust tombstones test failing at `openpty` on CI's macOS runner (209's run 46936179345, 2 Dec), passed on a re-run;
  The refusal is errno -6 (EREDRIVEOPEN), now retried and named. Fixed by row 295 (#290, 3 Dec).
  Seen again on 5 Dec (alpha's run 47504057882, after #369, two attempts): `openpty: Device not configured (os error 6)`.
  That is ENXIO, a full pool of terminals (the process held 40 and 136 of 10,240 descriptors, a count of the whole
  test process that cannot say whether the pool was filled by this process or by other programs on the runner), which
  row 295 did not retry (it knew only -6). Fixed by item 299d (5 Dec, 57 minutes after that run's
  commit): `pty_open::open` waits and tries again on ENXIO and EAGAIN for about 2 s. No later run has failed there. If it
  fails again with ENXIO or EAGAIN, every attempt in that 2 s window failed (the retries cannot show that the pool stayed
  full between attempts), so the pool is to be measured (per test and at the pool) before it is blamed on the runner,
  and it is not a reason to retry in the test. Any number other than ENXIO, EAGAIN and -6 (the last is also retried
  before it is returned), such as EMFILE, ENFILE, EACCES or ENOMEM, is returned at once and is its own diagnosis (row 295b,
  `docs/decisions/295b-tombstones-pty.md`).
- Rust `preview_view::tests::probe::the_bind_finds_a_socket_on_exactly_the_address_beside_a_wildcard_in_either_family_and_nothing_else`
  (item 108m): on CI's macOS runner (run 46724927412, 2 Dec, on 153m's branch) the test's own shadow server could not bind
  `127.0.0.1:36000` ("is taken"). Passed in 108m's and train 20's runs. Likely a socket a child of another test kept for a
  moment (CI's macOS runner ignores close-on-fork, as 108m's report says) or two tests on one port; fixed in 108n (2 Dec): each test's preview on a port of its own, and a wait for a let-go socket.
- Rust 153h lane test (a stand-in agent in Python slower than its 6 s wait on CI's macOS runner, run 46682129394): the wait
  is 30 s since 153l. If it fails at 30 s, the stand-in is stuck, not slow.
- Rust `term_daemon` tombstones test (item 153e): failed under load in 108m's local run and on CI's macOS runner in 163k's
  first attempts (1 Dec evening, run 46666645955); passes alone. Seen first on 1 Dec morning in the lead's full-suite runs of
  153e. If it fails again, read its open helper's printed message names (153e's assertion prints them). Found and fixed in 153m
  (2 Dec): a program that ends at once was refused at the start-time step while macOS held its terminal's close.
- Rust `lane_files` on CI's ubuntu runner: failed in 163k's first attempts (run 46666645955), passed on the retry. Not yet
  read.
- Rust `s9_failed_auth_newer_version_and_shutdown_busy_leave_kept_session_running` (`tests/terminal_daemon.rs`): once in
  nine runs of the whole file with three copies side by side (1 Dec, the lead's check of the S2 fix, heavier than CI), a
  daemon exited during its startup before its socket was ready (`Daemon::ready`, line 73). Not seen on CI. If it shows
  there, read which startup step gave up (the lock, the trust probe, the bind) before changing a test. Found and fixed in 153l
  (2 Dec): a check that a daemon runs took its free lock for a moment, and a starting daemon that met it exited.
- Rust `s2_real_pty_detach_wait_attach_shows_one_ask_and_accepts_only_attached_app_input` (`tests/terminal_daemon.rs`,
  item 153e): `door::connect` was refused (`PermissionDenied`) twice on 1 Dec, in the lead's local gate of train 16 under
  heavy load and on CI's macOS runner (run 46601511007, attempt 2); it passed alone and on each retry. `connect` gives that
  one error for several checks (the peer's lookup, its uid and pid against the lock file, the socket's inode before and
  after, the proof within three seconds). Found and fixed the same evening (train 19): the app's
  three seconds for the daemon's proof started at its connect and the daemon's at its accept, which a loaded Mac
  reaches later; the app now waits five, the daemon keeps its three, and a deadline reads as a timeout, not a refusal. Its
  third connection, refused while two closed ones still held both places, was fixed in 153l (2 Dec).
- `apps/api` `test/authority-history.property.test.ts` (item 178): its first test took 6.1 s of vitest's 5 on CI (run
  46606864388); since c0612a50 each of the file's four tests has a minute.

- `apps/api/test/chat.test.ts`, "refuses the 61st message in an hour, saying when to try again, and takes one once the hour
  has room": it sends 61 messages and timed out at vitest's 5 seconds once in CI (29 Nov, run 46210619456, attempt 1) on a
  train that changed nothing in the API; the rerun passed. If it fails again, give that test a longer timeout.

- `apps/desktop/e2e/panel-max.spec.ts:314` ("a real click on the header's panel-button 180ms" and "350ms after Esc is
  never stolen by the slide"): failed on this Mac on 27 Nov, in `maxForRound`'s five-second wait, while eight busy loops a
  finished helper of another session had left running (`$TMPDIR/load.sh`, 16 hours) held every core. They passed alone,
  twice each, once those were stopped. Before judging a local failure of a timing spec, read `uptime` and `ps -Ao pcpu,command -r`.
- `apps/desktop/e2e/term-park.spec.ts:340` ("a parked terminal whose CLI ends goes on as the shell in the remade
  xterm"): failed in three CI runs on 27 Nov, twice on both tries, and passed every time on this Mac. Found and fixed the
  same day: the spec left its short parking thresholds on, so the xterm the shell's first lines remade was parked again a
  few hundred milliseconds later, and a loaded runner looked for it only after that. It now stops parking once the
  terminal is parked and before the CLI ends. If it fails again it is a new cause.
- `apps/desktop/e2e/term-link.spec.ts:202` ("a link to a terminal it does not have says so over an open terminal
  too"): failed once and passed on its retry in item 102h's two runs on 27 Nov (and showed in several runs before).
  If it fails twice in one run, fix it.
- `apps/desktop/e2e/several-agents.spec.ts:231` ("the Gathered block under the columns"): failed on both tries in
  `pilot/week-1`'s run of c528a62 and in pull request 68's push run on 27 Nov. Not load: the stand-in bridge is a
  worker's for the whole run and this file never resets it, and the shard plan (the file has no measured time yet) put
  `prompt-history.spec.ts` just before it in one worker, so that file's two sends were still in the log the test expected
  empty. Fixed the same day: the test counts only what is sent after it starts, as the file's Compare test does. A spec
  that reads the bridge's log either resets it (`mock.reset`) or counts from its own start.
- Rust `a_grok_chat_reads_its_accounts_own_home_for_its_asks` (item 101d): failed in three loaded runs by 27 Nov and
  passed alone each time; it slept a fixed 300 ms for a stand-in process. Fixed 27 Nov: it waits for the process's file.
- Rust `threads_mcp::door::tests::a_call_goes_through_the_real_socket_and_back` (item 103): failed once on CI's macOS
  runner on 27 Nov with an empty answer. Found and fixed the same day: the test ended its input right after the call,
  and the end of input closes every call still open, by design, so the call was closed unanswered whenever its thread
  had opened its connection first. The test now keeps its input open until the answer has come (`WaitsForAnswers`), as a
  real program does; the relay's own round-trip test had the same race and has the same fix.
- `apps/api` `test/task-companies.test.ts` ("non-members cannot wait on company tasks...", "deleting a company
  releases its tasks...") and `test/auth-email.test.ts` ("gives Apple's session in every way..."): timed out at 5 s in
  item 104's run 45873764860 (with a `rows.filter is not a function` uncaught in workerd), a branch that changes no API
  code; all passed on the next run. If they time out again, look at that uncaught error first.
- `apps/desktop` `src/sessions/term/engine-osc52.test.ts`: builds clipboard-sized strings, can pass 5 seconds.
- `apps/desktop` `src/lib/sounds.test.ts` and `apps/web` `test/RoutinesView.test.tsx` ("pauses everyone in practice"): each
  failed once in the gate of 25 Nov at load 7 with a helper's gate beside it (the second waited past testing-library's one
  second for "Everyone is paused since 10:00 today."), and both passed when run alone. The web tests' waits are three
  seconds since `6771bc3` (`apps/web/test/setup.ts`).
- `apps/desktop` `src/runs/boxView.test.ts`: its six layout property checks take about 3 seconds each on an idle Mac
  (19 seconds for the file) since item 62 merged on 25 Nov; before it they took 6 to 9 (47 seconds). Each has 120
  seconds. GitHub's runner is far slower at them than this Mac: before item 62 the file took 615 seconds in CI's
  Desktop tests on `ab8521e` and one check passed its 120 seconds, which failed that run. If CI still comes near
  the limit, profile the layout again rather than raise the limit.
- `apps/desktop` `src/pages/PausePage.test.tsx`, `src/sessions/attach.test.ts`, `packages/agent-events` and a few
  `apps/web` files: timed out only when the whole Mac stalled for half a minute with four helpers running; each passes
  alone.
- `apps/web` `test/ShopDataTab.test.tsx`, "says when the API could not be reached": failed once in a loaded full run.
- Failed once each in a loaded gate on 26 Nov and passed alone: `apps/desktop` `src/i18n/literals.test.ts`,
  `src/lib/notify.device.test.ts`, `src/lib/notify.ask.test.ts`; `apps/web` `test/macRemote.test.ts`,
  `test/MakeRoutineForm.test.tsx`. Each is a 5 second limit
  reached at a load of 30, not yet read further.
- `apps/desktop` `src/sessions/term/kitty-placeholders.test.ts`: failed once in item 124's loaded gate on 26 Nov
  (`expected [] to deeply equal [[32, 2, 2, 16]]`) and passed alone.
- `apps/desktop` `src/i18n/literals.test.ts`: its scan of every `.tsx` file timed out at five seconds in item 122's
  loaded gate on 26 Nov and passed alone. Once more and it gets a longer timeout of its own.
- `apps/desktop` `src/runtime/http/feed.test.ts`: failed in three loaded gates on 26 Nov (seven tests at once) and
  passed alone each time. Fixed at 15:50: its backoff test stepped half a second at a time through hours of fake
  waits, passed five seconds under load, and its loop ran on under the next tests' clock. It now jumps to each next
  timer, and every test's followers are let go after it. `apps/desktop/src-tauri`
  `agent_chat::tests::a_claude_chat_is_handed_the_projects_own_instructions_as_text` (item 93) raced and is fixed: its
  stand-in ended at the app's first line of input, and now waits for its input to close.
- `apps/desktop/src-tauri` `shop_cache_key::tests::keychain::*` and
  `outpost::item::tests::keeps_this_macs_outpost_in_its_own_keychain_item_beside_the_session`: six failed once on 25
  Nov with `Err("keychain")` in a suite that took ten minutes, while the Mac slept between dark wakes; alone the same
  tree passed. The gate now runs the Rust suite a second time by itself.
- `apps/api` `test/model-alerts.test.ts` ("notes 80% and then 100%"), `test/google-books.test.ts` ("makes the sheet once") and
  `test/approvals-route.test.ts` ("lists the session's open approvals"): all three passed five seconds in one CI run on
  `7ef8505` (25 Nov) and passed on the next commit; each has thirty seconds since.
- Until item 126 (26 Nov) the desktop's Playwright shards could fail without failing a CI run, so a spec that a merge
  broke went unseen: five did on 25 Nov (a row's menu, the Settings pages' order, a closed lane's clean-up, a word kept
  in English). Now a failing spec fails its shard and the run. On CI a failed spec runs once more, so one that passes on
  its retry shows as flaky in "Desktop Playwright (all shards)": a spec flaky in two runs in a row belongs in this list.
- `apps/web` `test/MakeRoutineForm.test.tsx`, "lists two routines made one after another": failed once in CI's Web
  tests on `0646cc1` (25 Nov), counting two reads where it expected three. The read after the second routine is asked
  for a moment after its row shows, and the test looked at once; it waits for the read since then.
- `apps/desktop` `src/runtime/http/browserWrite.test.tsx`, "the chat's card, Home and Needs you": its first imports of
  three whole pages take about two seconds alone and went past the five-second default in four loaded gates on 24 Nov;
  it has thirty seconds since.
- `apps/api` `test/shop-making.test.ts`, the two "at every step" tests: each makes and checks a whole shop once for
  every step a make takes, and one went past the five-second default in a loaded gate on 24 Nov; both have thirty
  seconds since.
- Two API tests compared times written by two reads of the clock (24 Nov): the worker's oldest-first sign-in list
  (`browser-steps.test.ts`, its two sign-ins now made in different milliseconds) and a self-serve shop's audit entries
  (now written with the shop's own time). A Worker's clock moves only between requests, so watch for this pattern.

## Practical notes for this Mac

- 8 GB of memory: one Rust build at a time (`CARGO_BUILD_JOBS=4`). Run tests one command at a time when helpers
  are running. CI now runs the Rust and Playwright suites on GitHub.
- `pnpm install --frozen-lockfile` works on a clean checkout. `pnpm test` (about one minute) and `pnpm typecheck`
  must pass before every commit; push only after they pass (`pnpm test && git push`).
- `pnpm --filter @manut/api dev` runs both Workers on one origin at localhost:8787.
- Deploy dev from `apps/api`: `wrangler deploy -c wrangler.web.jsonc --env dev`, then `wrangler deploy --env dev`.
  Wrangler on this Mac is signed in with the owner's Cloudflare login, which sees more than one account, so set
  `CLOUDFLARE_ACCOUNT_ID` for the command (the value is in the GitHub `dev` environment's secrets, and
  `wrangler whoami` lists the accounts by name: the dev Workers are in the one named GoGoCash). Run
  `node ../../.github/scripts/check-dev-deploys.mjs wrangler.web.jsonc wrangler.jsonc` first: it refuses any
  Worker whose name does not end in `-dev`.
- Repeated work is in `.claude/skills/` since 25 Nov (`CLAUDE.md`, "Skills"): `helper` (a helper's standing rules),
  `lead-merge` (gate, merge, mark and clean up an item, with scripts), `release-desktop` and `ci-read`. A brief names
  the item and tells the helper to read `.claude/skills/helper/SKILL.md` first.
- CI runs only what a push needs since 25 Nov (`docs/decisions.md`; `.github/scripts/changed-areas.mjs`): its first job,
  What changed, says in the run's summary which jobs run and why, measured from the last commit CI passed on. A docs
  push runs two short jobs. A pull request's own run of a `pilot/*` commit skips everything, as the push's run checks
  it. A skipped job shows as skipped and counts as passed; start CI by hand (Actions, CI, Run workflow) to run every
  job on a branch.
- How an item merges, since item 126 (26 Nov): the helper merges the lead's branch in and pushes its branch; CI checks
  that commit on GitHub (it runs on every push of `feat/`, `fix/`, `refactor/`, `test/`, `docs/`, `ci/` and `chore/`
  branches, a helper's first push measured from the newest green `pilot/week-1` commit it holds); the lead merges on
  green with `finish-item.sh --ci`, which refuses any commit but the one CI passed (`ci-wait.sh <branch>` prints each
  job). `gate.sh` on this Mac is for when CI is down, and it does not run the browser specs. A run on `pilot/week-1` or
  `main` is never cancelled by the next push: one runs, the newest waits, and a run already waiting is replaced. The
  desktop's browser specs run as nine shards balanced by each spec file's measured time
  (`apps/desktop/e2e/timings.json`); when the shards drift apart, refresh it from a green run with
  `node .github/scripts/e2e-timings.mjs <run id>` and commit it. One full run is 19 jobs at its widest (Lint since item 208), and the
  organisation's free plan runs 20 at once (5 on macOS), so a second full run at the same moment waits a few minutes
  for places.
- GitHub: `git push` works as it is. For `gh`, prefix commands with
  `GH_TOKEN="$(gh auth token --user KunanonJ)"`; the default `gh` account cannot see the organisation.
- Secrets never go into source, logs, tests or chat. A secret the owner gives arrives through T3 Code's secure
  prompt as a file only a command reads.
- The chat-first redesign (4 Dec 2026): the owner approved it and items 320 to 332 build it. The design is in
  `docs/design/redesign/` (start at its `README.md`), each item's brief is `docs/briefs/<item>-redesign.md`, and how it
  is split is in `docs/decisions/2026-12-04-redesign-build.md`.
