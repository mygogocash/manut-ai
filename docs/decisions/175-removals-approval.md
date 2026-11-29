# Item 175: exact approvals for link removal and owner Forget

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Preserve the retired route's company task-index pruning in the shared `tenantDelete` primitive and restore the original company-list regression alongside a separate 410 test | Restoring the test exposed that the removed route wrapper held all pruning and receipt fields. Trusted account and pilot deletion callers need the same snapshot before session deletion and pruning after a successful wipe; failed company prunes remain separately reported | Claude | Keep the pruning in the trusted deletion path; never restore the retired direct wipe |
| 29 Nov 2026 | Scrub a forgotten fact's words from every removal approval for that fact, including abandoned asks, in the Forget transaction; preserve the id, decision and single-use marker | A removal request must name what the owner saw while it waits, but retaining its words after Forget would break memory's privacy promise. The unchanged operator relay scrubs these copies too | Codex, for the lead | Change `forgetRemovalWords` with memory's retention contract, preserving replay protection |
| 29 Nov 2026 | Retire `DELETE /v1/tenant/data` with 410 `{ error: "tenant_delete_retired", deletion: "/v1/admin/pilot/deletions" }` after its existing ingress limit | `git grep` found no product caller in `apps/` or `packages/`, only API tests. A shop's deletion already lives at the operator's deletion request followed by the owner's signed-link decision. The retired route reads no session and touches no tenant; tests of the internal wipe now call `tenantDelete` directly | Codex, for the lead | Change the retirement pointer if the supported flow moves; never restore the direct wipe |
| 29 Nov 2026 | Give owner Forget three steps: `/v1/memory/removal` with `{ id, text }`, `/removal/decision` with `{ approval, seenRevision, approve }`, then `/forget` with `{ id, approval }` | Opening names the exact fact and displayed words without deciding. The existing in-row confirmation's Forget press settles yes, Cancel settles no, and consumption rechecks the words so a correction cannot change what was approved. `{ id }` alone refuses | Codex, for the lead | Disable Forget while changing the flow; preserve the server approval gate |
| 29 Nov 2026 | Give artifact and skill links the same three server steps: `/v1/artifacts/removal` with `{ id, title }`, `/removal/decision` with `{ approval, seenRevision, approve }`, then `/remove` with `{ id, approval }` | The desktop's local core ask could not protect an API that deleted on `{ id }`. A separate server command, bound to this owner, shop, link id and displayed title, closes that bypass. Publishing keeps its existing ask and both link kinds share the removal gate, even with publishing disabled | Codex, for the lead | Disable link removal while replacing it; never accept `{ id }` alone |
| 29 Nov 2026 | Reuse item 172's `openTransition`, `decideTransition`, exact permission check and transaction shape in item 175's own `artifact-removal.ts` and `memory-removal.ts` | Item 172 at `1cf51d01` is not in this branch. Independent modules avoid an unmerged dependency. Both asks expire after ten minutes, including a settled yes, and their records remain until the shop wipe. Consumption, deletion and the audit entry commit or roll back together. Live linked-owner sessions are rechecked inside every removal transaction | Codex, for the lead | Replace the modules together with a compatible shared implementation; retain the same safety tests |
| 29 Nov 2026 | Keep the console's `/v1/admin/memory/forget` and `operatorChange` unchanged, and keep revocations, outpost/vault/Google/phone removal and routine-off immediate | These are the lead's item 175 boundaries, acting on item 172's survey. The operator Forget path still lacks an exact settled approval and is the next step. Narrowing authority remains immediate in the safe direction | Codex, for the lead | Build the next scoped safety item; do not silently broaden this one |

The removal requests are approval-core `command`s offering `remove` (approve) and `keep` (decline), revision 1. Their
details name `action`, `tenant`, masked `shopName`, the exact `artifactId` and `title`, or `factId` and `text`. The
server derives owner identity and shop from the session, never the body. A helper cannot open, decide or consume.
Unknown, pending, declined, expired, consumed, wrong-owner, wrong-shop, wrong-id, wrong-action or mismatched-decision
requests authorize nothing. The API is the final boundary, independently of the desktop confirmation.

The desktop opens the server request when the existing confirmation opens. Only its destructive press settles yes,
then consumes that request. Early Cancel waits for opening and declines; terminal asks can close, while a transient
decline failure retains the explanation. Uncertain consumption reuses the same approval rather than minting another
yes. A shop switch invalidates the old confirmation's continuation so it cannot consume or overwrite the next ask.

Workerd regressions cover the old direct bodies, another id with matching displayed words, another shop and owner,
helper sessions at every step, no, pending, stale revision, expired pending and settled approvals, replay, simultaneous
consumption, changed words, linked-owner transfer delayed across all three steps, request and decision identity, shop
wipe and memory-word scrubbing for owner and operator Forget. A forced failure after the native transaction's writes
proves deletion, consumption, audit and word scrubbing roll back together. Desktop unit tests pin request contents,
press-only yes and Cancel without deletion. The API stand-in and affected Playwright specs follow the three steps;
browser execution is left to CI under the lead's brief.

## Mutation checks

Each mutation was made alone, its focused workerd regression failed by assertion, and the original code was restored:

| Module | Removed control | Regression |
| --- | --- | --- |
| `artifact-removal.ts` | `consumedAt` guard | Replay must answer `approval_consumed` |
| `artifact-store.ts` | Write of `consumedAt` | Replay must answer `approval_consumed` |
| `artifact-removal.ts` | `detail.artifactId !== id` | Another link with the same title must answer `approval_mismatch` |
| `memory-removal.ts` | `consumedAt` guard | Replay must answer `approval_consumed` |
| `memory-store.ts` | Write of `consumedAt` | Replay must answer `approval_consumed` |
| `memory-removal.ts` | `detail.factId !== id` | Another fact matching the approved words must answer `approval_mismatch` |
| `artifact-removal.ts`, `memory-removal.ts` | Each request-id match and each decision's request-id match, four separate mutations | A corrupted request or decision naming another approval must answer `approval_mismatch` |

## Rollout and limits

Deploy the API before the desktop when the lead authorizes rollout. Older desktops fail closed on removal until
updated. Roll back by disabling the affected UI, preserving the server gate. There is no dependency, migration,
secret/configuration change, model call or new recurring service. Each ask adds a small stored record until shop
deletion. No real shop, native window or deployed service was exercised. Work stays uncommitted for the lead; no
fetch, merge, push, tag, deployment, GitHub setting change or Playwright execution is authorized here.

## Verification receipts

| Command | Result |
| --- | --- |
| `pnpm --config.verify-deps-before-run=false --filter @manut/api exec vitest run test/task-companies.test.ts` after restoring the original pruning assertions, before restoring the implementation | FAIL as intended: 1 failed, 36 passed; `companyIndexPruned` was absent from the trusted primitive's receipt |
| Same company test command after moving the retired wrapper's pruning into `tenantDelete` | PASS: 37 workerd tests, retaining every original pruning assertion and the separate retired-route 410 test |
| `pnpm --config.verify-deps-before-run=false --filter @manut/api exec vitest run test/tenant-data.test.ts test/consent.test.ts test/account-deletion.test.ts test/pilot.test.ts` after the pruning restoration | PASS: 136 tests in 4 files, including separately reported failed company pruning; exact receipt assertions retain their prior fields and assert both new arrays |
| `pnpm --config.verify-deps-before-run=false typecheck` after the pruning restoration | PASS: every workspace package |
| `pnpm --config.verify-deps-before-run=false --filter @manut/api exec vitest run test/removals-approval.test.ts` before implementation | FAIL as intended: 14 regressions, including direct deletes succeeding without approval and missing opening routes |
| Same focused command after implementation and final review | PASS: 23 workerd tests |
| `pnpm --config.verify-deps-before-run=false --filter @manut/api exec vitest run test/removals-approval.test.ts test/artifact-links.test.ts test/skill-links.test.ts test/memory-store.test.ts test/memory-propose.test.ts test/memory-routes.test.ts test/owner-session-routes.test.ts` | PASS: 110 tests before the later transfer, rollback and operator-scrubbing regressions |
| `pnpm --filter @manut/api test` | FAIL at the origin-contract startup after 1,589 workerd tests and 9 Access/admin contracts passed: this sandbox could not write Wrangler's default log and native watchers hit `EMFILE` |
| `WRANGLER_LOG_PATH=/tmp/manut-175-wrangler.log CHOKIDAR_USEPOLLING=1 pnpm --filter @manut/api test` | PASS: 95 files, 1,589 workerd tests, 9 local Access/admin contracts and 26 origin contracts; zero outbound calls in both contract scripts |
| `pnpm --config.verify-deps-before-run=false --filter @manut/api exec vitest run test/removals-approval.test.ts -t '<focused regression>'`, once per mutation listed above | FAIL as intended for all 10 mutations, by assertion; restored after each, final focused suite green |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/runtime/removalIntent.test.ts src/runtime/http/artifacts.test.ts src/runtime/http/memory.test.ts src/runtime/mock/memory.test.ts src/pages/memory.test.ts src/pages/CustomizePage.test.tsx src/state/customize.test.ts src/pages/ArtifactsPage.test.tsx src/runtime/artifactAsks.test.ts src/runtime/http/customize.test.ts` | PASS: 270 tests in 10 files |
| `pnpm --config.verify-deps-before-run=false typecheck` | PASS: every workspace package; an earlier new-test mock inference error was corrected |
| `pnpm --config.verify-deps-before-run=false exec oxlint --type-aware <changed source paths>` | PASS: zero errors, 15 warnings in touched files; no unrelated lint cleanup |
| `git diff --check` | PASS |
| Playwright, native UI and deployed smoke checks | SKIPPED: the brief leaves browser execution to CI and authorizes no native window or deployment |

The full API run emits `rows.filter is not a function` from the existing malformed shop-index fixture in session-wipe
coverage; all tests and both required contract scripts still pass. The final focused API run includes the additional
request/decision-id corruption cases used by the four last mutation checks. Fresh source review found the desktop
stale-continuation and terminal-Cancel cases; they were corrected, regression-tested and reread, including unmount.
The branch remains `fix/removals-approval`, uncommitted and unpushed. The lead handles bringing in `origin/pilot/week-1`.
