# Item 176: one module for removal approvals

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 29 Nov 2026 | Replace the three removal modules with `apps/api/src/removal-approval.ts`, using typed conversation, artifact or skill-link, and memory details and one shared open, decide and permission implementation | Items 172 and 175 duplicate the same approval-core transitions and ordered refusal checks. Each kind supplies its existing namespace, action, id field, label and optional word blanking. Stores retain every transaction, live-owner check, deletion and consumption write; memory Forget still blanks every ask for the fact, including the consumed value and the operator path. Storage and HTTP contracts stay unchanged, with no dependency or data migration. Existing test assertions remain unchanged | Codex, for the lead | Restore the three modules and their imports together, preserving the same approval gates and memory-word scrubbing |

## Verification

The existing five-file baseline passed before editing: 114 tests. This is a behavior-preserving refactor, so the
existing regressions are the proof; no assertion was added or changed. The only test edit changes the `Removal`
type import in `apps/api/test/chat.test.ts` to the shared module. `git diff --stat -- apps/api/test` reports one
file, one insertion and one deletion.

| Command | Result |
| --- | --- |
| `WRANGLER_LOG_PATH="$(mktemp -d /tmp/item176-wrangler.XXXXXX)" CHOKIDAR_USEPOLLING=true WRANGLER_SEND_METRICS=false pnpm --filter @manut/api test` | PASS: 1,611 tests in 95 files, 9 local Access/admin contracts and 26 one-origin contracts; zero outbound calls |
| `pnpm --config.verify-deps-before-run=false typecheck` | PASS: every workspace typecheck, including both API configurations |
| `pnpm --config.verify-deps-before-run=false exec oxlint --type-aware apps/api/src/removal-approval.ts apps/api/src/chat-store.ts apps/api/src/artifact-store.ts apps/api/src/memory-store.ts apps/api/src/chat.ts` | PASS: zero errors, 13 warnings on unchanged lines in existing stores and routes; none in the shared module |
| `git diff --check` | PASS |
| Playwright | SKIPPED by the brief; no UI or browser spec behavior changes |

The first API command passed all tests and Access/admin contracts, then failed starting the one-origin contract
with a local `EMFILE` watch error and a denied Wrangler log write outside the sandbox. The successful retry uses
the installed toolchain's polling option and a writable temporary log directory; no repository configuration
changed. The suite still emits the existing malformed shop-index fixture's `rows.filter is not a function`
diagnostic, also recorded in item 175, without failing any check.

Source review checked the refusal order, existing key prefixes and labels, ten-minute expiry, live-owner checks,
consumption and deletion order, and memory scrubbing on both owner and operator paths. Approval-core and
`apps/api/src/approval*.ts` are unchanged. No dependencies, secrets, deployments or recurring costs changed.
Work remains uncommitted and unpushed on `refactor/removal-module`; the lead handles integration and CI.
