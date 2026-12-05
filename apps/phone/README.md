# apps/phone

Manut AI for the iPhone and the iPad (item 240, `docs/ios-design.md`): Tauri 2's iOS target hosting the web app's Your
Mac pages (`apps/web/src/app/mac`) and the phone channel as they are, imported from where they live rather than
copied. What the app adds is small: its frame, which opens on the chat with a drawer for everything else and each
approval as a bottom sheet (`src/frame`, item 330), Practice mode's door (`src/PhoneApp.tsx`), the paired Macs kept in
the iOS Keychain behind Face ID (`src-tauri/vault`, `src/keychain.ts`), Apple's notifications and the Live Activity on
the Lock Screen and in the Dynamic Island (`src-tauri/push`, `src/nativePush.ts`, the widget extension
`src-tauri/gen/apple/ManutActivity`; items 241 and 242), and its floor of Watch and Answer under every session
(`src/answerOnly.ts`). It is one project for the iPhone and the iPad now and for Android later (item 244), so
it is named for the device's role, not one platform.

## What is where

| Path | What it is |
| --- | --- |
| `src/main.tsx` | The page: the kit's styles, the bundled fonts, the app's setup, and the spike or tour builds' switches |
| `src/PhoneApp.tsx` | The app's one screen: the frame over the paired Macs, "Try without a Mac", Leave practice, Unlock after Face ID was closed |
| `src/frame/` | The chat-first frame (item 330, `docs/design/redesign/flows/machines.md`): `PhoneFrame.tsx` (what opens first, the top bar, the pages, the sheet's rules), `ChatPage.tsx` (one chat with its states, asks, working line, Stop and the locked box), `AskSheet.tsx` (an approval as a bottom sheet: closing is never an answer), `Drawer.tsx` (Manut, Needs you, the chats by day, More; a tablet keeps it beside the page), `Pages.tsx` (Manut's greeting, Needs you, the notes on a Mac that is away, being checked or switched off, More), `model.ts` (the rules without the drawing: the first chat, the all-clear rule, which approval is the sheet's next, swipes), `hooks.ts` (the clock, the keyboard's inset, the tablet, one finger's swipe), `Face.tsx` and `icons.tsx` (the family's faces from `packages/faces` and the frame's own SVGs), and `frame.css` (the kit's variables only: 44 point targets, the keyboard and safe areas, no keyframes; the iPad's one column) |
| `src/setup.ts` | The API the build may reach, the name the app pairs by, the live backend and Practice mode's pretend Mac |
| `src/keychain.ts` | The vault the shared client asks for, over the plugin's one Keychain item, in the desktop's record format |
| `src/nativePush.ts` | The shared client's `NativePush` over the push plugin: the device token and the Live Activity's tokens for the Mac, and the app's own activity on iOS 17.0 and 17.1 |
| `src/haptics.ts` | The haptics the shell's screens will call (item 347): `impact`, `notification`, `selection`, none under reduced motion or while busy, never throwing and never awaited. A haptic follows what happened and never stands in for it |
| `src/scanner.ts` | The camera QR reader (item 347): `nativeScanner()` (`available`, `scan(signal)`) and `pairingFromScan`, the one place a scanned text is read, by `readPairingLink`. Wired into no screen yet (items 336 and 339) |
| `src/answerOnly.ts` | Watch and Answer only (the design's question 6), at the one road every request takes |
| `src/passkeys.ts` | The passkey seam that item 243 fills |
| `src/strings.ts` | The app's words, and the pages' few words about a browser or a tab said for the app |
| `src/tour.ts` | The Simulator tour's taps (pairing, Practice, the sheet, the chat, the drawer, Needs you, More) and its Live Activity stops (a build made with `VITE_PHONE_TOUR=1` only) |
| `spike/` | Item 240's spikes: Web Crypto, the secure context, the channel's handshake and Practice mode in the iOS web view |
| `src-tauri/` | The Tauri shell: `tauri.conf.json` (the content policy, iOS 17), `capabilities/default.json`, and `gen/apple`, the Xcode project, with its `Info.plist`, entitlements and icon set |
| `src-tauri/vault/` | The Keychain plugin: the crate (`src`, `build.rs`, `permissions`), its Swift plugin (`ios`) and the Keychain logic as a Swift package of its own (`core`), tested on any Mac |
| `src-tauri/push/` | The push plugin (items 241 and 242), laid out as the vault is: Apple's registration and ActivityKit's tokens in its Swift plugin (`ios`), and PushCore (`core`), the activity's content, words and token forms, which the widget extension links too |
| `src-tauri/haptics/` | The haptics plugin (item 347), laid out as the push plugin is: UIKit's generators in `ios`, and HapticsCore (`core`), the choices and the Reduce Motion rule behind a protocol, tested with `swift test` |
| `src-tauri/scanner/` | The camera reader plugin (item 347): an `AVCaptureSession` reader with Cancel in `ios`, and ScannerCore (`core`), the text rule (empty, longer than a pairing link, the first of several) and the answer shapes. `NSCameraUsageDescription` is in `gen/apple` |
| `src-tauri/gen/apple/ManutActivity/` | The Live Activity's widget extension (`co.gogocash.gogocode.liveactivity`): its Lock Screen and Dynamic Island layouts |
| `src-tauri/gen/apple/LiveWords/` | The activity's words in the app's four languages, written from the dictionaries by `test/liveWords.test.ts` (`UPDATE_LIVE_WORDS=1`) |
| `scripts/ios-sim.mjs` | Builds for the Simulator, runs the app, the spikes or the tour there, and keeps screenshots |
| `scripts/app-icon.mjs` | Draws the icon set opaque, as the App Store requires, after `tauri icon` |

## Run it

```bash
pnpm --filter @manut/phone test                              # vitest, in jsdom
pnpm --filter @manut/phone typecheck
(cd apps/phone/src-tauri/vault/core && swift test)          # the Keychain logic, against a stand-in Keychain
(cd apps/phone/src-tauri/push/core && swift test)           # the Live Activity's content, words and token forms
node apps/phone/scripts/ios-sim.mjs --tour                   # build, run in the iPhone Simulator, screenshot each stop
node apps/phone/scripts/ios-sim.mjs --tour --no-build --device "iPad Air 11-inch (M4)"
node apps/phone/scripts/ios-sim.mjs --spike                  # the spikes, in the Simulator's web view
```

The script builds a debug app for the Simulator only (`pnpm tauri ios build --debug --target aarch64-sim --ci`) and
needs Xcode and Rust's `aarch64-apple-ios-sim` target. Set `CARGO_TARGET_DIR` to keep the build's folder where you want
it. `VITE_API_ORIGIN` names the API a build reaches (https on manut.xyz or a name under it); without one the app shows
Practice mode only, and the tour builds for the dev API. Nothing here signs the app or installs it on a phone.

The tour ends with the Live Activity: no ActivityKit push reaches a Simulator, so it asks the push plugin for the app's
own activity (`preview`, compiled for the Simulator alone), and the script shows it from the Settings app's screen,
compact and then expanded. After changing `gen/apple/project.yml`, run `xcodegen generate` in `gen/apple` with an empty
`Externals` and `assets` folder there if a build has not made them.

The app shares GoSpark's bundle ID (`co.gogocash.gogocode`). On a Simulator that already had another app under that ID,
the build installed over it never put its window on screen (3 Dec 2026): uninstall it first
(`xcrun simctl uninstall <device> co.gogocash.gogocode`). The tour fails when the page has no size or is not visible,
since the page answers its taps either way.

## What waits for the owner's Apple account (item 243)

- **Signing.** The app ships as the next iPhone version of GoSpark's App Store record (the owner, 3 Dec 2026): bundle
  ID `co.gogocash.gogocode`, team `N66J8AA6TA` (GOGO HOLDING (THAILAND)), in `tauri.conf.json`; the Simulator needs
  neither. That App ID has Sign in with Apple today; the owner turns on Push Notifications and Associated Domains
  (`docs/owner-setup.md`, step 3). The first upload's version must be above GoSpark's 1.1.1.
- **Passkeys.** The associated-domains entitlement (`webcredentials:` the API's host), `apple-app-site-association` on
  manut.xyz naming the app by team ID, and a small Swift plugin answering `create` and `get` through
  AuthenticationServices in place of `noPasskeysYet`. Until then a pairing stops with `no_passkeys` before the code is
  spent.
- **The API's health answer for the app's origin.** `/v1/health` sends no CORS header for `tauri://localhost`, so the
  relay's switch reads as unknown; add the origin there, or read it through the shell.
- **A phone with no passcode.** The Keychain item asks for Face ID or the passcode, so such a phone cannot keep a
  pairing; check before pairing (`LAContext.canEvaluatePolicy(.deviceOwnerAuthentication)`) and say so.
- **A real iPhone.** Face ID, the item's access control and the cover in the app switcher, on a device.
- **Opening the app by a pairing link**, which also needs associated domains.

- **Push on a real iPhone (items 241 and 242).** The APNs key (`docs/owner-setup.md`, step 8) and the relay's switch;
  then the device token, the activity's tokens and the activity itself, which no Simulator can receive. The widget
  extension needs no capability of its own, and automatic signing registers its identifier.

## CI

The phone's tests run in CI's web job. CI builds no iOS app: a macOS runner could (it has Xcode and the Simulator's
SDK), at no money on this public repository's standard runners, but it would take one of the macOS places the
desktop's Rust tests already queue for, and those runners did not start at all on 2 Dec (item 201). The decisions file
(`docs/decisions/240-iphone-app.md`) says when one is worth adding.
