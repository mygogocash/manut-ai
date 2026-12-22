# UX U06 (#1134): Tell a helper when their access changes during a task

**Status:** Decided (22 Dec 2026)
**Item:** `#1134` (`UX U06`), from `docs/design/redesign/flows/team.md` (`#helper-perms`, `#helper-view`) and `#1106`

## Context

Helpers can have their workspace role, read-visibility (`sees`), usual-hours grant (`mayHours`), usual-hours boundary, or workspace membership changed by the owner while reviewing approvals, editing an approval draft (`AskChange.tsx`), or checking Settings > People. Without explicit transition handling, a helper could keep an unauthorized edit form open, attempt a stale approval submit, or see a generic error instead of a clear explanation and safe return path.

## Decisions

| Decision | Choice | Why | Alternatives considered | Revisit when |
| --- | --- | --- | --- | --- |
| Authorization boundary | Keep role authority exclusively in `@manut/approval-core` (`mayDecide`) and the API (`callerOf`, `decideFromSession`, `@manut/people-rules`); recompute UI actions fail-closed via `helperAccess.ts` | Guarantees the desktop UI can never widen helper permissions or drift from approval-core while enforcing hours, removal, and failed-refresh boundaries locally | Duplicate role tables in desktop UI (rejected because it can drift from `approval-core`) | Never without owner approval |
| Transition detection and single notice | Detect same-workspace transitions (`removed`, `role_reduced`, `hours_outside`, `hours_grant_revoked`, `sees_reduced`) in `helperAccess.ts` and deduplicate via a bounded `AccessNoticeTracker` (`MAX_NOTIFIED_TRANSITIONS = 64`) | Notifies strictly once per transition across refreshes and focus events, ignores cross-workspace switches, leaves unchanged owner views untouched, and re-arms only after genuine recovery | Toast on every refresh (rejected as noisy and violates single-notice requirement) | If the API adds push events for helper permission changes |
| Failed refresh behavior | Represent failed refresh explicitly (`refreshFailed: true`); show honest retry banner (`Banner` + `Button` from `@manut/ui-kit`), disable stale submit controls, and never emit a removal notice | Prevents falsely telling a helper they were removed on transient offline/5xx errors while ensuring no stale control can submit blindly | Treat failed refresh as removal (rejected as dishonest) or leave controls enabled (rejected as fail-open) | Never |
| Unauthorized pending edits and focus return | In `AskChange.tsx` (`ChangeEditor`), recheck `canEditApproval` synchronously before `changeAndSettle`, clear unauthorized pending drafts, dismiss the unauthorized edit form, and move focus safely via `focusIfLost` to the notice return button or parent handler | Prevents stale submits after role reduction, hours crossing, or removal without stealing focus if the user already moved to another field | Keep textarea editable until server 403 (rejected because unauthorized edits persist and surprise the user on submit) | When connected API supports in-place revision with live server push |
| `people.mine` optional `sees` decoding | Export `decodeHelperPlace` in `apps/desktop/src/runtime/http/people.ts` to decode optional `sees` fail-closed (`=== true` only) while omitting `sees` when absent | Backwards-compatible with older API payloads and existing tests while picking up live `sees` updates immediately when present | Require `sees` on `GET /v1/people/me` (rejected because it would reject responses from API versions that omit `sees`) | Once `GET /v1/people/me` always returns `sees` |
