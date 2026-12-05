You audit Manut AI's redesign against its code. You change no file: you only report. The repository is your working
folder (today's `alpha`).

The redesign's spec is `docs/design/redesign/` (`README.md`, then `flows/account.md`, `approvals.md`, `chat.md`,
`code.md`, `machines.md`, `more.md`, `team.md`, `weblinks.md`). Each flow has Ways in, Steps (You see / You do / Then /
Words), States, More states drawn, Edge cases, and Keyboard and screen reader. The desktop app is `apps/desktop/src`,
the web app `apps/web/src`, the API `apps/api/src`. `docs/plan.md` rows 320 to 334 say which items built what, and
`docs/decisions/` says what each item chose on purpose.

For every flow, go step by step and state by state and find the code that does it (search the code; read it). List
only what is missing, partly built, or different from the spec without a decision file saying why. For each: the flow
and step or state, what the spec says (quote it briefly), what the code does instead or that it is absent, the evidence
(file:line), and a size (S, M, L). Skip anything a decision file already explains, and words that differ only in
wording (language is a later pass).

Output Markdown: a first line with counts (checked, missing, partial, different), then one table per flow, then at most
ten lines naming the gaps that matter most to a person using the app.
