# Keyboard shortcuts

Settings > Shortcuts changes the app's shortcuts on this Mac (item 99; the list was in General > Keyboard before it). The key
sheet opens with Command+/ on macOS, Control+/ elsewhere, and lists settable and fixed keys. Each action's tooltip reads the
current binding from `apps/desktop/src/app/keys.ts` through `keyHints.ts`, so removing a key removes its hint too (item 167d).

## Settings > Shortcuts (item 99)

One page lists every shortcut by group (Go to, Chat, Panels, Terminals, Help). It sets keys on this Mac only, and sends nothing.

- **Change** waits for the new keys (Esc cancels) and replaces the action's keys with them; no shortcut acts on what is pressed
  meanwhile. **Add a key** puts one more beside them (an action has up to four), the mark by a key removes just that one (down to
  **None**, which **Set a key** fills), and **Reset** brings the defaults back; **Reset all shortcuts** brings back every one.
- A key macOS or text editing keeps (Command+Q, Command+C and the like) is refused with why, and so is a key another action has,
  which is named. For a key another action has, **Use it here instead** moves it: the other action loses that one key and the page
  says so. A key that is one of the team's nine or the scripts' nine cannot be taken from them.
- **Reset** on one action is refused, with the action that has the key now, when one of its defaults was given to another action
  since; give it up there first.
- The team's **Command+1 to Command+9** and the saved terminal scripts' **Control+1 to Control+9** are one row each: the person
  sets the modifiers (press Option and any number) and the numbers stay. Off macOS both begin as Ctrl and the digits, and a saved
  script that exists wins over the member with its number. The script buttons' and the palette's script rows show the key set.
- **Stop** is Esc to begin with and can have other keys beside it; Esc cannot be recorded again once removed (Esc cancels Change),
  and **Reset** brings it back. An open menu, field or dialog still takes Esc first. While a turn waits on an ask, a bare Esc does not stop it: focus moves to the ask (the newest if several), to a coding agent's first button, which is Not now, or to the card itself on an ask of Manut or a team member, whose first button is the act (item 380b), so an Enter after it sends nothing; the page says "<name> is waiting for your answer"; the Stop button, and a key you gave Stop, still end it (item 357).
- The two terminal splits are one pair for the bottom panel's terminals and a session's split panes. A split key cannot be given
  one of the fixed pane keys (close, move between, step, move, zoom, even out). The terminal's text keys (font size, line and
  word editing, copy link) are not checked: a split key given one of them takes it inside a terminal.
- A Ctrl+Alt key on a letter, a digit or punctuation does not act on AltGr, which some layouts report as Ctrl and Alt together, so a
  character typed with it is the field's; Ctrl+Alt with an arrow, an F key, Enter or Esc still acts. The lane switcher's chord
  with Shift added also opens it (Shift goes back), so no other action can be given that chord.
- Fixed, each listed with its reason (a Fixed tag): an approval card's 1, 2 and 3, so that nothing is allowed by a key the person
  did not mean; Command+W on a Mac, which is the menu's Close Window; and the terminal's own pane and text keys.
- On an approval card that has the focus, 1 is Not now and 2 is the main answer, as far as the card offers them and wherever the buttons
  stand; the card that asks to read photos has buttons and no number keys. A coding agent's card prints its keys, which follow its order.
  An ask of Manut or a team member draws the act first and does not print them (item 380b): there 2 only opens a long message while part of
  it is out of sight, a key held down is one press, and the keys in the card's open menu are the menu's own.

## The lane switcher (167c)

Option+Command+L on macOS opens the lane switcher on the next lane. Other systems have **no default key** (an empty
list). Keep the modifiers held when opening with a key:
press L again to move, Shift+L to go back, then release a required modifier to open the selected lane. Esc cancels;
arrows move too, Return or a click opens, and losing window focus cancels. The list is Needs you, not opened yet,
Working, then Recent, newest first within each group. Opening only navigates, leaving every ask unanswered.

Settings > Shortcuts can assign, change or remove `lane-switcher`; the key sheet lists it under Go to. Both
show **None** when it has no key. The palette's **Switch lanes** command opens it without a held modifier: arrows move,
Enter or a click opens, and Esc cancels. Releasing a palette key does not open a lane.

The first release is Mac only (the owner, 25 Nov); a safe Windows and Linux chord waits for their pass. Win+L locks
Windows, Ctrl+Alt conflicts with AltGr and desktop locks, and a required Shift interferes with Shift-for-back. Tab is
not an accepted chord key in `keys.ts`. Fields, terminals, dialogs, menus and code editors keep their keys. The switcher
does nothing with no lanes.
If the chosen chord already requires Shift, it cycles forward as written; use Up to go back.

## The lane pane and terminal panel (167f)

| Action | macOS default | Other systems | Where it acts |
| --- | --- | --- | --- |
| Show or hide the lane pane | Command+L | Control+L | An open lane's chat |
| Show Diff | Command+Option+D | Control+Alt+D | An open lane's chat |
| Show Preview | Command+Option+P | Control+Alt+P | An open lane's chat |
| Show Tests | Command+Option+T | Control+Alt+T | An open lane's chat |
| Split the terminal right | Command+D | Control+Shift+D | The bottom terminal panel, and a session's split panes |
| Split the terminal down | Command+Shift+D | Alt+Shift+D | The bottom terminal panel, and a session's split panes |

All six are settable. Picking a pane view shows a hidden pane and keeps that chip for that lane. Showing Preview only
shows its controls; starting the preview still needs Start. Pane keys leave inputs, text editing, terminal programs, the
code pane, menus and dialogs alone. The panel's split keys act in its shell or its chrome, leaving its find field alone.
The panel never falls back to an old split binding after the person changes or removes it. Since item 99 the same two split
keys apply to a session's split panes, which they did not before; the session split's other pane keys stay fixed, listed
separately in the sheet, and a split key cannot be given one of them.

Return (Enter elsewhere) inside an ended shell starts another login shell in its folder. It does nothing in an ended
agent's terminal or a paused agent's history. Resume and Restart remain buttons. A running shell receives its Return as
usual, and typing `exit` or Control+D still closes its pane as before. Repeated keydown, composition and modified Return
do not retry a shell. These fixed keys are listed in the key sheet, including the shell-only Return rule.

The lane pane's focused edge takes Left and Right to resize (Shift moves four steps), and Return resets its automatic
width. A double click resets it too. Under 820px of lane room the pane goes under the chat and its vertical edge is hidden.
