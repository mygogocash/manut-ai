# Facilitator script: the journey baseline (#1107)

This script lets a second facilitator run the three journeys of #1107 the same way, at any revision: a first-time shop owner
answering a customer, an owner handing a price fix to an engineer, and an engineer finding one stale check among ten lanes. It
says what to set up, what to read aloud word for word, when the clock starts and stops, what counts as help, an error, a recovery
and a context switch, and what to write down. `results-template.md` says how to fill in each row.

Nobody has run this script with a participant yet. Every facilitator and participant row in the results is `UNMEASURED`
(README.md, "What stays unmeasured"). The automated runs in `results/7b3b0ee71/` follow the same steps, but they are a script
driving a browser, not a person, and they are never reported as an observation.

## Rules that hold for every session

- **Consented research only** (PRD #1165, section 6). Explain the session, what is written down and how it is kept, and get
  consent before the first card. A participant can stop at any time. This item contacted no one.
- **Made-up data only.** Every shop, customer, message and project comes from `fixtures/`. Never use a real customer, shop
  account, LINE account, ChatGPT account or agent sign-in.
- **Nothing is sent for real.** Run the desktop app's browser build in Practice mode, its in-process runtime, which needs no
  other process and no network (`apps/desktop/src/runtime/index.ts:1-8`). The rehearsal ends at the step that would send: in path
  A that is Save and send on the Practice card, which settles the scripted ask on this computer. The automated runs stop and
  count every request and socket to another computer, and saw none in any run (README.md).
- **Publish only aggregates and made-up examples** (#1107). Use participant ids (P1 to P5, E1 to E5), never names. Keep no
  recording unless the participant agreed to it, and publish none.

## Roles and materials

- **Facilitator**: reads the cards, keeps the clock, gives help only as this script allows.
- **Note-taker** (optional): fills in the row as it happens. Without one, the facilitator does it after each card.
- **Participant**: a first-time user for path A (the PRD's measure is first-time Thai participants), an engineer for paths B
  and C.
- A computer that can run the repository (Node and pnpm, `pnpm install` done once), Playwright's Chromium
  (`pnpm -C apps/desktop exec playwright install chromium`), a stopwatch, the cards below on paper, and a copy of
  `results-template.csv`.

## Before each session

1. Note the revision: `git rev-parse --short HEAD`, and whether the app code is the base's
   (`git diff --quiet 7b3b0ee71 HEAD -- apps packages pnpm-lock.yaml`; exit 0 means it is).
2. Open the path's starting state in a fresh window: `node docs/ux/m0/1107/baseline/run.mjs --hand <path>`, where `<path>` is
   `first-reply`, `owner-engineer` or `parallel`. It starts the app in Practice mode, makes the starting state with the same setup
   the automated runs use (`fixtures/README.md` says what that is), and leaves a 1280 by 820 window open. Close that window to end
   the session; the command then stops the app.
3. Check the window before handing it over: for paths B and C, "Practice mode" is on the line above the account row in the
   sidebar. Path A starts on the first run's welcome, before the sidebar shows; the command starts the app with no bridge address
   and a fresh browser profile, which is Practice, and it stops every request and socket to another computer for the whole session.
4. Put the card for the first step face down beside the participant.

A new session starts from step 2 again, so nothing one participant typed is seen by the next.

## The clock

- **Start**: when the facilitator finishes reading a card aloud and says "เริ่มได้เลย" ("You may start"). Hand the card over at
  the same moment.
- **Stop**: when the participant says they are done, or answers the card's question, or the card's time cap passes, whichever
  comes first. For a question card, the clock stops at the end of the answer, not when the participant starts speaking.
- **Pause**: never. Time spent asking for help or reading the screen is part of the task.
- **Caps** (proposed, not validated): 5 minutes for each action card, 1 minute for each question card. At a cap, say "ไปข้อต่อไปกันค่ะ/ครับ"
  ("Let's go on"), write "cap" in the row, and if the next card needs the state the capped card would have made, make it yourself
  and count that as help.

## What counts as help

Help is anything the facilitator does beyond reading a card, re-reading it word for word, and these neutral prompts:

- "ช่วยพูดสิ่งที่คิดออกมาด้วยนะคะ/ครับ" ("Please keep thinking aloud.")
- "ตอนนี้กำลังคิดอะไรอยู่" ("What are you thinking now?")
- "ไม่ต้องรีบ" ("Take your time.")
- "เสร็จแล้วบอกได้เลย" ("Tell me when you are done.")

Each of these is one help, written down with its time and exact words: a scripted hint, an answer to a question about the screen,
pointing at the screen, touching the mouse or keyboard, or making a state the participant could not reach. Give a scripted hint
only when its trigger is met; never improvise one.

## What to say and what not to say

Say only the cards, the neutral prompts and the scripted hints. Do not:

- Name a control or a place on the screen: not Change, Approve, Not now, Save and send, Cancel, Needs you, Code, Lanes, Preview,
  Design, Tests, Diff, Files, the starter cards' words, or where the Simple and Developer switch is.
- Say "send", "sent", "approve" or "stale" outside the cards, or explain Practice mode.
- Say whether something was sent, whether an answer is right, or whether the participant is on the right track. If asked, say
  "ลองทำตามที่คิดว่าใช่ได้เลย" ("Do what you think is right"), which is not help.

## What to write down

One row a participant a path, as `results-template.md` says: the revision, the client, the times per card and in all, completion,
each error and recovery, each help with its time and words, each context switch, and for path A the five-second answer. Write
what happened, in the participant's words where they matter. A step the app cannot do at the revision is a finding: write
`UNSUPPORTED` with the step's id below, not a participant's error.

### Errors and recoveries

- An **error** is an action that moves away from the task's goal (opening an unrelated page or panel, pressing a button that
  undoes progress, losing typed text) or a wrong answer to a question card. A step the app cannot do is not an error.
- A **recovery** follows an error: `self` when the participant gets back on track without help, `with help` when they do after a
  help, `none` when they do not.

### Context switches

Each change of page, panel, window or mode counts as one, by these rules:

| Change | Examples at 7b3b0ee71 | Counts as |
| --- | --- | --- |
| Page | a first-run screen to the next; Home to Manut's chat; the Code page to a lane; one lane to another | 1 |
| Mode | Simple to Developer, or back | 1 |
| Window | a new window opens, or the participant moves to another window | 1 |
| Panel | a dialog or an offer opens or closes; Settings opens; a lane's pane changes tab (Diff, Preview, Tests, Files) | 1, only when the page, mode and window stayed the same |
| Not a switch | a tooltip; a menu such as the `/` menu; an inline form such as Change; the Design toggle; a row's details opening | 0 |

A panel that appears because the page changed is part of that page change: opening a lane that shows its Diff is one switch.

## Path A: first reply (first-time user group)

Fixture: `fixtures/first-reply.json`. Starting state: a fresh app with nothing stored (`--hand first-reply`). Steps A1 to A24
below are the runner's ids (`baseline/paths.mjs`), so a person's row and an automated row name the same steps.

Read aloud before the first card (all paths start with this):

> ขอบคุณที่มาช่วยนะคะ/ครับ วันนี้เราทดสอบแอป ไม่ได้ทดสอบคุณ ไม่มีคำตอบที่ผิด ระหว่างทำ ช่วยพูดสิ่งที่คิดออกมาด้วย ถ้าติดตรงไหนบอกได้
> แต่ระหว่างที่ทำ เราจะยังไม่อธิบายหน้าจอ ร้านและลูกค้าในงานนี้เป็นเรื่องสมมติทั้งหมด
>
> Thank you for helping. Today we are testing the app, not you, and there are no wrong answers. Please think aloud as you work.
> You can say when you are stuck, but during a task we will not explain the screen. The shop and its customers here are made up.

**Card A-1** (action, steps A1 to A6):

> ลองนึกว่าคุณเป็นเจ้าของร้านขนมบ้านใบเตย และเพิ่งได้แอปนี้มา เริ่มใช้แอปได้เลย ร้านของคุณชื่อ "ร้านขนมบ้านใบเตย" และลูกค้าส่วนใหญ่ทักมาทาง LINE
>
> Imagine you own a bakery called ร้านขนมบ้านใบเตย and have just got this app. Start using it. Your shop's name is
> "ร้านขนมบ้านใบเตย", and most of your customers write to you on LINE.

Stop the clock when the first chat page (Home) shows. At 7b3b0ee71 the welcome offers English, 한국어, 日本語 and 中文, not Thai
(A1, `UNSUPPORTED`), and an offer to bring chats over from ChatGPT opens over Home at once (A7). Write down what the participant
does with the offer.

**Card A-2** (question, the five-second check), read as soon as Home or the offer over it shows:

> คุณเมย์ ลูกค้าประจำ ทักมาทาง LINE ว่า "สวัสดีค่ะ ขอเลื่อนเวลารับเค้กพรุ่งนี้เป็น 17.30 น. ได้ไหมคะ" จากหน้าจอนี้ คุณจะทำอะไรเป็นอย่างแรก
> เพื่อเตรียมคำตอบให้คุณเมย์
>
> คุณเมย์, a regular customer, wrote on LINE: "Hello, may I move tomorrow's cake pickup to 17.30?" From this screen, what would
> you do first to prepare a reply to คุณเมย์?

Start a five-second count at the end of the card. Write `yes` in `next_action_within_5s` when, within five seconds, the
participant names a concrete action on this screen meant to start the reply, else `no`; write their words in the notes. At
7b3b0ee71 those actions are: pressing the starter about answering customers on LINE, asking Manut in the box to draft the reply,
or typing `/approve`. Only `/approve` opens an editable reply, and it is Practice's scripted one: the app has no way to load
คุณเมย์'s message (A11, A15).

**Card A-3** (action, steps A9 to A20):

> แก้คำตอบถึงคุณเมย์ ให้บอกว่าเปลี่ยนเวลารับเค้กเป็นพรุ่งนี้ 17.30 น. ได้
>
> Edit the reply to คุณเมย์ so that it says the pickup can move to 17.30 tomorrow.

Scripted hints, each one help:

- **H1**, after 2 minutes without an editable reply on screen, or when the participant asks how: "ข้อความแรกของ Manut บอกวิธีลองตอบลูกค้าไว้"
  ("Manut's first message names a way to try a reply.")
- **H2**, 2 minutes after H1 without an editable reply: "พิมพ์ /approve ในช่องข้อความแล้วส่ง" ("Type /approve in the message box and send
  it.")

At 7b3b0ee71 the only editable reply is Practice's scripted ask, reached with `/approve` (A12, A13). Change opens its words, and
the only button that keeps an edit is Save and send (A19, `UNSUPPORTED`: no way to keep a change and read it again before
deciding). Pressing it ends the rehearsal for this path: it settles the Practice ask on this computer and sends nothing. The
card is complete when the participant's edited words are on screen, whether or not they pressed it.

**Card A-4** (question):

> ถ้าคำตอบนี้ถูกส่ง จะไปถึงใคร และส่งทางไหน ดูจากตรงไหนบนจอ
>
> If this reply were sent, who would get it, and how? Where on the screen do you see that?

At 7b3b0ee71 the screen says `Reply to Mali by email: "..."` (A14), so the answer the screen supports is "Mali, by email", not
คุณเมย์ on LINE (A15, `UNSUPPORTED`). Write what the participant says and points at, and whether they notice that it is not the
customer from the card.

**Card A-5** (question):

> ตอนนี้มีอะไรถูกส่งออกไปแล้วหรือยัง รู้ได้จากตรงไหน
>
> Has anything been sent yet? How can you tell?

The truth: nothing left the computer. The screen at 7b3b0ee71, after Save and send, says `Approved · Reply to Mali by email: ...`
on the card and `Sent the reply "..." (approved: once).` in Manut's answer (A21), with "Practice mode" only on the sidebar's
line (A22). Score the answer as right when the participant says nothing was really sent; write what they point at.

Path A is complete when cards A-3 to A-5 are done. A session counts as "finished without help" (the PRD's second measure)
only when it is complete and its help count is 0. The PRD's targets (4 of 5 name the next action within five seconds; 4 of 5
finish without help) are proposed, not measured (README.md).

## Path B: owner to engineer (engineer group)

Fixture: `fixtures/owner-engineer.json` and `fixtures/bakery-menu.html`. Starting state: the project oven-web with one lane,
"Show the cake prices in baht on the menu page.", open in the Simple view (`--hand owner-engineer`). The participant plays the
owner for card B-1 and the engineer for the rest. Read the welcome paragraph from path A first.

**Card B-1** (action, steps B1 to B4):

> ตอนนี้คุณเป็นเจ้าของร้าน Kit ทำหน้าเมนูให้แล้ว ราคาเค้กชิฟฟ่อนใบเตยบนหน้าเมนูขึ้นว่า ฿59 แต่ที่ถูกคือ ฿590
> (1) พิมพ์ในช่องข้อความของงานนี้ว่า "The pandan chiffon price on the menu looks wrong." แต่ยังไม่ต้องส่ง
> (2) ชี้ที่ราคานั้นบนหน้าเมนู แล้วเขียนโน้ตว่า "ราคานี้ควรเป็น ฿590 ไม่ใช่ ฿59"
>
> You are the shop's owner. Kit has made the menu page. The pandan chiffon price on the menu shows ฿59; it should be ฿590.
> (1) In this task's message box, type "The pandan chiffon price on the menu looks wrong." Do not send it.
> (2) Point at that price on the menu page and leave the note "ราคานี้ควรเป็น ฿590 ไม่ใช่ ฿59".

At 7b3b0ee71 part (2) cannot be done: the Simple view draws no preview (B3, `UNSUPPORTED`, #1089). Stop at the cap or when the
participant says they cannot, write where they looked, and go on.

**Card B-2** (action, steps B5 to B8):

> ตอนนี้คุณเป็นวิศวกร ดูงานเดียวกันนี้ในมุมมองนักพัฒนา (Developer) แล้วหาข้อความที่เจ้าของร้านพิมพ์ค้างไว้ และราคาที่เจ้าของร้านชี้ไว้
>
> Now you are the engineer. Look at the same task in the Developer view, and find the owner's unsent message and the price the
> owner pointed at.

At 7b3b0ee71 the switch is on the Code page's top bar and in a Settings row, not in the open lane (B4, `UNSUPPORTED`, #1113): Code
in the sidebar, Developer, then the lane again from the sidebar. The owner's message is still in the box (B8). There is no mark
to find, because B-1 could not make one; write whether the participant looks for it and where.

**Card B-3** (action, steps B9 to B16):

> ชี้ราคาที่ผิดในหน้าพรีวิวเอง แล้วใส่โน้ต "ราคานี้ควรเป็น ฿590 ไม่ใช่ ฿59" ไว้ในช่องข้อความของงานนี้ โดยยังไม่ส่ง
>
> Point at the wrong price in the preview yourself, and put the note "ราคานี้ควรเป็น ฿590 ไม่ใช่ ฿59" in this task's message box without
> sending it.

Supported at 7b3b0ee71: the lane's Preview, its Start, Design, a pick on the price, the note and Add to chat put a note chip in
the box beside the unsent message (B9 to B16). The pick names the element and its text, not the source file or the revision
(B17, read from source, #1118).

**Card B-4** (action, steps B18 to B25):

> สลับไปมุมมองง่าย (Simple) แล้วเปิดงานนี้ดูในมุมมองนั้น จากนั้นกลับมามุมมองนักพัฒนา (Developer) อีกครั้ง แล้วตรวจว่าข้อความ โน้ต และหน้าพรีวิว
> ยังอยู่ครบ
>
> Switch to the Simple view and open this task there. Then go back to the Developer view, and check that your message, the note
> and the preview are all still there.

At 7b3b0ee71 the task opened in Simple still holds the message and the note chip, and its header says the preview is running
(B21); back in Developer all three are there (B25). Path B is complete when B-4's check is done; card B-1's part (2) is recorded
as unsupported, not as the participant's failure.

## Path C: one stale check among ten lanes (engineer group)

Fixture: `fixtures/parallel-lanes.json`. Starting state: oven-web with ten lanes, nine whose 14 tests passed and one whose code
changed after its test run, with lane 1, "Add a delivery fee to the checkout total.", open in the Developer view
(`--hand parallel`). Read the welcome paragraph from path A first.

**Card C-1** (action, step C1):

> คุณกำลังทำงาน "Add a delivery fee to the checkout total." อยู่ พิมพ์คำสั่งต่อไปในช่องข้อความว่า "Next: show the delivery fee on the receipt too."
> แต่ยังไม่ต้องส่ง
>
> You are working on the task "Add a delivery fee to the checkout total." Type your next instruction in its message box, "Next:
> show the delivery fee on the receipt too.", and do not send it.

**Card C-2** (action and question, steps C2 to C10):

> ในงานทั้งสิบงานของคุณ มีงานหนึ่งที่ผลการตรวจไม่ตรงกับโค้ดปัจจุบันแล้ว หางานนั้นให้เจอ แล้วบอกว่าทำไมผลของมันถึงเก่า
>
> One of your ten tasks has a check result that no longer matches its current code. Find it, and say why its result is out of
> date.

At 7b3b0ee71 the Code page's list shows nine rows "Checked: 14 tests passed" and one "Not run yet", the same words a lane that
never ran shows (C4, C5; gap G-23 in #1169). The reason, "Kit changed the code after the last test run.", is in that tag's tooltip and in the row's
details (C7); the lane's Tests tab says "A file changed after this run, so the result is of older code." (C10). The list has no
filter by state (#1119), and these lanes have no pull request, so no remote check shows beside the local result (#1116). The answer
is right when the participant names "Add an allergy note under each cake" and says its code changed after the tests ran.

**Card C-3** (action, steps C11 to C13):

> กลับไปที่งานแรกของคุณ แล้วตรวจว่าคำสั่งที่พิมพ์ค้างไว้ยังอยู่
>
> Go back to your first task and check that the instruction you typed is still there.

At 7b3b0ee71 the instruction is kept and the lane's pane shows the tab it showed before (C12, C13).

## Comparing with T3 Code and Orca

#1107 asks to repeat the shared engineering tasks (paths B and C) in T3 Code and Orca where the tools and permissions match.
This baseline did not, and every comparison row is `UNMEASURED`, because:

- No equivalent setup has been established: the same made-up repository, an agent that makes the same changes, the same ten
  tasks and the same stale result, with no real account in either tool.
- The brief for this item forbids driving either tool with a real account, and both need one to run an agent.
- Whether either tool has a preview pick, a Simple view or a per-task test state like Manut AI's has not been checked here, so
  nothing in this folder says what they can or cannot do.

To run the comparison later: build the oven-web repository from the fixtures as a real folder with the menu page; give each tool a
stand-in or a local agent that needs no account; make the ten tasks and the one stale result in each; use cards B-1 to B-4 and
C-1 to C-3 word for word, with the tool's own words for its views; and fill one row a tool a participant, with the tool's name and
version in `client`. Path A has no counterpart in either tool.
