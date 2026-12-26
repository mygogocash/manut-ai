# Manut AI on more than one machine (item 108)

The design for plan item 108 (`docs/plan.md`; `docs/t3code-parity.md`, "Other machines", group 4 of its order: "a design
pass first, as item 78 had, then phases; built off"). The owner's list of 26 Nov 2026 asked for: the app run without a
window on another machine, a small page in a browser against it, a thread started on the machine the person picks or
the freest one, a terminal, a browser and pictures from that machine, a page that says how each machine is, updates for
all at once, a project moved from one to another, permissions for each connection, and routes by relay, Tailscale or
the local network.

Status on 27 Nov 2026: design only. The decisions are in `docs/decisions/108-multi-machine.md`; the phases are at the
end and are in `docs/plan.md` as 108a to 108j, proposed. On 28 Nov 2026 108b was built (part 11, "What 108b built"),
on the design's recommended answers, which the owner's goal of 27 Nov took as the go-ahead. This design follows item 78's
(`docs/remote-access.md`) and builds on what it built: the relay, the channel, pairing, the decision challenge, the
passkey and the Tailscale door. It revisits two of 78's refusals (78e): no port on the local network, and no counted
tunnel service. Its answer to both is in "Roads".

108c's machine side was built on 29 Nov 2026: the Work requests, their passkey, and the pure freest-machine pick. See
"What 108c built" in part 11. 108d, the browser page, was built the same day: see "What 108d built" in part 4. The desktop
client was completed in 108e: see "What 108e built" in part 12. 108j, the local network road, was built on 1 Dec 2026: see
"What 108j built" in part 3.

Item 278 (3 Dec 2026, design only) adds parts 13 to 15 in a section of their own at the end, "Item 278: three more
features across machines": switching chats on a bad connection, machines kept for a role, and a project in an editor on
another machine, with their rows (278a to 278k) and the owner's questions 10 to 12.

## The promise this design keeps

Every machine is its own Manut AI, with its own chats, lanes and asks. Whatever a person starts on a machine from
afar is an ordinary lane on that machine, started in its agent's Ask mode, and every ask it makes is that machine's own
approval-core request, settled once by a person's press: at the machine's window, or from a paired device after the
passkey for that one ask. No connection, road, agent or outside program adds a way round that. Nothing reaches a
machine before it was paired, every pairing can be revoked from anywhere, and each connection holds only what the
person gave it.

## What the person gets

### In a shop owner's words

"My old MacBook sits in the back office, plugged in. It keeps working on my shop's website while I am at the market.
On my phone I see what it is doing, and when it wants to publish or delete something it asks me first and I press
Allow with Face ID. When I am at home I start a new job on it from my laptop's browser."

### In a developer's words

"I run Manut AI with no window on a Mac mini. From my laptop's browser, or from the desktop app on my laptop, I see
every machine's lanes, start a new one on the Mac mini or on whichever machine has room, answer its asks, open a
terminal there, watch its preview as pictures, update every machine with one press, and copy a project from my laptop
to the Mac mini. It reaches the Mac mini through the relay, or through my tailnet with no server of Manut's at all."

### What it does not do

- Let an agent on one machine reach another machine: no agent, helper lane, workflow or outside program gets a tool to
  start, read or message anything on another machine (T3 Code's linked environments are not built; 78's reason stands:
  each ask must reach whoever answers for the machine doing the work, which needs a design of its own).
- Answer an ask from afar without a passkey, or let any setting skip asks on a machine.
- Make a shop's sends, posts or payments from a machine. Those stay `apps/api`'s, behind its own signed approvals.
- Share a machine's whole screen. macOS's own Screen Sharing does that; this shows a lane's preview and, later, a
  simulator (item 110), as pictures.
- Keep projects in step between machines. A move is a copy at one moment, and deletes nothing.
- Move a coding agent's sign-in, the credential vault, a keychain item, a shop's sign-in, `.env` or any ignored file.
- Serve the browser page from a machine, or keep a chat's words in the browser after it closes.
- Open a port on the local network unless the person turned that road on for that machine (108j, if the owner wants it).
- Sell, count or host tunnels per machine.
- Run a machine on Linux, Windows or a cloud computer we pay for, in this version (question 3).
- Wake a sleeping machine.

## Words

- **Machine**: a computer running Manut AI that a person reaches from elsewhere. It may have its window open or not.
- **Windowless**: a machine running with its window hidden, started when its user logs in.
- **This Mac**: the computer the person sits at.
- **Connection**: one paired device's access to one machine, with its own level. A phone paired with two machines has
  two connections.
- **Client**: what the person reaches machines from: the browser page (`/app/`) or the desktop app.
- **Road**: how a client reaches a machine: the relay, Tailscale, or the local network.
- **Freest**: the machine with the most room for one more agent, by the rule in "Threads on a chosen or the freest
  machine".

## What is there today (read on 27 Nov 2026)

- **A Mac that serves a phone.** `apps/desktop/src/remote/` (78b): `link.ts` dials the relay, `serve.ts` serves exactly seven
  requests (`REQUESTS`: `list`, `open`, `catchup`, `allow`, `reply`, `stop`, and 78d's `notify`) and refuses others by name
  (`STAYS_ON_MAC`: Always allow, the session, a folder, the dial, pairing, Unpair, the switch and the consent; since 108b,
  `levels.ts`'s `STAYS_ON_MACHINE`, part 11's fifteen names), `project.ts` masks what a
  phone sees, `journal.ts` lets it catch up, `roads.ts` (78f-2b) joins the relay and the Tailscale door into one link.
  The keys live in one keychain item through `src-tauri/src/remote_keys.rs`. All of it runs in the desktop's page,
  where the store and `settleApproval` live.
- **The channel and pairing.** `packages/remote-channel` (78a): the pairing code (two minutes, one try on both sides),
  the four digits the phone shows typed at the Mac, K per device, a fresh key exchange proved with K for each session,
  AES-256-GCM records, and `DecisionChallenges` (one use, 60 seconds, bound to the device, the request, its revision and
  the choice) answered by a passkey with user verification.
- **The phone's side.** `apps/web/src/app/mac/` (78c): the Your Mac tab in the installed `/app/` page, its vault in
  IndexedDB with keys script cannot read back, the greyed view cleared 15 minutes after the Mac last confirmed it.
- **The relay.** `apps/api/src/relay-object.ts`: eight devices a host (`MAX_DEVICES`, so seven phones and one pairing
  door), frames of at most 65,532 bytes, a daily budget of 1 GiB a host (`dailyBudgetBytes`), and nothing read.
- **The Tailscale door.** `src-tauri/src/remote_door.rs` and `tailscale_serve.rs` (78f-2a): one listener on 127.0.0.1:47100
  behind `tailscale serve`, the relay's hello and token hash, caps counted together; `tailscale.rs` reads the state.
- **Windowless, almost.** `src-tauri/src/tray.rs`: closing the window keeps Manut AI running with a menu bar icon, the
  terminals, the bridge and the bots going on. Item 136 stopped the page drawing while hidden. Nothing starts the app at
  login, and its window always opens at launch.
- **What a machine knows of itself.** `machine.rs` (memory, and from it how many agents run at once, `agentsAtOnce` in
  `src/jobs/rules.ts`), `disk.rs` (free space and its level), `power.rs` (keep awake while agents work), `running.rs`
  (what the app's own terminals, chats and previews run), `providers.rs` and `accounts.rs` (agents installed and signed
  in), `report_system.rs` (item 105's version, macOS and chip).
- **Lanes and starting one from elsewhere.** The sessions store's `openLane` (item 103d) starts an ordinary lane in a
  project in its agent's Ask mode (item 89, `ASK_MODE`); `route` (103c) is the one road a message from elsewhere takes
  into a chat, held while a turn runs or an ask waits.
- **A window that shows a site and reaches nothing.** `src-tauri/src/outpost/browser.rs`: a webview window of its own
  that no capability names, whose commands the shell refuses, whose navigation stays on its origins.
- **Previews.** `preview.rs`: a lane's dev server on a port the app started, which `running.rs` attributes to it.
- **Updates.** The signed in-app updater (`tauri_plugin_updater` in `lib.rs`), whose feed and minisign key are compiled in
  (`tauri.conf.json`, `plugins.updater`).
- **An older idea.** `src/peers/peerKey.ts` keeps Oh My Hermes' naming of a bot on another computer (`<peer>:<name>`);
  `lib.rs` says the fork's SSH links to other computers were not kept: "the shell owns only local processes".

## What was read elsewhere

### T3 Code (MIT, `pingdotgg/t3code` at `186f6aac5740f2662e6fa2e2d4a66ad39caa6410`)

Read its documentation only, through GitHub's API, no code: `docs/user/remote-access.md`, `background-service.md`,
`updating.md`, `devices.md`, `diagnostics.md`, `terminal.md`, `thread-migration.md`, `portable-handoffs.md`;
`docs/internals/04_environment-auth.md`, `05_remote.md`, `06_t3-connect.md`, `07_server-updates.md`,
`09_connection-runtime.md`; and `SECURITY.md`.

What it does. Each machine runs a server (an "environment") that keeps its own sessions; desktop, browser and phone are
clients. Routes are LAN, Tailscale HTTPS, SSH and T3 Connect, its hosted service, which hands out a paid tunnel for each
host: three free, ten or a hundred on a paid T3 Chat plan. That is the counted tunnel 78e refused. The CLI service
binds to localhost by default; `--lan` listens on LAN and Tailscale addresses, and "anyone on that network can reach the
port (gated by pairing)". Plain HTTP on a LAN is "the user's choice", and its phone app allows any load to reach it; the
hosted web app needs HTTPS (T3 Connect or Tailscale). Pairing hands out scoped sessions (`terminal:operate`,
`filesystem:read` and others) that only narrow, and its security notes say a full grant equals a shell as the server's
user. Load balancing is kept per client, with Prefer, Normal, Less often and Manual only. Update everything at once
shows which machines are skipped and how many threads pause. Each machine updates itself through a launcher that stages,
snapshots its database and rolls back, and it never continues a turn that was waiting on an approval. Browser tabs live
on the host and stream to web and phone; simulators run on the host machine.

Taken:

- **Routes are hints; identity is the key** (`05_remote.md`: "Routes are untrusted hints", verify that a route "answers
  as the expected environment before sending credentials", never downgrade from HTTPS). Rule R10.
- **Narrowing only** (`04_environment-auth.md`): a grant is never widened by a client, and "revoking is not capped by
  the caller's scopes". Rules R4 and R5.
- **The hosted page is a client** that keeps its list of machines in the browser and connects to each directly, with the
  pairing secret in the link's fragment. Already 78's.
- **Update all** naming skipped and busy machines, and never continuing a turn that waits on an approval after a
  restart. Rule R11.
- **Load balancing's four preferences**, kept per client. "Threads on a chosen or the freest machine".
- **Repository identity across machines**: T3 Code matches clones by their remotes, and "work never silently crosses
  environments". Here the first commit is added to the remote's address. "Threads on a chosen or the freest machine".
- **Take control** before typing into a streamed browser. "The browser and pictures from that machine".
- **A terminal's scrollback held on the machine**: 5,000 lines and 8 MiB. "A terminal from that machine".

Not taken:

- **Its LAN listener and plain HTTP.** Our client is a page over HTTPS, which cannot open an unencrypted socket, and a
  port on shop Wi-Fi is reachable by every customer's phone. Only a narrow local road between two Manut AI apps is
  proposed, last and off (108j).
- **T3 Connect's managed tunnels and their count.** Our relay carries the same encrypted channel with no slot to count.
- **SSH environments** that download and run a server over SSH: the machine here installs Manut AI itself, signed.
- **Peer links and `delegate_task` to another machine**: not in this design (question 8).
- **A full grant that equals a shell by default.** Here the default is Answer, and a terminal is its own permission.
- **A browser tab that loads the remote page locally through a tunnel**: here the client gets pictures only.

### Orca and GoSpark

Not read again for this design. Item 78's reads stand: Orca at `stablyai/orca` commit `bc471d51` (its Tailscale road is
an unencrypted socket on every network, which `docs/remote-access.md` explains we cannot copy), and GoSpark's remote
access, which the relay and the channel were lifted from.

## The parts

### 1. The windowless machine

**What process.** The same Manut AI app, the same signed bundle, with nothing new to install. A setting turns it on:
Settings, Sharing and access, "Run as a machine" (off; a consent sheet first: what keeps running, that the Mac must stay
logged in and awake, what the relay sees, how to stop). With it on:

- A login item starts Manut AI when the person logs in, with its window hidden and no Dock icon. The menu bar icon
  (`tray.rs`) says "Manut AI is running as a machine", with Open Manut AI and Quit. Which way the login item is made
  (Tauri's autostart plugin, or macOS's own login item service with no crate) is read in 108a; a new crate is the
  owner's to allow.
- The page runs hidden, so everything that lives in it today keeps working: the store, the sessions, `settleApproval`,
  the remote host and its roads. Item 136 already holds drawing still while hidden; the link's own timers are not the
  page's clock.
- Opening the window shows the whole app, for setting up and for work at the machine.
- "Keep awake while agents work" (`power.rs`) stays on. Closing a laptop's lid still sleeps it, and the consent sheet
  says so: a Mac mini or a laptop left open and plugged in is the machine this is for.
- The machine is offline after a restart until its user logs in. With FileVault on, macOS does not log in by itself.

**What it exposes.** Nothing that listens, by default. It dials out to the relay as `link.ts` does, and, when the person
turned the Tailscale road on, listens on 127.0.0.1:47100 behind `tailscale serve` as `remote_door.rs` does. Both carry
the same channel, and inside it the requests of "Permissions for each connection", served by `serve.ts` widened. The
local road (108j) is a third door, off unless turned on.

**The open risk.** 78b left one thing unobserved: whether the page's socket and timers hold while the window is hidden
for long. A windowless machine depends on it. 108a's acceptance is an hour hidden, with a lane running and the relay's
`lastHostSeen` steady; if it does not hold, `link.ts` moves into the Rust shell, as 78b planned.

#### What 108a built (29 Nov 2026)

Settings, Sharing and access now has **Run as a machine**, off by default, independent of Reach this Mac from your
phone and the Tailscale road. Turning it on opens its own consent sheet. Until **Agree and turn on**, no preference,
login item, keep-awake choice or connection changes. Cancel leaves everything as it was. Turning it off unregisters
the login item; it does not quit the running app or turn off existing remote access.

The shell keeps this choice and the accepted words' version in `~/.manut/machine.json`, read before Tauri builds the
main window. It uses macOS 13's `SMAppService.mainAppService`, through the shell's existing `objc2` and
`objc2-foundation`, linking ServiceManagement, with no new crate or launch agent. It reads the service's state back,
including **Needs your approval in System Settings > General > Login Items**. Reading status or starting the app
never registers or repairs an item. Development builds and unit tests cannot register a real login item; other
systems and macOS before 13 show that it is unavailable.
The framework is also explicitly loaded from its fixed system path before class lookup, because a linker can strip
a framework referenced only by class name. A loader test does this without creating or registering a service.

The early startup fallback the lead allowed is used: every fresh launch with the setting on starts with the main
window hidden and the accessory activation policy. The legacy `ProcessInformationCopyDictionary` is deprecated since
macOS 10.9; Foundation's `currentAppleEvent` is scoped to a handler, not a reliable launch reason before Tauri builds
its windows. Open Manut AI in the menu bar, or reopening the running app, restores the window and the regular policy
(the Dock icon). Closing the main window in machine mode hides it and returns to accessory policy. If the menu bar
icon cannot be built, startup shows the window instead, so there is still a way to reach the app.

The menu bar adds **Manut AI is running as a machine**, with the existing Open Manut AI and Quit Manut AI. Machine mode
keeps idle-sleep prevention enabled during agent work even if the person's ordinary General choice was off, without
overwriting that choice. Turning machine mode off restores the ordinary choice. The shell's `machine_status` reports
the choice, macOS's current login-item state, effective keep-awake preference, whether its assertion is held
(including its one-minute linger), and whether the main window is hidden. Settings reads it on opening, on returning
to the app, and with Refresh status. It reports fixed status and error words, never paths, keys or OS error text.

The English sheet is in `apps/desktop/src/i18n/en/machine.ts` (`machine.consent.*`), copied into `ja`, `ko` and `zh`.
Its proposed words are recorded in `docs/decisions/108-multi-machine.md` for the owner to change (question 9). They say
what continues, that login and awake state are required, the lid still sleeps the Mac, what the relay sees, that no
road or pairing is enabled, to keep FileVault and the login password, and how to stop now or stop future starts. The
relay operator and retention remain the existing remote-access consent's, not a new operator claim.

Login-item tests use a stand-in, including register, unregister, read-back, approval needed and failures. The shell
refuses on without the current consent version; desktop tests prove opening and cancelling the sheet write nothing.
The early-registration and missing-shell-consent mutations are checked against those tests. Startup visibility and
activation policy, effective keep awake and the status command have tests. Playwright specs cover the setting and
the changed General/tray payload, written for CI without being run on this Mac.

Verification in the 108a worktree on 29 Nov 2026 (commands from the repository root unless noted):

| Command | Result |
| --- | --- |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/settings/MachineSection.test.tsx src/remote/machine.test.ts src/settings/RemotePage.test.tsx src/lib/power.test.ts src/i18n/areas.test.ts src/i18n/i18n.test.ts src/i18n/literals.test.ts src/i18n/oneModule.test.ts` | PASS: 74 tests in 8 files |
| `pnpm --config.verify-deps-before-run=false typecheck` | PASS: all workspace packages |
| In `apps/desktop/src-tauri`: `CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked --lib -- run_as_machine tray::tests power::tests machine_status_command a_framed_pages_call` | PASS: 23 tests, including all new Rust tests and the main-frame boundary check |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/remote/machine.test.ts -t 'opens the sheet before'`, with `switch(true)` temporarily changed to call the writer | FAIL as intended: the no-write-before-consent assertion caught the register call. Mutant rejected and source restored |
| In `apps/desktop/src-tauri`: `CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked --lib no_login_item_or_preference_changes_before_current_consent`, with the shell's consent guard temporarily removed | FAIL as intended: on without consent returned success. Mutant rejected and source restored before the green Rust run |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec tsc --ignoreConfig --noEmit --target ES2022 --module ESNext --moduleResolution bundler --skipLibCheck --types node e2e/remote-settings.spec.ts e2e/window-power.spec.ts` | PASS: static checking of both changed browser specs |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec playwright test e2e/remote-settings.spec.ts e2e/window-power.spec.ts` | SKIPPED: the lead's CI runs Playwright after committing |
| `UPDATE_I18N_SNAPSHOT=1 pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/i18n/snapshot.test.ts` | SKIPPED: this branch has neither `src/i18n/snapshot.test.ts` nor `src/i18n/snapshot/`. Dictionary, area, literal and one-module checks above passed |
| `rustfmt --check --edition 2021 --config max_width=160,use_small_heuristics=Max apps/desktop/src-tauri/src/run_as_machine.rs` and `git diff --check` | PASS |

**Real-app acceptance is still left:** in an installed, signed build on a Mac the owner can use, enable the setting,
approve its login item if needed, log in again, and check that it starts hidden with no Dock icon. Leave a lane
working for an hour with the main window hidden (and repeat with the screen locked), watch the relay's `lastHostSeen`
stay steady, then open, close, reopen, quit and turn the setting off. Check the Dock policy and login-item state at
each step. No real login item, System Settings, app window, sign-in or relay was used to test 108a here. The existing
remote host, `link.ts`, listener and Tailscale behavior are unchanged. The hour is a required acceptance check, not
proved by unit tests.

### 2. Pairing and trust

Pairing is 78's, unchanged, on every road: a code from the machine, the four digits the new device shows typed at the
machine, a passkey made by the new device, and the device's record in the machine's keychain item. What changes:

- **Setting up a windowless machine.** The person sets it up once with its window open (install, sign in to the coding
  agents, turn on Run as a machine, pair the first device), then closes the window. macOS's Screen Sharing serves the
  same when the machine has no screen.
- **Pairing from afar** (108h). A connection with Manage asks the machine for a new code, which it shows; the new device
  reads it and shows its digits; the person types them into the managing connection and answers its passkey; the
  machine records the new device with the level the person picked, never above the manager's own. The machine still
  makes the code and checks the digits once; the managing connection only carries them.
- **Each connection has a level** (part 11), kept in the device's record and checked by the machine.
- **Revoking from anywhere.** Any connection may revoke any other on the same machine, after its passkey. Revoke
  everywhere on the machines page sends one revoke to each machine the device reached.
- **A connection unused for 30 days** is dropped by the machine, as the relay forgets a Mac unseen for 30 days; the
  device pairs again.
- **No shortcut on a private network.** As 78f says of the tailnet: a network being private says nothing about the
  person's yes to this one ask. The local road has the same pairing, K and challenges.

### 3. Roads: relay, Tailscale, and the local network

| Road | How | Who it suits | What it costs | What it exposes |
| --- | --- | --- | --- | --- |
| Relay | The machine and the client both dial `apps/api`'s relay | Everyone, no setup | Cloudflare's Workers Paid plan and Durable Object use (78's figures), and each machine's 1 GiB a day | Addresses, times and byte counts to the relay; no content |
| Tailscale | 78f's door behind `tailscale serve`, under the machine's `ts.net` name | A person with a tailnet; no server of ours | Nothing of ours; Tailscale's own plan | Every tailnet device can reach the door and gets nothing without a token and K |
| Local network | A door on the machine's private addresses, desktop to machine only (108j) | A shop with a machine in the back room and no tailnet | Nothing | Every device on that network, customers' phones on shop Wi-Fi included, can reach the door and gets nothing without a paired desktop's proof and K |

**The local network, revisited.** 78 refused a port on the local network for two reasons. The first still holds for
the browser page: a page over HTTPS cannot open an unencrypted socket, a local address has no certificate a browser
trusts, and a page over plain HTTP is not a secure context, so it has neither Web Crypto's keys nor passkeys. The second
was a port on shop Wi-Fi that customers share. Two Manut AI apps are different: the desktop's Rust shell can open a
plain socket to the machine, and the channel inside it is already end to end, so the network carries only ciphertext,
as the tailnet does. What is left is the door itself, reachable by everyone on that network: new code that reads bytes
before the hello, a place to make the machine busy, and the fact that a machine is there.

Recommendation: allow it narrowly, last, and only if the owner wants it (question 1). Desktop to machine only, never
the browser page. Its own switch and consent sheet on each machine ("Anyone on this network can try to reach this
machine. It answers only devices you paired. Do not turn this on over Wi-Fi your customers use."). Bound to the
machine's private addresses only, never announced on the network (no Bonjour), the same token hash, caps and idle close
as 78f's door, and its address learned only inside the channel. Not the same hello: 78f's carries the token, which this
road, with no TLS, would hand to anyone listening, so this road's carries a proof made from it ("What 108j built", below). Tailscale is the recommended road for
speed: it is direct between two machines on the same network when it can be, and opens nothing on the shop's Wi-Fi.

**The counted tunnel, revisited.** Still not built. A hosted service that hands out and counts a tunnel for each
machine is what T3 Connect sells; it would make us a tunnel provider and put a price on each machine. The relay already
carries the channel for any number of machines, each a host of its own with its own 1 GiB a day, and limits are about
cost and abuse, never a tier. What this design adds is care about bytes: chats, asks, terminals and a picture a second
fit the relay; a project move over the relay is capped at 256 MB so a machine's day still has room for its chats, and
larger moves go by Tailscale or the local road. Whether the relay's cost is acceptable for this traffic is question 2.

**Which road a client takes.** As 78f-2c: the client dials the roads it knows for that machine, the faster ones first
(the local road, for the desktop only, then the tailnet, then the relay after 1.5 seconds), and the first to say `ready`
carries the session.
Every road learns its address inside the channel, never from the network.

#### What 108j built (1 Dec 2026)

The local road, desktop to machine, off until a person turns it on under its own sheet. The browser page has no part in it.

- **The door, in the shell.** `src-tauri/src/local_door.rs` holds the switch, the address list and six commands
  (`local_door_on`, `local_door_off`, `local_door_devices`, `local_door_status`, `local_door_send` (gone since item 206h), `local_door_close`),
  in the one guarded handler beside the other doors'. The door is 78f's (`remote_door.rs`), started by `Door::start_local`
  with a stricter front, so the token hash, the frames, the close codes and the idle close are the same code and not a
  copy; only the hello is its own (below). Nothing is made until the page asks, and the page asks only after the person's
  switch and its sheet; the shell is told the sheet's version and refuses to open without it. That version is a number
  the page supplies, so the shell's check is a second lock against a page that skipped or outdated its sheet, not a proof
  that a person read it: the page's own switch and sheet are what hold the person's choice.
- **Where it binds (R9).** One listener on each private address the system lists when the road turns on, all on port
  47101 (the tailnet door's 47100 plus one), never the wildcard and never loopback. The filter, `private_address`, takes
  10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, fd00::/8 and link-local (169.254.0.0/16 and fe80::/10), and leaves out
  carrier-grade NAT, fc00::/8, an IPv4 address written as IPv6 and Tailscale's own two ranges (100.64.0.0/10 and
  fd7a:115c:a1e0::/48). An IPv6 link-local address passes the filter but is not bound, since it means something only with
  its interface's number. No address of a tunnel's interface is bound (`utun`, `ipsec`, `ppp`, `gif`, `stf`, `tun`, `tap`,
  `wg`, or any point-to-point link, `tunnel_interface`): its private addresses belong to the network at the tunnel's other
  end. `Door::start_local` checks every address again before it binds any, so one public or wildcard address in a list
  opens nothing; at most 16 addresses are used, and a change of network after turn-on is not followed (the person turns
  the road off and on).
- **Its hello (after the lead's review, 1 Dec).** The road is a plain socket, so 78f's hello, which carries the door token,
  would hand the token to anyone listening or posing as the machine, and the token opens this door and the relay's. So the
  token never goes on this road. The desktop's shell says the hello itself: the device, the desktop's clock, a nonce and a
  proof, HMAC-SHA256 keyed with the token's SHA-256 (the hash the door already holds) over the words `manut local hello
  v1`, the machine's host id, the device, the clock and the nonce. The page hands the shell only the hash, and after the
  hello sends no text but `ping`. The door takes no other hello (one that carries a token is refused), only within 120
  seconds of its clock, and never a nonce it took for that device while the hello could be in time, in a record the
  shell's switch keeps for the whole run of the app and hands each door it makes, at most 256 for each device. That makes
  a hello played again worth nothing; it does not decide who says a hello first. The door says nothing before a hello, so
  it has no challenge for one to answer: someone on the network who holds back the desktop's hello and says it first gets
  a stream as that device, and so, within two minutes of a capture, does someone after the app was quit and opened again,
  or anyone holding the token's hash, which keys the proof (the relay stores it). The channel still needs K, so they read
  and send nothing; the cost is the desktop's local road for a while and a moment in which the machine shows it
  connected. The fields, the checks and a test vector are in `docs/relay-protocol-v1.md`, section 4, "The local road's
  hello". A desktop whose clock is more than two minutes from the machine's is turned away on this road and takes the
  tailnet or the relay.
- **What it answers.** Nothing but a hello. A request for another route, with a query or with an `Origin` of any kind gets
  no answer at all, not even the 404 or 403 the tailnet door gives. Before a hello there is no pong, no close code and no
  reason, only the end of the socket. The upgrade and the hello share one 10-second clock that starts at the accept (a
  request that trickles in cannot hold a place), the first message after the upgrade may be 1 KiB, and the library cuts a
  request's head off at 64 KiB. At most 8 sockets wait for a hello. It takes a socket only from a private address, by the
  same filter, since a router that forwards the port or a VPN's route can carry others to it, and at most 4 waiting from
  any one address. The relay counts an IPv6 peer by its /64 (RT-2), but on a home or shop network the /64 is the
  network's own and every device on it shares it, so here each address is a group of its own. A full pool gives up a
  socket for a ninth only once that socket has waited two seconds for its hello, the oldest such of the address that holds
  the most places, and refuses the ninth while none has (108m, in part 7 below). A desktop says its hello within
  milliseconds, so however many addresses a device takes it never evicts a desktop in its hello, and to keep the road
  shut it must win all eight places again within every two seconds, which costs the desktop the local road and leaves it
  the others.
  A device that says nothing for three minutes is closed, and a `ping` counts as saying something.
- **What it carries, and what it holds for a peer that stops reading (after the lead's second review, 1 Dec).** A message
  of any size crosses whole both ways: a project move's 2 MiB chunk is about 43 frames and the channel's largest message
  65. The door's queue for a device is counted in bytes, at most four of the largest messages (about 17 MB), so no
  message and no run of small ones finds it full while the device reads. The desktop's side goes at the door's pace: its
  shell writes the next frame only once the last has reached the network, `local_send` answers once the socket's queue of
  16 frames has room, and the page holds the rest, counted in bytes up to the same four messages. Past the door's bound,
  or when what the desktop's shell wrote stands unsent for 20 seconds, the socket ends and the page hears it close, so
  neither shell holds everything sent to a peer that reads nothing; each socket's write buffer stays capped at 384 KiB.
  And the page holds at most 64 frames that nothing has asked for yet (before `ready`, and before a reader takes them),
  so a stranger at a local address cannot fill it before K is proved.
- **Off.** Turning the road off, the main switch off, or quitting shuts every socket the door holds outright, the ones waiting
  for a hello and the ones half through their upgrade too, and frees the port at once. The page hears each open device's
  stream close once.
- **Never announced.** The shell sends no packet of its own to the network for this road: no UDP socket, no broadcast, no
  multicast join, no Bonjour or mDNS, and no crate for them in `Cargo.toml` or `Cargo.lock`. A test reads the three sources
  and both manifests for those words. No new crate and no new npm package was added.
- **The desktop's side.** `local_socket.rs` dials from the shell (`local_connect`, `local_send`, `local_disconnect`) a plain
  `ws://` socket to a private address, as a number, on port 47101, and refuses a name, a public address or another port before
  it connects (at most 32 sockets, 2 seconds to dial). The page never opens one, so neither content policy names a local
  address or the port, and a test reads both. `machines/localSocket.ts` shows the shell's socket as the `PhoneSocket` the relay
  code already writes to. `machines/localRoad.ts` is the road order: every local address a machine gave and the tailnet at
  once, the relay 1.5 seconds later or at once when the others turn the desktop away, the first road to prove K and the paired
  host id carrying the session. Until the machine on a road has proved them, only that road's hello (the shell's proof on
  this road, the relay's on the others) and the channel's hello are sent to it, and a road whose machine proves another
  host id is dropped. A machine that has not said where its door is is reached
  exactly as before.
- **What a machine says of it.** The `road` message gains `local`, the addresses or null, told to a paired desktop inside the
  channel only (never in a pairing code, never in the clear) and kept by the desktop in memory for that run of the app. A
  desktop is a device that paired by the desktop's name (`DESKTOP_NAME`, "Mac, Manut AI"), which a phone's never is; a
  phone hears the road with no `local` field. The name is a label the device gave, not a proof, and the most a paired
  device gains by taking it is the address. `status.roads`
  gains a `local` flag that the machines page lists beside Relay and Tailscale. A move over this road gets the tailnet door's limit.
- **Settings.** Sharing and access, in the desktop app only and only while the main switch is on: "Reach this machine over the
  local network", off, with its own sheet. The sheet opens with the design's sentence and has Cancel focused. The choice and its
  consent are kept as `manut.remote.local` beside the Tailscale road's, go off with the main switch and do not come back with it,
  and at launch resume only for a person who left the road on under the sheet as it reads now. The words are in all four
  dictionaries (`local.*` and `machines.manage.local`).

Tests (item 108j's own, each named for the rule it holds): in Rust, the filter as a table of allowed and refused addresses,
IPv4 and IPv6; the listener factory not called while the switch is off or the sheet's version is missing; the bind refused for
`0.0.0.0`, `::`, loopback, a public address, another port and a list with one bad address in it; every socket closed by off,
bare, half upgraded, waiting and open; the cap of 8 and the oldest dropped; the 10-second clock counted from the accept with a
request that trickles in; the idle close; and nothing answered before a hello, tried with every kind of message and every kind of
refused request, read as raw bytes. A test never opens a port on the machine's real network: a loopback listener stands in for an
interface. The off test and switch test ask that nothing accepts a connection on the door's port after the switch goes off, waiting up to five
seconds for that, and item 142's launch test, whose point is the re-bind, waits up to five seconds for its bind. The bind-again checks
failed with "address in use" in about half the whole-suite runs on a loaded Mac and never alone, and once on CI's Linux runner, and
the holder was not caught in the act. The likely causes are a child that another test forked and has not yet exec'd, which holds a
copy of the listener, and macOS handing ephemeral ports out in sequence, so that a machine busy with other programs sweeps its whole
range in seconds and can land on a port a test has just freed. In TypeScript, the host against a stand-in door whose every call is read (no call with the
switch off, the sheet's consent, resume at launch, off closing what came by it, the address only inside the channel, one device's level
the same on the relay and on the door), the road order against scripted sockets including a door that answers as another host, the
socket's page side, the Settings section and both content policies. Playwright's `remote-settings.spec.ts` draws each state of the
road in light and dark.

The hello's tests (1 Dec, after the lead's review). In Rust: every byte the desktop sends for a whole connection to a real
door, read off a stand-in network and each frame unmasked, holds neither the token nor its SHA-256, as bytes, base64url,
base64 or hex; a hello played again on another socket, one for another machine or another device, one out of time either
way and one that carries the token are refused, and the tailnet's door still takes the relay's hello and refuses this one;
the proof's bytes are held to a vector computed apart in Python, which the TypeScript copy is held to as well; one source
group holds at most 4 waiting sockets and a fifth is shut unanswered, and a device with several addresses that fills all 8
and opens 40 more never evicts a desktop's waiting socket (both counted by /64 until the second review, below, and by
address since), while the tailnet's door, one group, still gives up its oldest; a socket
from an address that is not private is shut before a byte is read; no tunnel's address is chosen; and a peer that stops
reading is shut before the door or the desktop's shell holds more than its caps. In TypeScript: a whole session by the
local road hands the shell the token's hash once, to say the hello with, and never the token; the page's socket ends on a
hello of its own or any text but `ping`; and a phone hears the road with no `local`, while the desktop hears the addresses.

Mutants, each run against the tests and restored (1 Dec 2026). Twenty on the Rust door: 19 fail its tests. They widen 172.16.0.0/12
to 172.0.0.0/8, accept 0.0.0.0, take Tailscale's fd7a:115c:a1e0::/48 or loopback, drop the private check or the port check from
`local_address`, bind public addresses in `bind_set`, remove the gate in `start_local`; answer a `ping`, allow an `Origin`, let the
library's 404 and 403 through, send a close code, take a first message of any size, remove the cap of 8 or the 10-second clock of the
upgrade; make the idle close never come, close gracefully instead of shutting the socket, open without the sheet's version, or make
off do nothing. The 10-second clock of the upgrade survived on the first run, because the old one-byte trickle was ended by the
library's own attack check and not by the door's clock; the trickle test now sends pieces above that check's size, and the off test
also reads the waiting places right after the switch. One mutant still survives and is equivalent in outcome: `stop` not shutting the
waiting sockets itself. Each waiting socket's own thread checks the switch every 10 to 50 ms and closes itself, so only the latency
differs, and a test of that would race the tick. Eleven on the TypeScript side: 10 fail the tests (a road left registered with the host after off survived
until a test paired a device after off and read that the shell's door heard nothing); the eleventh, `turnLocalOn` without its own check
that the main switch is on, is equivalent, since the relay link it also needs is dropped when the main switch goes off.

Fourteen more after the lead's review (1 Dec 2026), each killed by the test named for the rule. In Rust: the shell lets the
page's text through, so its relay hello with the token goes on the wire as before the fix (the capture test); the shell's
hello uses the proof's key as its nonce (the capture test, once it looked for the key as well as the token: before that,
this mutant passed it); the door keeps no nonces (the replay test); no clock check; no host id in the proof; the relay's
hello taken as a fallback on the local door; no cap for one address; an unbounded queue for a device; no write-buffer cap
(the desktop's socket, tried by a door that stops reading); and tunnels listened on. In TypeScript: the page says the
relay's hello on the local road and its socket lets it through; the page hands the shell the token as the key; `road.local`
told to every device; and the door in memory forgetting its nonces.

Two more with the source group (1 Dec 2026), and the capture and replay mutants above run again beside them, all five
killed: counting the cap by address instead of by /64 (the fifth address of one /64 gets a place), and evicting the oldest
socket instead of the oldest of the largest group (the desktop's waiting socket goes at the device's fifteenth socket after
the pool fills). The second review, below, made counting by address the rule.

After the lead's second review (1 Dec 2026). In Rust: three of the channel's largest messages' worth of frames (195) cross
a slowed network between the desktop's shell and a real door whole and in order, page to door and door to page, every send
taken and the socket still open; the door gives a reading device a burst of those and 2000 small messages, far past the old
128, whole; a door that stops reading still ends the desktop's socket, now through the 20-second stall, and the send that
waited answers false; a hello one door took is refused by the next door that shares its record, every door the switch makes
is handed its one record, and one device's full share holds back no other device's hello; a neighbour's four silent sockets
in the desktop's own /64 never keep the desktop out, and a device with six addresses (an IPv4 one and five in that /64)
that fills the pool and opens 40 more never evicts it; the `Debug` of a device entry and of the vault's record shows no hash,
nor K; and the tailnet's door gives
the hello its wait after a slow upgrade. In TypeScript: with a real channel proved with K, a move's write carrying a 2 MiB
chunk (43 frames) and the channel's largest message (65) reach the machine's channel whole while the shell takes one frame
at a time, and the machine's answer with a chunk comes back whole; the page's queue takes 260 frames and ends on the 261st;
and a socket that sends 65 frames before `ready`, or 65 after it before a reader, ends.

Fifteen mutants after it, and two of the first round's run again, each killed by the test named for its rule. In Rust: the
shell refusing a message when its queue is full, as before (the both-ways test); the shell writing without waiting for the
network (the both-ways test); the door's queue bounded at 128 frames' worth (the both-ways test and the burst test); no end
on a stall (the stop-reading test); the switch handing each door a new record, and each door keeping its own (the switch's
test and the relaunch test); one share for all devices (the nonce test); counting by /64 again (the source group's test,
the neighbour test and the many-addresses test); evicting the oldest of all (the many-addresses test); `Debug` showing the
hash, and the vault's showing K; and the tailnet's door sharing the local door's clock. Run again beside them: the door keeping no nonces (the replay
and relaunch tests) and the shell letting the page's text through (the capture test). In TypeScript: the page's queue
counted as 32 frames again (its two new tests), and either of the two frame queues of `relay.ts` without its bound.

Not tried, and for the owner: a real second Mac on the same network; what macOS asks the first time a listener opens on a real
address (its firewall may show a prompt, once); a Wi-Fi with client isolation, where a desktop cannot reach a machine at all; and
the ja, ko and zh words of the sheet, which want a native reader before the road ships.

Left, a limit to know: a desktop learns a machine's local addresses in the first session of each run of the app, which the relay or
the tailnet carries, and keeps them in memory only. With the internet down at launch it cannot find the machine, which is when a
local road would help most. Keeping the last addresses told in the machine's vault record, as `mac.tailnet` is kept, would fix that.
That adds a field to the keychain record, so it is a call for a later item and not made here.

### 4. The browser page

The hosted `/app/` page, never a page a machine serves: one origin, one installed app, one passkey per pairing, checked
the same way on every road (78f's reasons). Its Your Mac tab becomes Your machines:

- A list of the machines this browser paired with, each with its state (part 8 in short: online or when last seen,
  working, waiting on you), and Pair a machine.
- A machine opens on its chats as Your Mac shows them today, Working, Needs you and Done, with their asks.
- With Work: New thread (part 5), a box to message a coding chat, pictures, the preview as pictures (part 7).
- With Terminal: Open a terminal (part 6).
- With Manage: Update, Pair a device, the connections and their levels.
- A wide layout for a laptop's browser: the machine list on the left, the chat on the right. The phone keeps today's.
- The vault keeps one record per machine (host id, device id, door token, K as a key script cannot read back, passkey
  id, the roads it knows). Nothing of a chat is kept; the greyed view clears 15 minutes after the machine last
  confirmed it, as 78c's.

**What 108d built** (29 Nov 2026; the page and a small addition to the machine's `status`; nothing new reaches a machine
that a request did not already reach).

- **The list.** `apps/web/src/app/mac/machines.ts` holds one `MacRemote` for each machine in the vault, each with its own
  session, its own memory-only view and its own 15-minute clear, so one machine's asks and chats are never shown under
  another's. A row shows the machine's name (read from its `status`, so it goes with the rest of the view after 15 minutes),
  online or when it was last seen in this tab, and its lanes working, lanes waiting and chats that need the person.
  A browser with one machine opens it at once, also when a Forget leaves one; with several, the person picks. Pair a
  machine starts a pairing beside the others and never replaces one. A pairing link opens the pairing, as before.
- **The vault.** One record per machine under `machine:<host id>` in the existing `manut-mac` database, the old single
  `mac` record moved on the first read, nothing written but pairing fields (`docs/web-app.md`, "What Your machines keeps").
- **The level and the passkey, in the page.** `status` now also answers this connection's own grant, the list of requests
  this machine serves and the binding of the channel's challenges (`serve.ts`; its test is in `work.test.ts`). The page
  offers a request only when the shared table (`@manut/remote-channel`'s `ruleFor` and `covers`) lets that grant send it and
  the machine serves it, so Watch has No, Stop and pictures, Answer adds Allow once and answers, and Work adds New thread and
  the message box. A machine that answers no `status` is one from before Work, and the page offers only the seven requests a
  phone always had. The grant is read again every 5 seconds with the chat list, so a narrowing shows within seconds, and one
  made while a passkey prompt is open cancels that request before its proof is sent. The machine still checks every request
  twice (108b); the page only stops offering what would be refused.
  A Work request follows the machine's challenge, but a prompt opens only when the challenge's binding is the one `status`
  gave, its revision is 1, its choice is the digest the page computed itself from the exact fields it sent (in
  `serve.ts`'s order, `startPayload`), its nonce is 32 bytes and it has not expired. A prompt the browser closed is
  asked again only from Confirm, a tap, while the challenge lasts, and a proof is never sent after the channel, the
  machine's record or the grant changed. Removing this browser's own record needs no passkey; another device's asks every
  time.
- **New thread.** A project, an agent, a title, a first message and the machine chip. The chip is the shared
  `pickMachine`'s answer, "Freest: Mac mini" or the named machine, and says when that machine has no room and the
  thread will wait. A project is the same on two machines when `projects` gives the same identity (the remote's address and
  the first commit); one with no identity is offered under its own machine only. The chip is a receipt: Start recomputes
  the pick and sends only if it is the machine and project the person was shown, else it says the pick changed and sends
  nothing. Every machine's preference is Normal until the machines page (108h) keeps one. The start opens the new chat on
  the machine that took it.
- **A message and pictures.** A coding chat (`agent:`) has a box that sends `send`; a picture is read in 32 KiB chunks
  when the person presses its button, checked (PNG, JPEG or WebP, at most 4 MiB, the sizes the chunks add up to), and
  shown from memory, then let go.
- **Forget, Revoke, Revoke everywhere.** On every machine shown. Forget deletes that machine's record, and asks the machine
  to revoke this browser first when it is connected (its own device, no passkey); offline it is local only. Revoke sends
  `revoke` for a device id (empty is this browser). Revoke this browser everywhere asks every machine that is connected
  now, once each, and says how many it asked and how many it could not reach. R7's other form, one paired device revoking
  a lost one everywhere, needs the machine's list of connections and is 108h's.
- **The laptop's layout.** From 800 pixels, the machine list on the left and the opened machine on the right, the page
  widening to 1180 pixels on this tab; a phone keeps one column.
- **What moved.** `levels.ts` and the freest-machine rule are now in `packages/remote-channel` (`levels.ts`,
  `machinePick.ts`), so the page and the machine read one table; the desktop's `remote/levels.ts` re-exports it and
  `machines/pick.ts` adapts the machine's memory to it. `/app/`'s content policy gains `img-src blob:` for pictures held in
  memory, and no other page does.
- **Tests.** `apps/web/test/`: `machines.test.ts` (one record per machine in a storage that records every write, the old
  record moved, each machine connected with its own device id and K, Forget deletes only its host), `machineWork.test.ts`
  (the page drives the real `Server` with a stand-in authenticator: the first Work request, its grace and its reset on a
  reconnect, every level, every mismatched challenge field, Confirm, revoking, chunked pictures, nothing written),
  `machineThreads.test.ts` (the chip, a changed pick, a named full machine, each reason a machine is left out),
  `machinesUi.test.tsx` and `MacTab.test.tsx` (the list's states, each action only at its level, Revoke everywhere, switching
  machines); `packages/remote-channel/test/levels.test.ts` and `machinePick.test.ts`; `apps/desktop/src/remote/work.test.ts`
  (`status`'s grant, requests and binding); `apps/api/test/pages.test.ts` (the policy). The phone specs `e2e/machines.spec.ts`,
  `e2e/mac-vault.spec.ts` and the four states in `e2e/states.ts` run in CI and in a real engine, which also check the
  layout, the vault's keys and that a picture decodes as an image.
- **Not checked, and the owner's.** A real browser against a real machine over the dev relay or a tailnet, with Touch ID or
  Face ID answering a Work request's passkey, and a start whose new chat opens on the machine; every test here uses
  stand-ins and the practice machines (`/app/?demo=machines#mac`). Preferences, the connections list and Terminal, the
  preview and Update are the later phases', not this one's.

### 5. Threads on a chosen or the freest machine

New thread asks for a project, an agent (with its model and effort) and the first message, as Chat with Kit does, and
shows a machine chip: Freest (named, for example "Freest: Mac mini") or a machine the person picks. The pick is shown
before Start, never made silently.

**Which machines can take it.** Online now; the person's connection there holds Work; the machine has the project; the
agent is installed, turned on and signed in there; its disk is not at the critical level (`disk.rs`); and the person did
not mark it Manual only.

**Which is freest.** By the person's preference for each machine (Prefer, Normal, Less often, Manual only; T3 Code's,
kept on this client), then by room: how many agents that machine runs at once (`agentsAtOnce` from its memory) less the
lanes working or waiting there; then by free disk; then by name, so the same state always picks the same machine. When
none has room, the chip says so and the lane waits on the machine picked, as lanes past the memory cap wait (102h). A
pure function, `machines/pick.ts`, with table tests.

**The same project on two machines.** A project is the same when its remote's address (host and path, no user or
password) and its first commit match, read by each machine's shell with the app's own git rules (item 114). A machine
that lacks the project offers Move it there (part 10).

**What starts.** The `start` request names the project, the agent, the model, the effort, a title and the message.
The machine starts an ordinary lane through the sessions store, as 103d's `openLane` does, in the agent's Ask mode,
beside the person's own lanes; its asks are the machine's, and every connection with Answer sees them. A message to an
existing coding chat goes through `route`.

### 6. A terminal from that machine

With Terminal, Open a terminal starts a login shell on the machine in a project folder there or its user's home,
never a command named by the request. Each opening needs a passkey. The machine keeps the scrollback (5,000 lines and
8 MiB, T3 Code's); the client keeps it in memory only. A terminal from afar closes after 15 minutes without input, and
whenever its session drops. The machine's window lists terminals opened from afar, with which device opened each and
Close; the journal records that one opened and closed, never what was typed or printed.

A terminal is the person's own typing, as SSH would be: it is not an agent and is not read by Kit's dial. That is why
it is its own permission, off for every connection until the person gives it, and why nothing an agent writes reaches
it. On the client a terminal from afar does not let a program write to the clipboard.

The browser page needs a terminal emulator; the desktop has `@xterm/xterm`, and adding it to `apps/web` is the owner's
to allow (the owner allowed it on 30 Nov 2026: item 108k).

**What 108f built** (29 Nov 2026, built switched off like the rest of 108: a connection has no Terminal until the person
gives it at the machine).

- *The requests.* `term_open` takes `project` (an id from `projects`, or `null` for home), `cols`, `rows` and `passkey`;
  `term_input` takes `terminal` and `data` (at most 16 KiB); `term_resize` takes `terminal`, `cols` and `rows`;
  `term_close` takes `terminal`. Any other field, a command, program, arguments, environment, folder, path, shell or
  script among them, refuses the whole request as `malformed` before a passkey is issued or a folder is looked up.
  `apps/desktop/src/remote/terminals.ts` is the machine's side, and `serve.ts` serves the four only when the machine has it.
- *The folder.* `terminalFolder` (in `fromMachine.ts`) maps a project id to the folder of a project the machine itself
  listed, and `null` to home; any other word is unknown and refused. The shell starts through the app's own terminal
  host, which sends the shell a folder, a size and its two callbacks and nothing else: no shell id, no script and no first
  input, so it is the person's own login shell, chosen by the app's shell as for the terminal panel.
- *The permission and the passkey.* Work and Terminal are checked from the connection's own record before anything is looked
  up or challenged, again after its passkey, after the folder is read, after the shell has started, at each input and
  resize, and before each part of output. The passkey signs the channel and the exact opening (`["term_open", {project,
  cols, rows}]`), is used once, and is asked again at the next opening; one made for an Allow opens no terminal and one made
  for a terminal answers nothing else. Taking Terminal away, narrowing the level, a `set_level` from a Manage connection,
  Unpair and the switch each close that device's terminals at once, since every change is published and `enforce()` closes
  what the record no longer allows.
- *Input, resize and close* name the terminal's UUID (the shell's own number never leaves the machine) and work only for the
  connection that opened it, on the channel it opened it on: another device, or the same device's other channel, is told
  `no_terminal`. Output (`term_output`, base64url, at most 16 KiB a part) goes only to that channel.
- *Closing.* After 15 minutes without input (counted from the opening and from each input; output and a resize do not
  renew it), when the channel drops, when the device's last channel goes, on Unpair, when the switch goes off, when the
  shell exits, when permission is withdrawn, at the machine's own Close, and when more than 8 MiB of output waits to be sent.
  The device is told with a fixed reason. A shell that finishes starting after its channel went is stopped as its number
  arrives.
- *Output and its pace.* A part is sent, then the shell's output credit goes back, and a flood is held to 512 KiB a second
  after a 256 KiB burst, so the reply to a keystroke waits behind at most one part, not megabytes, and the shell is held
  back by its own credit as a slow terminal would hold it. The machine keeps the newest 5,000 lines and 8 MiB in memory and
  erases them at close; no request reads them back yet, since a terminal ends with its session.
- *The journal* records that a terminal opened and that it closed, with the device and a fixed reason, in memory. It never
  holds a byte typed or printed, nor the folder. The machine's window (Settings, Sharing and access) shows a Terminal toggle
  beside each Work connection and lists the terminals opened from afar, with the device that opened each and Close.
- *The client.* `@manut/machine-client` has `MachineTerminal` and `MacRemote.openTerminal`: the scrollback (the same two
  limits) lives in memory and is erased when the terminal ends, the session drops, the machine is forgotten or Terminal is
  taken away; output is believed only as base64url of at most one part for a terminal it knows, with the output of at most
  four unknown terminals held while an opening is awaited. The desktop's card (Settings, Machines) offers home or the
  machine's own projects, Open (with the passkey sheet) and Close, in an `@xterm/xterm` with no addon: a program's request
  to write or read the clipboard (OSC 52) is consumed before it is parsed, a link it prints (OSC 8) is shown and never
  followed, and typing goes out in slices of at most 4,096 characters with at most 64 KiB waiting.
- *The web half.* The owner allowed the dependency on 30 Nov 2026; 108k's card is described below.
- *Tests.* `terminals.test.ts` (every named field, each level, a passkey each opening and for its words, the folder rule, the
  15-minute idle on a stand-in clock, the channel's end, narrowing during each await, the scrollback, the pace, and the
  journal), `terminalsHost.test.ts` (through the real `RemoteMac` and a fake relay), `apps/api/test/remote-mac.test.ts` (a
  terminal across the real relay object, no marker in any frame), `machine-client`'s `terminal.test.ts`,
  `machines/terminalIo.test.ts` (the clipboard rule on xterm's own parser), the Settings tests, and two browser specs
  (`e2e/machine-terminal.spec.ts` for the card and its screen, and a terminal state in `e2e/remote-settings.spec.ts`).
  Sixty mutants were each run against the tests that name them, and all fail them: a field check removed, `command`
  allowed in `term_open`, a shell handed to the shell host, the folder read from the request or falling back to the word
  sent, the requests served without a store; each Terminal check removed (after the folder, after the shell starts, at
  input, at resize, at output, `enforce`, the publish on a level change from afar, Work-only for the Settings toggle); the
  opening's passkey skipped; ownership by device or by session dropped; idle renewed by output, set to 16 minutes or not
  renewed by input; the end with the channel, with the device and with the switch removed; the journal given the folder or
  output; the scrollback limits changed and its erasure removed; the pace, the credit order, the clock clamp and the backlog
  close removed; the size limits widened; the client's early-output hold, bounds, project check and end on a status removed;
  the card's close of a terminal that opens after it went, and its Settings note and Work-only switches; and the clipboard
  handler, the link handler, the slicing, the replay and the cap on a paste (the last four in a real browser). Four survived
  at first (output after a narrowing, the switch's own clear, the erasure of the buffer, and the cap on a paste, which only
  a real xterm exercises), a test was added for each, and every file was restored. Not checked
  here: a real shell started by the Rust side from a remote request, the real passkey sheet, and a second Mac; the Rust
  shell start is the terminal panel's own, unchanged.

**What 108k built** (30 Nov 2026, still behind the same machine sharing switch).

- The browser's selected machine now has a Terminal card, beside its chats. Only a live connection with Work and
  Terminal, on a machine that serves `term_open`, sees it. Start in offers Home folder and that machine's own projects.
  Open uses `MacRemote.openTerminal`, including the browser's existing passkey flow and its Confirm retry after a
  cancelled prompt. Every opening asks again, even just after another opening or a Work request.
- The card loads `@xterm/xterm` **6.1.0-beta.338** and `@xterm/addon-fit` **0.12.0-beta.334**, exactly the desktop's
  versions. Fit follows the card's width and height on a phone. No clipboard, link, image, serialization or GPU addon is
  loaded. `APP_POLICY` is unchanged: the emulator's DOM renderer uses the inline styles it already allows.
- `packages/machine-client/src/terminalIo.ts` now holds the desktop's OSC 52 refusal, inert OSC 8 link handler, 4,096
  character input slices and 64 KiB waiting-input cap. The desktop re-exports these same helpers. The package has no
  xterm dependency: its clipboard helper takes only the parser surface it needs. The browser installs the refusal after
  Fit and before replay, so a program's clipboard write and read are consumed even if an earlier addon handles them.
  A paste over the remaining cap is dropped whole; accepted slices remain ordered and never split a surrogate pair.
- The shared client's 5,000-line and 8 MiB replay stays in memory only. The screen resets the emulator's own buffer,
  disposes it, and removes its DOM when the machine closes it. Permission withdrawal, a dropped session, Close, changing
  machines and leaving the page end it too. The card owns the shell's lifetime, so React StrictMode can restart the
  renderer's effect without closing a newly opened shell. An opening answered after its card went away closes at once.
  Input failures end the terminal rather than silently losing subsequent typing.
- Open, Close and the existing passkey Confirm use `OWNER_TAP` for a 44px target. The web app currently serves English
  only; its terminal words reuse the desktop's English where the actions match.
- Tests: `apps/web/test/machineTerminal.test.tsx` drives the card with the real emulator parser and shared client,
  with only rendering and sizing stood in; `machineWork.test.ts` drives the real machine server and passkey verifier
  with a stand-in shell. They cover permission, fresh passkeys and cancellation, replay and live OSC 52 refusal,
  inert links, paste bounds, machine close, StrictMode, late openings, memory erasure and no terminal storage writes.
  `apps/web/e2e/machine-terminal.spec.ts` adds the phone states, actual fitting, typing, paste and link clicks over the
  real emulator and client, on all four phone projects (two Chromium, two WebKit). Its stand-in machine names each
  terminal anew, as the real one does, and records `confirm()` beside `window.open`, so a click that reached xterm's own
  link handler fails the spec. What only a real phone, the deployed content policy, a real passkey sheet and a real
  remote shell can show remains for the lead or owner to check.
- Mutation checks killed four mutants with the assertions for their rules: the shared OSC 52 handler returning false;
  the web renderer omitting that handler; the web card treating permission as always present; and the shared client's
  permission check treating Terminal as granted. The first two reached the test's earlier clipboard handler, the third
  showed the card to all three forbidden grants, and the fourth made `may("term_open")` true without Terminal. Each source
  file was restored before the final suites.
- The phone spec was then mutation-checked on Pixel 8 (Chromium). It kills the card without its link handler, a handler
  that writes the clipboard from OSC 52, permission treated as always present, a Close button without `OWNER_TAP` (34px),
  an uncapped paste, and a machine close that is ignored. It does not see two changes that only the unit tests kill
  (each run): the clipboard refusal left out altogether, which changes nothing in a page with no clipboard addon, and
  the emulator not reset before it is disposed, which the spec has no handle on.

### 7. The browser and pictures from that machine

**Pictures** in a chat (what the person or an agent attached, a screenshot an agent took) come with Watch, on request,
as PNG, JPEG or WebP of at most 4 MiB, scaled down by the machine when larger. SVG is refused: it can carry script
(item 98's lesson). The client shows them from memory and keeps none.

**The browser** is a lane's preview. With Work, View preview has the machine open the preview in a window of its own
built as the outpost's is: no capability names it, the shell refuses its commands, its navigation stays on the
preview's origin, pop-ups are refused. It opens only addresses on ports that machine's own previews started (`preview.rs`,
`running.rs`), so it cannot be pointed at the shop's network or the internet. The machine sends a picture of that
window at most once a second while the client shows it, and when it changes. Clicks and typing go to that window only
while the person holds Take control, and the window shows that someone is in control. The page's own scripts run on the
machine; nothing of it runs in the client's origin. How the shell takes the window's picture is read in 108g.

#### What 108g built (30 Nov 2026)

- **The isolated window.** `apps/desktop/src-tauri/src/preview_view.rs` copies the outpost's window boundary, with the
  label `preview-view`: no capability names it, and the shell's caller guard refuses it by name (`caller_allowed` in
  `lib.rs`), whatever a window registry says, as it refuses the outpost's. Pop-ups are denied and navigation is confined to
  the exact preview origin. The window is incognito, has no inspector, and does not take focus. An opening supplies only a
  port. The shell builds the address itself, from the live `Previews` roots and `running::lane_ports` (108g built it as
  `http://localhost:<port>/`; 108l below holds the preview's own address instead): `preview_roots` offers only previews, so
  a chat's or terminal's listener never qualifies, and a look that failed answers no. The port is checked again once the
  window is built, at every navigation, and at every picture, control and input; the window closes when that preview
  disappears. One preview window is allowed per machine; another
  opening is refused as busy, which the Mac passes on as `one_preview`, so the phone says the Mac shows one preview at a
  time (item 110b), where before it reached the phone as `not_taken`. A newly created window waits for its first page
  load instead of treating its initial blank
  address as an escape. A page that loads again runs `preview_view_close_all` (beside `preview_close_all`, in
  `TauriHost.reset`): the names of its views lived in the page's memory, and a window nobody can name would keep the machine
  busy for good.
- **How a picture is taken.** The locked sources were read: Tauri 2.12.7's `with_webview` and
  `PlatformWebview::inner`, wry 0.57.1's native webview handle, and objc2-web-kit 0.3.2's generated `WKWebView.rs`.
  The binding is `takeSnapshotWithConfiguration_completionHandler`. Its typed wrapper needs the disabled
  `WKSnapshotConfiguration` feature, but its exact Objective-C selector accepts a null configuration. The existing
  `objc2::msg_send!` calls `takeSnapshotWithConfiguration:completionHandler:` with that default, through this preview's
  own WKWebView on the main thread. No new crate or feature is needed. `preview_view/mac.rs` reads the returned
  `NSImage`'s TIFF representation in the callback, copies only bytes to the worker, then uses ImageIO to bound the pixels
  and encode PNG in memory. ImageIO declarations and option keys were read in the installed SDK headers; the encoder
  reuses `computer/mac.rs`'s ImageIO pattern, without any of that module's capture or input paths. A snapshot has a
  five-second timeout and a late callback is discarded. Sources are limited to 64 MiB and 64 million pixels. This is
  WKWebView's own content, not the screen: it needs no Screen Recording permission. No screen capture, Accessibility
  permission, System Settings, or permission-request path was added or called. On other operating systems the small
  `Snapshot` trait explicitly reports `snapshot_unavailable`, and the client closes with an unavailable message.
- **The picture boundary.** Native pacing uses a monotonic clock, prevents overlapping captures, and leaves at least
  one second between a completed capture and the next. Only changed raster bytes and dimensions produce a new picture.
  The machine's bounded scaler loop reduces pictures above 4 MiB or 4,096 pixels on either side and refuses a producer
  that cannot shrink them. PNG, JPEG and WebP signatures are checked; SVG is refused. `remote/views.ts` independently
  checks the raster, cap and dimensions, and sends a stable frame UUID in 32 KiB base64url chunks. The shared client's
  `MachinePreview` verifies every chunk's frame, offset, size, type and dimensions, then the complete raster signature.
  The native ImageIO encoder and scaler run headlessly against a synthetic PNG fixture; the webview producer is a stand-in
  in tests, since a test must not open a window.
- **Work and Take control.** The existing shared permission table and session passkey path now serve `view_open`,
  `view_input` and `view_close`. Payloads have exact field lists; no URL, hostname, script, title or shell choice crosses
  this boundary. The passkey binds the port or action, the device and the channel. Work is checked before a challenge,
  after asynchronous work and at every action. Views belong to one device on one channel. Looking at pictures never
  renews the fifteen-minute Work grace; opening and control or input do (108l: past the grace a picture is refused and
  never challenged, and letting go of control no longer renews it). Only a held Take control reaches the native
  window's input route, which checks its own held state too and shows a translated control title. Release stops local
  input immediately; pending input is checked again. Click coordinates are normalized to this window, and typing is at
  most 4,096 UTF-8 bytes, passed as JSON values to that webview alone, never as OS input.
- **The two clients.** The desktop coding chat and the browser coding chat offer View preview at Work, with a port
  field, an image, a held Take control button and typing. They poll only while their screen is showing, one second after
  the previous poll completes, and render only a memory Blob URL in an `img`, never an iframe, HTML, SVG or a remote page.
  Each replacement revokes the old URL. Closing, hiding, switching chats or unmounting erases it and closes the view;
  a late opening is closed too, and the desktop keys its sheet by machine so identical chat ids cannot reuse another
  machine's picture. A session ending, Unpair, narrowing Work or switching sharing off closes on the machine.
  A fifteen-second viewer lease closes even when the final close request is lost. Nothing of a picture goes to a vault,
  local storage, a journal or a file. Desktop words are in English, Japanese, Korean and Chinese dictionaries; the web
  app currently has only its English dictionary.
- **Proof and limits.** Rust: `preview_view.rs` (33 tests, in Tauri's mock runtime and over stand-ins for the process
  table and the webview's snapshot) and the caller guard's three in `lib.rs`. They hold the port decision in layers
  (`allowed_port`, `preview_roots`, `owns_from`, the opening, its recheck once the window is built, navigation, every
  look at the window), the hold (`set_control`, `deliver`, and the real `input` through a window), the pace and changed
  content on a clock the test sets, the 4 MiB and 4,096 pixel caps with a scaler that does not shrink, SVG under every
  label, the input bounds, and the slot's life with its window; the ImageIO encoder and scaler run on a real PNG with no
  window, and a test reads `mac.rs` for any screen-capture or permission call. TypeScript: `views.test.ts` (the
  machine's half over the real `Server`: Work, the passkey's exact words, malformed fields, a refused port, other
  devices and channels, the hold, pace, chunking, a late opening or capture, a lease that ran out during a capture,
  release during pending input, every closing path), `viewsHost.test.ts` (the same over the real encrypted `RemoteMac`),
  `machine-client`'s `preview.test.ts`, the two Preview components' tests, `apps/api/test/remote-mac.test.ts` (no
  picture or typing marker in any frame the real relay carries), and two Playwright specs:
  `apps/desktop/e2e/machine-preview.spec.ts` (the app's own `MachineViews` with a recorder for the window) and
  `apps/web/e2e/machines.spec.ts` (the web demo's pretend machine, in four phone-sized browsers). Sixty-two mutants were
  each run alone against the tests that name them, and 61 fail them. Port check: twelve in `preview_view.rs` (the kind
  filter or the port dropped, port 0 allowed, the opening or its recheck skipped, navigation asking nobody or comparing
  only the host, a look or a view's check ignoring the preview's end, a failed look saying yes, the roots not marked as
  previews, the shell's answer always yes) and four in `serve.ts` and `views.ts` (port 0, a fractional port, an address
  field, a refused port opened anyway). Take control: eleven in the shell (input delivered without the hold, after its
  sender gave up, to a loading page or another view's name; arming a loading page, or before the title says so; release
  not releasing; the title never saying control) and eight in TypeScript (the machine's early return and its queued
  check of the hold, alone and together; release; the client's click, typing, local release and acknowledgement). The
  caller guard: four (the preview's or the outpost's name dropped, the registry asked first or never). Also Work (Take
  control and opening at Watch), SVG, the size caps, the pace, and every way a view closes. One survives, and is
  equivalent: the machine's early return for input without a hold (`views.ts`), whose check the queued input repeats;
  with both gone the tests fail. A first pass left one more alive (a picture that finished after the viewer's lease ran
  out was still sent); a test was added and it died. Every file was restored. The app was never started and no window of
  it opened; headless browsers ran the two specs, and no permission prompt was raised. Not checked here, for the lead
  and the owner: the real WKWebView snapshot callback, how a real page answers the injected click and typing, the
  window's title and look on a real screen, and a second machine.

#### What 108l changed (1 Dec 2026)

The lead's review of 108g found seven things, and nothing in them blocked its merge. Each is fixed here with a test that
fails without it; Take control's approval is as the lead decided it (a person's own hands in their own preview), and no
per-click approval was added.

- **The window holds the preview's own address, not only its port.** A port number cannot tell a preview on `::1` from
  another program on `127.0.0.1` with the same port, and `localhost` may reach either. `running.rs` now reads each
  listening socket's local address with its port (a `Listener`; macOS by the SDK's offsets for the family flag and the
  address, 288 and 312 in `socket_fdinfo`, which `offsetof` on the SDK's own structures gave and a test proves against real
  sockets in both families; Linux from the `tcp` and `tcp6` tables). The lane rows carry them to the shell and never to the
  page, which is sent the ports as before. `preview_view.rs` loads `http://<address>:<port>/`, where the address is the
  loopback one of its preview's own listeners is reached at: `127.0.0.1` or `::1` (any `127.x`) as bound, a wildcard
  (`0.0.0.0`, `::`) at its own family's loopback, and a socket on any other address never. An exact loopback is preferred
  to a wildcard, since a program that binds a loopback address of its own can shadow a wildcard. Navigation is held to that
  exact origin, so a page that links to `localhost:<port>` by name is refused (the window stays where it is), and the view
  keeps the address and port it opened on: every look and every navigation finds a preview still listening there, or the
  window goes. What this does not close: a preview on a wildcard can still be shadowed by another program binding a
  loopback address of the same port, which only a look at other programs' sockets could tell, and the walk reads nothing
  but the previews' own trees (108m below closes it).
- **Reading, letting go and closing never ask.** `viewQuiet` (`remote/views.ts`) says which view requests may never issue a
  challenge. A close and a release of control are done whenever they come, with whatever passkey they carry or lack, so a
  refusal can no longer leave the native hold up until the viewer's lease ran out; and a release no longer renews the 15
  minutes, or a lapsed device could re-arm itself with one. A picture past the 15 minutes is refused as `passkey_required`
  and never challenged, so a client that keeps polling cannot fill the 16 challenges that Allow and Start share (each
  waited a minute, and nobody answers one for a poll). The shared client reads that refusal, and the challenge of a machine
  built before this, as the end for want of use, and closing then goes through at once. Opening, Take control, a click and
  typing ask as before.
- **The picture's pixels are counted before the TIFF is built.** `preview_view/mac.rs` tested only the byte length after
  `TIFFRepresentation` had written every pixel out, and a point-size cap said nothing of a 2x bitmap. It now reads the
  pixel size of the image's largest bitmap (`NSImageRep`; a drawing that leaves a side open counts at one pixel to a
  point) and refuses a picture over the 64 million pixel cap, or one that says no usable size, before it asks for a TIFF.
  A headless real `NSImage` made from the fixture proves the getters are read right and hands its TIFF through the same
  gate to the encoder.
- **The process walk is off the main thread, and `prepare` asks busy before it walks.** WebKit calls the navigation hook on
  the main thread, and the hook walked the preview's processes (a table read for each of up to 400) before it answered. It
  now asks only the newest look the commands made, which they make off the main thread at every picture, control and
  input, and at the opening itself (`Standing`): a look that found the preview listening at its exact address is believed
  for five seconds, and none, an old one or one that found it gone is not, so a window nobody looks at any more follows
  nothing. The cost is that a navigation within five seconds after the preview ended and another program took its address
  and port can be let through once; the next look, about a second later while anyone watches, closes the window. `prepare`
  asks whether the one window is taken before it reads the process table, and once more as it takes the slot.
- **Input without a hold is refused.** `views.ts` answered `done` to a click or typing that arrived with no hold, and to one
  a release dropped while it waited behind an earlier native call, though nothing reached the window. It answers
  `not_taken` for both, so the grace is renewed only by input that was delivered. `MachinePreview` drops its local hold
  when the machine refuses a click or typing, unless the person pressed Take control or let go again since; no answer and a
  challenge say nothing about the hold. The one refusal that does not drop it is `loading`: a click or typing that comes
  while the page is loading again (right after a click that navigated, say) is not delivered, but the person still holds
  control and the window still shows it. `MachineViews.action` leaves its hold, `Server.#work` refuses the input under that
  word and renews nothing, and `MachinePreview` keeps its own, so the two never disagree; the person clicks again once the
  page has loaded. The phone's note for it is the `not_taken` words, which this case had before, and `noteFor` knows the
  word, or it would read as a passkey refusal. A machine built before this still says `not_taken`, and a phone drops its
  hold for that.
- **Downloads are refused by having no hook.** 108l first gave the window a download hook that answered no, in case a later
  wry changed what it does with none. The lead's review found that the hook made it worse. wry 0.57.1
  (`wkwebview/navigation.rs`) answers a download action `Download` whenever a hook exists, before the hook's own answer is
  read and without asking the navigation hook, so an `<a download href>` on the page (or a Take control click on one) made
  WebKit request any address, on the shop's network or off it, which 108g's window never did; wry cancelled it only once the
  response had arrived. The window has no download hook now: wry answers `Cancel` before any request is made and installs no
  download delegate. The refusal rests on wry's default, and a test fails if `preview_view.rs` gives the window a hook; an
  upgrade of wry should read `navigation_policy` again.
- **The manifest names `NSImage`**, and `NSImageRep` for the pixel check, rather than lean on the features tauri and tao
  turn on. `NSImageRep` is the one feature this adds to the build; no crate is added and `Cargo.lock` does not change.
- **The two stand-in machines** (the desktop spec's and the web demo's pretend Mac) answer as the real one now does.
- **Proof and limits.** Rust: `preview_view.rs` 31 to 40 tests, `preview_view/mac.rs` 2 to 6 and `running.rs` 39 to 43, in
  the mock runtime and over stand-ins for the process table; TypeScript: `views.test.ts` 16 to 22, `preview.test.ts` of
  `machine-client` 11 to 15, and one line of `viewsHost.test.ts`, which said that typing with no hold was done (`serve.test.ts`
  and the two Preview components' tests pass as they were). Every mutant was run alone against the tests that name
  it, and all of them died after one test was added for the one that survived (`prepare` recording the look that lets the
  first navigation through, which the opening's own later look had hidden): 14 for the address and its readers, 8 for the
  passkey rules and the client's reading of them, 5 for input without a hold, and 11 for the pixel gate, the walk, the
  download hook (since removed, see above) and the manifest. The two Playwright specs that carry the preview ran headless
  and passed. The app was never started and no window of it opened. Not checked here, for the lead and the owner: a real
  WKWebView on a preview listening on `::1` beside another program on `127.0.0.1`, how a real dev server and page behave at
  `http://127.0.0.1:<port>/` or `http://[::1]:<port>/` instead of `localhost` (a CORS allow-list, an OAuth redirect or a
  cookie that names `localhost`), the navigation hook with real WebKit, and the real snapshot callback with the new pixel
  check.
- **After the lead's review of this item (1 Dec).** Three more things. The download hook above is gone and the loading
  refusal above is new, each with a test that fails without it; and the comment in `machine-client/src/preview.ts` on the
  release that follows a Take control the person gave up (it still said that a release renews the 15 minutes) now says what
  is true, that the release asks for no passkey and renews nothing. A comment cannot fail a test, so one was added that
  holds what it says: a passkey sheet kept open while the person lets go, then the machine's `done`, then a release that
  carries no passkey and opens no sheet. Tests: `preview_view.rs` stays at 40 (one test replaced: it reads the file for any
  download hook and for the event that would answer one), `views.test.ts` 22 to 25 (a click and typing refused as loading
  with the hold standing for the next input; no renewal of the 15 minutes; a view that ended meanwhile refused as not
  taken), `preview.test.ts` of `machine-client` 15 to 17 (the client keeping its hold on loading; the release after a
  gave-up Take control), and one more reason in the table of the Mac's refusals in `macRemote.test.ts`. Nine mutants, each
  run alone against the tests that name it, all died: a download hook put back; in `views.ts` a loading rejection thrown as
  before, loading said for a view that had ended, and loading dropping the machine's hold; in `serve.ts` loading renewing
  the 15 minutes and loading answered as `not_taken`; in `preview.ts` the client dropping its hold on loading; in
  `remote.ts` `noteFor` not knowing the word, and a release asking for a passkey like any act. Not checked here: that a real
  WebKit answers a download action with no hook as wry's source says (read, not run), and a click on a real page while it
  loads.

#### What 108m changed (1 Dec 2026)

Three points the lead's reviews of 108j and 108l left, in what lets another machine's preview and the local road reach a
machine. Each is closed with a test that fails without it.

- **Another program on the preview's loaded address keeps the window shut.** A preview that listens on a wildcard (`::`,
  as Next.js and Express do) is loaded at `[::1]`. On macOS another program the same user runs can bind exactly `::1` with
  the same port beside the wildcard (SO_REUSEADDR, which Node's libuv sets on every server, lets it), and the kernel then
  hands it every connection to that address, since a socket on an exact address is chosen before a wildcard; each look
  and navigation still found the preview listening, because only the preview's own sockets were read (108l above named
  this as what it did not close). Each look now also reads, after the previews' own sockets, every socket listening on the
  port that a read can find (`running::listening_on`), and the gate (`alone_at` in `preview_view.rs`) refuses when one that is
  not the preview's would take or share the loaded address's connections: one on exactly that address, or, when the
  preview reaches it only by a wildcard, one on the same wildcard (two sockets that both set SO_REUSEPORT share). Another
  program's wildcard is never chosen before a preview's own exact socket, so it refuses nothing. A socket is the preview's
  only when the previews' own read found that very socket by the kernel's name for it, which every `Listener` now
  carries: the inode on Linux, and on macOS `soi_so` from `proc_pidfdinfo` (offset 160 of `socket_fdinfo`, from `offsetof`
  on the SDK's structure), which XNU's `fill_socketinfo` writes as a keyed hash of the socket's kernel address, the same
  whichever process is asked. The opening, every look and so what the navigation hook believes (`Standing`) all hold to
  it, and a window already open is closed at the next look, about a second later while anyone watches.
- **A bind at the loaded address finds what no read can see (round two, after the lead's second review).** On macOS the
  read finds only sockets in a descriptor table (next point), so a program of the same user's could bind exactly `::1`
  beside a preview's wildcard, keep the socket out of every table, take every connection to `[::1]` and pass every look.
  Where a preview reaches the loaded address by a wildcard alone, each look now also binds a fresh socket to exactly that
  address and port, with SO_REUSEADDR and without SO_REUSEPORT, never listens on it and closes it at once (`taken_at` and
  `bound_at` in `preview_view.rs`). macOS lets such a bind beside a wildcard and refuses it with EADDRINUSE while any socket
  of any user sits on exactly that address and port, however it is held (XNU's `in_pcbbind` and `in6_pcbbind`, whose last
  lookup is of the exact address alone), so EADDRINUSE, or any other failure, refuses the window. Probes bind one at a
  time, since two at once would each find the other, and only a socket this process alone holds (`lone_socket`): a bound
  socket that does not listen drops every new connection to its address, and macOS cannot make a socket close-on-exec as
  it makes it, so a copy taken by a program started at that moment would keep the preview cut off at that address for the
  program's life (the whole Rust suite, which starts git all the time, met it twice in one run). Each socket is made
  close-on-exec and close-on-fork, after which no `fork` or `posix_spawn` gets it, and is used only if no other holder
  took it first (`running::socket_shared`, from `PROC_FP_SHARED`); one that was taken is closed unbound. A system that
  drops `FD_CLOFORK` (the one on CI's macOS runner takes the flag and keeps only close-on-exec) leaves a moment more: a
  program started while a probe's socket is open holds it until it runs its own program, about a millisecond. A preview on
  exactly the address is not probed, since its own socket is what a bind there finds, and Linux runs no probe: it refuses
  an exact bind beside a listening wildcard whoever asks, unless both set SO_REUSEPORT, and its table lists every socket.
  The probe is asked first, as one bind against the read's walk of every process. What it costs: a connection that begins
  in the microseconds a probe is bound finds it and waits for its first resend.
- **How every listener is read.** Linux reads `/proc/net/tcp` and `tcp6`, which list every socket on the machine, and a row
  it cannot read refuses the whole table. macOS has such a list, `net.inet.tcp.pcblist_n` (and `pcblist64`), but on macOS
  27.2.1 it gives a program without Apple's private `com.apple.private.network.statistics` entitlement, which `netstat`
  holds, its own sockets only: a probe outside any sandbox got 3 records of the 358 its header counted, while `netstat`
  listed 35 listening sockets. A gate built on it
  would pass every test whose sockets are all its own and never see another program's. So macOS reads every process this
  user runs instead (`proc_listpids` for the effective user, then each one's descriptors and sockets, as the previews' own
  are read). A program of another user cannot bind over a socket of this user's: XNU's `in_pcbbind` and `in6_pcbbind`
  refuse a non-root binder when a wildcard lookup finds a socket of a different user, and root can do anything here
  anyway. The read took about 3 ms for 1,475 sockets in 689 processes on this Mac. It is bounded (8,192 processes, 32,768
  sockets, 262,144 descriptors in one process, 16 MiB a Linux table) and fails closed: past a bound, on a list that may
  have been cut short (one that fills the room it was given), or on a process of this user's that refuses to be read, the
  read is refused whole and the window with it. A process that has ended or waits to be reaped (`ESRCH`; a zombie answers
  so) and a descriptor closed or replaced since its process was read (`EBADF`, `ENOTSOCK`) hold nothing and are skipped.
  So is a process that refuses (`EPERM`) because it now runs as another user, which the read asks of the system
  (`PROC_PIDT_SHORTBSDINFO`, given for any process): one that started a setuid program since the list was made, as `ps`,
  `top` and `sudo` are on macOS and as dev tools run `ps` all the time, which would otherwise have closed an open window
  now and then. The read runs with the looks, off the main thread, and only for a port one of the previews listens on;
  the navigation hook still asks only the newest look. What the macOS read cannot see is a socket in no descriptor table
  it reads, which still takes connections: one a program keeps as a Mach fileport (`fileport_makeport`, then a close), one
  inside an SCM_RIGHTS message nobody has received, one handed to a setuid program it started. The bind above finds such
  a socket on the loaded address. What stays the read's alone is a socket that shares the preview's own by SO_REUSEPORT,
  which needs the preview's server to set it; one of those kept out of every table goes unseen.
- **One device's challenges refuse that device and no other.** Every ask that needs a passkey (Allow, an answer, Start, a
  move) takes a decision challenge, and an unanswered one waits out its minute, so one device that asked and never
  answered filled the 16 and refused every other device's Allow and Start. A device now holds at most 4 at once
  (`DECISION_DEVICE_LIMIT` in `packages/remote-channel/src/decision.ts`), and all of them together 28 (`DECISION_LIMIT`,
  which was 16): the seven devices a Mac pairs at most, at four each, so a full share is refused to its device and to no
  other. Two a device inside the 16 was tried first and refused a sequence the serve tests already had: a second step
  refused before its passkey is read (a question reworded or closed while the person looked at Face ID, a move whose list
  changed) leaves its challenge to wait out its minute, as a cancelled passkey sheet does, so four leaves room for three of
  those and the one being answered. Round two: such a step no longer leaves its challenge waiting. An answer the machine
  refuses before its check (a question closed or reworded while the person looked at Face ID, a move whose list changed,
  a level narrowed meanwhile) spends the challenge it names as a checked one does: `Server.handle` calls
  `DecisionChallenges.spend` for a refused request's passkey answer (an Allow's `answer`, every other request's
  `passkey`), which drops the challenge only when it waits for that same device. Once in `handle`, so no handler's early
  refusal has to remember it.
- **A full local-door pool gives up only a socket that has waited two seconds.** A device holding seven addresses or more
  could make every group of the waiting pool hold one place, and a full pool then gave up the oldest of all, so the device
  evicted a paired desktop's waiting socket by opening sockets until the desktop's was the oldest. The first round's
  answer, never to give up a socket alone at its address and to refuse a newcomer once every address held one, let eight
  silent sockets on eight addresses keep a desktop out, each place won again only when its 10-second wait ended, a time the
  device knows: cheaper and steadier than the eviction, since link-local and ULA addresses cost nothing (the lead's second
  review). A full pool now gives up a socket only once it has waited `EVICT_AFTER` for its hello, two seconds from its
  accept, the oldest such of the address that holds the most places, and refuses a newcomer only while no waiting socket
  is that old (`Unauth::admit_at` in `remote_door.rs`). No address holds more than its 4, as before. A desktop sends its
  upgrade as it connects and its hello one round trip after the answer, milliseconds on a home network and a few hundred
  on a crowded Wi-Fi, and a lost packet goes again after RFC 6298's floor of one second, so two seconds covers one loss
  and a desktop in its hello is never evicted; one second would have covered none. What it costs: a device that renews
  all eight places within every two seconds, and wins each race against the desktop's next try, still keeps it off the
  local road, five times the work of the 10-second wait, and now a device with only a few addresses can try that too,
  where the first round left it no way; and a socket that waits two seconds without its hello can be given up, which a
  desktop in its hello never is. Either costs that road only, and the desktop goes by the tailnet or the relay. A desktop
  that dialled two of the machine's addresses from one of its own keeps both through its hello. The tailnet's door, whose
  every peer is 127.0.0.1, gives up its oldest as before.
- **Proof and limits.** Rust: `running.rs` 43 to 47 tests (the whole table's parser; the macOS read's rules and its bounds
  over a stand-in table, on any unix; and a real one, in which a child process holds a second socket on the test's own
  address and port, found by the read of every listener and named apart from the test's), `preview_view.rs` 40 to 42 (the
  gate's rule, and a window kept shut and then closed when another program stands on `::1`) and `remote_door.rs` 43 to 44
  (a device with forty addresses at a waiting desktop; the twelve-address case now refuses the ninth and later rather than
  evict), and the lane row's test, which now says one socket held by two processes is one listener and two sockets on one
  address are two. TypeScript: `decision.test.ts` 15 to 16 (a device's share; the 28 filled by seven shares), and
  `serve.test.ts`'s sixteen-challenge test made the end-to-end one: a phone holds its four and is refused twenty more while
  the other phone's Allow is settled, and `MAX_PHONES` times the share fits in the total. Eighteen mutants, each run alone
  against the tests that name it, all died: the gate ignoring other sockets, naming a socket by address and port alone,
  counting a wildcard against an exact socket, a failed read saying yes, the opening skipping the read, the macOS read
  seeing this process only (as `pcblist_n` does), a process that will not be read skipped, a read past its bound cut short,
  the socket's name not read, a process that refuses always left out, and one that left this user, or a socket of one,
  still refusing the read; no device share, a share one larger, every device's challenges counted as one's, the share
  counted before the expired are cleared, and the total back at 16; and a full pool evicting a socket alone at its
  address. Not checked here: a real dev server and a real intruder before a real WKWebView, and the Linux reads, which only
  CI's Linux runner runs (their parsers' tests run on any unix).
- **Proof and limits, round two.** Rust: `preview_view` 48 to 53 tests (the gate with a socket no read can see, a probe
  that failed, and a preview on exactly its address never probed; and, against real sockets on the Mac's loopback, the
  probe in both families, beside a shadow that also sets SO_REUSEPORT, and for an address the Mac does not have; a shadow
  on exactly `::1` kept as a fileport by the test's own process, and one kept unread in an SCM_RIGHTS message by a `sleep`
  child, each taking the connection to `[::1]` while the read of every listener misses it and the bind finds it; a probe
  asked while another holds the lock waiting for it; and the probe's socket made close-on-exec, and close-on-fork where
  the system keeps that, another holder seen while a duplicate or an inheriting program has it, and one another holder
  got first never used; the tests wait a few seconds at most wherever they expect an address free, since on CI's runner a
  program another test starts holds the test's sockets until it runs its own program) and
  `remote_door` 44 to 45 (the old flood from forty addresses never evicts a desktop in its hello, and a socket that
  waited the grace goes; a desktop refused while a device's sockets are young gets in at exactly the grace and stays; the
  address holding the most gives up its oldest before an older lone socket; staying full costs eight new sockets each
  grace, and seven let the desktop in). TypeScript: `decision.test.ts` 16 to 17 (`spend` frees its own device's place and
  no other's), `serve.test.ts` 37 to 38 (four answers refused as their questions closed or changed leave the device's
  share free, and a fifth goes through; an Allow refused for a narrowed level leaves nothing waiting) and
  `moves.test.ts` (a move refused for a changed list leaves nothing waiting). Twenty-five mutants, each run alone against
  the tests that name it, all died: the gate ignoring the probe, probing a preview on exactly its address, a failed probe
  saying nobody, the probe without SO_REUSEADDR, the probe with SO_REUSEPORT, any failed bind counted free, probes not
  one at a time, the app's probe never binding, the read dropped for the probe alone, a socket another holder has used
  anyway, the probe's socket not close-on-fork, and the shared check always saying no or reading the wrong field; the
  pool with no grace, a pool that grows instead of refusing, the grace's edge read as more than, no preference for the
  address holding the most, the newest old socket going first, the tailnet's door waiting the grace, and no cap of four an
  address; a refused answer spending nothing, an Allow's answer looked for under `passkey`, `spend` dropping another
  device's challenge, `spend` dropping nothing, and only a move's refusal spending. Not checked here: a setuid child
  holding the socket (a test would need a setuid program of its own), and a real dev server and intruder before a real
  WKWebView.

### 8. The machines page

On the client (the browser page and the desktop), one row per machine:

- Its name, online or when last seen, and the road in use.
- Version, and whether an update is ready.
- What runs: lanes working, lanes waiting, asks waiting on the person.
- Room: "2 of 3 agents" from its memory and lanes, its disk level, keep awake on or off.
- Agents installed, turned on and signed in, by name only.
- Tailscale's state (78f's four lines), and which roads are on.
- This connection's own level, and Narrow it.

Details, with Manage: item 105's masked report (versions, the last errors with every key and path masked) and the
machine's connections with their levels, last seen and Revoke. After a loss (R8): what that machine last reported as
signed in, as a list of what to sign out of at each provider.

A `status` request answers the row; a machine sends it again when anything on it changes, at most every 5 seconds.

#### What 108h built (29 Nov 2026)

- Both clients show the machine's name, last confirmation time, the road carrying this session, version and newest
  available version, working and waiting lanes, waiting asks, agent capacity, disk room, keep awake, Tailscale and
  enabled roads. Agent entries have installed, enabled and signed-in flags, with names only. An older machine's missing
  fields read as Not reported. After a loss, the provider sign-out list uses the last reported names held in memory;
  status and reports never enter the pairing vault or preferences. The machine's name reuses the existing read-only
  `host_name` shell command, masked before it crosses the channel.
- `Server.publishStatus` coalesces changed rows per proved channel, at most once in five seconds. Each copy has that
  channel's binding and current grant. Pairing links are omitted unless that connection has Manage. Store/session
  changes trigger publication, and a five-second host timer also checks OS state. Closing a channel removes its watch.
  A client's list polling remains five seconds while visible; unsolicited status updates also refresh its controls.
- Details reads item 105's report and the machine's connections, with levels, last seen and Revoke, only with Manage.
  Remote labels and reports mask paths, keys and accounts; reports retain their line breaks. Details and pairing links
  are discarded on disconnection or loss of Manage. Own-level narrowing needs no passkey; setting another device's
  level requires Manage and a fresh passkey. The machine checks the ceiling before authentication, after it and at the
  keychain write. The client also rechecks its now-known ceiling while a passkey sheet is open.
- Prefer, Normal, Less often and Manual only are kept per client as routing choices in local storage. Nothing about a
  machine's status or sign-ins is saved there. Freest reads those choices; choosing a named machine remains explicit.
- Pair a device from afar uses the existing machine-generated, two-minute, one-try code. `pair_code` and `pair_allow`
  each need Manage and their own passkey. The new device's four digits and chosen grant go back to the machine, which
  verifies them and records the pairing through the existing keychain path. Manage without Terminal cannot give it;
  closing the manager's channel or narrowing its grant while pairing prevents the device from being retained.
- Local Sharing and access can bootstrap Manage for a Work connection. The main remote-access switch, relay and
  Tailscale remain opt-in; this item turns none of them on. New desktop words are in English, Japanese, Korean and
  Simplified Chinese under `machines`; the browser uses its existing English string interface.

### 9. Updates for all at once

Update all, on the machines page, needs Manage on each machine it updates. A confirmation lists each machine with its
version and the newest, which will restart, and which are skipped (offline, Manual only, or a connection without
Manage), and how many lanes are working on each. Then each machine is sent `update` with its passkey answer.

The request has no field for an address, a file or a version. The machine checks the feed compiled into it with its own
updater, which checks the signature with the key compiled in, and installs when no turn runs and no ask waits, at most
a day later; "Now" on the confirmation stops those turns, and names them first. After the restart nothing resumes by
itself: a lane that waited on an ask still waits. The client sees the new version in the machine's next `status`, or
"did not update" and why. This Mac's own app updates as it does today.

A machine on an older version answers `status` with the requests it serves, and the client offers only those, so a
newer client never sends an older machine what it cannot read.

#### What 108h built (29 Nov 2026)

- Update all snapshots every machine, its current and newest version, restart/skip reason, working count and the names
  and revision tokens of turns that Now would stop. It skips offline machines, Manual only, missing Manage, unsupported
  update requests and machines with no update reported. A changed version requires a fresh confirmation. Each included
  machine answers its own passkey before anything is queued.
- On the wire, `update` has exactly `t`, `id`, `now`, `turns` and an optional `passkey`. Every extra field, including
  `address`, `url`, `file`, `version` or `endpoint`, is refused whole before a challenge. When idle requires an empty
  turn list. The challenge's choice is the digest of `JSON.stringify(["update", { now, turns }, newest])`, where
  `newest` comes from this channel's last `status`, never a request field. The machine passes that version internally
  to its updater, which rechecks its compiled feed and refuses a changed version. No client chooses a download source.
- The machine reuses the installed Tauri updater with only a timeout: its default endpoint and signature key remain
  `tauri.conf.json`'s. It installs only after no chat turn, preparing lane, agent terminal or open ask remains, and
  after synchronously reserving admission. Starts and sends, including those that awaited preparation, recheck that
  reservation before reaching the shell. An admitted input remains busy until an authoritative turn or rejection,
  even if the shell acknowledged it before `turn.start`; one turn consumes only one queued input. A message whose
  workspace is no longer the one shown is busy until its request ends and no longer, since no page tells its turn, and a
  turn of the member of the same name in another workspace consumes none of it (item 383c3b). So is a request that a
  member of the team was given, which nobody answers with a turn (item 383c3c). Unresolved inputs
  and queued sends conservatively keep the update waiting until its consent expires. A signature or install failure
  never relaunches and releases admission, even if storage cannot remove the conservative no-continuation marker.
- A queued request waits for at most 24 hours, then expires if still busy; the deadline never authorizes stopping work
  or answering an ask. Now stops only the exact chat turn revisions shown and still waits for asks. A changed turn
  list is refused. Preparing lanes and agent terminals are conservatively busy and cannot be stopped by this chat-turn
  request: stop those locally or choose When idle. A queued consent ends if its authorizing channel closes or loses
  Manage. Once installation has begun, switching remote access off does not cancel its completion and relaunch.
- Before installation, the app verifies a durable no-continuation marker. At the next boot every restored session is
  manual, including terminals and folder chats that ordinarily reconnect. Nothing sends or starts by itself. A failed
  install releases the temporary marker; after installation commits, a failed relaunch keeps it for the next boot.
  The next status shows the running version or a translated failure reason. This Mac's ordinary update button is
  unchanged.
- Tests cover the exact update fields, Manage, one-use pairing and ceilings, status throttling, idle and admission
  races, version changes during consent, manual restoration and older-machine capability filtering. Real browser
  layout, passkey prompts and a published signed release updating a machine on the previous version remain checks for
  the lead and owner. No Playwright spec or real update was run in this helper's sandbox; no Rust was changed.


Verification from the finishing helper, 29 Nov 2026:

| Command | Result |
| --- | --- |
| `pnpm --filter @manut/machine-client test` | PASS: 64 tests in 9 files |
| `pnpm --filter @manut/web test` | PASS: 1,006 tests in 43 files |
| `pnpm --filter @manut/desktop exec vitest related --run --maxWorkers=2 src/app/resumeBoot.test.ts src/app/resumeBoot.ts src/i18n/en/machines.ts src/i18n/ja/machines.ts src/i18n/ko/machines.ts src/i18n/zh/machines.ts src/machines/Management.test.tsx src/machines/Management.tsx src/machines/client.ts src/machines/passkeys.ts src/machines/view.ts src/remote/fromMachine.test.ts src/remote/fromMachine.ts src/remote/host.test.ts src/remote/host.ts src/remote/keys.ts src/remote/manage.test.ts src/remote/manage.ts src/remote/pairing.ts src/remote/serve.ts src/remote/state.ts src/remote/update.test.ts src/remote/update.ts src/remote/updateAdmission.test.ts src/remote/updateGate.ts src/remote/work.ts src/sessions/sessions.ts src/sessions/terminals.ts src/settings/MachinesPage.tsx src/settings/RemotePage.test.tsx src/settings/RemotePage.tsx src/state/createStore.ts` | PASS: 8,255 tests in all 571 related desktop files |
| `pnpm --config.verify-deps-before-run=false typecheck` | PASS: all workspace packages |
| `pnpm --filter @manut/web build` and `pnpm --filter @manut/desktop build` | PASS: both bundles; desktop still reports chunk-size and ineffective-dynamic-import warnings |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/remote/update.test.ts -t 'idle rule'`, with both idle guards changed from OR to AND | FAIL as intended: both the turn-only and ask-only cases installed unexpectedly. Mutant rejected, source restored before the green gate |
| `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/remote/manage.test.ts -t 'above the manager'`, with `mayGive`'s `within` ceiling guard removed | FAIL as intended: both pairing and level changes returned a challenge above the manager's ceiling. Mutant rejected, source restored before the green gate |
| `git diff --check` | PASS |

The desktop gate includes the four dictionary checks and the delayed-input, manual-restore and durable-marker tests.
The old i18n snapshot suite and directory are absent in this checkout, so no snapshot was generated. Rust tests were
not needed because no Rust changed. Playwright and a real signed update remain unrun for the sandbox reasons above.

### 10. Moving a project

Move to another machine, from a project's menu on the client, copies a project from this Mac or one machine to another,
through the client: the desktop reads its own project directly; between two machines the client carries the chunks.
With Work on both.

1. The source lists what would go: each branch the person picks (the current one and its base by default) as a git
   bundle; uncommitted changes to tracked files as one patch; untracked files that are not ignored. Ignored files
   (`.env`, build output), `.git/config`'s credentials, hooks, lane folders and the app's own refs never go. The
   remote's address goes without any user or password in it.
2. The shared masker (`lib/secrets.json`) reads the patch and those files. A file with a key is held, named, for the
   person to leave out.
3. The person picks a folder on the target that does not exist yet, under its user's home, and presses Move: a passkey
   for the source and one for the target, each bound to a digest of the list shown.
4. The chunks travel in the channel (4 MiB messages). Over the relay a move is at most 256 MB.
5. The target clones from the bundle with the app's own git rules (item 114), applies the patch, writes the files, sets
   the remote, and adds the project. Nothing is deleted on either side; the old copy goes only through that machine's
   own Remove ask.

A thread does not move with it: Continue on another machine starts a new lane there with item 97's context text,
which the person reads first, as Continue with does for another agent.

#### What 108i built (30 Nov 2026, switched off with the rest of 108)

- **The shell** (`src-tauri/src/move_project.rs`, nine `move_*` commands; the only code that reads or writes a project's files). It
  lists, packs and reads on the source, and builds on the target. Every git call is item 114's runner (`Git::automatic`: no hook, no
  file monitor, no prompt, no `ext::`, no submodule, no housekeeping, no LFS download), and a repository whose own config names a
  program git would run is not read (`config_risk`). The bundle is made from the picked `refs/heads` names alone, so no app ref
  (`refs/manut/...`), tag or remote-tracking branch goes, and a bundle has no place for `.git/config` or `.git/hooks`. The patch is
  `git diff HEAD --binary --no-renames`, cut into one part per file, and a file's part is held when the shared masker
  (`tasks::mask_secrets`, the twin of `packages/mask-secrets`) finds a key in its added lines (or in its name), or when it is too
  large to read whole (4 MiB). The new files are `git ls-files --others --exclude-standard`, so an ignored file is never listed, never
  read, and refused again on the target by the cloned project's own `.gitignore`. A nested repository (a lane's folder inside the
  project is one), a link and anything not a plain file are named and left out, and a project that is itself a lane's folder is
  refused. The remote's address keeps its scheme, host, port and path and loses its user, password, query and fragment (an ssh
  address loses its user too). Committed history is the repository itself and is not read for keys; binary content is not either.
- **The list and the digest** (`packages/machine-client/src/move.ts`). The plan is the branches (name and tip), the current branch,
  the remote, the patch (bytes, sha256 and each file's bytes), each new file (path, bytes, sha256, executable bit), what was held and
  what was left out, and whether there are submodules. Its digest is the SHA-256, in hex, of `JSON.stringify([1, name, current,
  [[branch, tip]...], remote, [patchBytes, patchSha, [[path, bytes]...]], [[path, bytes, sha, exec 0|1]...], [[path, why, in]...],
  [[path, why]...], submodules 0|1])`, computed from the list the person was shown and never taken from a machine. The bundle's
  content is bound by its tips (a commit id hashes its history), the patch and each file by their sha256.
- **The wire.** Three names, each step with a fixed set of fields (anything else refuses the request whole): `move_list`
  (`project`, optional `branches`); `move_out` with `step` `open` (`project`, `branches`, `digest`, `passkey`), `read` (`move`,
  `part`, `index`, `offset`) and `end`; `move_in` with `open` (`digest`, `folder`, `passkey`), `plan` (`move`, `plan`, `bundle`),
  `write` (`move`, `part`, `index`, `offset`, `data`), `finish` and `end`. Only the two `open` steps ask for a passkey, bound to
  `[name, payload]` where the payload holds the digest (and, for the target, the folder as typed); the other steps name the move this
  machine made for this device and this channel, as a terminal's input does, and every one is checked against Work again. The source
  reads the project again before it asks and again after the passkey (`changed`), and again when the bundle is made; the target
  refuses a plan that does not hash to the digest its passkey was bound to. A move is dropped after ten idle minutes, when its channel
  closes or its device leaves, and a machine holds at most two. A project is named by the id `projects` listed (and `projects` now
  lists the folders the person added to the Code page, so a moved project can start lanes); the target folder is a path, written from
  `~/`, which that machine reads as its own user's.
- **Limits.** A chunk is at most 2 MiB (2,796,203 characters as base64url, which no machine or client sees decoded), pulled from the
  source and pushed to the target one at a time. Over the relay a move is at most 256 MiB, checked when listed, when the bundle is
  made (the shell is told what the road has left), when the plan arrives and on every chunk; the machine reads the road from its own
  roads table. On the tailnet's door, or on this Mac, the most a plan may declare is 4 GiB. A part is exactly the size its plan gave it,
  at the offset it has reached.
- **The target.** It builds in a staging folder of the app's own (`~/.manut/moves/m<32 hex>`) and moves the finished project into a
  folder that is made once, exclusively: `git init --template=`, HEAD named for the current branch, one `git fetch` from the bundle of
  exactly the picked branches (no remote-tracking branch, so nothing says a commit is pushed when it is not), each tip compared with
  the plan's, the files checked out, `git apply --binary` for the patch (git refuses a path inside `.git` and one beyond a link), the
  new files written last, each only where nothing is, through no link, and the remote added. Nothing is deleted on either side: the
  source is only read, the folder must not exist, and the one thing removed is the move's own staging folder, by a call that refuses
  any other name and any link (a staging folder a day old is swept).
- **The desktop.** A project's menu on the Code page offers Move to another machine when this Mac can read its own project and a
  paired machine gives it Work. The sheet shows the list (branches, changes, new files, remote, size, what was held and left out) and
  sends exactly that list. This Mac is the source and its own yes is the press of Move, so it makes no passkey; the machine it moves
  to asks for one. The shared client also moves from one machine to another, carrying the chunks (tested against two real servers);
  the desktop offers no screen for that yet, and the browser page has none.
- **Tests.** The shell's (22, in `move_project.rs`) run real git on temporary projects: a planted `.env`, a credential in
  `.git/config`, hooks, a lane folder, app refs and links never go, a key holds a file back and names it, a folder that exists or lies
  outside the home is refused, a patch into `.git` or through a link is refused, and the source is byte for byte what it was. The
  machine's (`remote/moves.test.ts`) cover Work at every step, the two passkeys bound to the digest, a changed list refused, the
  limits, ownership, expiry and the whole move through the shared client. Mutants killed: listing new files without
  `--exclude-standard`, skipping the target's ignore check, and six on the digest (the passkey words without it, no compare at the
  source before the prompt, after it, or after the bundle, no hash of the plan at the target, the folder out of the target's words).
- **Not checked:** a real second Mac, the relay's behaviour under a 256 MiB move (the relay's own budget is 1 GiB a day for each
  machine), the passkey sheet in a real window, a project with Git LFS (its files arrive as pointers) or submodules (not carried), and
  `git` older than 2.31 (the size estimate falls back to the repository's whole pack size).

### 11. Permissions for each connection

Three levels, each with everything of the one before, and two permissions added to Work:

- **Watch**: see the chats and their asks, say No, Stop a turn, see pictures and the machine's state.
- **Answer**: also Allow once and answer questions, each with a passkey. Today's phones have exactly this.
- **Work**: also start lanes, message coding chats, view the preview, move projects.
- **Terminal** (with Work): open a terminal.
- **Manage** (with Work): update the machine, pair a device from afar, change levels, see its masked report.

A new pairing is Answer unless the person picks otherwise. The machine checks the level for every request, by the
channel's device id, never by anything the client says.

| Request | What it does | Needs | Passkey |
| --- | --- | --- | --- |
| `list`, `open`, `catchup` | The chats, one chat, what was missed | Watch | No |
| `reply` with No, `stop` | Hold back | Watch | No |
| `status`, `picture` | The machine's state; a picture in a chat | Watch | No |
| `notify` | This device's push address (78d), so the machine can wake it with a push that says nothing | Watch | No |
| `allow`, `reply` with an answer | As today | Answer | Each one |
| `projects` | The projects there, with their identity | Work | No |
| `start`, `send` | A new lane in Ask mode; a message to a coding chat | Work | The first of a session, and after 15 minutes without one |
| `view_open`, `view_input`, `view_close` | The preview as pictures, Take control | Work | As `start`, except that a picture, letting go of control and a close never ask (108l) |
| `sim_list`, `sim_power` | The machine's phone simulators; start or shut one down (item 110, `docs/phone-simulators.md`); a simulator's screen is `view_open` with `simulator` | Work | `sim_power` as `start` |
| `files_list`, `file_read` | A remote lane's paths; one of its files, read only, masked and cut as on the machine (item 278h, part 15) | Work | `file_read` as `start` |
| `move_list`, `move_out`, `move_in` | A move | Work | Each move, on each side |
| `term_open`, `term_input`, `term_resize`, `term_close` | A terminal | Work and Terminal | Each opening |
| `editor_open` | A lane's chat or a listed project opened in one of 107's editors on the machine's own screen (item 278k, part 15) | Work and Terminal | Each opening |
| `file_save` | Whole text over one of a remote lane's files, naming the hash it was opened with; never a create, rename, move or delete (item 278i, part 15) | Work and Terminal | As `start` |
| `update`, `report` | Update itself; the masked report | Work and Manage | `update` only |
| `pair_code`, `pair_allow`, `set_level` | A device from afar; a level | Work and Manage | Each |
| `revoke` | Remove a device | Any | Yes, unless it removes itself |
| `always`, `allow_always`, `session`, `allow_session`, `folder`, `dial`, `mode`, `pair`, `unpair`, `switch`, `consent`, `road`, `sign_in`, `vault`, `settings`, and since item 110 `sim_erase` | Refused by name: `stays_on_machine` | Never | |

Stays on the machine, as 78's list stays on the Mac: Kit's dial and a project's level, Always allow and Allow this
folder, a lane's mode, turning a road or the main switch on, the consent sheets, the coding agents' sign-ins, the
credential vault, and Settings. A connection with Manage changes levels and pairs devices, never these.

**What 108c built** (29 Nov 2026).

- `serve.ts` now serves `status` and `picture` at Watch, `projects`, `start` and `send` at Work, and `revoke` at any
  level. Each uses `REQUEST_TABLE`, including its own-device revoke cell, with the level checked before lookup or
  challenge and again before acting. Unknown fields in these six requests are refused whole; a name without a handler
  remains `unknown_request`, and the names that stay on the machine remain `stays_on_mac` on the wire. Settings now
  offers Work, with no Terminal or Manage toggle.
- These six requests carry `t` and a nonnegative integer `id`. `status` and `projects` take nothing else. `start`
  takes `project` (an id from `projects`), `agent`, `title`, `message`, optional `model`, `effort` and `passkey`; `send`
  takes `chat`, `message` and optional `passkey`. `picture` takes `chat`, `message` (the bubble id), `index` and optional
  byte `offset` (zero by default). `revoke` takes `device` (the target id) and optional `passkey`. No request takes a
  folder, mode, command, permission or approval field.
- The first `start` or `send` on each proved channel, and the first after 15 minutes without a successful one, returns
  a `challenge`, starting nothing. Its `binding`, `revision: 1`, `option`, `nonce` and `expiresAt` describe a normal
  `DecisionChallenges` challenge: `binding` is `JSON.stringify(["machine-work", JSON.stringify([deviceId, sessionId])])`,
  and `option` is `answerOption(JSON.stringify([requestName, payload]))`. The payload has the fields above in that
  order, excluding `t`, `id` and `passkey`, with absent optional fields omitted. A client repeats those exact fields
  with `passkey` in the existing assertion format. The passkey needs user verification, belongs to the channel's
  device, and signs this channel and these exact words. It is one use and expires after 60 seconds. Another device,
  another channel, changed words, an expired challenge or replayed assertion is refused. Read requests do not renew
  the Work timer. Every reconnect needs a fresh Work passkey. Revoking another device asks every time, even in an
  authorized Work session; removing itself does not ask.
- `fromMachine.ts` maps `start` to the sessions store's ordinary `openLane`. Its draft joins 102h's existing waiting
  list beside issue lanes and helpers, with the same reservation before asynchronous launch. It passes **no mode** to
  `chatStart`, so the shell's `start_mode` chooses Ask, as for a fork. The stored mode is also Ask. Only installed,
  enabled agents with a confirmed sign-in and an asking chat path qualify; unknown sign-in is unavailable. There is no
  agent launch while checking a passkey. Authority is rechecked after preparation, on queue admission and after lane
  folder/setup work, immediately before starting the agent. Closing the channel, narrowing it or revoking it prevents
  its waiting lanes from launching; an already running lane remains an ordinary machine lane. Its asks and their
  settlement use the same store, projector and approval path all Answer connections already use. `send` calls `route`,
  so words wait behind a turn or ask and never answer one.
- `status` selects memory bytes and their agent cap, the scheduler's reservations and waiting entries, ordinary working lanes, disk level
  and free bytes, and agent names/readiness. Personal drafts that have not been submitted take no room. No agent path,
  mount path, email or credential is sent. `projects` lists only folders already known to sessions or kept lanes, using
  opaque ids, masked names and a nullable identity, bounded to 200 known folders. Identities are read in order so
  listing projects does not start a git process for every folder at once. Starting a known id does not reread every
  project's identity. The read-only `machine_project` shell command uses item 114's
  guarded git runner for the remote's host/path (no user, password, query or fragment) and the root commit. Local-only
  repositories and unsafe or unreadable configuration have no identity and cannot match for an automatic pick.
- A chat's projected messages now list picture indexes and masked names. `picture` resolves those indexes from the
  current bubble, never a client path or URL, and refuses held messages and SVG. It decodes and re-encodes PNG, JPEG or
  WebP, scaling down to at most 4 MiB and stripping metadata. The reply's `picture` is `{mime, data, total, offset}`;
  `data` is base64url, in at most 32 KiB byte chunks so a full picture fits the existing channel's message bound. Further
  offsets are multiples of 32 KiB. Nothing is written or kept in a picture cache.
- `revoke` calls the host's existing `unpair`: in-memory authority and every road's streams go before the keychain
  write, waiting challenges are dropped, and the relay is told to revoke the device. No new listener, road, key store,
  agent tool or approval path was added.
- `machines/pick.ts` (its rule now in `packages/remote-channel/src/machinePick.ts`, 108d, with the desktop's file adapting
  the machine's memory to a count) only suggests a machine: eligible online Work connections with the same project identity, ready
  agent and noncritical disk, excluding Manual only. It ranks preference, then memory cap minus working and waiting,
  then free disk, then name, with machine id breaking an exact name tie. It still picks a full machine and returns its
  signed room count so the client can show that it will wait. It never starts anything.
- Tests use stand-in sessions, shells, clocks, authenticators and relay sockets. They cover every new request at all
  six grants, passkey cells and replay/expiry/device/channel binding, narrowing during verification and preparation,
  Ask-only launch on Claude Code and Codex, queue admission, held messages, ordinary asks, immediate revoke, raster
  bounds and the pick table. Changing Work's initial mode to `acceptEdits`/`auto`, or removing the second level check,
  makes the corresponding regression tests fail. The Settings browser spec was updated for Work; CI runs it.

**What 108b built** (28 Nov 2026, built switched off: nothing new reaches a phone that was not already paired).

- `apps/desktop/src/remote/levels.ts` (moved by 108d to `packages/remote-channel/src/levels.ts`, which the desktop's file
  re-exports; its test moved with it), pure: the levels and permissions, the whole table above as `REQUEST_TABLE` (with
  each request's level, permission and passkey), `STAYS_ON_MACHINE`, `covers`, `ruleFor` and `mayGive`. The table's
  grouped rows are read so: a move asks for a passkey at `move_out` and `move_in`, not at `move_list`; a terminal at
  `term_open` only; `update` asks and `report` does not. `reply` is a No only when it says no and carries no `answer` or
  `answers`, so no request passes as a No and is then read as an answer. `revoke` and `set_level` each have an `own` form
  (removing itself; narrowing its own level, which `mayGive` checks narrows) that any level may send without a passkey.
  `levels.test.ts` writes every cell out by hand.
- `serve.ts` serves the same seven requests and no more; every other name of the table is still `unknown_request`. Each
  request is checked against the level in the device's own record, read by `channel.deviceId`, before anything is looked
  up, challenged or settled, and again right before anything is settled, as Unpair is. A request the level does not cover
  is refused whole as `level`; a device whose record has no level this Mac can read is refused everything as
  `unknown_device`. The names refused by name still answer `stays_on_mac` on the wire, which phones already read.
- The level lives in the device's record in the keychain item (`remote_keys.rs`: `level`, `terminal`, `manage`). A record
  from before has none and reads as Answer; Answer is written as no level at all, so a build from before 108b still reads
  every record whose phone was never narrowed; a level this build does not know makes the whole item unreadable, as any
  field it cannot read does, never Answer. A new pairing is Answer. `remote_keys_set_level` changes it, switch on or off.
- Settings, Sharing and access shows each phone's level and sets Watch or Answer (`OFFERED_LEVELS`); a narrower level is
  held in the page before the keychain write, so the phone's next request meets it. Item 171 versions each phone's
  selection and serializes its writes: superseded queued selections are skipped, and an older completion never changes
  the active grant. The selector shows the newest pending selection, while a wider grant becomes active only after its
  current write succeeds. A failed write clears that pending selection, keeps authority narrow and lets later writes
  continue; the newest successful intent is the final keychain record. The phone says the Mac's `level` in plain words
  on the ask it answered.

### 12. The desktop as a client

The desktop on this Mac reaches machines as the browser page does (108e): Settings, Machines (pair with a machine, its
level, Forget), a machine chip in the + menu's Chat with Kit and New lane, a remote lane's row marked with its machine
in the sidebar and in Needs you, and the machines page. The client's code (`apps/web/src/app/mac/`'s session, decision,
vault and pairing) moves into a package both apps use. The desktop's content policy gains `wss://*.ts.net:47100` and
nothing wider; the local road, when on, is a socket the Rust shell opens and hands to the page over a Tauri channel, as
78f's door hands frames the other way.

Its answers need a key with the person's touch. Whether the desktop's web view offers passkeys was not checked; if it
does not, the desktop keeps a key in the keychain that needs Touch ID or the login password for each use, made and used
through the shell, and the machine checks that key's signature over the same challenge. 108e decides which, and the
decision says why.

#### What 108e built (29 Nov 2026)

- `packages/machine-client` holds the common vault contract, pairing, roads, sessions, decisions, level checks and
  machine pick. The web app keeps its browser adapters; the desktop uses `apps/desktop/src/machines/`. The API's
  remote-phone test type check resolves this package through the same source alias as its runtime test config.
- The desktop is a separate device on every machine. Its `machines` keychain item is read through `machine_keys.rs`:
  raw K is imported immediately as a non-exportable key, never kept in page storage or a raw-key cache. The device's
  private signing key never leaves the shell. The eight commands have the same handler, window and frame boundary as
  `remote_keys`. Nothing new listens on this desktop.
- Web-view passkeys were not checked. The shell therefore makes a software passkey behind macOS LocalAuthentication,
  using Touch ID or the login password for each signing request. The existing machine verifier accepts its registration
  and signature; the Rust fixture is checked by TypeScript too. Native tests find `LAContext` without opening a sheet.
- Settings, Machines shows paired, connecting, unreachable and revoked machines, Pair, Forget and Revoke. Forget
  attempts self-revoke when connected and deletes the local record even offline. Revoke keeps that record; another
  device requires the passkey and offers Confirm if its sheet was closed. Self-revoke says Asked, never confirmed.
- New thread names Freest or the chosen machine before enabling Start, retains that receipt during authentication,
  and refuses a changed pick. A machine with an empty name still has a visible label. Remote chat rows appear in the
  sessions list and both Lanes views, including without a local project. Chat actions follow Watch, Answer and Work;
  an Answer grant narrowed during authentication stops its proof before it is sent.
- The window forwards visibility and connectivity to the client, including new pairings. Hidden polling stops and
  resumes on return. Both desktop content policies add exactly `wss://*.ts.net:47100` because sockets open in the page.
  All `machines` words have the same keys in four dictionaries, with English text pending translation.

Tests cover shell invocation with storage stand-ins, keychain rereads, levels, authentication retries, visible picks,
page states, rows and Forget versus Revoke. Mutations that write K to localStorage, retain K across vault calls, and
remove Allow once's level guard each fail the intended assertions; all were restored. This checkout has no
`src/i18n/snapshot.test.ts` or snapshot directory; its current dictionary gates are `areas`, `i18n`, `literals` and
`oneModule`. Playwright, the real keychain, a live machine and the actual authentication sheet remain for CI or the
owner; no real pairing or prompt was attempted here.

## The rules

Each rule says why, how it is held, and the test that proves it (the phase that adds the test is in brackets).

**R1. Every action that sends, posts, pays or deletes asks, on the machine that does it.** The machine doing the work is
the only one that knows the exact action and runs it, so its approval-core is the one that settles it. A lane started
from afar is an ordinary lane there (`start`, through the sessions store as 103d's `openLane`), in its agent's Ask mode
(`ASK_MODE`), with Kit's dial reading its asks at the project's level as for any lane. Each ask is that machine's own
request, shown whole and masked, settled once through `settleApproval`, from a press at the machine's window or from a
connection with Answer after the decision challenge and its passkey, with the device's id as who decided. A shop's
sends, posts and payments are not made from machines: they stay `apps/api`'s, behind its signed approval links. A
machine's delete (a lane's Remove, a folder after a move) is that machine's own ask. *Tests:* a `start` makes one
`chat_start` with no mode named, so the shell's `start_mode` chooses Ask; a push ask in that lane stays pending until a press; an Allow
from the page settles it with the device's id; a second Allow from another connection is refused as
`already_decided`. [108c, 108d]

**R2. No route around the approvals.** The machine serves only the requests in part 11's table, each with a fixed set of
fields; a request with any other field is refused whole, as a workflow file's unknown field is. None answers an ask
without a challenge, starts an agent in any mode but Ask, or sets the dial, Always allow, Allow this folder, a mode or a
road: those are refused by name. A message is only words and goes through `route`, held while a turn runs or an ask
waits (item 103's M9). No agent, helper lane, workflow or outside program has a tool, block or request that reaches
another machine: machine requests are made only by a client's own screens. A terminal is opened only by a person's
press with a passkey, runs a login shell, never a command line from the request, and nothing an agent writes reaches
its input. *Tests:* the served names are exactly the table's; `start` with a `mode`, `permission` or `approve` field
starts nothing; each `stays_on_machine` name is refused by name; a message reading "allow" sent while an ask waits leaves
the ask pending; `term_open` with a `command` field is refused; the threads MCP's tool names and the helper blocks' keys
are unchanged (a snapshot test). [108b, 108c, 108f]

**R3. Secrets never cross in clear and never land in logs.** Everything between a client and a machine travels inside the
remote channel on every road, the local one included, so the relay, Tailscale and the network see only ciphertext,
sizes and times. What a connection is shown of a chat or an ask is masked with `lib/secrets.ts`, as a phone's is. A
terminal's bytes and a picture are encrypted but not masked, since they are the person's own screen; the client keeps
them in memory only and drops them when closed or when the session drops. No journal, log line, error, status, report or
notification holds a chat's words, a command, a terminal byte, a picture, K, a door token or a key; a notification that
a machine needs the person (78d's) holds nothing at all. Agent sign-ins, the credential vault, keychain items and a
shop's sign-ins never leave their machine. *Tests:* `apps/api/test/remote-mac.test.ts`'s scan of every frame the relay
carries extended to the new requests, finding no chat word, terminal marker, picture marker, K, door token or passkey
id; the error strings of refused requests hold none of the request's fields; `status` carries agent names and never a
token or a credentials file's path. [108c, 108f, 108g]

**R4. A machine is reached only after pairing, and pairing is revocable from anywhere.** Pairing is 78's, unchanged; a
device not in the machine's keychain list is refused at the hello on every road. Unpair at the machine, or Revoke from
any paired connection after its passkey, closes that device's sessions on every road, drops its waiting challenges,
deletes its K and revokes its relay door. Forget on a client deletes the client's K for that machine and tells the
machine. A connection unused for 30 days is dropped. *Tests:* a hello from an unknown device is refused on the relay and
on the door; a revoke from connection B ends A's session on both roads and refuses A's next hello; Revoke without a
passkey is refused; Forget sends `revoke` for itself and empties the vault's record; a record unseen for 30 days is
dropped at the machine's daily sweep. [108b, 108c, 108d]

**R5. Least privilege for each connection.** A connection holds the level in its record, Answer unless the person picked
otherwise. The machine checks it for every request by the channel's device id. A connection with Manage gives levels up
to its own, never above (it cannot give Terminal without holding it). A connection may narrow its own level without a
passkey. A record written before this item reads as Answer, so today's phones keep today's six requests exactly.
*Tests:* every cell of the request-by-level table; a level claimed in a hello or a request changes nothing; Manage
without Terminal cannot give Terminal; an old record is Answer. [108b, 108h]

**R6. A passkey for each act that does something from afar.** The machine issues a decision challenge (one use, 60
seconds, bound to the device, the request, its revision and the choice) and acts only after the device's passkey, or the
desktop's key, answers it with the person's touch: for Allow once and every answer, as today; for each terminal opened
(the choice names the folder); for the first Work request of a session and the first after 15 minutes without one; for a
move, on each side (the choice is a digest of the list shown); for an update (the version); and for approving a device,
changing a level and revoking another device. No and Stop need none: they only hold back. A device holds at most four
challenges at once and all devices together 28, seven shares, so one that asks and never answers is refused itself and
refuses no other device, and an answer refused before its check still spends its challenge (108m). *Tests:* each of
those without a valid answer is refused; a terminal's challenge answered for an Allow is refused; a Work challenge older
than 15 minutes is refused; No and Stop pass without one; a phone at its full share is refused while the other phone's
Allow is settled; answers refused as their questions closed leave the share free. [108c, 108f, 108h, 108i, 108m]

**R7. A lost or stolen device opens little, and is shut out from anywhere.** Without the device's own unlock at each act
(R6), an unlocked device with the page open can watch, say No and Stop, and nothing else. An open terminal closes after
15 minutes without input and when the session drops. Revoke everywhere, from any other paired device, sends one revoke
to each machine the lost device reached. The weak spot is the one 78 named: a passkey also accepts the device's
passcode, and it can sync through iCloud Keychain. *Tests:* a terminal with no input for 15 minutes
is closed on a stand-in clock; Revoke everywhere sends one `revoke` to each machine and each refuses the device's next
hello. [108d, 108f, 108h]

**R8. A lost or stolen machine opens nothing else.** Each pairing has its own K and device id, so a key a machine holds
opens only that machine's channel. Machines are never paired with each other here, so a machine holds no key to another
machine, and a machine never dials a device. On a client, Forget this machine deletes its K, and the machines page
lists what that machine last reported as signed in (agent names, the GitHub account), as a list of what to sign out of
at each provider. The machine's keychain item and the agents' sign-ins are behind macOS's login password and FileVault,
which the consent sheet asks the person to keep on. *Tests:* two machines paired with one browser have different K and
device ids, and a session opened with machine A's K to machine B fails its handshake; Forget empties the vault's record;
the after-loss list holds names only. [108c, 108d, 108h]

**R9. No port on any network unless the person turned that road on for that machine.** A machine dials out to the
relay. 78f's door listens on 127.0.0.1 only, reached through `tailscale serve`, on a port Funnel cannot use. The local
door (108j) exists only while its own switch is on, binds only to the machine's private addresses (10.0.0.0/8,
172.16.0.0/12, 192.168.0.0/16, fd00::/8 and link-local, never a tunnel's), on one fixed port, answers nothing but its own
hello within 10 seconds, holds at most 8 sockets before a hello and 4 from any one address (a home network's IPv6 /64
is every device's on it, so it is no one peer's), evicting only a socket that has waited two seconds for its hello, the
oldest of the address that holds the most (108m), takes a socket only from a private address, closes a silent device
after three minutes, and is never announced on the network. Its hello carries a
proof made from the device's token and never the token, which would cross the network in the clear; the door takes it
within two minutes of its clock and never again in the app's run, even after the road is turned off and on
(`docs/relay-protocol-v1.md`, section 4, "The local road's hello", which also says what that does not give). The browser
page never uses it. *Tests:* with the switch off no local door is made (a stand-in listener factory sees no call); the
door refuses to bind to `0.0.0.0`, `::` or a public address; turning the switch off closes every socket; the pre-hello cap
and timeout; a neighbour in the desktop's /64 never keeps it out; nothing the desktop sends on the road holds the token or
its hash; a replayed hello, one with the token and one out of time are refused, and a replay after the road is turned off
and on too. [108j]

**R10. Roads are hints; the key says who a machine is.** A client learns a machine's tailnet or local address only
inside the channel (as 78f-2c's `road`), sends nothing but the hello before the machine proves K, and drops a road whose
machine proves another host id. The page's and the desktop's content policies name only the relay and
`wss://*.ts.net:47100`. A road never changes a level: a connection's level is the same on every road. *Tests:* a door
that answers as another host is refused before any request; both policies name nothing wider; one device's level holds
on the relay and on the door alike. [108d, 108e, 108j]

**R11. Updates come only from the signed feed, when the machine is idle.** `update` has no field for an address, a file
or a version. The machine checks the feed compiled into it with its own updater, which checks the signature with the
key compiled in, and installs when no turn runs and no ask waits, or at once only after a confirmation that named the
lanes that will stop. After the restart nothing resumes by itself. *Tests:* `update` with a `url` field is refused
whole; a busy machine answers `waiting` and does not install; the updater's feed is the config's (a test reads
`tauri.conf.json`); after a stand-in restart a waiting ask is still pending and no turn was sent. [108h]

**R12. A move copies, asks first, and carries no secret.** As part 10: the list shown first, ignored files, credentials,
hooks and the app's refs never in it, a file with a key held, a passkey on each side bound to the list, a new folder only
on the target, the app's own git rules, nothing deleted, at most 256 MB over the relay. *Tests:* an existing target folder
is refused; a patch with a key is held and the file named; the source folder is byte for byte unchanged after a move; an
ignored `.env` is in neither the bundle nor the list; a remote address with `user:token@` arrives without it; a 300 MB
move over the relay is refused with its reason. [108i]

**R13. What comes from a machine is shown, never run, on the client.** A picture is PNG, JPEG or WebP, decoded as an
image; SVG is refused. A lane's preview runs on the machine, in a window with no app commands, only on ports that
machine's previews opened and only while no other program's socket would take the connections to the address it is
loaded at (108m), and reaches the client as pictures; input reaches it only while the person holds Take
control. Links in a chat's text stay plain text (78c). A terminal's output goes into the terminal only, and a program's
request to write the clipboard is refused. *Tests:* an SVG picture is refused; `view_open` naming a port the machine's
previews did not open is refused; a window is refused, and an open one closed, while another program listens on its
loaded address and port, a socket kept in no descriptor table included (a bind there finds it); the preview window has
no capability (the outpost's capability test extended); input
without Take control is dropped; a clipboard sequence in a terminal's output does not reach the clipboard. [108f, 108g,
108m]

## The threat model

| Who | What they could try | What answers it |
| --- | --- | --- |
| Someone on the same Wi-Fi, a customer | Find a machine and reach it | No port unless 108j's road is on (R9); with it on, only a hello before K, caps, private addresses, never announced (R9, R4) |
| Someone on the same network who listens, or poses as the machine | Take a desktop's token off the local road and open the door or the relay with it; play its hello again | The token never crosses that network: the hello carries a proof bound to one machine, one device and two minutes, refused once taken, and the relay takes only the token (R9). Who delivers a hello first is not decided: one held back and said by someone else, or said by whoever holds the token's hash, costs the desktop the local road for a while and shows it connected for a moment, never the channel, which needs K |
| Whoever runs or breaks into the relay | Read or change traffic, pair a device, replay a decision | The channel (R3); the code's secret and the typed digits (R4); challenges bound and used once (R6). It sees addresses, times and sizes |
| Tailscale's coordination server, or another device on the tailnet | Add a device to the tailnet; open the door | A token and K (R4, R10); TLS ends in Tailscale, the channel does not |
| A thief with a locked phone or laptop | Use its connections | The device's unlock at each act (R6); Revoke everywhere (R7) |
| A thief with an unlocked device and the page open | Allow, start work, open a terminal, move, update | Watch, No and Stop only (R6, R7); the passcode fallback stays the weak spot |
| A thief who takes a machine | Use its agents' sign-ins and projects, reach the person's other devices | No key to anything else (R8); Forget, and the list of what to sign out of (R8); macOS's login and FileVault |
| An agent misled by what it read, on one machine | Approve its own asks, reach another machine, open a terminal, update | Asks settle only by a person's press (R1); no tool reaches another machine, terminals and updates are only a person's requests (R2, R6) |
| An outside program on a machine (item 103) | Drive other machines through Manut AI | It reaches only listed chats on its own Mac (`docs/mcp-threads.md`, M5, M7); no machine request through it (R2) |
| A paired machine that turned bad | Mislead the person, attack the client, plant code in a move | Asks masked and whole, links plain, pictures raster only, no clipboard writes (R13, R3); a move brings files the person listed, never hooks (R12) |
| Whoever deploys the hosted page | Ship script that misuses the keys while it is open | The risk 78 named, which a native app removes (item 111); keys cannot be read out |
| Whoever controls the update feed or the road to it | Install their own build | The signature checked with the key compiled in; no address in a request (R11) |
| Someone who photographs a pairing code | Pair their own device | Two minutes, one try on both sides, the digits typed at the machine or a Manage connection (R4) |
| Someone who floods a machine | Spend its relay budget or its door | The relay's daily budget and per-source limits; the doors' caps (R9) |

## Phases

Each phase is one pull request, built switched off, with its tests and the safety test of its rules. Pure rules and the
machine's side come before screens. 108a and 108b can run side by side; 108f to 108i follow 108d in any order; 108j comes
last and only if the owner says yes.

| Item | What it delivers | Needs the owner |
| --- | --- | --- |
| 108a | Run as a machine: the setting and its consent sheet, a login item that starts Manut AI hidden with no Dock icon, the menu bar line, and the machine's status read in the shell (version, memory and room, disk level, lanes, asks, agents signed in by name, keep awake). Acceptance: an hour hidden with a lane running and the relay link steady | An hour's look on a real Mac (this one locked, or a second Mac); a crate if the login item needs one |
| 108b | Permissions, pure and on the machine: the levels, the request table, `stays_on_machine`, the level in the keychain record (old records read as Answer), the check in `serve.ts`, Settings' list showing and narrowing each | Nothing |
| 108c | Work requests on the machine: `status`, `projects` with identity, `start` through `openLane`, `send` through `route`, `picture`, `revoke`, the Work passkey, and `machines/pick.ts`; tested through the real relay object | Nothing |
| 108d | Your machines in `/app/`: the list, each machine's chats and asks, New thread with the machine chip, messages, pictures, Forget and Revoke everywhere, the laptop layout, one vault record per machine | The dev relay on (78c's ask) or a tailnet, and a real browser with Touch ID or Face ID |
| 108e | The desktop as a client: Settings, Machines, the chip in the + menu, rows marked by machine, the shared client package, the desktop's key | A second Mac; the key's kind confirmed from 108e's check |
| 108f | Terminals from afar: Terminal, a login shell in a known folder, a passkey each opening, scrollback on the machine, the idle close, the list on the machine | `@xterm/xterm` in `apps/web` (a dependency); a second Mac, or the page against this Mac |
| 108g | The preview as pictures: the machine's own window with no commands, its ports only, a picture a second, Take control | A second Mac |
| 108h | The machines page and Update all: details, preferences, the confirmation, updates from the signed feed when idle; pairing a device from afar | A published release, and a machine on the one before it, to try an update (releases are the owner's) |
| 108i | Moving a project: the list, the masker, the passkeys, a new folder only, the 256 MB relay cap | A second Mac; Tailscale for a large project |
| 108j | The local road, desktop to machine: its switch and consent, private addresses only, never announced, 78f's door rules | The owner's yes (question 1), and a second Mac on the same network |

Pushes ("A machine needs you", with no content) are 78d's, unchanged except for the words, once 78d is built.

## Open questions for the owner

1. **A road on the local network.** Answered yes on 30 Nov 2026, as recommended. Recommended: yes, narrowly and last (108j): desktop to machine only, never the
   browser page, off on each machine with its own consent, private addresses only, never announced. Tailscale stays the
   recommended road.
2. **A counted tunnel, and the relay's cost.** Recommended: still no counted tunnel. The relay carries machines as it
   carries phones, each machine within today's 1 GiB a day, moves over it capped at 256 MB. Turning the dev relay on is
   78c's same ask (Workers Paid, $5 a month at least, from 78's reading of Cloudflare's prices).
3. **Which computers can be machines.** Recommended: Macs only for the first version. A Linux server needs a way to run
   the page with no display, and Linux has no released build yet (item 111); it is an item of its own.
4. **A terminal from afar in the pilot.** Recommended: yes, as its own permission, off for every connection, a passkey
   for each opening, closed after 15 minutes idle.
5. **Someone else's device as a connection.** Recommended: only the person's own devices in the pilot. The levels allow
   a helper's phone with Watch or Answer later, once the machine's journal says which device did what.
6. **Pairing from afar.** Recommended: yes, by a connection with Manage, with a passkey, never wider than its own.
7. **When a machine installs an update.** Recommended: Update all is the person's press; each machine installs when no
   turn runs and no ask waits, within a day, and says so if it could not.
8. **Agents reaching other machines** (T3 Code's linked environments and `delegate_task` to another machine).
   Recommended: no in item 108. If wanted, a design of its own with item 102's helper lanes, where each helper's ask
   reaches the person through the machine it runs on.
9. **The words** of the two consent sheets (Run as a machine, and the local road), naming who runs the relay. These are
   the owner's, as 78's were.
10. **A machine's role, changed from afar** (item 278, part 14). Today `settings` stays on the machine, so the role is set
    only there. Recommended: yes, by a connection with Manage, with a passkey each time that names the new role (278g),
    since Manage already changes levels and pairs devices from afar, and a role only narrows what a machine takes on.
    **Answered 6 Dec 2026: yes** (`docs/decisions/2026-12-06-owner-answers.md`); 278g built it.
11. **An editor in the browser page** (item 278, part 15). 278j adds CodeMirror 6 to `apps/web`, a dependency as
    `@xterm/xterm` was for 108f. Recommended: yes, once the desktop's editor from afar (278i) has been used; until then
    the page shows a lane's files read only.
12. **The editors' own remote development to a machine** (VS Code's Remote-SSH and Remote Tunnels, Cursor's and Zed's
    like them; item 278, part 15). Recommended: no. Remote-SSH needs macOS's Remote Login, a port on every network the
    machine joins (R9); Remote Tunnels are a second road through Microsoft's tunnel service with its own sign-in; and in
    both the editor's server runs on the machine outside every check here (R2). Part 15's editor from afar and Open on
    that machine meet the need without either.

## What 110 and 109 would build on

**Item 110, phone simulators.** Built on 2 Dec 2026: `docs/phone-simulators.md`. The shell runs `simctl`, the emulator and
adb by their full paths (never `xcrun`), a simulator's screen reaches a client as 108g's pictures through `view_open` with
`simulator`, Take control works on an Android device only (`simctl` has no tap), `sim_list` and `sim_power` join the table,
and erasing stays on the machine. Built in item 277: the machine's `status` names its tools (`tools`, two booleans) and the desktop client shows a machine's simulators. Built in item 277b: the tools' versions (`status.tools.versions`, read from Xcode's `version.plist` and the SDK's `source.properties`, plain numbers only) and the freest rule's filter (`pickMachine`'s `needs`, which leaves out a machine that did not say it has the tools). Not built of what follows: nothing that asks for a simulator yet (item 109). The design as written before it:

A simulator runs on a machine with Xcode, or Android's tools: the machine's `status` adds
which tools it has (names and versions only), and the freest rule gains that filter. Its screen reaches the client by
108g's pictures and Take control, pointed at the simulator's window rather than a preview window, under Work, with R13
unchanged: pictures only, no script of the app on the client. How a simulator's picture and input are read (the
simulator's own command-line tools, or computer use's reader with its macOS permissions, item 82) is 110's own design
and was not checked here.

**Item 109, a thread started by a webhook.** The API holds the event for up to a day. The workflow the person allowed
names the machine that runs it, or Freest among the machines it allows; that machine dials in and takes the event, so
no machine opens a port to receive it. The start is 108c's `start`, in the workflow's careful lane and its agent's Ask
mode, and its asks reach every connection with Answer and 78d's push. R1 and R2 carry over whole: a webhook starts only
a workflow the person allowed, and never opens a terminal, moves a project or updates a machine.

## What this design did not check

- Whether the desktop's page keeps its relay socket and timers while hidden for hours (78b's open check); 108a measures it.
- How a login item is best made for this app (Tauri's autostart plugin or macOS's own service), and how a hidden start
  with no Dock icon is set in Tauri 2; read in 108a.
- Whether passkeys work in the desktop's web view; read in 108e.
- 108g read and implemented the locked native snapshot selector without adding a feature, and tested ImageIO encoding/scaling headlessly. The actual WKWebView callback and visual/input behavior need a real-window check by the lead or owner (part 7).
- How iCloud Keychain shows several passkeys for one site, one per machine paired.
- The relay's real cost with terminals and pictures; 78's figures counted only a phone watching.
- What `tailscale serve` does with a WebSocket on port 47100 on a real tailnet (78f's open check).
- That Tailscale finds a direct path between two machines on the same network in practice.
- A restart with FileVault on, and how long a machine stays offline after a power cut.
- T3 Code was read in its documentation only, not its code; its own limits and failure paths were not checked.
- Orca and GoSpark were not read again.

## Plan rows

Added to `docs/plan.md` under item 108, each proposed.

| Order | Work | Waits on | Model |
| --- | --- | --- | --- |
| proposed | 108a. Run as a machine: the setting and consent, a login item that starts Manut AI hidden with no Dock icon, the menu bar line, and the machine's status read in the shell; an hour hidden with the relay link steady | 108 | Opus |
| proposed | 108b. Permissions for each connection: Watch, Answer, Work, Terminal and Manage, the request table, `stays_on_machine`, old records read as Answer, the check in `serve.ts` | 108 | Opus |
| proposed | 108c. Work requests on the machine: `status`, `projects`, `start` in Ask mode, `send` through `route`, `picture`, `revoke`, the Work passkey, and the freest machine rule | 108b | Opus |
| proposed | 108d. Your machines in the browser page: each machine's chats and asks, New thread with the machine chip, messages, pictures, Forget and Revoke everywhere | 108c | Sonnet |
| proposed | 108e. The desktop as a client: Settings, Machines, the machine chip, rows marked by machine, the shared client package, the desktop's key | 108d | Opus |
| proposed | 108f. A terminal from a machine: its own permission, a passkey each opening, a login shell in a known folder, closed after 15 minutes idle | 108d | Opus |
| proposed | 108g. The preview from a machine as pictures, in a window with no app commands, with Take control | 108d | Opus |
| proposed | 108h. The machines page and Update all from the signed feed when idle; pairing a device from afar | 108d | Sonnet |
| proposed | 108i. Moving a project: listed first, keys held, a passkey on each side, a new folder only, nothing deleted | 108d | Opus |
| proposed | 108j. The local network road, desktop to machine only, off, private addresses, never announced (if the owner says yes) | 108e | Opus |

## Item 278: three more features across machines

Item 220's coverage audit found three features in T3 Code's documents that no part above designs (`docs/t3code-parity.md`,
the rows "Thread switching on a bad connection", "Machines kept for a role" and "Open in VS Code, remote too"; issue
#252). Parts 13 to 15 design them in the shape of the parts above: what a person sees and does, what crosses the wire,
what is kept where, what fails and how it says so, which asks it needs, and what it costs the owner. None of them adds a
road, a service or a second way to settle an ask. Every request goes down the same channel, by the relay or a door the
person turned on, and `serve.ts` checks it against `REQUEST_TABLE` as it checks every other. What only the owner can
decide is questions 10 to 12 under "Open questions for the owner", each with a recommendation. The rows are at the end of
this section, under "Rows", and the decisions are in `docs/decisions/278-machine-designs.md`.

Read for it on 3 Dec 2026: T3 Code's `docs/user/remote-access.md` and `docs/internals/09_connection-runtime.md` (MIT, at
`dfba2c3b`; its documents only, not its code), and in this checkout `packages/machine-client/src/remote.ts` and
`session.ts`, `apps/desktop/src/remote/serve.ts`, `host.ts`, `journal.ts`, `project.ts`, `state.ts`, `fromMachine.ts`
and `keys.ts`, `packages/remote-channel/src/levels.ts`, `machinePick.ts` and `channel.ts`, and the shell's file code of
items 107, 148, 149 and 165 (`apps/desktop/src-tauri/src/folder_open.rs`, `lane_files.rs` and `lane_file_write.rs`).

### 13. Switching chats on a bad connection

T3 Code keeps a thread's state "and its replay cursor for fast back navigation" in "a short-lived cache" apart from its
live stream, shows cached data offline without implying "a live connection", and when "a request the socket leaves
unanswered" it probes the session rather than replacing it (`09_connection-runtime.md`). Manut AI's client keeps only the
chat on screen.

#### What happens today

Read in the code on 3 Dec 2026 (278a has since changed the fourth point, and capped the fifth's watched chats at 8 a
device: "What 278a built", below):

- The client holds one chat and one cursor (`MacRemote` in `packages/machine-client/src/remote.ts`). `openChat` drops the
  cursor, shows the chat empty and sends `open`, whose answer is the whole chat: up to 100 messages with its asks
  (`MAX_MESSAGES` in `apps/desktop/src/remote/project.ts`), and no cap on one message. Going back to a chat seen a minute
  ago costs what the first look did.
- A switch while the link is down sends nothing, so the chat shows empty rather than out of reach.
- A request the machine has not answered in 20 seconds (`REQUEST_MS` in `session.ts`) ends the session, so a slow answer
  on a weak network, such as a long chat over a phone's signal, counts as a lost one, and the redial starts over.
- When a device's last stream closes, `host.ts`'s `#forget` calls `serve.ts`'s `left`, which closes the journal of every
  chat no other device watches. The `catchup` after a redial is then answered with the whole chat, even after a drop of
  two seconds.
- Every chat a device opened stays watched until its link ends, and `publish` sends the device every event of all of
  them, an answer being written going whole up to four times a second (`state.ts` publishes at most every 250 ms), while
  the client keeps only the `state` events of the chats not on screen. On a bad connection the chat being read waits
  behind the chats the person left.

#### What a person sees and does

- They switch chats as today, from the list, the sidebar or Needs you. One of the last 8 chats they had open on that
  machine shows at once as they left it, under a line: "As of 14:32. Bringing it up to date." The line goes when the
  machine has answered for that chat.
- Until then its asks show their words without their buttons: Allow, No and the answer box wait, with "Waiting for your
  machine", since an ask may have been settled at the machine meanwhile. Stop stays, since it only holds back, and so do
  new requests (a message, New thread), since they act on nothing shown.
- Any other chat shows its title and state from the list, with "Loading" while the link is up, or "Not loaded. Your
  machine is not connected." while it is down; never an empty chat.
- An answer slower than 3 seconds adds "Still loading", and the link stays up while the machine is still sending.
- What is kept goes when the greyed view clears (15 minutes after the machine last answered, `CLEAR_MS` in `remote.ts`),
  on Forget and Revoke, and when the page or the window closes.

#### What crosses the wire

The same channel and the same requests (`open`, `catchup` and the machine's `event`); nothing new by name.

1. **The chat in front.** Each channel has one chat in front, the one its newest `open` or `catchup` named. The machine
   sends every event of that chat, as today, and only the `state` events of the channel's other chats, which are all a
   client keeps of them now. Every event of every watched chat is still numbered in its journal, so a `catchup` on going
   back brings exactly what was held back. A `state` event of a chat out of front moves that chat's row in the list
   and nothing else: never its kept copy's cursor, which moves only past an event the kept copy applied in order, or
   to an answer's cursor with that answer's view. A cursor moved by a `state` event would skip the message held back
   before it, and the catch-up would never bring it. What the machine records as shown to a device
   (`#projector.sent`) follows what it sent, never what it held back.
2. **The smaller answer.** The machine answers `catchup` with the whole chat (`{t: "chat"}`, its answer today when the
   journal no longer has the cursor) whenever that is smaller than the replay. Every client already takes either.
3. **Changes, when asked for.** `catchup` gains `compact: true`, which the client sends only to a machine whose `status`
   says it knows it. Such a machine answers with the chat's changes since the cursor (`{t: "changes"}`), or with the
   whole chat when that is smaller. The changes are the chat's title, state and step now, the ids of its messages and
   asks in their order now, and each message and ask that an event since the cursor touched, once, as it is now. The
   client builds the chat from its kept copy and the changes; an id in neither means its copy was not what its cursor
   said, and it sends `open` for the whole chat. Building from the current order, rather than replaying fewer events,
   is what makes the result the machine's own view: a message that left the 100 and was then edited within one replay
   lands where the machine has it. An older client never sends the field, since it applies a replay one event at a
   time and needs each event's own cursor, and a machine that does not know the field is never sent it.

#### What is kept where

- **On the client**, in memory only, never in page storage or the vault: for each machine, up to 8 chats, each with its
  view, its cursor and when the machine last answered for it. A ninth pushes out the one longest unseen. It is what the
  screen already held, in the same process.
- **On the machine**, each device watches or holds at most 8 chats; opening a ninth lets go of the one longest out of
  front, and a chat's journal closes when no device watches or holds it. When a device's last stream closes by itself,
  its chats are held for 15 minutes, still numbered in their journals and sent nothing. Unpair, Revoke and the main
  switch close them at once, as today, and `left` still ends that device's terminals, previews, moves and Work session
  at once. The 15 minutes are the client's `CLEAR_MS`, so a chat still shown greyed can be brought up to date by a
  replay. The bound is the journal's own (500 events and 1 MiB a chat, `journal.ts`): 8 MiB a device, and 56 MiB if all
  seven devices a machine pairs (`MAX_PHONES` in `keys.ts`) each held eight full chats. Today's watched chats have no
  cap.

#### What fails, and how it says so

- The journal no longer has the cursor, or the machine restarted: the machine answers the whole chat, which replaces the
  kept copy.
- The chat is gone at the machine (`no_chat`): the kept copy is dropped, and the person is back at the list with "That
  chat is no longer on your machine."
- The link drops: the chat greys, as today, with "As of 14:32" and its asks without buttons.
- No frame from the machine for 20 seconds while a request waits: the session ends and redials, as today. A request
  still receiving the machine's frames waits up to 2 minutes in all, then ends the session the same way, since what it
  would have said is unknown. The relay's `pong` never counts: the relay answers `ping` without asking the machine.
- Answers that cross a switch: each is applied to the kept copy of the chat it names, the view and the cursor together,
  and never moves a cursor back (T3 Code's "commit cached state and replay cursor together"), where today's client drops
  an answer for a chat no longer on screen.

#### Which asks it needs

None. `open` and `catchup` stay Watch with no passkey. Nothing is settled from a kept copy: its asks have no buttons
until the machine has answered for that chat since the link came back, and the machine checks an answer against the
revision it sent that device, as today (R1). Since a held-back ask is not recorded as shown, it cannot be answered until
a catch-up has carried it: recording less than was shown can only make the machine refuse an answer as changed, never
take one for an ask the device did not see.

#### What it costs the owner

Nothing to buy. Relay bytes fall: going back to a chat brings its changes rather than up to 100 messages, and a chat out
of front costs a `state` line rather than each rewrite of an answer. The machine projects at most 8 chats a device on
each publish, where today the number has no cap, and holds up to 8 MiB of journal a device for 15 minutes after a drop.
It is not the owner's to decide: no device sees anything it could not already open.

#### What 278a built (4 Dec 2026)

The machine's half of "What is kept where", and points 2 and 3 of "What crosses the wire", in
`apps/desktop/src/remote/serve.ts`, with the client's reader and builder for the changes in
`packages/machine-client/src/wire.ts` for 278c to use. Sending every event only for the chat in front (point 1) is
278b's, and the client's kept chats are 278c's, so nothing a person sees has changed yet and no words were added. The
decisions are in `docs/decisions/278a-held-journal.md`.

- **The hold.** When a device's last stream closes by itself, `left` still ends its terminals, previews, moves, status
  watches and Work sessions at once, and holds its chats for `HOLD_MS`, which is the client's `CLEAR_MS` (15 minutes):
  still numbered in their journals, sent nothing and recorded as shown nothing. Its next request of any kind ends the
  hold, and it is sent each event of those chats again from then on. Where a chat changed meanwhile, the first of those
  events skips a number, which today's client already answers with `catchup` from its cursor, so that catch-up is a
  replay rather than the whole chat. A channel that opens and closes without a request keeps the first drop's 15
  minutes. The hold ends on a timer, and is also checked at each request and each publish, for a server with no timers
  and a timer that fires late.
- **At once.** Unpair and Revoke (`#dropDevice` in `host.ts`, which now calls the server's `unpaired`) and the switch
  (`clear`, which also stops each hold's timer) let go of a device's chats at once, and `left` holds nothing for a
  device no longer paired.
- **Eight chats a device.** A device watches or holds at most `DEVICE_CHATS` (8), held chats included. Each channel's
  chat in front is the one its newest `open` or `catchup` named. A ninth lets go of the chat longest out of front, never
  one in front on another channel of the device, and a chat's journal closes when no device watches or holds it. 278b
  can send by the same fronts.
- **The smaller answer.** `catchup` is answered with the whole chat whenever its JSON is smaller than the replay's,
  counted in bytes as sent (`eventBytes`), and with the replay otherwise.
- **Changes.** `status`, answered and pushed, says `compact: true`. A `catchup` with `compact: true` is answered with
  `{"t":"changes","id","chat","changes","cursor"}`, or with the whole chat when that is smaller, and records as shown
  only the asks the changes carried. `changes` (`chatChanges` in `project.ts`) is
  `{chat, title, state, step, order: {messages, asks}, messages, asks}`: the ids in the machine's order now, and each
  message and ask that an event since the cursor touched and that is still in the chat, once, as it is now. The client
  builds the chat from its kept copy with `applyChanges`, which is null when an id is in neither, for 278c to answer with
  `open`.

Tests: `serve.test.ts` (the hold, its timer and its expiry without one; Unpair, Revoke, a device no longer paired and
the switch at once; the first drop's 15 minutes; the bound and the fronts; the smaller answer; the changes),
`host.test.ts` (Unpair and the switch through the host), `macWire.test.ts` (the reader and the builder), and in
`journal.test.ts` a fast-check property: for generated runs of a chat's changes, from an empty chat to one past the
newest 100 messages and the 20 settled asks, the copy kept at each cursor and the changes since it make the machine's
own view, and a copy kept by applying each event, as today's client does, makes it or is null. Counted once, 290 of 628
copies kept that way had drifted from the machine's view after their replay, which is why the changes are built from
the order now.

#### What 278d built (4 Dec 2026)

The slow answer, in the shared client (`packages/machine-client/src/session.ts` and `remote.ts`) and the two screens that
read it. Nothing reaches a machine that a request did not already reach, and the machine is unchanged. "What happens
today", above, is the code as read on 3 Dec.

- **The wait is the machine's silence.** A request sent with no allowance of its own waits `REQUEST_MS` (20 seconds) from
  its start and again from each frame the machine sends, and `REQUEST_MAX_MS` (2 minutes) in all, whichever comes first;
  then the session ends as `lost`, as it did at 20 seconds before. A frame counts once the channel has opened it, so it
  is the machine's own, and so does each piece of an answer that crosses in several, which is how a long chat arrives (the
  channel hands over nothing until the last). The relay's `pong` and `host` never reach the session: the relay answers a
  `ping` itself, so a `pong` proves nothing of the machine. A request that names its own allowance (`ms`: a simulator
  booting, a project moving) has exactly that, with no silence rule and no frame stretching it.
- **"Still loading".** `OpenChat.slow` is true while the machine has not answered `open` or `catchup` for the chat on
  screen in `SLOW_MS` (3 seconds), and goes with the answer, a refusal or the link. Each client draws it under the chat's
  title: the desktop as `machines.chat.stillLoading` in all four dictionaries, the page as `stillLoading` in its strings.
  The chat list and a person's own actions have words of their own and do not use it.
- **Tested** on stand-in timers: `packages/machine-client/test/macSession.test.ts` (frames every 10 seconds keep a request
  2 minutes and no longer; 20 seconds of silence, counted from the last frame, ends the session; a `pong` or a `host` does
  not count; the pieces of one answer do; an allowance of its own is left as it was; no timer is left once an answer comes
  or the session ends) and `macRemote.test.ts` (3 seconds, an answer in time, a catch-up, the link going, another chat),
  with each screen reading the flag (`apps/desktop/src/machines/slowAnswer.test.tsx`, `apps/web/test/machinesUi.test.tsx`).
- **Not measured.** Nothing was run on a real weak link. The 3 seconds and the 2 minutes are the design's, and the first
  long chat read over a phone's signal is what to watch.

#### What 278b built (4 Dec 2026)

Point 1 of "What crosses the wire", in `publish` in `apps/desktop/src/remote/serve.ts`. The decisions are in
`docs/decisions/278b-chat-in-front.md`. Nothing a person sees changed and no words were added: today's client already
applies every event only for the chat on its screen and only the `state` of its other chats, and its own channel's
front is that chat, since it names it by `open`, and by `catchup` after a gap or a redial.

- **By the front.** Each change to a chat a device watches is still numbered in its journal. A `state` event goes by
  `push` to every channel of the device, a channel that has named no chat included, since a chat's state is its row in
  the list. Every other event goes by `pushSession` only to the channels whose chat in front it is (the `fronts` 278a
  keeps), and to none when no channel of the device has it in front.
- **Shown only when sent.** A device is recorded as shown an ask only when an event carrying it was sent to one of its
  channels. An ask held back, or a revision of it held back, is refused as `changed` until a `catchup` or an `open`
  carried it. Recording less than was shown can only make the machine refuse an answer, never take one for an ask the
  device did not see (R1).
- **The channel's checks are as they were.** `pushSession` is the host's existing per-stream send (terminals and status
  use it), over the same sealed stream and the same device check, so the relay and the local door carry the chat in
  front exactly as they carried the rest.

Tests: `serve.test.ts` (a channel with two chats is sent the other's `state` only and a catch-up brings the rest; an ask
held back, or changed out of front, cannot be allowed, declined or answered until a catch-up carried it; two channels of
one device keep their own fronts, a channel with no front gets only states, and a channel's end leaves the other's
front) and `localRoad.test.ts` (one device by the relay and by the local door, each sent its own chat in front).
#### What 278c built (4 Dec 2026)

The client's half of "What is kept where", and "What a person sees and does" on the web page and the desktop's sheet,
in `packages/machine-client/src/remote.ts` (shared by both), `work.ts`, `packages/mobile-ui/src/mac/MacTab.tsx` and
`apps/desktop/src/machines/MachineChat.tsx`. Sending only `state` events of a chat out of front (point 1) is still
278b's, and "Still loading" after 3 seconds is 278d's, so a machine that has not got 278b yet still sends every event of
every chat it watches, and the client takes only the front chat's. The decisions are in
`docs/decisions/278c-kept-chats.md`.

- **What is kept.** For each machine, `MacRemote` keeps up to `KEPT_CHATS` (8) chats in memory: each one's view, its
  cursor, when the machine last answered for it, and whether it is `current`. A ninth pushes out the one longest unseen.
  Going back to the list keeps the chat that was on screen, as switching to another does. The `open` the screens read
  is made from the front chat's copy, and carries `loaded`, `current` and `asOf` beside what it held; the paired view
  carries `chatGone`. Nothing is written anywhere.
- **Going back.** The chat shows at once as it was left. With the link up the client sends `catchup` with the kept
  cursor, and `compact: true` only when the machine's `status` said `compact: true` (`readMachine` takes only the word
  `true`). The answer is applied to the chat it names, wherever the person is by then: a whole chat with its cursor, the
  events since it in order (a gap on the chat on screen asks again, on any other waits), or the changes built by
  `applyChanges`. Where the changes do not fit the copy, the chat on screen asks for the whole chat with `open`, and any
  other is let go. An answer that stands behind the cursor kept is let go, so no answer moves a chat backwards.
- **Only the chat on screen is asked for.** The machine puts in front the chat its newest `open` or `catchup` names, so
  the client never sends either for a chat out of front. A `state` event of such a chat moves its row and nothing else,
  never the kept cursor, which moves only past an event applied in order or to an answer's cursor with its view.
- **Asks wait.** A chat is `current` when it is on screen and the machine has answered for it on the link that is up. It
  stops being current when the person leaves it and when the link drops, and `allowOnce`, `no` and `answer` send nothing
  for a chat that is not (`#shown`), so a screen that forgot to hide the buttons would still send nothing. Stop stays.
- **After a redial** the machine's own words are read first, since they say whether it takes `compact`, then the chat on
  screen is caught up, then the list.
- **A coding chat's files** (item 278h) are the screen's own state of the chat on screen, as an ask's busy state is, and not
  part of a kept chat. They stay through the chat's own events, and go when the person goes to another chat or opens the
  same chat again; coming back to the chat, the person asks for the list again.
- **What goes.** The kept chats go with the greyed view 15 minutes after the machine last answered, on Forget, at once
  when the machine no longer knows this phone (Revoke), and when the page or window closes. A chat gone at the machine
  (`no_chat`) is dropped and the person is back at the list with "That chat is no longer on your Mac" (the desktop: the
  sheet says it, with Close).
- **What a person sees.** A chat come back to shows under "As of 14:32. Bringing it up to date." with its asks as words
  and "Waiting for your Mac" ("machine" on the desktop) where the buttons were; both go when the machine has answered.
  With the link down the chat is greyed as before and says as of when the machine last answered for it. A chat nothing
  of is held shows its title and state from the list with "Loading", or "Not loaded. Your Mac is not connected." while
  down, and never an empty chat. Six new words are in the four dictionaries (ja, ko and zh in English until translated),
  and the web page's are English only, as its Mac tab's are.

Tests: `packages/machine-client/test/macKept.test.ts` (a switch back while down shows the kept chat with no ask buttons;
a switch back while up sends `catchup` with the kept cursor; a message held back and then a `state` event of that chat
out of front leave the kept cursor where it was, and going back brings the message; a late answer updates the chat it
names; the 15-minute clear, Forget and Revoke empty it; `compact` only to a machine that says it takes it; changes that
do not fit, for the chat on screen and for one out of front; a gap; the cap of 8; `no_chat`; the order after a redial),
`apps/web/test/MacTab.test.tsx` and `apps/desktop/src/machines/keptChats.test.tsx` (what each screen shows),
`apps/web/test/machineWork.test.ts` (the client against the desktop's real `Server`, with and without `compact`), and
`apps/web/e2e/machines.spec.ts` (switching between two chats in the four phone engines, with the page's clock held to
look at the chat before the machine answers). Each guard was taken out in turn and its test seen to fail.

### 14. Machines kept for a role

T3 Code's documents name no feature like this. The nearest are a desktop that only reaches other machines ("Desktop app
as a remote only") and, in each client's load balancing, a machine set to Manual only, which Manut AI has among the
preferences each client keeps for itself (parts 5 and 8; `Preference` in `machinePick.ts`). Neither lets the owner say
once, at the machine, what it is for, so that every device honors it: the Mac kept for the shop's website, or the one
kept for the iPhone app. This part designs that. A role narrows what a machine takes on from afar; it is not a
permission and never widens one.

#### What a person sees and does

- At the machine, Settings, Sharing and access has "What this machine is for" under Run as a machine:
  - **Anything**: the default, and what every machine does today.
  - **These projects only**: the machine's own projects, ticked, at most 20. New work from afar starts only in them.
  - **Only when picked by name**: never the Freest pick; new work from afar only when a person names this machine.
- On every client, New thread's machine chip: Freest leaves out a machine kept for other projects and one kept for
  picking by name, and puts first a machine kept for the thread's project, saying why ("Freest: Studio Mac, kept for this
  project"). The chip's list shows each machine's role, and one kept for other projects is greyed with it ("Kept for Shop
  website"), so Start is never offered for a start the machine would refuse.
- The machines page shows each machine's role under its name.

#### What crosses the wire

- `status` gains `role`: `{kind: "any"}`, `{kind: "named"}` or `{kind: "projects", projects}`, the projects as the ids
  `projects` already uses (`fromMachine.ts`). The ids go only to a connection that may read `projects` (Work); any other
  gets the kind alone, so no connection learns what it could not already read. A machine that sends no `role` reads as
  Anything, which is what an older machine does.
- `start` for a project outside the role is refused with a new reason, `role`: after the level is checked and before any
  passkey challenge, so no passkey is spent on a start that cannot happen, and again just before the lane opens, beside
  `start`'s own checks in `fromMachine.ts`, so a role changed while the person used their passkey still holds. Picking by
  name is left to the clients alone: the machine cannot tell a named pick from a Freest one, and need not, since the
  person sees the pick before Start either way.
- `send` to a running chat, moves, terminals, the preview, and every start at the machine itself or by its own webhooks
  (item 109) are unchanged: a role is about the new work a machine takes on from afar.

#### What is kept where

- On the machine only, in its page storage beside the local road's switch (`LOCAL_KEY` in `state.ts`), as
  `manut.remote.role`. Lost or unreadable, it reads as Anything, today's behavior; since a role is not a permission,
  losing it opens nothing a level does not already allow.
- No client keeps it: each reads it from `status`.
- A project in the role that the machine no longer lists is left out when read, and Settings says so ("Shop website is no
  longer on this machine."). A role whose projects are all gone refuses every start from afar, and Settings says "None of
  these projects is on this machine now. Choose again."

#### What fails, and how it says so

- `start` refused as `role`, when the role changed after the chip was drawn: "Studio Mac is now kept for Shop website.
  Pick another machine." The client reads `status` again and the chip redraws.
- No machine fits once roles are read: the chip says none fits, as today, and names the machines left out for their role.
- An older client that does not read `role` may offer a start the machine refuses; it gets the same refusal, so nothing
  starts outside the role.

#### Which asks it needs

Setting it at the machine asks nothing, as its roads do, and `settings` stays on the machine (`STAYS_ON_MACHINE`). A start
it lets through asks for everything an ordinary start does: the Work passkey, the agent's Ask mode, and each ask of the
lane through that machine's approval-core (R1). Changing it from afar (`set_role`, 278g) asks for the passkey of a
connection with Work and Manage every time, never within Work's fifteen minutes, and the challenge binds the exact new role
(the owner's yes to question 10, 6 Dec 2026).

#### What it costs the owner

Nothing.

#### What 278e built (4 Dec 2026)

The role, set at the machine, and the two refusals it makes. Picking by role in the clients (278f) and changing a role
from afar (278g) are not built.

- **The role** (`src/remote/role.ts`). `manut.remote.role` holds `{kind, projects: [{id, name}]}`: the names stay on the
  machine and `status` sends ids only. It is read at every use and never cached, so a change in any window holds from the
  next request. A record the build does not understand reads as Anything; a damaged list narrows and never widens (an entry
  that is not a project, a repeat and any project past the twentieth are left out, and an empty list is still These
  projects only, which takes nothing). One rule, `roleTakes`, serves both guards.
- **The first refusal** (`serve.ts`, `#work`). A `start` outside the role is refused as `role` after the level and before
  every passkey step, the passkey's own step included, so a role changed while the person used their passkey refuses that
  step and spends its challenge.
- **The second** (`fromMachine.ts`). The same rule rides in `start`'s `may`, which `openLane` asks again when a lane's turn
  comes, so a start that waited for its lane while the role changed does not open.
- **`status`** says the kind to every connection, and the ids to one that may read `projects` (`ruleFor("projects", {})`,
  the row that guards that request), leaving out a project the machine no longer lists. A change reaches a connected
  device on the status push that already runs every 5 seconds.
- **Settings** (`src/settings/MachineRole.tsx`, under Run as a machine; the words are the `role` area of the four
  dictionaries, English in all four until they are translated). One switch for the three roles; for These projects only, a checklist of the projects `projects` lists (by
  the same function, `knownMachineProjects`), none ticked at first, with this part's notes for a project that is gone and
  for none ticked. The twenty-first box is disabled. A change the storage refuses leaves the role as it was and says so.
- **Not yet.** A client that does not know `role` says a refused start as a passkey refusal, because `noteFor` in
  `packages/machine-client/src/remote.ts` words every reason it does not list that way; 278f words `role` and draws the
  chip. `send`, moves, terminals and every start at the machine itself are untouched.

#### What 278f built (4 Dec 2026)

Picking by role, in the desktop and the browser's Mac tab (the phone app has no New thread form). Changing a role from
afar (278g) is not built.

- **The pick** (`packages/remote-channel/src/machinePick.ts`). `pickMachine` leaves out a machine kept for other projects,
  and one kept for picking by name unless the person named it; it puts first a machine kept for the thread's project.
  `leftOutByRole` names the machines that only their role left out.
- **The clients' side** (`packages/machine-client/src/threads.ts`). `threadOffer` says `kept` for a machine picked
  because of its role, `roleLeftOut` and `machineOptions` serve the chip and the list, and `startShown` answers `role` when
  the machine refuses a start for it, after reading that machine's status again. `noteFor` words `role` on its own.
- **What a person sees** (`src/machines/NewMachineThread.tsx`, `MachineWork.tsx`). The chip says "Freest: Studio Mac, kept
  for this project", or names the machines left out for their role when none fits; the list greys a machine kept for other
  projects with its role; a refused start says which machine is now kept for other projects. The machines page puts the
  role in the line under a machine's name (`MachinesPage.tsx`, `roleWords.ts`).
- Decisions: `docs/decisions/278f-pick-by-role.md`.

#### What 278g built (6 Dec 2026)

Changing a role from afar, as question 10's answer allowed: a connection with Work and Manage, a passkey each time naming
the new role. `settings` still stays on the machine; `set_role` is one request of the table, not a way into Settings.

- **The table** (`packages/remote-channel/src/levels.ts`). `set_role` is `rule("work", "each", "manage")`, beside
  `set_level`, with no narrower form of its own; its two cells in `levels.test.ts` hold that a request claiming one is read
  whole. The shell's compiled table (`remote_gate_table.json`) is written again from it and `remote_gate.rs` asserts the row.
- **The wire.** `{t: "set_role", role}`, the role as `status` says it: `{kind: "any"}`, `{kind: "named"}` or
  `{kind: "projects", projects}`, the projects as the ids `projects` lists, never names. The machine reads it strictly
  (`readRoleWanted` in `src/remote/role.ts`): a field it does not know, a repeat, more than twenty, or anything not an id
  refuses the request whole as `malformed`, since a passkey will bind it.
- **The machine** (`serve.ts`, `fromMachine.ts`). Served only where `work.setRole` is (the app gives it `writeRole`).
  After the level and the shell's gate, a project it does not list is refused as `no_project` before any challenge
  (`checkRole`, without `projects`' git reads), so it never costs a touch. The challenge binds `["set_role", {role}]`, and
  the passkey is asked every time. After the touch, `setRole` reads the projects again, takes their names from this
  machine's own list (`roleFromAfar`), asks `may` again, and keeps the role where Settings keeps it; then every watching
  channel is sent the new status. Settings reads it again when its window comes back.
- **The clients** (`packages/machine-client/src/remote.ts`). `setRole` sends only projects this connection was shown,
  through the one `#operate` path every passkey request takes, and hands the passkey the role in those projects' names
  (`PasskeyGet.role`). The desktop's own sheet says it ("keep Studio Mac for new work in Shop website only",
  `src/machines/passkeys.ts`). The browser's prompt names nothing, so both Management panels say the new role on screen
  beside the button ("Your passkey is asked to change it to: Kept for Shop website").
- **What a person sees.** "What this machine is for" in a machine's Management, on the desktop and the web page, only where
  the machine serves `set_role` to this connection: the role now, the three choices, the projects to tick (at most
  twenty), and the change named before the passkey. The phone app's floor stays Work without Manage, so it refuses
  `set_role` itself (`apps/phone/src/grantFloor.ts`).
- Decisions: `docs/decisions/278g-role-from-afar.md`.

### 15. A project in an editor, on another machine

`docs/t3code-parity.md` has T3 Code opening a project in VS Code on a remote host too. How T3 Code does that was not
read; its remote-access page names desktop-managed SSH environments, which item 108 left out ("What was read
elsewhere"). Manut AI has two pieces on this Mac. Item 107's Open in an editor is a fixed list of five editors named by
id, never a path or a command (`EDITOR_IDS` in `apps/desktop/src/code/editor.ts`), opened by the one launcher in
`folder_open.rs` (items 107 and 148). Items 149 and 165's Files and editor for a lane read and save only through the
shell (`lane_files.rs`, `lane_file_write.rs`): lanes this app made, a path the lane's list gave, never git's own files or
ignored ones, text masked and cut at 256 KiB, and a save of whole UTF-8 text naming the hash of the bytes it opened,
which the shell gives only for a file read whole and unmasked ("A masked or partial preview must never become the source
of a destructive save").

Three ways were weighed:

1. **Files from afar, in Manut AI's own editor** (recommended). A remote lane's files are read and saved through the
   channel, by the machine's own shell with every check above; the editor runs on the client.
2. **Open on that machine** (small, after the first). The machine opens a lane or a listed project in an editor from
   107's list, on its own screen, for a person who is at that machine or can see its screen.
3. **The editors' own remote development** (VS Code's Remote-SSH and Remote Tunnels, and Cursor's and Zed's like them).
   Refused, and question 12: Remote-SSH needs macOS's Remote Login, a port open on every network the machine joins (R9);
   Remote Tunnels go through Microsoft's tunnel service and need a GitHub or Microsoft sign-in, a second road; and in
   both the editor's server runs on the machine outside every check here (R2), with the person's whole account.

#### What a person sees and does

- On the desktop, a remote lane's chat gains Files, as a local lane's has (item 149): the lane's tree, a file opened in
  the same editor (item 165), and Save. A file that is masked, cut, not text or larger than 256 KiB opens read only with
  its reason, as it does locally. Without the Terminal permission for this device every file opens read only, with
  "Saving on Studio Mac needs Terminal for this device. Change it at the machine or from a device with Manage."
- Opening a file and saving one ask for the passkey as every Work request with the session's passkey does: only when
  this session has not proved one in the last 15 minutes. If `start` or `send` proved it already, a file opens with no
  sheet; if not, the sheet names what it is for ("Read files on Studio Mac").
- Save writes at once, as locally. If the file changed on the machine since it was opened (the lane's agent wrote it),
  the save is refused and 165's banner shows: Keep editing, Load from Studio Mac, or Overwrite, which saves against the
  new hash only by the person's press.
- On the browser page, Files shows the tree and a file's text, read only, until question 11 is answered.
- Open on that machine: a remote lane's row menu and a machine's project list gain "Open on Studio Mac in", with the
  editors that machine has. It opens on that machine's screen, and the client says so: "Opened in VS Code on Studio Mac's
  screen."

#### What crosses the wire

Four new requests in part 11's table, each with its fixed fields (R2), each naming a chat, as `send` does, or a listed
project's id, as `term_open` does, never a folder:

| Request | Fields | Level | Passkey |
| --- | --- | --- | --- |
| `files_list` | `chat` | Work | none, as `projects` and `move_list` |
| `file_read` | `chat`, `path`, `passkey` | Work | the session's, as `view_open` |
| `file_save` | `chat`, `path`, `content`, `hash`, `passkey` | Work and Terminal | the session's |
| `editor_open` | `chat` or `project`, `editor`, `passkey` | Work and Terminal | each time, naming the lane or project and the editor |

- The machine maps a chat to its lane's folder and a project id to its folder itself, as `fromMachine.ts` does for
  `start` and `terminalFolder` does for terminals, and refuses a chat that is not a lane this app made. Every path is
  checked again by the shell as a local read or save is.
- `file_read`'s answer is the shell's file view as it is: text masked and cut, with the hash only when the file may be
  edited. It is one answer within the channel's message limit (`DEFAULT_MAX_MESSAGE_BYTES`, 4 MiB, in
  `packages/remote-channel/src/channel.ts`), split into frames as any long answer is.
- `file_save` carries whole text up to 256 KiB and the hash of what was opened; the shell refuses it when the file's bytes
  no longer have that hash, and answers the new one. Creating, renaming, moving and deleting files stay at the machine in
  this design: a delete from afar would be that machine's own ask (R1), and editing needs none of them.
- `editor_open` names an editor id from 107's list that the machine's `status` says it has (`status` gains `editors`, the
  ids only); the machine opens its own folder for the chat or project in it, by the one launcher, never with a path, a
  flag or a command from the request.

#### What is kept where

- On the client, in memory only: the open file's text as read, the hash it was read with, and the person's unsaved
  edits. The text as read goes with the greyed view (15 minutes after the machine last answered), as the rest of that
  view does. The unsaved edits and their hash do not: they are the person's own typing, so they stay in the file's tab,
  marked "Not saved on Studio Mac" with Copy and Discard, until the person saves or discards them, on Forget and
  Revoke, or when the window closes. That is T3 Code's rule for drafts: an involuntary disconnect keeps them, and only
  an explicit removal clears them. A draft is never written to page storage, as 165's drafts are not.
- On the machine: nothing new. The file is the lane's own, written only by the shell's save. No log, report or journal
  holds a file's text or path, as R3 holds for a chat's words.

#### What fails, and how it says so

- The file changed on the machine: 165's banner, as above.
- The link drops during a save: the client cannot know whether it landed, says "Not known whether this was saved on
  Studio Mac. Look again when it is back.", and keeps the edits, even past the greyed view's clear; it never sends the
  save again by itself. Once the link is back, Look again reads the file and says what it holds now, never what became
  of the save: the edits ("Studio Mac has your edits"), the text as it was opened, by its hash ("Your edits are not on
  Studio Mac"), or something else ("This file changed on Studio Mac since you opened it", with 165's banner). The last
  is not proof that the save failed: it may have landed and the agent written after it. The edits stay in every case
  until the person saves, copies or discards them.
- The lane ended or was removed at the machine (`no_lane`): the file closes with "That lane is no longer on Studio Mac.",
  and the client keeps the unsaved text for the person to copy.
- A save without Terminal, a path the lane did not list, a masked or cut file, or text over 256 KiB: refused with its
  reason, and the editor says which.
- `editor_open` with an editor the machine does not have: refused, and the menu offers only those it has.

#### Which asks it needs

No approval-core ask. Saving a lane's file is the person's own typing, as a terminal's input is (part 6) and as item
165's saves on this Mac are: decision 165 keeps them out of approval-core under item 175's local-things decision. Proving
the person is the passkey's work (R6), and writing from afar is held to the Terminal permission, which is off for every
connection until the person gives it, since a terminal can already write any file a save could. Nothing that sends,
posts, pays or deletes is added (R1). `editor_open` asks the passkey each time, as a terminal's opening does, since an
editor can run what a terminal can. **Needs the owner:** questions 11 (CodeMirror in the browser page) and 12 (the
editors' own remote development, recommended no).

#### What it costs the owner

Nothing to buy. Relay bytes: a file read or saved crosses once, at most 256 KiB of text and its JSON, within the relay's
daily budget. CodeMirror in `apps/web` is a dependency, and question 11's. No new service, port or sign-in.

#### What 278h built (3 and 4 Dec 2026)

Reading only: no `file_save`, `editor_open` or CodeMirror, which are 278i, 278k and 278j.

- `files_list` (Work, no passkey) and `file_read` (Work, the session's passkey) are rows of `REQUEST_TABLE`
  (`packages/remote-channel/src/levels.ts`) and of part 11's table, with their cells in `levels.test.ts`.
- The machine (`apps/desktop/src/remote/files.ts` for the wire, `filesHost.ts` for the reading, served by `serve.ts`
  with fixed fields) maps the chat to its lane's own folder from this app's sessions, as the local Files pane finds it
  (SessionView's `filesDir`): a lane's chat, never a terminal's row. Kit's, Buddy's, a session with no folder of its own
  and an unknown chat are `no_lane`; a path the page's own rule refuses (a parent, an absolute or home path, `.git`, a
  name the masker would change) is `path_refused`. Both come before any challenge, and the chat is admitted again after
  the sheet. The list and the file are read through the shell's own commands (`lane_files.rs`, unchanged: it already
  refuses a folder this app did not make, a path the lane does not list, an ignored one and git's own, and gives no hash
  to a masked or cut view). Of the shell's refusals only `no_lane`, `path_refused` and `unread` cross, since one may name
  a git setting and an error a path.
- A list answers `{ t: "files_list", files: { paths, cut } }`, bounded at 1 MiB of paths as well as the shell's 20,000,
  so one answer stays well within the channel's 4 MiB message. A read answers `{ t: "done", file: { path, kind, content,
  cut, hash? } }`: the shell's view read again by the page's own reader, without `tracked`, a GIF sent as a file that is
  not shown (R13 allows PNG, JPEG and WebP from a machine), and the hash only with a whole text the masker left as it was.
  A proved read starts Work's 15 minutes; a read within them opens no sheet and does not renew them. Both take one of the
  four places beside the line, as `sim_power` does.
- The shared client (`packages/machine-client/src/files.ts`, `remote.ts`'s `listFiles`, `openFile` and `closeFile`)
  keeps a list and one file in memory with the open chat only, and drops them on Back, another chat, a level below Work,
  the greyed view's clear and Forget; a list or a read still on its way when the chat was opened again or the level fell
  lands nowhere. It reads only a path the list holds, through the one path every passkey request takes, and the sheet
  says "read files on Studio Mac". A list or a read the machine refuses as `no_lane` closes the files.
- The desktop's Files (`apps/desktop/src/machines/Files.tsx`) and the browser page's (`packages/mobile-ui/src/mac/Files.tsx`)
  are a card under a coding chat's preview: Show files lists on the press, a flat list with Find as item 149's Files has
  it rather than a tree, 200 paths at a time on the desktop and 100 on a phone, and a file read only: text and markdown
  as plain text, a picture as its data, nothing of any other file, and a cut file says so.
- Tests: through the real server, every refusal above and the grace's rules (`apps/desktop/src/remote/files.test.ts`);
  the client's readers and flow (`packages/machine-client/test/files.test.ts`); both cards (`Files.test.tsx`,
  `apps/web/test/files.test.tsx`); and R3's frame scan through the real relay, where neither a path nor a file's text
  crosses readable (`apps/api/test/remote-mac.test.ts`).

#### What 278k built (4 Dec 2026)

Open on that machine, on the machine and in the desktop. The browser page did not offer it then; it knew the two new
refusal words. Item 278o added its card (`packages/mobile-ui/src/mac/Editor.tsx`, originally for an open coding chat's lane
only), and item 278p extended that same card to take a project from the machine's `projects` list on the machine overview in
`packages/mobile-ui/src/mac/MacTab.tsx` (when no chat is open, sitting above `OperationNote`, and hidden when the machine
lists no projects or no editors). Decisions in `docs/decisions/278k-editor-open.md`, `docs/decisions/278o-editor-web.md`,
and `docs/decisions/278p-editor-web-project.md`.

- `editor_open` is a row of `REQUEST_TABLE` (Work and Terminal, a passkey each time, as `term_open`), with its cells in
  `levels.test.ts`. Its fields are `chat` or `project`, exactly one, `editor` and `passkey`; the passkey binds the target and
  the editor, so an answer for one opens no other, and an opening within Work's fifteen minutes still asks.
- 107's list is `REMOTE_EDITOR_IDS` in `packages/remote-channel/src/editors.ts`, checked equal to `EDITOR_IDS` by a desktop
  test. An editor named by anything else (a path, a flag, a command, another case) refuses the request whole as `malformed`,
  as a field outside the set does (`command`, `args`, `path`, `cwd`, `folder` among the tested ones), before any challenge.
- The machine (`apps/desktop/src/remote/editors.ts` for the wire, `editorsHost.ts` for the opening, served by `serve.ts`)
  finds the folder itself: a chat's lane by the rule `files_list` uses (`filesHost.ts` `laneDir`), and a project id by the
  list `projects` gives (`terminalFolder`), never home. A chat with no lane is `no_lane`, an unlisted project `no_project`, an
  editor of the list the shell does not report installed `no_editor`, a shell without the launcher `not_offered`; all of these
  before the challenge and again after it, with the level checked again just before the launcher. The folder and the id go to
  the shell's existing `open_in_editor` (`folder_open.rs`, unchanged), which checks the id and the folder once more; a
  launcher's failure crosses only as `not_taken`.
- `status` gains `editors`, the installed ids in 107's order, only for a connection that may open one while the machine
  serves the request. The shared client reads them as ids of the list only (a status naming anything else is not read).
- The shared client's `editors()` and `openInEditor(target, editor)` send nothing for an editor the machine did not name, a
  chat that is no coding chat or a project it did not list, and go through the one passkey path with the purpose
  `editor_open`, so the desktop's sheet says "open a folder in an editor on Studio Mac".
- The desktop's card (`apps/desktop/src/machines/Editor.tsx`), "Open on Studio Mac in an editor", is under a remote coding
  chat (that lane) and on a machine's row in Settings, Machines (a project from its list). It offers only the editors the
  machine named and says "Opened in VS Code on Studio Mac's screen." when it opened; a refusal is the operation's note.
- Tests: `apps/desktop/src/remote/editors.test.ts` (through the real server: the grant, the passkey each time and its
  binding, every refusal above, the checks after the sheet, a launcher's words never crossing),
  `packages/machine-client/test/editors.test.ts`, `packages/remote-channel/test/editors.test.ts`,
  `apps/desktop/src/machines/Editor.test.tsx`, and the `status` field in `fromMachine.test.ts`.

#### What 278i built (4 Dec 2026)

Saving from afar on the desktop. No create, rename, move or delete request exists; the browser page's editor is 278j's.

- `file_save` (Work and Terminal, the session's passkey) is a row of `REQUEST_TABLE` with its cells in `levels.test.ts`.
  Its fixed fields are `chat`, `path`, `content` and `hash`; the passkey binds all four as the server built them. Text over
  256 KiB of UTF-8, text with half a surrogate pair, a hash that is not 64 lower-case hex, a chat that is no lane here and
  a refused path are each refused before any challenge. After the sheet the lane and the level are checked again, the level
  last with nothing awaited before the shell writes.
- The machine writes only through the shell's own `save` (`lane_file_write.rs`, unchanged). It answers `{ t: "done", saved:
  { status: "saved" | "conflict", hash } }`, and of its refusals only `no_lane`, `path_refused`, `too_large`,
  `not_editable` and `unwritten` cross. A written save renews Work's 15 minutes, as a send does. It takes one of the four
  places beside the line, as a read does.
- The shared client (`remote.ts`: `editFile`, `saveFile`, `overwriteFile`, `keepEditing`, `loadFromMachine`,
  `discardDraft`, `lookAgain`) keeps the person's edits as `RemoteDraft`s on the paired view, apart from what was read. The
  greyed view's clear, Back, another chat and a lower level leave them. Discard, Forget, Revoke (the machine's `revoked`
  end, or this device revoking itself) and the window closing take them. A drop while a save that may have gone waits makes
  the draft `unknown`, and that save's answer then lands nowhere. A drop while the passkey sheet waits leaves it `editing`.
  Nothing is sent again by itself. Look again reads the file and compares its hash with SHA-256 of the edits and with the
  hash they were made against, to say "has your edits", "not on" or "changed" (165's banner).
- The desktop (`apps/desktop/src/machines/Files.tsx`) opens a file with a hash in item 165's CodeMirror when the device
  has Terminal, with Save, Copy, Discard and "Not saved on Studio Mac". Without Terminal the file opens read only with
  part 15's line. A masked or cut file opens read only with 165's reason. Edits of files not open are listed under the card
  (`MachineDrafts`).
- Tests: the server's rules (`apps/desktop/src/remote/files.test.ts`); the client's drafts, conflict, drop and Look again
  (`packages/machine-client/test/files.test.ts`); the card (`Files.test.tsx`); and `e2e/machine-files.spec.ts` in a real
  browser; and R3's frame scan through the real relay, where a save's text crosses only sealed
  (`apps/api/test/remote-mac.test.ts`).

### What this section did not check

- T3 Code was read in two of its documents, not its code: how it opens a remote project in an editor, and its cache's
  size and times, were not read.
- The bytes part 13 saves were reasoned from the code, not measured on a real slow link.
- How long a 256 KiB file takes over a phone's signal; part 13's 2-minute wait bounds it, unmeasured.
- CodeMirror's size in the browser page's bundle (question 11).
- VS Code's, Cursor's and Zed's remote development were not tried; question 12 rests on what each needs (an SSH server,
  or a tunnel service with a sign-in).
- How a role should treat a project moved to the machine (part 10): a moved project is a new folder there, so it is
  outside a role until the owner ticks it.

### Rows

Proposed for `docs/plan.md` under item 278, one slice each. 278a, 278b, 278d, 278e, 278h and 278k can run side by side.

| Order | Work | Waits on | Model |
| --- | --- | --- | --- |
| next | 278a. A held journal and the smaller catch-up, on the machine (`docs/multi-machine.md`, part 13): `left` holds a dropped device's chats for 15 minutes, numbered and sent nothing, and Unpair, Revoke and the switch close them at once; a device watches or holds at most 8 chats; `catchup` is answered with the whole chat when that is smaller than the replay, and with `compact: true` (said in `status`) with the chat's changes. Tests in `serve.test.ts` and `journal.test.ts`: a redial within 15 minutes gets a replay and one after it the whole chat; Unpair closes at once; a ninth chat lets go of the oldest; for generated runs of events, the kept chat built from the changes equals the machine's view | 278 | Opus |
| next | 278b. The chat in front, on the machine (part 13): every event only for the chat a channel's newest `open` or `catchup` named, `state` for its other chats, every event still journaled, and what a device was shown recorded only as sent. Tests: a channel with two chats gets the other's `state` only and a catch-up brings the rest; an ask held back cannot be answered until a catch-up carried it; two channels of one device keep their own fronts | 278 | Opus |
| next | 278c. Switching from kept chats, in the shared client (part 13): up to 8 chats a machine in memory with their cursors, shown at once "As of" a time with their asks waiting for the machine, caught up on opening, `compact` sent only to a machine that says it knows it, each answer applied to the chat it names, never backwards; the words in the four dictionaries. Tests in `packages/machine-client/test`: a switch back while down shows the kept chat with no ask buttons; a switch back while up sends `catchup` with the kept cursor; a message held back and then a `state` event of that chat out of front leave the kept cursor where it was, and going back brings the message; a late answer updates the chat it names; Forget and the 15-minute clear empty it; `apps/web/e2e/machines.spec.ts` switches between two chats | 278a | Sonnet |
| next | 278d. A slow answer keeps the session (`session.ts`, part 13): a request's wait starts again at each frame from the machine, up to 2 minutes in all; 20 seconds with no frame still ends the session; "Still loading" after 3 seconds. Tests on stand-in timers: frames every 10 seconds keep a request 2 minutes and no longer; 20 seconds of silence ends the session; the relay's `pong` does not count | 278 | Sonnet |
| next | 278e. A machine's role, set at the machine (part 14): "What this machine is for" in Settings (Anything, These projects only at most 20, Only when picked by name), kept as `manut.remote.role`; `status` says it, the project ids only to a connection that may read `projects`; `start` outside it refused as `role` before any challenge and again before the lane opens. Tests in `serve.test.ts` and `work.test.ts`: the refusal and its place before the challenge, a role changed during the passkey, `send` and starts at the machine untouched; `remote-settings.spec.ts` for the setting | 278 | Sonnet |
| next | 278f. Picking by role, in both clients (part 14): `pickMachine` leaves out a machine kept for other projects or for picking by name and puts first one kept for this project; the chip says why; a machine kept for other projects is greyed with its role; the machines page shows the role. Tests in `machinePick.test.ts` (each role with preferences, room and disk) and the clients' chip tests | 278e | Sonnet |
| next | 278g. Changing a role from afar (part 14, question 10): `set_role` with Work and Manage and a passkey each time naming the new role, added to `REQUEST_TABLE` with its cell-by-cell test in `levels.test.ts` | 278e, and the owner's yes to question 10 | Opus |
| next | 278h. A remote lane's files, read from afar (part 15): `files_list` (Work) and `file_read` (Work, the session's passkey), naming a chat and a path its lane listed, read by the machine through `lane_files.rs`; the desktop's Files for a remote lane, read only, and the browser page's read-only view. Tests: a chat that is not this app's lane, a path not listed, `.git` and an ignored file are refused; a masked or cut file comes without its hash; R3's frame scan in `apps/api/test/remote-mac.test.ts` extended to file reads | 278 | Opus |
| next | 278i. Saving from afar (part 15): `file_save` with Work and Terminal and the session's passkey, whole UTF-8 text up to 256 KiB with the opened hash, through `lane_file_write.rs`'s `save`; the desktop's editor for a remote lane with 165's conflict banner; no create, rename or delete from afar; a save never sent again by itself. Tests: without Terminal refused; a changed file refused with its new hash; a masked file refused; a save cut by a drop shown as not known and not sent again, and Look again saying what the file holds (the edits, the text as opened, or a change), never whether the save landed; unsaved edits outlive the greyed view's 15-minute clear, and go on Discard, Forget, Revoke and the window closing | 278h | Opus |
| next | 278j. The browser page's editor (part 15, question 11): CodeMirror 6 in `apps/web`, pinned as 165's is, for 278i's saves, with the same banner and words | 278i, and the owner's yes to question 11 | Sonnet |
| next | 278k. Open on that machine, in an editor there (part 15): `editor_open` with Work and Terminal and a passkey each time, naming a chat or a listed project and an editor id the machine's `status` lists; the machine opens its own folder by `folder_open.rs`'s launcher on its own screen. Tests: an id outside 107's list, a path, a flag or a command field refused whole; an editor the machine lacks refused; the folder comes from the machine's mapping only | 278 | Opus |
