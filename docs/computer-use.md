# Computer use

Item 82, the owner's "also support this feature as well" (25 Nov 2026, with a screenshot of Orca's Computer Use page).
The person's agent can look at and work the windows of any app on this Mac when asked. Settings › Computer shows
whether macOS has given Manut AI Accessibility and screen capture, opens the right pane of System Settings for each and
says when all is ready. Every action that changes something asks first, on the chat's own card, and runs once.

Code: `apps/desktop/src-tauri/src/computer/` (`mod.rs` the page's two commands, `room.rs` every rule, `mac.rs` the Mac,
`mcp.rs` the MCP server, `hub.rs` the socket and the files handed to Claude Code, `tap.rs` the card, `keys.rs` key
presses, `snap.rs` the snapshot key of item 104, `SKILL.md` the skill), `apps/desktop/src/computer/computer.ts`,
`apps/desktop/src/settings/ComputerPage.tsx` and `apps/desktop/src/chat/cards/computerCard.ts`; for the snapshot,
`apps/desktop/src/computer/snapshot.ts`, `SnapshotNotice.tsx` and `apps/desktop/src/settings/SnapshotRows.tsx`.

## What a person sees

- **Settings › Computer.** One line: ready, or what is missing ("Not ready: turn on Accessibility and Screen capture",
  "Almost ready: ... Turn on Screen capture so it can also see pictures of them"), with Re-check. Accessibility and
  Screen capture, each Allowed or Off, one line on what it is for and an Open button for its pane of System Settings ›
  Privacy & Security. What the agent may look at and do, and what never. For a copy not signed with a Developer ID (0.1.1),
  that macOS forgets both permissions after each update. The page reads again when the window comes back to the front.
  In a browser, and on Windows and Linux, it says computer use is on the Mac only for now. A standalone read-only Windows UI Automation crate (`apps/desktop/src-tauri/crates/win-desk`, item 413) exists for window reading and is not connected to the app yet.
- **In a chat** (Buddy's, and Kit's chat through Claude Code), once Accessibility is on: asked to do something in an
  app, the agent lists the apps, and its first look at an app is a card ("Let your agent look at TextEdit in this
  chat?"). After Allow once it may read that app's windows in this chat for up to 2 hours without use and at most 24
  hours since granted (or until the chat ends, whichever comes first), after which it asks again. Each click, typing,
  key press or menu choice
  is a card in the person's language that names the app, the window, the control and the exact text, keys or menu
  item, with No and Allow once only. A click or typing card also says that the control's name is the one the app gives
  it (a web page names its own controls) and, with Screen capture on, shows a small picture of the control as it is at
  the ask.

## What the platform gives

Checked on 25 Nov 2026 on this Mac (macOS 27.2, Apple silicon) against Apple's documentation, the macOS 26 SDK's
headers and the Mac's own files. Nothing was read from another app's window, no permission was asked and no prompt shown.

| What | Fact | Source |
| --- | --- | --- |
| Accessibility, read | `AXIsProcessTrusted()` "Returns whether the current process is a trusted accessibility client"; only `AXIsProcessTrustedWithOptions` with `kAXTrustedCheckOptionPrompt` informs the user | [AXIsProcessTrusted](https://developer.apple.com/documentation/applicationservices/1460720-axisprocesstrusted), `HIServices/AXUIElement.h` |
| Screen capture, read | `CGPreflightScreenCaptureAccess()` "Returns whether the current process already has permission to capture the contents of the screen, without prompting the user"; `CGRequestScreenCaptureAccess` is the one that prompts | [CGPreflightScreenCaptureAccess](https://developer.apple.com/documentation/coregraphics/cgpreflightscreencaptureaccess()), `CoreGraphics/CGWindow.h` |
| The three panes | `x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility`, `?Privacy_ScreenCapture` and, since item 324b, `?Privacy_FilesAndFolders` (the folder-permission page's button; same family of addresses, not checked on a Mac by the helper). Apple publishes no list of these addresses; they are the ones Orca opens | Orca `main.swift` (`openAccessibilitySettings`, `openScreenRecordingSettings`), `src/main/ipc/developer-permissions` |
| The panes' names on this Mac | Privacy & Security lists Accessibility as "Device Control and Data Access" (ja デバイスの制御とデータへのアクセス, ko 기기 제어 및 데이터 접근, zh 设备控制和数据访问) and screen capture as "Screen & System Audio Recording" | `SecurityPrivacyExtension.appex/.../Localizable.loctable` (`ACCESSIBILITY`, `SCREENANDAUDIOCAPTURE`), TCC.framework's `Localizable.loctable` |
| Usage lines | Apple's list of protected-resource `Info.plist` keys has none for Accessibility or screen capture (Orca's helper sets `NSAccessibilityUsageDescription` and `NSScreenCaptureUsageDescription`, which Apple does not document) | [Protected resources](https://developer.apple.com/documentation/bundleresources/protected-resources) |
| Entitlements | The hardened runtime's resource-access entitlements are audio input, camera, location, address book, calendars, photos and Apple Events: none for either | [Hardened Runtime](https://developer.apple.com/documentation/security/hardened-runtime) |
| A grant and the signature | macOS records a grant against the code's designated requirement; an ad hoc signature's is tied to that very build, so each update is asked again; a Developer ID build keeps the grant | [TN3127](https://developer.apple.com/documentation/technotes/tn3127-inside-code-signing-requirements) (as for voice, `docs/voice.md`) |
| Signed or not, read | The requirement `anchor apple generic` holds only for code signed by a certificate Apple issued (Developer ID, App Store) | `SecCodeCheckValidity` through `security-framework` 3.7's `SecCode::for_self` |
| Locked | `CGSessionCopyCurrentDictionary()`; `kCGSSessionOnConsoleKey` false is another session in front; the undocumented `CGSSessionScreenIsLocked` is the lock and sleep (Orca's check). No dictionary counts as locked here | `CoreGraphics/CGSession.h`, Orca `SessionLockProbe.swift` |
| Windows, trees, actions | `AXUIElementCreateApplication`, `AXUIElementCopyAttributeValue` (`AXWindows`, `AXChildren`, `AXRole`, `AXSubrole`, `AXTitle`, `AXDescription`, `AXPlaceholderValue`, `AXValue`, `AXEnabled`, `AXFocusedWindow`, `AXMenuBar`), `AXUIElementPerformAction` (`AXPress`), `AXUIElementSetAttributeValue` (`AXValue`), a password field's role `AXSecureTextField`; `CGEventCreateKeyboardEvent`, `CGEventSetFlags`, `CGEventPostToPid`; key codes from `HIToolbox/Events.h` | the SDK's headers |
| Pictures | ScreenCaptureKit (`SCShareableContent`, `SCContentFilter(desktopIndependentWindow:)`, `SCStreamConfiguration`, `SCScreenshotManager`) declared via `objc2` (`capture.rs`), single window at a time, gated behind `CGPreflightScreenCaptureAccess()`, encoded as PNG by ImageIO | `ScreenCaptureKit`, `capture.rs`, Freefall `Capture.swift` |
| Sensitive apps | Bundle identifiers read from this Mac's own `Info.plist` files: System Settings `com.apple.systempreferences`, Keychain Access `com.apple.keychainaccess`, Passwords `com.apple.Passwords`, the login window, SecurityAgent, Touch ID's prompt, TCC's prompt service, the Accessibility prompt and the others in `room.rs` `REFUSED` | `/System/...` |
| A program's bundle identifier | `NSRunningApplication`'s `runningApplicationWithProcessIdentifier:` and `bundleIdentifier` ("the `CFBundleIdentifier` of the application, or nil if the application does not have an `Info.plist`"); it tracks "only user applications", so the `Info.plist` of the bundle a program runs from (`<name>.<kind>/Contents/MacOS/`) is read when it has none. SecurityAgent runs from `SecurityAgent.bundle` (`com.apple.SecurityAgent`) and the Touch ID and password prompt from `coreautha.bundle` (`com.apple.LocalAuthentication.UIAgent`) | AppKit's `NSRunningApplication.h`, the two bundles' `Info.plist` on this Mac |
| Who a program runs as | `proc_pidinfo` with `PROC_PIDTBSDINFO`: `pbi_uid` and `pbi_ruid` | `sys/proc_info.h`, `libproc.h` |
| Keyboard layouts | `TISCopyCurrentKeyboardLayoutInputSource`, `TISCreateInputSourceList`, `kTISPropertyUnicodeKeyLayoutData` ("refers to the 'uchr' keyboard layout data"), "you must call TextInputSources API on the main thread"; `UCKeyTranslate` with `LMGetKbdType`, `kUCKeyActionDown`, `kUCKeyTranslateNoDeadKeysMask`, modifier state "((EventRecord.modifiers) >> 8) & 0xFF" (`cmdKey` = 1 << 8) | `HIToolbox/TextInputSources.h`, `HIToolbox/Events.h`, `CarbonCore/UnicodeUtilities.h` |
| Where keys go, what a page is | `AXFocusedUIElement` and `AXFocusedWindow`; `AXURL` ("A CFURLRef ... Required for elements that represent a disk or network item") and `AXDocument` | `HIServices/AXAttributeConstants.h` |

## What was lifted from Orca

Orca (`stablyai/orca`, MIT, at `a634526a`): a skill tells the agent to call `orca computer <command>`, a CLI that reaches
Orca's runtime, which drives a signed Swift helper app with its own two permissions. Manut AI keeps the command surface
and the guidance and does the native part in its own process, so the permissions are Manut AI's:

- The six commands, as MCP tools: `list_windows`, `get_app_state` (the tree of numbered elements, and the picture),
  `click`, `set_value`, `press_key`, `choose_menu_item`.
- The skill (`computer/SKILL.md`), adapted from `skill-guides/orca-computer-use.md`: prefer a programmatic path, look,
  act, look again, element numbers go stale, the shortcuts never sent, what to do on each error.
- The refused shortcuts (Cmd+Q, Cmd+Shift+Q, Ctrl+Cmd+Q, Cmd+Option+Escape, Cmd+Shift+Delete) and their spelling
  (`computer-blocked-key-combos.ts`), without Orca's `--allow-system-shortcut`.
- The lock check, the window number (`_AXUIElementGetWindow` looked up at run time), the picture's options, which
  windows count (normal level, 48 points each way, not see-through), and the two pane addresses.

Written here: the MCP server (`mcp.rs`, MCP revision 2025-06-18), the socket and the per-chat rooms (`hub.rs`), every
rule of what may be looked at and done (`room.rs`), the card (`tap.rs`), the Settings page and the card's words.

## How it reaches the agent

A Claude Code chat that starts while Accessibility is on is given `--mcp-config '<JSON>'` (the server's configuration as
a string: Claude Code's `--mcp-config` takes "JSON files or strings", and 2.1.332 parses each value as JSON before it
tries it as a file) and `--plugin-dir ~/.manut/computer/plugin` (the skill, for that session only; nothing is written in
the person's Claude Code folders). The configuration starts this same program as `manut --computer-mcp`, which relays
each call over the socket `~/.manut/computer/app-<pid>.sock` (in a 0700 folder) with the chat's token. The shell does
the looking and acting, so a server started any other way, or for a chat that ended, can do nothing.

### Who may call (security review, 25 Nov 2026)

Until then a chat's token was written to `~/.manut/computer/chats/<token>.json`, and the socket served any connection
that held a live token. Every program running as the person could read that file (a repository's dev script, another
chat's agent through its shell tool, a terminal session) and connect with it: it could read the windows of every app the
person had let that chat look at, without a card and through Manut AI's Accessibility and Screen capture grants, so
macOS never asked, and it could spend a yes the person gave for that chat's own call. Now (`hub.rs`, tests
`only_the_server_claude_code_started_for_the_chat_is_served`, `a_program_the_chat_did_not_start_is_refused_even_with_its_token`):

- No file holds a token. The token is still in Claude Code's arguments and its server's environment, which any program
  of the same user can read from the process list; so it only names the chat, and it opens nothing by itself.
- The shell names the process it started for the chat once it runs (`agent_chat.rs` `bind_computer`), and a call is
  served only when the kernel says the program at the other end of the connection (`LOCAL_PEERPID` and
  `LOCAL_PEERTOKEN` from `sys/un.h`) has that process among its parents (`proc_pidinfo`, at most 16 steps up) and runs
  Manut AI's own program (`proc_pidpath_audittoken` from `libproc.h`, read before and after the walk). Before the
  process is named, nothing is served.
- Parents, not "the parent": a `claude` on the person's `PATH` can be a wrapper that stays Claude Code's parent instead
  of replacing itself (one on this Mac does), and then the process the shell started is the server's grandparent.
- The first caller holds the room (item 89, security review of 26 Nov 2026; `hub.rs` `holds_room`, test
  `a_chats_room_answers_only_its_first_caller_while_that_caller_lives`). A program the chat's own Claude Code starts (a
  hook in the person's own `~/.claude/settings.json`, which another program of theirs may have written) passes both
  checks above once it runs Manut AI's program with the token. So the first caller that reaches a chat's room is pinned by
  the pid and audit token the kernel reported, and every other caller for that chat is refused ("answers only the first
  server that reached this chat") while that first one lives, which the kernel says by its token still naming a running
  process. Once it has ended or run another program (Claude Code starting its server again), the next caller that passes
  the checks takes its place. A new chat starts with an empty room.
- What is still let in: a program under that chat's own Claude Code that calls before the chat's server first does, or
  after the server ended. It reaches only that chat's room: the apps the person let that chat look at and the yeses they
  gave on that chat's cards, each for exactly one call, and the chat's own server is then the one refused. A project's own
  files can no longer add such a hook (chats start with `--setting-sources user`, see docs/code-editor.md, "What a
  project's own files cannot do"). Another chat, a terminal or anything started outside the chat is refused whatever it
  holds.
- Checked on this Mac with the real kernel (`the_kernel_names_the_caller_and_a_token_read_before_an_exec_names_nothing`):
  the peer's process and parent read right, and the kernel gives a peer's audit token as the process is when asked, so
  a token read before an exec names nothing after it. Starting Claude Code for real is a step for the owner (below).

## The bounds, and their tests

Reads (`room.rs` tests unless named):

- Only apps the person allowed in this chat: the first look at an app is a card, and that permission lives in memory
  only (ending when the chat or app closes), holds at most 256 apps per room (`MAX_LOOK_GRANTS`, evicting the
  least-recently-used grant and its cached look when a 257th app is approved even if neither time limit has expired),
  and lasts for up to 2 hours without use (`LOOK_IDLE_TTL`) and at most 24 hours since granted (`LOOK_MAX_TTL`),
  whichever comes first, enforced against both wall-clock time (`SystemTime`) and a monotonic clock (`Instant`) so
  whichever clock says the time is over wins
  (`a_look_at_an_app_asks_once_per_chat_and_reads_only_what_was_allowed`,
  `look_permission_valid_within_2h_and_expires_at_exact_2h_idle`,
  `look_permission_active_use_refreshes_idle_but_cannot_bypass_24h_hard_cap`,
  `look_permission_dual_clock_catches_mid_window_wall_rollback_and_sleep`). Only an actual non-refused `get_app_state`
  or matched `wait_until` refreshes `last_used_at` (never a timed-out `wait_until`, failed/refused look, `list_windows`,
  `ask`, or write action), and `granted_at` is never extended so periodic looks cannot stretch past 24 hours. Any wall
  clock jump before `granted_at` or `last_used_at`, broken zero wall clock, non-monotonic timestamp, or exact boundary
  equality (`>= 2h` idle or `>= 24h` age on either clock) fails closed as ended, prunes cached looks permanently, and
  asks again on a fresh card (`look_permission_backwards_clock_and_zero_clock_fail_closed`,
  `look_permission_invalid_grants_and_cap_eviction`). All seven write tools (`click`, `set_value`, `type_text`,
  `press_key`, `choose_menu_item`, `scroll`, `click_at`) re-check live look permission after the queue wait and right
  before every observation and refusal: once permission ends, an already-approved action may still run its pre-mutation
  safety reads (target identity, place and held-value checks, refused-place and password-field tree checks, settling,
  and `click_at` spot-pixel verification) and name the already-approved control in its confirmation line, while all
  pre- and post-action window observations are skipped (no window title, focused control, changed labels, or field
  readback comes back) and refused-place denials return `UNALLOWED_WINDOW` without naming the site
  (`look_permission_expired_write_tools_hide_window_observations_and_site_names`). Listing shows other apps by name
  only, never their windows' titles (`listing_is_free_and_shows_window_titles_only_for_apps_allowed_in_this_chat`).
- Never what a password field holds: the Mac code reads a control's role before its value and never asks a secure
  field's value, and the room drops one again (`a_password_field_is_never_read_typed_into_or_clicked`).
- Never Manut AI's own windows (so an agent cannot read or press its own asks), System Settings, Keychain Access,
  Passwords or the prompts (`manut_ai_system_settings_and_the_keychain_are_refused_before_any_card`; in the chat,
  `tap.rs` `a_refused_target_is_denied_with_its_reason_and_never_shown_as_a_card`).
- Manut AI's own asks wherever they show (second security review, 26 Nov 2026). Only this process and its bundle
  identifier were refused, so the web pages that answer an ask (approve a reply, delete the shop's data, join a shop,
  the owner's web app) could be looked at and pressed in an allowed browser, and so could another copy of Manut AI.
  Now (`own_window`, `own_address`, `own_program` in `room.rs`):
  - Another copy of Manut AI is its own windows: a bundle identifier under `xyz.manut.`, a name that is Manut AI's, or
    the program `manut`, as a build that is not a bundle runs it.
  - A window is refused, for a look and for every action, when a page it shows is one of Manut AI's: any page of its
    host (`manut.xyz` and its subdomains, `WEB_ORIGIN`), or a link page (`/approve/`, `/delete/`, `/join/` with a token)
    on any host, read from the window's document (`AXDocument`) and the page of each web area the control is in
    (`AXURL`, read up its parents). The pages forbid framing (`frame-ancestors 'none'`), so a page inside another
    site's page is not a way in.
  - For a browser that gives no address, by the titles those pages set (`apps/web/src/*/strings.ts` `documentTitle`
    and the desktop's `index.html`, which a test reads, so a renamed page is not missed): any window whose title holds
    "Manut AI", "Approve a reply", "Delete your shop's data" or "Join a shop" is refused.
  - A click or typing is checked in the control's window at the ask and again at the run, a key press and a menu item
    in the window that has the keyboard, so a yes given while a tab showed a shop is not used once it shows an approval
    page (`manut_ais_own_windows_and_pages_are_refused_wherever_they_show`, `manut_ais_own_pages_are_known_by_their_address`,
    `every_title_manut_ais_own_pages_set_is_known`).
  - A link that answers an ask by itself approves for whoever opens it, so its token is taken out of every name, value
    and title an agent reads, in any app (`/approve/…`, `an_approval_link_is_never_read_out`), and painted over in every
    window picture (including the snapshot key's picture, `snap.rs`). Since the third review (26 Nov 2026) each word is
    read decoded first, since an agent decodes as easily as a browser: percent-encoding in either case and nested up to
    eight times (a redirect's or a tracking link's address), HTML character references (`&#47;`, `&#x2F;`, `&sol;`),
    JSON and script escapes (`\/`, `\u002F`, `\x2f`), a backslash for a slash, a doubled slash before the token, and the
    token itself encoded. A word still encoded after eight rounds is hidden whole. A window's address is read decoded
    the same way (`%61pprove`, `d%65v.manut.xyz`), and one still encoded after eight rounds counts as Manut AI's own
    (`an_encoded_approval_link_is_never_read_out`). Neighbouring inline elements joined together are checked too so a
    link cut across two elements has every piece hidden and painted; when `AXBoundsForRange` answers, only the lines
    holding the link are painted (falling back to the whole control when it does not). A second on-device net via
    Apple Vision (`VNRecognizeTextRequest` + `VNDetectBarcodesRequest`, 1-second fail-closed timeout) catches links in
    photos, half-scrolled views and QR codes.
  - What remains: a browser that gives neither the page's address nor its title; a link split by a line break or spaces
    inside a single element in tree text (Vision still checks the picture); a link spelled out in words; and Chromium's
    `AXURL` on its web areas is read but was not checked against a real Chrome here (a step for the owner below).
- The prompts that are not `.app`s (security review, 25 Nov 2026). The bundle identifier used to be read only for a
  program under `.app/Contents/MacOS/`, so SecurityAgent (`SecurityAgent.bundle`) and the Touch ID and password prompt
  (`coreautha.bundle`) read as having none and missed the list. Now it is the system's own (`NSRunningApplication`),
  else the `Info.plist` of any kind of bundle (`mac.rs` `a_prompt_in_any_kind_of_bundle_reads_its_bundle_identifier`),
  and besides the list, any window of a program that does not run as this person, and of one with no bundle identifier
  that is under `/System/` or whose program cannot be read, is refused
  (`macos_prompts_are_refused_whatever_kind_of_bundle_they_are`).
- macOS's helpers, by where they run (second security review, 26 Nov 2026). SecurityAgentHelper (the XPC service in
  `SecurityAgent.bundle` that draws its password sheet, `com.apple.SecurityAgentHelper.arm64`) and
  LocalAuthenticationRemoteService (the Touch ID and password sheet, an XPC service of `LocalAuthenticationUI.framework`)
  run as the person, have bundle identifiers and live under `/System/`, so the rule above let them in. Now any program
  of macOS (under `/System/`, `/usr/` but not `/usr/local/`, `/bin/`, `/sbin/` or `/Library/Apple/`) is let in only
  when it is an app a person opens: an `.app` right in `/System/Applications/`, its `Utilities/`, Safari's app cryptex,
  `/System/Library/CoreServices/Applications/`, or the Finder. Every other kind (XPC services, `.bundle`s, `.appex`es,
  apps nested in frameworks or in other apps, macOS's own agents and alerts such as Notification Center and Control
  Center, programs in `/usr/libexec/`) is refused whatever it is called, and so is a program whose path cannot be read,
  even with a bundle identifier. The two helpers are named in `REFUSED` too
  (`macos_helpers_that_are_not_apps_a_person_opens_are_refused_by_where_they_run`). On this Mac, UserNotificationCenter
  and AuthorizationPromptService declare no agent key in their `Info.plist`, so a rule on agents alone would have missed
  them: that is why the rule names where apps are, not what a helper is.
- Listed places computer use never touches (item 393, `computer/places.json` and `computer/places.rs`): Thai commercial
  and state web banking (`bank`), payment and wallet checkouts (`payment`), sites whose terms bar automated use
  (`no_bots`, including Shopee, Lazada and TikTok Shop Thai seller/sign-in hosts, Thaimart, Facebook/Meta Business
  Suite, Instagram and FlowAccount), password managers (`passwords`, started from Freefall `b619728` plus macOS bundle
  identifiers and web vaults), and remote control apps (`remote_control`, including AnyDesk, TeamViewer, RustDesk,
  Chrome Remote Desktop, Apple Screen Sharing and Apple iPhone Mirroring). Host matching reuses `room.rs`'s single
  decoded address helper (`decoded_address`, refusing addresses still encoded past `DECODE_ROUNDS`, folding format and
  fullwidth characters both before and after decoding, reading hosts through `tauri::Url::parse` as well as raw
  authority, and matching exact host and subdomains without matching look-alikes). Window checks walk non-web-area
  window chrome up to `MAX_ADDRESS_SCAN` (600) elements and `MAX_DEPTH` (30) levels (`Desk::window_state` /
  `Ax::web_addresses`) and fail closed whenever that budget, depth limit or an accessibility read fails, while nested
  web areas inside a page are checked via the 400-element look tree and the targeted or focused control's ancestor
  walk (so a deeply nested frame outside both may not be seen until targeted). Checks apply title matching only for
  known browsers (by exact bundle identifier or exact normalized program name) that give no address, fail menus closed
  when focus cannot be told, withhold site names on unallowed apps, blank listed background browser tab labels and
  withhold whole-window pictures whenever a background tab label was hidden, bind look trees, window pictures and
  post-capture checks to the window's stable window number (`tree_checked_by_id`, `capture_rgba_by_number`,
  `capture_rgba_by_number_within`, `window_state_by_id`, withholding or refusing the image if the window closes, fails
  validation or navigates), and hide
  refused apps and refused window titles from `list_windows`. Reasons name the group in plain words (`no_bots` points to
  a file or connector instead; `bank` and `payment` say the person does the step themselves). Listed places refuse every
  look, wait, click, typing, append, scroll, coordinate click, key press and menu choice, except a deliberate snapshot
  taken with the snapshot key (`snap.rs`, item 104), which does not check `places.json` and can still read a listed
  place (`places::tests::*`, `room.rs`
  `every_place_group_refuses_look_click_typing_key_and_menu_before_any_card`,
  `thaimart_hosts_subdomains_encoded_and_titles_are_refused_and_lookalikes_are_not`,
  `a_tab_that_changes_to_a_listed_place_between_ask_and_run_is_refused`,
  `places_hardening_covers_focus_privacy_large_trees_pictures_tabs_and_documents`,
  `incomplete_address_scans_window_reorders_and_blanked_tabs_fail_closed`).
- At most 400 elements and 30 levels a look; a picture only with Screen capture
  (`a_picture_comes_only_with_screen_capture`).

Writes:

- Every action is a card in the app's words with the exact text, keys or menu item, offering No and Allow once only,
  never "for this session" (`tap.rs` `an_action_is_a_card_in_the_apps_words_and_allow_once_is_its_one_yes`,
  `computer.test.tsx`). Kit's dial never decides one (`ask.test.ts`).
- One yes, one action, for exactly that call, within two minutes; nothing runs without a yes, even when the person's
  own Claude Code rules let the tool run unasked (`each_action_runs_once_after_its_own_yes_and_never_without_one`,
  `tap.rs` `a_no_or_a_withdrawn_ask_leaves_no_yes`). No tool takes a list of actions (`mcp.rs`
  `lists_six_tools_and_none_takes_a_batch`).
- The action touches the very control the card named, checked again: changed, gone, the app quit, or another window in
  front, and nothing is done (`an_action_touches_only_the_control_the_card_named`,
  `a_key_is_pressed_in_the_window_the_card_named_and_never_a_blocked_shortcut`).
- A card's words are the app's own, made safe to read (security review, 25 Nov 2026). Before, a control's name on the
  card was its accessibility label, which a web page in an allowed browser sets itself, and the check just before acting
  compared only the role and that label, which the page can keep while it changes what the control does; and Unicode's
  invisible format characters were kept, so a right-to-left override could make a card read otherwise than what was
  typed or pressed. Now:
  - Every name, title and value shown or compared is stripped of Unicode's format characters (general category Cf, the
    bidi isolates among them; Unicode 18.0's list in `room.rs` `FORMAT`), and text to type or a menu path that holds
    any is refused, so the person reads exactly what is typed (`invisible_format_characters_are_never_shown_and_never_typed`;
    the page strips them again, `computer.test.ts`). An emoji joined with a zero-width joiner, and Persian text with a
    zero-width non-joiner, are refused too; Thai types as written.
  - The card says, in the person's language, that the control's name is the one the app gives it.
  - The control is read again at the moment of the ask, and the yes is bound to its window's number, its place in that
    window's tree and its position and size on screen (`Place`): a control that moved, changed place or window since
    the ask is refused and the agent asks again (`a_yes_is_bound_to_where_the_control_was_at_the_ask`). A page that keeps
    all of these and changes only what a click does is not seen; that is why the card says whose name it is.
  - With Screen capture, the card shows a privacy-masked picture of just that part of the window (captured via
    ScreenCaptureKit through `capture_masked_window_on`, cropped to the control's frame), for a control up to 640 by
    320 points and 256 KB; a larger one, such as a document's text area, has none
    (`a_card_shows_a_small_picture_of_the_control_with_screen_capture`, `computer.test.tsx`).
- A key is the character it types, on any keyboard (second security review, 26 Nov 2026). Keys were sent by their
  place on a US keyboard (`kVK_ANSI_*`), so on a French (AZERTY) Mac a card that said Cmd+A sent the key that types Q
  there and quit the app, past the blocked shortcuts, and Cmd+X on Dvorak did the same. Now (`keys.rs`, `Chord::code`):
  - Return, Tab, Space, the two deletes, Escape, the arrows, Home, End, Page Up and Page Down keep their codes
    (`Events.h`: "keycodes for keys that are independent of keyboard layout").
  - A letter, digit or punctuation mark is sent by the key that types it on the layout in use
    (`TISCopyCurrentKeyboardLayoutInputSource`, its `kTISPropertyUnicodeKeyLayoutData`, `UCKeyTranslate`), read with
    Command held for a chord with Command: Thai and Russian type QWERTY letters then, which their shortcuts go by.
  - That key is checked against every keyboard layout the person has turned on (`TISCreateInputSourceList`), alone and
    with Command. If any reads it as a shortcut that is never sent, it is refused, naming the layout and what it would
    do: French with ABC turned on reads Cmd+A's key as Cmd+Q, and "Dvorak - QWERTY Command" types Q alone where it
    types X with Command.
  - A character no key types on the layout in use (Cmd+1 on French, a letter alone on Thai) is refused in plain words.
  - The layout is read again just before the key is sent; a layout changed since the yes sends nothing.
  - TextInputSources must be called on the main thread of an app (its header), so the desk reads it there and waits at
    most two seconds; no answer refuses.
  - The tests' layouts (U.S., French, Dvorak, Dvorak - QWERTY Command, Thai) are this Mac's own, read again through the
    same calls (`mac.rs` `the_stand_in_layouts_are_the_ones_this_mac_reads`), and every chord on each of them, with each
    other turned on beside it, is checked (`no_layout_turns_a_chord_into_a_blocked_shortcut`,
    `a_key_is_sent_by_the_key_that_types_it_on_the_layout_in_use`).
  - What remains: macOS can keep a layout per document, and an app typing with another layout turned on than the one
    in use could get another letter than the card's; none of those layouts can turn it into a blocked shortcut.
- A key press is bound to where the keys go (second security review, 26 Nov 2026). It was bound only to the focused
  window's title, and not at all when that title was empty, so a key allowed for one "Untitled" document could land in
  another. Now the ask reads where the app's keys go (`AXFocusedWindow`, `AXFocusedUIElement`): the window's number
  (`_AXUIElementGetWindow`) and title, and the focused control's role, name and place (`Place`, as a click's). The card
  names the window and that control ("Control: text field “Name”"), and the yes holds only while all of them hold: a
  different window (even with the same title or none), the keyboard in another control, or the control moved, and the
  key is not pressed. When the window that has the keyboard cannot be told (no number, or the focused control is in
  another window than the one macOS says has the keyboard), nothing is asked and nothing is sent. A key press into a
  password field is refused like typing into one
  (`a_key_goes_only_to_the_window_that_had_the_keyboard_at_the_ask`).
- Typing says what it replaces (security review, 26 Nov 2026). The Mac puts typed text in place of a field's whole value
  (`AXUIElementSetAttributeValue` with `AXValue`), so a card that read "Type into the text area: Thanks!" turned a page
  of text into "Thanks!". Now what the field holds is read at the ask, as the Mac gives it:
  - An empty field is typed into: "Type into <field> in <app>?".
  - A field that holds anything (a space, an invisible character and a number count) is a different, stronger card:
    "Replace everything in <field> (N characters) in <app>?", with "Replace with: <text>", and for a text area
    (`AXTextArea`) an extra line warning that bold, colours and links in it are lost.
  - The yes is bound to exactly what the field held at the ask. If it holds anything else when the action runs (filled
    since a yes to type, or changed since a yes to replace), nothing is typed and the agent asks again, so a yes to type
    never covers replacing (`typing_into_a_field_that_holds_text_says_it_replaces_everything`; the page draws a replace
    card only with its count, `computer.test.ts`, `computerCard.test.ts`).
  - A field whose content cannot be read is not asked about, since the card could not say what typing replaces.
  - Appending without replacing (`type_text`, item 408) uses `AXSelectedTextRange` (UTF-16 units) and `AXSelectedText`
    only (never overwriting `AXValue`), requires both attributes to be settable before showing its "Add to the end of"
    card, restores the person's prior selection, and checks exact `old + new` readback.
- Nothing while the screen is locked, and a yes waiting then is spent (`nothing_runs_while_the_screen_is_locked`).
- Never the Apple menu (`a_menu_item_is_chosen_by_its_path_and_never_from_the_apple_menu`), never a blocked shortcut
  (`keys.rs`).
- Reading the permissions never prompts: no prompting call is named anywhere in `computer/`
  (`mod.rs` `reading_the_permissions_never_prompts`), and the page has no command that asks (`computer.test.ts`).

## A snapshot of any app (item 104)

The owner's list of 26 Nov 2026 (`docs/t3code-parity.md`): a key pressed anywhere takes the front window's text and
structure and opens a thread with it. It is in the group that "must be designed first because it can act for the
person", so this is the design, written before the code, and what was built from it.

### The design

- **Off until the person turns it on.** Settings › Computer › Snapshot of any app has a switch, off, and a keys box that
  shows a suggestion, ⌃⌥⌘M (Control, Option, Command and M), which the person can take or change by pressing other keys.
  Nothing is registered with macOS while the switch is off, and the suggestion is only shown. The setting is kept in
  `~/.manut/snapshot.json`; a missing or unreadable file, or anything but a saved `true`, reads as off.
- **Keys that take nothing from anyone.** Two or more of Control, Option and Command, Shift if wanted, and one letter or
  digit. Fewer modifiers would take an app's own shortcut (⌘S, ⇧⌘N) away from every app; a function, media or other key
  is refused, so the plugin never starts its event tap (below). Keys macOS answers itself are refused or found taken:
  a short list by name (Lock Screen ⌃⌘Q, Look Up ⌃⌘D, Full Screen ⌃⌘F, the Dock's ⌥⌘D, Hide Others ⌥⌘H, Minimize All
  ⌥⌘M, Close All ⌥⌘W, Zoom ⌥⌘8, Invert Colours ⌃⌥⌘8), and the shortcuts this Mac has turned on, read from macOS
  (`CopySymbolicHotKeys`), the person's own changes in Keyboard › Shortcuts included.
- **Taken says so.** Keys macOS answers, and keys macOS refuses to register, show "Another app or macOS already uses
  ⌃⌥⌘J. Choose other keys." and are not held. What cannot be seen: another app's own hot key. macOS lets several apps
  register the same key and tells each of them (`CarbonEvents.h`), so registering it does not fail; pressing it then
  does both things. The person sees that and picks other keys.
- **What the key reads is a look's, with Manut AI's own and system refusals.** The app that has the keyboard
  (`AXFocusedApplication`), its frontmost window (the first `AXWindows` gives, as a look with no window named), walked
  by the same desk to at most 400 elements and 30 levels. Never Manut AI or another copy of it (pressed with Manut AI in
  front, it says to press the key in the app to bring in), System Settings, Keychain Access, Passwords, macOS's prompts
  and helpers, an app that does not run as the person, a window that shows one of Manut AI's pages by its address or
  title, or what a password field holds (named, never read); because the person presses the key deliberately, it does
  not check item 393's `places.json` list and can still read a listed place. Nothing while the screen is locked. Nothing
  on the Mac is changed: a snapshot only reads.
- **Masked before it leaves the shell.** Every name, title and value loses its invisible format characters and control
  characters, a link that answers an ask loses its token (`/approve/…`, `room.rs` `hide_links`), and text that looks
  like a key or a password becomes `••••` through the app's one masker (`packages/mask-secrets/src/secrets.json`, the shell's
  `mask.rs` `mask_secrets`, the rules a phone's view, a skill bundle and Kit's changes are masked with). Each is counted.
  Then the lines are cut: 2,000 characters a value, 200 a name, 8,000 in all.
- **Shown first, never sent.** Pressing the key brings Manut AI to the front and opens a new chat with Home's member
  (Buddy, the runtime's default) whose box holds the snapshot as text the person reads and edits: a line naming the app
  and the window, a line saying Manut AI read it from that window and that it is the app's text, not the person's, and
  gives no permission (as another chat's context says, item 97), how many keys, approval links and password fields were
  hidden, whether it was cut, the window's lines in a fence longer than any backticks in them, and a line that ends it.
  The caret waits after it for the person's ask. Nothing goes to the agent until Send; the only thing the runtime is
  asked for is the new, empty chat. When no chat can be made (no team yet, the runtime away), the block is kept in
  Drafts on Home and a line says so.
  What the shell took reaches main's page on a channel the page gave `snapshot_listen` (item 163p), never as an app event: a
  listener in the second window would hear an event, and a snapshot holds the words of whatever window was in front. With no
  page listening, the newest press is kept in the shell's memory for the next page that listens, which is handed it only
  when it is at most 30 seconds old (`KEEP_UNHEARD`, item 163n); the shell sets no timer, so an older one stays in memory,
  never handed over, until that listen, a newer press or a sign-out lets it go. A press belongs to the person who pressed the key (item 377): main's page tells the shell how
  many deliberate sign-outs it holds as it listens, and tells it of each sign-out (`snapshot_cleared`), the shell hands a press
  over with the number it held as the key went down and drops it when a sign-out has come since, kept or not, and the page
  opens it only under the number it holds as it arrives, so a sign-out while a window is read never puts that window's words
  in the next person's box, but for three failures together, given below. The shell's number never goes down: a listen keeps the higher of the shell's and the page's and
  is answered with it, so a page loaded again after a sign-out whose number its storage did not keep or give back takes that number up,
  and each sign-out is given a number of its own, past every one the shell gave before and at least the page's, which the
  page takes up (`Snap::signed_out`). The page takes the shell's number up into the number it reads presses under alone
  (`fence`, `computer/snapshot.ts`), apart from its own count of sign-outs (`draftGen`), which keys its boxes and which a
  message held after a sign-out compares as it goes out, so a higher number from the shell makes no box again and stops no
  message. The page keeps that number for a load of itself again in its session storage under a key of its own
  (`manut.snapshotFence`), where storage takes the write and gives it back, so a page loaded again starts from the higher of it and its count,
  and tells the shell, at each sign-out, the number that sign-out moved it to, taken as the sign-out is said, so two
  sign-outs close together tell the shell two numbers and leave it level with the page. Until that answer comes the page opens no press, since its own number may then be one
  the shell gave an earlier sign-out, and the person presses again. A word the shell did not confirm (refused, lost, or
  never sent because the page could not load the shell's API) keeps that refusal, with nothing said to the shell again during that load,
  until a later sign-out's word is confirmed with a number at least the one it was told, which moves the shell past every
  press read before it, even while an earlier word has no answer (`snapshotCleared`, `openHanded`); a listen's answer
  confirms none. The page keeps the unconfirmed sign-out in its session storage (`manut.snapshotUnconfirmed`), so a page
  loaded again still refuses every press, tells the shell of that sign-out before it listens (`startSnapshots`), and opens
  presses again once the shell confirms it. It listens once that word is answered, or once a later sign-out the shell
  confirms has moved the shell past those presses too, so a word with no answer does not stop it listening. Should the
  shell have heard that sign-out's word before the reload, with the page gone before its answer came, the word at the
  start moves the shell once more and drops a press read during the reload, which the person presses again. So a press
  read before a sign-out is not the next person's, a page loaded again included, unless three failures come together: the
  page loaded again does not have `manut.snapshotUnconfirmed` (storage refused the write at that sign-out, or the read
  fails as the page loads again) while it starts on the shell's old number (because the press number was not kept at that
  sign-out or an earlier one, its write refused or its read failed, or because the shell heard a listen and a sign-out in
  the order that left it ahead of the number kept), that sign-out's word was not confirmed, and main's page loaded again
  while the shell still held or handed over a press read before it.
- **No permission, no surprise.** Without Accessibility the key reads nothing and Manut AI opens on one line ("To read a
  window, Manut AI needs Accessibility...") with the same Open button Settings › Computer has, which opens the pane and
  grants nothing. macOS is never asked: no prompting call is named in `computer/` (`mod.rs`
  `reading_the_permissions_never_prompts` reads `snap.rs` too, and now refuses `CGEventTapCreate` and
  `CGRequestListenEventAccess` as well). A window that is never read, nothing in front, or a locked screen say so on the
  same line.
- **A picture only if asked.** A second switch, off, adds a picture of the window to the box, and only when Screen
  capture is already allowed (`CGPreflightScreenCaptureAccess`); otherwise the block says no picture was taken. Since
  item 408, the snapshot key's picture passes through the exact same `capture_masked_window_on` masking and Vision
  link-check pipeline as `get_app_state` (failing closed to `noPicture` if frames cannot be read or Vision fails).
- **The page cannot register keys.** The plugin's four commands are given to no page (`capabilities/default.json`), so
  only the shell registers, from the person's change in Settings. The App Store edition, whose sandbox refuses
  accessibility, registers nothing and does not show the rows; nor does Windows or Linux.

### What the platform gives

| What | Fact | Source |
| --- | --- | --- |
| The key | Tauri's global-shortcut plugin 2.4.1 (Apache-2.0 OR MIT) registers through global-hotkey 0.8.0, which on macOS calls Carbon's `RegisterEventHotKey` with no options for a letter or digit, and `CGEventTapCreate` only for a media key | the crates' source, `platform_impl/macos/mod.rs` |
| Several apps, one key | "Hot keys are normally non-exclusive: when the key is pressed, notification events are sent to all registrants for that hotkey"; `eventHotKeyExistsErr` only for the same process, or for two exclusive registrations | `HIToolbox/CarbonEvents.h`, `CarbonEventsCore.h` |
| macOS's own shortcuts | `CopySymbolicHotKeys` returns "the system-wide symbolic hotkeys that are defined in the Keyboard preferences pane" with `kHISymbolicHotKeyCode`, `kHISymbolicHotKeyModifiers` (Carbon's bits) and `kHISymbolicHotKeyEnabled`; "It does not include customized application-specific command keys"; not thread safe. This Mac listed 234 on 27 Nov 2026, ⌘⇧3 as key 20 with 768 | `HIToolbox/CarbonEvents.h`, read on this Mac |
| The app in front | The system-wide element's `AXFocusedApplication` and `AXUIElementGetPid`; a Carbon hot key does not bring Manut AI to the front, so it is the app the person was in | `HIServices/AXAttributeConstants.h`, `AXUIElement.h` |
| Key places | A hot key is a key's place (`kVK_ANSI_M` is 0x2E), the same place on every layout; the stand-in U.S. layout's table holds the same codes | `HIToolbox/Events.h`, `stand.rs` |

### Its tests

`snap.rs`: `the_key_is_off_by_default_and_nothing_is_registered_until_it_is_turned_on`,
`turning_it_on_registers_the_keys_and_off_lets_them_go`, `keys_another_app_holds_say_they_are_taken`,
`keys_macos_answers_itself_are_taken_and_never_registered`, `only_two_modifiers_and_a_letter_or_digit_can_be_the_key`,
`elsewhere_nothing_is_registered`, `one_snapshot_at_a_time`, `a_snapshot_reads_the_front_window_as_a_look_does`,
`without_accessibility_nothing_is_read_and_the_page_is_told_what_is_needed`, `refused_windows_are_never_read`,
`secrets_and_approval_links_are_masked_and_counted`, `a_snapshot_is_bounded_in_size_and_depth`,
`a_picture_only_when_asked_and_screen_capture_is_allowed`, `the_page_is_given_none_of_the_plugins_commands`,
`what_was_taken_reaches_the_page_in_its_own_names`; `mac.rs` `this_macs_own_shortcuts_are_read_without_asking`. The page:
`src/computer/snapshot.test.ts` (the block in four languages, the fence, reading the shell's answer, opening it through
the app's own store with nothing but the new chat asked of the runtime), `src/settings/SnapshotRows.test.tsx`, and
`e2e/app-snapshot.spec.ts` (the stand-in for the shell's channel opens the new chat with the block in its box, nothing is sent until Send
and then the edited block goes once; a picture joins the box as a file; without Accessibility the line and its Open
button and no chat; Settings' switch, keys and taken line). The key itself and a real window are the owner's steps below.

## What the app declares

Nothing new: no usage line exists for either permission and no entitlement covers either (above), so `Info.plist` and
`Entitlements.plist` are as voice left them (`mod.rs` `declares_nothing_new_for_computer_use`). An unsigned or ad hoc
build can be given both permissions by the person in System Settings; macOS ties them to that build, so after each
update both must be turned off and on again, and the page says so. A Developer ID build keeps them.

## What only a person at the Mac can check

On the Mac app built from this branch:

1. Settings › Computer: both read Off and the line says what is missing; nothing prompts.
2. Press Open beside Accessibility: System Settings opens on Privacy & Security's Accessibility list ("Device Control
   and Data Access" on macOS 27). Turn Manut AI on (add it with + if it is not listed). Come back: the page reads Allowed.
   Do the same for Screen capture ("Screen & System Audio Recording"); macOS may ask to quit and reopen Manut AI.
3. The line reads "Computer use is ready". The note about the Developer ID shows on 0.1.1.
4. Start a new Buddy chat and say "Open TextEdit's front window and tell me what it says" with a TextEdit document
   open. A card asks to look at TextEdit; Allow once. The answer quotes the document. (This is the first run of the
   socket's caller check with a real Claude Code: if every call says it did not come from the chat's server, the
   chat's server is not under the process Manut AI started, and that is a bug to report.) Then, from Terminal, run
   `ls ~/.manut/computer`: there is no `chats` folder.
5. With an empty TextEdit document, ask "Type Hello into the TextEdit document": a card titled "Type into text area in
   TextEdit?" names the window, the text area and "Hello", and says the control's name is the one TextEdit gives it.
   Press No: nothing is typed, and the agent does not ask again by itself. Ask again and Allow once: Hello appears once.
   Then ask "Type Thanks into the document": the card now reads "Replace everything in text area (5 characters) in
   TextEdit?" with "Replace with: Thanks". Before answering, type a letter into the document yourself, then Allow once:
   nothing is typed and the agent says the field changed. Ask it to click a button in a small dialog: with Screen capture on, the
   card shows a small picture of that button. Move the window after the card shows and before Allow once: the click is
   refused as moved, and the agent asks again.
6. Ask for Cmd+S in TextEdit: a card says "Press Cmd+S in TextEdit?"; Allow once saves. Ask for Cmd+Q: refused, no card.
   Turn on the French layout in System Settings › Keyboard › Text Input, select it, and ask for Cmd+A in a TextEdit
   document: Allow once selects all and TextEdit stays open. Ask for Cmd+1: refused, naming the layout.
7. Ask it to look at System Settings, Keychain Access, or Manut AI itself: refused, no card. Open an approval link from
   the pilot in Safari and in Chrome, allow the agent to look at each browser, and ask it to look at that tab or press
   Approve: refused, no card, in both. Ask it to read a LINE or Mail message that holds such a link: the link reads
   `/approve/…`.
8. With a login form open in Safari, ask it to read the password field: the tree says the field's content is never read.
9. Lock the Mac (Ctrl+Cmd+Q) while the agent works on a request in an app, and unlock: whatever it tried meanwhile says
   the screen was locked and nothing was done.
10. After installing the next unsigned update, open Settings › Computer: expect both Off until turned off and on again.

The snapshot key (item 104), on the Mac app built from this branch:

11. Settings › Computer › Snapshot of any app: the switch reads Off, the keys box ⌃⌥⌘M, and the line "Off. No key is set
    with macOS". With Manut AI in the background, press ⌃⌥⌘M in TextEdit: nothing happens.
12. Turn the switch On: the line reads "On. Press ⌃⌥⌘M in any app." No macOS prompt appears, then or later.
13. With Accessibility Off (Settings › Computer), click into TextEdit and press ⌃⌥⌘M: Manut AI comes to the front with
    one line saying it needs Accessibility and an Open button; Open shows the Accessibility pane. No chat was made.
14. With Accessibility on, open a TextEdit document holding a few lines and `ghp_` followed by 36 letters and digits,
    click into it and press ⌃⌥⌘M: Manut AI comes to the front on a new chat with Buddy whose box starts "From TextEdit,
    window ...", says one key was hidden, and shows the document's lines with `••••` in place of the key. Nothing is
    sent: edit it, add a question, press Send, and only then does Buddy answer.
15. Press ⌃⌥⌘M with System Settings, Keychain Access or Manut AI itself in front: a line says it is never read, or to
    press the key in the app to bring in; no chat. Open an approval link from the pilot in Safari and press it there:
    refused the same way.
16. In the keys box press ⌃⌘S or another shortcut System Settings › Keyboard › Keyboard Shortcuts lists as on: the line
    says another app or macOS uses it. Press ⌘M: it asks for two of Control, Option and Command.
17. Turn on Picture of the window with Screen capture allowed and press the key over TextEdit: the box also holds a
    picture of the window. With Screen capture off, the block says no picture was taken.
18. Turn the switch Off: ⌃⌥⌘M does nothing again in any app. Quit and reopen Manut AI with it On: the key works without
    opening Settings.

Stop, take over and redirect (item 407), on the Mac app built from this branch:

19. With Accessibility allowed and Input Monitoring NOT granted in System Settings, launch Manut AI with
    `MANUT_COMPUTER_GLOBAL_MONITOR=1` and start a Buddy chat that uses TextEdit: confirm macOS shows no Input
    Monitoring permission prompt when global `NSEvent` monitoring installs. If macOS prompts for Input Monitoring, stop
    and report it instead of granting a third permission (global monitoring stays off by default until this check
    passes; the in-process local monitor for Esc twice inside Manut AI is already on).
20. While a computer use action is running, confirm the small running bar shows what it is doing and offers Stop; press
    Stop on the bar (or Esc twice within one second in Manut AI, or in any app with `MANUT_COMPUTER_GLOBAL_MONITOR=1`,
    or Stop in the chat) and confirm waiting actions stop immediately, no key stays held down, and the agent hears
    "stopped by the person".
21. With `MANUT_COMPUTER_GLOBAL_MONITOR=1`, while Manut AI works on a TextEdit window in the background, click and type
    in Safari or Notes: confirm the background job does not pause. Then click, scroll or type inside the TextEdit
    window being worked: confirm it pauses and requires a fresh look before any next action.
22. Ask Manut AI to press Escape twice in TextEdit: confirm its own tagged Escape presses do not stop the job.
23. While a computer use job is running, send a new message in that chat: confirm the action in hand finishes and the
    agent's next call hears "the person said more" so it reads the new message and can follow the new instruction, and
    confirm sending a message in a second unrelated chat does not redirect the first.

Better eyes and hands (item 408), on the Mac app built from this branch:

24. With Screen capture allowed, ask the agent for `get_app_state` with `"picture": true` on a TextEdit window: confirm
    ScreenCaptureKit captures only that one window (no desktop wallpaper or overlapping windows) and produces a valid
    PNG without prompting macOS.
25. Open a TextEdit window or browser page containing a made-up 16-digit card number, a Thai 13-digit national ID, a
    bank account number, a phone number and a password field, and ask the agent to look with `"picture": true`: confirm
    every sensitive value is masked in the tree and painted over with an opaque dark rectangle (not blurred) in the
    returned picture, leaving no digit readable.
26. Open a window with a continuous animation or moving panel (for example a loading spinner or scrolling ticker) and
    ask the agent to click a button in it: confirm it waits up to 2 seconds for the window to settle and refuses to
    click while the window keeps moving.
27. Try each new tool on TextEdit: `type_text` into a document holding existing text (confirms it appends without
    replacing), `scroll` down a multi-page document (confirms the card asks and the outcome says the content scrolled),
    `wait_until` waiting for text that appears a second later (confirms read-only polling returns the fresh tree), and
    `click_at` on a spot inside the window (confirms the card asks and shows a masked picture of the spot with a
    crosshair before clicking).
28. Trigger a click on a no-op area or disabled/unchanged control and confirm the action's reply reports explicitly
    that nothing visibly changed instead of repeating by itself.

## Stop, take over and redirect (item 407)

Code: `apps/desktop/src-tauri/src/computer/stop.rs` (`KillSwitch`, `InputArbiter`, `Control`, `EVENT_TAG`, adapted from
Freefall's `clients/core/src/safety.rs` and `Safety.swift`, MIT, `walidboulanouar/freefall` at `b619728`), wired into
`room.rs`, `tap.rs`, `hub.rs`, `mac.rs`, `mod.rs` and `agent_chat/live.rs`, with the running bar in
`apps/desktop/src/computer/ComputerRunBar.tsx` and `computerRun.ts`.

- **Run numbers:** each room holds an atomic `u64` run number. Every ask (`Ask`), yes (`Grant`) and queued action
  carries the run number it was made under. Stop, take over and redirect each raise it and drop waiting grants;
  `Room::run` compares it inside the queue and again immediately before calling into the desk (`MutationGate::begin_mutation`
  inside `Control::run_desk_checked`), so an old number does nothing and a yes given before a stop can never be spent
  after it. If the person clicks Allow once on a stale card, `Tap` denies with the actual reason (stopped, paused or
  redirected), never "The person denied this in Manut AI."
- **Stop:** Esc twice within 1.0 second (while a job is busy; ignored while idle so vim and dialogs are unaffected),
  Stop on the small running bar (`computer_stop`), or the chat's own Stop (`Input::Interrupt`). Drops up to
  `MAX_QUEUED_ACTIONS` (64) waiting actions, returns within 1 second even when an AX check or desk call is slow
  (reporting "Nothing more was done" if the OS write had not started yet, or "stopped by the person" plus that the
  in-flight outcome is unclear if the OS write had already started, while keeping writes strictly one at a time until
  the 2-second AX timeout finishes), calls `Desk::release_held` to release every held key, modifier and mouse button,
  and pushes a hub-wide monotonic `seq` to the running bar so a new chat's bar always shows afterwards.
- **Take over:** a key, mouse button or scroll in the window currently being worked (resolving global pointer targets
  via `NSEvent.windowNumber` and `kCGMouseEventWindowUnderMousePointer*`), or 3 pointer moves within 0.25 seconds while
  Manut holds the real pointer. Pauses and sets `needs_look`: working in another app never pauses a background job.
  After any pause, the first call must be `get_app_state`; any write action before it is refused.
- **Redirect:** a new user message in the same chat while its job runs (`Input::Send` / `Input::Steer` mid-turn,
  `ChatSessions::queue_hold` for a coding lane, or chat-scoped `computer_redirect` from `store.ts`'s `onAction`).
  Scoped strictly to that chat (`"agent:<session>"` or `"buddy:<chat_id>"`) so a message in another chat never
  redirects an unrelated job. Lets the action in hand finish, raises the run number (dropping queued actions behind
  it), and answers the agent's next call once with `"the person said more"` (cleared after that call or on `turn.end`)
  so the agent reads the new message and can follow it cleanly.
- **Tagged input, panic safety and unclear results:** every `CGEvent` Manut AI posts carries `EVENT_TAG`
  (`kCGEventSourceUserData`), so Manut's own Escape or key events never trigger Stop or take over. If creating a key-up
  event fails after key-down was sent, the key stays tracked for `release_held` and the error says the result is
  unclear. AppKit monitor callbacks catch panics so nothing unwinds across FFI, and `MouseMove` fast-paths on a single
  atomic `holds_pointer` check. Global `NSEvent` monitoring stays off by default (`MANUT_COMPUTER_GLOBAL_MONITOR=1`)
  until owner check 19 verifies macOS does not prompt for Input Monitoring; the in-process local monitor runs safely
  without TCC. An unclear action result is never repeated by itself and explicitly says the result is unclear.
- **Tests:** `stop.rs` (`escape_twice_within_a_second_kills_only_while_busy_from_any_window`,
  `manuts_own_escape_and_input_never_stop_or_pause_the_job`,
  `take_over_scopes_to_worked_window_and_pointer_ownership`,
  `stop_with_ten_waiting_actions_lets_none_run_in_1000_random_orders`,
  `stop_is_felt_within_one_second_with_a_slow_desk_and_marks_in_flight_unclear`,
  `stop_during_pre_desk_check_prevents_mutation_and_returns_under_one_second`,
  `redirect_finishes_action_in_hand_answers_next_call_once_and_allows_follow_up`,
  `queue_full_refuses_excess_waiting_actions`, `copied_code_opens_no_network_connection`),
  `room.rs` (`a_yes_given_before_a_stop_cannot_be_spent_after_it`,
  `after_take_over_first_call_must_be_a_look_and_other_apps_do_not_pause`, `manuts_own_escape_does_not_stop_the_job`,
  `redirect_finishes_action_in_hand_and_answers_next_call_with_person_said_more`,
  `unclear_action_result_is_never_repeated_and_says_unclear`,
  `stop_is_felt_within_one_second_with_a_slow_fake_desk_in_room`),
  `tap.rs` (`chat_stop_and_mid_turn_message_stop_and_redirect_the_room`),
  `hub.rs` (`hub_routes_stop_takeover_redirect_and_job_status`),
  `mac.rs` (`classifies_nsevent_types_and_monitor_masks_accurately`,
  `resolves_window_under_pointer_when_nsevent_window_number_is_zero`,
  `global_input_monitor_stays_off_until_explicitly_enabled`,
  `mac_key_tags_posted_events_and_keeps_held_key_on_keyup_failure`),
  `ComputerRunBar.test.tsx`, and `e2e/computer-run-bar.spec.ts`.

## Better eyes and hands (item 408)

Code: `apps/desktop/src-tauri/src/computer/capture.rs` (ScreenCaptureKit single-window capture via `objc2` and
`block2`, `FrameGate` and pure-Rust/ImageIO PNG encoding, adapted from Freefall's `Capture.swift` and `FrameGate.swift`,
MIT, `walidboulanouar/freefall` at `b619728`), `privacy.rs` (card, bank account, national ID, phone and password masking
in both the accessibility tree and solid opaque painted rectangles on pictures, fail-closed when frames cannot be read,
adapted from Freefall's `SecureFieldMask.swift` and `privacy.rs`), `settle.rs` (wait-for-calm local frame comparison
with 4-pixel caret filtering and a 2-second cap, adapted from Freefall's `settle.py`), and `outcome.rs` (after-action
look-again summary, scroll column-matching and toggle verification, adapted from Opensky's `app/controls/outcome.js` and
`app/controls/guard.js`, MIT, `saadkamal/opensky` at `6b91746`), wired into `room.rs`, `mac.rs`, `mcp.rs`, `hub.rs` and
`stand.rs`.

- **Single-window ScreenCaptureKit capture:** replaces deprecated `CGWindowListCreateImage` with `SCShareableContent`,
  `SCContentFilter(desktopIndependentWindow:)`, `SCStreamConfiguration` and `SCScreenshotManager` declared directly via
  `objc2` (no new crate or `Cargo.lock` change). Strictly gated behind `CGPreflightScreenCaptureAccess()` so nothing
  ever prompts macOS, and serialized through `FrameGate` so captures never pile up.
- **Hide before sending:** every `get_app_state`, `wait_until`, `list_windows` title, and tool-reply control name masks
  password fields, approval links (single elements and split across neighbouring inline elements), payment card numbers
  (Luhn and grouped), bank account numbers (IBAN, Thai formats and labeled accounts, including split label/value fields
  and adjacent static-text label/value siblings), national IDs (Thai 13-digit mod-11/grouped, SSN and labeled IDs) and
  phone numbers (including Thai-adjacent digits, Thai/fullwidth numerals, Unicode space separators such as NBSP/narrow
  NBSP/figure space, and Unicode dashes/hyphens such as en/em dash and non-breaking hyphen). Whenever a picture is
  produced (`get_app_state` with `"picture": true`, the snapshot key in `snap.rs`, or the ask card's preview for
  `click`, `click_at`, `set_value` or `type_text`), `capture_masked_window_on` binds the walked `AXWindow` root to one
  stable `CGWindowID` (`Desk::capture_rgba_by_number`), verifies live element frames and privacy-relevant AX node state
  before and after capture, paints only the link lines when `AXBoundsForRange` answers (falling back to the whole
  control frame when it does not), runs on-device Apple Vision text and QR barcode recognition (`vision.rs`, `objc2`,
  1-second cap) checking BOTH `LINK_PATHS` approval links and the card/bank/ID/phone patterns over OCR text and
  barcodes as defense in depth, and paints every sensitive control and recognized match with a solid opaque dark
  rectangle (never blurred) while leaving clean windows completely unpainted. Pictures fail closed whenever the
  accessibility tree is empty, truncated at `MAX_NODES` (400) / `MAX_DEPTH` (30), or has unreadable `AXChildren`
  (`Desk::tree_checked`), when element frames cannot be read, when the window changes identity, moves, or mutates
  content during capture, or when the Vision scan fails or exceeds 1 second: no picture is sent. Note: Electron apps
  may omit inner web content from macOS Accessibility unless VoiceOver is active or `AXManualAccessibility` is set
  (which Manut AI does not set); Vision's OCR number/link pass provides defense in depth for visible text on pictures,
  and real-Mac verification on an Electron app remains an owner check.
- **Wait for calm:** when Screen capture is on, `settle.rs` compares small local RGBA captures of the window resolved by
  its live `window_number` (never sent off the Mac) for up to 2 seconds (including capture time) until frames stay quiet
  for 300 ms (filtering blinking carets up to 4 px) and window bounds stop shifting, failing closed if fewer than 2
  frames are compared, capture is unavailable, or frames drop after motion is detected. In that mode `click` and
  `click_at` refuse while the window keeps moving or settling is unavailable (and if Screen capture is revoked mid-step);
  when Screen capture is off at ask time, pixel settling is unavailable and control-place plus window-bounds geometry
  checks still reject shifted targets.
- **Four new tools, one road:** `scroll`, `type_text` (appends to existing text, never replaces, refuses if the field
  changed right up to `begin_mutation`), `wait_until` (read-only poll on an allowed app for an element or masked text,
  capped at 10 s), and `click_at` (global Quartz screen points only for controls not in the tree; always asks and refuses
  unless Screen capture and readable frames provide a masked reticle preview of the spot, and re-verifies title,
  tree controls, password bounds, and masked spot pixels before clicking). Both `scroll` and `click_at` run the single
  fail-closed on-screen occlusion check (`window_at_point`) in `room.rs` at ask time and again right before
  `begin_mutation`; `scroll` also revalidates window title, target `Place`, and control identity. Every write re-checks
  Accessibility and screen lock right before `begin_mutation`, and all seven write tools skip after-action
  window observation when this chat does not have active look permission for the app. Every new tool passes through
  `Room::ask_inner` (`target_app`, `window_of`, `front_not_own`, `own_window` and `Decision::Card(Ask)`), so existing
  and sibling app/window/risk rules cover all 10 tools from one place without a second list.
- **After-action outcome and tree-first pictures:** every write tool watches for up to 1 second (including observation
  and capture work) after running (respecting Stop/TakeOver, resolving the bound target window via one authoritative
  `window_numbers` enumeration without walking refused windows' trees, sanitizing and capping titles, updated labels and
  same-window focus labels through `hide_links` plus numeric masking, matching toggled controls by handle identity, and
  distinguishing failed AX/focus reads from empty windows or confirmed focus loss) and appends a masked summary of what
  changed, or explicitly reports "No visible change" or unconfirmed outcome without repeating itself. `press_key` starts
  with `"Pressed"` only when a change was observed; otherwise it replies `"Sent, and nothing changed. Treat it as not
  done."`. `get_app_state` returns the accessibility tree alone unless the agent explicitly passes `"picture": true`.
- **Menu-matched shortcuts, active-app key delivery, and unified refusals (item 414):**
  - Terminal emulators (`REFUSED_KEY_TERMINALS`: Terminal, iTerm2, Warp, Alacritty, Kitty, Ghostty, WezTerm, Hyper,
    Tabby) refuse `press_key`, `choose_menu_item`, `set_value`, and `type_text` fail-closed at ask and run time (and
    `Mac::key` at the macOS event boundary); Manut AI uses its own gated terminal tool instead. Note: this list covers
    those listed standalone terminal emulators and may not cover every third-party terminal emulator or terminal pane
    embedded inside a code editor or IDE.
  - A `press_key` chord with Cmd, Control or Option checks focused window, own-page, and password-field bounds first,
    then queries `Desk::menu_shortcuts(pid)` (`AXMenuBar` leaf items including the Apple menu via `AXMenuItemCmdChar`,
    `AXMenuItemCmdVirtualKey`, and `AXMenuItemCmdModifiers`, distinguishing an app with genuinely no `AXMenuBar` from an
    unreadable app/menu bar/submenu read, which is treated as truncated). If ANY enabled matching item is in the Apple
    menu or has a blocked effect name, the ask refuses immediately with no card (never falling back to `Target::Key`,
    even with multiple matches or a truncated walk). If the menu walk was truncated or unreadable (500-item cap,
    `MENU_DEPTH`, or AX read error), modified shortcuts fail closed at both ask and run because a blocked menu item
    could own the chord. Otherwise, conversion into a menu choice (no key event posted; card names menu path, shortcut,
    window, and control: `Choose File › Save… (Cmd+S) in TextEdit?`) requires an untruncated menu walk with exactly one
    enabled matching item whose path is valid and unique in the menu bar; at run time `room.rs` re-verifies the app,
    terminal refusal, frontmost app (target app or Manut AI), password focus, bound `Aim` (window and control),
    approved chord match, and menu safety immediately before `begin_mutation`. Explicit `choose_menu_item` applies the
    same terminal, password-field, and focused-window `Aim` checks at ask and right before `begin_mutation`.
  - Keys that stay on `Target::Key` (zero matches, multiple enabled matches, duplicate path, or keys without
    Cmd/Control/Option) disclose on the card that the app will be brought to the front, bring the app forward only from
    Manut AI (refusing if the person switched to a third app), wait up to 0.5 s for activation while exempting only
    Manut's own activation zero-flags transition from C4 take-over, re-verify every bound (including focus, password
    field, `Aim`, layout, terminal refusal, and menu-derived refusals) both before activation and immediately before
    `begin_mutation` (after pre-action observation), and post strictly through `CGEventPostToPid` (never `CGEventPost`)
    only while that app is active (with defensive active-app, terminal, and fail-closed focus/secure-field checks in
    `Mac::key`).
  - Menu items whose own shortcut is in `BLOCKED` or whose title means quit, log out, lock the screen, force quit or
    empty the Trash in any of the five languages are refused before any card and again at run time (telling the person
    they can do it themselves), while open document titles inside the `Window` menu (such as `"Quit plan"`) remain
    selectable when they do not carry a blocked shortcut.
  - The activity step list (`StepRow.tsx`) renders plain localized labels for all ten `mcp__manut-computer__*` tools,
    and stale-card refusals say `"after this card was shown"`.
- **Tests:** `c6_tests.rs` (`fifty_made_up_windows_leave_no_digit_readable_in_picture_or_tree`,
  `unreadable_frames_fail_closed_and_send_no_picture`, `a_moving_window_is_never_clicked`,
  `new_tools_enforce_refusals_cards_and_privacy_bounds`, `the_tree_only_road_finishes_the_ten_sample_jobs`,
  `overlapping_window_blocks_click_at_and_scroll_at_ask_and_run`,
  `duplicate_checkbox_labels_confirm_clicked_control_by_identity`, `truncated_or_empty_tree_refuses_to_send_any_picture`,
  `card_previews_mask_sensitive_payment_fields_even_after_look_redaction`,
  `key_action_observes_focused_target_window_not_last_looked_window`, `click_at_refuses_without_masked_spot_preview`,
  `still_moving_look_refreshes_tree_and_masks_newly_appeared_sensitive_field`,
  `wait_until_hides_approval_links_before_matching`, `scroll_refuses_when_approved_target_moved_before_run`,
  `failed_after_action_tree_read_reports_unconfirmed_instead_of_disappeared`,
  `click_at_fails_closed_when_password_check_cannot_read_tree_or_bounds`,
  `approval_links_painted_in_look_and_snap_and_append_and_rich_replace_cards`,
  `ax_bounds_for_range_paints_only_link_line_and_falls_back_to_whole_control`,
  `vision_error_or_timeout_fails_closed_with_no_picture_in_look_and_snap`,
  `clean_window_comes_back_unpainted_in_look_and_snap`,
  `type_text_settability_selection_restore_and_exact_readback`,
  `sixty_made_up_windows_leave_zero_tokens_readable_in_look_and_snap`,
  `fixture_nstextview_preserves_single_bold_word_with_thai_and_emoji_and_rejects_non_insertable`,
  `cmd_s_turns_into_one_card_and_one_menu_press_with_zero_key_events_across_us_french_and_thai_layouts`,
  `thousand_random_app_switching_orders_never_post_a_key_while_another_app_is_active`,
  `key_that_changes_nothing_never_answers_pressed_and_delayed_change_within_one_second_answers_pressed`,
  `every_blocked_effect_refused_with_no_card_as_key_menu_in_five_languages_and_shortcutless_menu_while_quit_plan_in_window_menu_succeeds`,
  `self_activation_for_key_press_does_not_trigger_c4_take_over`,
  `moved_window_and_control_refusals_say_after_this_card_was_shown`), plus unit and
  no-network-grep tests in `capture.rs`, `privacy.rs`, `vision.rs`, `settle.rs`, `outcome.rs`, `keys.rs`, `room.rs`,
  `snap.rs`, `mcp.rs`, `hub.rs`, `mod.rs` and `preview_view/mac.rs`, and `computerCard.test.ts` / `computer.test.ts` /
  `StepRow.test.tsx`.

## Risk words for controls, menus and keys (item 392)

One shared list (`packages/step-risk/src/words.json`), read by `@manut/step-risk` and at compile time by the desktop
shell (`apps/desktop/src-tauri/src/computer/risk.rs`, with Unicode 18.0 NFC in `computer/nfc.rs`), classifies a
control's name into one of twelve risk classes (`pay`, `delete`, `run`, `install`, `send`, `publish`, `agree`,
`overwrite`, `move`, `record`, `print`, `vague`), `plain`, or `unknown` across Thai, English, Japanese, Korean and
Chinese. Both languages run the same shared table (`packages/step-risk/test/names.cases.json`, 331 names including 168
Thai).

- **Normalization.** Both implementations strip Unicode `Cf` format characters (`room.rs` `FORMAT`) first, apply
  Unicode 18.0 NFC, fold Thai visual look-alikes (`ๅ` into `า` except after `ฤ`/`ฦ`, tone-before-vowel ordering such as
  `ซ้ือ`, duplicate Thai combining marks such as `ส่่ง`), compose split Thai sara am (`\u{0E4D}` with optional Thai tone
  mark then `\u{0E32}`) and doubled sara e (`เเ` into `แ`), convert Thai digits (`๐` to `๙`) to ASCII digits and curly
  apostrophe (`’`) to `'`, and collapse whitespace.
- **Matching.** Unspaced languages (`th`, `ja`, `ko`, `zh`) match inside the name longest word first (with a Thai
  leading-vowel start check so `เปิดบัญชี` does not match `ปิดบัญชี`); English matches whole words case-insensitively
  using ASCII word boundaries (so `Deleteรายการ` and `กดPay` still match). Phrases in `except` (such as `ขนส่ง`,
  `ส่งออก` and `หัก ณ ที่จ่าย`) cancel only matches wholly inside their own span (checked via compacted spans in
  O(log k)), so `ขนส่ง ลบ` stays `delete` and `ยืนยันรายการสั่งซื้อ` stays `pay`. When several risk words match, all
  are kept and the strictest class in `order` leads (`pay`, `delete`, then the others, `vague` last).
- **Fail-closed `plain`.** An empty name, a name longer than `MAX_NAME_CHARS` (16,384 scalar values) or a menu path
  longer than `MAX_MENU_SEGMENTS` (32 segments) is `unknown` before normalization or scanning. Any unlisted script,
  control character, unassigned code point, enclosing/stray combining mark or variation selector not directly following
  an emoji base (when no risk word already matched) is `unknown`, never `plain`. State-toggling controls
  (`nonPlainRoles`: checkboxes, switches, ordinary radio buttons, pop-ups, combo boxes, sliders, steppers) never
  classify as `plain` by word list, and arrow keys on those controls return `unknown`. Menu paths return `plain` only
  when both the leaf item and every parent segment are plain or listed in `plainMenuParents` (so `["Account", "Close"]`
  stays `unknown`). A named tab (`AXTab` or `AXTabButton` subrole), menu-opening control (`AXMenuBarItem`,
  `AXMenuButton`), scroll bar (`AXScrollBar`), row (`AXRow`, `AXTableRow`, `AXOutlineRow`) or disclosure triangle
  (`AXDisclosureTriangle`) with supported characters and no risk word follows rule 4c (`plain`); any other action
  control is `plain` only when every word of its name is on the `plain` list with no unlisted words, digits or currency
  signs.
- **No ask changes.** The shell attaches the class as optional `risk` on `tool.computer` (`Shown` in `room.rs`) for
  click (`click` and `click_at`), menu and key asks (`look`, `set`, `append`, `replace` and `scroll` omit it). The
  page's reader (`computerAsk.ts`) ignores unknown fields, card wording stays unchanged, and every write still asks on
  its card once.

## Needs the owner

- **The suggested keys.** ⌃⌥⌘M is the suggestion (no shortcut macOS answers on this Mac, and three modifiers keep it out
  of apps' menus). Another default is a one-line change (`snap.rs` `SUGGESTED`).

- **A Developer ID signature** (item 63's Apple secrets), so both permissions survive updates.
- **Which agents get it.** Only Claude Code chats (Buddy's and Kit's) have it: their asks are cards the shell sees.
  Codex and the ACP agents' chats, and terminal sessions, have no computer use yet.
- **Real-Mac verification of ScreenCaptureKit, new tools, and shortcuts.** Checks 24 to 28 above and 29 to 31 below verify live macOS
  behavior (tests use the fake desk `stand.rs` and never click or focus the owner's real windows):
  29. Run `tests/fixtures/computer_fixture.swift --shortcut-proof` (inactive vs `--activate`) with `Mac::key` posting
      `Cmd+S` and `Return` to confirm what an inactive vs active macOS app receives.
  30. In TextEdit, verify `Cmd+S` opens the Save sheet (through the matched `File › Save…` menu item) and `Cmd+A`
      selects the text.
  31. Verify `choose_menu_item` refuses `TextEdit › Quit TextEdit` with no card while allowing a document named
      `"Quit plan"` in the `Window` menu.
