# UX E07 (#1121): Restart survival states and safe recovery

- Status: Accepted
- Date: 2026-12-23
- Scope: Desktop TypeScript UI (`apps/desktop/src/sessions/`, `apps/desktop/src/code/`, `apps/desktop/src/windows/`, `apps/desktop/src/i18n/`)

## Decision

| Area | Choice | Reason |
| --- | --- | --- |
| Survival states | Pure classifier `classifyRecoveryState` maps existing host/restore signals (`SessionRec`, `Chat`, `Accounts`, `FeedState`) to five explicit states: `live`, `reconnecting`, `queued`, `interrupted`, and `transcript_only`. | Uses existing restore evidence without inventing host state or modifying Rust (`src-tauri/`). |
| Process continuity vs transcript text | Surface `processAlive` separately from restored transcript text and history completeness (`complete`, `truncated`, `missing`) using `@manut/ui-kit` `Tag` and `Banner`. | Prevents users from mistaking a restored transcript for a live running process. |
| No stale Stop | Gate Composer Stop with `recovery.allowStop` (`processAlive && !reconnecting && hasTurn`). | Eliminates dead Stop buttons on reconnecting, paused, exited, crashed, or transcript-only sessions. |
| Resume vs new-agent draft | Explicitly separate "Resume existing conversation" from "Start new agent with resume draft". The draft opens an editable, secret-masked, bounded (`MAX_RESUME_DRAFT_CHARS = 1200`) handoff text into a new draft composer via `draftChat` + `handWords`/`setDraft`. | Never auto-launches a duplicate agent or auto-repeats queued instructions merely by reopening. |
| Account and scope safety | Detect `accountMismatch` against the active CLI account (`activeAccountForAgent`) and block resume/new-draft actions when accounts differ. Clear the bounded (`MAX_RECOVERY_DRAFTS = 40`) in-memory draft store on `onDraftGen` and `onShopMoved`. | Prevents cross-account execution and cross-workspace draft leakage. |
| Detached window bundle isolation | Keep `feedRecoveryInfo` inside `windows/coreFeed.ts` and reuse `@manut/ui-kit` `Tag` and `Banner` in `windows/LaneView.tsx`. | Preserves the strict secondary-window reachability allowlist tested by `windows/secondary.test.ts`. |
