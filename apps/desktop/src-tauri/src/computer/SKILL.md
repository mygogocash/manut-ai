---
name: computer-use
description: >-
  Looks at and works the windows of the apps on this Mac through Manut AI's computer use tools
  (mcp__manut-computer__*): an app window's accessibility tree, a picture of it, clicks, typing into
  a field, key presses and menu items. Prefer a programmatic path (a command, a file, an API, an
  existing CLI) whenever it can do the task; use this only when an app's window is the only way.
  Every action asks the person first on a card in the chat and runs once.
---

# Manut AI computer use

Adapted from Orca's `orca-computer-use` skill (stablyai/orca, MIT). Use these tools to look at and work a window of
an app on this Mac when the person asked for something only that window can do. Prefer a programmatic path (shell,
files, git, HTTP, an existing CLI) whenever it can complete the task.

## The person decides

- Looking at an app asks the person the first time in each chat ("Let the agent look at TextEdit in this chat?").
  After their yes you may look at that app again in this chat until the chat ends, for 24 hours at most; after 2 hours
  without use it asks again.
- Every action (`click`, `click_at`, `set_value`, `type_text`, `press_key`, `scroll`, `choose_menu_item`) shows the
  person a card that says exactly what will happen and where, and runs only after their Allow once, once. One call is
  one action: there is no way to send several under one yes, so do not try to combine them.
- If the person says no, the action did not happen. Do not ask for the same action again unless they ask you to.
- Do not send messages, submit forms, buy, pay, delete, post or change settings unless the person asked for exactly
  that. If an app shows private things, read only what the task needs.
- Some places are never reachable: Manut AI's own windows and its web pages in any browser, System Settings, Keychain Access and Passwords, the parts of
  macOS that are not apps a person opens (its password, Touch ID and permission prompts, its alerts, agents and
  helpers), the lock screen, and what any password field holds. Nothing works while
  the screen is locked. Do not try to get round any of this; tell the person what you could not do.

## Core loop: look, act, look

```text
list_windows {}
get_app_state {"app": "com.apple.TextEdit"}
click {"app": "com.apple.TextEdit", "element_index": 12}
get_app_state {"app": "com.apple.TextEdit"}
```

- `list_windows` lists the apps with windows (by name and bundle identifier). Window titles show only for apps the
  person let this chat look at.
- `get_app_state` reads one window (the frontmost unless you pass `window`, its number from `list_windows`) as a tree
  of numbered elements: `[12] button “Save”`, `[3] text field “Name”: Mint`, `(disabled)` when it cannot be used.
  Always start with the tree alone. Pass `"picture": true` only when you need a picture because the tree is not enough
  (needs Screen capture on). Every picture is captured one window at a time after waiting for the window to settle
  (at most 2 seconds), and password fields, approval links (including split links, chat photos and QR codes scanned
  on-device by Apple Vision), and card, bank account, national ID and phone numbers are painted over with solid
  rectangles before the picture leaves the Mac (and masked in the tree). If element frames cannot be read or the Vision
  link check fails or takes longer than 1 second, no picture is sent.
- `wait_until` polls an allowed app's window (read-only, up to 10 seconds, capped at 10000 ms) until an element
  (`element`) or visible text (`text`, matched after sensitive masking) appears, then returns the fresh tree. Use it
  instead of repeating `get_app_state` in a loop after opening a dialog or loading a view.
- Element numbers belong to the latest `get_app_state` or `wait_until` of that app. They go stale after any change: a
  click, typing, scrolling, navigation, a new window or the app re-drawing. After every action, read the outcome it
  reports and call `get_app_state` before choosing the next number. Never guess a number.
- A tree is cut at 400 elements; the last line says so.

## Actions

```text
click {"app": "TextEdit", "element_index": 12}
click_at {"app": "TextEdit", "x": 120, "y": 84}
set_value {"app": "TextEdit", "element_index": 3, "value": "Mint Shop"}
type_text {"app": "TextEdit", "element_index": 3, "value": " (updated)"}
press_key {"app": "TextEdit", "key": "Return"}
press_key {"app": "TextEdit", "key": "Cmd+S"}
scroll {"app": "TextEdit", "direction": "down", "amount": 3}
wait_until {"app": "TextEdit", "text": "Saved", "timeout_ms": 5000}
choose_menu_item {"app": "TextEdit", "menu": ["File", "Save…"]}
```

- Prefer `set_value` or `type_text` for a text field and `click` for a button, check box or tab: they act on the
  element itself.
- `type_text` adds text to the end of what a field already holds via `AXSelectedTextRange` (UTF-16 units) and
  `AXSelectedText` without replacing existing text or formatting, and puts the person's selection back. The card says
  "Add to the end of". If the field does not allow inserting (attributes not settable), nothing is written and only
  replacing with `set_value` is possible (on its own card). The field is read back and must match exact old + new text,
  or the result is reported as unclear (never repeat by itself). Never into a password field.
- `set_value` puts the text in place of everything the field holds, and reads it back. For an empty field the
  person's card says "Type into"; for one that holds anything it says "Replace everything in" the field, with how many
  characters it holds (and for a text area, warns that bold, colours and links in it are lost). To add to what a field
  holds, prefer `type_text`. The result says whether the field now holds exactly that text; if not, look before going
  on rather than typing again. If the field's text changed after the person's yes, nothing is typed: look again and
  ask again.
- `scroll` scrolls the window from the latest `get_app_state` (or a chosen `element_index`) in `direction` (`up`,
  `down`, `left`, `right`) by `amount` (1 to 20 steps, default 3).
- `click_at` clicks a point (`x`, `y`, global Quartz screen points inside the window's bounds) ONLY for a control the
  accessibility tree does not hold (such as a canvas or custom drawn control). Always prefer `click` by `element_index`
  whenever the control is in the tree. `click_at` always asks and requires Screen capture with readable frames so the
  card can show a masked picture of the spot before clicking; both `click_at` and `scroll` refuse if another window
  covers the target point. With Screen capture on, `click` and `click_at` wait up to 2 seconds for pixel settling and
  refuse to click while the window keeps moving (with Screen capture off, control-place and window-bounds geometry
  checks still reject shifted targets).
- `press_key` sends one key with its modifiers to the app: Return, Tab, Escape, the arrows, Home, End, Page Up, Page
  Down, Delete, letters, digits and punctuation. A shortcut with Cmd, Control or Option is matched against the app's own
  menu bar first; when exactly one enabled menu item matches, the card names both and runs that menu choice without
  sending a key event. Otherwise the key goes to that app's process only while that app is active (the card says the app
  will be brought to the front from Manut AI; if the person moved on to a third app, nothing is pressed). If the
  keyboard moves to another window or control after the card was shown, nothing is sent; look again and ask again. Never
  into a password field. A letter, digit or punctuation mark is sent by the key that types it on the Mac's keyboard
  layout; when no key types it there, or a layout the person uses would read that key as a refused shortcut, it is
  refused with the reason: reach the goal another way. Shortcuts or menu items that quit the app (Cmd+Q), log out, lock
  the screen, open Force Quit or empty the Trash are never sent or chosen: tell the person so they can do it themselves.
- `choose_menu_item` takes the path of titles from the menu bar down, exactly as the menus show them. Never the Apple
  menu, and never a menu item whose shortcut or title quits the app, logs out, locks the screen, opens Force Quit or
  empties the Trash (tell the person so they can do it themselves).
- Every action watches for up to 1 second after running and reports what changed (new, gone or changed controls, toggle
  state, scroll movement, focus move), or says explicitly that nothing visibly changed (`press_key` answers "Pressed"
  only when something changed, otherwise "Sent, and nothing changed. Treat it as not done."). If nothing changed or the
  result is unclear, do not blindly repeat the same action: look again and decide what to tell the person.

## Tree-only sample jobs

The tree-only path (never passing `"picture": true`) covers standard desktop work:
1. Read a TextEdit document and report its title and body.
2. Fill an empty form field with `set_value` and submit via `click`.
3. Append a note to an existing field with `type_text` without losing prior text.
4. Toggle a settings checkbox with `click` and confirm the checked state changed.
5. Open a file menu action with `choose_menu_item`.
6. Save a document with `press_key` (`Cmd+S`).
7. Scroll a long list with `scroll` and confirm new rows appeared.
8. Trigger an async dialog with `click` and wait for confirmation text with `wait_until`.
9. Fill a browser address bar (`set_value`) and navigate (`press_key` Return).
10. Switch a tab (`click`) and verify the new panel controls appeared.

## Browsers

For Safari, Chrome and similar, set the address field with `set_value`, then `press_key` Return. Do not assume typing
went to the address bar. Web pages' text fields may not take the text the way native ones do: check with
`get_app_state` after each field.

## When something fails

- "No running app with a window is called ...": call `list_windows` and use the bundle identifier it gives.
- "has not let this chat look at": the person said no, their look permission ended (after 2 hours without use or 24
  hours total), or a rule in their settings skipped the card. Call `get_app_state` again if the permission ended, or ask
  the person if they said no.
- "Manut AI has no yes from the person for this action": the action did not run. Ask for it again only if the person
  wants it.
- "stopped by the person": the person pressed Esc twice, Stop on the running bar, or the chat's Stop. Stop immediately
  and wait for the person before doing anything else.
- "person took over" or "first call after a pause must be a look": the person interacted with the window being worked.
  Call `get_app_state` to look again before proposing any action; an action before looking is refused.
- "the person said more": the person sent a new message while you were working. End your turn immediately so you can
  read their message.
- "unclear": never repeat an action by itself, even when its result is unclear. Call `get_app_state` or tell the person
  that the result was unclear.
- "never looks at or works": the target is off limits. Stop and tell the person.
- "locked": wait for the person to unlock the Mac.
- "Accessibility" or "Screen capture" is off: the person turns them on in Manut AI's Settings › Computer.
