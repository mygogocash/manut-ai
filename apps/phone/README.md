# apps/phone

Manut AI for the iPhone and the iPad (item 240, `docs/ios-design.md`): Tauri 2's iOS target hosting the Your
Mac pages (`packages/mobile-ui/src/mac`, which the web app draws too) and the phone channel as they are, imported from where they live rather than
copied. What the app adds is small: its frame, which opens on the chat with a drawer for everything else and each
approval as a bottom sheet (`src/frame`, item 330), Practice mode's door (`src/PhoneApp.tsx`), the paired Macs kept in
the iOS Keychain behind Face ID (`src-tauri/vault`, `src/keychain.ts`), Apple's notifications and the Live Activity on
the Lock Screen and in the Dynamic Island (`src-tauri/push`, `src/nativePush.ts`, the widget extension
`src-tauri/gen/apple/ManutActivity`; items 241 and 242), and its floor of Work at most, never Terminal or Manage, under every session
(`src/grantFloor.ts`). It is one project for the iPhone and the iPad now and for Android later (item 244), so
it is named for the device's role, not one platform.

## What is where

| Path | What it is |
| --- | --- |
| `src/main.tsx` | The page: the kit's styles, the bundled fonts, the app's setup, and the spike or tour builds' switches |
| `src/PhoneApp.tsx` | The app's one screen: the frame over the paired Macs, "Try without a Mac", Leave practice, Unlock after Face ID was closed |
| `src/host.tsx` | The app's `MobileHost` (item 335b): the shared chat-first frame from `@manut/mobile-ui/frame` (`packages/mobile-ui`, whose README says what each file is), with the web's Your Mac tab as the page it shows before pairing and on More, drawn from this app's words, backend and Practice mode |
| `src/setup.ts` | The API the build may reach, the name the app pairs by, the live backend and Practice mode's pretend Mac |
| `src/keychain.ts` | The vault the shared client asks for, over the plugin's one Keychain item, in the desktop's record format |
| `src/prefs.ts` | Strictly allowlisted non-secret UI preferences over the `manut-prefs` UserDefaults plugin (item 335c), with an in-memory fallback in Practice mode and jsdom |
| `src/nativePush.ts` | The shared client's `NativePush` over the push plugin: the device token and the Live Activity's tokens for the Mac, and the app's own activity on iOS 17.0 and 17.1 |
| `src/grantFloor.ts` | Work at most (start a chat, send) where the Mac gives it, never Terminal, Manage or what stays on the machine (item 342, Gate G4), at the one road every request takes |
| `src/voice.ts` | The phone's voice (item 346a): `@manut/voice`'s Ears and Mouth over the voice plugin, which the host hands the views as `MobileHost.voice` |
| `src/haptics.ts` | The haptics the shell's screens will call (item 347): `impact`, `notification`, `selection`, none under reduced motion or while busy, never throwing and never awaited. A haptic follows what happened and never stands in for it. The phone's host gives it to the frame (item 347b): success or warning when the Mac settles or refuses an answered ask, a tick on a page change |
| `src/scanner.ts` | The camera QR reader (item 347): `nativeScanner()` (`available`, `scan(signal)`) and `pairingFromScan`, the one place a scanned text is read, by `readPairingLink`. `pairingScanner` adapts it to the pairing screen's `Scanner` (item 347b), and the phone's host gives it to the Your Mac page |
| `src/api.ts` | The page's side of the API plugin (item 341a): `request`, `clear` and `signedIn`, the web app's `/v1/web/*` contract with no host, header or cookie in the page, and `phoneTransport`, the shared cloud client's transport over it (item 341c), through which the account card on the pairing screen and More signs in, lists the workspaces and signs out |
| `src/passkeys.ts` | The passkey seam that item 243 fills |
| `src/strings.ts` | The app's words, and the pages' few words about a browser or a tab said for the app, with the desktop's `mfeed` area for Home's feed card (item 341e) |
| `src/tour.ts` | The Simulator tour's taps (pairing, Practice, the sheet, the chat, the drawer, Needs you, More) and its Live Activity stops (a build made with `VITE_PHONE_TOUR=1` only) |
| `spike/` | Item 240's spikes: Web Crypto, the secure context, the channel's handshake and Practice mode in the iOS web view |
| `src-tauri/` | The Tauri shell: `tauri.conf.json` (the content policy, iOS 17), `capabilities/default.json`, and `gen/apple`, the Xcode project, with its `Info.plist`, entitlements and icon set |
| `src-tauri/vault/` | The Keychain plugin: the crate (`src`, `build.rs`, `permissions`), its Swift plugin (`ios`) and the Keychain logic as a Swift package of its own (`core`), tested on any Mac |
| `src-tauri/prefs/` | The non-secret UI preferences plugin (item 335c), laid out as the vault is: UserDefaults persistence in its Swift plugin (`ios`) without touching Keychain or Face ID, and PrefsCore (`core`), the allowlist validator and JSON codec, tested on any Mac |
| `src-tauri/push/` | The push plugin (items 241 and 242), laid out as the vault is: Apple's registration and ActivityKit's tokens in its Swift plugin (`ios`), and PushCore (`core`), the activity's content, words and token forms, which the widget extension links too |
| `src-tauri/voice/` | The voice plugin (item 346a), laid out as the vault is: `SFSpeechRecognizer` and `AVSpeechSynthesizer` in its Swift plugin (`ios`), and VoiceCore (`core`), the languages, permissions, route and turns, tested on any Mac (`docs/voice.md`, "The phone and the web") |
| `src-tauri/haptics/` | The haptics plugin (item 347), laid out as the push plugin is: UIKit's generators in `ios`, and HapticsCore (`core`), the choices and the Reduce Motion rule behind a protocol, tested with `swift test` |
| `src-tauri/scanner/` | The camera reader plugin (item 347): an `AVCaptureSession` reader with Cancel in `ios`, and ScannerCore (`core`), the text rule (empty, longer than a pairing link, the first of several) and the answer shapes. `NSCameraUsageDescription` is in `gen/apple` |
| `src-tauri/api/` | The API plugin (item 341a, `docs/decisions/341a-phone-api.md`), laid out as the vault is: the crate checks the build's `VITE_API_ORIGIN` and hands it to the Swift plugin (`ios`), and ApiCore (`core`) holds which requests may leave the phone, the cookie jar the page never sees, its Keychain item (`xyz.manut.ios.api`) and the URLSession that follows no redirect |
| `src-tauri/offline/` | The sealed offline copy plugin (item 345, `docs/decisions/345-offline-cache.md`), off until the person turns it on in Settings › Storage, laid out as the vault is: the thin Swift plugin (`ios`) and OfflineCore (`core`): AES-256-GCM bound to the person and workspace, the key's Keychain item (`offline-copy-key`, this device only, Face ID), the 11 MiB cap that drops the oldest first, and the switch. The page's side is `src/offline.ts` |
| `src-tauri/gen/apple/ManutActivity/` | The Live Activity's widget extension (`co.gogocash.gogocode.liveactivity`): its Lock Screen and Dynamic Island layouts |
| `src-tauri/gen/apple/LiveWords/` | The activity's words in the app's four languages, written from the dictionaries by `test/liveWords.test.ts` (`UPDATE_LIVE_WORDS=1`) |
| `scripts/ios-sim.mjs` | Builds for the Simulator, runs the app, the spikes or the tour there, and keeps screenshots |
| `scripts/app-icon.mjs` | Draws the icon set opaque, as the App Store requires, after `tauri icon` |

## Run it

```bash
pnpm --filter @manut/phone test                              # vitest, in jsdom
pnpm --filter @manut/phone typecheck
(cd apps/phone/src-tauri/vault/core && swift test)          # the Keychain logic, against a stand-in Keychain
(cd apps/phone/src-tauri/prefs/core && swift test)          # non-secret UI prefs allowlist and codec, against a stand-in store
(cd apps/phone/src-tauri/push/core && swift test)           # the Live Activity's content, words and token forms
(cd apps/phone/src-tauri/voice/core && swift test)          # voice's languages, route, turns, and that it records nothing
(cd apps/phone/src-tauri/api/core && swift test)            # the API pipe's rules, cookie jar and URLSession, offline
(cd apps/phone/src-tauri/offline/core && swift test)        # the offline copy's seal, key, cap and switch, against stand-ins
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
