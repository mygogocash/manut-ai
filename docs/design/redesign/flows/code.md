# Code room: flows
Text of `code.html` (the drawn version; open it for the screens). The Code room is where things get built: an order form, a shop page, a small tool. A shop owner sees one lane with one button and plain words. A developer can switch to the full view: lanes, editor, diff, terminals, preview. Both are the same work underneath.

## Choose your view (`#code-view`)

The same room for two kinds of people. Simple is the default; Developer is one click and is remembered per person.

Pull requests that built today's version: #342 #350. Drawn on: P19, C24.

**Ways in:** Sidebar Code; “Make with Kit” above the box; A build card in a chat

**Done when:** You are looking at the lanes in the view that suits you.

**Steps**
1. **Open Code.** You see: The Simple view: what is being built, as cards in plain words, with one button each. You do: Look. Then: — Words: กำลังทำ / Building · รอคุณดู / Ready for you · ออนไลน์แล้ว / Live
2. **Switch to Developer.** You see: The switch is top right. Hover fills it. You do: Click Developer, or ⌘⇧D. Then: The lanes gain branch names, checks and file counts; the editor and terminals appear when you open a lane. Words: มุมมองง่าย / Simple · นักพัฒนา / Developer

**States**

- Empty: “Nothing is being built. Ask Kit for an order form, a shop page or a price list.” with three starters.
- Loading: Two skeleton cards.
- Error: “Couldn't load the Code room. Kit keeps working.”
- Offline: Cards as of the last sync; buttons that need the server are disabled.
- No permission: Helpers don't see Code unless you allow it.
- Success: Lanes shown.

**More states drawn**

- Empty: Three starters.
- Loading: Card-shaped skeletons.
- No machine: Building needs a machine; says which and why.

**Edge cases**

- The view choice is per person, not per shop.
- In Simple view nothing ever shows a file path, a branch or a log.
- A developer's helper account can be given Developer view only.

**Keyboard and screen reader:** The switch is a two-option radio group. Each lane card reads “Order form, building, 3 of 5”.

**Desktop and phone:** Phone: Simple view only; Developer view says “Open on a computer”.

## The owner's lane: one button (`#owner-lane`)

A shop owner should never need to understand a build. The card always has exactly one next thing to press.

Pull requests that built today's version: #350 #369. Drawn on: P19, C24.

**Ways in:** A lane card in Simple view; The build card in the chat that asked for it

**Done when:** The thing is live, and the card says where.

**Steps**
1. **Building.** You see: Progress in words and a thin bar. The face is working. You do: Nothing. You can leave. Then: A notification when it's ready. Words: กำลังทำ · 3 จาก 5 / Building · 3 of 5
2. **Ready for you.** You see: A preview you can click through, and one button: Looks good. You do: Try the preview. Looks good, or tell Kit what to change. Then: — Words: ดูแล้วโอเค / Looks good · อยากแก้ตรงนี้ / Change something
3. **Put it online.** You see: Looks good opens an approval: it names the address the page will be on. You do: Put it online. Then: Published; the card turns to Live with the link. Words: เอาขึ้นออนไลน์ที่ baandang.co/order
4. **Live.** You see: The address, Copy link, and Change something. You do: Copy the link. Then: — Words: ออนไลน์แล้ว · คัดลอกลิงก์ / Live · Copy link

**States**

- Loading: The bar moves only with real steps; it never fakes progress.
- Error: “Kit hit a problem and is fixing it.” If Kit can't: “Kit needs you: the address baandang.co isn't connected.” with one button.
- Offline: “Offline. Kit keeps building.”
- No permission: Helpers can look at previews but not publish.
- Partial: Published but the address isn't pointing yet: “Live in about 10 minutes” with the temporary link.
- Success: Live card.

**More states drawn**

- Kit is fixing it: A failed check is Kit's problem first.
- Kit needs you: Only when it truly can't go on.
- Not pointing yet: Honest about the wait.
- Phone: The same card; the preview opens full screen.

**Edge cases**

- There is never more than one primary button on a lane card.
- Change something after Live makes a new draft; the live page stays as is until you publish again.
- Taking a page offline is in the card's ⋯ menu and is a removal ask.
- Publishing to a paid address asks for the spend first, separately.

**Keyboard and screen reader:** The lane's state changes are announced: “Order form is ready for you”. The preview is a frame with a title.

**Desktop and phone:** Phone: full flow works, one card at a time.

## When checks fail (`#checks-fail`)

Checks are how the room knows something works. A failure is shown at the level you asked for: a sentence for owners, the failing lines for developers.

Pull requests that built today's version: #369 #381. Drawn on: C24.

**Ways in:** A lane turns “Needs a look”; A notification

**Done when:** Checks pass, or you decided to stop.

**Steps**
1. **Owner view.** You see: One sentence and what Kit is doing about it. You do: Wait, or Stop. Then: After 3 tries Kit asks you. Words: Kit เจอปัญหา กำลังแก้อยู่ ครั้งที่ 2 จาก 3
2. **Developer view.** You see: The check list: passed ones folded, the failed one open with its lines. You do: Open the file, or tell Kit. Then: —
3. **After three tries.** You see: Kit stops and says what it tried. You do: Pick: try another way, or leave it. Then: — Words: ลองแล้ว 3 รอบยังไม่ผ่าน / Tried 3 times

**States**

- Loading: Checks running: a ring per check, in order.
- Error: The check runner itself failed: “Couldn't run the checks” (different from a check failing).
- Offline: Results from the last run, with its time.
- Partial: Some passed, some failed: counts, failed first.
- Success: All green, folded to one line: “6 checks passed”.

**More states drawn**

- All passed: One line.
- Running: In order, a ring on the current one.
- Couldn't run: The runner's own failure.

**Edge cases**

- A check is never skipped or switched off to get to green; the design has no button for it.
- Publishing is disabled while any check fails, with the reason on the button's tooltip.
- Flaky check: a pass on retry is marked “passed on retry”.

**Keyboard and screen reader:** The check list is a list with pass or fail read first. Failing lines are a code region with a label.

**Desktop and phone:** Phone: owner sentence only.

## Editor, diff and the commit suggestion (`#editor-diff`)

A developer can read exactly what changed, edit it, and commit with a message already written.

Pull requests that built today's version: #345 #386 #394. Drawn on: P20, P21.

**Ways in:** A lane in Developer view; A file link in Kit's answer

**Done when:** The change is committed to the lane's branch.

**Steps**
1. **Read the diff.** You see: Files on the left with M, A, D marks; the diff on the right, added lines green, removed red, with + and − as well as colour. You do: Click a file; hover a line to comment. Then: —
2. **Edit.** You see: The editor tab: the same file, editable, with Kit's in-progress lines marked. You do: Type. ⌘S saves. Then: If Kit is editing the same lines, yours win and Kit is told.
3. **Commit.** You see: A message is suggested from the diff; the file list has checkboxes. You do: Edit the message, Commit. Then: Committed to the lane's branch; checks start. Words: ข้อความ commit ที่แนะนำ / Suggested message

**States**

- Empty: “No changes yet.”
- Loading: The diff loads file by file; big files show “Large file. Show it?”.
- Error: “Couldn't save form.ts: it changed on the machine.” with Compare.
- Offline: Read-only with the last synced diff.
- No permission: Simple-view people never see this.
- Partial: Some files staged: the commit names the count.
- Success: “Committed · a1b2c3d” toast.

**More states drawn**

- Line hover: A comment button appears on the hovered line.
- Changed on the machine: A conflict offers Compare, never a silent overwrite.
- Large file: Asked, not dumped.

**Edge cases**

- Commit is disabled with an empty message.
- Discard is a removal ask naming the number of files.
- Binary files show “Binary file changed” and sizes.
- The suggested message never mentions a model or a tool.

**Keyboard and screen reader:** The file tree is a tree; the diff is read line by line with “added” or “removed” spoken. ⌘Enter commits.

**Desktop and phone:** Desktop only; a phone shows the diff read-only.

## Terminals and preview (`#terminals-preview`)

Developers get a real terminal on the lane's machine and a live preview of what's being built.

Pull requests that built today's version: #345 #408. Drawn on: P21, P22.

**Ways in:** Developer view › a lane › Terminal or Preview tab; ⌃` for the terminal

**Done when:** You ran what you needed and saw the result.

**Steps**
1. **Open a terminal.** You see: A tab per terminal, named by what runs in it. Kit's own terminals are marked. You do: Type. ⌘T opens another. Then: —
2. **Kit asks in the terminal.** You see: When Kit's command needs an answer, it becomes an approval card over the terminal, not a prompt you could miss. You do: Answer the card. Then: The command continues.
3. **Preview.** You see: The page running, with a width switch and Open in browser. You do: Click through it. Then: It reloads on save.

**States**

- Empty: “No terminal open.” with New terminal.
- Loading: “Starting the preview…” with a ring, up to 20s.
- Error: “The preview stopped: port 3000 is in use.” with Use another port.
- Offline: The terminal shows “Disconnected. Reconnecting…” and keeps its scrollback.
- No permission: Terminals are owner and developer only.
- Success: Running.

**More states drawn**

- Disconnected: Scrollback kept; it reconnects by itself.
- Preview stopped: Reason and one fix.

**Edge cases**

- Secrets typed in a terminal are never stored in the scrollback sync.
- Closing a terminal with a running command asks once.
- Over 5,000 lines the top is trimmed and says so.

**Keyboard and screen reader:** The terminal is a single focus stop; ⌃⇧` leaves it. Preview is a titled frame.

**Desktop and phone:** Desktop only.

## Sessions, kept folders and other Macs (`#sessions`)

Work continues where it was left: on this Mac tomorrow, or on another Mac today.

Pull requests that built today's version: #412 #423 #439. Drawn on: P22, C25.

**Ways in:** Developer view › Sessions; A lane's ⋯ menu; The Machines page

**Done when:** The session is running where you want it.

**Steps**
1. **See sessions.** You see: Each with its lane, machine, agent and state. You do: Click to open; ⋯ for more. Then: —
2. **Open on another Mac.** You see: The menu lists your other machines. You do: Pick one. Then: The session's branch is pushed and opened there; this Mac's copy becomes “kept”. Words: เปิดบน Mac mini / Open on Mac mini
3. **Agent sign-ins.** You see: If the agent on that Mac isn't signed in, a card says so with one button. You do: Sign in on that Mac. Then: — Words: Kit ยังไม่ได้เข้าสู่ระบบบน Mac mini

**States**

- Empty: “No sessions. Start one from a lane.”
- Loading: “Moving to Mac mini…” with the steps: push, open, start.
- Error: “Couldn't move: Mac mini is offline. Still running here.”
- Offline: This Mac's sessions keep running locally.
- No permission: Owner and developers only.
- Partial: Moved, but uncommitted files stayed here: says which, with Bring them too.
- Success: Running on the chosen machine.

**More states drawn**

- Moving: Three steps, in words.
- Couldn't move: And where it still is.
- Kept folders: A list with sizes and Delete….

**Edge cases**

- Ending a session with uncommitted work asks, naming the files.
- Kept folders are never deleted automatically.
- Agent sign-ins live on each machine; the app shows only signed in or not.

**Keyboard and screen reader:** Session rows read lane, machine, state. The menu is a standard menu.

**Desktop and phone:** Phone: read-only list.
