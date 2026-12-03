# `pilot/week-1` frozen (3 Dec 2026)

| Date | Decision | Why | By |
| --- | --- | --- | --- |
| 3 Dec 2026 | `pilot/week-1` is read-only: the ruleset "Freeze pilot" (id 28602524) restricts updates, deletion and non-fast-forward pushes, with no bypass. It stays at 2e330d38, where `alpha` started. | The owner's decision of 2 Dec: `alpha` replaces `pilot/week-1` as the one working branch, and pilot is frozen as it is. No pull request targeted it when the rule went on. | The other lead session, at the owner's word; recorded by Claude Opus, the lead |
| 3 Dec 2026 | Until the first release puts 195 on `main`: `main`'s Dependabot config can still open pull requests into pilot, which the lead retargets to `alpha` (`gh api -X PATCH repos/mygogocash/manut-ai/pulls/<n> -f base=alpha`); the nightly build, run from `main`'s copy, still reads pilot, sees no change and stops. Both move to alpha with that release. | `main` holds the old configuration until then. | Claude Opus, the lead |
