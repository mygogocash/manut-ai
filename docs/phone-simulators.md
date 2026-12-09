# Phone simulators in the app (item 110)

The design for plan item 110 (`docs/plan.md`; `docs/t3code-parity.md`, "Other machines"): an iPhone simulator or an
Android emulator on this Mac, shown in the app and on a paired phone, and only when Xcode's or Android's tools are on this
Mac. It builds on item 108's pictures (`docs/multi-machine.md`, part 7, "What 108g built"), which this item points at a
simulator's screen instead of a preview's window, and on item 78's channel (`docs/remote-access.md`). The decisions are in
`docs/decisions/110-phone-simulators.md`.

Item 79 had said not planned to "a pool of device simulators", another company's hosted service. This is not that: the
simulators are the person's own, on their own Mac, run by Apple's and Google's own tools, and nothing is hosted.

## What a person sees

**In the app.** The Code page has a band, Phone simulators, closed until the person opens it. Nothing runs before then.

- With neither tool on this Mac, one line says so: phone simulators need Xcode (for iPhone) or Android Studio (for
  Android), and neither is installed. Nothing else is offered.
- Open, it lists this Mac's iPhone simulators (from Xcode) and Android virtual devices (from Android Studio), each with
  its system and whether it is off, starting, on or stopping. A tool that is installed but cannot list its devices says
  so in one line (Xcode not yet set up is the usual reason); a tool with no devices says where to add one.
- **Start** starts one, with no window: Simulator.app does not open and the emulator draws no window of its own. **Show**
  shows its screen in the band, a new picture about every second while the band is open and the app is in front.
  **Shut down** stops it. **Erase** (only while it is off) takes it back to new: an iPhone simulator's contents and
  settings, or an Android device's data, which then starts fresh.
- On an Android device the person can tap the picture and type into it. An iPhone simulator is pictures only: Apple's
  `simctl` has no command for a tap or a key (below).
- While a paired phone holds Take control of a simulator, the band says so beside it.

**On a paired phone** (with Work, `docs/multi-machine.md` part 11): the machine's page lists the same simulators with
Start and Shut down, and Show opens 108g's picture screen on one that is on. For an Android device, Take control lets the
person tap and type as on a preview; for an iPhone simulator the screen offers no control. Erase stays on the Mac.

## What is found, and how

Nothing is run to find the tools: a tool counts as installed when its program files are there. This matters because
`/usr/bin/xcrun` is a stub on a Mac without developer tools, and running it opens macOS's "install the command line
developer tools" dialog. So the app never runs `xcrun`; it runs `simctl` itself, by its full path, with `DEVELOPER_DIR` set
to the folder it was found in.

- **Xcode**: the first of these folders that holds `usr/bin/simctl` as a program: `DEVELOPER_DIR` when it is an absolute
  path, the folder `/var/db/xcode_select_link` points at (what `xcode-select -s` sets), then
  `/Applications/Xcode.app/Contents/Developer` and `/Applications/Xcode-beta.app/Contents/Developer`. The command line
  tools alone (`/Library/Developer/CommandLineTools`) have no `simctl`, so they do not count.
- **Android**: the first of `ANDROID_HOME`, `ANDROID_SDK_ROOT` (both absolute) and `~/Library/Android/sdk` (where
  Android Studio puts it on a Mac) that holds both `emulator/emulator` and `platform-tools/adb` as programs. An app
  started from the Dock has no shell's environment, so on most Macs it is the last one.

## The commands

Read on this Mac on 2 Dec 2026 from each tool's own help: Xcode 27.2's `simctl help` and `simctl help <subcommand>`
(CoreSimulator-1174.21), the Android emulator 37.3.10.0's `emulator -help`, `-help-port` and `-help-camera-back`, and adb
1.0.41 (37.0.3)'s `adb help`. What runs inside an Android device (`screencap`, `input`) and the emulator console's
commands cannot be read without a running device, so they were read from AOSP's own source (`cmds/screencap/screencap.cpp`
and `services/core/java/com/android/server/input/InputShellCommand.java`, `main`) and from Android's emulator console
page. Every program is run with no shell, nothing on its standard input, a deadline and a cap on what is read
(`tasks.rs`'s runner).

| What | iPhone simulator | Android device |
| --- | --- | --- |
| List | `simctl list --json devices available` | `emulator -list-avds`, then `adb devices`, then `adb -s <serial> emu avd name` for each serial `emulator-<n>` |
| Start | `simctl boot <udid>` | `emulator -avd <name> -no-window -no-audio -no-boot-anim -camera-back emulated -camera-front emulated -no-metrics`, left running on its own |
| Picture | `simctl io <udid> screenshot --type=png -` | `adb -s <serial> shell -n -T screencap -p` |
| Tap | none | `adb -s <serial> shell -n -T input tap <x> <y>` |
| Type | none | `adb -s <serial> shell -n -T input text '<text>'` |
| Shut down | `simctl shutdown <udid>` | `adb -s <serial> emu kill` |
| Erase | `simctl erase <udid>` | `emulator ...` as Start, with `-wipe-data` |

Why each is as it is:

- **Only simulators.** `simctl` reaches simulators alone. An Android serial is used only when its emulator console
  answers `avd name` with one of this Mac's virtual devices, so a phone plugged in over USB (whose serial is not
  `emulator-<n>`, and which has no console) is never listed or touched. `devicectl`, Apple's tool for real devices, is
  never run.
- **iPhone devices** are those under an iOS runtime (`com.apple.CoreSimulator.SimRuntime.iOS-<major>-<minor>`, shown as
  "iOS 27.2"); watchOS, tvOS and visionOS simulators are left out of this first version. Of `simctl`'s JSON only each
  runtime's name and each device's `udid`, `name`, `state` and `isAvailable` are read (field names read on this Mac's own
  answer); its paths (`dataPath`, `logPath`) are never kept. A `udid` must be an upper-case UUID, so it can never be
  `booted` or `all`, the two words `simctl` reads as many devices. `Booted` is on, `Shutdown` off, `Booting` starting,
  `Shutting Down` stopping, and any other word is busy, which offers nothing.
- **Android names** must be letters, digits, `.`, `_` and `-`, not starting with `-`, at most 100 characters, so a name
  can never be read as one of the emulator's options. Running is `adb devices`'s `device`; `offline` is starting; a
  device this app started in the last three minutes that adb does not list yet is starting too, until its emulator ends
  (the app watches the process it started, so one that fails at once is off again at once).
- **Never off on a guess.** Start and Erase (which wipes) are offered only for a device that is off, so off must be
  known: when `adb devices` does not answer, Android's tool has failed and lists nothing; when an emulator runs whose
  console does not say which device it is, or more emulators run than the 16 console ports allow, every device it could
  be is busy until that is settled.
- **No window, no sound, no camera, no telemetry.** `-no-window` keeps the emulator off the screen. `-no-audio` keeps it
  away from the Mac's microphone and speakers, and `-camera-back emulated -camera-front emulated` from its camera (a
  device can be set to use `webcam0`), so starting one never raises a macOS permission prompt. `-no-metrics` turns off its
  usage reports to Google. An iPhone simulator has no camera; an app in it that asks for the microphone would make macOS
  ask the person, which nothing here can prevent (below).
- **A picture is a PNG.** `simctl` writes one to its standard output for `-` (its help: "use "-" for stdout"). `screencap
  -p` writes one to standard output when no file is named, and may print a warning around it (a device with several
  displays), so the first whole PNG in the output is taken, as T3 Code's `extractPng` does (MIT, `pingdotgg/t3code` at
  `1194aa4d`). `adb shell` runs without a terminal when its own input is not one, and `-T` says so outright, so the bytes
  come through unchanged; `exec-out`, which other tools use, is not in this adb's help, so it is not used. On a Mac the
  PNG is scaled so its longer side is at most 1,280 pixels with 108g's ImageIO encoder (`preview_view/mac.rs`), which
  keeps a phone screen near half a megabyte for the relay's 32 KiB parts; elsewhere a PNG within 108g's caps (4 MiB,
  4,096 pixels a side) is passed as it is and a larger one refused.
- **Taps and typing.** A tap's place comes as a fraction of the picture (108g's `click`), and is turned into the device's
  own pixels from the size of the last screenshot taken of it, before scaling; with no screenshot yet it is refused.
  `adb shell` joins its words and hands them to the device's shell unquoted, so each word is quoted as T3 Code does
  (`androidShellWord`: a plain word as it is, any other in single quotes). `input text` takes one argument and types it
  with the virtual keyboard's key map, which has no key for a Thai letter or an emoji (the source has no fallback), so
  only printable ASCII is taken, and anything else is refused before anything runs. Within one argument it reads `%s`
  as a space, so a text is split between a `%` and an `s` that follows it, each part its own `input text`, all in one
  `adb shell` call joined by `&&` (the device stops at the first that fails, and the typing is bounded as one), and what
  the person typed arrives exactly. A text of more than eight parts (more than seven `%s`) is refused as too long; the
  band and the phone count them before sending (`simTextRefusal`) and say so in their own words (item 110a). One input at
  a time for each device, and none while it starts, shuts down or is erased. The whole input, its check included, is bounded by 15
  seconds, so the answer comes inside a phone's 20; with under two seconds left after the check nothing is sent. Typing
  that reached adb and did not finish is `uncertain`, not "not delivered": the band and the phone say some of it may have
  arrived and to look at the screen before sending it again.
- **A serial is asked again before it is used.** A serial is an emulator's console port, which another device takes once
  this one stops (stopped from Android Studio, say). So the serial remembered from the newest listing is asked `avd name`
  as the last thing before every picture, tap, typing and shut down; one that names another device is forgotten and
  refused until a listing finds the device again (a picture or an input never lists, so nothing comes between the check
  and the command). A picture is kept only when the console named the device on both sides of the capture. Between a
  check and a tap or a shut down is a few milliseconds, and another emulator cannot take the port in that time: the one
  that answered held it, and an emulator chooses its port only as it starts ("at startup, the emulator tries to bind its
  control console at a free port", `emulator -help-port`), seconds before its console and adb know it.
- **Shut down and erase.** `emu kill` is the emulator console's "Terminates the virtual device". It needs the console, so
  Shut down on a device this app has just started waits up to a minute for adb to list it (in any state) before it kills
  it; if adb never comes to know it, the emulator process this app started is asked to end (SIGTERM), so Shut down never
  leaves it starting. `simctl erase` needs the
  device off, so Erase is offered only then. The emulator has no erase of its own without starting, so an Android Erase
  starts the device with `-wipe-data` ("reset the user data image"), which is why the button says it starts too.
- **Started devices keep running** until Shut down, as one started from Xcode or Android Studio does: quitting the app
  stops nothing. The band lists them again at the next launch.
- **What listing starts.** `simctl list` starts Apple's simulator service and `adb devices` starts adb's own server,
  which listens on this Mac only (`tcp:localhost:5037`, adb's help). Both are what Xcode and Android Studio start
  themselves, and neither shows anything; they run only once the person opens the band.

## How frames reach the app and the phone

**In the app.** The band asks the shell for a picture of the device it shows (`simulators_picture`), one second after the
previous answer, only while the band is open, the device is shown and the window is in front. The shell takes the
screenshot, scales it and answers its bytes once; the page keeps one picture in memory as a Blob address, replaced and
released, as 108g's screens do. Nothing is written to disk.

**On a phone.** 108g's view requests carry it. `view_open` takes exactly one of `port` (a preview, as before) or
`simulator` (a device id from `sim_list`), and the passkey binds that request as it binds the port. The machine's
`MachineViews` then serves pictures exactly as it serves a preview's: at most one a second, only changed ones, in 32 KiB
parts, owned by one device on one channel, closed by the 15-second viewer lease, the session's end, Unpair or a narrower
level. A simulator view's host (`remote/viewsShell.ts`) checks that the device is listed and on when it opens, and its
close stops only the pictures: the simulator keeps running. Take control and input go through the same held-control rules;
an iPhone simulator refuses control (`unsupported`), which ends that view, so a phone offers no control there.

Three rules came with item 110a's review. A session holds one view of each preview and each simulator: a second
`view_open` of the same one, while the first is open or still opening, is refused as `busy` and opens nothing, and the
phone says that this connection has that screen open already (`already_open`, item 110b). The Mac's one preview window
refuses another preview, of any port and any session, while it is open: that is refused as `one_preview`, and the phone
says the Mac shows one preview at a time (item 110b), where before the window's `busy` reached it as `not_taken`. Two phones
may watch one simulator, but one at a time holds its control: another's Take control is refused as `busy` until the first
lets go or its view ends, and the refused view stays to show pictures. A tap or typing refused with one of four words is
refused by that word, and the hold stands on the Mac and on the phone (`ViewWord` in `remote/views.ts`, `KEEPS_HOLD` in
machine-client's `preview.ts`): `loading` (a preview's page is still loading, 108l), `uncertain` (typing reached the
device and may have arrived in part, item 110), `busy` (the device is doing another press) and `too_long` (more `%s` than
one typing takes). Any other failure is `not_taken`: the Mac lets go of its hold and tells the window, and the phone lets
go and tells the Mac it did. The phone says a `busy` Take control, tap, typing, Start or Shut down is in use, never that
too many answers are waiting.

A request that outlasts its deadline ends the phone's whole session, so the simulator requests wait as long as the Mac's
own limits allow: `sim_list` and a simulator's `view_open` (which lists first) 90 seconds, `sim_power` five minutes (a
cold boot may take three), both legs of each (within Work's session grace the first leg is the one that acts). The Mac
answers a session's requests one after another, and the phone asks for `status` and `list` every five seconds with 20 to
answer each, so a slow one would hold those polls past their deadline and end the session all the same. So `sim_list`,
`sim_power`, a simulator's `view_open` and a view's picture are answered beside the session's line (`laneOf` in
`serve.ts`, item 110a): the ones after each do not wait for it. At most four Starts, Shut downs and simulator openings are
answered beside one session's line at once (`BESIDE_AT_ONCE` in `host.ts`); one more waits for a place without being
begun, beside the line still, and is begun when one is given back, first come first, so the line never waits for one and
a session never runs more than four. A session that ends begins none still waiting, nor a request the Mac opened in the
turn it ended, which would find its Work session gone and make one anew, so an act carrying its own passkey would act for
a phone that had gone (`#read` in `host.ts`, item 110b). A picture or a listing takes no place and waits for none: a
preview's picture runs no simulator tool, `MachineViews` reads at most one picture of a view at a time, and a session runs
one listing at a time, as it did in the line: a listing it asks while one is on its way is given that one's answer
(`#simList` in `serve.ts`, item 110b). It never waits for the next, since two in a row could outlast its 90 seconds, nor
for a Start or a Shut down, nor for a place, where it would wait behind four acts or, left out while the places held
listings sharing one, begin a second once that one was done (CodeRabbit on #183).
A device that a Start or a Shut down of the session ended on while the shared listing looked is listed as busy, since the
listing may have looked before the act, so a read asked after an act's answer never shows the device as it was before.
The card offers nothing for a busy device, and its next read, five seconds on, looks again. A simulator's opening and each
act still look at the devices for themselves, as they must right before they act. The phone sends one listing at a time:
whatever asks while one is on its way is given that one (`listSimulators`), except after a Start or Shut down of its own,
which asks again. The card numbers its listings and its acts' answers, so a listing asked before the
one it shows, or before an act's answer, never replaces what it shows, and after a Start or Shut down it offers nothing
until a listing asked after the act has come. The device's passkey chain holds each check but not the act after it, so a
boot holds no Allow behind it.

An Android listing never overwrites what a Start or a Shut down set while it looked. Each device counts its Starts (Erase
among them) and Shut downs; a listing reads the counts before it looks, and a device whose count has changed by the time
it writes keeps its serial and marks as the act left them and is listed as stopping, starting or, once those have lapsed,
busy. It is never listed as off on a guess, since Start and Erase, which wipes, are offered only then.

Two requests are added to the shared table (`packages/remote-channel/src/levels.ts`):

| Request | Level | Passkey | What it does |
| --- | --- | --- | --- |
| `sim_list` | Work | none | The tools found and the simulators, as in the band: id, name, system and state; no path |
| `sim_power` | Work | the session's (as `start` and `view_open`) | `boot` or `shutdown` one simulator from that list |

`sim_erase` is refused by name at every level (`STAYS_ON_MACHINE`): erasing takes away the simulator's apps and their data,
and the person at the phone cannot see what goes, so it is one press at the Mac.

**In the desktop app the shell answers both** (item 206i, `src-tauri/src/remote_sim_acts.rs`; docs/remote-access.md, "The
simulator acts in the core"). A phone's `sim_list` and `sim_power` never reach the page: the shell reads the phone's level
from its keychain record, asks for and checks the passkey itself, and runs the same `Simulators` the band uses. The rules
above hold there with these changes: past four Starts and Shut downs under way on one session, the next is refused `busy` (the
phone says it is in use) rather than waiting for a place, and those four are counted apart from the phone's simulator
views (at most four over all its channels, below), so a session can have four acts and four views at once. A listing still takes no place among the four, and the
session's listings still share the one on its way, but any simulator request, a listing included, is refused `busy` while
32 are under way in the shell (`ACTS_MAX`). `serve.ts` answers both, as described above, only in the web build's preview and in tests that
hand in no shell.

**And a simulator's screen** (item 206j, `src-tauri/src/remote_sim_acts/views.rs`; docs/remote-access.md, "A simulator's
screen in the core"). A phone's `view_open` of a simulator, and its `view_input` and `view_close` of that view, never reach
the page either: the shell names the view (a UUID of version 8, which the page's `crypto.randomUUID()` never makes), reads its pictures and taps and types through the
same `Simulators`, and hands each frame to that phone's session alone. The rules under "On a phone" hold there, with two
changes: a second tap or typing while one is under way on the view is refused `busy` (the hold stands) rather than waiting
behind it, and a phone holds at most four views over all its channels. The band learns which simulators a phone holds from
the shell (`remote_sim_holds`), never a frame. `MachineViews` serves a simulator's view, as described above, only in the
web build's preview and in tests that hand in no shell.

## What asks and what does not

The one promise holds: anything public, costly or irreversible asks first, through `packages/approval-core`.

- **Starting, showing, tapping, shutting down and erasing a simulator do not ask.** They are local to this Mac and can be
  undone: a simulator is a pretend phone whose state the person can make again (start it again, erase it, install the app
  again from the project). Nothing leaves the Mac, nothing costs money, and nobody but the person sees it. Erase is still
  offered only while the device is off, behind its own button.
- **From a phone they are Work's**, with the session's passkey for Start, Shut down, opening a view and Take control, as
  108g's preview is; pictures and letting go never ask (108l's `viewQuiet`). Erase stays on the Mac.
- **Nothing here installs on a real device or publishes.** The band and the phone offer no Install, Run on my iPhone,
  TestFlight or Play upload, and the shell's module has no command that reaches a real device (above).
- **An agent that does is asked about.** A lane's agent that runs a command which installs on a real phone or sends an app
  to a store goes through its ask and approval-core like any command. Kit's dial already asked for these (it did not know
  `xcrun`, `adb` or `fastlane`, and asks for what it does not know); item 110 names them, so the card says what they do and
  no level or kept rule can ever let them go alone (`src/code/command/phone.ts`): `xcrun devicectl device install` and
  `device uninstall`, `xcrun altool --upload-app`, `--upload-package` and `--upload-asset-pack`, and `adb install`,
  `install-multiple`, `install-multi-package` and `uninstall` go live (each read in its tool's own help on this Mac; an
  uninstall's card says it removes an app, the rest that they install one or send it to a store);
  `xcrun altool --validate-app` and `xcrun notarytool submit`, which send the app to Apple without publishing it, are read
  as sending. `xcrun`'s own options before the tool's name (`--sdk`, `--toolchain`, `-v`, `-l`, `-n`, `-k`, `-r`) and
  adb's before its command (`-s`, `-t`, `-H`, `-P`, `-L`, `--one-device`, `-a`, `-d`, `-e`) are stepped over, as their
  help lists them. Everything else of these tools, and agents' simulator commands (`xcrun simctl ...`, `emulator ...`),
  ask as before. fastlane, flutter, bundletool and ios-deploy are not on this Mac, so their words were not read; they ask
  as any program the dial does not know.

## What is not built, and why

- **Taps and keys on an iPhone simulator.** `simctl` has none (its help lists every subcommand, above). Tools that do it
  either drive Simulator.app's window through macOS's Accessibility permission (computer use, item 82), or load Apple's
  private simulator frameworks through a helper of their own (T3 Code's `serve-sim`, Facebook's `idb`). The first opens
  Simulator.app and needs a permission the owner grants; the second is code we would ship against frameworks Apple can
  change in any release. Both are the owner's call; the view interface takes either later without changing the phone.
- **watchOS, tvOS and visionOS simulators**, rotation, Home and Back keys, a swipe, the simulator's own pasteboard, and
  opening a link in it. Each is one more command already in the tools' help (`simctl openurl`, `simctl pbcopy`, `input
  keyevent`, `input swipe`), left for when someone asks.
- **A simulator on another machine shown in this desktop app** is built (item 277): Settings, Machines shows each paired
  machine's card (`apps/desktop/src/machines/Simulators.tsx`), the phone page's own, on the same client calls. The machine's
  `status` names which tools it has (`tools: { ios, android }`, two booleans, shown in the machine's telemetry). Item 277b adds
  the tools' versions to it (`versions`, read from Xcode's `version.plist` and the SDK's `source.properties`, never by running a tool,
  plain numbers only) and the freest rule's `needs` filter on `pickMachine`; nothing calls that filter until a request names a
  simulator (item 109); see `docs/decisions/277-remote-simulators.md` and `277b-simulator-tools.md`.
- **Shutting simulators down when the app quits.** Xcode and Android Studio do not either, and a quit that waits on
  `simctl` would be slower.
- **An app in an iPhone simulator asking for the microphone** makes macOS ask the person (Simulator's own prompt); an
  Android device cannot, since it starts with no audio.

## What the owner tries on this Mac

None of these was run for this item: the owner is using this Mac, and starting a simulator takes memory and may show a
first-run window.

1. Code page, open Phone simulators. The band lists this Mac's iPhone simulators (under iOS 27.2) and
   `GoGoCash_Pixel_9_API_36`, all off. No window opens, and no macOS prompt appears.
2. Start an iPhone simulator. Simulator.app must not open. Within a minute the row says on; Show shows its Home Screen,
   refreshed about every second. Shut down: it says off.
3. Start the Android device. No emulator window appears, and no camera or microphone prompt. Within two minutes it says
   on; Show shows it. Tap an app icon: it opens. Type `hello world 100%sure` into a search field: it arrives exactly.
   Type a Thai letter: the band says only English letters, digits and punctuation can be typed. Type `%s` eight times: it
   says up to seven can be typed in one go, and nothing reaches the device. Shut down.
4. Erase the iPhone simulator while it is off: it starts fresh next time. Erase the Android device: it starts with its
   data reset (the setup screens of a new phone).
5. With a phone paired at Work (Settings, Sharing and access), open the machine on the phone: Phone simulators lists the
   same devices. Start one (Face ID), Show it, Take control of the Android device and tap: the Mac's band says a phone is
   in control. Try Erase from the phone: it is not offered.
6. From the phone, Start an iPhone simulator that has not booted since Xcode was updated (its first boot takes minutes)
   and stay on the machine's page: the phone stays connected and its chats keep updating until the row says on. With a
   second phone paired at Work, Show the same Android device and press Take control while the first phone holds it: the
   second says another phone has control, and gets it once the first lets go.
7. In a lane, ask an agent to run `adb install app.apk`: the card says it installs on a phone or sends an app to a store,
   it asks at every level of Kit's dial, and it offers no Always allow.

## Tested how

The shell's module runs every program through `Run`, which the tests replace with a stand-in that records each argv and
environment and answers from a script, so each command above is checked word for word and nothing real is started; one
test runs the real runner against a stand-in script, for the bytes of a PNG and a program left running. The parsers run on
answers in the shape of this Mac's own (every value made up), and the scaler on a real PNG with no window. The page's band runs against a stand-in shell; the view
host and the two requests run through the real `Server` and `MachineViews` with a stand-in simulator host, and the phone's
screens against the web demo's pretend Mac. The dial's new names run through `readCommand` and `kitDecide` at every level.
A session outliving a slow act runs through the real `RemoteMac`, `Server` and test phone, with a Start and a listing that
end only when the test lets them (`remote/simulatorsHost.test.ts`, item 110a), and so do the four places beside the line
and the requests that wait for one, and (item 110b) a session's one listing at a time with a Start that ends while it
looks, a listing that fails, five listings begun at once while four acts take every place, and an act the Mac opens as
its session ends. An opening refused by the one preview window
runs through `MachineViews` with a host that refuses it as the shell does (`remote/views.test.ts`), and the phone's words
for it and for a screen open already through `noteFor` and the client's own openings (machine-client's
`test/macRemote.test.ts` and `test/simulators.test.ts`). The phone's one listing at a time runs through the real
`MacRemote` with a link that
answers a listing only when the test lets it (machine-client's `test/simulators.test.ts`). An Android listing that looked
before a Start or a Shut down is held at its console look while the act runs (`simulators.rs`' tests).
