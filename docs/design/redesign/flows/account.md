# Account and Settings: flows
Text of `account.html` (the drawn version; open it for the screens). Getting in, naming the shop, and everything under your name at the bottom of the sidebar. Settings is one window with a short list on the left; each setting says what it does in one line and saves the moment you change it.

> **Current build availability (verified at `67725832b`):** This file is the target redesign flow spec; where the tested build differs, the code wins (`docs/design/redesign/README.md`). Specifically:
> - **Sign-in (`#sign-up`):** Built sign-in uses a **6-digit email code** (10-minute lifetime, 60-second resend, `apps/desktop/src/settings/EmailSignIn.tsx`, `apps/api/src/email-code.ts`), not a magic link, and LINE Login is not built. `EMAIL_SIGN_IN` is off in every Wrangler environment and `MANUT_API_ORIGIN` is unset in release builds, so a fresh desktop install opens in **Practice** and says signing in is not set up on this computer yet.
> - **First-run skip (`#name-workspace`):** Clicking **Skip** on the optional work/channel chips lands directly on Home with the composer focused and no immediate repeated setup card (`manut.firstRun.ask = "done"`, `#1110`); optional setup stays reachable in Settings › General.
> - **Provider readiness & AI routing (`#settings-window`, `#budget`):** Settings › Manut's AI (`BuddyAiPage.tsx`) offers Automatic, Your own AI key (OpenAI/Anthropic in macOS Keychain), Coding agent (Claude Code), and Practice sample. Manut AI's free allowance (`BUDDY_HOSTED`, `BUDDY_FREE_ALLOWANCE_SATANG`) is off everywhere and shows as **Coming soon**. Above the composer, `RouteStatusBar.tsx` (`#1112`) shows workspace mode, responder, readiness and unknown cost before sending.
> - **Languages (`#settings-window`):** Desktop ships with English (`en`), Korean (`ko`), Japanese (`ja`) and Simplified Chinese (`zh`). Thai UI wording shown in these flows stays a draft proposal owned by `#1009` (plan item `334`).
> - **Updates & platforms (`#updates`):** Current download is unsigned pre-release `desktop-v0.1.2` (Mac Apple silicon/Intel, plus unverified unsigned Linux/Windows CI artifacts); Settings › Updates offers Stable and (only when built with `NIGHTLY_UPDATER_PUBKEY`, currently unset) opt-in Alpha. iPhone/iPad (`apps/phone`) is Simulator-only pending owner Apple Developer setup (item `243` / `#187`); Android (item `244`) is not built.
> - **Sharing (`#sharing`):** Shared chat, artifact and skill links stay off by default both on the server (`chatLinks`, `artifactLinks`, `skillLinks`) and per Mac in Settings › Under the hood › Artifacts (`ArtifactLinksPage.tsx`). Live links are listed and revoked in Settings › Sharing (`SharingPage.tsx`). See `docs/turning-on.md` and `docs/decisions/ux-1128-docs-availability.md`.

## Sign up and sign in (`#sign-up`)

No password to forget. An email or LINE gets you a link; the link signs you in.

Pull requests that built today's version: #331 #336. Drawn on: P1, C1.

**Ways in:** Opening the app signed out; manut.ai; An invite link

**Done when:** You are in, on the greeting, with the box ready.

**Steps**
1. **Ask for a link.** You see: One field and two buttons: continue with email, or with LINE. You do: Type your email, Enter. Then: The button shows a ring for a moment. Words: อีเมลของคุณ · ส่งลิงก์ให้ฉัน / Send me a link · เข้าด้วย LINE
2. **Check your mail.** You see: Says where the link went, how long it lasts, and what to do if it doesn't come. You do: Open the mail on this device and click the link. Then: This page notices by itself and moves on. Words: ส่งลิงก์ไปที่ fronk@baandang.co แล้ว ใช้ได้ 15 นาที
3. **In.** You see: First time: name your workspace (next flow). Otherwise: the greeting. You do: — Then: —

**States**

- Empty: The field's placeholder is an example address.
- Loading: Sending… on the button, under 2s.
- Error: “That doesn't look like an email.” under the field. Or “Couldn't send the mail. Try again.”
- Offline: “You're offline. Signing in needs a connection.”
- No permission: A workspace you were removed from: “You no longer have access to บ้านขนมแดง.”
- Partial: Link opened on another device: this one says “Signed in on your phone. Sign in here too?”
- Success: The greeting.

**More states drawn**

- Bad email: Under the field, as you leave it.
- Link expired: One button to get a new one.
- Link already used: Explains, and offers a new one.
- Opened elsewhere: Asks before signing this device in too.
- Phone: The same page, full width.

**Edge cases**

- Sending again is limited to once a minute, with a countdown on the button.
- The link works once, for 15 minutes, and only for the email it was sent to.
- An email with capital letters or spaces around it is cleaned up quietly.
- LINE sign-in that returns no email asks for one once, for receipts.

**Keyboard and screen reader:** The field is labelled and focused on load. Errors are announced when shown. The waiting state announces “Signed in” when it lands.

**Desktop and phone:** Same on every size; on the phone the mail link returns into the app.

## Name your workspace (`#name-workspace`)

Three small questions and you're in a chat. Everything here can be changed later.

Pull requests that built today's version: #336 #340. Drawn on: P2, C2.

**Ways in:** First sign-in; Workspace switcher › New workspace

**Done when:** The workspace exists and Manut says hello in its first chat.

**Steps**
1. **Name it.** You see: One field: the shop's name, in Thai or English. A live preview of the sidebar header. You do: Type. Then: Continue enables at one character. Words: ร้านของคุณชื่ออะไร / What's your shop called?
2. **What do you sell, and where.** You see: Chips to pick: what kind of shop, and where customers write to you. You do: Pick any, or Skip. Then: Manut uses this to suggest your first members. Words: ขายอะไร · ลูกค้าทักมาทางไหน · ข้าม / Skip
3. **Meet Manut.** You see: The first chat, with Manut's hello and two things it can do right now. You do: Tap a suggestion or type. Then: — Words: สวัสดี Fronk เราคือ Manut เริ่มจากเรื่องไหนดี

**States**

- Loading: Creating… on Continue, under 2s.
- Error: “Couldn't create the workspace. Nothing was made.” Your typing stays.
- Offline: Continue is disabled offline.
- Partial: Skipped the questions: lands directly on Home with the composer focused and no immediate repeated setup card (`#1110`); optional setup stays reachable in Settings › General (legacy installs holding a pending ask still show the one-time in-chat card).
- Success: First chat.

**More states drawn**

- Name too long: Counts down the last ten characters.
- Creating: A ring on the button.

**Edge cases**

- Names are 1 to 40 characters; emoji allowed, line breaks not.
- Two workspaces can share a name; the switcher shows their first member count to tell them apart.
- Closing the window mid-way resumes at the same question next time.

**Keyboard and screen reader:** One question per page; Enter continues; the chips are checkboxes.

**Desktop and phone:** Same on the phone, one question per screen.

## Switch workspace (`#switcher`)

Someone with two shops, or who helps a friend's shop, moves between them in two clicks.

Pull requests that built today's version: #340. Drawn on: P3.

**Ways in:** The workspace name at the top of the sidebar; ⌘K, “switch”

**Done when:** The other workspace is showing, with its own chats and team.

**Steps**
1. **Open the switcher.** You see: A menu under the name: your workspaces with a tick on the current one and a count of what needs you in each, then New workspace. You do: Hover (fill), click. Then: The app swaps in under a second; the sidebar shows the new name.

**States**

- Loading: The main area shows the new workspace's skeleton for up to 1s.
- Error: “Couldn't open ร้านกาแฟฝ้าย.” You stay where you were.
- Offline: You can switch to workspaces opened before; others say “Needs a connection”.
- Success: Switched.

**More states drawn**

- One workspace: Only New workspace is offered.

**Edge cases**

- A draft in the box stays with its workspace.
- Notifications name the workspace when you have more than one.
- Being removed from a workspace while in it moves you to your next one with a line saying why.

**Keyboard and screen reader:** A menu button named “Workspace: บ้านขนมแดง”. Each item reads its role and waiting count.

**Desktop and phone:** Phone: the name at the top of the drawer opens the same list as a sheet.

## The Settings window (`#settings-window`)

One window, a short list on the left, plain rows on the right. Every change saves at once; there is no Save button to forget.

Pull requests that built today's version: #353 #372. Drawn on: P4, C6.

**Ways in:** Your name at the bottom of the sidebar › Settings; ⌘,

**Done when:** The setting is changed and you're back where you were.

**Steps**
1. **Open the account menu.** You see: Your name opens a small menu: Settings, Help, Sign out. You do: Click Settings. Then: — Words: ตั้งค่า · ช่วยเหลือ · ออกจากระบบ
2. **The window.** You see: Over the app with a dimmed back. Left: groups You, Shop, App. Right: the chosen page. You do: Click a page; change a row. Then: Each change saves at once with a small “Saved”.
3. **Close.** You see: Esc, the ✕, or a click outside. You do: — Then: Focus returns to your name in the sidebar.

**States**

- Loading: A row being saved shows a small ring where its value is.
- Error: The row goes back to its old value and says “Couldn't save” under it.
- Offline: Rows that need the server are disabled with “Offline” in place of the value.
- No permission: Helpers see You and App; Shop pages are hidden.
- Success: “Saved” by the row for 2s.

**More states drawn**

- Row hover and focus: Fill on hover; ring on keyboard focus.
- Couldn't save: The old value is back; the reason is under it.
- Helper: Fewer pages, nothing greyed.
- Phone: Settings is a page; each group is a list.

**Edge cases**

- The window remembers the last page for the session only.
- Changing language applies at once, without a restart; Thai never uses ค่ะ/ครับ.
- Text fields in Settings save on Enter or when you leave them, and say Saved.

**Keyboard and screen reader:** The window is a dialog that traps focus. The left list is a tab list; arrow keys move, the page follows. Esc closes.

**Desktop and phone:** Desktop: window. Phone: full pages with a back button.

## How Manut answers (`#how-answers`)

Tone, length and who goes first, in words a shop owner would use.

Pull requests that built today's version: #372 #390. Drawn on: P4, C6.

**Ways in:** Settings › How Manut answers; “ตอบสั้นกว่านี้ได้ไหม” in chat (Manut offers to save it)

**Done when:** The next answer follows the choice.

**Steps**
1. **Choose.** You see: Three rows: How it talks (Friendly, Plain, Formal), How long (Short, Normal, Detailed), and Which mind (Fast, Balanced, Careful) with what each costs. You do: Click an option. Then: A sample sentence under the row changes to show the difference. Words: เป็นกันเอง · เรียบๆ · ทางการ / สั้น · ปกติ · ละเอียด
2. **Your own instructions.** You see: A text area: anything every member should know about how to talk. You do: Type; it saves when you leave the field. Then: — Words: เช่น “เรียกลูกค้าว่าคุณ ตามด้วยชื่อ”

**States**

- Loading: A ring by the changed row.
- Error: The choice goes back and says “Couldn't save”.
- Offline: Disabled offline.
- No permission: Owner only; helpers see the choices read-only.
- Success: Saved.

**More states drawn**

- Segmented control states: Selected, hover, focus, disabled.
- Too long: A counter, then a limit.

**Edge cases**

- A choice in one chat's chip overrides this for that chat only.
- Careful costs more; the row shows about how much per answer, in baht.
- Instructions can't weaken approvals: “never ask me before sending” is refused with the reason.

**Keyboard and screen reader:** Each row is a radio group named by its label; the sample sentence is tied to it as a description.

**Desktop and phone:** Phone: the same rows stacked.

## Appearance, text size and motion (`#appearance`)

Light or dark, bigger text, and whether faces move. Each change is visible behind the window at once.

Pull requests that built today's version: #353 #378. Drawn on: P4, C6.

**Ways in:** Settings › Appearance

**Done when:** The app looks the way you chose, on this device.

**Steps**
1. **Theme.** You see: System, Light, Dark. You do: Click one. Then: The whole app changes in 0.2s, behind the window too. Words: ตามเครื่อง · สว่าง · มืด
2. **Text size.** You see: Four sizes. Largest is 125%. You do: Click one. Then: Every screen reflows; nothing is cut.
3. **Faces move.** You see: Off: faces hold a still pose for each state. You do: Flip. Then: With the system's Reduce Motion on, this is off and says why. Words: หน้าขยับ / Faces move

**States**

- Error: Appearance is saved on the device; it can't fail to save.
- Offline: Works offline.
- Success: Applied at once.

**More states drawn**

- Dark: The same window in dark.

**Edge cases**

- Appearance is per device, not per account.
- At Largest, sidebar rows wrap to two lines rather than cut.
- Approvals, money and errors never animate, whatever this setting says.

**Keyboard and screen reader:** Radio groups and a switch. The change is announced: “Dark theme”.

**Desktop and phone:** Phone: follows the system by default; the same three rows.

## Updates (`#updates`)

The app keeps itself current without interrupting work.

Pull requests that built today's version: #334 #427. Drawn on: P4, C27.

**Ways in:** Settings › Updates; A quiet dot on your name when one is ready

**Done when:** You're on the new version, with your chats exactly as they were.

**Steps**
1. **An update is ready.** You see: A dot on your name; Settings › Updates says the version and what's new in two lines. You do: Restart to update, or Later. Then: — Words: มีเวอร์ชันใหม่ 1.8 · รีสตาร์ตเพื่ออัปเดต
2. **Restarting.** You see: If a member is mid-send, it waits for that send first and says so. You do: — Then: The app reopens where you were. Words: จะรีสตาร์ตเมื่อ Mali ส่งเสร็จ

**States**

- Loading: “Downloading 1.8… 60%” with a bar.
- Error: “Couldn't download the update. Will try again later.” Nothing is half-installed.
- Offline: “You're on 1.7.2. Updates need a connection.”
- Success: “You're on 1.8.” for a day, then just the version.

**More states drawn**

- Downloading: A bar with a number.
- Up to date: One line.
- Must update: Only for a security fix: the app says why and won't send until updated.

**Edge cases**

- An update never restarts the app by itself while you're typing or a send is in flight.
- The file is signature-checked before installing; a bad one is thrown away and reported.
- Windows and Android builds are later (see the checklist).

**Keyboard and screen reader:** The dot on your name adds “update ready” to its name.

**Desktop and phone:** Phone: updates come from the store; this page shows the version only.

## Budget and spending (`#budget`)

You set a monthly limit in baht. The team can't go over it, and you can always see where the money went.

Pull requests that built today's version: #397 #414 #435. Drawn on: P5, C8.

**Ways in:** Settings › Budget; “Over your budget” on a spend card; The cost under an answer

**Done when:** The limit is set, and spending is visible to the satang.

**Steps**
1. **See this month.** You see: A bar: spent of limit, in baht, then lines by member and by kind. You do: Hover a line for its detail. Then: — Words: เดือนนี้ใช้ไป ฿412.50 จาก ฿1,000.00
2. **Change the limit.** You see: A money field with baht and satang. You do: Type, Enter. Then: Raising the limit is itself an approval (it lets more money be spent). Words: วงเงินต่อเดือน / Monthly limit
3. **Near the limit.** You see: At 80% a quiet card on the Manut page; at 100% members stop paid work and say so. You do: Raise it, or wait for next month. Then: Free work (reading, drafting within the allowance) continues. Words: ใช้ไป 80% ของวงเงินแล้ว

**States**

- Empty: A new month: “Nothing spent yet.”
- Loading: The bar is a skeleton until the number is known; it never shows ฿0.00 while loading.
- Error: “Couldn't load spending. Your limit still applies.”
- Offline: The last known number with its time.
- No permission: Helpers without “See money” don't see this page.
- Partial: This month still being counted: “Up to 14:00 today”.
- Success: Bar and lines.

**More states drawn**

- At the limit: Red only here, with what still works.
- Not a number: The field explains.
- Free allowance: What happens after the free allowance is an owner call; the design shows the row either way.

**Edge cases**

- Money is whole satang everywhere; ฿1,000.50 is 100050.
- A limit of ฿0.00 means nothing paid ever runs; the field says so.
- Lowering the limit below what's already spent stops paid work at once and says so before saving.
- Purchases (a domain) count toward the budget the moment you approve them.

**Keyboard and screen reader:** The bar has a text alternative: “412 baht 50 of 1,000 baht”. Amounts are read as money, not digits.

**Desktop and phone:** Phone: the same page; the bar is full width.

## Sharing a chat or an artifact (`#sharing`)

A link that shows one thing to someone outside, read-only, that you can switch off.

Pull requests that built today's version: #377 #403. Drawn on: C18.

**Ways in:** Share… in a chat's or artifact's menu; Settings › Sharing (everything shared, in one list)

**Done when:** The link exists and you know who can open it.

**Steps**
1. **Make the link.** You see: What will be shared, who can open it, and when it stops. You do: Create link. Then: The link is copied; a toast says so. Words: ใครก็ได้ที่มีลิงก์ · หมดอายุใน 7 วัน
2. **See everything shared.** You see: Settings › Sharing lists every live link with opens and Stop sharing. You do: Stop sharing. Then: The link shows “This link was switched off” from then on. Words: หยุดแชร์ / Stop sharing

**States**

- Empty: “Nothing is shared.”
- Loading: Creating… on the button.
- Error: “Couldn't create the link.” When the yes was sent and its answer lost: “Manut AI could not confirm whether the link was made.” with where to see and stop it (Settings › Sharing), and no second Create link.
- Offline: Disabled offline.
- No permission: Helpers can share only what they made.
- Success: “Link copied”.

**More states drawn**

- Nothing shared: One line.
- Switched off: What the visitor sees.

**Edge cases**

- A shared chat hides approvals' recipients and amounts unless you tick “Include details”.
- Links can't be guessed and never contain the title.
- Deleting the thing switches its links off.

**Keyboard and screen reader:** The list reads title, who can open, time left. Stop sharing is named with the title.

**Desktop and phone:** Phone: Share uses the system share sheet after creating the link.

## Agents and tools (`#agents-mcp`)

For developers: which coding agents Kit may use, and which outside tools (MCP servers) the team can call.

Pull requests that built today's version: #412 #429 #445. Drawn on: P4.

**Ways in:** Settings › Agents

**Done when:** The agent or tool is on, signed in, and limited to what you chose.

**Steps**
1. **See agents and tools.** You see: Two lists: agents (signed in or not, per machine) and tools (on or off, and which members may use them). You do: Flip a switch; click a row. Then: —
2. **Add a tool.** You see: A name, an address, and which members may use it. Turning it on is an approval. You do: Fill, Add…. Then: The tool is tested first; a failing tool isn't added.

**States**

- Empty: “No tools added.”
- Loading: “Testing…” with a ring, up to 10s.
- Error: “Couldn't reach https://db.baandang.co/mcp.” The tool is not added.
- Offline: Read-only.
- No permission: Owner and developers only; hidden in Simple view accounts.
- Success: Row on.

**More states drawn**

- Test failed: Not added, and why.
- Needs a sign-in: A tool that needs its own sign-in asks on the tool's page.

**Edge cases**

- A tool's secrets go to the credential vault; the address field refuses anything that looks like a key in the URL.
- Tools that can write or pay keep asking through approvals; a tool can't approve itself.
- Removing a tool stops the routines that need it and names them in the ask.

**Keyboard and screen reader:** Switch rows named by the tool. The test result is announced.

**Desktop and phone:** Desktop only.

## Sign out (`#sign-out`)

Leaving this device without stopping the team.

Pull requests that built today's version: #331. Drawn on: C1.

**Ways in:** Account menu › Sign out

**Done when:** This device shows the sign-in page; the team keeps working.

**Steps**
1. **Ask.** You see: Says what stays running and what leaves this device. You do: Sign out, or Stay. Then: — Words: ออกจากระบบบนเครื่องนี้ไหม ทีมยังทำงานต่อ
2. **Signed out.** You see: The sign-in page, with your email remembered. You do: — Then: —

**States**

- Offline: Works offline; the server is told when you're back.
- Partial: This Mac runs builds: “Kit's builds on this Mac will pause.” is added to the ask.
- Success: Sign-in page.

**Edge cases**

- Signing out on a Mac that is a machine for builds pauses those builds and says so first.
- Signing out everywhere is in Security.

**Keyboard and screen reader:** Focus starts on Stay.

**Desktop and phone:** Phone: in the account sheet.

## Offline, reconnecting, and reload (`#offline`)

A shop's wifi drops. The app should say so once, keep what you typed, and catch up by itself.

Pull requests that built today's version: #406 #427. Drawn on: C27.

**Ways in:** The connection drops; The app was asleep for a while

**Done when:** Back online with nothing lost, and you were told what happened meanwhile.

**Steps**
1. **It drops.** You see: A thin banner under the header. The box still takes typing. You do: Keep working. Then: Messages queue with a clock; reads show what was already loaded. Words: ออฟไลน์อยู่ ข้อความจะส่งเมื่อกลับมา
2. **Reconnecting.** You see: The banner says Reconnecting… with a ring. No pop-ups. You do: — Then: Tries after 1s, 2s, 5s, then every 15s. Words: กำลังเชื่อมต่อใหม่… / Reconnecting…
3. **Back.** You see: The banner turns green for 2s and leaves. Queued messages send in order. You do: — Then: If things happened meanwhile, one line says what. Words: กลับมาแล้ว · ระหว่างนั้น Mali ตอบลูกค้าไป 2 คน

**States**

- Loading: Reconnecting…
- Error: The server itself is down: “Manut AI is having trouble. Your team's work is safe. We're on it.” with a status link.
- Offline: This is the offline state.
- Partial: Some things loaded, some not: unloaded parts are skeletons with “Needs a connection”.
- Success: Back online.

**More states drawn**

- Server trouble: Different words from “you're offline”.
- Something broke on this screen: One screen fails, the app doesn't.
- Signed out while away: Typing is kept.
- Not loaded yet: Skeleton plus the reason.

**Edge cases**

- Approvals, deletes, payments and pairing are never queued offline; they wait for a connection with the reason.
- A queued message can be edited or removed before it sends.
- After 24h offline, queued sends ask again instead of going out stale.
- The banner is the only offline signal: no dialogs, no red badges.

**Keyboard and screen reader:** The banner is a polite live region; “Offline” and “Back online” are each announced once.

**Desktop and phone:** Same on the phone, under the top bar.
