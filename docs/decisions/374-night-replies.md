# 374: Night replies - 12-hour allowance cap and morning note copy

**Status:** Decided (22 Dec 2026)
**Item:** 374 (`#1091`), from `docs/decisions/2026-12-10-redesign-audit.md` and `docs/design/redesign/flows/more.md`

## Context

The night-replies redesign audit (`docs/decisions/2026-12-10-redesign-audit.md`, item 374) recorded two gaps against `docs/design/redesign/flows/more.md` (lines 345-365):

1. `grantAllowance` in `packages/approval-core/src/allowance.ts` checked only `fromMinute > toMinute`, permitting midnight-crossing windows up to 23 hours 59 minutes (for example `00:01` to `00:00`) where the flow specifies a 12-hour maximum (`720` minutes).
2. Manut's morning note (`night.replied`) only counted confirmed replies (`count`), so it could not report waiting replies ("Answered 2 last night. 1 is waiting for you."), quiet nights ("Nobody wrote last night."), or unconfirmed/failed replies in red words.

## Decisions

| Decision | Choice | Why | Alternatives considered | Revisit when |
| --- | --- | --- | --- | --- |
| 12-hour night-window cap | Enforce `(1440 - fromMinute) + toMinute <= 720` (`MAX_NIGHT_WINDOW_MINUTES`) via `isNightWindow` in `grantAllowance`, `inNightWindow`, API `allowable`, and desktop HTTP testkit | Keeps grant validation, offer eligibility (`@manut/member-grants`), routine `allowable`, and runtime enforcement fail-closed on one shared rule, including any legacy window wider than 12 hours | Check only in `grantAllowance` (rejected because `allowable` would show a switch that fails on click and legacy >12h allowances would remain active) | Never without owner approval |
| Morning-note feed schema | Keep one `night.replied` kind with optional `waiting` and `failed` count params merged on `nightReplyKey`, omitting zero `waiting` and `failed` | Merging quiet nights (`count: 0`), answered (`count`), waiting (`waiting`), and unconfirmed/failed (`failed`) onto the same `nightReplyKey` prevents duplicate or contradictory lines if a customer writes later in a quiet night, and preserves backwards compatibility with existing `night.replied` consumers | Add separate `night.quiet` and `night.waiting` feed kinds (rejected because a quiet run followed by a reply on the same night would emit contradictory posts and expand `UPDATE_KINDS` summary token budgets) | If the feed moves to per-night rollup records |
| Unconfirmed night-reply wording | Record `count: 0, failed: 1` when `sendAllowedReply` does not confirm delivery, and render red text ("couldn't be confirmed last night. Open to check.") inside the single post button | `sendAllowedReply` returns false for both refused and unknown delivery states; wording stays honest under CodeRabbit Rule 7 while surfacing failed replies in red (`var(--danger)`) inside one accessible button | Omit failed sends from the feed (rejected by `flows/more.md` Error state) or claim the reply definitely was not sent (rejected by Rule 7) | When `sendAllowedReply` distinguishes definitive refusal from unknown delivery |
| Daily summary aggregation | Count only confirmed `count` (> 0) in `dayCounts` for `night.replied` | Ensures quiet nights (`count: 0`) do not trigger paid daily-summary calls (`no_posts`) and unconfirmed/waiting replies are never misrepresented as answered | Count `night.replied` posts as 1 regardless of `count` (rejected because quiet nights would trigger empty summaries) | If daily summaries separately narrate waiting or failed counts |
| Mobile `FeedPost` and `FeedWords` compatibility | Keep `waiting` and `failed` optional on `FeedPost` and `mfeed.night.*` optional on `FeedWords`, with English fallbacks in `cloudReadsEn` | Desktop `mfeed` dictionaries supply all four locales (`en`, `ja`, `ko`, `zh`), `apps/phone` passes `mfeed.ts` directly, and hosts or tests with minimal `FeedWords` stay type-compatible | Require all new `mfeed.night.*` keys on `FeedWords` immediately (rejected as unnecessary breaking change for callers) | When mobile adopts full 4-locale dictionaries |
