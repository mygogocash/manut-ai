# Approvals: flows
Text of `approvals.html` (the drawn version; open it for the screens). Anything public, costly or permanent waits for a yes. One ask, one answer, settled once, wherever you answer it: the chat, Needs you, the phone or a web link. Every ask goes through `packages/approval-core`. Approvals never animate: they appear and stay still.

## An approval appears (`#ask-appears`)

The moment of trust. The card must say exactly what will happen, to whom, and for how much.

Pull requests that built today's version: #409 approval-core. Drawn on: P6, C3, ApprovalCard in the design system.

**Ways in:** A member reaches a send, post, payment or delete in a chat; A routine or workflow step that asks; A coding agent's question (it becomes the same record, #409)

**Done when:** The card is answered, or it ends on its own and says how.

**Steps**
1. **The card arrives.** You see: In the chat where the work happens: the label (kind · from whom), the exact words or amount, who it goes to, and the buttons. The member's face holds a raised hand, still. Needs you goes up by one and the chat's dot turns amber. You do: Read it. Then: A notification if the app is in the background, with the action in its title. Words: ส่งข้อความ LINE · จาก Mali / Send a LINE reply · from Mali
2. **Hover the buttons.** You see: Each button takes its hover fill; the primary dims slightly. Hovering the recipient shows who that is. You do: Move the pointer. Then: A tooltip on the recipient: the LINE name and when you last talked. Words: Tooltip: คุณฝน · LINE · last chat today 13:40
3. **Read long text.** You see: Six lines, then a fade and Show all. Attachments are thumbnails. You do: Click Show all, or a thumbnail. Then: Expands in place. Nothing is sent by looking. Words: แสดงทั้งหมด / Show all

**States**

- Loading: A card never shows half-built: it appears once the action is fully prepared.
- Error: If the action can't be prepared (a missing address), the member says so in the chat instead of asking.
- Offline: Cards already on screen stay visible offline, but cannot be answered; buttons are disabled with “Connect to answer this”, and any answer attempted while offline is refused with nothing queued.
- No permission: A helper sees the card read-only with “Only Fronk can approve this”, unless it is a private message or reply and approvals were shared with them.
- Success: Card waiting, count raised.

**More states drawn**

- A payment: The amount is exact, in baht with two decimals, and the button repeats it.
- A delete: The one place red is used.
- A question: A coding agent's question is the same card with answers as buttons.
- Read-only for a helper: Same card, no buttons, and who can answer.
- Replaced: When a member asks again with new words, the old card says so.

**Edge cases**

- Two approvals for the same customer at once both show, each with its own words; they are never merged.
- An amount is computed from integer satang; never rounded.
- Text longer than LINE allows: the member splits it before asking, and the card shows both parts, numbered.
- A recipient with a very long name is cut in the middle, keeping the start and the end.
- If the thing changes after the ask (the order is cancelled), the card ends itself and says why.

**Keyboard and screen reader:** The card is a region named by its label. Buttons follow reading order: the action, Change, Not now. A screen reader hears one sentence: “Mali asks to send a LINE reply to คุณฝน: …”. New cards are announced politely, not assertively, so they don't interrupt typing.

**Desktop and phone:** Desktop: in the chat column (and on Needs you). Phone: the same card in the chat, or a bottom sheet when opened from a notification.

## Say yes, change it, or not now (`#answer-ask`)

Three choices, named by what they do.

Pull requests that built today's version: approval-core. Drawn on: C3.

**Ways in:** Any waiting card, on any surface

**Done when:** The card is settled and its buttons are gone for good.

**Steps**
1. **Press the action.** You see: The button shrinks to 97% for 0.2s. You do: Click, or Enter on the focused button. Then: — Words: ส่งเลย / Send it · จ่าย ฿349.00 / Pay ฿349.00
2. **Sending.** You see: The primary shows a spinner and the ongoing verb; the other buttons are disabled. You do: Wait. You can leave the page. Then: Normally under 2s. Words: กำลังส่ง… / Sending…
3. **Settled.** You see: A quiet card: what happened and when. No buttons, ever again. The member's face shows a happy eye and both hands up, once. You do: — Then: Needs you goes down by one. Activity gets a line: “you approved”. Words: ส่งแล้ว · 14:02 / Sent · 14:02
4. **Change instead.** You see: The card turns into an editor for exactly what can change: the words, the amount or the recipient. You do: Edit; Save and send, or Save and ask again, or Cancel. Then: Your edit is what gets sent; the member sees it and learns from it. Words: แก้ก่อนส่ง / Change · บันทึกแล้วส่ง / Save and send
5. **Not now.** You see: — You do: Click Not now. Then: The card settles as “Not sent”. The member stops that step and says what it will do instead. Nothing is ever sent from a Not now. Words: ไว้ก่อน / Not now · ยังไม่ได้ส่ง / Not sent

**States**

- Loading: Sending… up to 10s; after that the card adds “Still sending. You can leave this page.”
- Error: Failed after yes: “Didn't send. LINE refused it. Nothing was sent.” with Copy the text and Tell Mali. It never retries by itself.
- Offline: Answers are refused and nothing is queued; buttons wait with “Connect to answer this” until you're back online.
- No permission: Spend over budget: Pay is replaced by “Over your ฿1,000 budget” and a link to raise it.
- Partial: A batch (3 reminders): each line shows Sent or Didn't send; the card says “2 of 3 sent”.
- Success: Settled card with the time.

**More states drawn**

- Failed after yes: Says nothing was sent, and what you can still do.
- Offline: Buttons wait for a connection; nothing is queued.
- Some sent, some not: Each line has its own ending.
- Over budget: The spend can't be approved until the budget allows it.
- Still sending: After 10s it tells you it's safe to leave.
- Keyboard: Focus ring on the action; Tab moves to Change, then Not now.

**Edge cases**

- Double-click on Send: the second click does nothing. An approval settles once.
- Answered on the phone a second earlier: the desktop card flips to “Answered on your phone” and the late click is ignored with that message.
- Face ID or Touch ID for sends and spends on the phone: asked at most once in 15 minutes.
- Change on a payment can lower the amount but never raise it; raising needs a new ask from the member.
- The app quits while Sending…: on reopen the card shows the true result from the server, never a guess.

**Keyboard and screen reader:** Enter on the focused button. After settling, focus moves to the next waiting card, else to the box. Announced: “Sent to คุณฝน”. In Change, ⌘Enter is Save and send, Esc is Cancel.

**Desktop and phone:** Desktop: buttons in a row. Phone: full-width 44px buttons in a bottom sheet, action first. Swiping the sheet down only closes it; the card stays waiting (closing is not an answer).

## Needs you (`#needs-you`)

Every waiting ask in one column, oldest first, so nothing hides in a long chat.

Pull requests that built today's version: none listed. Drawn on: P6, C5.

**Ways in:** Sidebar Needs you (with the count); The notification “2 things need you”; Phone: the badge on the app icon, the drawer row

**Done when:** All clear.

**Steps**
1. **Open.** You see: Cards oldest first, each with the member's face, how long it has waited, and a link to its chat. You do: Answer here, or open the chat for context. Then: Answering here settles the card everywhere at once. Words: รอคุณอยู่ 2 เรื่อง / 2 waiting
2. **Answer one.** You see: The card settles and stays for a moment, then the next one moves up. You do: — Then: The count drops.
3. **All clear.** You see: Manut cheers once, then stays still. The count leaves the sidebar. You do: — Then: — Words: ไม่มีอะไรรอคุณ วันนี้คุณตอบไป 5 เรื่อง / Nothing needs you. You answered 5 today.

**States**

- Empty: Nothing needs you (C5).
- Loading: Two skeleton cards for up to 1s.
- Error: “Couldn't load what's waiting” with Try again; the sidebar keeps the last known count with a small “?”.
- Offline: Shows the cards it has; answers are refused while offline with “Connect to answer this”, and nothing is queued.
- Success: All clear.

**More states drawn**

- Loading: Skeleton cards in the same shape.
- Couldn't load: The page says so and keeps the count honest.
- Many waiting: Over 20: grouped by member with counts.
- Expired while you watched: It turns quiet in place and offers to ask again.

**Edge cases**

- There is no “Approve all”. Each ask is answered on its own.
- Cards older than a day show the date, not the minutes.
- A card whose chat was deleted still shows here, with “From a deleted chat”.

**Keyboard and screen reader:** J and K move between cards; the link's name carries the count (“Needs you, 2 waiting”). When the list empties, “Nothing needs you” is announced.

**Desktop and phone:** Phone: Needs you is a row in the drawer; each card opens as a sheet.

## When an ask ends without you (`#ask-ends`)

Every ending is shown, so nobody wonders whether something went out.

Pull requests that built today's version: approval-core. Drawn on: C3, C27.

**Ways in:** An ask expires; It is answered on another device; Its member is removed or paused; The thing it was about changed

**Done when:** The card says what happened and what, if anything, to do.

**Steps**
1. **Expired.** You see: A quiet card with the time it ended. You do: Ask again, if you still want it. Then: The member prepares it again and a new card appears. Words: หมดเวลาเมื่อ 18:00 · ขอใหม่ / Expired at 18:00 · Ask again
2. **Answered elsewhere.** You see: Where and when, and what the answer was. You do: — Then: — Words: ตอบแล้วบนมือถือ / Answered on your phone
3. **No longer needed.** You see: Why it ended. You do: — Then: —

**States**

- Success: Every ending is a quiet card; none has buttons.

**Edge cases**

- Default lifetimes: sends 24h, spends 1h, deletes 24h; a routine can set shorter.
- A paused member's asks wait, paused, and say so; they don't expire while paused.
- Removing a member ends its asks as “Ploy was removed”.

**Keyboard and screen reader:** Ended cards read their status line first.

**Desktop and phone:** The same on every surface, including the web link page.

## Standing allowances (`#allowance`)

For safe, repeated work (night order-status replies), you can say yes once for a routine, and revoke it any time.

Pull requests that built today's version: #417 #421. Drawn on: C7, C17. The card on the Manut page is item 237p: offered to the
owner after five of a reply routine's asks in a row were approved as written, its Allow opens the confirm in Customize and grants
nothing itself, and Not now rests it for 30 days (`docs/decisions/237p-allowance-offer.md`).

**Ways in:** An allowance card from a member on the Manut page; Automations › a routine › Allowance

**Done when:** The routine runs under the allowance, and every use is recorded.

**Steps**
1. **Read what it covers.** You see: The card names the routine, what it may send, to whom and when, and what it may never do. You do: Allow for this routine, or Not now. Then: — Words: ตอบสถานะออเดอร์หลัง 22:00 โดยไม่ต้องถามทุกครั้งไหม
2. **Granted.** You see: The routine row says it runs under your allowance; the card shows uses and Revoke. You do: — Then: Each reply sent is a line in Activity labelled “allowance”.
3. **Revoke.** You see: — You do: Click Revoke. Then: It stops at once. The next reply asks again. Words: ยกเลิกสิทธิ์แล้ว ครั้งหน้า Mali จะถามก่อน / Revoked. Mali will ask next time.

**States**

- Error: Couldn't revoke: stays granted and says so in red; try again.
- No permission: Helpers can't grant or revoke allowances.
- Success: Granted, with a running count of uses.

**Edge cases**

- An allowance never covers money, posts or deletes.
- A message that doesn't fit the allowance asks as usual.
- Allowances pause with Pause everyone.

**Keyboard and screen reader:** Revoke is a button named with the routine. The covers / never lines are read after the question.

**Desktop and phone:** Same on the phone.

## Delete and remove (`#delete-ask`)

One shared removal ask for chats, routines, members, files and sign-ins.

Pull requests that built today's version: #395 #402 #420. Drawn on: C9.

**Ways in:** Delete… or Remove… in any menu

**Done when:** Removed, with Undo for 8 seconds where undo is possible.

**Steps**
1. **The ask.** You see: What goes and what stays. The red button names the thing. Focus starts on Keep. You do: Delete, or Keep. Esc is Keep. Then: — Words: ลบ … ไหม / Delete …?
2. **Gone.** You see: A toast with Undo when it can be undone. You do: Undo within 8s. Then: — Words: ลบแล้ว · เลิกทำ / Deleted · Undo

**States**

- Error: Couldn't delete: the item stays and the toast says why.
- Offline: Delete is disabled offline.
- No permission: Only the owner can remove members and routines.
- Success: Toast.

**More states drawn**

- Can't be undone: Says so before, not after.
- Deleting many: Counts them and lists the first five.

**Edge cases**

- A delete started offline is not queued; it is simply not possible until back online.

**Keyboard and screen reader:** Focus starts on Keep, so Enter never deletes by accident. The dialog traps focus and returns it to the menu's row on close.

**Desktop and phone:** Phone: the ask is a sheet; Delete is last and red.
