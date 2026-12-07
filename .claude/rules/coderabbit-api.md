---
paths:
  - "apps/api/**/*.ts"
---

# The API: what CodeRabbit flags here

These add to `coderabbit-standard.md` for the Worker and its Durable Objects.

- **Compare and set after every await.** A store write that follows an `await` checks a version or a claim token, so a
  stale request cannot undo a newer one (a late disable must not delete a newer enable's alarm).
- **Scope is checked on the server.** A write carries its workspace id, and the server refuses it when that id does not
  match the session's.
- **Redact, then cut.** Redact the full text first and truncate after, so a cut cannot leave part of a secret. Test the
  awkward shapes: signed and spaced amounts, other currencies, Thai digits, a value under an id-named key.
- **Exports and searches are paged.** Never build a whole list in one response; cap the pages, entries and scan time per
  request, and bound a regex over a person's text.
- **Pushes and counts happen once.** A push, a summary or a counter keyed by a stable id is claimed before it is sent,
  and a retry finds the claim.
- **Days come from the zone.** Store instants in UTC and derive a day in the workspace's zone with a calendar library,
  allowing for zones that skip midnight. Order by a sequence number, not a timestamp.
