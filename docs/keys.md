# Keyboard shortcuts

Settings > General > Keyboard changes the app's shortcuts on this Mac. The key sheet opens with Command+/ on macOS,
Control+/ elsewhere, and lists settable and fixed keys. Each action's tooltip reads the current binding from
`apps/desktop/src/app/keys.ts` through `keyHints.ts`, so removing a key removes its hint too (item 167d).

## The lane pane and terminal panel (167f)

| Action | macOS default | Other systems | Where it acts |
| --- | --- | --- | --- |
| Show or hide the lane pane | Command+L | Control+L | An open lane's chat |
| Show Diff | Command+Option+D | Control+Alt+D | An open lane's chat |
| Show Preview | Command+Option+P | Control+Alt+P | An open lane's chat |
| Show Tests | Command+Option+T | Control+Alt+T | An open lane's chat |
| Split the terminal panel right | Command+D | Control+Shift+D | The bottom terminal panel |
| Split the terminal panel down | Command+Shift+D | Alt+Shift+D | The bottom terminal panel |

All six are settable. Picking a pane view shows a hidden pane and keeps that chip for that lane. Showing Preview only
shows its controls; starting the preview still needs Start. Pane keys leave inputs, text editing, terminal programs, the
code pane, menus and dialogs alone. The panel's split keys act in its shell or its chrome, leaving its find field alone.
The panel never falls back to an old split binding after the person changes or removes it. The separate session split
view retains its existing fixed keys, listed separately in the sheet.

Return (Enter elsewhere) inside an ended shell starts another login shell in its folder. It does nothing in an ended
agent's terminal or a paused agent's history. Resume and Restart remain buttons. A running shell receives its Return as
usual, and typing `exit` or Control+D still closes its pane as before. Repeated keydown, composition and modified Return
do not retry a shell. These fixed keys are listed in the key sheet, including the shell-only Return rule.

The lane pane's focused edge takes Left and Right to resize (Shift moves four steps), and Return resets its automatic
width. A double click resets it too. Under 820px of lane room the pane goes under the chat and its vertical edge is hidden.
