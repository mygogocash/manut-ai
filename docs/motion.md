# Motion

How the desktop app moves: the design canvas's Motion board (`BrandMotion`), built once in
`apps/desktop/src/theme/motion.css` (item 85a). "Things move to show what just changed, and for no other reason. One
springy curve and a handful of named moves."

The numbers and keyframes are the kit's own (`packages/ui-kit/app.css`, `tokens.json` "motion").
`src/theme/motion.test.ts` fails when motion.css drifts from them, and `src/theme/motionRule.test.ts` fails when any
other stylesheet types a move of its own. So a move changes on the board first, then in the kit, then in motion.css,
and every other stylesheet only names it.

## The rules

From the board, word for word:

- Nothing moves for decoration. If a move does not say what changed, remove it.
- Only work in progress may loop. Everything else plays once and stops. (The redesign's words, `docs/design/redesign/design-system/README.md`;
  the board before it also let a team face that waits for you loop, and since item 322 nothing that waits moves.)
- Keep it under a second. A person should never wait for an animation.
- Money, approvals and errors do not bounce. They appear and stay still.
- With reduced motion turned on, every move is switched off and the shimmer becomes plain grey text.

Where a choice is left open, restraint decides: slower in, quicker out; small distances; no scale above 1 but the
curve's own small overshoot; nothing that moves twice; nothing that moves because the pointer passed over it except
the Hover fade.

## The curve

| Token | Value | For |
| --- | --- | --- |
| `--aui-ease` | `cubic-bezier(.22, 1.25, .36, 1)` | Entrances, presses, the switch, a word rolling. It overshoots by about 2% and comes back |
| `--ease-plain` | `cubic-bezier(.22, 1, .36, 1)` | Fades, bars, meters, and anything that moves the layout (a panel, a column, a row), so no number, edge or line of text bounces |

## The moves

| Move | Time | Token to use | Where | Never |
| --- | --- | --- | --- | --- |
| Rise | 0.5 s, each item 50 ms after the last (at most four steps), 8px | `var(--anim-rise)`, `.mo-rise` with `--i` | Something arrives: chips, rows, cards, a toast, a run's boxes | On an ask, an error or a sum of money; on anything already on screen |
| Settle | 0.45 s | `var(--anim-settle)`, `.mo-settle` | A decision lands in its row; a thread's done mark | On the ask itself before it is decided |
| Fill | 0.9 s, plain ease | `var(--anim-fill)`, `.mo-fill` | A bar or a meter fills | On anything that is not a measure |
| Press | 0.2 s, 97% while held (the round send button 94%, as the kit's) | motion.css's Press list | Every button: primary, quiet, icon, send, a close × | Rows, chips, tabs, links: they answer with Hover only |
| Switch | 0.25 s on the curve; the track's fill fades in 0.2 s | `var(--tr-switch-thumb)`, `var(--tr-switch-track)`; `var(--tr-switch)` for a chevron turning | A switch's thumb; a disclosure chevron (as the kit's accordion) | |
| Hover | 0.15 s, plain ease, in only | Global `:hover` rule; `var(--tr-hover)`, `var(--tr-control)` | A fill, an edge or a text colour fading in under the pointer | A leaving fade: the fill goes at once when the pointer leaves |
| Shimmer | 2.4 s loop | `var(--anim-shimmer)`, `.mo-shimmer` | The working line, and the status capsule's word | Anything not being worked on now |
| Pulse | 1.6 s loop | `var(--anim-pulse)`, `.mo-pulse` | The working dot (a run, a session starting, work given out in a chat, the microphone on, the typing dots in turn, the status capsule's dots in turn) | A dot that waits for the person (Needs you): it stays still |
| Roll | 12 s loop, five words | `var(--anim-roll)`, `.mo-roll` | The working words. One step of it (a line up, the old line leaving quicker) is the activity ticker | |
| Loading | 1.6 s loop | `var(--anim-loading)`, `.mo-loading` | A page, a picture or a list while it loads | |
| Spin | 0.8 s loop | `var(--anim-spin)`, `.mo-spin` | A busy spinner: the kit's `.spin`, the one loop the board does not draw | Anything that is done or waiting |

Overlays (a menu, a popover, a tooltip, the palette, a dialog) arrive with a short Rise and leave faster than they
came:

| Move | Time | Token | Notes |
| --- | --- | --- | --- |
| Arrive | 0.3 s on the curve (the kit's bulk-action bar), 4px | `var(--anim-arrive)` with `--rise-by: var(--arrive-by)` (from below) or `calc(var(--arrive-by) * -1)` (from above, a menu opening down) | With `--rise-by: 0px` it is a fade where it stands: for a backdrop, an ask (the update dialog, a remove confirmation, a terminal's request to type), which appears and stays still, and a tooltip, which the pointer brought |
| Leave | 0.15 s, plain ease, a fade where it stands | `var(--anim-leave)` | The shared popover (`src/ui/Popover.tsx`) and the palette stay drawn for it, inert and hidden from a screen reader (`src/ui/leave.ts`, `LEAVE_MS`); with reduced motion they go at once. An overlay its parent removes goes at once |

The focus ring appears and stays still: no transition may name `outline` or `all`.

## Lists and pages (item 85c)

Decided once in `src/lib/firstPaint.ts`; a page only names what it has, with attributes and no hook (`data-arrive`,
`data-arrive-rows`, `data-arrive-body`, `data-flip-list`, `data-flip`, `data-flip-scope`), and one driver started in
`main.tsx` does the rest.

- **Rows arrive once.** The first time a page shows its rows in a session they rise in order (Rise, 50 ms a step, at most
  four, counted per list). Never again: not on a re-render, a refetch, a filter, a sort, a row added later, or coming back
  to the page. The key is spent for the session, and the class comes off after 0.8 s so nothing is left to play twice.
  Home, Needs you, Team, History, Library, Customize (Memory and routines), the activity log, a job, Automations, People
  and the menu's Recent chats use it. A row that IS an ask or a decision waiting (Home's and Needs you's rows, marked `data-ask`) does not rise: it fades where it stands (`.mo-fade`, Rise with no distance), so its transform is the same at every frame (asserted in `e2e/motion-lists.spec.ts`). A new ask appears and stays still.
- **The body fades in once** (the Arrive move with no distance) under a header that does not move (`MenuPageFrame`).
- **Rows that move.** A row pinned, snoozed, settled or removed slides to its place on the plain ease in the Switch's time
  (a small FLIP on the Web Animations API, no dependency): Team, History, the menu's Recent chats and the menu's team, whose
  rows slide and do not rise, since the menu is there before the team is read. A change of filter or search is another list
  and does not slide. A removed row is not faded out where it stood: it goes at once and the rows below slide up.
- **Meters fill once** (`.uc-bar > i`, Fill). The budget pill (`BudgetPill` in `src/sidebar/Sidebar.tsx`) is the words "฿186 of ฿300" on a hairline pill with no bar to fill, and it is drawn only when a runtime reports its numbers, which Connected does since item 247b. A job progress bar does not exist. Either would take `.mo-fill`.
- **Loading** is `src/pages/Loading.tsx`: a strip and rows in the Loading shimmer, in the shape of StatesSystem's board,
  with the words kept for a screen reader.

## Reduced motion

One block in motion.css. Every animation ends at once in its end state (0.01 ms, one iteration, no delay) and no
transition runs. It ends moves rather than removing them, so a part that waits for a move's end (the ticker's old line,
a leaving overlay) still hears that it ended, and a loop stands on its still frame. The shimmer becomes plain grey
text. A stylesheet's own reduced-motion block may only say what that still frame looks like (the typing dots at rest,
no dash on a run's edges). A held button still shows its 97%, as the kit's does, since that is a state, not a move.

## The rule the tests keep

`src/theme/motionRule.test.ts` reads every stylesheet under `apps/desktop/src` but motion.css, and the kit's controls
(`packages/ui-kit/controls.css`, item 321), whose buttons `.k-btn` and `.k-send` are in the Press list. It fails on:

- a `cubic-bezier(` or `steps(` typed by hand;
- a time (`0.2s`, `80ms`) or a timing word (`ease`, `linear`, `ease-out`...) in a transition or an animation;
- a `@keyframes` or an animation that is not a named move (`rise`, `pop`, `grow`, `shim`, `pulse`, `roll6`, `spin`,
  `leave`);
- a move that plays once for longer than a second, or a delay longer than one;
- a loop of anything but Shimmer, Pulse, Roll, Loading or Spin;
- a transition of `outline` or `all`;
- a reduced-motion block that sets an animation or a transition;
- a class named like a button (`btn`, `ib`, `send`, `*-btn`, `*-ib`, `*-send`, `*-plus`, `*-x`) missing from the Press
  list, unless the test names it as a row (`me-btn`, `who-btn`).

Its own short list of exceptions, each with why: `ui-ring-turn` (the live ring's period is also `Live.tsx`'s
`ringDelay`), `bv-flow` (a dash on an SVG edge, the Shimmer's idea where a background shimmer cannot paint),
and the team faces' own moves as `@manut/faces` draws them (`packages/faces/src/faces.css`).

## Team faces

Every face is the logo's figure drawn by `@manut/faces` (item 322: `packages/faces`, and in the app `src/ui/Avatar.tsx`
and `face.ts`; the redesign's Face component), and it moves by that package's own keyframes (`mf-type`, `mf-cheer-l`,
`mf-cheer-r`, `mf-wave`), which the rule test reads from `packages/faces/src/faces.css`, so the phone moves them the same.
Only work loops: a member at work types, on a 1 s loop. Done raises both hands once and join waves once, each in 0.6 s
(the redesign's bundle says 0.9 s; why 0.6 is in `docs/decisions/322-redesign-faces.md`). Ask holds a hand up, still;
paused closes the eyes and greys the face, still; idle does not move. A face shows a state only where the status word is
written beside it (Team, the side menu's team, Home's Needs you and At work now, the Needs you page and list), and below
24px, or over a member's own picture, the state's dot says it too: amber for ask, blue for work, green for done, each still.
In the side menu a member at work is said by what they are doing and "Now", with the word Working in the row's name.

The person can stand every face still in Settings › Appearance (Faces move, which sets `data-faces="still"` on the page).
With reduced motion every face stands still whatever that switch says, and the switch shows off, cannot be changed and
says why, keeping the person's own choice for when reduced motion goes. `e2e/faces.spec.ts` checks both, and with
`FACES_SHOTS` it pictures every state at 18, 34 and 56px, still and mid-move, in light and dark.

A turn that waits on its card is no work in progress (item 167b): in the chat the live face asks in the working ring's
place (`WaitingFace` in `src/ui/Avatar.tsx`, from `turnWaits` in `src/chat/parts/liveFace.ts`), its hand up and still under
the still amber dot (an agent's mark, which has no hand, wears the dot alone), so nothing loops: no ring turns, no spinner
spins and no line shimmers until the card is answered. Before item 322 its amber frame breathed, the one loop then allowed
for something that waits. The menu's, the band's, the palette's and the header's mark of a lane that waits is a still amber
dot or tag; only the working mark pulses. `e2e/lane-mark.spec.ts` lists the animations that loop on the page while a card
waits and fails on any, apart from those of the side menu's team, where someone else may be at work.

`e2e/motion-shots.spec.ts` shows the moves as a person sees them: a button's Hover and Press, the switch, the + menu,
the model popover and the palette, held still at the start, the middle and the end of each move, in light and dark,
and with reduced motion, where the first frame is already the last. `MOTION_SHOTS=<dir>` keeps the frames as PNGs.

## The status capsule (item 168)

What an agent at work is doing right now: a 3 by 5 grid of round dots that light in a pattern of their own for each state, and one word
with a light passing over it (the canvas's Components: status capsule board, `KitCapsule`; built in `src/ui/capsule.css`,
`StatusCapsule.tsx` and `capsule.ts`). It adds no move. The lit dots run **Pulse** (1.6 s), each a twelfth of the loop after the one
before it, so a light travels along the shape: a bloom from the middle (Thinking), three lines of text (Reading), a stroke drawn up and to
the right (Editing), a prompt and then its cursor (Running), a light round a ring (Searching). A dot with no rule is off and stays dim.
Each dot's start is a negative `animation-delay` written with `--move-pulse`, so nothing waits and no delay is over the loop. The word
runs **Shimmer** (2.4 s). The one loop the capsule has of its own is therefore the Pulse's 1.6 s, the loop for work in progress.

- **Where it shows**: the typing bubble (in place of the three dots), the activity line (the grid in the spinner's place, the line's own
  words, which already shimmer, being the capsule's word), and an open lane's header (the grid in the working dot's place, beside
  Working with its light). The menu's, the palette's and the switcher's rows keep the pulsing dot: a row has no room for the grid.
- **What it says** is read from what the activity line already says of the turn (`capsuleOf`, `src/ui/capsule.ts`); a step that is none of
  the five (asking a subagent, using a skill, a retry) keeps the spinner or the dot.
- **Never for Needs you or a failure**: a turn that waits on a card keeps the still amber dot and amber words (item 167b), a step that
  failed, a turn that ended and a lost connection have no capsule, and a lane's mark keeps a state only for Working.
- **Reduced motion**: motion.css ends every move at once, which leaves the lit dots at full strength and the off dots dim, so the capsule
  stands on one lit frame and each state is still its own shape; the word is plain grey, as every shimmer is. The stylesheet has no
  reduced-motion rule of its own. A screen reader hears the typing bubble's capsule as one status region: the member and the word on
  its first showing, then each new word alone, never a frame (the dots and the light change nothing in the page).
- `capsule.test.ts` holds the shapes of `capsule.ts`, of `capsule.css` and of the kit's `app.css` (the canvas's) to one table;
  `e2e/status-capsule.spec.ts` looks at the page (`STATUS_CAPSULE_SHOTS=<dir>` keeps pictures of every state in light and dark).

## Adding or changing a move

1. Change the canvas's Motion board first (`BrandMotion`), and the kit's `app.css` and `tokens.json` with it.
2. Then motion.css: its time as a `--move-*` token, its keyframes word for word, and a ready `--anim-*` or `--tr-*`.
   motion.test.ts will say what still differs from the kit.
3. If it loops, add it to the loops in both tests; if it plays once, keep it under a second.
4. Use it from a stylesheet by its token, never by its numbers.

A move the board does not have is not added here. If a stylesheet truly needs one of its own, it goes in
motionRule.test.ts's list of exceptions with why, and on the board's list of open questions.
