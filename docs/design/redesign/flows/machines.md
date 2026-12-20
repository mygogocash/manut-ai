# Machines and phone: flows
Text of `machines.html` (the drawn version; open it for the screens). Manut AI runs on your Mac, in the cloud and on your phone at once. Machines is where you see which computers the team can use; the phone is the same chat in your pocket, built for answering with one thumb.

## See your machines (`#machines-page`)

The team needs somewhere to run. This page says, in words, which computers are available and what each is used for.

Pull requests that built today's version: #339 #406. Drawn on: P23, C25.

**Ways in:** More › Machines; A banner saying a machine is asleep; Settings › Machines

**Done when:** You know where work is running.

**Steps**
1. **Open.** You see: A row per machine: name, state in words, what runs there. You do: Hover a row; click for details. Then: — Words: ออนไลน์ / Online · หลับอยู่ / Asleep · ออฟไลน์ / Offline
2. **Open a machine.** You see: What it runs, its role, disk and battery if relevant, and Rename, Role, Remove…. You do: Change the role, or rename. Then: —
3. **Set what it's for.** You see: Three roles as radio rows with one line each. You do: Pick. Then: New work follows the role at once; running work finishes where it is. Words: ทุกอย่าง / Everything · สร้างงานและเทอร์มินัล / Builds and terminals · ไม่ใช้ / Not used

**States**

- Empty: Only the cloud: “Add your Mac so Kit can build on it and files stay with you.”
- Loading: Skeleton rows; states read “Checking…” until known.
- Error: “Couldn't reach Mac mini to change its role. Nothing changed.”
- Offline: This Mac shows Online (local); others show their last known state with a time.
- No permission: Helpers don't see Machines.
- Partial: A machine online but slow: “Online, slow connection”.
- Success: States in words.

**More states drawn**

- Cloud only: One reason to add a Mac.
- Slow: Online, with the caveat.
- Offline for days: Says since when, and what's stuck on it.
- Simulators: A machine that can run phone simulators lists them.

**Edge cases**

- Removing a machine with a kept session names it in the ask.
- Two machines with the same name get their model after the name.
- The cloud can't be removed, only set to Not used for builds.
- Battery under 10% on a laptop: new builds go elsewhere and the row says so.

**Keyboard and screen reader:** Rows read “Mac mini, asleep, last seen 9:40”. Roles are a radio group.

**Desktop and phone:** Phone: the list is read-only except Wake.

## Pair a machine (`#pairing`)

Adding a computer takes a code, typed once. No accounts to copy, no keys to paste.

Pull requests that built today's version: #339 #344. Drawn on: P23.

**Ways in:** Add a machine; First run on a new Mac; Onboarding

**Done when:** The new machine is in the list, Online.

**Steps**
1. **Get the code.** You see: On the Mac you're adding, the app shows a six-letter code and how long it lasts. You do: Read it. Then: — Words: รหัสจับคู่ · ใช้ได้ 10 นาที / Pairing code · good for 10 minutes
2. **Type it.** You see: On a signed-in device: Add a machine, then six boxes. It moves on by itself as you type. You do: Type or paste the code. Then: Checks at the sixth letter.
3. **Confirm it's the right one.** You see: The machine's name and where it is, to check before trusting it. You do: Add it. Then: — Words: เพิ่ม “Mac mini” ไหม / Add “Mac mini”?
4. **Paired.** You see: It appears in the list, Online, with a toast. You do: Set its role if you like. Then: — Words: เพิ่ม Mac mini แล้ว / Mac mini added

**States**

- Loading: “Checking…” in place of Add for up to 3s.
- Error: Wrong code: the boxes turn red and say “That code isn't right. 4 tries left.” Nothing shakes or bounces.
- Offline: Pairing needs both devices online; says which one isn't.
- No permission: Only the owner pairs machines.
- Partial: Paired but an older app version: “Works, but update Mac mini for terminals.”
- Success: Toast and the new row.

**More states drawn**

- Wrong code: Red boxes, tries left, nothing moves.
- Expired: A fresh code is one click.
- Too many tries: Locked for a while, with the time.
- Not mine: Declining tells you what to do.

**Edge cases**

- A code works once.
- Pasting “kxt4mp”, “KXT 4MP” or “KXT·4MP” all work.
- After 5 wrong codes pairing locks for 15 minutes on that account.
- The code is never sent in a notification or an email.

**Keyboard and screen reader:** The six boxes are one field to a screen reader (“Pairing code, 6 characters”). Errors are announced with tries left.

**Desktop and phone:** Phone: the phone can type the code to add a Mac; the code can also be scanned as a QR from the Mac's screen.

## When a machine is asleep, slow or gone (`#machine-offline`)

Work shouldn't silently stop because a laptop lid closed. The app says where the work went.

Pull requests that built today's version: #406 #419. Drawn on: C25, C27.

**Ways in:** A banner in a chat or lane; The Machines page

**Done when:** The work is running somewhere, or you know exactly why it isn't.

**Steps**
1. **It falls asleep mid-job.** You see: A banner in the chat: the machine, what paused, and the choices. You do: Wake it, move to the cloud, or wait. Then: — Words: Mac mini หลับอยู่ งานของ Kit หยุดรอ
2. **Waking.** You see: The banner shows a ring and “Waking Mac mini…”, up to 30s. You do: — Then: On success the work continues and the banner leaves. Words: กำลังปลุก Mac mini… / Waking Mac mini…
3. **It didn't wake.** You see: The banner turns to what you can do instead. You do: Move to the cloud. Then: Kit carries on there from the last saved step. Words: ปลุกไม่ขึ้น ย้ายไปทำบนคลาวด์ไหม

**States**

- Loading: Waking… up to 30s.
- Error: Didn't wake.
- Offline: This device offline is a different banner (see Account › offline).
- Partial: Moved, but files only on that Mac are missing: Kit lists them and asks.
- Success: Work continues; a line in the chat says where.

**More states drawn**

- Moved: One sentence in the chat.
- Files stayed behind: Lists what it can't reach.

**Edge cases**

- Work never moves to the cloud by itself if it touches files that only exist on your Mac.
- A slow machine (over 2s round trip) shows “slow connection” but work continues.
- Routines always run in the cloud, so a sleeping Mac doesn't stop them.

**Keyboard and screen reader:** Banners are status regions with their button as the next focus stop.

**Desktop and phone:** Phone: the same banners; Wake works from the phone.

## Chat on the phone (`#phone-chat`)

The same chat, shaped for one thumb: the box above the keyboard, a drawer for everything else.

Pull requests that built today's version: #431 #438 #444. Drawn on: P24, C26.

**Ways in:** Opening the app; A notification; The home-screen widget

**Done when:** You asked or answered without needing a computer.

**Steps**
1. **Open.** You see: The last chat, or the greeting. Top bar: drawer, title, new chat. You do: Type, or tap the mic. Then: — Words: ถาม Manut ได้เลย
2. **Open the drawer.** You see: Swipe from the left edge or tap the menu: New chat, Manut, Search, Needs you, My team, then chats, then More. You do: Tap a row (it fills while pressed). Then: The drawer closes and the page opens.
3. **Send.** You see: The send button is 44px. While the member works, it becomes Stop. You do: Tap send. Then: The answer streams; the phone doesn't need to stay open.
4. **Attach.** You see: + opens a sheet: Camera, Photos, Files. You do: Tap one. Then: A photo of a slip or a product goes straight into the box as a chip. Words: กล้อง · รูปภาพ · ไฟล์

**States**

- Empty: The greeting and three suggestions.
- Loading: A skeleton answer while the chat loads; the box works at once.
- Error: A message that didn't send is marked with “Didn't send · Try again”.
- Offline: A thin banner: “Offline. Messages will send when you're back.” Sent messages queue with a clock.
- No permission: Camera or photos not allowed: the sheet row says “Allow in Settings” and opens them.
- Partial: An answer cut by a lost connection resumes where it stopped.
- Success: Answered.

**More states drawn**

- Offline: Queued with a clock.
- Didn't send: On the message itself.
- Dark: The same screen at night.
- Large text: At the largest text size, rows grow and nothing is cut.

**Edge cases**

- Rotating to landscape keeps the box above the keyboard.
- A very long message collapses after 12 lines with Show all.
- Pull down to refresh is not needed and not offered; the chat is live.
- Voice typing uses the system keyboard's dictation; the mic button is for voice messages.

**Keyboard and screen reader:** VoiceOver order: top bar, messages oldest to newest, the box. New answers are announced once complete, not word by word. All targets are at least 44pt.

**Desktop and phone:** This is the phone design. On a tablet the drawer stays open as a sidebar.

## Approve on the phone (`#phone-approve`)

Most yeses happen away from the desk. A notification, a look, a thumb, done.

Pull requests that built today's version: #431 #442 #449. Drawn on: P24, C26.

**Ways in:** A notification; The badge on Needs you in the drawer; The Live Activity on the lock screen

**Done when:** Answered, with the same single settlement as on desktop.

**Steps**
1. **The notification.** You see: Title is the action; body is the exact words or amount. Long-press for Send it and Open. You do: Tap to open, or long-press to act. Then: Acting from the notification asks for Face ID for sends and spends. Words: Mali ขอส่งข้อความ LINE ถึง คุณฝน
2. **The sheet.** You see: The card as a bottom sheet: full-width buttons, the action first. You do: Tap Send it. Then: — Words: ส่งเลย · แก้ก่อนส่ง · ไว้ก่อน
3. **Face ID.** You see: The system prompt, once per 15 minutes for sends and spends. You do: Look at the phone. Then: — Words: ยืนยันด้วย Face ID เพื่อส่ง
4. **Sent.** You see: The sheet closes; the card in the chat is settled; a light tap of haptics. You do: — Then: Desktop shows “Answered on your phone”. Words: ส่งแล้ว · 14:02

**States**

- Loading: Sending… on the button; the sheet can't be swiped away for that second.
- Error: Face ID failed 3 times: “Use your sign-in link instead” and the card stays waiting.
- Offline: Answers are refused and nothing is queued; the card stays visible without answer buttons until you're back online.
- No permission: Notifications off: the app says so once on the Manut page, with Turn on.
- Success: Settled card.

**More states drawn**

- Swiped down: Closing the sheet is not an answer; the card waits.
- Face ID failed: A way through that isn't nothing.
- A payment: The amount is the largest thing on the sheet.
- Lock screen: A Live Activity while a job runs: who, what step, and a count of what needs you.

**Edge cases**

- Two phones: answering on one settles the other within a second.
- A notification for an ask that has since ended opens the ended card, never a dead screen.
- Notification text never includes a full phone number or a card number.
- The Live Activity ends when the job ends and never shows message contents on a locked screen unless previews are on.

**Keyboard and screen reader:** The sheet's buttons are reached in order: action, Change, Not now. VoiceOver reads the whole ask as one sentence before the buttons.

**Desktop and phone:** Phone only. Watch: the notification shows with Send it and Not now.

## Files on your Mac, from anywhere (`#remote-files`)

The price list lives on the shop's Mac. The team can read and change it there, and you can see exactly what changed.

Pull requests that built today's version: #419 #446. Drawn on: C25.

**Ways in:** + › Folder in the box; A member asking for a file; Machines › a machine › Folders

**Done when:** The file is read or changed, with a record and a way back.

**Steps**
1. **Share a folder.** You see: Pick a folder on a paired Mac. The ask says what the team may do in it. You do: Allow. Then: The folder appears as a chip in the box and under the machine. Words: ให้ทีมอ่านและแก้ไฟล์ในโฟลเดอร์นี้ไหม
2. **A member changes a file.** You see: The answer shows the file, what changed in words, and Undo. You do: Open it, or Undo. Then: Undo puts the old version back. Words: แก้ ราคาเค้ก.xlsx แล้ว: ขึ้นราคา 2 ปอนด์เป็น 890
3. **It changed under us.** You see: If you edited the file at the same time, nothing is overwritten. You do: Pick which to keep, or keep both. Then: — Words: ไฟล์นี้ถูกแก้พร้อมกันสองที่ / This file changed in two places

**States**

- Empty: No shared folders: “Share a folder so the team can use your files.”
- Loading: “Reading ราคาเค้ก.xlsx…” in the working line.
- Error: “Couldn't open ราคาเค้ก.xlsx: it's open in Excel and locked.”
- Offline: The Mac is offline: “That file is on MacBook Air, which is offline.”
- No permission: Read only: the member says it can't change the file and offers a copy.
- Partial: Some files changed, one failed: lists each.
- Success: Changed card with Undo.

**More states drawn**

- The Mac is offline: Names the machine.
- Locked: The real reason.
- Delete asks: Even in a shared folder.

**Edge cases**

- Sharing is per folder and per shop; subfolders are included, nothing above is.
- Files over 50 MB are read in parts and say so.
- Undo is kept for 30 days per file.
- A folder that was moved or renamed shows “Can't find ราคา” with Choose again.

**Keyboard and screen reader:** The changed card reads the file name, then the change. Conflict choices are buttons named in full.

**Desktop and phone:** Phone: you can share a folder on a Mac from the phone only if that Mac is online; the ask appears on the Mac too.

## Things that arrive from outside (`#webhooks`)

A new Shopee order or a LINE message can start work. The app shows what came in and what it started.

Pull requests that built today's version: #425 #448. Drawn on: C25.

**Ways in:** Connections › a service › Incoming; Automations › a routine › Starts when

**Done when:** An outside event started the right routine, once.

**Steps**
1. **Choose what starts work.** You see: A routine's Starts when: a time, or an event from a connected service. You do: Pick the event. Then: — Words: เริ่มเมื่อ: มีออเดอร์ใหม่ใน Shopee
2. **See what came in.** You see: The routine's page lists the last events and what each started. You do: Open one. Then: —

**States**

- Empty: “Nothing has come in yet.”
- Loading: Skeleton rows.
- Error: “Shopee stopped sending events on 2 Dec. Sign in again.”
- Offline: Events are received by the cloud, not your Mac.
- No permission: Owner only.
- Partial: A burst of events: “38 came in at once; working through them.”
- Success: Each event with what it started.

**More states drawn**

- Stopped arriving: Says since when and the fix.
- A burst: Counts, not a flood of rows.

**Edge cases**

- The same event arriving twice starts work once.
- Events while everyone is paused are kept and listed, and start nothing until you resume.
- An event the routine doesn't understand is listed as “Not understood” and starts nothing.

**Keyboard and screen reader:** The event list is a table: what, when, result.

**Desktop and phone:** Read-only on the phone.
