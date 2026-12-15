# Component reuse matrix

Item uxu01 · GitHub [#1109](https://github.com/mygogocash/manut-ai/issues/1109) ("UX U01 · Map prototype controls to the shared Manut UI kit") ·
roadmap #1106 · epic #1142 · milestone M0 of #1166.

**Status: draft for review.** It adds files under `docs/ux/m0/1109/` only, so it changes no app behaviour and adds no package, and it settles nothing: the Decision
column is a proposal for the owner.

**Inspected revision:** [`7b3b0ee71f3c14c26f3da0b813add099923a7df3`](https://github.com/mygogocash/manut-ai/tree/7b3b0ee71f3c14c26f3da0b813add099923a7df3),
the head of `alpha` when this page was written. `git fetch` on 2026-12-15 showed no later commit on `alpha` [A]. #1106 and #1109 link files at
`c80825305bf04794ac43446df72f8d60d1933f1f`; the paths this page reads are identical at both [A], and the only two files that differ in the whole repository
are `.github/actions/setup-workspace/action.yml` and `apps/desktop/src-tauri/Cargo.lock`. A path below opens at
`https://github.com/mygogocash/manut-ai/blob/7b3b0ee71f3c14c26f3da0b813add099923a7df3/<path>`.

**Labels.** No label: read from the source at that revision, with its path. `[A]`: an automated check run for this item (a script, a test run or a command, listed under
[Checks run](#checks-run); a driven browser is an automated check, never a person's observation). `[N]`: not measured, with the reason. A missing signal
is never counted as a pass: a cell that says "Not read [N]" is an evidence gap, and the gaps are listed under [Evidence gaps](#evidence-gaps).

Contents: [The answer](#the-answer) · [What is in this folder](#what-is-in-this-folder) · [Acceptance map](#acceptance-map-1109) ·
[What the kit covers by state](#what-the-kit-covers-by-state) · [The #1109 inventory](#the-1109-inventory-against-the-rows) · [The matrix](#the-matrix) ·
[Census](#census-counted-from-source-a) · [Proposed follow-ups](#proposed-follow-ups) · [#1166's table against the code](#1166s-reuse-table-against-the-code) ·
[Terms](#terms) · [Evidence gaps](#evidence-gaps) · [Open questions](#open-questions) · [Checks run](#checks-run)

## The answer

* **41 rows, three outcomes.** 25 surfaces are covered by a component that already exists (reuse as is), 10 need an extension of a shared component, and
  6 are named gaps. The Decision column says what to add. No row needs a package the repository does not already install, and none is proposed (R26 would
  add `react-markdown` and `remark-gfm`, which the desktop already uses, to another workspace's manifest; [references.md](references.md)).
* **The kit covers the six states #1109 asks about, unevenly.** Loading, empty, disabled and failure are drawn by kit components with tests; offline is a
  banner the host decides to show; reduced motion is browser-checked for the skeleton only. Details and gaps are in
  [What the kit covers by state](#what-the-kit-covers-by-state).
* **Three kit controls have no product user.** `Menu`, `Tabs` and `TextLink` are imported by no product file, while product files declare `role="menu"` in 16
  files, `role="tablist"` in 11 and `role="switch"` in 7 (files, counted as text [A]; see the [census](#census-counted-from-source-a)). For these, "reuse" means
  adoption work, not new code.
* **Dialogs are the largest gap in the kit** (R17). The kit has no Dialog or Sheet, there are two hand-built focus traps (the desktop's `useDialogFocus`
  and the phone's `keepTab`), and 55 product files declare a dialog role. Lifting the two traps into one kit module comes before any library.
* **Composer, messages, search, approvals and the diff: reuse as is** (R20 to R24, R27, R28, R30, R35, R36, R39), except the desktop approval card (R34), which
  extends with the send states the phone's card and the link page already draw. No verified gap is one an external
  composer or message library would fill. What #1166 asks to see before adopting one (Thai IME, cancellation, queued turns, streaming cost) is mostly `[N]`.
* **Answer formatting.** The desktop draws Markdown with `react-markdown` and `remark-gfm`, which are already installed, and has no element allow-list (R25).
  The phone and web draw plain text (R26, a named gap). Streamdown fails the product's own lookbehind scan and measured 182.5 KiB gzip against 49.4 KiB for the
  pair the desktop already ships (estimates [A]).
* **Editor and viewers.** The shared CodeMirror editor works in both themes in the web harness ([demo.md](demo.md) [A]). It has no read-only mode, so the
  desktop's plain `pre` viewer and the phone and web viewer cannot use it (R37, R38, R40): one extension serves three rows.
* **Charts and money.** Both are named gaps (R33, R32). Text totals and HTML bars stay; `formatMoney` knows only English, so a Thai money format is the
  owner's call before any chart shows money.
* **Thai is the thinnest evidence.** A text search of the tests found no component test that composes Thai through an input method. The one Thai run made here drove the
  editor in a browser: a Thai comment of 22 code points, inserted with `insertText`, arrived unchanged (a PASS line [A]); what Backspace removes from a Thai word was recorded in the same run and not judged
  (INFO lines); and `insertText` is not an input-method composition, so no composition was run [N]. The kit's own words are English until the Thai dictionary lands (#1009).

## What is in this folder

| Path | What it is |
| --- | --- |
| `README.md` | This page: the answer, the acceptance map, the matrix tables, the census, the gaps and the checks |
| `matrix.csv` | The reuse matrix, one row per surface, 17 columns. It is the one place the rows are written and the source of Tables A to D |
| `demo.md`, `evidence/` | The demonstration of an existing kit control and the shared editor in both themes: exact steps and four small pictures |
| `references.md` | The five libraries named in #1109 and three more from #1166, each set against a verified gap, with dated and sourced facts |
| `demo/capture-editor.mjs` | Drives the existing web harness `apps/web/e2e/machine-files.html` to capture the shared editor in both themes |
| `tools/csv.mjs`, `tools/revision.mjs` | The CSV reader that refuses a malformed matrix, and the pinned revision |
| `tools/build-tables.mjs` | Draws the matrix tables and the census block of this page from their sources (`--write`, `--check`, `--print`) |
| `tools/census.py` | Counts the kit imports and the hand-built look-alike controls in product code |
| `tools/measure-bundles.mjs` | Measures each candidate library's bundle size in a scratch folder outside the repository |
| `tools/check.mjs` | Checks paths, links, tables, forbidden text and scope; `--self-test` shows it fails on each fault it claims to catch |

These scripts sit under `docs/` on purpose. At the inspected revision `pnpm-workspace.yaml` lists only `apps/*` and `packages/*`, the root `test` script names
its Node test files one by one, and a text search of `.github/` and the `package.json` files finds no line that names this folder [A] (the command is under
[Checks run](#checks-run)), so no script here runs in `pnpm test` or in CI. Nothing was added under `apps/desktop/e2e/`, where CI's shards pick specs up. The root
`test` script does list one script under `docs/` (`docs/perf-baseline/pw-top.test.mjs`), so `tools/check.mjs --self-test` could be wired in the same way; that needs
a change to the root `package.json`, which this item does not make (the pull request names it for the owner). Re-run them by hand (commands under
[Checks run](#checks-run)).

**How a row was made.** (1) Name the component the design uses in the kit's own README and gallery. (2) Count its product users with `tools/census.py`, which
counts files that import it, as text. (3) Read its source for states, keys and roles. (4) Find the test that names it, by a text search of the tests (`git grep -l -w <Name> <revision> -- '*.test.ts' '*.test.tsx' '*.spec.ts' '*.spec.tsx'`), where a hit
that is a comment, a mock or another component of the same name is read and said so in the row: "none" means no test name was found, not that the behaviour is untested. (5) Record the decision. The surfaces are the seven #1109 inventories (composer, answer
formatting, switches, progress, charts, search, editor) and what the rest of the design needs from the same kit (menus, messages, approvals, dialogs, icons),
with names taken from the design spec (`docs/design/redesign`) and the kit gallery. The private prototype is not in this repository: only its library
versions were taken, for [references.md](references.md), and its timings and scripted actions are not used as evidence.

## Acceptance map (#1109)

| Where #1109 or #1106 asks | Where it is met here | Status |
| --- | --- | --- |
| AC1: list what the current UI kit covers, including loading, empty, disabled, failure, offline and reduced-motion behavior | [What the kit covers by state](#what-the-kit-covers-by-state), Table B, and the kit's 14 test files (136 tests, run [A]) | Met. Gaps are in that table's last column: offline is the host's to detect, and reduced motion is browser-checked for the skeleton only |
| AC2: use existing code and test fixtures; deliver a reuse matrix and no new runtime packages | `matrix.csv` and Tables A to D. Fixtures used: the kit gallery (`apps/desktop/e2e/kit.html`, `apps/desktop/e2e/kit-gallery.tsx`, `apps/desktop/e2e/kit-gallery.spec.ts`) and the web files harness (`apps/web/e2e/machine-files.html`). `tools/check.mjs` fails when a file outside this folder is changed or new in the checkout, compared with the inspected revision, so a changed `package.json` or lockfile is caught | Met |
| AC3: attach the reproducible checklist or decision table, link the inspected revision, mark missing evidence | `matrix.csv` with the `tools/` commands is the reproducible checklist; the revision is linked at the top; `[N]` marks 52 gaps in 30 of the 41 rows ([Evidence gaps](#evidence-gaps)) | Met |
| Verification: a source path, relevant states, focus behavior and test owner for each | Columns `source`, `states_covered`, `states_lacking`, `focus_keyboard` and `test_owner`. `tools/csv.mjs` refuses an empty cell, so each row says what was found or "Not read [N]" | Met for presence. 9 cells say "Not read", which is a gap and not a pass |
| Verification: demonstrate an existing kit control and the shared editor in both themes | [demo.md](demo.md) and `evidence/` | Met [A]: the kit's controls (gallery spec, 8 of 8) and the shared editor in the web harness. The desktop's own file-editor spec and any real device were not run [N] |
| Verification: record missing behavior and costs before proposing a dependency | The `states_lacking` column and [references.md](references.md) (size, licence, maintenance, fallback) | Met. No dependency is proposed. Costs are estimates from a scratch esbuild build, and start-up cost was not measured [N] |
| #1106: keyboard and touch paths | Table C | Read from source only; no touch device was used [N] |
| #1106: screen-reader announcements | Table C | Roles, names and live regions read from source; no screen reader was run [N] |
| #1106: both themes, small windows | [demo.md](demo.md) | The kit's controls and the editor in both themes [A]; the editor at 430 by 720 [A]; other surfaces not run [N] |
| #1106: supported translations | Table C, "Thai input" | Thai only. The kit's own words are English until the Thai dictionary lands (#1009). Japanese, Korean and Chinese were not checked [N] |
| #1106: device-only gaps recorded explicitly | [Evidence gaps](#evidence-gaps) | Met |
| #1106: a production UI library still needs a separate decision | [references.md](references.md), "What must be true before a dependency is proposed" | Met: libraries are references only |
| Related: the More flow spec named in #1109, and the related tickets | The table and paragraph after [The #1109 inventory](#the-1109-inventory-against-the-rows) | Read in part [N]. Two kit gaps follow from the spec: `Menu` has no Shift+F10 key, and a filter chip is not a radio group (`Chip` against `Segmented`). Tickets that own overlapping work are in the matrix's "Existing owner" column; #1133 is in the paragraph after the table |

## What the kit covers by state

Acceptance criterion 1. The kit is `packages/ui-kit` (its README lists the exports). "Checked by" names what runs, with `[A]` where it was run for this item.

| State | What the kit has, and where | Checked by | Not covered |
| --- | --- | --- | --- |
| Loading | `Skeleton` (`packages/ui-kit/src/Skeleton.tsx`) draws nothing for 0.2 s, then plain blocks, tells a screen reader once after 1 s what is loading, and shows a "still loading" line after 10 s. `Spinner`. A busy state on `Button`, `IconButton`, `Field` and `Switch` that keeps their size (R01 to R04, R15) | `packages/ui-kit/test/States.test.tsx`; the gallery spec's fake-clock test of the three delays [A] | A progress value (R31; `Progress` is the desktop's). No kit test names `Spinner` or `IconButton` [A]. Kit words are English |
| Empty | `EmptyState`: a face, a heading at a chosen level, one line and one action (R14). The gallery draws an "Empty" pattern | `States.test.tsx`; the gallery spec does not assert the nine state patterns (read from the spec) | "No results" and "filtered out" wording is the caller's |
| Disabled | `Button`, `Switch`, `Checkbox`, `Chip`, `Segmented` (each option and the whole group), `Field`, `TextLink`, `Menu` items and `Tabs`. A control can say why (`why`) and stay reachable by keyboard, and the reason is read with it (R01, R04, R07, R10) | Per-control tests (Button 13, Choices 10, Switch 7, Menu 10, Tabs 7, Field 9 [A]); the gallery spec draws a Disabled cell for each control that can be disabled, in both themes [A] | `Checkbox` has no busy, reason or indeterminate state (R05); `Tabs` has no per-option reason (R09) |
| Failure | `Banner` tone `bad`: an icon beside the words, one action, said once, and an urgent one interrupts (R13). `Field` shows its error after blur or on demand (R03). `Button` can be refused with a reason | `States.test.tsx`, `Field.test.tsx`; the gallery draws "Error" and "Field with an error" | No error or retry toast: a Banner carries it (R12). An unknown outcome (the request went out and the answer was lost) has no state of its own: a `Tag` in the `wait` tone with the word carries it (R08), as the Activity page draws it by hand. Plan row 363 names Sending, a refused send with Copy the text and Sent with its time for the desktop card, and does not name Not confirmed (R34) |
| Offline | `Banner` tone `warn`, and the gallery's "Offline" pattern. The kit has no connectivity detection: the only matches for `onLine` or `offline` in `packages/ui-kit/src` are comments in `Banner.tsx` [A], so the host decides when to show it. The desktop composer disables itself with a placeholder (R20) | `States.test.tsx` (Banner) | A card that is read-only offline is drawn by each host and not by the kit (R34, R36 and the phone's card). Offline behaviour of `Menu`, the palette and the phone search was not read [N] |
| Reduced motion | `prefersReducedMotion()` for code: `useLeaving` skips the leave fade of `Popover` and `Toast`. `motion.css` ends the moves it defines at once and `controls.css` says what the still frame looks like (the skeleton stands as plain blocks) | `motion.test.ts`, `Popover.test.tsx` and `Toast.test.tsx` stub the media query; `hoverHygiene.test.ts` asserts `motion.css` keeps its rule; the gallery spec checks the skeleton blocks are plain with reduced motion [A] | The spinner's and the busy ring's stillness was read from `motion.css` and not run [N]. `apps/phone/src/main.tsx` loads `app.css` (line 482 removes animations) and `motion.css` (ends them at once, and says it never turns moves off itself) together; which rule decides on a given element was not measured [N]. Product code outside the kit was not read for reduced motion (R22, R23) [N] |

## The #1109 inventory against the rows

| #1109 inventory item | Rows | Outcome |
| --- | --- | --- |
| Composer | R20 (desktop), R21 (phone), R02 (send button) | Reuse as is; no verified gap an external library would fill |
| Answer formatting | R25, R26, R24 | Extend (an element allow-list); a named gap on the phone and web |
| Switches | R04, R05, R07 | Reuse as is; the 7 hand-built switches stay until their pages move |
| Progress | R31, R15 | Extend: move `Progress` into the kit |
| Charts | R33, R32 | Named gap; text totals and HTML bars stay |
| Search | R27, R28, R29, R30 | Reuse as is, except the search field's clear button (extend `Field`) |
| Editor | R40, R37, R38, R39 | Extend: a read-only mode; the diff is its own component |

Reuse as is (25): R01 to R09, R12 to R16, R20 to R24, R27, R28, R30, R35, R36, R39. Extend the shared component (10): R10, R11, R25, R29, R31, R34, R37, R38, R40,
R41. Named gap (6): R17 to R19, R26, R32, R33.

**The More flow spec.** #1109 names `docs/design/redesign/flows/more.md`. Its state lists, keyboard lines and control names were read for this item, as a filtered
reading and not line by line [N]. What it asks of the kit, and where the kit stops:

| The spec asks for | The kit or the product has | Rows |
| --- | --- | --- |
| Empty, loading, error, offline and no-permission states on each More page, with "Try again" on an error | `EmptyState`, `Skeleton` rows, `Banner` with one action, and a control disabled with a reason | R14, R15, R13, R01, R10 |
| "Switch, mid-save: a ring by the switch" | The `Switch` busy ring | R04 |
| A "Saved" toast, and "Gone, with Undo for 8s" | The toast shelf: 4 s, or 8 s with Undo | R12 |
| "More is a menu button; Esc closes and returns focus to it" | `Menu`: Escape returns focus to the trigger | R10 |
| "Shift+F10 opens the row menu" (Artifacts) | Not in `Menu`, which opens on Enter, Space and the arrow keys only: an extension | R10 |
| "Each [filter chip] opens a small menu" (Activity) | `Menu` has an icon or a quiet-button trigger, not a chip | R10, R06 |
| "The filter chips are a radio group" (Artifacts) | `Chip` is a pressed-state button; the radio group is `Segmented` | R06, R07 |
| "The list is a listbox" (Artifacts) | No kit listbox; 10 desktop files draw their own | R19 |

**Related tickets.** #1133 (check an MCP tool configuration before saving it) needs a field error, a busy or refused button and a result banner, which `Field`,
`Button` and `Banner` cover (R03, R01, R13); its authorisation step belongs to the approval rows (R34 to R36). The MCP form itself was not read [N].

**The states table of #1108.** The #1108 deliverable (draft PR #1169, read at its head `d0ef01d4d407` on 2026-12-15, a revision later than the inspected one) says in
its open questions for the lead that the kit's status control would need the states of its rows DSP-01 to DSP-06 kept apart, and an offline, read-only state for a
card. Read against the code, the kit's controls already carry what a person sees and the gap is on the desktop card, so R08 and R13 stay "reuse as is" and R34
changes to "extend the shared component":

* **Status tag (R08).** The six send states can be drawn in four of the `Tag`'s five tones (work for DSP-01 and DSP-02, ok for DSP-03, bad for DSP-04, wait for
  DSP-05 and DSP-06; the table sets no look). The word tells DSP-01 from DSP-02, and the table gives DSP-05 and DSP-06 the same words, so a `Tag` needs no sixth
  tone. The link page already draws the four looks by hand (Sending, Sent, Failed, Not sure) and the Activity page draws three (Sent, Failed, Not confirmed). A `Tag`
  does not announce a change, so a state that changes under the person, such as Sending to Sent, needs a live region from its host.
* **Banner (R13).** A `Banner` is a state that lasts at the top of a column, one at a time (its header comment). It fits the owner app's and the link page's
  offline notes (MODE-08, MODE-09), which are banner markup drawn by hand, and does not fit a line inside each of several cards.
* **Approval card (R34).** The kit has no card component (its `OWNER_CARD` is only a padding style), so a card's read-only state stays with each host: the desktop's note says Connect to answer this (MODE-04), the
  phone's card offers no buttons while it cannot answer, and the link page switches both answers off (MODE-09). What the desktop card lacks is the send states
  themselves: Sending, Sent with its time, a refused send on the card and Not confirmed. Plan row 363 names all of them but Not confirmed, which the table places
  under #1153 and #1105.

The table was a draft when read and may change [N].

**The Practice label.** #1111 asks for a clear Practice label through edit, review and completion, and the journey baseline of #1107 (draft PR #1171, read at its head
`b16a3afd65fe`, step A22) found "Practice mode" only on the desktop sidebar's line (`apps/desktop/src/i18n/en/mode.ts`), so this page proposes the kit's `Banner` in the
`info` tone at the top of the column while the person is in Practice, as the link page and the owner app already draw their Practice note by hand (`apps/web/src/ui/link.tsx`,
`apps/web/src/app/OwnerApp.tsx`), with a `Tag` on the card itself where the banner is out of view or another banner has taken its place (a `Banner` is one at a time); this is
a proposal that was not tried on a built screen [N], and it adds no row because the label is outside the #1109 inventory.

## The matrix

Drawn from [matrix.csv](matrix.csv) by `tools/build-tables.mjs`; do not edit the block by hand. The four tables split the 17 columns so each can be read. Each
cell is a finding at the inspected revision, "Not applicable", or a statement of what was not read (`[N]`); `tools/csv.mjs` refuses an empty cell. A "none found" in "Existing owner" means no plan row or ticket for the
overlapping work was found by reading the plan rows and tickets named in this page, not that none exists. A path in a cell is a path at the inspected revision;
a bare file name (for instance `pages/TeamPeople.tsx`) is a path under the workspace named in the same cell.

<!-- matrix:begin (drawn from matrix.csv by tools/build-tables.mjs; edit the CSV, not this block) -->

### Table A: what each surface uses, where it is used, and the decision

| ID | Group | Surface in the design | Existing component | Source path | Used today | Decision | What to add, or why not |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R01 | Kit control | Buttons: primary, secondary, quiet, danger | Button (kinds primary, secondary, quiet, danger, icon, send) | `packages/ui-kit/src/Button.tsx` | 53 product files import it: desktop 32, mobile-ui 19, web 1, phone 1 [A] | reuse as is | Map each design button to one of the four kinds; add no button. |
| R02 | Kit control | Icon-only and send buttons | IconButton (the desktop passes it on through `apps/desktop/src/ui`); Button kind send | `packages/ui-kit/src/IconButton.tsx`<br>`packages/ui-kit/src/Button.tsx` | IconButton tag in 13 desktop files; no product file uses kind send (the two composers draw their own send buttons) [A] | reuse as is | Keep one icon button. Add a kit test for IconButton when it next changes. The composers' send buttons are decided in R20 and R21. |
| R03 | Kit control | Text field with label, help, error and a character limit | Field (also charCount) | `packages/ui-kit/src/Field.tsx` | 6 product files: desktop pages/AddMember.tsx and pages/TeamPeople.tsx, mobile-ui 4 [A] | reuse as is | Forms use it as is. Search needs are R29; composer needs are R20 and R21. |
| R04 | Kit control | Switch (a setting that changes at once) | Switch (role switch, 44 by 28) | `packages/ui-kit/src/Switch.tsx` | 4 product files: desktop pages/TeamPeople.tsx, mobile-ui 3; 7 other product files draw their own role=switch [A] | reuse as is | A design switch maps to this one; Base UI's Switch would duplicate it (references.md). Decision 321 left the pages' own .pg-tog toggles alone, so moving the 7 hand-built switches is separate work. |
| R05 | Kit control | Checkbox (Remember me, pick several) | Checkbox (native input) | `packages/ui-kit/src/Checkbox.tsx` | 1 product file: mobile-ui controls/SitesPage.tsx [A] | reuse as is | Use for multi-select lists; extend with a busy and reason state only when a row needs it. |
| R06 | Kit control | Chip: a filter, a choice or a value | Chip | `packages/ui-kit/src/Chip.tsx` | 4 desktop files: code/LanePane.tsx, code/Lanes.tsx, code/NextStep.tsx, pages/TeamPeople.tsx [A] | reuse as is | Map a design chip to it. |
| R07 | Kit control | Segmented choice (Short or Normal, a view switch) | Segmented (Modes with the arrows on) and Modes | `packages/ui-kit/src/Segmented.tsx`<br>`packages/ui-kit/src/Modes.tsx` | Segmented in desktop pages/HomePage.tsx and mobile-ui settings/SettingsSheet.tsx; Modes in desktop settings/window/controls.tsx, and the Modes tag in 20 desktop files through `apps/desktop/src/ui` [A] | reuse as is | Use Segmented for two-way and three-way switches such as Short or Normal. |
| R08 | Kit control | Status tag: a word and a dot (Working, Waiting for you, Done, Failed, Paused) | Tag (tones work, wait, ok, bad, idle) | `packages/ui-kit/src/Tag.tsx` | 8 product files: desktop 4 (canvas/JobCanvas.tsx, code/LaneTag.tsx, pages/MemberPage.tsx, pages/teamParts.tsx), mobile-ui 4 [A] | reuse as is | Words come from `docs/design/redesign/flows/words.html`; the PRD's proposed Thai terms are listed in README.md and are not applied. The six send states of the states table of #1108 (DSP-01 to DSP-06) need no sixth tone: they can be drawn in four of the five tones (work for DSP-01 and DSP-02, ok for DSP-03, bad for DSP-04, wait for DSP-05 and DSP-06; the table sets no look), the word tells DSP-01 from DSP-02, and the table gives DSP-05 and DSP-06 the same words, Not confirmed. The Activity page already draws Sent, Not confirmed and Failed by hand in green, amber and red and says an outcome nobody can confirm is neither failed nor done (`apps/desktop/src/pages/ActivityPage.tsx`), which a Tag carries by tone and word. The link page draws its Sending, Sent, Declined, Expired, Failed and Not sure tags by hand in the same looks (`apps/web/src/approve/ApprovePage.tsx`), so adoption is the work. The host chooses the tone and adds the live region. |
| R09 | Kit control | Tabs (Memory or Skills) | Tabs and TabPanel | `packages/ui-kit/src/Tabs.tsx` | No product importer; only `apps/desktop/e2e/kit-gallery.tsx` draws the kit's Tabs (`apps/web/src/app/OwnerApp.tsx` defines and draws a Tabs of its own); 11 product files draw their own role=tablist [A] | reuse as is | Use for new tab rows. Which of the 10 desktop tablists it can replace was not measured [N]; closable or overflowing tabs would be an extension that no row here needs yet. |
| R10 | Kit control | Action menu (the dots on a row), account menu, context menu | Menu (menu button, role menu and menuitem) | `packages/ui-kit/src/Menu.tsx`<br>`packages/ui-kit/src/Popover.tsx` | No product importer; only the kit gallery draws it; 16 product files hand-build role=menu (desktop 15, mobile-ui 1) and 25 role=menuitem [A] | extend the shared component | Add only what a row needs: a submenu or step view, checkable and radio items, point-anchored opening, the Shift+F10 key that more.md asks for on the Artifacts list, extra separators. Reading the 16 hand-built menus to confirm each feature is the first step (not all were read [N]). Base UI's Menu measured 60.1 KiB gzip against the kit's 2.1 (references.md). |
| R11 | Kit control | Anchored popover (small panel by its trigger) | Popover (the base of Menu) | `packages/ui-kit/src/Popover.tsx` | Popover tag in 17 desktop files through `apps/desktop/src/ui` [A] | extend the shared component | Add an opt-in focus move-in and return, and a pointer-event close, only after a measured phone check [N]. |
| R12 | Kit control | Toast (Saved, Sent, Removed with Undo) | ToastShelf and useToasts; the desktop shelf is `apps/desktop/src/ui/toasts.tsx` | `packages/ui-kit/src/Toast.tsx`<br>`apps/desktop/src/ui/toasts.tsx` | 3 product files import ToastShelf: desktop chat/parts/Composer.tsx and ui/toasts.tsx, mobile-ui frame/PhoneFrame.tsx [A] | reuse as is | Use for confirmations such as Saved, Sent and Removed with Undo. |
| R13 | Kit control | Banner (Offline, could not load, Back online, paused) | Banner (tones warn, bad, info, ok) | `packages/ui-kit/src/Banner.tsx` | 12 product files: desktop 8, mobile-ui 4 [A] | reuse as is | Use for offline, partial and failure that last for a page or a column: a state, its words and one button. The owner app's offline note is that kind and is drawn by hand as banner markup with role status near the top of the column (`apps/web/src/app/OwnerApp.tsx`; row MODE-08 of the states table of #1108), and so is the link page's (MODE-09, R36). It is not the line inside each approval card: the desktop's read-only note (MODE-04, Connect to answer this) and the outcome line belong to R34's extension, and the phone's card draws its outcome line as banner markup by hand with role status (`packages/mobile-ui/src/cloud/AskCard.tsx`). |
| R14 | Kit control | Empty state (Nothing made yet) | EmptyState | `packages/ui-kit/src/EmptyState.tsx` | 2 product files: desktop pages/HomePage.tsx, mobile-ui frame/Pages.tsx [A] | reuse as is | Use for each empty list a row names. |
| R15 | Kit control | Loading (skeleton, spinner, still loading line) | Skeleton and Spinner; mobile-ui draws Pulse and Loading from owner.tsx | `packages/ui-kit/src/Skeleton.tsx`<br>`packages/ui-kit/src/Spinner.tsx`<br>`packages/ui-kit/src/owner.tsx` | Skeleton in 9 files, Pulse in 9 and Loading in 2 (mobile-ui files that import them from the kit; the web's files take Pulse, Loading and Notice through `apps/web/src/ui/owner.tsx`, which the count does not follow [N]), Spinner imported in 5 desktop files and drawn as a tag in 22 [A] | reuse as is | Use for each wait a row names. |
| R16 | Kit control | Inline link (Open chat) | TextLink | `packages/ui-kit/src/TextLink.tsx` | No product importer; only the kit gallery draws it [A] | reuse as is | Adopt when a link is next drawn. The chat's own links are LinkChip in R25. |
| R17 | Kit gap | Confirm dialog and modal sheet (ask, share, remove, delete) | None in the kit; desktop ConfirmDialog with useDialogFocus; mobile-ui AskSheet with keepTab | `apps/desktop/src/ui/ConfirmDialog.tsx`<br>`packages/mobile-ui/src/frame/AskSheet.tsx` | ConfirmDialog in 6 desktop files; role dialog or alertdialog declared in 55 product files (desktop 42, mobile-ui 8, web 5) and aria-modal in 34; 11 desktop product files compare the key with Tab themselves, and mobile-ui has one keepTab trap defined in AskSheet.tsx and reused by seven files [A] | named gap | Lift useDialogFocus and keepTab into one kit module and give the kit a Dialog and a phone Sheet before any library is considered (Base UI Dialog measured 23.3 KiB gzip, references.md). |
| R18 | Kit gap | Tooltip or hint on hover and focus | None; title attributes on IconButton, and why on Menu items | `packages/ui-kit/src/IconButton.tsx`<br>`docs/decisions/321-redesign-tokens.md` | No role=tooltip and no dialog element in product source [A] | named gap | Keep visible reasons. If a row needs a rich hint, build it on Popover with focus and Escape rules, not a library. Decision 321 recorded that no Tooltip control was built. |
| R19 | Kit gap | Select, listbox and combobox (model picker, pickers) | None in the kit; 10 desktop files draw role listbox and 2 role combobox | `apps/desktop/src/palette/Palette.tsx` | Desktop only [A] | named gap | None of the seven surfaces #1109 inventories needs a new Select. Reuse Palette's pattern if one appears; do not add a library for it. |
| R20 | Chat | Composer on the desktop: write, send, stop, attach, voice, mentions | Composer (native autosizing textarea with the composing() guard) | `apps/desktop/src/chat/parts/Composer.tsx`<br>`apps/desktop/src/lib/ime.ts` | Desktop chat and Home; 1551 lines; imports only ToastShelf and useToasts from the kit [A] | reuse as is | Keep this composer and the conversation store. No verified gap in IME guard, stop, queue, drafts or limits is one assistant-ui would fill (references.md); to prove a Thai gap, write the composition test first. Send, mic and attach stay the composer's own buttons until a row needs a kit kind. |
| R21 | Chat | Composer on the phone: write, send, mic | Composer (48pt pill, MESSAGE_MAX 32000) | `packages/mobile-ui/src/chat/Composer.tsx` | Phone and web chat; 149 lines, no kit control imported [A] | reuse as is | Keep the phone composer; it has its own send rules. Whether the phone should share the desktop's composition guard is an open question in README.md. |
| R22 | Chat | Messages: your message, the answer, answer actions, a failed row | Bubble, Timeline and Typing | `apps/desktop/src/chat/parts/Bubble.tsx`<br>`apps/desktop/src/chat/parts/Timeline.tsx`<br>`apps/desktop/src/chat/parts/Typing.tsx` | Desktop chat timeline | reuse as is | Keep the conversation store and these parts. assistant-ui's message primitives would replace code that already has the answer actions, keys, retry and polite finish (references.md). |
| R23 | Chat | Messages on the phone and web | ChatPage and the pc-bubble rows | `packages/mobile-ui/src/frame/ChatPage.tsx`<br>`packages/mobile-ui/src/chat/model.ts` | Phone and web chat (mobile-ui) | reuse as is | Keep; answer formatting is the gap in R26. |
| R24 | Chat | Streaming answer and the working state | Bubble (streaming flag) passing partial text to Markdown; Typing | `apps/desktop/src/chat/parts/Bubble.tsx`<br>`apps/desktop/src/chat/parts/Markdown.tsx` | Desktop chat | reuse as is | Keep. Streamdown 2.8.3 fails the product's own lookbehind scan and measured 182.5 KiB gzip (references.md); measure the real streaming cost first [N]. |
| R25 | Chat | Answer formatting: Markdown, tables, code, links, mentions | MarkdownRender (react-markdown with remark-gfm, term links and mentions) behind the lazy Markdown | `apps/desktop/src/chat/parts/Markdown.tsx`<br>`apps/desktop/src/chat/parts/MarkdownRender.tsx`<br>`apps/desktop/src/chat/parts/remarkTermLinks.ts` | Desktop bubbles, approval cards, asks, task parts, run drawer and the read-only file view [A] | extend the shared component | Add an optional element allow-list so approval cards, asks and phone answers can limit what a message draws (#1166 asks to restrict permitted elements and links); decide image handling first. react-markdown 10.1.0 and remark-gfm 4.0.1 are already installed and are not a new package. |
| R26 | Chat gap | Answer formatting on the phone and web | None: mobile-ui, web and phone have no Markdown renderer or dependency | `packages/mobile-ui/src/frame/ChatPage.tsx` | Plain text in the phone and web chat [A] | named gap | Lift the desktop renderer's pure parts (plugins, link policy) into a shared package, or load the same react-markdown pair lazily in mobile-ui (measured 49.4 KiB gzip; the lookbehind scan fails unless the repo's patched mdast-util-gfm-autolink-literal is used, references.md). No new package is proposed here. |
| R27 | Search | Command and file search (Cmd+K) | Palette | `apps/desktop/src/palette/Palette.tsx` | Desktop | reuse as is | Keep. A search that is only a field is R29. |
| R28 | Search | Find in this chat | ChatFind | `apps/desktop/src/chat/find/ChatFind.tsx` | Desktop chat | reuse as is | Keep; finding older messages is #1131. |
| R29 | Search | Search field with a clear button | Field with type search (no clear button) | `packages/ui-kit/src/Field.tsx` | 11 product files draw their own input type=search (desktop 9, web 1, mobile-ui 1); none of them imports the kit Field [A] | extend the shared component | Add an optional clear button to Field type search (named, 44px press area, Escape clears, focus stays, safe during IME composition). React Aria's SearchField measured 18.7 KiB gzip and would duplicate Field (references.md). |
| R30 | Search | Search on the phone | SearchOverlay | `packages/mobile-ui/src/settings/SearchOverlay.tsx` | Phone and web | reuse as is | Keep. |
| R31 | Progress | Progress bar (Updating, Spending, Working) | Progress (role progressbar; its header comment says it never loops); five other product files write role=progressbar by hand | `apps/desktop/src/ui/Progress.tsx` | Progress tag in 2 desktop files (jobs/HelperRunCard.tsx, chatgpt/Chatgpt.tsx); 5 product files declare role=progressbar by hand: desktop settings/UpdatesPage.tsx, code/NewProject.tsx, code/OwnerWork.tsx, chatgpt/Chatgpt.tsx and web ops/ModelSpendView.tsx [A] | extend the shared component | Move Progress into the kit and use it for the hand-built bars. Base UI's Progress measured 7.1 KiB gzip with its Switch and adds nothing the 31-line component lacks (references.md). |
| R32 | Progress | Receipt rows and money | ReceiptPage (a real table) and formatMoney | `apps/web/src/receipt/ReceiptPage.tsx`<br>`packages/format/src/index.ts` | Web receipt page | named gap | A Thai locale for formatMoney is a decision for the owner before any chart or receipt shows localized money. |
| R33 | Progress | Charts (a sales or usage chart) | None: no chart package in the 30 package.json files, and no chart component by file name [A] | `apps/web/src/ops/ModelSpendView.tsx` | Usage and spend are plain HTML bars [A] | named gap | Keep text totals and HTML bars. A chart is a deferred, lazily loaded chunk only if a reporting surface needs more than bars; Recharts measured 122.4 KiB gzip for one bar chart (references.md). No reporting surface was found to test against [N]. |
| R34 | Approvals | Approval card on the desktop | Cards slot (role group named by the title) | `apps/desktop/src/chat/cards/Cards.slot.tsx` | Desktop chat | extend the shared component | Extend the card with the send states the phone's card (`packages/mobile-ui/src/cloud/AskCard.tsx`, shared with the web app and not a row of its own) and the link page (R36) already draw: Sending, Sent, Didn't send, Not confirmed and who answered it, each in its own words and tone and announced politely, and add the time on Sent and Copy the text beside a refused send. Plan row 363 owns all but Not confirmed, and the words come from the states table of #1108 (DSP-02 to DSP-06) and `docs/design/redesign/flows/words.html`. Whether the outcome line moves into the kit, where the phone's card and the link page build it by hand as banner and tag markup, is for that item to decide. The repository rule (CLAUDE.md) is that each send, post, payment and delete goes through `packages/approval-core`; this matrix adds no second path. |
| R35 | Approvals | Approval sheet on the phone | AskSheet | `packages/mobile-ui/src/frame/AskSheet.tsx` | Phone and web | reuse as is | Keep; the trap is the one to lift in R17. |
| R36 | Approvals | Approval link page (opened from a message) | ApprovePage | `apps/web/src/approve/ApprovePage.tsx` | Web | reuse as is | Keep. |
| R37 | Code | Read-only source viewer on the desktop | ReadOnlyFile (a pre element) | `apps/desktop/src/code/ReadOnlyFile.tsx` | Desktop file view | extend the shared component | Give @manut/code-editor a read-only mode (readOnly set, aria-readonly, line numbers, highlighting, no focus taken on mount) and use it here and in R38. |
| R38 | Code | Source viewer on the phone and web | RemoteFileView and RemoteFileEditor | `packages/mobile-ui/src/mac/Files.tsx` | Phone and web files card | extend the shared component | Same read-only mode as R37. |
| R39 | Code | Diff of a change | PaneDiffView and DiffView | `apps/desktop/src/code/PaneDiff.tsx`<br>`apps/desktop/src/chat/activity/Work.tsx` | Desktop code panel and the chat's work card | reuse as is | Plan row 367 owns the file column with M, A and D marks and the spoken added and removed lines; the kit needs nothing. |
| R40 | Code | Editor | CodeMirrorFile in @manut/code-editor (default export) | `packages/code-editor/src/index.tsx` | Desktop (code/CodeMirrorFile.tsx, code/FileEditor.tsx), mobile-ui and web (mac/Files.tsx) | extend the shared component | Add the read-only mode (R37), an optional line wrap, no focus steal for viewers, a visible hint for Escape then Tab, and a Thai composition test. |
| R41 | Cross-cutting | Icons | Three hand-drawn sets: desktop Icon (16-unit grid), mobile-ui icons (24-unit grid), kit marks | `apps/desktop/src/ui/icons.tsx`<br>`packages/mobile-ui/src/frame/icons.tsx`<br>`packages/ui-kit/src/marks.tsx` | Desktop 108 named drawings, mobile-ui 26 exports, kit 5 line icons and a brand mark [A] | extend the shared component | Draw the six missing meanings in the existing sets. Lucide would sit beside 134 hand-drawn icons in two sets and bring an ISC licence with an MIT notice for icons derived from Feather (references.md); it is not needed. |

### Table B: states covered and lacking

| ID | Surface in the design | Covered (loading, empty, disabled, error, offline, fallback, reduced motion) | Lacking |
| --- | --- | --- | --- |
| R01 | Buttons: primary, secondary, quiet, danger | disabled; refused with a reason (why); busy with busyLabel, width kept; reduced motion (spinner stands still) | empty, error, offline and fallback do not apply to a control; callers decide when to disable |
| R02 | Icon-only and send buttons | disabled; busy (ring in place of the icon); reduced motion | Words are absent, so the label and title are the only text |
| R03 | Text field with label, help, error and a character limit | disabled; busy (ring in the field); error after blur or on demand (showError) with help; limit counted in code points; reduced motion | No clear button (R29); empty, offline and fallback are the caller's |
| R04 | Switch (a setting that changes at once) | on, off, disabled; busy (ring beside it, a press waits); refused with a reason (why); hidden label; reduced motion | Error is shown by the caller |
| R05 | Checkbox (Remember me, pick several) | checked, unchecked, disabled | No busy, reason or indeterminate state; its props are checked, onChange, label, disabled and testId |
| R06 | Chip: a filter, a choice or a value | on and off, disabled, reduced motion | No busy or reason state |
| R07 | Segmented choice (Short or Normal, a view switch) | per-option disabled with a reason (why); whole-group disabled; describedBy; reduced motion | Not applicable to a choice control |
| R08 | Status tag: a word and a dot (Working, Waiting for you, Done, Failed, Paused) | Five tones, each a word plus a dot, so state is not shown by colour alone; the send outcomes of the states table of #1108 fit four of them (work for being sent, ok for sent, bad for did not send, wait for not confirmed) | Display only: no busy, empty or error state; it does not announce a change, so a state that changes under the person (Sending to Sent) needs a live region from its host |
| R09 | Tabs (Memory or Skills) | per-option disabled; the panel is tied to its tab by idBase | No per-option reason, no closable, overflowing or reorderable tabs |
| R10 | Action menu (the dots on a row), account menu, context menu | disabled and reasoned items (reachable, not pickable); danger item last after a line (aria-haspopup dialog); shortcuts; icons; rise and fade; reduced motion; fit through Popover | No submenu or step view, no checkable or radio items, no opening at a pointer, no Shift+F10 or ContextMenu key, no search, one separator only, no empty or loading item |
| R11 | Anchored popover (small panel by its trigger) | open and leave fade; fit flips and caps height; reduced motion; leaving popover is inert and aria-hidden | No focus move-in, return or trap; closes on mousedown outside, with no pointer or touch event; no scroll lock |
| R12 | Toast (Saved, Sent, Removed with Undo) | 4s, or 8s with Undo or an action; time stops while hovered or focused; polite live region; say; reduced motion | No error or retry toast (a Banner carries those, R13) |
| R13 | Banner (Offline, could not load, Back online, paused) | icon beside the words, so state is not colour alone; one action button; spoken once through say; urgent interrupts; reduced motion | No dismiss prop in BannerProps; fallback is the caller's; one at a time at the top of the column (its header comment), so it is not a line inside each of several cards |
| R14 | Empty state (Nothing made yet) | face, title with a heading level, one line, one action | Error and offline are Banner (R13) |
| R15 | Loading (skeleton, spinner, still loading line) | no skeleton for a fast load (200ms); Loading said once after 1s; slow line after 10s; reduced motion draws plain blocks and a still spinner | No progress value (R31) |
| R16 | Inline link (Open chat) | href link or in-app click; disabled; reason (why) | None found in the files read |
| R17 | Confirm dialog and modal sheet (ask, share, remove, delete) | ConfirmDialog: alertdialog, focus to the primary action, Tab trap, Escape that waits out an IME composition, focus returns; AskSheet: a swipe down, a tap outside, Escape and Answer later only close it and send no answer (its header comment) | No kit Dialog or Sheet; two separate trap implementations; ConfirmDialog has no scroll lock or inert background |
| R18 | Tooltip or hint on hover and focus | Reasons are shown as visible text (Button, Switch, Segmented why) | No tooltip control; a title attribute does not show on touch or to a keyboard |
| R19 | Select, listbox and combobox (model picker, pickers) | Palette: combobox with a listbox and aria-activedescendant | No kit Select or Combobox |
| R20 | Composer on the desktop: write, send, stop, attach, voice, mentions | offline (disabled with a placeholder); busy (Stop button, queued and steering follow-ups); too long (role alert at 20,000 characters with Attach as file); count near the limit; stashed and away notes; drafts per chat | Drafts are keyed by chat alone, not by workspace; loading and reduced motion not read [N] |
| R21 | Composer on the phone: write, send, mic | a locked state; a failed send keeps the words; Sending, Queued and Didn't send come from chat/model.ts (Seen only when the Mac reports it); mic through the speech route | No Stop, queue, mention or ghost suggestion in the file; no composition guard (Return is a newline and Cmd or Ctrl+Enter sends, so the risk is lower) [N: not measured on a Thai keyboard] |
| R22 | Messages: your message, the answer, answer actions, a failed row | working (Typing with a slow line); error (a failed row is role alert with retry); streaming bubble hides the answer actions; the finished answer is said once by a polite status; queued follow-up mark | No empty state here (Home draws EmptyState); offline is the composer's; reduced motion not read [N] |
| R23 | Messages on the phone and web | ChatPage's header lists six states: loading skeleton, offline banner, partial, no permission, error, success; receipts Sending, Queued, Didn't send | Message text is a plain div, so no Markdown, copy or regenerate (R26); reduced motion not read [N] |
| R24 | Streaming answer and the working state | The streaming bubble draws the partial text through the same Markdown; html and svg drawings wait until it ends (drawingsBy is withheld); the answer actions appear after | Cost per streamed update is not measured [N: no benchmark exists]; how an unfinished code fence or table looks while streaming is not measured [N] |
| R25 | Answer formatting: Markdown, tables, code, links, mentions | loaded lazily; a plain fallback keeps line breaks with Try again; copy on code blocks; links through LinkChip (dangerous schemes and credentials inert) | No element allow-list: raw HTML is shown as text (react-markdown turns it into a text node unless skipHtml is set), but headings, tables and images are drawn, and whether a remote image loads inside a message was not run [N] |
| R26 | Answer formatting on the phone and web | Not applicable | Markdown, tables and code are shown as raw text |
| R27 | Command and file search (Cmd+K) | dialog with a combobox and listbox; fade through useLeaving; empty results | Offline and reduced motion not read [N] |
| R28 | Find in this chat | role search; Enter and Shift+Enter step; Escape closes; Match case is aria-pressed; the count is in a live region; a limit of 2000 matches | Older messages that are not loaded are not searched [N: not measured] |
| R29 | Search field with a clear button | As R03 | No clear button; no Escape-to-clear; no search role |
| R30 | Search on the phone | full-screen overlay; debounced; generation counter and abort so a late answer changes nothing; the query lives in component state only (its header comment: not in storage, the address or a log) | Not read: offline and reduced motion [N] |
| R31 | Progress bar (Updating, Spending, Working) | done of total through progressShare, 0 to 1; not drawn without a total; no indeterminate mode | No empty, error or offline variant; reduced motion is left to the global rule in `apps/desktop/src/theme/motion.css` (its header comment), not run [N]; not in the kit |
| R32 | Receipt rows and money | A table with a name and row headers; money is integer satang, formatted by formatMoney | Locale is only en, with hand-written digit grouping; whether Thai needs other grouping or digits is not decided [N] |
| R33 | Charts (a sales or usage chart) | Not applicable | No chart |
| R34 | Approval card on the desktop | Choices are a radio group or checkboxes; keys 1, 2 and 3 only while the card has focus; ask-owner pass-on; a settled line (Approved or Not approved, with the shop and what was asked); three read-only notes that offer no answer (the ask's lane is shown in a window of its own, this build cannot answer the ask, only a kept read is shown offline and says Connect to answer this), each with a test; an error line (Not sent, with the reason) when the person's answer or pass-on is refused | No Sending words, no time on the settled line and no Not confirmed line on the card: the settled line says Approved or Not approved and is a plain line with no live region, and the card's dictionary (`apps/desktop/src/i18n/en/card.ts`) holds no Sending or Sent word and no Not confirmed. A send refused after the person said yes shows on the job's canvas and not on the card, with no Copy the text (`docs/decisions/2026-12-10-redesign-audit.md`, item 363); the card's own Not sent line is for an answer that was refused. The states table of #1108 (row DSP-02) records that the desktop has no Sending words. Plan row 363 lists Sending, the refused send, Sent with its time and a live region; it does not name Not confirmed, which the states table places under #1153 and #1105 (rows DSP-05, DSP-06) |
| R35 | Approval sheet on the phone | dialog with aria-modal and a Tab trap; a swipe down, a tap outside, Escape and Answer later only close it and send no answer; while an answer is on its way nothing closes it (its header comment) | Not read: offline and reduced motion [N] |
| R36 | Approval link page (opened from a message) | One card; polls every 2000 ms while sending; a card and a tab title of its own for consent, loading, sending, sent, declined, expired, failed and not sure it was sent, read out politely as it changes; a load error with Try again, a link that never worked and a link that expired; offline switches both answers and the one-time permission off, says only that the phone is offline and what to do (You're offline. Connect to answer.) and lets Not now go back; Thai, Japanese, Korean and Chinese strings exist | None found in the states read, from source and test names; not run here (`apps/web/test/ApprovePage.test.tsx` has four tests in its offline block). The states table of #1108 covers the offline page as its row MODE-09, and `apps/web/src/approve/strings.ts` lines 28 to 30 say why both answers wait |
| R37 | Read-only source viewer on the desktop | states cut, binary, image and markdown | No line numbers, no highlighting, no line focus |
| R38 | Source viewer on the phone and web | Plain-text view; CodeMirror only for an editable file | Read-only highlighted view missing |
| R39 | Diff of a change | scopes All, Not committed and Commits; previous and next change; unified or side by side kept; folds with aria-expanded; status and alert states; secrets masked | The + and - marks and the line numbers are aria-hidden, so a screen reader hears added, removed and unchanged lines alike |
| R40 | Editor | edits blocked while busy; lazy language packs; Mod-S save; theme from CSS variables in light and dark [A] | No readOnly prop (R37); no line wrapping; focuses itself on mount |
| R41 | Icons | Not applicable | By meaning the sets lack play, save, hash, trend, checklist and image |

### Table C: focus, Thai input, screen reader and touch

| ID | Surface in the design | Focus and keyboard | Thai input | Screen reader | Touch |
| --- | --- | --- | --- | --- | --- |
| R01 | Buttons: primary, secondary, quiet, danger | Native button with a ring from `packages/ui-kit/controls.css`; a busy or refused button stays focusable and a press does nothing (aria-busy, aria-disabled) | Label is the caller's word; Button.test.tsx has no Thai case [A]; width and line height with Thai labels not measured [N: no test or measurement was found] | Name is the label; an icon kind must be given a label (type-enforced); busyLabel replaces the name while busy | 34px face; a ::after grows the press area to 44px (`packages/ui-kit/controls.css` L229-L236); not measured in a browser [N] |
| R02 | Icon-only and send buttons | Native button; label is aria-label and title; title is the only hover hint (no Tooltip control, see R18) | Label is the caller's word; none tested [N] | Name is the label, required by type | 34px face with a 44px press area (`packages/ui-kit/controls.css` L229-L236) |
| R03 | Text field with label, help, error and a character limit | Native input or textarea with a bound label; Enter and Escape are the caller's | Counts the limit in code points (Field.test.tsx: charCount of a Thai word with an emoji is 5); no composition-event handling in Field.tsx, so a limit or error during an IME composition was not exercised [N: not measured] | Label bound to the input; help and error text drawn beside it; whether an appearing error is announced was not checked [N] | Field height and press area not read [N] |
| R04 | Switch (a setting that changes at once) | A button with role=switch and aria-checked; busy and refused switches stay focusable | Label is the caller's word; Switch.test.tsx has no Thai case [A] | Name is the label (aria-label when hideLabel); state from aria-checked; aria-busy while saving | 44 by 28 with a ::after press area to 44px tall (`packages/ui-kit/controls.css` L462-L494) |
| R05 | Checkbox (Remember me, pick several) | Native checkbox with a ring | Label is the caller's word; no Thai case [A] | Native checkbox with its label | 18px box; no press area is declared for it in `packages/ui-kit/controls.css` [N: label size not measured] |
| R06 | Chip: a filter, a choice or a value | Native button with a ring; on is aria-pressed | `packages/ui-kit/test/Choices.test.tsx` has a Thai chip label [A] | State is aria-pressed on a button | 28px face; a ::after press area to 44px (`packages/ui-kit/controls.css`) |
| R07 | Segmented choice (Short or Normal, a view switch) | Radio group named by its label; Segmented moves and chooses with arrows, Home and End; Modes does so only when arrows is on | Thai is tested for Chip only as far as read; not for Segmented or Modes [N] | Radio group with a name; the reason of a disabled option is read with it | A ::after grows each choice to 44px (`packages/ui-kit/controls.css` L81-L86) |
| R08 | Status tag: a word and a dot (Working, Waiting for you, Done, Failed, Paused) | Not focusable; title carries what the state means | Words are the caller's; Thai not tested for Tag [N] | Text word read as text | Not an input |
| R09 | Tabs (Memory or Skills) | Roving focus: arrows choose, Home and End jump | Not tested with Thai [N] | tablist, tab and tabpanel roles; the list is named by label | Press area not declared [N] |
| R10 | Action menu (the dots on a row), account menu, context menu | Enter, Space or Down open on the first item and Up on the last; arrows wrap; Home and End; first-letter type-ahead; Escape returns focus to the trigger; Tab closes (the gallery spec opens it by keyboard and checks Escape [A]) | Type-ahead lowercases the typed letter; Thai leading vowels and Thai type-ahead not tested [N] | aria-haspopup, aria-expanded, aria-controls on the trigger; items are role menuitem (no menuitemcheckbox or radio) | Item height not read [N] |
| R11 | Anchored popover (small panel by its trigger) | Escape (a document key listener) and an outside mousedown close it; onClose says which, so the trigger can take focus back | Not applicable | role dialog by default, settable; label | Closing on a phone tap was not measured [N] |
| R12 | Toast (Saved, Sent, Removed with Undo) | Time stops while it is hovered or focused; other keys not read [N] | Words are the caller's; Thai not tested [N] | Polite live region; the desktop shelf masks secrets | 44px minimum height (`packages/ui-kit/controls.css` L740-L745) |
| R13 | Banner (Offline, could not load, Back online, paused) | The action is a native button; focus is not moved | The gallery draws Thai state footers, the Banner words are the caller's [A] | Live region once; urgent is an alert | Action button as Button (R01) |
| R14 | Empty state (Nothing made yet) | The action is a Button | The gallery draws a Thai sample line [A] | The title is a heading at the level given | Action as Button |
| R15 | Loading (skeleton, spinner, still loading line) | Not interactive | The kit's own words are English until the host passes words; Thai kit words are not shipped (plan row 334 waits for the owner) [N] | Spinner is aria-hidden unless it has a label, then role status | Not an input |
| R16 | Inline link (Open chat) | Native link or button with a ring | Not tested with Thai [N] | A real link when it has an address | Press area not declared [N] |
| R17 | Confirm dialog and modal sheet (ask, share, remove, delete) | Tab trap and focus return in both; Escape in the desktop one honours composing() | composing() names Chinese, Japanese and Korean, Thai is not named [N: not measured] | role alertdialog or dialog with aria-modal | The ask sheet draws 48px targets (shellCss.test.ts reads the rule) [A] |
| R18 | Tooltip or hint on hover and focus | Not applicable | Not applicable | title is not read reliably | No hover on touch |
| R19 | Select, listbox and combobox (model picker, pickers) | Palette: arrows, Enter, Escape; typing guarded by composing() | Palette guards Enter during composition | combobox, listbox, aria-activedescendant | Not read [N] |
| R20 | Composer on the desktop: write, send, stop, attach, voice, mentions | Enter sends unless composing (composing() reads isComposing and keyCode 229); Cmd+S stashes; Tab accepts a ghost suggestion; $ and / open pickers | chat-box.spec.ts types 18,000 Thai characters and reads the count and keeps typed Thai through file conversion; the guard names Chinese, Japanese and Korean, not Thai; no Thai composition test found [N] | aria-label; the count is linked by aria-describedby; too long is role alert; away and stashed are role status | Desktop only (the phone has R21) |
| R21 | Composer on the phone: write, send, mic | Return inserts a newline; Cmd or Ctrl+Enter sends; a visually hidden label names the field | maxLength counts UTF-16 units, so 32000 is not a count of what a person sees; no Thai composer test found; Thai letters appear in six mobile-ui test files (AttachSheet, attachRules, drawerChatRemove, frameModel, settingsModel, webSpeech), none for the composer [A] | A visually hidden label names the field | 48pt pill; shellCss.test.ts reads the 44px, safe-area and keyboard rules [A] |
| R22 | Messages: your message, the answer, answer actions, a failed row | An article per message labelled by who; C and R keys act on the focused answer and not while composing; the scroller jumps with End or Cmd+Down; a version flip keeps focus | Message text is the model's; no Thai in answerRow.test.tsx [A] | role article labelled by who; polite status (answer-said); role alert on a failed row | Desktop only |
| R23 | Messages on the phone and web | Not read [N] | shellCss.test.ts rule 8 requires a line height of at least 1.45 because of Thai vowels and tone marks [A] | Not read [N] | 44px rules in shellCss.test.ts [A] |
| R24 | Streaming answer and the working state | Not applicable | Not applicable | Finished answer said once by a polite status | Not applicable |
| R25 | Answer formatting: Markdown, tables, code, links, mentions | Not applicable | Hangul emphasis is drawn as weight; no Thai rule was found in the renderer files read, and markdownCompatibility.test.tsx has no Thai [A] | Links are real anchors; the chip keeps the text | Not applicable |
| R26 | Answer formatting on the phone and web | Not applicable | Not applicable | Not applicable | Not applicable |
| R27 | Command and file search (Cmd+K) | Arrows move, Enter picks, Escape closes; typing is guarded by composing() | No Thai in Palette.test.tsx [A]; Thai search is tested for Settings search (`apps/desktop/src/settings/search/find.thai.test.ts`) and not for the palette | role dialog with aria-modal; combobox, listbox and aria-activedescendant | Desktop only |
| R28 | Find in this chat | Enter and Shift+Enter; Escape; typing guarded by composing() | text.ts escapes the query literally and does not fold Thai; `apps/desktop/src/chat/find/text.test.ts` tests a Thai word [A] | role search; polite live count | Desktop only |
| R29 | Search field with a clear button | Native input | Clear and Escape not tested with Thai [N] | Needs a name for the clear button | Clear target needs 44px |
| R30 | Search on the phone | Not read [N] | No Thai in Search.test.tsx or cloudSearch.test.ts [A] | Not read [N] | Full-screen overlay |
| R31 | Progress bar (Updating, Spending, Working) | Not focusable | Not applicable | aria-valuenow with role progressbar | Not applicable |
| R32 | Receipt rows and money | Not applicable | Thai strings exist for the page (strings.th.ts) | aria-label on the table; th scope row | Not applicable |
| R33 | Charts (a sales or usage chart) | Not applicable | Not applicable | The numbers are text beside the bars | Not applicable |
| R34 | Approval card on the desktop | Keys 1, 2, 3 act only with focus in the card (aria-keyshortcuts); typing is guarded by composing() | No Thai in choices.test.ts [A] | role group named by its title | Desktop only |
| R35 | Approval sheet on the phone | keepTab traps focus; seven other mobile-ui files reuse it (Drawer, RemoveChatSheet, ShareChatSheet, MoreHub, ShellDrawer, SettingsSheet, SearchOverlay) [A] | Not tested with Thai [N] | role dialog with aria-modal | 48px targets [A] |
| R36 | Approval link page (opened from a message) | Not read [N] | strings.th.ts holds the Thai words (words.html is the term of record) | Not read [N] | Phone sizes |
| R37 | Read-only source viewer on the desktop | Plain text, selectable | Not applicable | A pre element | Not applicable |
| R38 | Source viewer on the phone and web | Plain text | Not applicable | Plain text | Phone size |
| R39 | Diff of a change | Previous and next buttons; folds | No Thai in PaneDiff.test.tsx [A] | role status and alert for the states | Desktop only |
| R40 | Editor | Tab indents and keeps focus; Escape then Tab leaves [A] (a two-second mode in the installed CodeMirror's source); Ctrl-m or Shift-Alt-m toggles it, read from that source and not run [N]; no hint about either in the page [A] | Inserted Thai text arrived unchanged [A]; what Backspace removes was recorded and not judged (one code point a press: a consonant, a vowel mark, a consonant); the text went in with insertText, which is not a composition, so no IME composition was run [N: needs a real input method] | role textbox, aria-multiline and aria-label on the content | Phone sizes run in the web harness; a real phone not measured [N] |
| R41 | Icons | Not applicable | Not applicable | Names come from the host (IconButton label, R02) | Not applicable |

### Table D: test owner, existing plan owner and evidence

| ID | Surface in the design | Test that owns it | Existing owner of overlapping work | Evidence used |
| --- | --- | --- | --- | --- |
| R01 | Buttons: primary, secondary, quiet, danger | `packages/ui-kit/test/Button.test.tsx` (13 tests)<br>`apps/desktop/e2e/kit-gallery.spec.ts` draws the six state columns (Default, Hover, Focus, Pressed, Disabled, Loading) in light and dark [A] | plan row 321 (done) | census; gallery |
| R02 | Icon-only and send buttons | Only `apps/desktop/src/elsewhere/Details.security.test.tsx` names IconButton<br>no kit test does [A]<br>the gallery draws Button's icon and send kinds in its six state columns [A] | plan row 321 (done); #1115 (keyboard and touch for composer controls) | census; names; gallery |
| R03 | Text field with label, help, error and a character limit | `packages/ui-kit/test/Field.test.tsx` (9 tests, with a Thai placeholder and the code-point count) | plan row 321 (done) | census; source |
| R04 | Switch (a setting that changes at once) | `packages/ui-kit/test/Switch.test.tsx` (7 tests, with Checkbox)<br>`packages/mobile-ui/test/settingsSwitchVisual.test.ts` | plan row 321 (done) | census; source; gallery |
| R05 | Checkbox (Remember me, pick several) | `packages/ui-kit/test/Switch.test.tsx` (Checkbox block) | plan row 321 (done) | census; source |
| R06 | Chip: a filter, a choice or a value | `packages/ui-kit/test/Choices.test.tsx` (10 tests with Segmented and Tag) | plan row 321 (done) | census; names |
| R07 | Segmented choice (Short or Normal, a view switch) | `packages/ui-kit/test/Choices.test.tsx` | plan row 321 (done) | census; names |
| R08 | Status tag: a word and a dot (Working, Waiting for you, Done, Failed, Paused) | `packages/ui-kit/test/Choices.test.tsx` (Tag block) | plan row 321 (done) | census; names; the states table of #1108 read |
| R09 | Tabs (Memory or Skills) | `packages/ui-kit/test/Tabs.test.tsx` (7 tests, with TextLink)<br>the gallery | plan row 321 (done) | census; names |
| R10 | Action menu (the dots on a row), account menu, context menu | `packages/ui-kit/test/Menu.test.tsx` (10 tests)<br>`apps/desktop/e2e/kit-gallery.spec.ts` | plan row 321 (done) | census; source; gallery; bundles |
| R11 | Anchored popover (small panel by its trigger) | `packages/ui-kit/test/Popover.test.tsx` (6 tests) | plan row 321 (done) | census; source |
| R12 | Toast (Saved, Sent, Removed with Undo) | `packages/ui-kit/test/Toast.test.tsx` (31 tests)<br>`apps/desktop/e2e/kit-gallery.spec.ts` times the 4s and 8s toasts | plan row 321 (done) | census; gallery |
| R13 | Banner (Offline, could not load, Back online, paused) | `packages/ui-kit/test/States.test.tsx` (9 tests with EmptyState and Skeleton)<br>the gallery | plan row 321 (done) | census; gallery; the states table of #1108 read |
| R14 | Empty state (Nothing made yet) | `packages/ui-kit/test/States.test.tsx` | plan row 321 (done) | census; gallery |
| R15 | Loading (skeleton, spinner, still loading line) | `packages/ui-kit/test/States.test.tsx` (Skeleton)<br>`packages/ui-kit/test/motion.test.ts`<br>no test names Spinner [A]<br>the gallery times the three delays | plan row 321 (done) | census; names; gallery |
| R16 | Inline link (Open chat) | `packages/ui-kit/test/Tabs.test.tsx` (TextLink block) | plan row 321 (done) | census; source |
| R17 | Confirm dialog and modal sheet (ask, share, remove, delete) | `packages/mobile-ui/test/AskSheet.test.tsx`<br>no test names ConfirmDialog, and the only test mention of useDialogFocus is a comment in `apps/desktop/src/pages/addMemberRules.test.ts` [A] | plan rows 362 and 363 (Needs you and approval card states); #1115 | census; names; bundles |
| R18 | Tooltip or hint on hover and focus | None | none found | census; source |
| R19 | Select, listbox and combobox (model picker, pickers) | `apps/desktop/src/palette/Palette.test.tsx`<br>`apps/desktop/src/palette/keepFocus.test.tsx` | none found | census; source |
| R20 | Composer on the desktop: write, send, stop, attach, voice, mentions | `apps/desktop/src/chat/box/box.test.tsx`<br>`apps/desktop/src/chat/box/keys.test.ts`<br>`apps/desktop/src/chat/parts/length.test.ts`<br>`apps/desktop/src/chat/parts/lengthBox.test.tsx`<br>`apps/desktop/src/chat/parts/suggestBox.test.tsx`<br>`apps/desktop/src/lib/ime.test.ts`<br>`apps/desktop/e2e/chat-box.spec.ts`<br>`apps/desktop/e2e/chat-keys.spec.ts`<br>`apps/desktop/e2e/home-box.spec.ts` | plan row 361 (drafts by workspace, started); #1115 | source; names |
| R21 | Composer on the phone: write, send, mic | `packages/mobile-ui/test/ChatScreen.test.tsx`<br>`packages/mobile-ui/test/ChatPage.test.tsx`<br>`packages/mobile-ui/test/sendMessage.test.tsx`<br>`packages/mobile-ui/test/chatModel.test.ts`<br>`packages/mobile-ui/test/voiceWire.test.tsx`<br>`packages/mobile-ui/test/shellCss.test.ts` | another session's mobile redesign rows 335a to 350; #1115 | source; names |
| R22 | Messages: your message, the answer, answer actions, a failed row | `apps/desktop/src/chat/parts/answerRow.test.tsx`<br>`apps/desktop/src/chat/parts/answerFlipFocus.test.tsx`<br>`apps/desktop/src/chat/parts/answerKeys.test.ts`<br>`apps/desktop/src/chat/parts/typingSlow.test.tsx`<br>`apps/desktop/src/chat/parts/turnEndLine.test.tsx`<br>`apps/desktop/src/chat/parts/regenerateBubble.test.tsx`<br>`apps/desktop/e2e/answer-row.spec.ts`<br>`apps/desktop/e2e/chat-turn-states.spec.ts` | #1130 (group command results); #1131 (older messages, reply destination); plan rows 366 and 368 | source; names |
| R23 | Messages on the phone and web | `packages/mobile-ui/test/ChatPage.test.tsx`<br>`packages/mobile-ui/test/ChatScreen.test.tsx`<br>`packages/mobile-ui/test/chatModel.test.ts` | another session's mobile redesign rows 335a to 350 | source; names |
| R24 | Streaming answer and the working state | `apps/desktop/src/chat/parts/typingSlow.test.tsx`<br>`apps/desktop/e2e/chat-turn-states.spec.ts` | none found | source; bundles |
| R25 | Answer formatting: Markdown, tables, code, links, mentions | `apps/desktop/src/chat/parts/markdownCompatibility.test.tsx`<br>`apps/desktop/src/chat/parts/markdownLazy.test.tsx`<br>`apps/desktop/src/chat/parts/LinkChip.security.test.tsx`<br>`apps/desktop/e2e/markdown.spec.ts` | none found | source; names |
| R26 | Answer formatting on the phone and web | None | none found | census; bundles |
| R27 | Command and file search (Cmd+K) | `apps/desktop/src/palette/Palette.test.tsx`<br>`apps/desktop/src/palette/keepFocus.test.tsx`<br>`apps/desktop/e2e/palette.spec.ts` | none found | source; names |
| R28 | Find in this chat | `apps/desktop/src/chat/find/text.test.ts`<br>`apps/desktop/e2e/chat-find.spec.ts` | #1131 | source; names |
| R29 | Search field with a clear button | `packages/ui-kit/test/Field.test.tsx` has no search case [A] | none found | source; names; bundles |
| R30 | Search on the phone | `packages/mobile-ui/test/Search.test.tsx`<br>`packages/mobile-ui/test/cloudSearch.test.ts` | #1131 | source; names |
| R31 | Progress bar (Updating, Spending, Working) | `apps/desktop/src/ui/Progress.test.tsx` | none found | census; source; bundles |
| R32 | Receipt rows and money | `apps/web/test/ReceiptPage.test.tsx`<br>`packages/format/test/format.test.ts` | none found | source; names |
| R33 | Charts (a sales or usage chart) | None | none found | census; bundles |
| R34 | Approval card on the desktop | `apps/desktop/src/chat/cards/AskChange.focus.test.tsx`<br>`apps/desktop/src/chat/cards/askChangeCard.test.tsx`<br>`apps/desktop/src/chat/cards/choices.test.ts`<br>`apps/desktop/src/chat/cards/offline.test.tsx`<br>`apps/desktop/src/chat/cards/held.test.tsx`<br>`apps/desktop/src/chat/cards/outdated.test.tsx`<br>`apps/desktop/e2e/ask-cards.spec.ts`<br>`apps/desktop/e2e/cards.spec.ts` | plan rows 362 and 363; #1152 (review the exact message with an accessible confirmation); for Not confirmed, #1153 and #1105 as the states table of #1108 names them | source; names; the states table of #1108 read |
| R35 | Approval sheet on the phone | `packages/mobile-ui/test/AskSheet.test.tsx` | plan rows 362 and 363; #1152 | source; names |
| R36 | Approval link page (opened from a message) | `apps/web/e2e/owner-pages.spec.ts` | plan rows 362 and 363; #1152 | source; names; the states table of #1108 read |
| R37 | Read-only source viewer on the desktop | `apps/desktop/src/code/LaneFiles.test.tsx` | #1084 | source; names |
| R38 | Source viewer on the phone and web | `apps/web/test/files.test.tsx`<br>`apps/web/e2e/machine-files.spec.ts` | none found | source; names |
| R39 | Diff of a change | `apps/desktop/src/code/PaneDiff.test.tsx`<br>`apps/desktop/src/chat/activity/Work.test.tsx`<br>`apps/desktop/e2e/lane-review.spec.ts` | plan row 367 (started); #1084; #1118; #1123 | source; names |
| R40 | Editor | `apps/desktop/src/code/CodeMirrorFile.mount.test.tsx`<br>`apps/desktop/src/code/CodeMirrorFile.test.ts`<br>`apps/desktop/src/code/FileEditor.test.tsx`<br>`apps/desktop/e2e/file-editor.spec.ts`<br>`apps/web/e2e/machine-files.spec.ts` | plan rows 165 and 278j (done); #1084; #1115 | capture; source; names |
| R41 | Icons | `apps/desktop/src/ui/icons.test.tsx`<br>no test uses any of the mobile-ui file's 26 icon names, and two names match by coincidence (a mock in Details.security.test.tsx and the desktop's own MenuIcon) [A] | none found | census; names |

<!-- matrix:end -->

## Census (counted from source) [A]

Command: `python3 -I docs/ux/m0/1109/tools/census.py`, run from the repository root. It reads the files git tracks and counts **files, not uses**, matched as
**text**: a role written in a comment or a string is counted, and a control built without the attribute is not. The numbers suit a comparison and are not
precise tallies. Product files are the TypeScript files under the `src` folders of `apps` and `packages`, minus tests and minus the kit itself. The desktop
passes `IconButton`, `Modes`, `Popover` and `Spinner` through its own `src/ui` files (read in `apps/desktop/src/ui`), which is why their tags are counted as well. A
name that a product file re-exports from the kit is counted at the importers of the kit, so the web's own users of `Loading`, `Notice` and `Pulse`, which take them
through `apps/web/src/ui/owner.tsx`, are not counted [N]. The first
line names the revision the counts were taken at: a run on the head of this branch prints that head and the same numbers, because the branch adds no product source.

<!-- census:begin (drawn from tools/census.py by tools/build-tables.mjs; edit neither this block nor its numbers by hand) -->

```text
revision 7b3b0ee71f3c14c26f3da0b813add099923a7df3; 2494 product source files (apps and packages, src folders, no tests, no kit)

== product files importing each kit name from @manut/ui-kit (by workspace)
Button: 53 (apps/desktop 32, apps/phone 1, apps/web 1, packages/mobile-ui 19)
IconButton: 0
Field: 6 (apps/desktop 2, packages/mobile-ui 4)
Switch: 4 (apps/desktop 1, packages/mobile-ui 3)
Checkbox: 1 (packages/mobile-ui 1)
Chip: 4 (apps/desktop 4)
Segmented: 2 (apps/desktop 1, packages/mobile-ui 1)
Modes: 1 (apps/desktop 1)
Tag: 8 (apps/desktop 4, packages/mobile-ui 4)
Menu: 0
Popover: 0
ToastShelf: 3 (apps/desktop 2, packages/mobile-ui 1)
useToasts: 2 (apps/desktop 1, packages/mobile-ui 1)
Banner: 12 (apps/desktop 8, packages/mobile-ui 4)
EmptyState: 2 (apps/desktop 1, packages/mobile-ui 1)
Skeleton: 9 (apps/desktop 4, packages/mobile-ui 5)
Spinner: 5 (apps/desktop 5)
Tabs: 0
TabPanel: 0
TextLink: 0
Pulse: 9 (packages/mobile-ui 9)
Loading: 2 (packages/mobile-ui 2)
Notice: 2 (packages/mobile-ui 2)

== JSX tags of names the desktop passes through its own ui files (desktop product files containing the tag)
<IconButton: 13 files
<Popover: 17 files
<Spinner: 22 files
<Modes: 20 files

== kit names with few or no product importers, and whether the kit gallery names them
Menu: product importers 0; named in apps/desktop/e2e/kit-gallery.tsx: True
Tabs: product importers 0; named in apps/desktop/e2e/kit-gallery.tsx: True
TabPanel: product importers 0; named in apps/desktop/e2e/kit-gallery.tsx: False
TextLink: product importers 0; named in apps/desktop/e2e/kit-gallery.tsx: True
Checkbox: product importers 1; named in apps/desktop/e2e/kit-gallery.tsx: True

== product files that declare the same kind of control by hand (files containing the attribute, by workspace)
role="switch": 7 (apps/desktop 5, apps/web 1, packages/mobile-ui 1)
role="menu": 16 (apps/desktop 15, packages/mobile-ui 1)
role="menuitem": 25 (apps/desktop 24, packages/mobile-ui 1)
role="tablist": 11 (apps/desktop 10, apps/web 1)
role="progressbar": 6 (apps/desktop 5, apps/web 1)
role="dialog" or "alertdialog": 55 (apps/desktop 42, apps/web 5, packages/mobile-ui 8)
aria-modal: 34 (apps/desktop 26, packages/mobile-ui 8)
role="listbox": 10 (apps/desktop 10)
role="combobox": 2 (apps/desktop 2)
role="tooltip": 0
<dialog element: 0
role="table" or <table: 8 (apps/desktop 3, apps/web 5)
role="tree": 1 (apps/desktop 1)
<input type="search">: 11 (apps/desktop 9, apps/web 1, packages/mobile-ui 1)
key === "Tab" (own focus handling): 11 (apps/desktop 11)
```

<!-- census:end -->

## Proposed follow-ups

Proposals only, in the order the matrix suggests. None is started: M0 stops here, and each needs its own ticket and owner. Where another item already owns
overlapping work, the matrix's "Existing owner" column names it and this list defers to it.

1. **One kit Dialog and a phone Sheet** from the two existing traps (R17). Coordinate with plan rows 362 and 363, which draw the approval states.
2. **A read-only mode for `@manut/code-editor`** (R37, R38, R40): `readOnly`, `aria-readonly`, line numbers, no focus taken on mount, and a visible hint for
   Escape then Tab. It serves #1084 and plan row 367's file column.
3. **An element allow-list for the Markdown renderer, and the renderer lifted for the phone and web** (R25, R26), after the image policy is decided.
4. **A clear button for the kit `Field` of type search** (R29), related to #1131.
5. **`Progress` moved into the kit** (R31).
6. **Menu additions, then adoption of `Menu`, `Tabs` and `TextLink`** (R09, R10, R16): read the 16 hand-built menus first.
7. **Thai composition tests** for the composer, `Field` and the editor, which no test has (R20, R21, R03, R40), related to #1115.
8. **Six icons drawn in the existing sets** (R41).
9. **A Thai money format for `formatMoney`** (R32), an owner decision, before any chart (R33).
10. **The send states on the desktop approval card** (R34): Sending, Sent with its time, a refused send with Copy the text, and Not confirmed. Plan row 363 owns
    all but the last, which the states table of #1108 places under #1153 and #1105, so this list defers to them.

## #1166's reuse table against the code

The table is "Open-source reuse decisions for #1109" in #1166. The verdicts are this item's and are about the code at the inspected revision.

| #1166 row, first choice | What the code shows | Verdict |
| --- | --- | --- |
| Buttons, fields, chips, states, tabs and feedback: existing `@manut/ui-kit` and translated words | The kit has each, with tests (R01 to R16). `Tabs` has no product importer, so "existing" means it exists, not that it is adopted. The translated words are not shipped: the kit's words are English until the Thai dictionary lands | Agree, with two qualifications: adopting `Tabs`, `Menu` and `TextLink` is work, and translated kit words wait for #1009 |
| Composer, messages and streaming: keep the conversation store; assess assistant-ui through an external-store adapter only for uncovered interactions | The desktop composer covers an IME guard, stop, queued follow-ups, drafts and counted limits, each with tests (R20, R22). No uncovered interaction was verified. The phone composer has no composition guard but also sends on Cmd or Ctrl+Enter only (R21) | Agree. The assessment found no verified gap, so no adapter work is justified yet; most of the evidence #1166 asks for is `[N]` |
| Menus, dialogs and focus: existing shared primitives; compare Base UI or React Aria Components for a measured gap | The kit has `Menu` and `Popover` but no Dialog, Sheet, Tooltip or Select, and two hand-built focus traps exist (R10, R17 to R19) | Qualify. The "existing shared primitives" are incomplete for dialogs. The gap is real, but the first fix is to lift the two existing traps into the kit; Base UI's Dialog (23.3 KiB gzip, estimate) is not needed for that |
| Message formatting and icons: existing safe Markdown renderer and icon layer; compare react-markdown, remark-gfm and Lucide if necessary | `react-markdown` and `remark-gfm` already are the desktop's renderer, so comparing them is moot. "Safe" lacks an element allow-list (R25) and the phone and web have no renderer (R26). There is no icon layer: three hand-drawn sets exist (R41), and Lucide is installed nowhere | Qualify. Change "compare" to "lift and restrict" for the renderer; Lucide is not needed |
| Receipts and charts: accessible rows and text totals first; Recharts only when useful | The receipt page is a real table and usage is HTML bars with text (R32, R33). Recharts measured 122.4 KiB gzip for one bar chart (estimate) | Agree |
| Files, diff and mobile: existing CodeMirror, lane evidence and `@manut/mobile-ui` | CodeMirror is the editor only: the desktop viewer is a plain `pre`, the phone and web viewer is plain text, and the diff is its own component (R37 to R40). There is no read-only mode. Large files, line focus and IME are not measured [N] | Qualify. "Existing CodeMirror" holds for editing; viewing needs a read-only mode first |

The table's last paragraph asks to check pinned versions, licence and notices, maintenance, advisories, compatibility, incremental bundle size, start-up
impact and exit path, and to record measured effort against extending the kit. [references.md](references.md) covers the first six for each library
(pinned versions, licence, maintenance, advisories, a lookbehind scan and an esbuild size). **Start-up impact was not measured, the licence notice duties of Apache-2.0 packages
were not evaluated, and effort against extending the kit is an estimate from file sizes, not a measurement** [N].

## Terms

[`docs/design/redesign/flows/words.html`](https://github.com/mygogocash/manut-ai/blob/7b3b0ee71f3c14c26f3da0b813add099923a7df3/docs/design/redesign/flows/words.html)
is the term of record. #1165 proposes four Thai labels and says to check the final wording against #1009 (plan row 334, which waits for the owner). They are
shown here as proposals beside it; nothing in the matrix applies them.

| Proposed in #1165 | #1165's gloss | In `words.html` or anywhere else in the repository at the revision | Nearest term of record |
| --- | --- | --- | --- |
| ตรวจข้อความ | review | No [A: `git grep` found no match] | None. The only "check" word is เช็ก in "Check your mail" (เช็กอีเมลของคุณ, Sign-in) |
| ตรวจผู้รับก่อนส่ง | recipient inspection | No [A] | None |
| ยืนยันแบบสองขั้น | the alternative to a hold | No [A] | The file's rule for buttons says "Never ตกลง or ยืนยัน alone"; this label is a longer phrase naming an option, which is a question for #1009 |
| ตรวจสอบสถานะ | reconciliation | No [A] | ต้องดูหน่อย ("Needs a look", status after a failure) is the closest status word; it does not say that something was checked |

The term of record's statuses in the same file, for the rows that name them: กำลังทำ (Working), รอคุณอยู่ (Waiting for you), หยุดไว้ (Paused), ต้องดูหน่อย
(Needs a look), เชื่อมแล้ว (Connected), ยังไม่ได้เชื่อม (Not connected), ต้องเข้าใหม่ (Sign in again), ออนไลน์ and ออฟไลน์ (Online, Offline).
The glosses are the file's own English column.

One question for #1152 and #1009, outside this item: the term of record's error line is "Didn't send. Nothing was sent." (ส่งไม่ได้ ยังไม่มีอะไรถูกส่งออกไป).
That is right for a refused send. The repository's rule 7 (`.claude/rules/coderabbit-standard.md`) says a lost answer is "we could not confirm", so an
unknown outcome needs words of its own.

## Evidence gaps

Each is explicit so that none is read as a pass. "Not run" means no run in this item's checks.

**Devices and assistive technology (device-only).** No real phone or tablet was used, so touch targets of the checkbox, tabs, links and menu items (R05, R09,
R16, R10) are unmeasured, and the phone viewport was only the web harness at 430 by 720. No screen reader (VoiceOver, NVDA, TalkBack) was run: the
screen-reader column holds roles, names and live regions read from source, with "Not applicable" or "Not read [N]" where that is what was found.

**Thai input.** No Thai composition test was found (a text search of the tests [A]), and none was run, for the desktop composer, the phone composer, `Field`,
the palette, chat find or the editor. The one Thai run drove the editor in the web harness: the inserted text arrived unchanged [A], what Backspace removes was recorded and not judged, and `insertText` is not a composition. The desktop's IME guard names Chinese, Japanese and Korean, not Thai, and the
phone composer has no composition guard (R20, R21). Japanese, Korean and Chinese strings were not exercised.

**Performance.** Start-up cost, the cost per streamed Markdown update and the real build's size effect were not measured; the bundle numbers are esbuild
estimates from a scratch folder, with React left out. How an unfinished code fence or table looks while streaming was not run.

**Product behaviour not run.** The desktop's own specs other than the kit gallery spec (for example `apps/desktop/e2e/file-editor.spec.ts`, `chat-box.spec.ts`
and `ask-cards.spec.ts`) were not run here; where a row names them, the row relies on their existence and content, not on a run. Whether a remote image loads
inside a message (R25), offline and reduced-motion behaviour of several rows ("Not read"), and large files and line focus in viewers were not run.

**Not all code was read.** The 16 hand-built menus, 11 tablists and 10 listboxes were counted, not read, so which of them the kit's `Menu`, `Tabs` or a
Select could replace is unknown (R09, R10, R19).

**Libraries.** No library was installed in the repository, so Thai IME, keyboard and screen-reader behaviour under any library is unknown; transitive licences
were not read; Apache-2.0 notice duties were not evaluated; and the lookbehind scan was run on scratch bundles, not on the product's build.

**The other two M0 deliverables.** The states table of #1108 (draft PR #1169, head `d0ef01d4d407`) and the journey baseline of #1107 (draft PR #1171, head
`b16a3afd65fe`) were read at their pushed heads on 2026-12-15, not at the inspected revision, and only for what the two cross-checks cite: the rows DSP-01 to DSP-06,
MODE-04, MODE-08 and MODE-09, the table's open questions, and the baseline's step A22. Both are drafts and may change before they merge [N].

**The prototype.** It is scripted and private; its timings and simulated actions are not evidence about the app.

## Open questions

For the owner, or for the area that owns the work; none blocks this item.

1. **Terms.** Do the four proposed Thai labels enter the dictionary (#1009), and does an unknown outcome get its own words (see [Terms](#terms))?
2. **Thai money.** What locale rules should `formatMoney` follow (grouping, digits, the baht sign)? It decides R32 and any chart (R33).
3. **Phone composer.** Should it share the desktop's composition guard (`apps/desktop/src/lib/ime.ts`) or stay with Cmd or Ctrl+Enter to send (R21)? The
   mobile redesign rows 335a to 350 belong to another session, so this is theirs to take.
4. **Markdown policy.** Which elements may a message draw, and may a remote image load inside one (R25, R26)? #1166 asks to "restrict permitted elements and links".
5. **Kit Dialog before the approval rows.** Plan rows 362 and 363 draw the approval states; should the kit Dialog (R17) land first so they use it? Those rows
   belong to another session, and #1107 and #1108 are the other M0 items, whose drafts were read only for the two cross-checks under
   [The #1109 inventory](#the-1109-inventory-against-the-rows) [N].
6. **Where the decisions are recorded.** The Decision column is a proposal. If the owner accepts any of it, each accepted call is an item's decision under
   `docs/decisions/` (its README says how); no file was added there, because nothing here is decided.
7. **Reduced motion.** Is the second rule in `app.css` meant to coexist with `motion.css`'s "finish at once" policy on the phone (see the state table)?
8. **Not confirmed on the desktop card.** Plan row 363 does not name it, and the states table of #1108 places it under #1153 and #1105 (R34). Which of them
   draws the line on the card, and does the link page's "Not sure" become the desktop's "Not confirmed" (a question of words for #1009, not of tones)?

## Checks run

Revision: the inspected revision unless a row says otherwise. PASS, FAIL or SKIPPED, with the exact command. CI's run on the pushed head of the pull
request is the whole check of the repository (`pnpm test`, `pnpm typecheck`, builds); its result is in the pull request, since this page cannot hold the id of
the commit that contains it.

| Check | Command | Result |
| --- | --- | --- |
| Kit unit tests | `cd packages/ui-kit && pnpm --config.verify-deps-before-run=false exec vitest run` (the kit's `test` script is `vitest run`) | PASS: 14 files, 136 tests |
| Kit gallery spec, light and dark | `cd apps/desktop && MANUT_PORT=5461 MANUT_MOCK_PORT=5462 KIT_SHOTS=<folder> pnpm --config.verify-deps-before-run=false exec playwright test e2e/kit-gallery.spec.ts --workers=1 --reporter=list` | PASS: 8 of 8 |
| Shared editor in both themes | Web dev server, then `node docs/ux/m0/1109/demo/capture-editor.mjs --base <url> --out <folder>`; steps in [demo.md](demo.md) | PASS: `RESULT PASS` in both themes (the `INFO` lines record behaviour and are not checks) |
| Census | `python3 -I docs/ux/m0/1109/tools/census.py` | PASS: exit 0, 2494 product source files |
| Bundle sizes, lookbehind scan and its attribution | `node docs/ux/m0/1109/tools/measure-bundles.mjs --work <scratch folder outside the repository>` | PASS: 14 of 14 entries built |
| Who runs these scripts | `git grep -n -i "docs/ux" 7b3b0ee71f3c14c26f3da0b813add099923a7df3 -- .github package.json 'apps/*/package.json' 'packages/*/package.json'` | PASS: no match (git grep exit 1) |
| Registry and repository facts | The commands under "Reproduce" in [references.md](references.md), read 2026-12-14 | Read; 0 advisories listed for each package and version |
| The other two M0 deliverables, for the two cross-checks | `git fetch origin`, then `git show origin/ux/m0-1108-states:<path>` for the states table and its README and `git show origin/ux/m0-1107-journeys:<path>` for the baseline's README and results (PRs #1169 and #1171); heads from `gh pr view <number> --json headRefOid` | Read, not run: heads `d0ef01d4d407` and `b16a3afd65fe` on 2026-12-15. The rows and step this page cites say what they read; the code they cite was read at the inspected revision |
| Generated blocks match their sources | `node docs/ux/m0/1109/tools/build-tables.mjs --check` | PASS: the matrix tables and the census block equal what their sources draw |
| Paths, links, tables, forbidden text, scope | `node docs/ux/m0/1109/tools/check.mjs --all` | PASS: all 15 checks (the five that count what they read, which are tables, links, cited paths, links into the repository and test-count claims, fail when they find none) |
| The checker can fail | `node docs/ux/m0/1109/tools/check.mjs --self-test` | PASS: 53 cases, each fault refused and each right input accepted. A one-off run broke the code seven ways (three checks, three places in the CSV reader, and the test for whether a script was started directly), the first six in a temporary copy of `tools/` that was then deleted and the seventh in place and restored byte for byte; each break failed the matching case while an unbroken copy passed, and that run is not repeatable from this folder [N] |
| Whitespace in the added files | `git add docs/ux/m0/1109 && git diff --cached --check` | PASS: no output, exit 0 |
| Pre-push review rules | `python3 .claude/skills/coderabbit-standard/scripts/cr-prepush.py` | PASS: reports clean, exit 0 |
| A person's first name in the pages | A case-insensitive `rg` for the first name that the gallery source's Thai sample contains, run by hand over this folder (the name is not written here, so the checker cannot hold it) | PASS: no match (rg exit 1) |
| `pnpm test`, `pnpm typecheck`, desktop specs other than the gallery, Rust builds | not run here | SKIPPED: the whole gate is CI's job on the pushed head, and a Rust build was out of scope |
