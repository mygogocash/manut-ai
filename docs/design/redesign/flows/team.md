# Team, people and jobs: flows
Text of `team.html` (the drawn version; open it for the screens). Your team is the members who do the work (Mali, Arm, Kit, Ploy) and the people you invite to help. Each member has a face, a role, a status in words, and a list of what it may do. Faces move only while a member is working; everything else is still.

## See the team (`#team-page`)

One look tells you who is working, who is free and who is waiting for you. Status is always a word, never only a colour.

Pull requests that built today's version: #366 #371. Drawn on: P8, C10.

**Ways in:** Sidebar My team; ⌘K, then type a member's name; A member's face in any chat

**Done when:** You know what each member is doing, and can open any of them.

**Steps**
1. **Open My team.** You see: A tile per member: face, name, role, and a status line with a dot and words. Only the working member's face moves. You do: Look. Hover a tile. Then: The hovered tile's border darkens; the pointer becomes a hand. Words: กำลังตอบคุณฝน / Replying to คุณฝน · รอคุณอยู่ / Waiting for you · ว่าง / Free
2. **Open a member.** You see: The member's page: what it does, what it is doing now, what it may do without asking, and its last jobs. You do: Click a tile. Then: The tile grows into the page in 0.2s. Back returns to the grid with focus on that tile.
3. **Message a member.** You see: The box opens with the member already mentioned. You do: Click Message, or type @Mali in any chat. Then: A new chat titled by your first line; that member answers first. Words: @Mali

**States**

- Empty: Only Manut is here: one tile and a big “Add a member” tile with three suggested roles.
- Loading: Tile-shaped skeletons, same count as last time, for up to 1s.
- Error: “Couldn't load the team” with Try again. Members keep working; only this page failed.
- Offline: Tiles show the last known status with “as of 14:02”.
- No permission: A helper sees the tiles but no Add, Pause or permission rows.
- Partial: One member's status unknown: its line reads “Checking…” and never guesses.
- Success: The grid, live.

**More states drawn**

- First time: One member and three suggestions.
- Loading: Skeleton tiles keep the shape.
- Couldn't load: Says members are still working.
- Offline: Last known status, with its time.
- Many members: Over 8: the grid scrolls, working members first.
- Phone: Two tiles a row; tap opens the member.

**Edge cases**

- A long role name wraps to two lines, then cuts with an ellipsis; the full role is on the member's page.
- A status older than 5 minutes shows its time.
- Two members with the same name get their role after the name everywhere.
- A member with a failed job shows “Needs a look” in red words, with the reason on its page.

**Keyboard and screen reader:** Arrow keys move between tiles; Enter opens. Each tile reads as one sentence: “Mali, customer replies, replying to คุณฝน”. Status changes are announced politely.

**Desktop and phone:** Desktop: 3 or 4 tiles a row. Phone: 2 a row; Pause everyone and Add move into the top bar's menu.

## Add a member (`#add-member`)

Hiring should take a minute: pick a ready role, say what it may touch, done.

Pull requests that built today's version: #371 #388. Drawn on: P9, C11.

**Ways in:** Add on My team; “Add a member” tile; Asking in chat: “ขอคนช่วยตอบลูกค้าหน่อย”

**Done when:** The new member waves once on the grid and takes its first job.

**Steps**
1. **Pick a role.** You see: Ready roles as tiles, each with what it does in one line. Start from scratch is last. You do: Hover (border darkens), click one. Then: Next step slides in; Back keeps your choice. Words: ตอบลูกค้า · ตามออเดอร์ · เขียนโพสต์ · ทำเว็บ
2. **Name it and say what it may do.** You see: Name (suggested, editable), then each power with three choices: Allowed, Asks first, Never. Money and posting can't be set to Allowed. You do: Type, pick. Tab moves through the rows. Then: Add is disabled until there is a name. Words: ทำได้เลย / Allowed · ถามก่อน / Asks first · ไม่ให้ทำ / Never
3. **Connect what it needs.** You see: If the role needs a sign-in you don't have yet (LINE), it asks now, or lets you do it later. You do: Connect, or Later. Then: Later: the member is added and says what it is missing. Words: เชื่อม LINE เลย / Connect LINE · ไว้ทีหลัง / Later
4. **It joins.** You see: The new tile fades in and the face waves once (0.6s), then is still. You do: — Then: A toast offers the first job. Words: Nok มาแล้ว · ให้งานแรกเลยไหม / Nok is here · Give a first job

**States**

- Empty: No templates could load: Start from scratch is offered alone.
- Loading: Add shows a spinner and “Adding…”; the dialog can't be closed for that second.
- Error: “Couldn't add Nok. Nothing was created.” with Try again; your choices are kept.
- Offline: Add is disabled with “You're offline”.
- No permission: Helpers don't see Add.
- Partial: Added but missing a sign-in: the tile says “Needs LINE” with a Connect link.
- Success: Tile on the grid, toast with a first job.

**More states drawn**

- Name taken: The field says so under it.
- Adding: The button holds the spinner.
- Missing a sign-in: Added, and honest about what it can't do yet.
- Plan limit: At the member limit, Add explains instead of failing.

**Edge cases**

- Names are 1 to 20 characters, Thai or Latin; emoji are dropped.
- Closing the dialog mid-way asks nothing and keeps nothing.
- A member added from chat (“ขอคนช่วย…”) shows the same dialog pre-filled, never adds silently.
- Templates and the wording of roles are an owner call (see the checklist).

**Keyboard and screen reader:** The dialog traps focus; Esc closes from any step. Role tiles are a radio group. Each power row is a labelled select. “Nok joined your team” is announced.

**Desktop and phone:** Phone: the same three steps as full-height sheets, one question per sheet.

## Change a member's look and name (`#look`)

People keep a team they recognise. A member's face is drawn from the logo's shape, in a colour and with an accessory you pick.

Pull requests that built today's version: #388. Drawn on: P10.

**Ways in:** A member's page, then its face; Tile menu, then Edit look

**Done when:** The new face shows everywhere at once: tiles, chats, the phone.

**Steps**
1. **Open the editor.** You see: The face large on the left; colour swatches, accessories and the name on the right. You do: Hover a swatch (ring), click it. Then: The face repaints at once. Nothing is saved yet. Words: สี · ของประดับ · ชื่อ
2. **Save.** You see: Save shows a spinner for a moment. You do: Click Save, or ⌘Enter. Then: Every place the face appears updates without a reload. Words: บันทึกแล้ว / Saved

**States**

- Loading: Saving… on the button.
- Error: “Couldn't save the look” and the editor stays open with your choices.
- Offline: Save is disabled offline.
- No permission: Helpers can't edit looks.
- Success: Toast, and the new face everywhere.

**More states drawn**

- Unsaved changes: Closing with changes asks once.

**Edge cases**

- Colours come from a fixed set that passes contrast in light and dark.
- Manut's own face can't be changed.
- Renaming a member updates its @mention in old chats too.

**Keyboard and screen reader:** Swatches are a radio group with colour names (“Peach”, “Mint”). The preview has a text alternative: “Mali, peach, with a ribbon”.

**Desktop and phone:** Phone: face on top, choices below, Save pinned at the bottom.

## Watch a job (`#job-canvas`)

When a member works, you can see each step it takes, in plain words, and stop it at any point.

Pull requests that built today's version: #374 #380. Drawn on: P7, C12.

**Ways in:** “See the steps” under a working answer; A tile's status line; The live dot on a chat in the sidebar

**Done when:** The job ends as Done, Stopped or Needs a look, and says which.

**Steps**
1. **Open the job.** You see: The canvas opens beside the chat: the job's title, a Working tag, Stop, and the steps. Done steps are ticked, the current one is blue, later ones are hollow. You do: Read. The current step's line shimmers; nothing else moves. Then: Steps tick as they finish. Words: กำลังทำ / Working · หยุด / Stop
2. **Open a step.** You see: A step expands to show what was read or written, in words (never raw logs). You do: Click a step. Then: It expands in place; click again to fold.
3. **It asks.** You see: The job pauses at the ask step, amber. The approval card is in the chat. You do: Answer the card. Then: The job goes on from that step. Words: รอคุณอยู่ / Waiting for you
4. **Done.** You see: Every step ticked; the tag turns green; the face cheers once. You do: — Then: Stop is replaced by Do it again and Something was wrong. Words: เสร็จแล้ว / Done

**States**

- Empty: A job with no steps yet says “Getting started…” for up to 3s.
- Loading: The step list keeps its shape as skeleton lines.
- Error: A failed step turns red with the reason in words and what to do: Try this step again, or Skip.
- Offline: “Offline. Mali keeps working; this view will catch up.”
- No permission: Helpers see jobs they were given; others show “Fronk's job”.
- Partial: Stopped half-way: done steps stay ticked, the rest are struck through.
- Success: All ticked, green tag.

**More states drawn**

- A step failed: Red border, the reason, two choices.
- Slow: After 30s on one step it says so, without alarm.
- Long job: Over 12 steps: finished ones fold into a count.
- Phone: The job is its own screen; back returns to the chat.

**Edge cases**

- Two jobs in one chat: tabs on the canvas, the working one first.
- A step's words are capped at 3 lines; Show all opens the rest.
- If the app is closed, the job keeps going on the server and the canvas catches up on reopen.
- Step text never shows keys, tokens or full phone numbers.

**Keyboard and screen reader:** The step list is an ordered list; each item reads its state first (“Done: read the last 6 messages”). New steps are announced politely. Esc closes the canvas and returns focus to the chat.

**Desktop and phone:** Desktop: canvas beside the chat (the divider drags, 320px minimum each side). Phone: full screen.

## Stop, do it again, something was wrong, replay (`#job-controls`)

Four controls cover everything you'd want to tell a member about a job.

Pull requests that built today's version: #380 #396. Drawn on: C12, C13.

**Ways in:** The job canvas header; The row under a finished answer

**Done when:** The member did what the control says, and said so in the chat.

**Steps**
1. **Stop.** You see: Stop sits in the header while working. Hover fills it; press shrinks it. You do: Click Stop, or Esc twice. Then: Stops within a second. Finished steps stay; nothing half-sent goes out. Words: หยุดแล้ว ยังไม่ได้ส่งอะไร / Stopped. Nothing was sent.
2. **Do it again.** You see: Runs the same job from the start with the same instructions. You do: Click Do it again. Then: A new run appears above the old one; the old one is kept as Run 1. Words: ทำอีกรอบ / Do it again
3. **Something was wrong.** You see: A small form: what was wrong, in your words, with three quick picks. You do: Pick or type, then Tell Mali. Then: Mali answers with what it will do differently and remembers it for next time (it shows in Memory). Words: ตรงไหนไม่โอเค / What was wrong? · น้ำเสียง · ข้อมูลผิด · ไม่ควรทำ
4. **Replay.** You see: A finished job can be replayed step by step, with a scrubber. You do: Drag the scrubber, or press ← and →. Then: Each step shows what the member saw then. Replay changes nothing. Words: เล่นซ้ำ / Replay

**States**

- Loading: Stopping… on the button for up to 1s.
- Error: “Couldn't stop it. Trying again…” then, if it still fails, “Pause everyone” is offered.
- Offline: Stop is kept and sent the moment you're back, and says so.
- No permission: Helpers can stop jobs they started.
- Partial: Stopped after some sends: the chat lists exactly which went out.
- Success: The member's own sentence in the chat.

**More states drawn**

- Stopped after some went out: Lists what was sent before the stop.
- Stop, hover: The pointer on Stop.
- Stopping: For the second it takes.

**Edge cases**

- Stop can never undo something already sent; it says what went out.
- Do it again on a job that sends asks again; an old yes doesn't carry over.
- Replay hides anything since deleted.
- “Something was wrong” with nothing picked or typed keeps Tell disabled.

**Keyboard and screen reader:** Stop is reachable with one Tab from the box. The replay scrubber is a slider with step names as its values.

**Desktop and phone:** Phone: the controls are a row under the job title; the form is a sheet.

## Pause everyone (`#pause-all`)

One switch that stops all members from starting or sending anything, for when something looks wrong or you just want quiet.

Pull requests that built today's version: #398 #426. Drawn on: P8, C14.

**Ways in:** Pause everyone on My team; ⌘K, “pause”; The phone drawer; Settings › Security

**Done when:** Nothing goes out until you resume, and every screen says so.

**Steps**
1. **Ask once.** You see: What pausing does, in two lines. Focus is on Pause. You do: Pause everyone, or Cancel. Then: — Words: หยุดทุกคนไว้ก่อนไหม / Pause everyone?
2. **Paused.** You see: A banner on every page; every face closes its eyes; tiles say Paused; routines show “Paused”. You do: Work as usual; you can still chat and read. Then: Asks that were waiting stay waiting and don't expire. Words: หยุดไว้อยู่ · ทำต่อ / Paused · Resume
3. **Resume.** You see: — You do: Click Resume. Then: Members pick up where they stopped, and tell you what queued up while paused. Words: กลับมาทำงานแล้ว มี 4 ข้อความเข้ามาระหว่างหยุด / Back at work. 4 messages came in while paused.

**States**

- Loading: Pausing… for up to 2s while each member reaches a safe step.
- Error: “Couldn't pause Arm. Arm is still working.” in red, with Try again; the others are paused.
- Offline: Pause is sent when you're back and says so; the banner reads “Will pause when online”.
- No permission: Helpers can pause only if you allowed it in their permissions.
- Partial: Some paused, one not: the banner names who is still working.
- Success: Banner on every page.

**More states drawn**

- One didn't pause: Names who is still working.
- Phone: The banner sits under the top bar.

**Edge cases**

- Pausing mid-send: the send in flight finishes or fails as a whole; it is never cut in half.
- Night replies under an allowance pause too.
- A paused team for over 24h reminds you once, quietly, on the Manut page.
- Coding sessions on a machine pause at their next question.

**Keyboard and screen reader:** The banner is a status region; “Everyone is paused” is announced once. Resume is the first focusable thing on every page while paused: first in the page itself, after the side menu, which is the same on every page and comes before any page in the keyboard's order (item 327, 5 Dec 2026).

**Desktop and phone:** Same on the phone; the banner can't be dismissed.

## Pause or remove one member (`#remove-member`)

Pausing is for now; removing is for good. They are worded so they can't be confused.

Pull requests that built today's version: #402. Drawn on: C9, C10.

**Ways in:** The tile's ⋯ menu; The member's page

**Done when:** The member is paused (and says so) or gone (with its history kept).

**Steps**
1. **Open the menu.** You see: Message, Edit look, Pause, then Remove… in red after a divider. You do: Hover (fill), click. Then: — Words: ส่งข้อความ · แก้หน้าตา · หยุดไว้ · เอาออก…
2. **Remove asks.** You see: What goes (the member, its routines) and what stays (its chats and Activity). Focus on Keep. You do: Remove, or Keep. Then: — Words: เอา Ploy ออกไหม / Remove Ploy?
3. **Removed.** You see: The tile fades out; a toast with Undo for 8s. You do: Undo if it was a mistake. Then: Its waiting asks end as “Ploy was removed”. Words: เอาออกแล้ว · เลิกทำ / Removed · Undo

**States**

- Loading: Removing… on the button.
- Error: “Couldn't remove Ploy. Nothing changed.”
- Offline: Remove is disabled offline; Pause is queued.
- No permission: Only the owner removes members.
- Success: Toast with Undo.

**More states drawn**

- Paused, one member: Eyes closed; the status says who paused it.
- Busy member: Removing someone mid-job says what stops.

**Edge cases**

- Manut can't be removed or paused alone; only Pause everyone affects it.
- Undo restores the member, its routines and its memory exactly.
- After 8s the removal is final and Memory entries are deleted with it.

**Keyboard and screen reader:** The menu opens with Shift+F10 or the ⋯ button; arrow keys move; Remove is announced as “Remove, opens a confirmation”.

**Desktop and phone:** Phone: long-press a tile for the same menu as a sheet.

## Invite a person to help (`#invite-helper`)

A sister or a part-timer can answer chats too, with exactly the powers you choose.

Pull requests that built today's version: #405 #411. Drawn on: P11, C15.

**Ways in:** My team › People › Invite; Settings › People

**Done when:** The helper has joined, and you can see when they were last here.

**Steps**
1. **Invite.** You see: Name, then how to reach them (LINE or email), then what they may do. You do: Type; pick powers. Then: Send invite is disabled until name and contact are valid. Words: เชิญคนมาช่วย / Invite a helper
2. **Approve the invite.** You see: Sending an invite reaches a real person, so it is an approval like any other. You do: Send it. Then: The invite goes out; the helper shows as Invited. Words: ส่งคำเชิญถึง ฝ้าย / Send an invite to ฝ้าย
3. **Waiting.** You see: A People list under the members: the helper with “Invited · expires in 7 days”, Resend and Cancel invite. You do: — Then: When they join, the row turns to “Joined just now”. Words: เชิญแล้ว · หมดอายุใน 7 วัน

**States**

- Empty: No helpers yet: one line, “Just you. Invite someone to help.”
- Loading: Sending… on the card.
- Error: “Couldn't send the invite. Nobody was invited.”
- Offline: Invites can't be sent offline.
- No permission: Helpers can't invite.
- Partial: Invite sent but the email bounced: the row says “Didn't arrive” with Edit address.
- Success: Invited row, then Joined.

**More states drawn**

- Bad address: Checked as you leave the field.
- Didn't arrive: Says so, with the fix.
- Expired: The row offers a fresh invite.

**Edge cases**

- An invite works once and for one person; opening it twice shows “Already used”.
- Inviting someone who already helps another shop adds this shop to their switcher.
- Invites expire after 7 days.
- You can't invite yourself; the field says so.

**Keyboard and screen reader:** Power rows are switches named by what they allow. The Invited row reads “ฝ้าย, invited, expires in 7 days”.

**Desktop and phone:** Phone: the invite form is a full sheet; the People list sits under the tiles.

## A helper's powers and hours (`#helper-perms`)

You decide what each person can see and do, and when. The helper's screens then show only that.

Pull requests that built today's version: #411 #430. Drawn on: P11, C15, C16.

**Ways in:** A person's row on My team; Settings › People

**Done when:** The change applies at once, on every device the helper uses.

**Steps**
1. **Open a person.** You see: Their powers as switches, their hours, and when they were last here. You do: Flip a switch (it slides in 0.15s). Then: Saved at once; a small “Saved” appears by the switch. Words: คุยกับทีม · ตอบคำขอ · เห็นเรื่องเงิน · หยุดทุกคน
2. **Set hours.** You see: Days as chips, then from and to. You do: Pick days and times. Then: Outside hours the helper can read but not act, and sees why. Words: นอกเวลางาน อ่านได้อย่างเดียว / Outside your hours. Read only.
3. **Remove a person.** You see: The same removal ask as anywhere. You do: Remove. Then: They are signed out everywhere within a minute.

**States**

- Loading: The switch shows a small ring while saving (under 1s).
- Error: The switch slides back and says “Couldn't save”.
- Offline: Switches are disabled offline.
- No permission: Only the owner sees this page.
- Success: “Saved” by the row for 2s.

**More states drawn**

- Saving: A ring beside the switch.
- Couldn't save: The switch goes back; the reason shows.
- Switch states: Off, on, hover, focus, disabled.

**Edge cases**

- Public posts, payments, payment confirmations, commands and deletes can never be given to a helper.
- Changing powers while the helper is mid-action: the action in flight completes under the old powers, the next one uses the new.
- Hours follow the shop's time zone, shown under the fields.

**Keyboard and screen reader:** Each switch is role switch with its state read aloud. Day chips are toggle buttons with full day names.

**Desktop and phone:** Phone: one list, same switches at 44px rows.

## What a helper sees (`#helper-view`)

A helper gets the same calm app with fewer doors, and every closed door says who holds the key.

Pull requests that built today's version: #411 #430. Drawn on: C16.

**Ways in:** The invite link (see web links); Signing in as a helper

**Done when:** The helper can do their part and nothing else.

**Steps**
1. **Join.** You see: The invite page: who invited them, to which shop, and what they may do. You do: Join. Then: Signs up or in, then lands in the shop. Words: Fronk ชวนคุณมาช่วยที่ บ้านขนมแดง
2. **The helper's app.** You see: The same sidebar without Code, More › Settings rows they can't use, or Add on My team. Their own chats only. You do: Chat, answer what they may. Then: —
3. **A closed door.** You see: Something they can't do shows read-only with one line saying who can. You do: — Then: No error, no dead end. Words: เฉพาะ Fronk ที่อนุมัติได้ / Only Fronk can approve this

**States**

- Empty: A helper with no chats sees the greeting and the box.
- Error: Powers changed while they were mid-screen: “Your access changed” and the screen refreshes.
- Offline: Same as the owner's.
- No permission: Removed: “You no longer help at บ้านขนมแดง” with a link to their own shops, if any.
- Success: Working inside their powers.

**More states drawn**

- Outside hours: Read only, and why.
- Removed: A clean ending.

**Edge cases**

- A helper never sees budget, payments history or sign-ins unless “See money” is on, and never sees secrets.
- Everything a helper does is in Activity under their name.
- A helper in two shops switches with the same switcher as the owner.

**Keyboard and screen reader:** Read-only cards say “Only Fronk can approve this” as part of the card's name, so it isn't missed.

**Desktop and phone:** Same on the phone.

## Security (`#security`)

Where the owner sees every device and sign-in that can act for the shop, and can cut any of them off.

Pull requests that built today's version: #426 #433. Drawn on: P12, C17.

**Ways in:** Settings › Security; A sign-in alert on the Manut page

**Done when:** Only the devices and people you recognise remain.

**Steps**
1. **Open Security.** You see: Signed-in devices (this one first), then people, then the two big switches: Pause everyone, and Ask on this device for payments. You do: Read. Then: — Words: อุปกรณ์ที่เข้าใช้อยู่ / Signed-in devices
2. **Sign a device out.** You see: A removal ask naming the device. You do: Sign out. Then: That device shows the sign-in page within a minute. Words: ออกจากระบบบน iPhone 15 ไหม
3. **A new sign-in.** You see: A quiet card on the Manut page when a new device signs in. You do: It was me, or Sign it out. Then: — Words: มีการเข้าใช้จากอุปกรณ์ใหม่ / New sign-in

**States**

- Empty: One device: “Only this device is signed in.”
- Loading: Skeleton rows.
- Error: “Couldn't load devices.”
- Offline: The list shows the last known state and can't sign devices out.
- No permission: Helpers see only their own devices.
- Success: The list, current.

**More states drawn**

- Only this device: Nothing to cut off.

**Edge cases**

- You can't sign out the device you're on from here; use Sign out in the account menu.
- Location is the city only, from the network, and says “about”.
- Touch ID off: payments ask for the sign-in link instead, never nothing.

**Keyboard and screen reader:** Each device row's Sign out is named with the device. The switches are role switch.

**Desktop and phone:** Phone: Security is a page under the account sheet.
