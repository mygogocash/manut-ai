# Item 386a: a page for each member showing what they may do, as plain sentences

Step 7a of the team-first redesign (`docs/design/team-first/README.md`).

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 30 Dec 2026 | Export `WriteChoice`, `WRITE_CHOICES`, `offeredChoices`, and `memberPowerStates` from `@manut/member-grants` so write choices are strictly `["ask", "never"]` and read choices are `[]` at both type and runtime levels | Enforces a single source of truth across surfaces: send, post, pay, delete, and command powers can never offer an auto/allowed option, and read powers never offer a control | Claude | Remove the helpers in `packages/member-grants/src/powers.ts` |
| 30 Dec 2026 | Add a dedicated `mpow` i18n area across all five locales (`en`, `th`, `ja`, `ko`, `zh`) with complete plain sentences for every read power and both `ask` and `never` states of every write power | Keeps every member power readable as a whole plain sentence without concatenating fragments across locales, and isolates keys in their own area file | Claude | Remove `apps/desktop/src/i18n/*/mpow.ts` and their imports in `en.ts`, `th.ts`, `ja.ts`, `ko.ts`, `zh.ts` |
| 30 Dec 2026 | Render editable write powers on `MemberPage` as an accessible 2-button `radiogroup` (`Asks first` / `Never`) backed by `team.powers` and `team.setPower`, and fall back to static read-only plain sentences when the runtime returns `unknown_op` or `not_found` | Lets owners switch write powers directly on the member page wherever the runtime persists choices, never offers a non-working control on runtimes without persistence, and keeps read powers strictly control-free | Claude | Revert `apps/desktop/src/pages/MemberPage.tsx`, `memberPowers.ts`, and `memberPowers.css` |
