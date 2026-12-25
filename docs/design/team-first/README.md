# The team-first redesign: a proposal

Status: **proposed on 25 Dec 2026 and waiting for the owner's review.** Nothing here is approved or built, so it has no
row in `docs/plan.md` and no file in `docs/decisions/`; both come after the review. Until then the design approved on 4
Dec 2026 (`docs/design/redesign/`) is the spec. Paths and line numbers are those of `alpha` at `7b7016968`; one that
names no package is under `apps/desktop/src/`, or under `apps/api/src/` in step 4.

The owner asked for the design before any code. It is a canvas to look at and press, private to the owner:
https://claude.ai/artifact/X9ZjZ41ycBc9Mu75TimLQV

| Page | What it holds |
| --- | --- |
| Try it | Two prototypes to press: the desktop app and the phone |
| Desktop screens | Twelve: Home, chats, an approval, a question, Needs you, a result, a member, adding one, the library, two in dark |
| Phone screens | Eight: Home, an approval, a question, Needs you, a member, two in Thai, one in dark |
| Look and colour | The look on one sheet, and four choices for the colour that means yes |
| Today and after | Three screens of today's app, each beside the same moment in the design |
| Findings and plan | What other apps do, what changes, the order of work, and what needs the owner |

Every name, message and sum on its screens is sample data.

## The idea

Put the team where people look first. Home opens with one sentence of news about the team and one box. The side menu
lists the team the way a chat app lists people: a face, a name, a time, and what that person is doing. Someone asks,
Manut gives the job to the right member, and what would leave the app waits on one card whose button says what it does.

This keeps the approved design's first rule: the app stays chat-first, with one box, and every job is a chat. What
changes is who is seen around it. Today the team, which is what sets Manut AI apart, sits behind three doors (Manut, My
team and Characters), and Home opens with modes, a greeting and a line about the connection.

## What other apps do now

Read on 24 and 25 Dec 2026 on public pages: the makers' own help pages, posts and release notes, and one news report.
Nobody signed in to any of them, so what those pages leave out is not known here.

| | Claude | ChatGPT | Grok Bot, and OpenAI's Dots | In this design |
| --- | --- | --- | --- | --- |
| Where you start | One box, no mode to pick. Chat and Cowork [began merging](https://claude.com/resources/articles/cowork-is-now-claude) on 16 Sep 2026, plan by plan | One box. [Chat and Work](https://learn.chatgpt.com/docs/whats-new/chat-and-work.md) share one place since 14 Dec 2026 | You [open a helper by name](https://grok.com/guides/bot/grok-bot-101) and talk | One box, no Chat or Make |
| Side menu | [New chat, Pinned, Sections, Recents, Projects, Your library, Explore](https://support.claude.com/en/articles/18694317-get-started-with-the-new-look-in-claude), still a beta | A July 2026 redesign [buried chat history](https://digitaltrends.com/computing/openai-patches-chatgpt-desktop-after-user-backlash-over-its-recent-redesign); it came back after complaints | A list of the helpers, [to pin or hide](https://grok.com/product/bot/changelog) | The team, then Recents, always in reach |
| Asking first | [Auto or Manual](https://support.claude.com/en/articles/16761823-claude-cowork-and-chat-are-one-claude), and one tool can be set to Always ask | Approve or decline on the screen; [a spoken yes is not accepted](https://help.openai.com/en/articles/11752874-chatgpt-agent) | Grok: [you choose which actions need a yes](https://grok.com/product/bot). Dots: [asking for a draft does not allow sending it](https://help.openai.com/articles/20001530) | Sending, posting, paying and deleting ask |
| Buttons on a card | Not stated on the pages read | [Two at most](https://developers.openai.com/apps-sdk/concepts/ui-guidelines), for cards from other apps | Not stated on the pages read | Three: the act, Change, Not now |
| What was made | [Opens beside the chat](https://support.claude.com/en/articles/13641943-visual-and-interactive-content) and stays in Your library | A library, with [recent files](https://help.openai.com/en/articles/6825453-chatgpt-release-notes) | A [Library](https://grok.com/product/bot/changelog) | Beside the chat, and a Library sorted by person |
| Memory | [Open, change and delete](https://support.claude.com/en/articles/11817273-use-claude-s-chat-search-and-memory-to-build-on-previous-context) each entry | [One summary](https://help.openai.com/en/articles/6825453-chatgpt-release-notes), to delete or switch off | Dots: [single memories](https://help.openai.com/articles/20001529) cannot be seen or deleted | No change: each fact can already be read, corrected and forgotten, with its source |
| Regular jobs | [Scheduled tasks](https://claude.com/docs/cowork/scheduled-tasks) | [Scheduled tasks](https://help.openai.com/en/articles/6825453-chatgpt-release-notes), with a page in the side menu since 17 Jun 2026 | [By time or by event](https://grok.com/guides/bot/grok-bot-101) | A finished job offers "Do this every morning" |

One finding shapes the approval card more than any screen does. People say yes almost without looking. Anthropic reports
that people using Claude Code approve [93%](https://www.anthropic.com/engineering/claude-code-auto-mode) (Mar 2026) to
[97%](https://claude.com/blog/auto-mode-default-in-claude-code) (Aug 2026) of requests. In its own study of a coding
tool, 1,053 paid testers were each shown one clearly dangerous command: 13.6% (143) caught it, about 17% early in a
session and about 5% after 50 or more requests. It is one maker's study, and of commands, not of messages to customers.
The lesson taken here is to ask seldom, show the whole message and the exact sum, and never offer one yes for
everything.

What is not taken from any of them: a mark or anything drawn like one, a product's name as a label, typefaces, drawings,
an exact palette, or sentences. The look stays the one approved on 4 Dec: paper, ink, a serif for what is said to the
person, and the team's own cut-paper faces.

## OpenBot

The owner asked whether [OpenBot](https://github.com/openbot-hub/openbot) could be reused whole. As its licence stands,
it cannot. Since commit `5f733c89bd` (20 Aug 2026) its code is under PolyForm Noncommercial 1.0.0, which does not cover
commercial use without a separate agreement, and this repository is public under the MIT licence, so a copy here would
also hand it on under terms its owners did not give. Nothing was cloned, run or copied.

Three of its ideas are in this design, to be written from scratch: a list of members with what each is doing, one owner
for each job, and adding a member from a sentence. One of its defaults is refused: full access without asking.

Its last copy under Apache-2.0 is commit `a6fe240209e5` (v0.1.11, the same day). Some of the background parts there are
plain TypeScript and could be lifted with their licence, their NOTICE and a line in this repository's Credits; its
screens are SolidJS in Electron and do not fit React in Tauri. Whether to lift any is the owner's choice.

## The work, in seven steps

Each bullet is about one pull request into `alpha`. The test named is the one to write first and watch fail. Each new
word is needed in the app's five languages.

### 1. Go back to what is already approved

Needs nothing new from the owner, but it moves the Review button of `#1152`. Today's card has drifted from
`docs/design/redesign/flows/approvals.md`: up to five buttons, the message in code lettering, and a main button that
says Approve.

- **The words.** Add `hchat`, `card` and `member` to `EVERYDAY` (`apps/desktop/src/i18n/vocabulary.test.ts:10`). Run on
  25 Dec with those three added, the test finds 24 strings that still say thread, agent or conversation: six each in
  English, Japanese, Korean and Chinese, and none in Thai. It stops at the first language that fails, so fix one and run
  it again.
- **The message reads as a message.** Today a reply to a customer is drawn as a command is: small code lettering, in a
  block that scrolls after about seven lines (`chat/cards/cards.css:87`), so a long one can be approved half read. Draw
  it in the reading face, as a browser form's sentence already is (`.card-cmd.whole`, `chat/cards/cards.css:81`).
  Commands stay as they are. Test: a reply is not in the command block (`CommandBlock`,
  `chat/cards/Cards.slot.tsx:212`), and the notes about a hidden character or a key in it still show.
- **The button names the act.** Send it, Post it, Pay ฿1,480.00. An ask carries no sum today (`state/types.ts:236`), so
  the figure needs an optional whole number of satang on the `approval.request` event (`lib/protocol.ts:897`), filled
  from the ask's own record and never read out of a sentence. Test: an ask without it says Pay, with the sum left in the
  card's text.
- **Three buttons.** The act, Change, Not now. A small menu on the card keeps the rest: Review, and "Allow for the rest
  of this chat" where the runtime offers it (Practice does, the live service does not: `runtime/http/approvals.ts:156`).
  Test: Review still opens, from the keyboard too. Keep `card-approval` and `data-choice`: 54 of the desktop's browser
  specs find the card by them.

### 2. Put the team in the side menu

Needs the owner's yes on the direction.

- **Team rows.** Manut and each member as a row with a face, a name, a time and a live line, in place of the Manut and
  My team links (`sidebar/menu.ts:31`). The line is the one the My team page already works out (`pages/teamLine.ts:48`,
  `:88`), so the two say the same. Test: a member that asks shows the words and the amber dot, and a read that failed
  says so and never "Free".
- **One door.** Characters (`sidebar/Sidebar.tsx:361`) joins the list, and the My team page opens from its heading.
  Nothing is removed, and a helper still sees only what a helper may (`moreEntries` in `sidebar/menu.ts`).
- **Library.** Artifacts moves up from More and is called Library, with a filter for each person.
- **Width.** The default goes from 196 px to 260 px (`sidebar/sideState.ts:8`); a width someone dragged is kept. It is
  260 and no more because the smallest window is 900 px wide, which then leaves 640 px, exactly the two 320 px columns a
  chat and its result need side by side (`canvas/width.ts`). At 1280 px the right panel's widest goes from 724 px to 660
  px (`app/panelWidth.ts`). Test: at 900 px a result still opens beside the chat.

### 3. Open with the team sentence

Needs the colour.

- **The colour that means yes.** A new token in `packages/ui-kit/tokens.json`, light and dark, used only by the button
  that sends, posts or pays. The black button's own token cannot be recoloured for this: it is used 126 times in 35
  files. Test: contrast in both looks, and no other rule uses the token.
- **The sentence.** It replaces the greeting, the tabs and the Current thread block. It is built from what Home already
  reads (`pages/homeProjection.ts`) and says only what is known. Test: when the team cannot be read, it does not say all
  is quiet.
- **One box.** Chat and Make go (`pages/home.ts:22`). A small chooser says who gets it, Manut unless changed, and
  choosing Kit is what Make did (`askRoute`, `pages/home.ts:105`).
- **The connection line** is hidden while all is well and unchanged when anything is wrong
  (`chat/RouteStatusBar.tsx:121`). It keeps announcing changes to screen readers. In Practice it also carries a cost
  note, which moves into the menu that picks the AI. That menu's button says "Any AI" and carries no maker's mark; Auto
  is not used, because in the same box it already names a permission.
- **Amber only when something waits.** The Ask setting stays in the box, in grey (`chat/box/box.css:36`). Bypass keeps
  its warning mark.

### 4. Let Manut give out work

The biggest step. Needs the owner's yes, then step 2. On the live service Manut only talks (`docs/connected-chat.md`,
"Buddy only talks"); jobs start from a customer's message, a routine or a few buttons.

- **The contract first.** A new owner-only route beside `POST /v1/chat/messages`, the road the owner kept on 24 Dec (row
  304e). It takes the owner's own words with one `requestId` for each press of Send, reads them with a fixed instruction
  and a strict reader, and answers a known kind of job, or that it could not tell. The model's text is never the answer.
  That is the shape of `POST /v1/buddy/hosted/routine` (item 237t2), which already does this for routines. Behind a
  switch, off.
- **The start.** Through `runWorker` (`apps/api/src/workers.ts:196`), never beside it, so the workspace's cap, the
  switches (`workGate`, `job-flow.ts:242`), Pause everyone and a member's own pause (`pauseHold`,
  `routine-store.ts:344`) hold. Tests, in workerd: the same `requestId` twice starts one job; a paused team, a power set
  to Never, a reached cap and a helper each start nothing; and a customer's message asking for a refund starts nothing
  by being in the chat, because only what the owner sends is read. If the owner pastes one in, the most it can start is
  a draft, since a job only reads and prepares.
- **In the chat.** One line, "Manut gave this to Nam", with a way to stop, and plain words for each refusal.
- **Room for chats.** A workspace keeps 50 chats and refuses the next (`chat-store.ts:79`, and the desktop's own copy in
  `runtime/http/chat.ts:76`). When every request is a chat of its own, that is soon full.
- **One card for several messages.** "Send both" is new: each reply is an ask of its own today. The approved flow
  already draws the result, a line for each message and "2 of 3 sent" (`flows/approvals.md:70`), and still has no
  "Approve all" (`:126`).

It can give out only the jobs that exist (`workers.ts:77`): a reply, a post, the daily summary, a month of the books, a
page and a price list.

### 5. Make the chat calmer

After step 1.

- **One line for the work:** what was read and how long it took, opening to the steps (`chat/activity/Work.tsx`,
  `chat/activity/turnLine.ts`).
- **Questions to press,** with one's own words always possible (`chat/cards/Cards.slot.tsx:1261`). An answer is not an
  approval: if something then goes out, a card asks.
- **Results beside the chat** (`canvas/CanvasPane.tsx`), opened from a row in it.

### 6. People you can shape

- **A page for each member,** after step 2: what they may do, as sentences. Sending, posting, paying and deleting offer
  Asks first and Never, not Allowed, as the rules already say (`packages/member-grants/src/powers.ts:53`).
- **Adding one from a sentence,** after step 4, and more than a screen. The live service knows five members
  (`packages/member-grants/src/roster.ts:3`). A character someone makes shapes how Manut talks
  (`apps/api/src/chat.ts:376`) and no job: the function that would give one to a job (`characterContextForWorker`,
  `apps/api/src/workers.ts:421`) is called only by its tests. So a new member needs a job it can do, and powers in the
  roster, before the app may promise them.

### 7. Phone, then Thai

After steps 3 and 5. The three tabs the owner approved stay; Home becomes the sentence, what needs a yes, and the team
as a chat list (`packages/mobile-ui/src/screens/home/HomeScreen.tsx`, `asks/AskCards.tsx`). Then every new word is read
by someone who speaks the language.

## Drawn, but not in the app

These are on the canvas to show how a yes would look. No step above adds them, and each is an item of its own:

- **Paying a bill.** No job and no power pays one. The money powers are placing an order, changing one and asking for a
  refund.
- **Putting a post on Facebook.** The draft and its approval are real; after the yes the API records a simulated publish
  and sends nothing (`POST /v1/made/publish/execute`, `docs/pilot-api.md`).
- **Drawing a poster.** Members make pages and sheets (`MADE_KINDS`, `apps/api/src/made-store.ts:80`), not pictures.

## What it replaces

| Earlier decision | Where | What the design does |
| --- | --- | --- |
| Home's modes are Chat and Make (the owner, 3 Dec) | `docs/decisions/2026-12-03-home-chat-make.md` | One box; choose Kit to make something |
| A plain ask goes to Manut's one long chat (3 Dec) | the same file | Each request is a chat of its own, kept in Recents |
| "Asks first" is amber in the box (4 Dec) | `docs/design/redesign/design-system/` | Grey; amber means something waits |
| Every main button is black (Gate G1, 5 Dec) | `docs/decisions/2026-12-05-mobile-redesign.md` | One colour, for the button that sends, posts or pays |
| Review is a button on the card, and Needs you opens it (`#1152`, 23 Dec) | `docs/decisions/ux-1152-accessible-confirm.md` | Review moves to Show all and the card's menu, and Needs you shows the whole card |
| The name Characters, and a 196 px side menu (24 Dec) | `docs/decisions/2026-12-24-chatgpt-claude-ux-characters.md` | One Team list, 260 px wide |
| The connection line stays, in small, while all is well (24 Dec) | the same file | Hidden while all is well |

## Questions for the build, each with a suggestion

1. **Where the keyboard lands on an approval.** Today Not now is the first stop and Enter does nothing
   (`chat/cards/answerButtons.ts:25`); the approved flow puts the focus on the act. Suggested: focus the card itself,
   keep Enter doing nothing there, and let Tab follow the order drawn, so that nothing is sent by a stray key and the
   order heard is the order seen.
2. **A long message.** Today a long reply scrolls in a small block and can be approved unread; only a browser form's
   sentence and the lines for the books are shown whole (`state/types.ts:243`). The approved flow cuts at six lines,
   with Show all. Suggested: cut it so, and while any of it is hidden let Show all and the main button both open Review,
   which shows it whole, and send nothing.
3. **Needs you.** `#1152` keeps it from approving in place, so that nobody approves unread. Suggested: show the same
   card there, whole, which keeps the reason and drops a step.
4. **A character in the Team list** can talk but not work. Suggested: list it, and say so on its page, until step 6.
5. **Powers that only read** have no choice to offer, since nothing runs a read by its power yet
   (`packages/member-grants/src/powers.ts:50`). Suggested: say what a member can read, without a control.
6. **A request, or a card that names the job?** `docs/connected-chat.md` (question 4) recommends a card before Manut
   starts any work. Suggested: no card. The owner's own words are the request, as they are when a job is done again
   (`apps/api/src/jobs-redo.ts:11`), a job only reads and drafts, and one more card to press makes each card count for
   less.
7. **Themes.** A person's theme can set the black button's colour (`docs/decisions/99b-themes.md`). Suggested: not the
   yes colour, whose contrast is then raised against the theme's own background as the theme already does for other
   text.

## What needs the owner

1. Is "the team first" the right direction? The other way is one assistant with the team behind it.
2. May Manut start the team's work when asked in chat? Suggested: yes, to read and prepare. What is sent, posted, paid
   or deleted still asks.
3. Which colour means yes? Suggested: Mangosteen, `#7A2A48` in light and `#A84A6E` in dark. White text on them is 9.3 to
   1 and 5.4 to 1, and the button still says what it does, so the colour is never the only sign.
4. OpenBot: ideas only (suggested), or also a few parts from its Apache-2.0 copy?

## What was checked, and what was not

- **The other apps:** the pages linked above were read, and what is said of them was checked against them again on 25
  Dec. Some are betas and change quickly.
- **Today's app:** read in the code at the commit above, and looked at in Practice. The live service was not opened.
- **The canvas:** every board was drawn and measured for cut text, and both prototypes were pressed through from start
  to finish.
- **Not done:** nobody outside the project has tried it, no Thai speaker has read its words, and it was not tested with
  a screen reader.
