# Item 237d: the rest of the design canvas, read with it open

Row 237 could not open the design canvas (https://claude.ai/artifact/Qd8PtNKK48ji7cFU4SpTsG), so it compared only the
boards the documents and the code quote. This item read every board of the canvas as it stood at version
1796639868-b2e2 on 7 Dec 2026, just before 237c changed nine of them: 87 boards and 56 Dark twins, the 23 boards on To
review among them, with `project/AUTHORING.md`, `app.css` and `tokens.json`. Each board was compared, whole, with the
code (the truth), `docs/desktop-coverage.md`, the open rows of `docs/plan.md` and the chat-first redesign the owner
approved on 4 Dec (`docs/design/redesign/`). Nothing on the canvas was changed. Paths are under `apps/desktop/` when
they start with `src/`.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | The boards on To review that no row builds and no redesign flow draws are one owner row, 237z: Away, Welcome back, Privacy, Pim's posts calendar, a live page's incident, Money's growth brief, Help's articles and people, the weekly report, StatesForms' maintenance window, contact and 1-to-5 feedback, Security's two-step sign-in and Touch ID, ScenarioReview's numbers hidden from the AI, StatesAsks' handover and a big send that asks twice, StatesSafety's "never claims to be a person" and StatesLimits' cost estimate before a big job | Each reaches customers, spends money, needs support staff or an address, or is a product call; AUTHORING.md says To review is what waits for the owner, and the owner has not read them since 23 Nov | Claude | Drop 237z, or split a board the owner keeps into a row of its own |
| 7 Dec 2026 | Every canvas-only fix is one row, 237y, except the Thai boards' (MainTH and ApprovalsTH), which are row 237ya, with the list under "Canvas fixes" below, done as 237c did: each board backed up first | The canvas is the screen spec (`CLAUDE.md`), and a list in a decisions file alone is not in the backlog; one row keeps the canvas work in one pass, as 237c was | Claude | Split 237y by area |
| 7 Dec 2026 | Findings were joined so the new rows fit the letters 237l to 237z: a member's page with ⌘K's Add a member; the approval card's Change with Ask again; a job's next move with Something was wrong's quick picks; a routine said in words with its last run; the owner's workspace with their own devices; four small states in one row | Row 237's rule: new rows take letters under 237 so they cannot collide with rows other helpers add at the same time, and 15 letters were left | Claude | Split a joined row into lettered slices of its own (for example 237n-1) |
| 7 Dec 2026 | A finding became a row only after its claim was checked in the code (the file and line each row cites) and `docs/plan.md` was searched for an open row that already holds it | The boards were read by four readers side by side, one per group of boards; their reports are model output, so each claimed gap was checked before it was written down | Claude | |
| 7 Dec 2026 | Not rows: what the redesign drops on purpose (the first-time tip on Needs you, a summary to carry a long chat into a new one, "Remember this for next time" on a question, a fact with an end date, the Needs you filter pills, the Answer, Used and Steps tabs, the Next follow-ups, the reply-language select, which is 237x's How Manut answers); and what an open row holds: 237g (the budget page, its states, the spend per member and "raise the limit"), 247b (the menu's budget pill), 305b (a small free cap, not a 14-day trial), 327b (a plan limit on Add, Add pre-filled from chat), 329b (the skipped first-run questions), 333 (the morning brief as Manut's update feed), 238h (a face's upload limits), 239b ("nothing expires" while paused or away), 187 (the cloud outpost), 188 (LINE), 189 (payments, slips, refunds, plans and billing), 65 and 334 (Thai) | The redesign is the look and the flows for every screen since 4 Dec; a row for a thing it dropped would undo the owner's approval, and a second row for a promise splits it in two | Claude | Give one of them a row of its own |
| 7 Dec 2026 | Every Dark twin (56) only imports its board with `dark` and has the board's own size, so it holds nothing to compare; each was checked by its `<dc-import>`, its `$preview` and its frame in `canvas.json` | The Dark mode note on the canvas says so, and a twin that drifted would show a different size | Claude | |
| 7 Dec 2026 | Row 168's canvas work is not on the canvas: no KitCapsule board, no `capsule` or `capsule-g` in `project/app.css`, no Capsule row on BrandMotion, no capsule on KitStatus and none in AUTHORING.md, while `packages/ui-kit/app.css:219-267` has them. Putting them back is in 237y, from the kit. `docs/motion.md:139`, which names the KitCapsule board, is left as it is because 237y brings the board back | The decision of 29 Nov says they were drawn; the copy of the canvas read today has none of them, and the `before-168` backups are not on this Mac | Claude | Edit `docs/motion.md:139` if 237y does not restore the board |
| 7 Dec 2026 | The canvas's `app.css` and `tokens.json` are older than the kit's, never newer: the kit adds the type scale, `--aui-success` #16783A (321), the mark and `face-*` tokens (322), the glass and OLED tokens and hover inside `@media (hover: hover)` (335a), and the capsule (168); `tokens.json` is 0.2 on the canvas and 0.4 in the kit. 237y copies the kit's two files to the canvas | The kit is the source since item 321 (`docs/design/redesign/README.md`, "Tokens and controls come from packages/ui-kit") | Claude | |
| 7 Dec 2026 | The canvas read is the version before 237c, so what 237c changed (Main's modes, Welcome's ways in and languages, Onboarding's One channel, Needs you's Look first, People's four changes, StatesPeople's invite cards and alert, Pause everyone's Connected words, This Mac's steps, Activity's refunds) is not reported again; what 237c left is | `docs/decisions/237c-canvas-on-purpose.md` | Claude | |

## New rows

| Row | From the boards | Size, model |
| --- | --- | --- |
| 237l | Member (a member's own page) and Search ("Hire someone") | M, Sonnet |
| 237m | Member ("Change" on the always-asks rows) | M, Opus |
| 237n | StatesApproval ("Edited then approved", an expired ask) | L, Opus |
| 237o | StatesJob (Retry, "Try the last one again", "Start it again") and Mistake (quick picks) | M, Opus |
| 237p | Team, KitApproval and Map (the earned-trust offer) | M, Opus |
| 237q | Tools (Artifacts: everything the team made) | L, Opus |
| 237r | StatesCodeDev ("Pull request 12: lint failed. Tests passed.") | S, Sonnet |
| 237s | StatesCodeDev ("Kit needs a secret", a key moved to the vault) | L, Opus |
| 237t | Brain ("Say a new one in your own words") and StatesCustomize (a routine's last run) | M, Opus |
| 237u | Settings ("Delete this shop", "Export my data", the shop's name) and Security (your devices, sign out everywhere) | L, Opus |
| 237v | StatesSystem (server trouble), StatesOutside (asking before macOS does), StatesStress (99+), Activity (the saved line) | M, Sonnet |
| 237w | StatesSafety (two facts that disagree, a source that changed) | M, Opus |
| 237x | KitForms ("Reply language") and BrandVoice (the voice the owner picks), as the redesign's How Manut answers | M, Sonnet |
| 237y | Every board below under "Canvas fixes", but not the Thai boards | M, Sonnet |
| 237ya | MainTH and ApprovalsTH (waits for 334), with item 1 of "Canvas fixes" (the side menu) | S, Sonnet |
| 237z | The To review boards no row builds (the first decision above) | owner |

## Board by board

Common to every board with the app's frame: the side menu is the one from before item 323 (New, Needs you, Team, Code,
Artifacts, Customize, History, Recent and the budget pill; 237y), and the sample is the candle shop with Buddy (the
redesign's words, items 300 and 320; 237y). Those two are not repeated below.

### App screens

- **Welcome**: beyond 237c, the tagline is the old one; the app says "One app for your work: ask, and your team does it." (`src/i18n/en/onb.ts:9`). 237y.
- **Onboarding**: the three steps (Your shop, One channel, Your team) are not the first run since item 329: a name page, a chips page with Continue and Skip, "Creating…" and its error, then Manut's hello (`src/onboarding/Onboarding.tsx:1-14`, `docs/decisions/329-redesign-first-run.md`). 237y. The skipped questions asked in chat are 329b.
- **HomeEmpty**: "Three things to try first" is item 329's hello and starter cards (`src/pages/firstHello.ts`); the practice banner is wrong, since Practice belongs to a connection (`packages/member-grants/src/connection.ts:3-8`); three modes and Careful (`src/pages/home.ts:21-25`). 237y.
- **Main**: beyond 237c, the top bar (budget, links, Updates, Routines) and the morning-brief toast are gone in the redesign (Updates on Manut's page, `src/chat/parts/Header.tsx:34`; the daily summary, 333). Home's Approve covers a plain command only (`src/pages/home.ts:180-191`), not a LINE send. 237y.
- **Chat**: the Answer, Used and Steps tabs (247b leaves them), the Next follow-ups (the answer row is Copy, Regenerate and the cost, `docs/design/redesign/flows/chat.md:199`), the draft card's "Send it for me" (a draft opens beside the chat with Copy). 237y.
- **Search**: History is in ⌘K, not ⌘Y (`flows/chat.md:262`), 237y; the palette has no "Add a member" (`src/palette/registry.ts`), 237l.
- **Team**: the levels ("Small things", "Asks every time") and the practice switch on each member are not the app's: a member has powers that are Allowed, Asks first or Never, and a write always asks (`packages/member-grants/src/decide.ts:22-23`); hiring picks are the Add dialog's templates (237e). 237y. The earned-trust offer: 237p.
- **Member**: the level dial and "What Nam remembers" (237y); a member's page with what it may do and its last jobs (237l); Never for a power (237m, `addm.powersWhy`, `docs/decisions/327-redesign-team.md:66`); the cost this month is 237g.
- **MemberLook**: drawn, initial and picture looks with hair and Lively, Calm or Still are item 322's editor (colour, accessory, name; `src/pages/LookEditor.tsx:1-6`) with one Faces move switch. 237y.
- **Job**: matches the job page; the app shows a job beside the chat (item 325) and shares a chat or an artifact, not a job (`flows/account.md:311`). 237y.
- **Code**: the Simple and Developer switch (item 328), Rewind under the box, "Put up for review" (`docs/code-editor.md:24`), the agent's own effort word and the plan as a note in the model menu (`docs/decisions/252-lane-row.md:7-8`). 237y.
- **Tools (Artifacts)**: the app lists the public links only (`src/pages/ArtifactsPage.tsx:1-15`); the board and the redesign list everything the team made (`flows/more.md:31`). 237q. Put it live is the owner's until launch (row 293).
- **History**: matches (`src/pages/HistoryPage.tsx`), apart from History leaving the menu for ⌘K (237y).
- **Brain (Customize: memory and routines)**: memory and night replies match (237f, 237j); Budget and plan is 237g; "Say a new one in your own words" answers "Not yet: this needs a model" (`src/pages/CustomizePage.tsx:539-541`), 237t.
- **Connections**: beyond 237c, the AI models block is the chat box's model menu with prices (238ib) and "Plans you already pay for" and GitHub are Settings › Providers (237y); the channels are 188 and the platforms' own applications; the cloud outpost is 187.
- **Money**: 237g; the redesign moves it to Settings › Budget and makes raising the limit an approval (`flows/account.md:269-309`, `:282`), 237g (the approval's one owner; 237y redraws the boards); the plan's prices are 189; the growth brief is 237z.
- **Settings**: Lively, Calm and Still are the Faces move switch (`src/i18n/en/look.ts:81`); "Playful status words" are gone (`flows/chat.md:153`); the brief switches are routines and Notify me; the profile is not drawn in the redesign; "Signed in with LINE" (237y). Delete the workspace, export first, and rename it: 237u.
- **Plan** and **Billing**: payments, 189. When 189 starts: the owner's 2 Dec decision is one plan paid on Stripe's own page, so the in-app card form goes (`docs/decisions/2026-12-02-stripe-subscription-payments.md`).
- **Help**: Report a problem stays on this Mac with Copy, "Ask my coding agent to fix it" and "Draft an issue" (`src/report/ReportPage.tsx:1-12`), 237y; articles, people answering and support channels, 237z.
- **Security**: "Ways to sign in" with LINE, Google and Change email are not the app's (Apple or an email code, `docs/sign-in-options.md`), 237y; the owner's own devices and Sign out everywhere (`src/pages/SecurityPane.tsx:1-5` lists helpers only; `flows/account.md:410`), 237u; two-step sign-in and Touch ID, 237z.
- **Updates**: a view of its own from Manut's header, with no All and Unread tabs and no "Mark all as read" (`docs/decisions/333a-update-feed.md`, `src/pages/UpdatesPage.tsx:1-9`); its Home still draws three modes and Approve; the budget post comes at 80% (`apps/api/src/model-meter.ts:231-237`); the new-device card names no place (`src/i18n/en/mfeed.ts:24`). 237y. Reconnect is 188; the weekly report is 237z.
- **Activity**: beyond 237c it matches `src/pages/ActivityPage.tsx`; after a save the dialog closes and says nothing (`:661-667`), and the board's "in your Downloads folder" is wrong since the person picks the place (237b). 237v.
- **Report**: every figure comes from the channels (188); 237z.

### To review

- **MemberLook**: as above. **PauseAll**: 237c's.
- **ChecklistReview**: five entries are out of date (helpers are built, 237i and 237k; sign-in is Apple or an email code; there is an update feed, 333; the phone app is being built, 335 on; lane rows reorder, 258b). 237y.
- **ScenarioReview**: several workspaces are built (`docs/several-shops.md`); a helper's approving follows the permission (`docs/design/redesign/README.md`, Corrections); Touch ID is the phone's Face ID or Touch ID (`flows/machines.md:183-191`). 237y. Numbers hidden from the AI: 237z.
- **Mistake**: quick picks (`flows/team.md:186`; the app is free text, `src/canvas/JobCanvas.tsx:256-257`), 237o; "Draft a correction" and the Flagged and Corrected stages are a thread to the member (`docs/decisions/237a-job-buttons.md:28`), 237y.
- **Incident**: live pages (293, until launch) and payments (189); 237z.
- **Away**: the holding reply reaches customers and "nothing expires" is 239b; the cover is People's (`people.away.*`). 237z.
- **WelcomeBack**: the digest is Manut's Updates; "Approve these 3" does not exist (237y); answered alone and customers waiting, 237z.
- **Hire**: Add is a dialog with templates (237e), 237y; the plan places and Add from chat are 327b; the cost per role is 189.
- **Connect**: Google Sheets' connect has the same shape (`src/i18n/en/google.ts`); Lazada and LINE are the platforms' and 188's.
- **Privacy**: every switch is customers' data or legal. 237z.
- **StatesAsks**: questions and "answered elsewhere" match (`card.question`, `card.answeredElsewhere`); "Remember this for next time", a fact's end date and photo picks are not the redesign's question card (`flows/approvals.md:31`), 237y; the handover and a big send that asks twice, 237z.
- **StatesSafety**: two facts that disagree and a fact whose source changed (`flows/more.md:105-111`; `packages/shop-memory/src/index.ts:16` has confirmed and waiting only), 237w; "This is wrong" is the job's "Something was wrong" (237a), 237y; flagged customer messages and handovers are 188's; "never claims to be a person", 237z.
- **StatesLimits**: the 14-day trial is a small free cap (`docs/decisions/2026-12-06-owner-answers.md:10`, 305b); Kit spends nothing from the AI budget (`src/i18n/en/lane.ts:332-334`). 237y. "The team is full" is 327b; plans are 189; the cost estimate, 237z.
- **StatesTeamMore**: working hours, Resting, queues and work passed between members are the redesign's status words (`flows/team.md:15`); Let go with 30 days kept is Remove with an 8-second Undo (`docs/decisions/327-redesign-team.md:72`). 237y.
- **StatesCodeDev**: asks, the dial, Rewind and what keeps running are built (`src/i18n/en/kit.ts`, `rw.ts`, `run.ts`); "Use the AI budget for this job" is gone by the owner's answer (293), 237y; check names on the row, 237r; a secret asked mid-turn and a found key moved out, 237s.
- **StatesOutside**: notifications, hidden details, the Dock badge and the microphone match (`src/i18n/en/out.ts`, `voice.ts`); the quiet-hours hint, the quit card without a cloud outpost, start at login as part of Run as a machine, and no LINE sign-in, 237y; asking before macOS does and the line when notifications are off (`src/lib/notify.ts:274-289`), 237v.
- **Emails**: the code email's subject leaves the code out and says so differently (`apps/api/src/email-code.ts:267-289`), 237y; the LINE cards are 188, receipts 189, the weekly report and help address 237z.
- **StatesStress**: "Approve 48" (Needs you settles nothing) and "฿312 of ฿300" (the gateway refuses before the cap, `apps/api/src/model-gateway.ts:13-15`), 237y; the menu's Needs you count is not capped (`src/sidebar/Sidebar.tsx:192-196`; the Dock caps at 99, `src/app/badge.ts:19`), 237v; Thai dates, 334.
- **People**: beyond 237c, the cover is one helper until a day, not a switch (`people.away.note`). 237y.
- **Calendar**: no document, row or redesign flow has a posts calendar, and scheduling would separate approving from sending. 237z.
- **StatesPeople**: beyond 237c, the new-device alert's buttons are Look first and Later (`packages/notify-rules/src/index.ts:210-216`). 237y.
- **StatesSlips**: payments, 189; "It arrived, confirm" on a Needs you card would be Look first.

### States

- **Map**: every screen it lists is in the app or a row, but the trust levels, face looks and movement settings, working words and Chat, Team and Code (237y); away, welcome back, privacy, the calendar, a live page's problem and the growth brief (237z).
- **StatesAsk**: typing, voice, sending, Stop, Try again and offline match; three modes and "3 things used" (237y); "Raise the limit" is 237g.
- **StatesApproval**: Approve, Edit, No and Always allow on Needs you, "Approve 2", Undo after a No and Retry after a failure are not the app's (`src/pages/NeedsPage.tsx:1-10`; `flows/approvals.md:60`, `:67`, `:126`), 237y; Change before approving and Ask again after an ask expired (`flows/approvals.md:61`, `:145`; `src/chat/cards/respond.ts:34-38`), 237n.
- **StatesTeam**: Working, Needs you with Look first and Paused with Resume match; the practice status, the level dial and Idle and Could not finish ("Free", "Needs a look", `flows/team.md:43`), 237y; the earned-trust offer, 237p.
- **StatesJob**: the stages match `src/pages/job.ts`; a failed, part-done or cancelled job offers nothing to do next (`job.step.failed`, `job.step.partly`), while the board draws Retry, "Try the last one again" and "Start it again" and the redesign "Try this step again, or Skip" (`flows/team.md:149`). 237o.
- **StatesCode**: the lanes and tests match; the Artifacts states are the owner's until launch (293) and the list of everything made is 237q.
- **StatesCustomize**: the vault matches; a routine's last run (the API sends `lastRun`, `apps/api/src/routine-setup.ts:64`; the desktop drops it, `src/runtime/http/view.ts:347`), 237t; "Forgotten, with Undo" (a fact is forgotten through an ask, item 175) and "Running 2 jobs", 237y; connections, 188; the cloud outpost, 187.
- **StatesMoney**: 237g; the warning comes once at 80% and the cap's words say "until next month" (`src/i18n/en/rt.ts:148`), 237y; plans, 189.
- **StatesSystem**: the redesign's state patterns (`src/i18n/en/states.ts`), a ready update as a dot and Settings › Updates (`src/i18n/en/upd.ts`), signing out to the sign-in page, 237y; the server-trouble state (`flows/account.md:434`), 237v.
- **StatesFaces**: 12 states and three movement levels are six states and Faces move (`packages/faces/src/draw.ts:19-20`). 237y.
- **StatesForms**: the email code sign-in matches item 305; a session lasts 30 days from last use and 90 at most (`apps/api/src/auth-object.ts:84-88`), files are no longer examples (`src/i18n/en/rt.ts:156-168`), 237y; contact, feedback and maintenance, 237z.

### Brand CI

- **BrandCover**: "Polite the Thai way" and "Thai shop and SME owners" (the redesign's voice, `docs/design/redesign/design-system/README.md:16-28`). 237y.
- **Logo** and **BrandLogoRules**: one colour way, no ear, and the mark at 16px in the menu (`src/sidebar/Sidebar.tsx:190`); Manut's face is the mark (322). 237y.
- **BrandColour** and **BrandContrast**: the team pastels are the `face-*` tokens (322); Checked text is #16783A and the filled danger button's darker red has no row (321). 237y.
- **BrandType**: the system font is the default and Geist a choice (`docs/decisions/99e-fonts.md`); the Thai sample's particles; no 11px initials (322). 237y.
- **BrandShape**: corners and sizes match `packages/ui-kit/tokens.json`; "seven rows" and the Chat, Team and Code switch, 237y.
- **BrandMotion**: no Capsule, Arrive, Leave or Spin row (`docs/motion.md:47-58`); a waiting face no longer moves (`:17-18`); made-up working words; the open-source kits section. 237y (checklist items 3 and 26).
- **BrandVoice** and **BrandWords**: "best friend with a PhD", Automations not Routines (323), no particle, Manut not Buddy, the real step instead of playful words (decision 168). 237y.
- **BrandIcons**: the tray for Needs you, a pencil for New chat, a grid for More (`src/sidebar/menuIcons.tsx`), and the icons the app draws beyond the board (`src/ui/icons.tsx`, `DRAWN`). 237y.
- **BrandAccess**: ⌘Y and ⌘Return do not exist; ⌘, for Settings, the mode switch's arrows, `aria-modal` and the stronger hairline are built (`src/app/keys.ts:88`, `src/ui/ConfirmDialog.tsx:82`, `src/theme/contrast.css`); the approval card's 1, 2 and 3 keys are missing (`src/app/keys.ts:14`). 237y.
- **BrandLayout**: the smallest window is 900 by 600 (`src-tauri/tauri.conf.json:19-20`), 237y; the compact list and `--space-*` names are proposals no one took up.
- **BrandThai**: the redesign's word list replaces it (`docs/design/redesign/flows/words.html`), 334.

### Components

- **Handoff**, **HandoffMap**, **Tokens** and **AUTHORING.md**: shadcn/ui, affectUI, the `dark` class and Google Fonts are not the app's (`@manut/ui-kit`, `data-theme`, bundled fonts); the map should name ui-kit's exports; the changelog stops at 0.2 (the kit is 0.4). 237y. In this repository, `packages/ui-kit/tokens.json` still says the `dark` class and "Buddy's face": a one-line fix for whoever next touches the kit.
- **KitActions**, **KitForms**, **KitNavigation**, **KitStatus**, **KitAsk**, **KitApproval**, **KitLists**, **KitMore**: the controls' spec is now `docs/design/redesign/flows/states.html` with ui-kit's `k-*` classes (`packages/ui-kit/README.md:6-9`); on them: Chat and Make, the per-power answers, no ⌘Return, the menu of 323, the capsule in place of working words, faces with no initials, the approval card's Send it, Change and Not now (309), no typed-name second step but for a workspace's deletion from a link (`flows/weblinks.md:102`), and the old shop's orders and stock controls. 237y. The budget pieces are 237g, LINE 188, the morning brief 333, the reply language 237x, the earned-trust offer 237p.
- **KitCode**: matches (rows 247, 250, 252).
- **KitFaces**: `@manut/faces` replaces it (six states, Faces move, the logo with one thing worn; 322); the upload limits are 238h's. 237y.

### Later (Thai, parked)

- **MainTH** and **ApprovalsTH**: they still draw what 237c took off the English boards (three modes, Approve on the cards). 237ya, which waits for 334; the words are 334's.

## Canvas fixes (row 237y)

Back up each board first, to `~/Developer/manut-ai-artifacts/app-screens/backup-<date>/before-237y/`, as 237c did.

1. The side menu on every app board: item 323's five links, chats grouped by day, More and the account menu (`src/sidebar/menu.ts`, `docs/decisions/323-redesign-sidebar.md`).
2. The redesign's words on every board: Manut, not Buddy (320), and no "shop" (300). The sample world may stay, or move to Practice's studio.
3. Row 168's capsule back on the canvas: the KitCapsule board, the capsule on KitStatus and BrandMotion, AUTHORING.md's classes, and `project/app.css` and `project/tokens.json` copied from `packages/ui-kit`.
4. Home's two modes wherever Home is drawn again: HomeEmpty, Updates, KitActions, KitAsk, BrandShape's words, Map; and Home's Approve only for a plain command.
5. Needs you settles nothing and an approval card's buttons are Send it, Change and Not now: StatesApproval, StatesStress, KitApproval, WelcomeBack, StatesSlips.
6. A member's powers (Allowed, Asks first, Never) in place of the level dial, and Practice as a connection's: Team, Member, StatesTeam, StatesTeamMore, HomeEmpty, KitActions, KitLists, Map.
7. Faces from `@manut/faces`: KitFaces, StatesFaces, MemberLook, KitStatus, BrandColour, BrandLogoRules, Logo, BrandType.
8. The real step, not working words, and a waiting face that stays still: BrandWords, BrandMotion, KitStatus, Settings, Main and Team's working pills.
9. The chat's answer row, the draft beside the chat, no Next: Chat, StatesAsk, KitAsk, KitNavigation, StatesAsks.
10. Onboarding redrawn to item 329's first run, and Welcome's tagline.
11. Sign-in as it is: no LINE or Google on Settings, Security, StatesOutside, ChecklistReview; the code email's subject (Emails); the session's 30 and 90 days (StatesForms).
12. Money as it is: Settings › Budget and its approval, 80% once, "until next month", no trial, Kit off the AI budget, no overshoot: Money, StatesMoney, StatesLimits, StatesStress, StatesCodeDev.
13. Updates as Manut's own view: Updates, WelcomeBack, Main.
14. Help's Report a problem on this Mac: Help.
15. Code's switch, Rewind, "Put up for review", the effort word and the plan note: Code.
16. Connections and Customize as they are: the model menu, Settings › Providers, "Forget" through an ask, "Running 2 steps": Connections, StatesCustomize.
17. Settings' Faces move, Notify me and no profile: Settings. People's cover: People. The new-device alert's Look first and Later: StatesPeople.
18. A job beside the chat and a correction as a thread: Job, Mistake.
19. ⌘K for History and the keys that exist: Search, BrandAccess.
20. The system states of the redesign: StatesSystem, StatesOutside.
21. The brand as the redesign has it: BrandCover, BrandVoice, BrandType, BrandLayout, BrandIcons, BrandContrast, Logo.
22. Handoff, HandoffMap, Tokens and AUTHORING.md without shadcn or affectUI, the kit boards pointing to `flows/states.html` and ui-kit's classes.
23. Map, ChecklistReview and ScenarioReview's out-of-date entries.
24. StatesTeamMore's status words and Remove with Undo; Hire as the Add dialog.
25. Moved to row 237ya (it waits for 334), so 237y can be marked done without losing it. The side menu of item 1 is also 237ya's for MainTH and ApprovalsTH.
26. BrandMotion's Arrive, Leave and Spin rows (`docs/motion.md:47-58`), its waiting face made still (`:17-18`) and its open-source kits section, with the capsule row of item 3.
