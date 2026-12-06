# Item 287: the asking questions the security reviews left, as the owner answered them on 6 Dec 2026

The owner's answers are in `docs/decisions/2026-12-06-owner-answers.md` ("yes to all"). Each rule below is one row of the
asking table or one fixed rule, with its test. None widens what goes without an ask.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 6 Dec 2026 | Item 287, rule 88: at Edits alone a check (a test run, a lint, a type check) asks, with no "Always allow in this project"; at every other level it is as before (alone). In practice, where every edit is a draft, it stays alone. The level's line in the four dictionaries says so | The owner's answer: at Edits alone an agent may edit a test but asks before running it. Any edited file a test imports runs too, so the rule is on the run, not on which file was edited. A kept rule for `pnpm test` would let the next edited test run alone, so none is offered. Below Edits alone every edit was asked about; above it the person let the project's commands run alone, so neither level changes | Claude, on the owner's answer | Remove `edits_alone` from `CHECK_ASKS` in `packages/member-grants/src/kit.ts` and set the `check` row back in `test/kit.test.ts` |
