# The iOS app: the design pass (item 166, 29 Nov 2026)

The owner's goal (28 Nov): the code mode on macOS first, then iOS. This answers the questions in `docs/paradev-parity.md`,
"What a design for the iOS app should decide", with the lead's recommendation for each. The choice of app, the store
accounts and signing are the owner's (item 111e). Claims marked *spike* are not yet checked against the platform and are
the first things a spike tries.

## What the phone is

The phone is a client of the person's Mac, not a second place where agents run: it watches lanes and asks, answers them
with its passkey, and is told when something needs the person. That is what the installed web app already does ("Your
Mac", `apps/web/src/app/mac/`, items 78 to 78f and 108b): it pairs by a QR code, keeps a device key and a passkey, talks to
the Mac through the relay over the end-to-end channel (`packages/remote-channel`), gets content-free Web Push, and has a
Practice mode with a pretend Mac. Every road below starts from that.

## The recommendation in short

1. **Now:** the installed web app stays the iPhone app for the pilot. It needs no store account and is already built.
2. **When a store app is wanted** (Live Activities, widgets, a listing): Tauri 2's iOS target hosting the web app's own
   Your Mac pages, with small Swift plugins for the Keychain, passkeys, push and, later, Live Activities. The channel,
   the pages and their tests carry over unchanged.
3. **Not chosen:** Expo or React Native (Paradev's road: the pages written again and a crypto dependency for the channel),
   a Swift app (everything written again), and Rune (pre-release; the channel ported to Rust; a Swift shell still owns
   the app's life; `docs/decisions/2026-11-28-rune-review.md`).

## The eleven questions

| # | Question | Recommendation | Why |
| --- | --- | --- | --- |
| 1 | Which app | The installed web app now; Tauri 2's iOS target hosting the Your Mac pages for the store app | The pages, the channel and Practice mode exist and are tested; Tauri is already the desktop's shell, so one toolchain. A native rewrite buys nothing the phone needs today |
| 2 | The channel and the phone's keys | The channel runs as it is in the web view (Web Crypto; *spike*, checked on 3 Dec by item 240, below: `crypto.subtle` is in Tauri's iOS web view and its custom scheme counts as a secure context). The device key moves from IndexedDB to the Keychain, readable only when unlocked on this device and only after Face ID, unwrapped into a non-extractable key at launch | The key is the phone's authority over the Mac: the Keychain behind Face ID is stronger than a web view's storage, and the channel's code need not change |
| 3 | Passkeys | The same relying party as the web app, through associated domains, so the person's passkey works in the app; the app pairs once as a new device (a new device key), since the web app's key cannot leave its storage. *Spike*: whether passkeys run from the web view itself or need a Swift plugin calling AuthenticationServices | One passkey per person keeps "who answers" the same person; a new device key keeps each device revocable on its own, as part 11's levels are per device |
| 4 | Push | APNs from the business's developer account, with no content ("Your Mac needs you", and a count at most), sent by the relay, which keeps only the device's push token; as Web Push is today (item 78d), within the threat model's push rows (RT-11, RT-12) | The relay never sees what a chat says; a push that carries no words leaks nothing a lock screen should not show |
| 5 | Live Activities and widgets | Later, and counts and status words only (Needs you 2, Working 1), updated by the app itself while it runs or is refreshed in the background; no relay-driven content | Pushing their content through the relay would need the Mac to tell the relay what is happening in clear; the app can read it over the channel itself |
| 6 | What the phone may do | Watch and Answer, as 108b built; diffs and files read-only and masked as a later item; a merge from the phone only as one ask with its passkey at Manage, and later still; never Work or Terminal from the phone in the first app | Answering asks is what the phone is for; the rest waits for the desktop's own review to settle (146, 167h) |
| 7 | What is kept on the phone | Nothing of a chat: read over the channel, held in memory, gone when the app closes, as the web app does | A lost phone then holds no shop's words; Paradev's AsyncStorage cache is the road not taken |
| 8 | Lowest iOS, and the iPad | iOS 17 (passkeys from 16, Web Push from 16.4, Live Activities from 16.1; 17 leaves room for push-started activities later, *spike*); the iPad uses the same single column, wider, with a split view later | Paradev needs 26, which would leave many phones out; nothing in the plan needs more than 17 |
| 9 | How App Review tries it | Practice mode with a pretend Mac from the pairing screen ("Try without a Mac"), as the web app's Practice mode already does | A reviewer then needs no Mac and no account, and sees every state; Paradev's review host is a machine to run and keep |
| 10 | Listing, signing, Android | The business's developer account (the owner has an organization's); signing and notarization secrets in GitHub's own secrets as the desktop's are; Android later, from the same Tauri project, when the owner wants it | Item 111e is the owner's; one project for both phones keeps the cost down |
| 11 | Words | English first, copied into ja, ko and zh, Thai when the owner unparks it | The owner's rules of 25 and 27 Nov |

## What the owner chooses (item 111e)

- Whether to make a store app at all now, or keep the installed web app through the pilot (the lead's recommendation:
  keep it until Live Activities or a listing are wanted).
- If yes: Tauri 2's iOS target (recommended), and the developer account to sign with; the lowest iOS version (17
  recommended); whether Android comes in the same step.

## If the owner says yes: the first steps

1. A spike in a branch of its own: Tauri 2's iOS target showing the Your Mac pages in the simulator, the channel's tests
   in that web view, a passkey through associated domains, and the device key in the Keychain behind Face ID. It answers
   every *spike* mark above, and adds no dependency until the owner's yes.
2. Then the app: pairing as a new device, Answer with the passkey, content-free APNs through the relay, Practice mode for
   review; Live Activities and widgets after.

## The spikes (item 240, 3 Dec 2026)

The owner said yes on 3 Dec (item 111e). Item 240 ran the web view's spikes in the iOS Simulator on the Paradev Mac
(Xcode's iOS 27.2 runtime, an iPhone 18 Pro) with Tauri 2.12.7, the desktop's version, and again with Tauri 2.13.0 once
item 204 moved the desktop to it. The spike page
(`apps/phone/spike/checks.ts`) runs the channel's own code, not a copy, and reports each result to the shell, which
writes it to the Simulator's log; `node apps/phone/scripts/ios-sim.mjs --spike` builds it, runs it and prints the lines.
The same checks run in Node under vitest (`apps/phone/test/spike.test.ts`), so a failure in the web view would be the
web view's. All pass:

| Spike | Result | How it was checked |
| --- | --- | --- |
| Web Crypto in the web view | Passes | The page reads `crypto.subtle` (`importKey` and the rest) and `crypto.randomUUID`; every check below then uses them |
| The custom scheme as a secure context | Passes | The page's origin is `tauri://localhost` and `window.isSecureContext` is true there |
| The channel's handshake | Passes | A whole pairing between the phone's side and the channel package's own Mac side (`macPairing`): the code read from its link, the commit, the proofs, the four digits, and the grant sealed over the pairing channel. Then a session opened with K (`startSession`, `acceptSession`), a 28,000-character Thai record sealed to the Mac and a reply back, K imported as a key that cannot be exported (the export is refused), and one decision answered with a passkey-shaped ES256 assertion that the Mac's own `DecisionChallenges.verify` accepts |
| Practice mode's pretend Mac | Passes | The shared client (`Machines`) against the web app's `practiceBackend`: pair with the four digits and the pretend passkey, see three chats, open one, Allow once, and see the ask settle as allowed |

Not checked by item 240, and why:

- A passkey through associated domains (question 3). It needs the owner's Apple team ID in the app's entitlements and in
  `apple-app-site-association` on manut.xyz (item 243). The page's origin is `tauri://localhost`, which is not the
  passkey's relying party, so the web view's own `navigator.credentials` cannot make or use the web app's passkey: item
  243's road is a small Swift plugin calling AuthenticationServices for `manut.xyz`. Until then the app says passkeys
  are not available here, and pairing stops before the code is spent.
- The device key behind Face ID on a real iPhone. The Keychain plugin's logic is tested on this Mac with `swift test`
  against a stand-in for the Keychain (`apps/phone/src-tauri/vault/core`, nine tests), and the plugin itself runs in the
  Simulator: the app's first read of its empty item there opens on the pairing screen (the tour, `ios-sim.mjs --tour`).
  Face ID, the item's access control and a phone with no passcode need a real iPhone and the owner's signing (item 243).
- iOS 17 itself. This Mac has only the iOS 27.2 Simulator runtime; an older one is a download in Xcode's settings when
  the owner wants that check. The app declares iOS 17 as its lowest.
