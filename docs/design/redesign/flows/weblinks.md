# Web links and console: flows
Text of `weblinks.html` (the drawn version; open it for the screens). Some things happen outside the app: a link in an email or a LINE message that lets someone join, approve, pay or confirm a delete, in a browser, without installing anything. Each is one small page with one job. The operator console is the separate, staff-only page where Manut AI's own team looks after shops; its empty, loading, error and permission states are drawn here for the first time.

## Join link (`#join-link`)

A helper opens the invite on any phone or computer and is in the shop in under a minute.

Pull requests that built today's version: #405 #411. Drawn on: C15, C16.

**Ways in:** The link in the invite email or LINE message

**Done when:** The helper is signed in and inside the shop.

**Steps**
1. **Open the link.** You see: Who invited you, to which shop, and exactly what you'll be able to do. One button. You do: Join. Then: — Words: Fronk ชวนคุณมาช่วยที่ บ้านขนมแดง · เข้าร่วม / Join
2. **Sign in or sign up.** You see: The same link-by-email page as anyone, with the invited address filled in. You do: Send me a link. Then: —
3. **In.** You see: Open in the app if it's installed, or carry on in the browser. You do: Pick. Then: — Words: เปิดในแอป · ใช้ในเบราว์เซอร์ต่อ

**States**

- Loading: A centred ring for under 1s while the link is checked; never a blank page.
- Error: “Couldn't check this link. Try again.” with a retry button.
- Offline: The browser's own offline page; on return the link still works.
- No permission: Signed in as someone else: “This invite is for fai@example.com. You're signed in as …” with Switch account.
- Partial: Joined, but outside your hours: you land in read-only with the reason.
- Success: You're in.

**More states drawn**

- Expired: Says who to ask.
- Already used: Offers to open the shop.
- Cancelled: Plain and final.
- Wrong account: Names both, offers the switch.
- Checking: Never blank.
- Phone: The same page at phone width.

**Edge cases**

- The link shows the shop's name only after it is verified, so a guessed link reveals nothing.
- Opening the link in LINE's in-app browser works; the mail link then returns to the same browser.
- The page is in the inviter's language until the visitor picks another.

**Keyboard and screen reader:** One heading, one button; the button is focused on load. Each ending has its own page title so tabs are distinguishable.

**Desktop and phone:** One column at every width, 16px gutters, buttons 44px high on touch.

## Approve from a link (`#approve-link`)

When the owner is away from the app, an approval can be answered from an email or LINE message, with the same single settlement.

Pull requests that built today's version: #409 #442. Drawn on: C3.

**Ways in:** The link in an “Arm needs you” email or LINE message

**Done when:** The ask is settled, and the app shows “Answered from a link”.

**Steps**
1. **Open the link.** You see: The whole ask on one page: who asks, the exact words or amount, to whom. The same buttons as the card. You do: Read. Then: If you aren't signed in on this browser, it asks for a sign-in link first. Words: Arm ขอส่งข้อความเตือนชำระเงิน 3 คน
2. **Answer.** You see: Sending… on the button. You do: Send them. Then: — Words: กำลังส่ง…
3. **Settled.** You see: What happened, when, and a way into the app. You do: Close the page. Then: — Words: ส่งแล้ว 3 ข้อความ · 14:02

**States**

- Loading: A card-shaped skeleton while the ask loads.
- Error: “Didn't send. Nothing went out.” with Try again; the ask stays open.
- Offline: Buttons disabled with “You're offline”.
- No permission: Not the owner: the ask shows read-only with “Only Fronk can approve this”.
- Partial: “2 of 3 sent” with each line's result.
- Success: Settled page.

**More states drawn**

- Already answered: Shows the answer, never the buttons again.
- Expired: Offers Ask again.
- Needs a sign-in: Before showing anything about the ask.
- Read only: For someone who can't approve.
- Loading: The card's shape.

**Edge cases**

- The link carries no approval power by itself: you must be signed in as someone who can approve.
- Spends from a link always ask for the sign-in link again if the last sign-in is over 15 minutes old.
- The link's preview in LINE or mail shows “Something needs you”, never the amount or the customer.
- Opening it twice at once on two devices: the second sees “Answered a moment ago”.

**Keyboard and screen reader:** The ask is one region; the primary button is first in order. The result is announced.

**Desktop and phone:** One column; on a phone the buttons are full width, action first.

## Confirm a delete from a link (`#delete-link`)

Deleting an account or a workspace is confirmed from the owner's email, so a stolen session can't do it alone.

Pull requests that built today's version: #395 #420. Drawn on: C9.

**Ways in:** Settings › General › Delete workspace… (sends the mail); The link in that mail

**Done when:** Deleted, or kept, and the page says which.

**Steps**
1. **Ask in the app.** You see: The removal ask says a confirmation link will be mailed. You do: Send the link. Then: — Words: เราจะส่งลิงก์ยืนยันไปที่อีเมลของคุณ
2. **Open the link.** You see: What will be deleted, counted. You type the shop's name to confirm. You do: Type the name. Delete enables only on an exact match. Then: — Words: พิมพ์ชื่อร้านเพื่อยืนยัน
3. **Gone.** You see: A plain ending and where your export is, if you asked for one. You do: — Then: Everyone in the shop is signed out of it. Words: ลบแล้ว

**States**

- Loading: Deleting… with a ring; the page stays until it's done.
- Error: “Couldn't delete. Nothing was removed.”
- Offline: Disabled offline.
- No permission: Not the owner: “Only the owner can delete this workspace.”
- Partial: Never partial: it either all goes or nothing does.
- Success: Deleted page.

**More states drawn**

- Name matches: Delete turns on.
- Link expired: Links for deletes last 1 hour.
- Kept: Choosing Keep is also an ending.

**Edge cases**

- An export is offered before deleting, as a checkbox in the app's ask.
- The typed name ignores spaces at the ends but nothing else.
- A workspace with an unpaid purchase can't be deleted until it settles; the page says so.

**Keyboard and screen reader:** Focus starts in the name field. The disabled button says why (“Type the shop's name to enable”).

**Desktop and phone:** One column.

## A payment's receipt page (`#paid-link`)

After a purchase you approved (a domain), the receipt is a page you can keep or forward to an accountant.

Pull requests that built today's version: #414 #435. Drawn on: C8.

**Ways in:** “Receipt” on a settled spend card; The receipt email

**Done when:** You have the receipt.

**Steps**
1. **Open.** You see: What was bought, the amount with two decimals, when, who approved, and Download PDF. You do: Download. Then: — Words: ใบเสร็จ · ดาวน์โหลด PDF

**States**

- Loading: A skeleton of the three lines.
- Error: “Couldn't load this receipt.”
- No permission: Signed-out visitors see nothing but a sign-in; receipts aren't public.
- Partial: Payment still settling: “Pending” in place of Paid, no PDF yet.
- Success: Receipt.

**More states drawn**

- Pending: No PDF until it's final.
- Refunded: Both lines stay.

**Edge cases**

- Amounts come from satang and always show two decimals.
- The PDF is in Thai and English on one page.
- What the app charges after the free allowance is still the owner's call; receipts already support it.

**Keyboard and screen reader:** The lines are a table with a total row.

**Desktop and phone:** One column.

## Open in the web app (`#webapp-link`)

Any link to a chat or page opens in the desktop app if it's there, and in the browser if not.

Pull requests that built today's version: #333 #427. Drawn on: C27.

**Ways in:** A link to a chat, artifact or page, clicked anywhere

**Done when:** The thing is open, in the app or the browser.

**Steps**
1. **The hand-off page.** You see: For a second: “Opening Manut AI…” with Use the browser instead. You do: Wait, or pick the browser. Then: If the app doesn't answer in 2s, the page offers the browser and a download. Words: กำลังเปิด Manut AI… · ใช้ในเบราว์เซอร์แทน

**States**

- Loading: This page is the loading state.
- Error: “This chat doesn't exist or you can't see it.” (one message for both, so nothing leaks.)
- Offline: The browser's offline page.
- No permission: Same message as not found.
- Success: Opened.

**More states drawn**

- Can't see it: One message for missing and not allowed.

**Edge cases**

- The web app has every page except terminals and local files, which say “Open on your Mac”.
- A link opened while signed out returns to the same place after sign-in.

**Keyboard and screen reader:** The page title names what is opening.

**Desktop and phone:** On a phone the link opens the phone app, or the store page.

## The operator console (`#console`)

Staff-only. Manut AI's own team sees each shop's health, failed runs, stuck approvals and spend, and can pause a shop's team in an emergency. It never shows customer message contents.

Pull requests that built today's version: #437 #450. Drawn on: P24, C27.

**Ways in:** console.manut.ai, staff sign-in with a second factor

**Done when:** The operator found the shop, saw what's wrong, and acted or left a note.

**Steps**
1. **Shops.** You see: A table: shop, plan, this month's spend, state in words. Search on top. You do: Type to filter; hover a row (fill); click. Then: —
2. **One shop.** You see: Its members' states, last failed runs with reasons, waiting approvals by age (not contents), spend. Two actions: Pause this shop's team, Add a note. You do: Read. Act only if needed. Then: Every action here is logged with the operator's name and shown to the owner in Activity.
3. **Pause a shop.** You see: An ask that needs a reason. The owner is told at once, with the reason. You do: Type the reason, Pause. Then: The shop's banner reads “Paused by Manut AI support: …” and the owner can resume. Words: หยุดทีมของร้านนี้ · ต้องระบุเหตุผล

**States**

- Empty: No shops match: “No shops match ‘xyz’.” with Clear. A brand-new console: “No shops yet.”
- Loading: Skeleton rows in the table's shape; numbers never show 0 while loading.
- Error: “Couldn't load shops.” with Try again and the time of the last good load.
- Offline: A banner; the table is frozen with “as of 14:02”; actions are disabled.
- No permission: Signed in but not staff: “This page is for Manut AI staff.” No data is rendered at all.
- Partial: Some shops' health unknown: their state reads “Checking…”, never OK.
- Success: Table with live states.

**More states drawn**

- Empty search: Says what was searched.
- No shops yet: A new console.
- Loading: Skeleton rows.
- Couldn't load: With the last good time.
- Not staff: Nothing else is drawn.
- Health unknown: Never guessed as OK.
- Offline: Frozen, with its time.
- Session timed out: Staff sessions end after 30 minutes idle.

**Edge cases**

- The console never shows message text, customer names or files; only counts, states and reasons.
- An operator can pause a shop but never approve, send or spend for it. There is no button for those.
- Every console action appears in the shop's Activity as “Manut AI support” with the reason.
- Tables over 500 shops page by 50 with the count shown.
- Spend is in baht with two decimals, from satang.

**Keyboard and screen reader:** The shops table is a real table with sortable column headers announced. Destructive actions need a typed reason; focus starts on Cancel.

**Desktop and phone:** Desktop first; at phone width the table becomes a list of cards with the same four facts.
