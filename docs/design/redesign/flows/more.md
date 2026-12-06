# More pages: flows
Text of `more.html` (the drawn version; open it for the screens). Everything that isn't a chat lives under More: what the team made (Artifacts), what it knows and how it works (Customize: Memory, Skills, Connections), what it did (Activity), and what it does on its own (Automations). Each page is a plain list first; detail opens beside it.

## Open More (`#more-menu`)

Five destinations in one small menu, so the sidebar stays as short as a chat app's.

Pull requests that built today's version: #352. Drawn on: P3, P13.

**Ways in:** Sidebar More; ⌘K, then the page's name; G then A, C, T or U

**Done when:** You are on the page you wanted.

**Steps**
1. **Open the menu.** You see: A menu rises from More: Artifacts, Customize, Activity, Automations, Machines. You do: Hover (fill), click; or arrow keys and Enter. Then: The page opens in the main area; the sidebar keeps More lit. Words: ผลงาน · ปรับแต่ง · กิจกรรม · งานอัตโนมัติ · เครื่อง

**States**

- No permission: A helper's menu leaves out pages they can't open.
- Success: Page open.

**Edge cases**

- The menu remembers nothing: it always opens with the first row focused.
- On a narrow window the menu opens upward and stays on screen.

**Keyboard and screen reader:** More is a menu button; Esc closes and returns focus to it.

**Desktop and phone:** Phone: these are rows in the drawer, no menu.

## Artifacts (`#artifacts`)

Every post, page, sheet and file the team made, in one list, each one openable, shareable and traceable to its chat.

Pull requests that built today's version: #355 #377. Drawn on: P13, C18.

**Ways in:** More › Artifacts; A draft card in a chat; Search

**Done when:** You found the thing and opened, shared or removed it.

**Steps**
1. **Browse.** You see: Newest first: a kind icon, the title, who made it and when, and a tag (Draft, Live, Sheet). Filter chips on top. You do: Hover a row (fill; a ⋯ appears). Click to open. Then: — Words: ทั้งหมด · โพสต์ · หน้าเว็บ · ไฟล์
2. **Open one.** You see: It opens in the canvas beside its list: the thing itself, its tag, and Open chat, Copy, Share…. You do: Read, copy, or go to the chat that made it. Then: Posting or publishing from here opens an approval. Words: เปิดแชต · คัดลอก · แชร์…
3. **Row menu.** You see: Open, Rename, Share…, Download, then Delete… in red. You do: Pick one. Then: Delete goes through the shared removal ask.

**States**

- Empty: “Nothing made yet. Ask for a post, a page or a price list and it lands here.” with one example button.
- Loading: Five skeleton rows.
- Error: “Couldn't load your artifacts” with Try again.
- Offline: The list from last time; opening needs a connection unless the item was opened before.
- No permission: Helpers see artifacts from chats they can see.
- Partial: A file still being made shows a ring and “Kit is still making this”.
- Success: The list.

**More states drawn**

- Empty: A face, one line, one way to start.
- Loading: Rows keep their shape.
- No match: A filter with nothing in it says so and offers All.
- Still being made: A ring instead of a tag.
- Phone: One list; an item opens full screen.

**Edge cases**

- A long title is cut at the end; the full title is the row's tooltip.
- Over 200 items: the list loads 50 at a time as you scroll, with a skeleton row at the bottom.
- Deleting an artifact that is live on the web takes the page down too, and the ask says so.
- A shared artifact shows a small link icon; unsharing is in its menu.

**Keyboard and screen reader:** The list is a listbox; Enter opens, Shift+F10 opens the row menu. The filter chips are a radio group.

**Desktop and phone:** Desktop: list and canvas side by side. Phone: list, then full-screen item.

## Memory (`#memory`)

What the team remembers about your shop is written in sentences you can read, fix and delete. Nothing is remembered in secret.

Pull requests that built today's version: #360 #392. Drawn on: P14, C19.

**Ways in:** More › Customize › Memory; “Why did you say that?” under an answer; After “Something was wrong”

**Done when:** The memory says what you want it to say.

**Steps**
1. **Read.** You see: Short sentences grouped by subject (Shop, Customers, Tone), each with who learned it and when. You do: Hover a line (fill; Edit and Forget appear). Then: — Words: ร้าน · ลูกค้า · น้ำเสียง
2. **Edit a line.** You see: The sentence becomes a field in place. You do: Type, Enter to save, Esc to cancel. Then: Members use the new sentence from the next answer.
3. **Forget.** You see: A removal ask in one line. You do: Forget. Then: Gone, with Undo for 8s. The team stops using it at once. Words: ลืมเรื่องนี้ไหม / Forget this?
4. **Add one yourself.** You see: A field at the top: “Tell the team something to remember”. You do: Type a sentence, Enter. Then: It appears under the right subject, marked “You said”. Words: บอกทีมให้จำอะไรสักอย่าง

**States**

- Empty: “The team hasn't learned anything yet. It will as you chat, and you can tell it things here.”
- Loading: Skeleton lines under each subject heading.
- Error: “Couldn't save. Your sentence is still here.”
- Offline: Read-only offline.
- No permission: Helpers can read memory, not change it, unless allowed.
- Partial: A memory the team isn't sure of is marked “Not sure” with Confirm and Forget.
- Success: “Saved” toast.

**More states drawn**

- Empty: Explains how it fills.
- Not sure: The team asks instead of assuming.
- Why this answer: From an answer: the memories it used.

**Edge cases**

- Memory never holds passwords, card numbers or full ID numbers; if you type one, it refuses and says why.
- A sentence over 200 characters is asked to be split.
- Two memories that disagree are shown together with “Which is right?”.
- Removing a member deletes what only that member had learned.

**Keyboard and screen reader:** Each line is a list item with Edit and Forget as buttons named with the sentence. Saving announces “Saved”.

**Desktop and phone:** Phone: tap a line for Edit and Forget in a sheet.

## Skills (`#skills-routines`)

A skill is a saved way of doing something (“how we quote a wedding cake”). You can read it, switch it off, or ask for a new one in a sentence.

Pull requests that built today's version: #392 #399. Drawn on: P14.

**Ways in:** More › Customize › Skills; $ in the box; “Remember how to do this” after a job

**Done when:** The skill is on, off, or changed as you wanted.

**Steps**
1. **See skills.** You see: Name, one line of what it does, who uses it, and a switch. You do: Flip a switch; click a row to read it. Then: Off skills are greyed and never used.
2. **Read one.** You see: The skill in plain steps, with Edit in words and the jobs that used it. You do: Change a step by typing what should be different. Then: Manut rewrites the step and shows the change before saving.
3. **Save a new one from a job.** You see: After a good job: “Remember how to do this”. You do: Name it. Then: It appears here, on. Words: จำวิธีทำแบบนี้ไว้ / Remember how to do this

**States**

- Empty: “No skills yet. After a job you liked, choose Remember how to do this.”
- Loading: Skeleton rows.
- Error: “Couldn't save the skill.”
- Offline: Read-only.
- No permission: Helpers can use skills, not change them.
- Success: Row with its switch on.

**More states drawn**

- Empty: How to get the first one.

**Edge cases**

- A skill that sends or pays always keeps its ask step; it can't be edited out.
- Switching a skill off mid-job lets that job finish.
- Skill names are unique; a duplicate gets “(2)”.

**Keyboard and screen reader:** Switches are named by the skill. The steps are an ordered list.

**Desktop and phone:** Phone: list, then the skill full screen.

## Connections (`#connections`)

LINE, Facebook, Shopee, Google Sheets and the bank: connect once on the service's own page, see clearly what each can do, and disconnect any time.

Pull requests that built today's version: #363 #404 #415. Drawn on: P15, C20.

**Ways in:** More › Customize › Connections; A member saying “I need LINE to do this”; Adding a member

**Done when:** The service shows Connected with what it is used for.

**Steps**
1. **See what's connected.** You see: A row per service: logo, name, state in words, and what uses it. You do: Hover a row; click Connect. Then: — Words: เชื่อมแล้ว / Connected · ยังไม่ได้เชื่อม / Not connected · ต้องเข้าใหม่ / Sign in again
2. **Connect.** You see: A short explainer: you sign in on the service's page, and what Manut AI will and won't be able to do. You do: Continue. Then: The service's page opens in your browser. Words: คุณจะเข้าสู่ระบบที่หน้าของ Shopee เอง Manut AI ไม่เห็นรหัสผ่าน
3. **Waiting for the service.** You see: The row shows a ring and “Waiting for Shopee…” with Cancel. You do: Finish in the browser. Then: The app notices by itself; no refresh. Words: กำลังรอ Shopee… / Waiting for Shopee…
4. **Connected.** You see: Green tag; a toast; the member that needed it carries on. You do: — Then: — Words: เชื่อม Shopee แล้ว / Shopee connected

**States**

- Empty: No connections: the three most used are offered first.
- Loading: A ring on the row while waiting; times out after 5 min with “Didn't finish. Try again.”
- Error: “Shopee said no: this account is not a seller account.” The service's own reason, in words.
- Offline: Connect is disabled offline.
- No permission: Only the owner connects and disconnects.
- Partial: Connected with fewer powers than asked: “Connected, read only” and what that means.
- Success: Connected tag.

**More states drawn**

- Sign in again: An expired sign-in names who is blocked.
- The service said no: Their reason, our words.
- Disconnect: Says who stops being able to do what.
- Read only: Fewer powers than asked.

**Edge cases**

- Sign-ins are kept in the credential vault; the app never shows them, not even masked.
- Cancelling on the service's page returns to “Not connected” with no error.
- Two accounts of the same service show as two rows, named by account.
- A connection used by a running routine can't be disconnected without the ask naming that routine.

**Keyboard and screen reader:** Each row is a group named “Shopee, not connected”. The waiting state is announced once; Connected is announced when it lands.

**Desktop and phone:** Phone: the service's page opens in the system browser and returns to the app by itself.

## Activity (`#activity`)

A plain record of everything that went out or changed, who did it, and who said yes. It is the answer to “did that actually send?”.

Pull requests that built today's version: #358 #383. Drawn on: P16, C21.

**Ways in:** More › Activity; “See in Activity” on a settled card

**Done when:** You found the line, or exported the list.

**Steps**
1. **Read.** You see: Newest first, grouped by day: who (face), what, when, and how it was allowed (You approved, Allowance, Automatic). You do: Hover a line (fill). Click to open it. Then: — Words: คุณอนุมัติ / You approved · ตามสิทธิ์ที่ให้ไว้ / Allowance
2. **Open a line.** You see: The canvas shows the exact words or amount, the recipient, the approval it came from, and a link to the chat. You do: Open the chat, or copy. Then: —
3. **Filter.** You see: Three chips: who, what kind, when. Each opens a small menu. You do: Pick. Then: The list narrows; the chips show the choice.
4. **Export.** You see: Export makes a CSV of what the filters show. You do: Click Export. Then: The button shows a ring, then the file downloads. Amounts are in baht with two decimals. Words: ส่งออก / Export · ดาวน์โหลดแล้ว activity-2026-12.csv

**States**

- Empty: “Nothing yet. Everything the team sends, posts or pays will be listed here.”
- Loading: Skeleton lines under a day heading.
- Error: “Couldn't load Activity” with Try again. Export failing says “Couldn't make the file. Nothing was downloaded.”
- Offline: The lines it has, marked “as of 14:02”. Export is disabled.
- No permission: Helpers see only their own lines unless allowed.
- Partial: Loading older days: a skeleton line at the bottom while more arrives.
- Success: The list, or the downloaded file.

**More states drawn**

- Empty: Says what will show up.
- No match: Filters with no lines offer to clear.
- Something failed: Failures are listed too, in red words.
- Export failed: Nothing half-downloaded.

**Edge cases**

- Activity can't be edited or deleted by anyone.
- A line never shows a secret, a full card number or a full phone number.
- Exports over 10,000 lines are split by month and say so.
- Times are in the shop's time zone; the CSV adds the UTC time in a second column.

**Keyboard and screen reader:** The list is a table to screen readers: who, what, when, how allowed. Day headings are headings. Export announces “Downloaded”.

**Desktop and phone:** Phone: lines open full screen; Export is in the top bar menu.

## Automations: routines (`#automations`)

Work the team does on a schedule or when something happens. Each routine says in one line when it runs, who does it, and whether it asks first.

Pull requests that built today's version: #417 #421 #428. Drawn on: P17, C22.

**Ways in:** More › Automations; “ทำแบบนี้ทุกวัน” in a chat; A suggestion card from Manut

**Done when:** The routine is on, and its next run is shown.

**Steps**
1. **See routines.** You see: A row each: name, when, who, asks-first or not, a switch, and the last run's result. You do: Flip a switch; click a row. Then: Off routines are grey and say Off. Words: ทุกคืน 22:00–08:00 · ทุกวัน 10:00 · ถามก่อน
2. **Make one by saying it.** You see: New routine opens the box with a hint. You describe it in a sentence. You do: Type it, Enter. Then: Manut answers with the routine as a card to confirm: when, who, what, and what it will ask about. Words: เช่น “ทุกเช้า 9 โมง สรุปออเดอร์เมื่อวานให้หน่อย”
3. **Open a routine.** You see: When, who, what it does as steps, its allowance if any, and the last 10 runs. You do: Run now, Edit, or switch it off. Then: — Words: รันเลย / Run now
4. **A run that needs you.** You see: A routine that asks puts its card in Needs you and marks the row “Waiting for you”. You do: Answer the card. Then: The run goes on.

**States**

- Empty: “No routines yet.” with three ready ones to turn on.
- Loading: Skeleton rows.
- Error: A failed run turns the row's last-run line red with the reason; the routine stays on and tries next time.
- Offline: Switches disabled; routines keep running on the server.
- No permission: Only the owner makes or changes routines.
- Partial: A run that did some and not all: “2 of 3 sent” with the list.
- Success: Row on, next run shown.

**More states drawn**

- Empty: Three ready ones.
- A run failed: Says why and what happens next.
- Paused with everyone: Routines show the pause.
- Switch, mid-save: A ring by the switch.

**Edge cases**

- Two routines at the same minute run one after the other.
- A routine whose member was removed turns off and says why.
- Run now on a routine that sends still asks.
- Times are the shop's time zone; a change of time zone asks whether to keep the wall-clock time.
- Missed runs (server down) are not replayed; the row says “Missed 08:00”.

**Keyboard and screen reader:** Rows are named “Payment reminders, on, daily at 10, asks first”. Run now announces “Started”.

**Desktop and phone:** Phone: list, then the routine full screen; the switch is in the row.

## Workflows: a form, then steps (`#workflow`)

For work with fixed inputs (a wedding-cake quote), a workflow asks a short form, then runs its steps, stopping where it needs you.

Pull requests that built today's version: #436 #441 #447. Drawn on: P18, C23.

**Ways in:** Automations › Workflows; / in the box, then the workflow's name; A button a member offers in chat

**Done when:** Every step is done, or it stopped where you told it to.

**Steps**
1. **Fill the form.** You see: The workflow's questions as fields; required ones are marked with words, not only a star. You do: Type. Start is disabled until required fields are valid. Then: — Words: ต้องกรอก / Required
2. **It runs.** You see: Steps in the canvas, like a job: done, current, later. You do: Watch, or leave. Then: —
3. **Go on.** You see: A step that needs your eye stops with Go on. It shows what it has so far. You do: Go on, Change, or Stop here. Then: Go on continues from that step, never from the start. Words: ไปต่อ / Go on · หยุดตรงนี้ / Stop here
4. **Done.** You see: All ticked; the result is an artifact. You do: Open it. Then: —

**States**

- Empty: “No workflows yet. Save one from a job with Remember how to do this.”
- Loading: Starting… on the button.
- Error: A field error sits under its field. A failed step offers Try this step again.
- Offline: Start is disabled offline; a running workflow continues on the server.
- No permission: Helpers can run workflows you shared with them.
- Partial: Stopped at a step: done steps kept, “Stopped at step 3”, with Go on from here.
- Success: Done, with its artifact.

**More states drawn**

- Field error: Under the field, in words.
- Start, ready: Enabled once the form is valid.
- Stopped at a step: It can go on from there later.
- Phone: Form first, then steps full screen.

**Edge cases**

- A form left half-filled is kept as a draft for that workflow for a day.
- Go on is not an approval to send: the send still asks at its own step.
- A Go on left over 24h ends as “Stopped at step 3”.
- Money fields accept baht with up to two decimals and store satang.

**Keyboard and screen reader:** Fields have visible labels and say “required”. Errors are tied to their field and announced when you leave it. Go on is the default button on its card.

**Desktop and phone:** Phone: the form is a page; Go on arrives as a notification and a sheet.

## Night replies (`#night-replies`)

Customers ask “where's my order” at midnight. With your standing yes, Mali answers those, and only those, while you sleep.

Pull requests that built today's version: #417 #421. Drawn on: C7.

**Ways in:** Automations › Night order-status replies; Manut's suggestion after a few late questions

**Done when:** You wake up to a short morning note of what was answered and what was left for you.

**Steps**
1. **Turn it on.** You see: The routine's page says what it will answer, what it never will, and the hours. You do: Flip the switch. Then: An allowance card asks for the standing yes (see Approvals).
2. **While you sleep.** You see: Nothing on your screen. Each reply is a line in Activity marked Allowance. You do: — Then: Anything outside the allowance waits for the morning.
3. **Morning note.** You see: On the Manut page: how many were answered, and what's waiting. You do: Open what's waiting. Then: — Words: เมื่อคืนตอบไป 2 คน เหลือ 1 เรื่องรอคุณ / Answered 2 last night. 1 is waiting for you.

**States**

- Empty: A quiet night: “Nobody wrote last night.”
- Error: A reply that failed is in the morning note in red words.
- Offline: Runs on the server; your Mac can be off.
- No permission: Helpers can't turn it on.
- Partial: Some answered, some left for you: the note counts both.
- Success: Morning note.

**More states drawn**

- Quiet night: Still says so.
- One failed: In the note, with what to do.

**Edge cases**

- A question that mixes status with something else (“where is it, and can I add candles?”) is left for you.
- The hours can't be wider than 12 hours.
- Revoking the allowance turns the routine back to asking each time.

**Keyboard and screen reader:** The morning note is the first item on the Manut page and reads as one sentence.

**Desktop and phone:** Phone: the morning note is also the day's first notification, silent.
