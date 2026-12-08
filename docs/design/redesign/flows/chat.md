# Chat and the box: flows
Text of `chat.html` (the drawn version; open it for the screens). Every way a person starts, runs, reads and finds a chat with Manut and the team. The box is the same on the new-chat screen, in every chat and on a job canvas. Each step is drawn as it looks at that moment, with the pointer or the focus ring where the person is.

## Start a new chat (`#new-chat`)

The front door. A greeting by name, one box, and a strip to pick between talking (Chat) and making something (Make with Kit).

Pull requests that built today's version: #438 #291 #312. Drawn on: first page (new chat screen), C6.

**Ways in:** Sidebar **New chat** (top row); **⌘N** anywhere on desktop, even from Code (Code's own new session is ⌘⇧N); The app opening with no chat in front; Phone: the pen at the top right of the chat list

**Done when:** The first message is sent and the chat gets a title in the sidebar under Today.

**Steps**
1. **Open the new-chat screen.** You see: Greeting with the time of day and your name, the box with the cursor in it, the Chat / Make with Kit strip above it, three starter cards written from your week. You do: Nothing yet. Pressing ⌘N again keeps this one screen; it never stacks empty chats. Then: Focus is in the box. A draft you left here is restored. Words: TH: บ่ายนี้เป็นไงบ้าง Fronk มีอะไรให้ช่วยไหม · EN: Afternoon, Fronk. What can I help with? Morning and evening have their own lines.
2. **Hover New chat in the sidebar.** You see: The row takes the hover fill (0.15s fade in); a tooltip shows the shortcut after 600ms. You do: Click, or press ⌘N. Then: Same screen as above. Words: Tooltip: New chat ⌘N
3. **Pick Chat or Make with Kit.** You see: Chat is selected by default. Hovering the other segment fills it; choosing Make with Kit adds the machine chip (เครื่องนี้ ⌄) and a project chip to the box. You do: Click the strip, or press ⌘1 / ⌘2. Then: Placeholder and starter cards change to match. The choice is remembered for the next new chat. Words: Chat: ถาม Manut ได้เลย / Ask Manut anything · Kit: อยากให้ Kit ทำอะไร / What should Kit make?
4. **Use a starter card (optional).** You see: A card takes a stronger edge on hover. You do: Click a card. Then: Its text fills the box, unsent, with the cursor at the end, so you can change it first. Send lights up. Words: Cards are written from what is waiting; a new workspace sees three general ones.
5. **Send the first message.** You see: Your message moves up; the working line starts; the chat appears in the sidebar under Today with the blue working dot. You do: Enter, or the send button. Then: The title is your first words until the first answer, then the model writes a short title once.

**States**

- Empty: A new workspace: general starter cards, no Recent work row, Drafts hidden.
- Loading: Greeting and box draw at once; starter cards show as 3 skeleton cards for up to 1s, then hide if still not ready.
- Error: Starter cards that fail to load are simply not shown; the box always works.
- Offline: Box works; a banner says messages wait and send when you're back. Make with Kit is disabled with “Needs a connection”.
- No permission: A helper without chat access sees “Ask Fronk to let you chat with the team” instead of the box.
- Success: Chat created, title written, row in the sidebar.

**More states drawn**

- Loading: Cards as skeletons; the box is already usable.
- Offline: The banner sits above the greeting; Make with Kit is dimmed.
- A helper without chat access: No box; one sentence and who to ask.
- Phone: Greeting, cards stacked, the box above the keyboard.

**Edge cases**

- A very long name in the greeting (over 24 characters) is cut to the first name; the greeting never wraps to more than two lines.
- An unsent new chat is never saved as an empty row.
- Kit selected but no machine can run code: the chip shows “No machine” and a card explains (C6).
- Pasting 5,000 characters grows the box to 40% of the window, then it scrolls inside.
- Opening the app at midnight: the greeting changes at 05:00, 12:00 and 18:00 local time, not mid-session.

**Keyboard and screen reader:** ⌘N opens it with focus in the box. Tab order: strip, box, +, chips, send, starter cards. The greeting is the page's h1; the strip is a radio group (“Chat”, “Make with Kit”) moved with ←→. Cards are buttons read as “Starter: …”.

**Desktop and phone:** Desktop: box centred, max 696px, cards in a row of 3. Under 760px and on the phone: cards stack, the strip becomes a two-segment control, the box sticks above the keyboard.

## Write and send a message (`#send`)

One box with everything behind + and typed shortcuts, so beginners see a plain field and experts keep their speed.

Pull requests that built today's version: #291 #443. Drawn on: C2, Composer in the design system.

**Ways in:** Any chat or the new-chat screen; A job canvas (the same box, sends to that member); Phone: the box at the bottom

**Done when:** The message is in the thread and the turn has started, or it waits in the queue.

**Steps**
1. **Empty box.** You see: Placeholder; send dimmed; + and the chips ready. You do: Click in the box or just start typing (typing anywhere in the chat goes to the box). Then: The edge darkens to show focus; the cursor blinks. Words: Placeholder: ถาม Manut ได้เลย / Ask Manut anything
2. **Typing.** You see: Your words; send is now solid. You do: Type. Shift+Enter makes a new line. Then: Send turns on at the first non-space character. The draft is kept every 2s.
3. **Open +.** You see: A menu rises from +: Files, Folder, Teammate, Skills, Actions, each with its typed shortcut. You do: Hover an item (fill), click it, or press its letter. Esc closes. Then: Typing @, $ or / in the text opens the same list, filtered as you type. Words: ไฟล์ · โฟลเดอร์ · เพื่อนร่วมทีม @ · ทักษะ $ · คำสั่ง /
4. **Mention a teammate.** You see: A list of members with faces and what each is doing; the first match highlighted. You do: Keep typing to filter, ↑↓ to move, Enter to pick. Then: @Ploy becomes a chip in the text. Words: Paused members are listed greyed with “Paused”.
5. **Change a chip.** You see: Hovering a chip fills it; clicking opens a small menu with the current choice ticked. You do: Pick a value. Then: Applies to this chat from the next message on. Words: ถามก่อน / Asks first · ทำได้เลยในงานนี้ / Can go ahead in this job · Payments always ask.
6. **Send.** You see: Hovering send shows the pointer; pressing shrinks it to 94% for 0.2s. You do: Enter or click send. Then: The message appears at once, the box clears and send becomes Stop.

**States**

- Empty: Send dimmed; Enter does nothing; no error text.
- Loading: While it is being taken by the server (normally under 300ms) the message shows a faint clock.
- Error: Not delivered: the message gets “Didn't send · Try again” under it in red; the text is never lost.
- Offline: Kept as a draft with an “Offline · kept as a draft” chip; sends itself on reconnect.
- No permission: A paused teammate is greyed in @ with “Paused”; picking them offers Resume.
- Partial: Files still reading: send shows a ring and waits; Stop cancels the upload.
- Success: Message in the thread, turn running.

**More states drawn**

- Keyboard focus: Tab lands on +, each chip, the microphone, then send, each with the 2px focus ring.
- Didn't send: The message stays, with one way forward.
- Offline: Typed text is kept and sends on reconnect.
- Near the length limit: A counter appears at 18,000 characters.
- Model busy: The model chip turns amber and says what is used instead.
- Phone: Chips fold into +; send is 44px.

**Edge cases**

- Only spaces or new lines count as empty.
- Over 20,000 characters: the box stops taking text and offers Attach as file.
- Thai, English, emoji and stacked tone marks: no clipping at line height 1.5; the box grows line by line up to 40% of the window.
- Approval level “Can go ahead” does not cover payments, posts to a new audience, or deletes; the chip's menu says so.
- IME composing (Thai, Japanese): Enter confirms the composition and never sends mid-word.
- Two windows on the same chat: the draft follows the last one typed in.

**Keyboard and screen reader:** Enter sends, Shift+Enter new line, ↑ in an empty box recalls your last message, ⌘S keeps a draft, Esc stops a running turn (not one that waits on your answer: Esc then moves focus to the ask). The box is labelled “Message Manut”; chips are buttons that read their value (“Approval level: asks first”). The + menu is a menu with menuitems and their shortcut letters.

**Desktop and phone:** Desktop: box under the thread, max 696px. Phone: the box rides the keyboard; model and approval chips move into +; the microphone stays.

## Attach files and folders (`#attach`)

People share what they already have: a price list, a photo, a project folder.

Pull requests that built today's version: #394 #291. Drawn on: C2.

**Ways in:** + › Files or Folder; Drag a file onto the chat; Paste an image or a file; Phone: + › Photo, Camera or Files

**Done when:** Each file is a chip above the text and is sent with the message.

**Steps**
1. **Drag over the chat.** You see: The whole column becomes a drop zone with a dashed edge. You do: Drop. Then: A chip per file appears above the text. Words: วางไฟล์ตรงนี้ / Drop to attach
2. **Reading.** You see: Each chip shows a small ring while the file is read; send shows a ring too and waits. You do: Wait, or × to remove one. Then: When all are read, send turns solid.
3. **Attached.** You see: Name and size or character count; × on each. You do: Click the chip to preview; × to remove; hover shows the full name. Then: Preview opens as a canvas beside the chat. Words: menu-dec.txt · 4,210 ตัวอักษร
4. **Send.** You see: The file rides with your message as a small card. You do: Send. Then: The member reads it; the answer names the file it used.

**States**

- Loading: Ring on each chip while reading; send waits.
- Error: A file that can't be read: red chip “Can't read this file” with Remove.
- Offline: Attach works; files upload when the message sends.
- No permission: Folder not allowed by the system: “Manut can't open this folder. Allow it in System Settings” with a button to that page.
- Partial: One of three too big: two attach, the third says why.
- Success: Chips above the text.

**More states drawn**

- Too big: Not attached; says the limit and another way.
- Many files: Ten or more collapse into one chip.
- Folder not allowed: One sentence and the button that fixes it.

**Edge cases**

- Text file over 20,000 characters is not attached (C2).
- The same file twice: the second is ignored with a toast “Already attached”.
- A file removed from disk before sending: its chip turns red at send, and the message is not sent until you remove it.
- A folder on Make with Kit sets the project instead of attaching.
- Images over 20MB are scaled down, and the chip says “Sent smaller”.

**Keyboard and screen reader:** + then F for Files, O for Folder. Chips are in the tab order; Delete removes the focused chip. Each is read as “File, menu-dec.txt, 4,210 characters, remove button”. The drop zone has a keyboard twin: ⌘V pastes files.

**Desktop and phone:** Phone: Photo and Camera come first in +; chips scroll sideways in one line.

## Watch a turn run, queue, stop (`#turn`)

People should always know who is working, on what, and how to stop it.

Pull requests that built today's version: #423 #384 item167. Drawn on: C1, C2.

**Ways in:** Any sent message; A routine or workflow that posts into a chat

**Done when:** The answer is complete, or you stopped it and the thread says what happened.

**Steps**
1. **Working.** You see: The member's face types (the only loop) beside one shimmer line that says what it is doing now; under it, helpers and time. The sidebar row has the blue dot. You do: Read, scroll, or keep typing. Then: The line changes as the work moves: Reading 3 earlier chats → Writing the reply. Words: Reading 3 earlier chats with คุณฝน… · 2 helpers · 0:14
2. **A plan appears (longer jobs).** You see: A plan card in the thread: steps with ticks as they finish. You do: Click Details on the chat title for every step and tool. Then: A side panel lists steps with times; closing it keeps your place.
3. **Queue another message.** You see: Send is Stop now, but the box still takes text. You do: Type and press Enter. Then: Your message waits in a blue Queued chip above the box, with Edit and ×. It sends when the turn ends. Words: Queued: sends when Mali finishes · อยู่ในคิว
4. **Stop.** You see: Hovering Stop shows the pointer and a tooltip. You do: Click Stop, or press Esc in the box (while the turn waits on an ask, Esc leaves it alone and moves focus to the ask; Stop still ends it). Then: The member stops at the next safe point. A send you already approved finishes first, and nothing after it starts. One quiet line says what happened: “Nothing was sent” only when nothing was, otherwise what was already sent, with the sent item still shown. Words: You stopped this turn. Nothing was sent. · คุณหยุดงานนี้ ยังไม่มีอะไรถูกส่ง / You stopped this turn. 1 message was already sent. · คุณหยุดงานนี้ ส่งไปแล้ว 1 ข้อความ
5. **The answer arrives.** You see: Text streams in; the working line goes; the answer row appears under it. You do: — Then: If the app is in the background, one notification per turn.

**States**

- Loading: Before the first word: the working line alone. After 10s it adds “The model is slow right now”. After 60s it adds Stop and Try a faster model.
- Error: Halfway failure: the answer keeps what arrived, then a red line and Try again (C1).
- Offline: The turn keeps running on the server; the chat says “You're offline. Mali is still working; you'll see it when you're back.”
- Partial: Stopped answers keep what was written, marked “Stopped”.
- Success: Answer, with the answer row under it.

**More states drawn**

- Slow model, 10s: One extra sentence; nothing blocks.
- Slow model, 60s: Now it offers two ways out.
- Failed halfway: Keeps what arrived; says why; one button.
- Waiting for you: A turn that needs an approval pauses; the face holds a hand up, still.
- Two members at once: One working line per member.
- After a reload: Running turns are picked back up, never restarted.

**Edge cases**

- Approval needed mid-turn: the turn pauses on the card; the sidebar row's dot turns amber and Needs you counts it.
- Pause everyone pressed mid-turn: behaves like Stop at the next safe point.
- Budget or allowance runs out mid-turn: the current step finishes, then the turn stops with a banner (Account and Settings).
- A turn longer than 10 minutes: the working line adds the elapsed time in minutes and the notification repeats once at the end only.
- Laptop sleeps: keep-awake holds while a turn runs on this Mac; on wake the turn is still there.

**Keyboard and screen reader:** Esc stops (not a turn that waits on an ask: Esc moves focus to the ask, and Stop ends it). The working line is an aria-live polite region updated at most every 5s. The finished answer is announced “Manut answered”. Stop is the send button with its name changed to “Stop”.

**Desktop and phone:** Phone: the working line sits above the box; Stop takes send's place. If the app is closed, the Live Activity carries the status (Machines and phone).

## Read and use an answer (`#answer`)

Answers are where work turns into something you use: copy it, redo it, open it big, or act on it.

Pull requests that built today's version: #437 #382. Drawn on: C1, Canvas in the design system.

**Ways in:** Any finished answer

**Done when:** You used the answer, or asked for another.

**Steps**
1. **The answer row.** You see: Under the last answer: Copy, Regenerate and the turn's exact cost. Earlier answers show their row on hover. You do: Hover a button (fill and pointer). Then: — Words: Copy · ทำใหม่ / Regenerate · ฿0.42
2. **Copy.** You see: — You do: Click Copy. Then: A toast for 4s. The button's label reads “Copied” for 2s. Words: คัดลอกแล้ว / Copied
3. **Regenerate.** You see: — You do: Click Regenerate. Then: It resends through the normal send, so approvals still ask. The old answer stays: “1 / 2” with arrows to flip between them.
4. **Open a draft in the canvas.** You see: A draft card in the answer; hovering lifts its edge. You do: Click it. Then: It opens beside the chat. Posting or sending from the canvas opens an approval; it never goes out directly.

**States**

- Error: Copy blocked by the system: “Select the text to copy”.
- Partial: A stopped answer has Copy but Regenerate reads “Try again”.
- Success: Toast “Copied”, or the new answer as 2 / 2.

**More states drawn**

- Hover an earlier answer: Its row fades in; it goes at once when the pointer leaves.
- Long answer, scrolled up: A Jump to latest pill above the box.
- Tiny cost: Never rounded up to look bigger or down to zero.

**Edge cases**

- Regenerate on an answer that already sent something never repeats the send; it drafts again and asks.
- Code blocks have their own Copy; tables can be copied as text or opened in a canvas.
- Cost is exact satang from the runtime's own count (#382); when a runtime reports none, the row shows “cost not reported”.

**Keyboard and screen reader:** Each answer is an article named by the member. With focus in an answer, C copies and R regenerates. The 1 / 2 control is a pair of buttons “Previous answer” and “Next answer”.

**Desktop and phone:** Phone: long-press an answer for Copy, Regenerate and Share; the cost is in that sheet. A canvas opens full screen with a back arrow.

## Talk to one member, threads and Reply there (`#threads`)

Members can work in their own threads; you can reply in the right place without hunting.

Pull requests that built today's version: #420 #381. Drawn on: first page.

**Ways in:** @ a member in any box; A member's tile on My team › Message; A “Reply there” chip above the box when a member asks something in another thread

**Done when:** Your message reaches the member in the thread they asked from.

**Steps**
1. **A member asks in another thread.** You see: A chip above the box names who asked and where. You do: Hover it (fill), then click Reply there, or ignore it. Then: The other thread opens with the box focused; the chip goes. Words: Ploy asked in “โพสต์คริสต์มาส” · ตอบในเธรดนั้น / Reply there
2. **Reply there.** You see: The thread with Ploy's question last, the box focused. You do: Answer. Then: Ploy carries on.

**States**

- Empty: No members yet: @ shows one row, “Add a member” (My team).
- No permission: A paused member is greyed in @ with “Paused”; mentioning them offers Resume first.
- Success: Message delivered in the right thread.

**More states drawn**

- No members yet: The @ list teaches the next step.
- Member removed: The thread stays readable; the box explains.

**Edge cases**

- Several members asking: newest chip first, at most 3, then “+2 more”.
- A member removed while its thread is open: read-only, with “Ploy was removed”.

**Keyboard and screen reader:** @ then type to filter, ↑↓ and Enter. Chips are buttons named “Reply to Ploy in โพสต์คริสต์มาส”.

**Desktop and phone:** Phone: Reply there is a banner under the chat's title.

## Search everything (⌘K) (`#search`)

One box finds chats by every word, files, drafts, members, settings and actions. History is no longer its own page.

Pull requests that built today's version: #437 #438. Drawn on: P5, C4, CommandMenu in the design system.

**Ways in:** Sidebar Search; ⌘K anywhere; Phone: the search field at the top of the drawer

**Done when:** You opened what you were looking for, or asked Manut instead.

**Steps**
1. **Open.** You see: An overlay with the field focused, recent chats and common actions. You do: Type. Then: — Words: ค้นหาแชต ไฟล์ และคำสั่ง / Search chats, files and actions
2. **Type.** You see: Results after 150ms, grouped: Chats, Files and drafts, Members, Actions, Settings. Matched words are marked. You do: ↑↓ to move; the highlighted row follows the keyboard, the pointer only on move. Then: —
3. **Open a result.** You see: — You do: Enter, or click. Then: The chat opens scrolled to the matching message, whose edge is marked once.
4. **Nothing found.** You see: One sentence with the count searched, and a way forward. You do: Enter. Then: A new chat starts with your words. Words: ยังไม่มีอะไรตรงกับ “…” · ถาม Manut แทน / Ask Manut instead

**States**

- Empty: Before typing: Recent and Actions.
- Loading: Skeleton rows in Chats while a long history is searched; groups that are ready show first.
- Error: “Search isn't working right now” with Try again; Actions still work.
- Offline: Searches what is on this device, marked “On this device only”.
- Partial: “Still indexing 120 older chats” at the bottom.
- Success: Results grouped.

**More states drawn**

- Still searching: Skeletons, never a spinner over the list.
- Search failed: The rest of the menu still works.
- Offline: Says what it can and can't see.
- An action: Typing > runs commands.

**Edge cases**

- Thai has no spaces between words, so search matches inside words (ราคาเค้ก finds ตั้งราคาเค้ก).
- Over 200 results: 8 per group with “Show all 46”.
- A deleted chat never shows, even from the device cache.
- Helpers only find what they may see.

**Keyboard and screen reader:** ⌘K opens, Esc closes and returns focus to where it was. The list is a listbox; the number of results is announced (“12 results”). Enter opens; ⌘Enter opens in a new window.

**Desktop and phone:** Phone: full screen with the keyboard up; results are full-width 44px rows.

## Rename, pin, share or delete a chat (`#chat-row`)

Keeping the list tidy without a separate history page.

Pull requests that built today's version: #365. Drawn on: Menu in the design system.

**Ways in:** “···” on a chat row (shows on hover or keyboard focus); Right-click the row; The chat title's own menu

**Done when:** The row reflects the change.

**Steps**
1. **Hover a row.** You see: The row fills and “···” appears at its right; the live dot gives way to it. You do: Click “···”. Then: The menu opens under it.
2. **The menu.** You see: Rename, Pin, Share…, then Delete… in red after a divider. You do: Hover an item (fill), click it. Then: — Words: เปลี่ยนชื่อ · ปักหมุด · แชร์… · ลบ…
3. **Rename in place.** You see: The title becomes a field with the text selected. You do: Type; Enter saves, Esc cancels. Then: Saved. The model never renames it again.
4. **Delete.** You see: An ask that says what goes and what stays. Focus starts on Keep. You do: Delete, or Keep. Then: The row goes; a toast offers Undo for 8s. Words: ลบ “โพสต์คริสต์มาส” ไหม ข้อความและไฟล์จะหายไป รายการที่ส่งไปแล้วยังอยู่ใน Activity · ลบ / เก็บไว้
5. **Undo.** You see: A toast at the bottom centre. You do: Click Undo within 8s. Then: The chat comes back where it was. Words: ลบแชตแล้ว · เลิกทำ / Chat deleted · Undo

**States**

- Error: Delete failed: the row comes back with a toast “Couldn't delete. Try again.”
- Offline: Rename and pin queue; Delete is disabled with “Needs a connection”.
- No permission: A helper can't delete the owner's chats; Delete is not in their menu.
- Success: Toast with Undo.

**More states drawn**

- Pinned: Pinned chats sit in their own group; drag to reorder.
- Share: A link that shows this chat, read-only, to people in the workspace.
- A long title: Cut with an ellipsis; the full title in a tooltip.

**Edge cases**

- Deleting a chat with a running turn asks to stop it first.
- Renaming to empty keeps the old title.
- Hundreds of chats: the list loads 50 at a time as you scroll, grouped Today, Yesterday, This week, Earlier.

**Keyboard and screen reader:** Focus a row and press F2 to rename, ⌘⌫ to delete (asks first). The “···” button is in the tab order and named “More for …”. The menu is a menu; Delete announces “Delete, opens a confirmation”.

**Desktop and phone:** Phone: swipe a row left for Pin and Delete; long-press for the full menu as a sheet.

## Drafts and earlier prompts (`#drafts`)

Nothing you type is lost.

Pull requests that built today's version: #291. Drawn on: first page (Drafts under the cards).

**Ways in:** ⌘S in the box; Leaving a chat with text in the box; ↑ in an empty box

**Done when:** The draft is back in the box.

**Steps**
1. **Keep.** You see: A quiet line under the box for 2s. You do: ⌘S, or just leave the chat. Then: Saved on this account, so the phone has it too. Words: เก็บร่างไว้แล้ว / Draft kept
2. **Find.** You see: Drafts under the starter cards, newest first, each with its chat. You do: Click one. Then: That chat opens with the draft in the box.
3. **Recall an earlier prompt.** You see: — You do: ↑ in an empty box; ↑ again goes further back, ↓ comes forward. Then: Your earlier message fills the box, ready to edit.

**States**

- Empty: No drafts: the Drafts group is hidden.
- Offline: Drafts are kept on the device and sync later.
- Success: Draft restored.

**Edge cases**

- A draft older than 30 days is removed.
- The same chat on the phone: the latest draft wins, and the other device shows “Draft updated on your phone”.
- ↑ only recalls when the box is empty, so arrows still move the cursor in text.

**Keyboard and screen reader:** ⌘S keeps; ↑/↓ recall. “Draft kept” is announced politely.

**Desktop and phone:** Phone: drafts keep themselves; there is no ⌘S.

## Talk instead of typing (`#voice-in`)

Owners on the move speak Thai faster than they type it.

Pull requests that built today's version: none listed. Drawn on: Composer in the design system.

**Ways in:** The microphone in the box; ⌘⇧M; Phone: hold the microphone

**Done when:** Your words are in the box, ready to fix and send.

**Steps**
1. **Start.** You see: The microphone turns solid with a pulsing dot (work in progress); a level line shows it hears you. You do: Speak. Then: Words appear as they are heard. Words: กำลังฟัง… / Listening…
2. **Finish.** You see: — You do: Click the microphone again (or let go on the phone). Then: The words stay in the box. Nothing sends by itself.

**States**

- Error: “I didn't catch that. Try again closer to the mic.”
- Offline: Microphone dimmed with a tooltip “Needs a connection”.
- No permission: Microphone not allowed: “Allow the microphone in System Settings” with a button.

**More states drawn**

- Not allowed: The fix is one click away.

**Edge cases**

- Over 2 minutes: stops and keeps what was heard.
- Mixed Thai and English is kept as spoken.
- Background noise only: nothing is typed, and it says so after 5s.

**Keyboard and screen reader:** ⌘⇧M starts and stops. “Listening” and “Stopped listening” are announced.

**Desktop and phone:** Phone: hold to talk, slide up to lock, tap to finish.

## The Manut page: first week and updates (`#manut-page`)

Manut's own place: what it needs to know about you, allowances to grant, and short updates from the team.

Pull requests that built today's version: #318 #421. Drawn on: C7.

**Ways in:** Sidebar Manut; A notification “Manut has 2 questions”

**Done when:** Questions answered or skipped; updates read.

**Steps**
1. **A first-week question.** You see: One card at a time with quick answers and Type it; “2 of 5”. You do: Hover an answer (fill), click it; or Type it; or Skip. Then: The answer becomes a fact with you as the source (Customize › Memory). The next card rises in. Words: ปิดรับออเดอร์ของวันถัดไปกี่โมง / What time do you stop taking orders for the next day?
2. **Type it.** You see: The card turns into a field. You do: Type; Enter saves. Then: Saved as a fact you can edit later.
3. **Answered.** You see: A quiet line where the card was, with where to change it. You do: — Then: — Words: Saved to Memory · บันทึกในความจำแล้ว
4. **Updates.** You see: Short posts from members under the cards, newest first. You do: Click one to open the chat it came from. Then: —

**States**

- Empty: All answered and no updates: “All caught up. I'll post here when something's worth knowing.”
- Loading: Two skeleton cards.
- Error: “Couldn't load updates” with Try again; the questions still show.
- Offline: Cards you answer are kept and saved on reconnect.
- Success: Cards settle into quiet “Saved to Memory” lines.

**More states drawn**

- All caught up: Manut rests; nothing to do.
- Loading: Two skeleton cards.

**Edge cases**

- The updates feed needs a source of updates in the runtime (new build).
- More than 20 updates: grouped by day with Show older.
- A skipped question comes back once, a week later, then never.

**Keyboard and screen reader:** Quick answers are a radio group; Type it opens a labelled field. The feed is a list of articles named by member and time.

**Desktop and phone:** Phone: Manut is the first row in the drawer; cards are full width.

## Shortcuts, find in chat and the sidebar (`#shortcuts`)

Speed for people who use it all day, without getting in anyone else's way.

Pull requests that built today's version: #438. Drawn on: first page.

**Ways in:** ⌘/ opens the shortcut sheet; ⌘F finds in the open chat; ⌘⇧S hides or shows the sidebar

**Done when:** —

**Steps**
1. **Find in chat.** You see: A small bar at the top right of the chat with a count and arrows. You do: Type; Enter next, ⇧Enter previous, Esc closes. Then: Matches are marked; the current one is stronger. Words: 3 of 12 · ไม่พบ / No matches
2. **Shortcut sheet.** You see: A window listing every shortcut by area, with a search field. You do: Read, search, Esc to close. Then: —
3. **Hide the sidebar.** You see: The chat takes the full width; a small button at the top left brings the sidebar back. You do: ⌘⇧S, or the button. Then: Remembered per window.

**States**

- Empty: No match: “No matches” in the find bar, and the field's edge stays neutral (not red: it's not an error).

**Edge cases**

- Find in a chat with thousands of messages loads older pages as it goes, with “Searching older messages…”.
- Every shortcut also has a menu item, so nothing is keyboard-only.

**Keyboard and screen reader:** The sheet is a dialog with its own search; shortcuts are read as “Command N, New chat”.

**Desktop and phone:** Phone: no sheet; Find is in the chat's ··· menu.
