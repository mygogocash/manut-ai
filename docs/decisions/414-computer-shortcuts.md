# Item 414: Computer use menu-matched shortcuts, active-app key delivery, and unified menu refusals

## Context

Computer use sends shortcuts (`press_key`) and menu actions (`choose_menu_item`) to desktop apps on macOS through one
gate (`computer/room.rs`). Sending a shortcut to an app's menu bar directly avoids keyboard-layout differences and
background-app shortcut handling, while key events that do not match a unique enabled menu item must only ever be posted
to the target app's own process while that app is active, and blocked destructive actions (quit, log out, lock screen,
force quit, empty Trash) must be refused uniformly whether requested as a key or as a menu item.

## Decisions

1. **Menu-bar lookup before key events (`Desk::menu_shortcuts`, `keys::from_ax_menu_shortcut`, `Room::ask_inner`).**
   - Before any shortcut-to-menu conversion, `room.rs` reads the focused window and control and refuses own-page or
     password-field focus immediately with no card.
   - When `press_key` names a chord with Cmd, Control, or Option, `room.rs` queries `Desk::menu_shortcuts(pid)` (which
     reads `AXMenuBar` leaf items — including the Apple menu — via `AXTitle`, `AXEnabled`, `AXMenuItemCmdChar`,
     `AXMenuItemCmdVirtualKey`, and `AXMenuItemCmdModifiers`, respecting `kAXMenuItemModifierNoCommand = 1 << 3`, and
     distinguishes genuinely absent `AXMenuBar` from AX read errors by reporting unreadable apps, menu bars, or
     submenus as truncated).
   - If ANY enabled menu item matching the chord is in the Apple menu or matches `blocked_menu_name`, `room.rs` refuses
     immediately with no card (even when there are multiple matches or a truncated walk; it never falls back to a raw key).
   - If the menu walk is truncated or unreadable (hitting the 500-item cap, `MENU_DEPTH`, or an AX read error), modified
     shortcuts fail closed at both ask and run time so a blocked menu item can never receive a raw chord.
   - Otherwise, when the menu walk is untruncated (`!truncated`) and finds exactly one enabled matching item whose path
     is valid and unique in the menu bar, the ask converts into `Target::Menu` with `expected_chord: Some(chord)` and
     `aim: Some(Aim::of(&focus))`, shows the menu path, shortcut, window, and control on the card (`Choose File › Save…
     (Cmd+S) in TextEdit?`), inherits the menu item's refusals and risk class, re-checks app, terminal refusal,
     frontmost app (target app or Manut AI), password focus, bound `Aim`, shortcut match, and menu safety immediately
     before `begin_mutation`, and runs `Desk::menu` with zero key events posted. Explicit `choose_menu_item` applies the
     same terminal, password-field, and focused-window `Aim` checks at ask and right before `begin_mutation`.
   - Zero matches, two or more enabled matches, a duplicate title path, or keys without Cmd/Control/Option stay on
     `Target::Key` (which also re-checks menu-derived refusals and truncation at run time).

2. **Active-app key delivery and terminal refusal (`Desk::activate`, `REFUSED_KEY_TERMINALS`, `ensure_target_active_for_key_on`, `Mac::key`).**
   - Terminal emulators (`REFUSED_KEY_TERMINALS`: Terminal, iTerm2, Warp, Alacritty, Kitty, Ghostty, WezTerm, Hyper,
     Tabby) refuse `press_key`, `choose_menu_item`, `set_value`, and `type_text` fail-closed at ask time and run time
     (and `Mac::key` at the event boundary); Manut AI uses its own gated terminal tool instead. This list covers those
     listed standalone terminal emulators and may not cover every third-party or IDE-embedded terminal.
   - `Target::Key` cards disclose `{app} will be brought to the front.` (`bringsFront: true`).
   - At run time, `room.rs` brings `pid` forward only when Manut AI itself is currently frontmost (`front == own_pid`).
     If the person has moved on to a third app (or does so during the 500 ms wait), nothing is activated and no key is
     pressed.
   - Both before activation, after activation, and again immediately before `begin_mutation()` (after pre-action
     observation), `room.rs` re-checks the run number, app and terminal refusal lists, menu-derived refusals and
     truncation, keyboard layout, focused window and control, `Aim`, own-window and password rules, Accessibility, screen
     lock, and `front == pid`.
   - `Mac::key` posts strictly via `CGEventPostToPid` (never `CGEventPost`) with defense-in-depth checks for
     `self.front() == Some(pid)`, terminal bundle refusal, and fail-closed focus/password-field verification.
   - `MutationGate::begin_self_activate(pid)` marks Manut's own activation window on `Control` so C4 take-over ignores
     Manut's own activation / AppKit modifier-flag transition for `pid` while keeping genuine user keys, clicks, scrolls,
     and Esc-Esc Stop active.

3. **One-second post-action observation and explicit key replies (`outcome::evaluate_outcome`, `poll_outcome_after_action_on`).**
   - After any mutating action, `room.rs` polls for a tree, focus, toggle, readback, scroll, or pixel change for up to
     1 second (stopping immediately once a change appears or Stop/TakeOver fires).
   - `press_key` replies starting with `"Pressed"` only when a change was observed; otherwise it replies
     `"Sent, and nothing changed. Treat it as not done."` (or reports that observation was unavailable when the chat has
     not been allowed to look at the app).

4. **Unified refusal of blocked effects (`keys::blocked_menu_name`, `blocked_menu_item_on`).**
   - Menu items are refused before any card and again at run time whenever either (a) the item's own AX shortcut is in
     `BLOCKED` (`Cmd+Q`, `Cmd+Shift+Q`, `Cmd+Ctrl+Q`, `Cmd+Option+Esc`, `Cmd+Shift+Delete`), or (b) the item's title
     means quit, log out, lock the screen, force quit, or empty the Trash in any of the five languages (`en`, `th`, `ja`,
     `ko`, `zh`).
   - Name-based refusal exempts items inside the top-level `Window` menu (in all five languages) so open document titles
     such as `"Quit plan"` can still be selected, while shortcut-based refusal still applies everywhere.
   - Refusals state that the person can do it themselves; `"Reach the goal another way"` remains only for keyboard
     layout refusals in `keys.rs` and `SKILL.md`.

5. **Plain step labels and clearer card timing (`StepRow.tsx`, `i18n/*/act.ts`, `room.rs`).**
   - All ten `mcp__manut-computer__*` tools map to localized plain verbs in `StepRow.tsx` (remaining a leaf acyclic
     module).
   - Stale-card refusals in `room.rs` say `"after this card was shown"` / `"when this card was shown"` rather than
     `"since the person said yes"`.

## Undo

| Change | File(s) | How to undo |
| --- | --- | --- |
| AX menu shortcut parser & 5-language menu blocklist | `apps/desktop/src-tauri/src/computer/keys.rs` | Remove `AX_MOD_*`, `from_ax_menu_shortcut`, `blocked_menu_name`, and their tests. |
| Self-activation C4 exemption | `apps/desktop/src-tauri/src/computer/stop.rs`, `hub.rs` | Remove `self_activating`, `SelfActivateGuard`, `begin_self_activate`, `is_self_activating`, `InputArbiter::note_flags`, and the ignore check in `Hub::on_user_event`. |
| Structured `Outcome { changed, summary }` | `apps/desktop/src-tauri/src/computer/outcome.rs` | Restore `summarize_outcome` as the sole entry point and remove `Observation::window_closed`, unfocus reporting, and `is_caret_rect` pixel filtering. |
| Menu shortcut conversion, active-app activation, terminal key refusal, 1s watch, unified refusals, wording | `apps/desktop/src-tauri/src/computer/room.rs`, `mac.rs`, `stand.rs`, `c6_tests.rs`, `SKILL.md`, `apps/desktop/src-tauri/tests/fixtures/computer_fixture.swift` | Remove `MenuShortcut`, `REFUSED_KEY_TERMINALS`, `is_key_refused_terminal`, `Desk::menu_shortcuts`, `Desk::menu_item_shortcut`, `Desk::activate`, `brings_front`, `expected_chord`, `ensure_target_active_for_key_on`, `observe_after_window_on`, `observe_window_on_within`, `poll_outcome_after_action_on`, `blocked_menu_item_on`, the `--shortcut-proof` fixture mode, and the item 414 tests in `c6_tests.rs`; restore prior `KEY`/`MENU` handling. |
| Card fields, localized strings, plain step verbs | `apps/desktop/src/lib/protocol.ts`, `computerAsk.ts`, `computerCard.ts`, `computerCard.test.ts`, `computer.test.ts`, `StepRow.tsx`, `i18n/*/{computer,act}.ts`, `StepRow.test.tsx` | Remove `bringsFront`, `computer.ask.{menuShortcut,bringsFront}`, and `act.computer.*` mappings and update `computerCard.test.ts`, `computer.test.ts`, and `StepRow.test.tsx`. |
