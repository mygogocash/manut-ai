# The second window: checks on a Mac before it is turned on (item 163n)

Item 163 put a lane or a terminal in a second window. Everything in it was built and tested with the shell stood in, in a browser
(`docs/second-window.md`), and none of what follows has been seen in a built app. These are the checks only a person on a Mac can make,
for the owner or the lead, in one sitting of about an hour. Each case says what to do and what must be seen. Every case here is **to
verify**: nothing below was run by item 163n, which opened no window and made no build.

Until these pass, the switch stays off, and while it is off nothing a person sees has changed: no menu entry, button, palette row or key
opens the window, and the key's row is not listed. Write the result beside each case (pass, fail, or what was seen) and give the list
back to the lead; a fail keeps the switch off for everyone.

## Before you start

1. Build the app twice from the branch that holds 163n: a development build (`pnpm --filter @manut/desktop tauri dev`) and a release
   build (the `release-desktop` skill). Run the cases in the development build, and the ones marked **release** in both.
2. Open Settings › Under the hood › Developer and turn on **Lanes and terminals in their own window**.
3. In Settings › General › Keyboard, set a key for **Open in its own window** (it has none by default), for example ⌥⌘O.
4. Have ready: a Kit lane with a few messages and a half-typed draft in its box; a TERMINALS terminal running something that prints
   (`top`, or `while true; do date; sleep 1; done`); a shell in the bottom panel; Activity Monitor open; and, for 5.8, a program
   connected through Other programs (such as a Claude Code in a terminal) with a chat on its list.

## 1. Opening

| # | Do | What must be seen | Result |
| --- | --- | --- | --- |
| 1.1 | In the lane's header, press **Open in its own window** (the box with an arrow). | A new window titled with the lane's title, centered, a little smaller than main, with the conversation, the box holding the draft, and the pane. The new window has the keyboard: typing goes into its box at once. Main shows "This lane is open in its own window" with **Show its window** and **Bring this lane back to this window**. Nothing was stopped. | |
| 1.2 | Return it (1 of section 2), then open it from its **More** menu, then from the palette (⌘K, "own window"), then with the key you set. | The same as 1.1 each time. | |
| 1.3 | With the lane open, ask to open it again (any entry). | Its window comes forward. Nothing moves, nothing is sent. | |
| 1.4 | With the lane open, open another lane. | The first lane comes back to main with its draft, then the second opens in the window. One window only. | |
| 1.5 | Right-click the TERMINALS terminal and choose **Open in its own window**; then the bottom panel's shell the same way. | The terminal's screen is in the window, cell for cell, and the program goes on printing there. Typing in the window reaches the program once. In main the panel's slot shows a placeholder; a TERMINALS terminal stays drawn in main, its keys refused. The program is never restarted. | |
| 1.6 | In the window's terminal, print a picture (`imgcat` in iTerm2's tools, or any inline image), or select text in main's copy first and try 1.5 again. | It cannot move, or it comes back: main's note says why in words ("It is showing a picture..."), and the terminal stays running. | |

## 2. Coming back, and Close Window

| # | Do | What must be seen | Result |
| --- | --- | --- | --- |
| 2.1 | Press the window's **Return to the main window**; again with main's placeholder button, the lane's More menu and the palette's row. | The window closes, main comes forward with the lane's chat, its box and its draft as typed in the window (all but at most the last 1.5 s of typing). | |
| 2.2 | Type in a file in the window's pane (Files) and Return before saving. | Main's pane opens on Files with the words unsaved in the editor. Nothing was saved or lost. | |
| 2.3 | Press ⌘W in the window. | The same as Return. Nothing ends. | |
| 2.4 | Close the window with its red button. | The lane or terminal comes back; main does not come forward by itself. | |
| 2.5 | Hold ⌘W down in the window until it closes, and keep holding a moment. | At most one thing closes in main after the window is gone (163l and 163p; how a held key's repeats reach main after its window closed is what this sees). | |
| 2.6 | Press ⌘W in main while the window is open. | Only main's own thing closes (a pane, a terminal, or main hides). The window is untouched. | |
| 2.7 | A pane that comes back by itself, which the tests cannot stage with a real picture and a person typing. Put a second shell in the bottom panel (a split or another tab) and open the first in the window (1.5). In the window's shell run `sleep 8; imgcat picture.png` (or any inline picture, as in 1.6), and at once click main's chat box and type a long sentence until well after the picture prints. Again with the second shell's find bar open in main (⌘F in that shell) and a search being typed. Again with nothing focused in main (click an empty part of the page first). | The shell comes back to main by itself, with its note ("It is showing a picture..."). Typing goes on where it was: the whole sentence is in the chat box and nothing of it reaches the shell, and the search goes on in the find bar. With nothing focused in main, the shell that came back takes the keyboard. | |

## 3. Focus and the Window menu

| # | Do | What must be seen | Result |
| --- | --- | --- | --- |
| 3.1 | ⌘Tab to another app and back; click between the two windows. | The window you left has the keyboard when you come back; ⌘W acts in the window that has it. | |
| 3.2 | Open the Window menu. | Both windows are listed, main as "Manut AI" and the second by the lane's title (a terminal's window as "Manut AI"); choosing one brings it forward. | |
| 3.3 | Open a native dialog from main (Settings › a folder picker) and press ⌘W. | Nothing closes in either window. | |
| 3.4 | Click a lane's row, Needs you's Look first, a notification, or a terminal link for what is in the window. | The window comes forward, main does not move. | |
| 3.5 | Let the lane ring or finish a turn while you look at it in the window; then while you are in main. | No notification while you are in the window; one while you are in main. | |

## 4. VoiceOver, input methods and Reduce Motion

| # | Do | What must be seen (heard) | Result |
| --- | --- | --- | --- |
| 4.1 | Turn on VoiceOver (⌘F5) and move through the window with VO keys. | The window's title, then the lane's title as a heading; "Conversation, list"; an ask's "Your answer" group with **Deny** and **Allow once**; the box as "Message to this lane's agent"; **Send**, **Stop**, **Return to the main window**. A note under the box ("Not sent...") is spoken when it appears and the VO cursor does not move. | |
| 4.2 | With VoiceOver on, in main: the header button, the placeholder, and a terminal's refusal note. | "Open in its own window, button"; the placeholder's two sentences and two buttons; the refusal note spoken once, without moving the VO cursor. | |
| 4.3 | In the window's box, type with Japanese (Romaji) "nihongo", choose a candidate with Return, then press Return again. Repeat with Korean 2-Set and with a Thai keyboard. | The Return that chooses the candidate sends nothing; the next Return sends the words once. Thai types straight in. | |
| 4.4 | In a terminal shown in the window, type with the same input methods. | The program receives the committed words once, and nothing while composing. | |
| 4.5 | Turn on System Settings › Accessibility › Display › Reduce motion; open and return a lane, scroll its conversation, open its pane. | Nothing animates inside the window (it has no animations either way). In main, the notes appear without their arriving motion. The window's own opening is macOS's. | |
| 4.6 | Move the window to another display with a different scale. | Text stays sharp; a terminal refits to the window. | |

## 5. Main hidden, quitting, reloading, crashing

| # | Do | What must be seen | Result |
| --- | --- | --- | --- |
| 5.1 | With the window open and main's close set to Keep running, close main. | Main hides to the tray; the window stays usable: type, send, answer an ask. Closing the window then gives its lane back to the hidden main, which stays hidden; the tray's Open shows main with the lane. | |
| 5.2 | With main hidden (5.1), in the window's terminal run `yes \| head -n 3000000`, then `base64 -i /dev/urandom \| head -c 50000000`. | Activity Monitor: Manut AI's memory and its Web Content processes stay flat while it prints, and the window keeps up or catches up within seconds. The window never says it is waiting for the main window. (This is how often a hidden main's timers run: the tests stood in a one-second beat.) | |
| 5.3 | Turn on Run as a machine (Settings › Sharing and access), open a lane in the window, close main with its red button, and press ⌘W in the window. Run it again with the window's **Return to the main window** in place of ⌘W. Turn Run as a machine off after the case, which removes its login item. | Main hides, its Dock icon goes, and no Manut AI menu bar is shown: the app runs in the background, as Run as a machine does with no window. The tray's menu starts with "Manut AI is running as a machine". The window stays shown and usable: a click gives it the keyboard, typing reaches its box, a message sends. ⌘W in it gives the lane back as in 2.3 though no menu bar is shown (the menu's keys still answer), and main stays hidden. The tray's Open then shows main with the lane, and the Dock icon and the menu bar come back. | |
| 5.4 | **Release.** With the window open, quit with ⌘Q, with the tray's Quit, and (with main's close set to Quit) with main's red button. Then turn on Settings › Terminal › **Keep terminals running**, set **When I quit** to **Ask me**, run `top` in a TERMINALS terminal, open a lane in the window, and quit again with ⌘Q in the window, ⌘Q in main and the tray's Quit, answering **Cancel** first and **Keep running and quit** last. | The whole app ends each time, the second window with it, and no window of it is left. Relaunch: every lane and terminal is in main, and no second window comes back. With a program kept running and Ask me, each quit first brings main forward with "Quit Manut AI?", which names what is still running ("Still running: 1 terminal..."), and the window stays open while it asks. **Cancel** ends nothing and closes neither window. **Keep running and quit** ends the app and both windows, and at the next launch `top` is back in main, still running. Main's red button with close set to Quit asks nothing, since no window is left to ask in, and keeps what runs. | |
| 5.5 | In the development build, reload main (Web Inspector on main, ⌘R) with the window open. | A lane the window has shown (it was given its view) stays open and becomes live again in the same shop and runtime: main starts with the lane in the window and its draft, and typing and a send work there. No blank window is left. | |
| 5.5a | In the development build, open a lane in the window and keep the window open while it has not yet received its first view. The window's page does not exist before Open, so first add a temporary `debugger;` line just before `const result = await bridge.snapshot(` in `src/windows/viewClient.ts` (line 61) and restart the development build; the shell marks the window viewed when the snapshot is read, so a pause after it proves nothing. Close the window from 5.5 first, if it is still open, since Open on a lane already shown only brings that window forward and creates no unviewed one. Then press Open on a lane in main, open Web Inspector on the new window, confirm it is open and paused on the `debugger;` line before that read, and reload main once (Web Inspector on main, ⌘R) while it is paused. Do not reload main before the window is open: a reload that overtakes the window's creation can end its registration before any window exists, and a closed window then proves nothing. | The unviewed window closes on the reload and main starts with the lane in main. A lane that was never given its first view is not carried. Closing the window first would prove nothing, since the shell would have nothing to carry. | |
| 5.5b | In the development build, open a terminal in the window and keep the window open, then reload main. | The terminal's window closes and main starts with the terminal in main. A terminal is never carried, whether or not the window had its first view. | |
| 5.6 | Press Open, and reload main straight away. To force the race, run this in main's console with a lane shown in main: `document.querySelector('[data-testid="session-open-window"]').click(); setTimeout(() => location.reload(), 0)`. Then again with 30, 100 and 300 in place of 0. | Each time, no blank or revoked window is left open, and main can open the window again. If the reload came before the window's snapshot read was served, it closes within a moment and main starts with the lane in main and its draft. If the read was served before the reload (a 100 or 300 ms delay may allow it), the shell has marked the window viewed and carries it: it stays open and recovers as in 5.5, even if its page had not yet received that view. Write down which outcome each delay gave. When a delay carried the window, the lane is away from main and `session-open-window` is hidden, so bring the lane back to main (**Bring this lane back to this window**) after writing the outcome and before the next delay, or the next console line will click `null`. | |
| 5.7 | Make main's page crash. To tell main's Web Content process from the window's, run `const t = Date.now(); while (Date.now() - t < 30000) {}` in main's console: in Activity Monitor, sorted by % CPU, the "Manut AI Web Content" process near 100% is main's. Force Quit it before the 30 s are up. Before the first crash, make sure a window is open that has shown the lane (if 5.6 left the lane in main, press Open and wait until the window shows it). Then crash the window's own page the same way, with the loop run in the window's console; the lane is away from main while it is carried, so do not look for Open in main, and reopen the window only if the main crash closed it. | Main's crash: WebKit loads main again, and a window that had shown the lane stays open and becomes live again in the same shop, as in 5.5 (one that had not shown it closes, as in 5.5a). The window's crash: Tauri loads the window's page again (it reloads a page whose process ended), and the page keeps its registration and shows the lane or terminal as main last gave it; at most the box's last 1.5 s of typing may be missing. Meanwhile main keeps its placeholder, nothing is sent twice, a terminal's program goes on running, and both returns still work. Write it down if the window stays blank; main's **Bring this lane back to this window** must still bring the lane back. | |
| 5.8 | While a program asks something through Other programs (its card is shown in main), reload main. Then force the race from main's console with a new send card: `document.querySelector('[data-testid="tm-card"][data-kind="send"] [data-testid="tm-yes"]').click(); location.reload()` presses **Send there** and reloads at once. Then reload with a card open that asks to let a program in. Last, a snapshot across a reload, which no script can press (its key on in Settings › Computer): in Web Inspector, set a breakpoint on `await invoke("snapshot_listen", { onTaken: channel });` (`src/computer/snapshot.ts`, line 252), reload, bring another app such as TextEdit to the front, press the snapshot's key, and resume. Then the same with the breakpoint on `role = await shellBridge.bootstrap();` (`src/windows/bootstrap.ts`, line 18), which stops the new page before its bootstrap. | A card the reload left open: the program is told at once (it does not wait ten minutes) that Manut AI's window started again before the person's answer came back, so it is not known whether this was done, and to check before trying again. Send pressed as the page went: the same words, never "Nothing was done"; the chat has the message at most once, and a try again comes as a new card. A let-in card: the program is told the window is not ready and nothing was done, and its next call asks to be let in again. The snapshot pressed after the new page's bootstrap opens when the page is up (it is kept for 30 s). The one pressed before the bootstrap is lost: it goes on the channel of the page before, which the shell lets go of only at that bootstrap. This is the known gap in the decisions (the row "After main's page starts again"); pressing the key again opens it. | |

## 6. A switch of shop

| # | Do | What must be seen | Result |
| --- | --- | --- | --- |
| 6.1 | With a lane in the window, switch shop in main. | The lane comes back first, with "The shop or the connection changed, so the lane is back here."; then the shop changes. Nothing the window asked for reaches the other shop. | |
| 6.2 | With a terminal in the window, switch shop. | The terminal's window stays open and working: a terminal is not a shop's. | |
| 6.3 | (If you can make a send that hangs, for example with the agent's process paused.) Send from the window and switch shop at once. | The switch is refused with "Try again in a moment" while the send still runs, for at most 30 seconds; then it goes ahead. | |

## 7. Security, in the built app

| # | Do | What must be seen | Result |
| --- | --- | --- | --- |
| 7.1 | **Release.** Open Web Inspector on the second window (in a release build, if it has none, write so) and read the document's response headers. | The Content-Security-Policy is the same as main's: the release policy in a release build, the development policy in a development build. | |
| 7.2 | In the window's console: `window.open("https://example.com")`, then `location.href = "https://example.com"`. Repeat in main. | Nothing opens and the page stays where it was, in both windows. | |
| 7.3 | In the window's console: `__TAURI_INTERNALS__.invoke("chat_input", {})`, `invoke("plugin:event\|emit", {event: "x"})`, `invoke("plugin:event\|unlisten", {event: "x", eventId: 1})`, then `invoke("windows_bootstrap")`. | The first three are refused ("not allowed"); the last answers the window's own role and target. | |
| 7.4 | Start a preview in the lane and use Design in the window's pane; in the framed page's console (select the frame in Web Inspector), check `window.__TAURI_INTERNALS__`. | The Design picker works in the window; the framed page has no `__TAURI_INTERNALS__` and can call nothing. | |
| 7.5 | Turn the switch off with a lane in the window. | The lane stays until it is returned; after that nothing offers to open the window again. | |

## When it passes

Tell the lead which cases passed, with what you wrote. The lead then asks the owner whether to turn the switch on by default, which is a
change of its own (`windows/secondWindowSetting.ts`), not part of 163n.
