# The owner's answers of 6 Dec 2026: "yes to all"

At about 19:40 Bangkok time on 6 Dec the lead listed the questions that still waited on the owner, each with its
recommendation. The owner answered "yes to all". Each row below is one question, the answer, and what it unblocks in
`docs/plan.md`. Rows that need code are now `next` there and cite this file.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 6 Dec 2026 | 185 (the Notion Agent Brief): skipped, not used. Nothing is authorized in Notion and `CLAUDE.md` gets no link to it. Unblocks: row 185 is closed | The owner's "yes to all" to the lead's recommendation to drop it | The owner, recorded by Claude Sonnet (helper) | Reopen row 185 |
| 6 Dec 2026 | 305b (self-serve sign-up): a release build carries the production API origin and a nightly build the dev one (`MANUT_API_ORIGIN`); sign-ups stay invite-only until the owner sets a launch date; when they open, a self-serve team may use AI within a small free cap. The repository variable and the switches stay unset until the owner sets the date. Unblocks: the build wiring and the free cap's design in row 305b; no switch is turned on | The same answer. A launch date is the owner's alone (`CLAUDE.md`) | The owner | The owner changes an origin or the cap; the switches are unset today |
| 6 Dec 2026 | 111e (the phone and Windows): iPhone first, as chosen on 3 Dec (`docs/decisions/2026-12-03-owner-answers.md`). Windows on ARM, a Windows code-signing certificate and Android wait for demand. Unblocks: row 111e is closed as decided; rows 240 to 244 stay the iPhone work | The same answer | The owner | The owner asks for Windows on ARM, a certificate or Android |
| 6 Dec 2026 | 187 and 289 (the cloud outpost and its supervised trial on a real site): not now, after the pilot. Unblocks: both rows become `later` | The same answer; the outpost's cost and a real site are the owner's to approve once the pilot has run | The owner | Bring the rows back to `owner` when the pilot is done |
| 6 Dec 2026 | 99 (fonts): the system font by default, plus two or three to choose from. Unblocks: 99's fonts, built | The same answer | The owner | Change the list of fonts in the picker |
| 6 Dec 2026 | 199 (review of `.github/` changes): a `CODEOWNERS` line for `.github/**` naming the owner, and "Require review from code owners" on the Protect main ruleset. Unblocks: the `CODEOWNERS` file is code work for a later item; changing the ruleset is the owner's, in GitHub settings, and stays so | The same answer. A pull request that edits CI can shape the check that lets it merge | The owner | Remove the line, and untick the rule in Settings, Rules, Protect main |
| 6 Dec 2026 | 291 (the phone link): the relay's Workers Paid plan (about 5 USD a month) is approved. The consent sheet's sentence on who runs the relay and the Tailscale road's words still come to the owner for the Thai copy | The same answer. Spending money is the owner's call (`CLAUDE.md`) | The owner | Go back to the free plan; the relay's limits then apply |
| 6 Dec 2026 | 278i (saving from afar): the passkey is asked on every save, with no 15-minute window, and an approval names the exact action. Unblocks: 278j builds on this | The same answer | The owner | The owner asks for a window; it would be a new decision with its own test |
| 6 Dec 2026 | 278g (question 10): changing a role from afar is allowed, with a passkey each time naming the new role. Unblocks: row 278g | The same answer | The owner | Remove `set_role` from `REQUEST_TABLE` |
| 6 Dec 2026 | 278j (question 11): the browser page's editor is CodeMirror 6, pinned as the desktop's is. Unblocks: row 278j | The same answer | The owner | A later item swaps the editor |
| 6 Dec 2026 | 309b (what an agent may read; a question raised in item 309): no ask for an agent's reads inside the project folder; reads outside it still ask; files that look like they hold keys are always refused. Unblocks: row 309b | The same answer | The owner | Ask for reads inside the folder again, in the same table |
| 6 Dec 2026 | 308b (one vocabulary; a question raised in item 308): `./thread` becomes `./chat`; `./thread` keeps working as an old name for a while. Unblocks: the rename in row 308b | The same answer. The everyday word is chat | The owner | Keep `./thread` as the name |
| 6 Dec 2026 | 310b (the old-profile import; a question raised in item 310): offered once, and data comes over only on the person's yes; never automatic. Unblocks: row 310b, and the first-launch ChatGPT step of 311 once it lands | The same answer | The owner | The owner asks for another way |
| 6 Dec 2026 | 237k (operator sign-out): stays as built. Signing a helper's device out and a helper's grants are the owner's alone; there is no operator route for either | The same answer | The owner | Add an operator route, with its own ask |
| 6 Dec 2026 | 268b (a kept ACP lane's MCP servers): the approved servers are asked again when the lane is reopened; they are not seeded by name. Unblocks: row 268b | The same answer | The owner | Seed names only, as the other option of the row said |
| 6 Dec 2026 | 238i (Buddy's model for each team): dearer models are allowed. The default stays the cheap model; the person picks per team; every call counts against the team's cap in satang. Unblocks: row 238i | The same answer. Money stays integer satang | The owner | Drop the menu back to the one model |
| 6 Dec 2026 | 238j (pictures and PDFs to Buddy): yes, after a short cost design first: the worst cost held against the cap before each call. Unblocks: row 238j's design | The same answer | The owner | Refuse image and document blocks at the gateway |
| 6 Dec 2026 | 287 (the asking questions left by the security reviews): 88, at "edits alone" an agent may edit a test but asks before running it. 98, scripts in an agent's drawing do not run. 112, option allow-lists for what goes alone: yes. 118, a changed large file stays a pointer after an automatic pull. 132, Ultracode is off by default. Unblocks: row 287 as five rules | The same answer | The owner | Each is one rule in the asking table and its test |
| 6 Dec 2026 | 293 (the calls with no row): a developer's secrets live in the macOS keychain or the credential vault, never a file. A job stops when the person's plan is at its limit; it does not use the AI budget. `terraform plan`, `pulumi preview` and other commands that run the project's own code or reach the network are not reads, so they ask. After a rewind the chat comes back with the files. The Artifacts page's live states stay with the owner until launch, since going live reaches customers. Unblocks: row 293 as rules, except the Artifacts page | The same answer | The owner | Each is one rule |

## Still the owner's own hands-on steps, unchanged

These need the owner's hands, a real sign-in or a real device, and "yes to all" does not change them:

- 181 and 198: move the signing keys into the `release` environment.
- 243: the Apple App ID, the App Store Connect record and the APNs key.
- The first signed release, 0.1.2, and after it 141b and 153j.
- The hands-on checks 183, 184, 191, 193, 283, 284, 285, 286, 288, 290 and 292.
- 237c and 237d wait for the owner to allow the canvas read in an interactive session.
