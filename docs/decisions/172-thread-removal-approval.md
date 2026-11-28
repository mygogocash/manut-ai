# Item 172: conversation removal requires an exact settled approval

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Recheck the existing linked owner session with `shopSessionWorks` inside the transaction for opening, deciding and consuming a removal | Authentication at ingress alone can race unlinking, sign-out or ownership transfer. People, approvals and messages already share TenantObject, so the same transaction serializes authority with the delete without another service or lock | Codex, for the lead | Disable removal; do not restore the stale-identity path |
| 29 Nov 2026 | Audit the other owner and console removals below, leaving their behavior unchanged for the lead to plan separately | Item 172 fixes one destructive path. UI confirmation, access control, local metadata cleanup and core-backed approval are different controls and must be recorded separately | Codex, for the lead | Recheck the named paths as follow-up items land |
| 29 Nov 2026 | Keep 102l-6's confirmation words, buttons and focus. Its opening sends only the ask; its Remove press settles yes, then consumes it; Cancel, Escape and the veil settle no | The existing confirmation remains the person's one place to decide. An early Cancel waits for the opening answer, then declines. A terminal or expired ask, or a session no longer authorized to answer it, can close; a transient failure to decline stays with the reason. No extra Needs you card or second confirmation | Codex, for the lead | Disable the removal entry while changing the flow |
| 29 Nov 2026 | Give each ask ten minutes, including consumption of a settled yes; retain the approval and consumed marker until the shop wipe | A lost opening response or abandoned window cannot leave a usable approval forever. A lost consumption response never authorizes a new yes: a second press reuses the same id and hears consumed. The cost is one small record, including the masked displayed title, per ask; it is kept after conversation removal and removed by every tenant wipe | Codex, for the lead | Change `REMOVAL_TTL_MS` and the record retention together; preserve replay protection |
| 29 Nov 2026 | Add `POST /v1/chat/threads/removal` with `{ id, title }`, then `/removal/decision` with `{ approval, seenRevision, approve }`; change `/remove` to require `{ id, approval }` | Reuse the shop deletion's `openTransition` and `decideTransition` from approval-core. Separate settling from consumption lets the confirmation send the sole answer and makes the server enforce the rule even when called without a modal. Strict shapes reject the old direct route. The API may ship first: an older desktop safely refuses removal until updated | Codex, for the lead | Remove or disable these routes, never reinstate deletion on `{ id }` alone |
| 29 Nov 2026 | Store a `command` approval bound to the requesting owner, exact shop, conversation id and displayed title, then atomically consume the settled yes with deletion and its audit entry | `detail` names `chat.thread.remove`, `tenant`, masked `shopName`, `threadId` and masked `title`. The supplied title must match the kept one. Another id, shop, owner, no, pending, expired, unknown or consumed ask cannot authorize anything. Deletion and the single-use marker commit or roll back together | Codex, for the lead | Disable Remove while replacing the implementation; keep the core-backed gate |
| 29 Nov 2026 | Keep unsent conversations local and preserve a row on a refused removal | A prepared conversation has no server data to delete and needs no network request. If a queued message makes it meanwhile, an approval becomes mandatory. A fresh explicit list read reconciles a conversation removed elsewhere; an uncertain write never silently drops the row | Codex, for the lead | Change the local preparation/reconciliation rules in `BuddyChat`, retaining the API gate |

The API and desktop tests pin the exact ask, one settled decision, one consumed yes, concurrent consumption, wrong conversation
with the same title, wrong shop and owner identity, helpers, pending/no/expired/unknown approvals, stale revision, a title mismatch,
a conversation removed meanwhile, and requests delayed across an ownership transfer. The consume guard and id match were each
removed temporarily; their workerd regressions failed, and the guards were restored. The connected-chat Playwright stand-in and
spec use the three steps; execution is left to CI under the helper's brief. Fresh source review found the transfer and terminal
Cancel cases; both were fixed and regression-tested, then rereviewed.

## Other removals checked for the lead

This is a source audit of the current owner's desktop, console and related API entrypoints, not a claim that each row is a
vulnerability. It distinguishes a product deletion from authority revocation and disposable local metadata. Only conversation
removal changes in this item. None of the paths below was exercised against a real shop, credential, phone or filesystem.

| Removal / surface | Through approval-core? | Evidence and follow-up |
| --- | --- | --- |
| Forget a memory fact, desktop and console | No | Desktop `src/pages/memory.ts` opens an ordinary confirmation, `runtime/http/memory.ts` `memory.forget` sends `{ id }`; console `src/api/client.ts` `forgetFact` sends to `/v1/admin/memory/forget`. API `memory.ts` `sessionRoute` / `operatorChange` call `writeMemory`, then `memory-store.ts`; no settled approval required. Follow up on the server gate |
| Remove an artifact or skill link, desktop | Yes in the desktop; no in the API | `runtime/artifactAsks.ts` `askToRemove` / `answerArtifactAsk` / `takeSettled` open, settle and consume a core `command` once. `runtime/http/artifacts.ts` consumes it, but API `artifacts.ts` `artifactsRoute` still accepts `{ id }` alone at `/v1/artifacts/remove`. A direct owner API call bypasses the desktop ask. Follow up on the server gate |
| Remove a team routine and its runs/clock, desktop and console | No | Desktop `runtime/http/host.ts` `removeRoutine`; console `src/api/client.ts` `removeRoutine`; API `routines.ts` `removeRoutine` calls `/routines/remove` and `removeClock`. Role/shape checks and confirmation do not settle a core approval |
| Remove a helper, desktop and console | No | `runtime/http/people.ts` `people.remove`, console `removeHelper`; API `people.ts` `CHANGES.remove` calls `/people/remove`. The people rules enforce revocation, not an exact-action approval |
| Cancel/revoke a helper invitation, desktop and console | No | `runtime/http/people.ts` `people.cancelInvite`, console `revokeInvite`; API `people.ts` `invites/revoke` calls `/people/revoke-invite`. It narrows authority directly |
| Remove a vault sign-in and its password, desktop and console | No | `runtime/http/connections.ts` `connections.removeSignIn`, console `removeSignIn`; API `browser-control.ts` forwards to `sign-in-vault.ts` in CredObject. Confirmation and owner/admin access, no settled core request |
| Remove an outpost and invalidate its credential/grants, desktop and console | No | `runtime/http/connections.ts` `connections.remove`, console `removeOutpost`; API `browser-control.ts` forwards to `/outposts/remove` in `sign-in-vault.ts`. Direct authority revocation, no core request |
| Disconnect Google, desktop | No | `runtime/http/google.ts` `google.disconnect`; API `google-connect.ts` `disconnect` revokes at Google and deletes the sealed connection directly. Ton's later sheet appends use approvals, but disconnect does not |
| Delete a live shop, console asks / owner deletion link decides | Yes | API `pilot.ts` `deletionLinkRoute` / `decideDeletionByLink`; `pilot-store.ts` `openConfirmation` / `decideConfirmation` apply core transitions before `wipeShop`. This is the reused rule, not a new path |
| Delete the owner's account and owned shops, desktop | Yes for owned-shop deletion; not for the final identity/session cleanup | `account-deletion.ts` calls `pilot.ts` `deleteShopForOwner`, which opens and settles the shop's core confirmation before wiping. Account revocation/cleanup is direct. The separate unfinished-shop and ownership race findings from sec7 belong to their own items |
| Delete a shop that never went live, console | No | `pilot.ts` operator deletion deliberately writes the deletion record and wipes without an owner core confirmation. Keep this distinction visible for follow-up |
| Legacy `DELETE /v1/tenant/data` | No | `index.ts` calls `tenantDelete` after legacy session authentication. No current Connected removal screen was found calling it; it remains a destructive API surface to plan separately |
| Remove a kept lane/worktree and optional branch, desktop | No | `code/KeptLanes.tsx` confirmation calls `host.laneRemove`; `sessions/host.tauri.ts` invokes `lane_remove`, then Rust `lane.rs` `remove`. Shell checks changed/ahead counts; no settled core id |
| Remove a CLI account folder or discard a cancelled sign-in folder, desktop | No | `settings/accounts/native.ts` calls `accounts_remove` / `accounts_discard`; Rust `accounts.rs` scopes the directory. Confirmation/restricted paths, no core request |
| Unpair a phone, desktop | No | `remote/host.ts` `unpair` calls `remote/keys.ts` `RemoteVault.remove`; immediate permission narrowing and keyring removal, no core request |
| Remove a custom ACP agent entry, desktop | No | `settings/agents/AgentsPage.tsx` calls `customRemove`; `sessions/host.tauri.ts` invokes `custom_agent_remove`. Configuration deletion after UI confirmation |
| Delete a custom theme, desktop | No | `settings/Appearance.tsx` calls `theme/library.ts` `removeTheme`, a localStorage update after confirmation |
| Remove a GitHub account picker entry, desktop | No | `settings/accounts/GithubAccounts.tsx` calls `tasks/state.ts` `removeAccount`; local picker/cache metadata, the gh sign-in remains |
| Remove another program's offered-chat entry, desktop | No | `settings/mcp/OtherPrograms.tsx` calls `threadsMcp/store.ts` `remove`, updating the local list |
| Session close cleanup: attachments, terminal history and a safe disposable lane | No | `sessions/sessions.ts` `close` / `letLaneGo` call `host.removeFiles`, `forgetHistory` and `laneRemove`; local cleanup, no core request |
| Rewind, including deletion of files added in a turn, desktop | No | `sessions/rewind.ts` `TurnBook.rewind` calls `host.restore`; `sessions/turnFiles.ts` `tauriTurnFiles` invokes `turn_files_restore`. Preview/confirmation and native restore, no core request |
| Plugin removal / legacy cron automation removal | No implemented destructive route in normal Connected or Practice runtimes | `pages/Plugins.tsx` / `pages/Automations.tsx` send bridge operations after UI confirmation; Connected is `notYet`, Practice is unsupported. The legacy WebSocket delegates upstream; its approval behavior was not checked |

## Delivery and limits

No dependency, secret, environment setting, migration, commit, push or deployment is part of this change. Deploy the API before
an updated desktop when the lead authorizes rollout; older clients then fail closed. Disable Remove to roll back the desktop
without reopening the API bypass. The records add storage per ask, but no model call or new recurring service. Browser execution,
visual inspection and real shop/native flows were not performed. This checkout has no `src/i18n/snapshot.test.ts` or snapshot
directory; the existing dictionary key/area tests were run with `UPDATE_I18N_SNAPSHOT=1`, but there is no snapshot writer to run.

## Verification receipts

All commands ran from this worktree. No Playwright command was run.

| Command | Result |
| --- | --- |
| `pnpm --config.verify-deps-before-run=false --filter @manut/api exec vitest run test/chat.test.ts -t '172:'` before implementation | FAIL as intended: 5 regressions, including the old route accepting an unapproved delete and no removal request route |
| `pnpm --config.verify-deps-before-run=false --filter @manut/api exec vitest run test/chat.test.ts` | PASS: 37 workerd tests, including the three delayed ownership-transfer cases |
| `pnpm --config.verify-deps-before-run=false --filter @manut/api exec vitest run test/chat.test.ts -t 'refuses the old direct route'` with the consumed check temporarily removed | FAIL as intended: replay returned 404 rather than `approval_consumed`; restored afterward |
| `pnpm --config.verify-deps-before-run=false --filter @manut/api exec vitest run test/chat.test.ts -t 'refuses a no, an unknown approval'` with the id check temporarily removed | FAIL as intended: another conversation with the same title was deleted (200 rather than 409); restored afterward |
| `pnpm --filter @manut/api test` and `VITEST_MAX_WORKERS=1 pnpm --filter @manut/api test` | FAIL at local watcher setup with `EMFILE`, before a suite summary; no assertions were weakened |
| `CHOKIDAR_USEPOLLING=1 CHOKIDAR_INTERVAL=1000 VITEST_MAX_WORKERS=1 pnpm --filter @manut/api test` | PASS: 1,573 tests in 94 files, 9 Access/admin contracts and 26 one-origin contracts, outbound calls 0. Wrangler could not write its optional log outside the sandbox; both contract scripts passed and the test script exited 0 |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/runtime/http/chat.test.ts src/threads/removeAsk.test.ts src/threads/RemoveConversation.test.tsx src/runtime/mock/mock.test.ts src/runtime/mock/buddy.test.ts src/state/store.test.ts src/i18n/i18n.test.ts src/i18n/areas.test.ts src/i18n/oneModule.test.ts src/i18n/literals.test.ts` | PASS: 254 tests in 10 files, including a confirmation through the actual app store and HTTP runtime |
| `pnpm --config.verify-deps-before-run=false typecheck` | PASS across the repository |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec tsc --noEmit -p /tmp/item172-e2e-tsconfig.json` | PASS: the changed browser spec and imported helpers, using a temporary config extending the desktop's with Node types and only this spec as its input |
| `pnpm exec oxlint --type-aware apps/api/src/chat.ts apps/api/src/chat-store.ts apps/api/src/chat-removal.ts apps/desktop/src/runtime/http/chat.ts apps/desktop/src/runtime/http/host.ts apps/desktop/src/runtime/http/testkit.ts apps/desktop/src/runtime/mock/host.ts apps/desktop/src/state/createStore.ts apps/desktop/src/threads/removeAsk.ts apps/desktop/src/threads/RemoveConversation.tsx apps/desktop/src/threads/types.ts` | PASS exit 0: 0 errors, 23 warnings; no broad suppressions or unrelated cleanup |
| `git diff --check` | PASS |
| Playwright `e2e/connected-chat.spec.ts`, visual/native/deployed smoke checks | SKIPPED by the brief; specs and stand-in updated, execution left to CI/the lead. Rust is unchanged |

Helper and focused security-review skills were used, plus one read-only fresh reviewer. No new durable rule or dependency was
introduced. Logs for the red, mutation and final checks are `/tmp/item172-*.log`; the branch remains uncommitted and unpushed.
