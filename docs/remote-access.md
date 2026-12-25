# Reaching your Mac from your phone (item 78)

The design for the features the owner pointed at on 25 Nov 2026 in another app's "Sharing and access" and "Labs"
settings: network access, a tunnel, new devices approved first, permissions, agent activity on a phone, guest links,
linked environments, a preview tunnel, webhooks held while offline. It was written by a read-only design pass over
this repository and GoSpark's remote access, which the relay in `apps/api` was lifted from. Built so far: that relay,
the channel (78a, `packages/remote-channel`), the Mac's side with Settings › Sharing and access, switched off (78b,
below), the phone's Your Mac tab (78c, below), the read of Tailscale's state (78f's first part, below), and the push
with no content, "Your Mac needs you" (78d, below; the owner chose on 27 Nov 2026 to build it with the relay on in the
dev environment only). The plan's rows are 78a to 78f.

## The first version

A paired phone watches Buddy and Kit's lanes live from anywhere, and answers their asks. Every Allow and every answer
to a question needs Face ID.

It covers: network access (through the relay, not a port on the local network), approval of new devices (always on),
permissions (one fixed set for every phone; since item 108b each phone has a level, Watch, Answer or Work, set in Settings,
below), and notifications with no content in them (the last phase).

What a person does:

1. On the Mac, Settings, Sharing and access, "Reach this Mac from your phone". A consent sheet comes first: what is
   encrypted, what the relay sees, how to stop (the words of GoSpark's `GoGoCode/Remote/RemoteRelayConsent.swift`). The
   switch stays off until the person accepts.
2. "Pair a phone" shows a QR code for two minutes.
3. On the phone, in the installed web app (`/app/`), Your Mac, Scan, or paste the link copied on the Mac. On an iPhone
   a link opened in Safari lands outside the installed app's storage, so it pairs nothing.
4. The phone shows a four-digit check code. The Mac asks: "To allow 'iPhone, Safari' to watch your chats and answer
   their asks, type the four digits your phone shows." The person types them at the Mac, once (a wrong entry spends
   the code, and the Mac shows a new one), and the phone makes a passkey (Face ID). The Mac never shows a code of its
   own, so there is nothing to compare and press Allow on by habit: a phone that was raced by someone who photographed
   the code is refused and shows no digits, so there is nothing to type.
5. The phone lists the chats as Working, Needs you or Done. Opening one shows its messages, its current step and its
   asks, with the whole command as the card shows it, every line of it, scrolling in its own box when it is long. The
   person can Allow once (Face ID), say No, answer a question (Face ID), or stop the turn. A command too long for a
   phone (over 20,000 characters) shows its start and says only the Mac can allow it; No still works.

Left out on purpose: sending messages, Always allow, Kit's dial, modes, diffs and files, Live Activities, guest links,
linked environments, the preview, and a listener on the local network. Built since: sending messages and the preview at the
Work level (108c, 108g), and a local-network door for the desktop app alone (108j); the rest stays out. The need is
"something waits on me and I am not at the Mac", so the first version reuses the relay and the ask path and adds no server.

## The architecture

**On Cloudflare.** `apps/api/src/relay.ts`, `relay-object.ts`, the two relay limiters in `index.ts` and `RELAY_ENABLED`
stay as they are for phases 1 to 3. They already check the Mac's key signature and each phone's token hash, and
forward binary frames without reading them. Phase 4 adds one message from the Mac (`webpush`: a device id and its push
address) and makes the relay act on `push`, which did nothing before. No new route or object (built: "What building 78d
added", below).

**On the Mac: in the desktop's page, not the Rust shell.** The page's WebSocket is the desktop's only socket, the
app's content policy already lets it reach `wss://*.manut.xyz`, and the store and `settleApproval`
(`chat/cards/respond.ts`) live in the page. A new folder `apps/desktop/src/remote/`:

- `link.ts`: one outbound socket to `/relay/v1/hosts/<hostID>/socket`. It signs the relay's challenge with a P-256 key
  as `apps/api/test/fixtures/relay-v1-vectors.json` pins, sends `device`, `revoke` and `status`, pings every 50 seconds,
  and retries with a wait capped at 60 seconds.
- `serve.ts`: the only code that turns a phone's request into a store action, and only for six allowed requests.
- `project.ts`: what the phone sees, masked with `lib/secrets.ts`.
- Keys live in a new keychain item (account `remote`), read and written by a new `remote_keys.rs` with `api_link.rs`'s
  `read_item` and `write_item`. The relay key's private half stays in the shell, which makes it and signs with it;
  each phone's K is imported by the page so script cannot read it back, as `shop-cache-key` is.
- No listener and no open port.

If the page's socket is held back while the window is hidden or the Mac is locked (to be checked in phase 2),
`link.ts` moves into the Rust shell with a WebSocket library.

**On the phone:** a Your Mac tab inside the existing `/app/` (new `apps/web/src/app/mac/`), usable without signing in.
Its service worker already never answers `/relay/`. Keys are kept in IndexedDB in a form script cannot read back, which
breaks `docs/web-app.md`'s "nothing kept" rule on purpose and is written down there ("What Your Mac keeps"). Scanning
needs a QR reader, which the repository does not have: the browser's own is used where there is one (78c, below).
Since item 108d the tab is Your machines, with one record per paired machine and the machine list, New thread, Forget and
Revoke (`docs/web-app.md`, "What Your machines keeps"; `docs/multi-machine.md`, part 4); a browser with one machine sees
it as this section describes.

**A new package `packages/remote-channel`, used by both sides:**

- **Pairing.** The QR code holds the Mac's host id, a one-use door to the relay and a 256-bit secret. Over the relay,
  both sides exchange throwaway keys and prove they know the secret (GoSpark's `Shared/Remote/RemoteHandshake.swift`,
  `proof`). The relay can neither read the exchange nor stand in the middle. Once the phone's code is typed at the
  Mac, the Mac sends the phone its own id, door token and key K, then closes the pairing door.
- **Each connection.** A fresh key exchange proved with K, so each session gets new keys. Every message is encrypted
  and numbered, and split to fit the relay's 65,532-byte limit.
- **Each decision.** The Mac issues a challenge that can be used once, lasts 60 seconds, and is bound to the device,
  the request, its revision and the choice (a port of GoSpark's `RemoteDecisionChallenges.swift`). The phone answers
  with a passkey signature that requires Face ID or the passcode. The Mac checks the origin, the domain, that Face ID
  or the passcode was used, and the signature. Only then does it call `settleApproval`, so approval-core settles it
  once, with the phone's device id as who decided.

**What building 78a added to the design** (`packages/remote-channel/README.md` has every byte):

- The pairing exchange keeps the relay out only while the relay lacks the code's secret. Someone who photographed the
  code within its two minutes and controls the relay can pair with each side separately; the check code typed from
  the phone into the Mac is what catches that, and only because the phone commits to its throwaway key before it sees
  the Mac's (ZRTP's hash commitment). Without that order the check code could be steered and would prove nothing.
  Pairing is therefore four messages, and the codes match by chance one time in ten thousand.
- A code is one try on both sides. On the Mac the first commit spends it, and so does a wrong or late typed code. On
  the phone starting pairing spends it, and the phone never tries again on its own: a review on 25 Nov showed that a
  phone that retried would let someone with the photographed code play the Mac to it until its code matched the
  Mac's, about one chance in ten thousand per attempt. The typed code is taken only within the code's two minutes.
- The code travels in the link's fragment (`#pair=`), which no browser sends to a server.
- K is drawn by the Mac once the code is typed, so the code's secret, photographed or not, never opens a session.
- Unpair ends what is open on the Mac's own side: it closes that phone's sessions and drops its waiting decision
  challenges, since the relay's `revoke` is not trusted to end anything and a phone that comes another way has no
  relay. Since the third review (26 Nov 2026) it forgets the phone's K in the page before anything awaits, so while the
  keychain write waits a relay that ignores the revoke gets that phone no new session, and nothing is sent to a phone
  no longer paired, checked at the moment each message is sealed. A pairing cancelled while the keychain wrote ends
  the new phone's streams the same way.
- The Mac cannot tell that the grant reached the phone, so 78b counts a phone as paired only once its passkey
  registration has come back over the pairing channel. The passkey's key is read from the authenticator's own data
  (WebAuthn Level 3, section 7.1), and every answer is also refused from another site's frame or with a counter that
  did not move on.
- Records are authenticated one by one, but the end of a stream is not: a relay that cuts a stream short is noticed
  by the journal's cursors (phase 2), not by the channel.

**What building 78b added** (`apps/desktop/src/remote/`, built switched off):

- **The webhook-only link (item 274).** Item 109 rode the phone switch, so a person with no phone turned on a switch
named for phones, and let phones in to get webhooks. Now the card offers, while the relay link is down and neither
switch is on, Webhooks only, which opens a sheet: the Mac keeps a link open to the server for webhook deliveries, and no
phone can reach the Mac over it, none let in, paired or told anything. Turn on under it starts the same relay link
(`RemoteMac.turnOn("hooks")`, `remote/host.ts`) with nothing of a phone's: no device is allowed, so at `ready` the relay's
list of devices is revoked there (the phones stay paired on the Mac, and are let in again when the phone switch goes
on); no push address or token is handed over; the Mac tells the relay `off`, which turns every phone away and still
hands this socket every delivery; no server answers a phone, no pairing door is made, neither the Tailscale nor the
local road opens, and a stream the relay opens anyway is closed at once. The choice is kept apart from the phone
switch's (`manut.remote.hooksOnly`, with the version of the sheet accepted, `remote/mode.ts`): the phone switch wins
while it is on, since its link carries webhooks too, and turning it off goes back to the webhook-only link for a person
who turned that on. The card then says so, with Turn off, and so does Settings, Sharing and access (item 274b), whose
Turn off is the same `turnHooksOnlyOff`. Nothing changed at the server: an address, its checks and its
deliveries are the same whichever mode the link is in.

**Late redelivery (item 274).** A delivery waits at the relay for a day. One the Mac never took in that time (held past
the day, or the oldest past an address's ten) is let go at its address as well as at the relay (`letGoUntaken` in
`relay-object.ts`, the address's `/unseen`): the address forgets the id that very hand-over wrote, matched by its time
to the second, so a copy taken since keeps its own, and only for its own Mac's relay object. GitHub's Redeliver of that
pull request is then taken once, inside the widened window, and meets the record again after. Best effort: an address
that does not hear it keeps the id, and Redeliver is answered 200 and starts nothing, as before. Since only a delivery
the Mac never said `taken` for is let go, and a Mac that started a run whose `taken` was lost finds the id in its own
record (kept 4 days), the run is still started at most once. What remains: GitHub's three days of Redeliver are from
its documentation as remembered, not checked in this item; a Redeliver later than the window is refused (401), which
GitHub's delivery log shows.

**The pieces.** `link.ts` (the relay socket), `keys.ts` with `remote_keys.rs` (the keychain item), `pairing.ts` (one
  pairing at a time), `serve.ts` (the six requests), `project.ts` (what a phone is shown), `journal.ts` (catch-up),
  `host.ts` (all of them together), `fromStore.ts` (the store's chats and actions), `fromShell.ts` (the keychain, the
  page's socket, the health probe), `state.ts` (the switch, the consent and the page's view), and Settings › Sharing and
  access (`src/settings/RemotePage.tsx`). Nothing opens a socket or makes a key until the switch is turned on after the
  consent sheet; the app turns it back on at launch only for a person who did (`resumeRemote`).
- **The keychain item** (account `remote`) is one JSON document: the relay key as its JWK's `d`, `x` and `y`, and per
  phone its id, name, `pairedAt`, `lastSeen`, K (64 hex digits), door token hash, passkey credential id and public key
  (base64url) and counter. The shell checks every field, refuses a second relay key and a passkey that belongs to
  another phone, and never takes a counter back.
- **What the page may hold of it** (third review, 26 Nov 2026). A script injected into the main window can call every
  command the page can, so the shell hands out as little as the page needs:
  - The relay key's private half never reaches the page. The shell makes the key (`remote_host_make`, with Security's
    own generator, on a key never put in any keychain but the item) and signs the relay's challenge itself
    (`remote_host_sign`), and signs nothing but `gospark-relay-v1|host|<this key's host id>|<a 32-byte nonce>`. The
    page's read (`remote_keys_read`) carries only the public half.
  - Each phone's K is in that read only while the shell's own switch is on (`remote_switch`, turned on by the page after
    the consent and off with the switch); the page imports it at once as a key script cannot read back.
  - Since item 206h the page cannot add a phone at all: the shell adds one only at the end of its own pairing, whose
    keychain window it opens itself while a code is shown (at most five minutes, only while the switch is on), one phone
    a pairing. `remote_keys_add_device` and `remote_pairing` are gone. A counter moves (`_touch_device`) only while the
    switch is on. Unpair (`_remove_device`) is never held back.
  - Not closed: the shell cannot tell the page from a script in it. A script that turns the shell's switch on can start
    a pairing (`remote_pairing_start` hands back the code's link) and pair a phone it plays itself, and while it runs it
    can have the shell sign a relay challenge. What it can no longer do is read the relay key or any phone's K, or add a
    phone without going through the whole exchange and the digits. Closing the rest needs a confirmation the shell shows
    itself (a native window the page cannot press) before a phone is added, which is the owner's call.
- **Messages inside a pairing channel**, after the grant (the package's 82 bytes): the Mac sends
  `{"t":"passkey","challenge","rp":{"id"},"user"}`; the phone answers `{"t":"registered","name","credentialId",
  "clientDataJSON","authenticatorData"}` (base64url); the Mac answers `{"t":"paired"}` or `{"t":"refused","reason"}`
  and closes the stream. Only then is the phone kept, its own door registered and the pairing door revoked. The phone's
  name arrives only here, so the Mac's field reads "Type the four digits your phone shows." without it.
- **Messages inside a session** are JSON with a number `id` the phone picks: `list`, `open` (`chat`), `catchup`
  (`chat`, `cursor`, and since item 278a `compact: true` to a machine whose `status` says `compact: true`), `allow` (`chat`, `ask`, `revision`; then again with `option: "once"` and the passkey's `answer`
  to the challenge), `reply` (`chat`, `ask`, `revision`, and `no: true` for No; or `answer`, or `answers` for an
  interview, then again with the same answer and the passkey's answer to the challenge as `passkey`), `stop`
  (`chat`). The Mac answers `chats`, `chat` (a view and a cursor), `events`, `changes` (item 278a: a chat's changes
  since the cursor, for `compact`), `challenge`, `done` or `refused` (`request`, `reason`), and pushes `event` for each
  change of a chat the phone has open. A `catchup` gets the whole chat whenever that is smaller than the events or the
  changes. Since item 278a a phone whose last channel closed by itself has its chats held for 15 minutes, numbered and
  sent nothing, so a reconnect within them catches up from its cursor; Unpair, Revoke and the switch let go of them at
  once, and a phone watches or holds at most 8 chats (`docs/multi-machine.md`, part 13). Anything else is refused by
  name: `stays_on_mac` for Always allow, the session, a folder, the dial, a mode, pairing, Unpair, the switch, the
  consent, a road, a sign-in, the vault and Settings (`STAYS_ON_MACHINE` in `levels.ts` since item 108b), and since item
  110 erasing a phone simulator (`sim_erase`, `docs/phone-simulators.md`);
  `unknown_request` for the rest. Since item 348b a phone may also send `search` (`q`, and `limit` from 1 to 50, 20 when
  absent); the Mac answers `found` with `hits` and `partial` (see "Search" below). Since item 108b each phone holds a level in its record: Watch may `list`, `open`,
  `catchup`, `search`, say No, `stop` and send `notify`; Answer, which every phone paired before then holds and every new pairing
  gets, may also `allow` and answer; Work (from item 108c on) may also start lanes, message coding chats, view a preview or a
  phone simulator and move a project, and with the Terminal or Manage permission open a terminal or look after the machine. A request the phone's level does not cover is refused whole as `level`, with no challenge and nothing settled (`docs/multi-machine.md`, part 11). The challenge binds the device, `["<chat>","<ask>"]` as JSON, the revision and the
  choice: `once` for an Allow, and for an answer `answer:` with a digest of the exact words (the package's
  `answerOption`), so the words sent, the words challenged and the words the passkey signed must all be the same.
- **Search** (item 348b): `{"t":"search","id",q,limit?}` finds words in the Mac's chats as the asking phone may already
  read them. It is a Watch request with no passkey, in `levels.ts`, the compiled `remote_gate_table.json` and the Rust
  gate alike, and nothing in `STAYS_ON_MACHINE` is reachable through it. What it reads is exactly what `open` would show
  that phone, built by the same functions (`searchTexts` in `src/remote/project.ts`): each chat's masked title, the
  newest 100 messages its view carries, and the asks its view carries (every open one and the newest 20 settled) as their
  cards show them, so a command the card keeps on the Mac is not searched. The query is 1 to 100 characters once
  trimmed. Matching is the API's (item 348a): composed, each character folded (NFKC, lower case), found anywhere with no
  word boundaries, for Thai. Each text is masked by the app's one masker before the match is looked for, and the snippet
  (40 characters each side) is masked again once cut, so a search never confirms that a key is written somewhere. The
  answer is `{"t":"found","id",hits,partial}`, each hit `{chat, kind: "title"|"message"|"ask", ref, ts, snippet,
  waiting?}`: waiting asks first, newest first, then everything else newest first, merged across chats by time. One
  search reads at most 2,000 texts, 400,000 characters of them (a text searched in its first 20,000) and 150 ms by the
  Mac's clock, checked between texts (one text's masking is not interrupted); stopping at a bound with texts unread says `partial: true`, and filling `limit` does not
  (`docs/decisions/348b-mac-search.md` has the arithmetic). The words are answered and forgotten: never logged, kept,
  put in the journal, a push, a record or a revision. The client's `MacRemote.search(q, opts)` sends only a query the
  Mac takes, and only to a Mac whose `status` lists `search`; Practice mode's pretend Mac answers it with its own chats.
  Item 340's Search overlay does not use it yet: a later slice joins it with the API's search (item 348a).
- **Answers need Face ID too** (third review, 26 Nov 2026). An answer to a question steers the agent as much as an
  Allow does, so it takes the same one-use challenge, for a typed answer and a picked choice alike. Only No to an
  approval and Stop go without one: they can only hold something back.
- **Revisions.** The store's approvals carry none, so the Mac counts them for a phone: 1 when an ask is first shown, one
  more whenever what it shows changes, or anything it was built from changes (item 117): two commands that the masker
  shows alike (`API_KEY=•••• pnpm deploy` with two different keys) are two revisions, so two different challenges, and
  an Allow given for one is refused for the other. An Allow, a No or an answer on another revision is refused as `changed`, also
  when the ask changed while the person looked at Face ID. Since the third review (26 Nov 2026) a revision is never
  given twice to one ask while the app runs: it is kept when every phone leaves and across the switch going off and on
  (one `Projector` for the RemoteMac's life), and an ask that leaves the store and comes back with the same id goes on
  counting. The Mac also keeps, per phone, the newest revision of each ask it sent that phone, and acts only on that
  one: a phone answering a chat it never opened, or a Mac started again, is refused as `changed`, and the phone opens
  the chat again.
- **What a phone sees** is masked with `lib/secrets.ts` and shown whole. The masker is the workspace package
  `packages/mask-secrets`: its patterns are `src/secrets.json` there, shared with the shell's `mask::mask_secrets` and held
  by one table both run (`test/secrets.cases.json`): tokens by their
  prefix, private key blocks, JSON web tokens, credentials in HTTP headers, `password:` and `"password":` values, the
  password in `scheme://user:pass@host`, quoted `KEY="..."` and `--password value`, each with its name kept so the line
  still reads (item 113). Item 117 added `name = value` as `~/.aws/credentials` writes it, `DB_PASS`, `MYSQL_PWD`,
  `SMTP_PASS`, `APP_KEY`, `SECRET_KEY_BASE`, a vendor's `_KEY=`, a JSON `"key"`, `.netrc`'s password, `curl -u`, `mysql -p`,
  Slack's and Discord's webhook addresses and a dozen more provider prefixes.
- **An approval shows what runs** (item 117). The command, and the folder it runs in, go through the masker's command form
  (`maskCommand`, the shell's `tasks::mask_command`, the table's `command` rows), on the Mac's card and on the phone alike:
  it masks a key and nothing else. It reads a command line by line, never joins two words, and a masked value stops at
  the first character the shell acts on (a backtick, `$`, `(`, `)`, `|`, `;`, `&`, `<`, `>`, `{`, `}`, a backslash, a
  line break), so a substitution, a pipe, a second command or a redirection is always shown. Since item 121 it also stops at
  a blank (a space, a tab, a non-breaking or other Unicode space), either quote, `#` and a glob character (`*`, `?`, `[`,
  `]`), so a masked value never runs over a word the shell reads on its own (`git push -o cookie:•••• --force origin
  main`), and a quote the masker sees is never taken for the shell's. A private key block in a command (a heredoc, an
  `echo`, a `printf` or a JSON value with `\n` between its lines) keeps its BEGIN and END lines and shows its body as one
  masked line only when every body line is base64 or a PEM header (`Proc-Type: 4,ENCRYPTED`), the shell reads the whole
  block as data (inside a quoted string or a heredoc's body), and that data belongs to the command's first simple command,
  which is `cat`, `tee`, `echo` or `printf` (they only write it out), with no `|`, `(` or `)` anywhere in the command,
  since a shell (`bash -c`, `sh <<EOF`, `| sh`, `eval`) would run those lines. The reading follows `$'...'`, a here-string's
  `<<<`, a heredoc's whole terminator word, a comment only where a word starts, and stops at a substitution or arithmetic
  (`$(`, `${`, a backtick, `$[`, `((`), and in an unquoted heredoc's body at its first `$(`, `${`, backtick or
  backslash. A block anywhere else, or one the reading cannot follow, is shown whole, line for line. Then a structural
  check (item 121): the masked command must split into exactly the command's own shell words (as many, each the same or
  with only a key's part masked), and a command that already holds the mask's `•` cannot be told from a masked one; when
  either fails the command is shown as it is, and the card says it may hold a key. Such a command never leaves the Mac:
  the phone gets it marked `keyed`, with no command and no folder, offers only No, and says only the Mac can allow it; a
  notification says only that a command may hold a key; Home offers no Approve beside it. Characters that do not show,
  or that reorder what does (direction embeddings, overrides and isolates, zero-width spaces and joiners, the byte order
  mark, the soft hyphen, tag characters, control characters but a tab and a line break: secrets.json `hidden`), are each
  replaced by a visible mark such as `⟨U+202E⟩` in the command form and its twin, and in every text of an ask (its title,
  folder, plan, question and choices) on the card, the phone, Home, Needs you and a notification (`revealHidden`), so a
  command reads in the order it runs (item 121). The card and the phone (`hidden`) say the command holds hidden
  characters, a masked value stops at one, and Home offers no Approve beside such a command. The desktop's card draws the
  message of a reply apart from the command (item 380b), exactly as it would be sent: a key in it is shown, not masked, and
  the card says that the message may hold a key or a password. A token-shaped word is
  masked only when it is a whole word with a key's shape, so a command's own operand (`rm -rf sk-releases-backup`) is
  shown; since item 121 one that holds a `/` or touches one is part of a path that names a program or a file
  (`./whsec_…/deploy.sh`, `rm -rf ./npm_…`) and is shown too. The shell sends the card the whole command with its line breaks (it used to fold it to one line and cut it at
  160 characters), and the phone gets it unclipped up to 20,000 characters; past that the phone gets the start, marked
  `long`, with Allow once left out of its offers, and the phone says only the Mac can allow it.
  An ask the card marks as needing an app update, or that the person may only pass on to the shop's owner, offers
  nothing; an approval offers at most Allow once and No.
- **The card's plain sentence** (item 309c). An approval the Mac's card rewords (item 309, `chat/cards/plain.ts`) also
  carries `plain`: which sentence the card says (`says`, the dictionaries' `card.plain.<says>`), the one file, count or
  tool's name it holds, and `files`, the names shown under it. The phone says it in its own words (`plainWords` in
  `packages/mobile-ui/src/strings/mac.ts`) in place of the raw title, on the card, the settled row and the sheet. It is
  built from the title and the step's kind alone (`phonePlain`), never the step's own paths, which the relay has never
  carried, so a step naming its files only in its paths says "Change files on this Mac?" on the phone. Each name is masked
  as the title is and must be a part of the title the phone is sent, on the Mac (else no `plain` is sent) and again on the
  phone (`readPlain`, else it is read as none). No `plain` is sent for a command the phone does not get whole (`keyed` or
  `long`), whose title stays its one copy of what runs. With no `plain` (an older Mac, an ask the card does not reword, a
  shape the phone does not know, more than `PLAIN_FILES_MAX` names) the phone draws the raw title as before. Allow once and
  No are unchanged.
- **The relay's state.** The API's public `/v1/health` now says `relay: "on"` or `"off"`. After a socket that never came
  up, the link asks it through the shell (the page may open sockets to the API origin but send it no plain request):
  off is "not available yet" and a try every 15 minutes, as is a socket closed with 4503 or 4429.
- **At most seven phones**, so the relay's eight devices always leave one for the pairing door.
- **Tested** against a fake relay and a bare socket in the desktop's tests, and through the real relay object in
  `apps/api/test/remote-mac.test.ts`, where a scan of every message either side sent or received finds no chat or ask
  words, no phone name and no key.
- **Not observed: the page's socket while the window is hidden or the Mac is locked.** The desktop's tests drive the
  link with a fake socket and the API's with workerd's; neither is the app's WebKit view, and no window was opened for
  this item. WebKit may slow a hidden page's timers, which would stretch the 50-second ping past the relay's patience
  for an idle socket only if Cloudflare closes idle sockets sooner than a slowed timer fires; that is to be checked in
  phase 2 with the window hidden for an hour and the Mac locked, watching the relay's `lastHostSeen`. If it does not
  hold, `link.ts` moves into the Rust shell as planned.

**What building 78c added** (`apps/web/src/app/mac/`, the phone's side, built so it does nothing while the relay is off):

- **The pieces.** `relay.ts` (the phone's relay socket: `hello`, `ready`, the close codes read as reasons, a `ping`
  every 30 seconds), `vault.ts` (what the phone keeps, `docs/web-app.md` "What Your Mac keeps"), `passkeys.ts` (the
  browser's WebAuthn), `pair.ts` (pairing), `session.ts` (a session and its requests), `decision.ts` (the answers the
  passkey signs, and every field they use), `remote.ts` (the tab's state: `MacRemote`), `live.ts` and `setup.ts` (the
  relay on this page's own origin), `practice.ts` (practice mode's pretend Mac), `scan.ts` (the camera) and
  `MacTab.tsx`. The tab is in the nav whether or not the person signed in, and says "not available yet" while
  `/v1/health` says `relay: "off"`, or when the page is not on the API's own origin (the passkey and the relay are tied
  to that exact host).
- **Pairing.** A code's door is written to the vault as spent before the relay is dialled, so the code is one try on the
  phone across reloads, tabs and Forget; nothing ever starts again on its own. A link for another Manut AI address is
  refused before anything is spent. The digits show, 44 pixels high, only once the Mac's proof checked out; nothing is
  sent on the pairing channel until the grant. The Mac's passkey request must name this page's host and the grant's
  device id. The passkey is made from the person's tap on "Make a passkey" (Safari opens a passkey prompt only from a
  tap), may be pressed again after the prompt was closed while the Mac waits, and the phone is kept only after the Mac's
  `paired`. Every failure says what to do next, which is always to start again on the Mac.
- **A link opened outside the installed app** pairs nothing: the page takes it out of the address at once and offers
  Copy link, to paste inside the app on the Home Screen. Inside the installed app the field is filled and waits for Pair.
- **Scanning** uses the browser's own `BarcodeDetector` (Chrome on Android), and the camera only after Scan is pressed.
  Safari on an iPhone has no reader, so there it is paste only, and no reader of our own is shipped yet
  (docs/decisions.md). On an iPhone the quickest road is Copy link on the Mac and paste, which Universal Clipboard carries
  when both are signed in to the same Apple Account.
- **The six requests.** `list` on connecting, every 20 seconds while the list is shown, and on going back to it; `open`;
  `catchup` after a reconnect and after an event that skips a number; `allow` in its two steps; `reply` for No (never
  signed) and for an answer; `stop`. A challenge is checked against the screen (chat, ask, revision, choice) before any
  prompt, and the passkey signs what the phone computed from its own screen. Allow once tries the prompt at once and,
  when the browser refuses one that did not come from a tap, offers Confirm while the challenge lasts.
- **Answers to questions** go through the same signed path as Allow once (`#decide`), following the security review of
  26 Nov 2026 (item 115): the Mac's challenge is checked against the package's `answerOption` of the exact answer (an
  interview's questions in the order the ask lists them) before any prompt, and step two repeats the request with the
  passkey's answer as `passkey` (`decision.ts`). The phone sends exactly the questions its screen shows. Through the
  real relay, `remote-phone.test.ts` has the Mac take a correct answer and refuse one with no challenge, a replayed
  challenge, and a signature over other words than the ones sent.
- **The greyed view.** When the session drops, what was shown stays greyed with when the Mac last confirmed it, offers
  no answer, and is cleared from memory 15 minutes after that time (checked again when the app comes back into view,
  since a phone that slept ran no timer). The phone dials again after one second, doubling to a minute. A phone the Mac
  revoked, or the relay no longer knows, says "Your Mac doesn't know this phone" and dials once a minute, since the relay
  also forgets a Mac unseen for 30 days and the Mac registers its phones again when it returns.
- **Links in replies** are plain text, never something to tap, and the chat says so.
- **The content policy** is unchanged: `connect-src 'self'` covers a `wss:` socket to the page's own host in CSP Level 3.
- **Tested** in `apps/web/test` (`macPair`, `macSession`, `macRemote`, `MacTab`) against a relay socket whose Mac the test
  plays from the package's Mac side, and a hand-answered Mac; through the real relay object in
  `apps/api/test/remote-phone.test.ts`, where the web app's own code pairs with the desktop's `RemoteMac`, registers its
  passkey (the desktop's stand-in authenticator), does all six requests, drops, catches up, and hears Unpair, and no
  frame holds a chat's or an ask's words, the phone's name, K or the code's secret; in the web app's phone tests
  (`e2e/states.ts`, every Your Mac state on four phones, light and dark, three text sizes); and the IndexedDB vault in each
  real engine (`e2e/mac-vault.spec.ts`).

**What building 78d added** ("Your Mac needs you", 27 Nov 2026; built so it does nothing while the relay is off or its
push key is unset; the owner chose to turn it on in dev only):

- **The phone** (`apps/web/src/app/mac/notify.ts`, `remote.ts`, `MacTab.tsx`, `src/app/sw.ts`, `swPush.ts`). Once
  paired, the Your Mac tab's list offers a switch, "Tell me when my Mac needs me", with one line saying what it does: the
  notification says "Your Mac needs you" and nothing more, and the relay keeps this phone's push address. It is offered
  only while the API's public health answer carries the push key (`webPush`, given only while the relay is on and both
  halves of the key are set) and the browser has the Push API; Safari's own tab on an iPhone has not, so there one line
  says to open Manut AI from the Home Screen. The tap asks for notification permission before anything awaits (Safari
  asks only from a tap) and subscribes with that key (`userVisibleOnly`). The subscription's endpoint, its push address,
  goes to the Mac inside the encrypted channel as the seventh request, `notify`, never to the API in the clear; an
  address on any push service but Apple's, Google's or Mozilla's (Edge's, for one) is ended at once and the phone says
  to use Safari or Chrome. At every session the phone tells the Mac its address as it is now, or none, so a Mac that
  missed a change, or a browser that renewed its subscription, catches up. Turning it off, and Forget this Mac, end the
  subscription. The service worker shows, for every push, the same title and nothing else (no body, no data, nothing the
  push carried, which is nothing), tagged so a newer one replaces the older, and opening it brings the app forward on
  the Your Mac tab.
- **The Mac** (`apps/desktop/src/remote/push.ts`, `serve.ts`, `host.ts`, `link.ts`, `roads.ts`). `notify` keeps the
  phone's address, by device id, in this computer's local storage (`manut.remote.push`, as the switch is kept; not the
  keychain: the address is no secret, since a push to it needs the relay's signed key) and hands it to the relay as
  `webpush`, now and again at every `ready`. It takes only the same three push services, by the package's
  `pushAddressOk`. When the store changes and an ask opened that was not open before, and no paired phone has a session
  open by either road, the Mac sends the relay `push` naming every paired phone with an address, at most once for that
  ask and never twice within two minutes (`PUSH_GAP_MS`); an ask that opens inside the gap is not pushed for later, since
  the notification from before still stands; asks open when the switch turns on are never pushed for. Unpair forgets
  the address, and the relay's `revoke` deletes it there. Settings, Sharing and access says under a phone that it gets a
  notification when this Mac needs the person.
- **The relay** (`apps/api/src/web-push.ts`, `relay-object.ts`). `webpush` is taken only from the Mac's authenticated
  socket and only for a device that Mac registered (a phone's text closes it with 4400; another Mac's device id is
  ignored), and only an https address on `web.push.apple.com`, `fcm.googleapis.com` or
  `updates.push.services.mozilla.com` (anything else answers `push_address` and keeps nothing). Only the address is
  stored, beside the device's token hash. `push` sends each named device with an address an empty POST: no payload, so
  no encryption; `TTL` an hour, `Urgency: high`, `Topic: manut-mac`, and a VAPID header (RFC 8292) whose ES256 JWT is
  signed with WebCrypto by `WEB_PUSH_PRIVATE_KEY`, with `WEB_PUSH_PUBLIC_KEY` as `k` and `PUBLIC_API_ORIGIN` as `sub`
  (the signed token is kept in memory and reused for up to 11 hours; Apple asks for a new one no more than hourly). At
  most 30 `push` messages a clock hour per Mac (`push_limit` past that). A 404 or 410 forgets the address and tells the
  Mac. Nothing happens while `RELAY_ENABLED` is off: every socket is closed with 4503 as before.
- **Tested.** In workerd (`apps/api/test/relay-push.test.ts`): `webpush` kept, removed and revoked; refused from a
  phone and for another Mac's device; unknown push hosts refused; `push` sending one request each, with no body and a
  VAPID header the test verifies with its own throwaway key; 404 and 410 forgetting the address; the hourly limit; no
  key and the relay off sending nothing; the health answer's key. Through the real relay (`remote-phone.test.ts`): the
  web app's own code turns notifications on with the desktop's `RemoteMac`, the address crosses only sealed from the
  phone (the one message that carries it readable is the Mac's own `webpush`), and once the phone leaves a new ask makes
  the Mac send `push` naming it. The desktop's `push.test.ts`, `serve.test.ts` and `link.test.ts`, and the web app's
  `macNotify.test.ts`, `MacTab.test.tsx` and `appWorker.test.ts` (the notification's words, the strings table's own).
- **Making the push key** (the lead, for dev only). One command makes a P-256 pair, prints the public half (the same
  value the health answer then offers) and pipes both halves as JSON straight into `wrangler secret bulk`, which prints
  only the secrets' names, so the private half is never shown or written to a file:

  ```sh
  node -e 'const {generateKeyPairSync}=require("node:crypto");const {privateKey}=generateKeyPairSync("ec",{namedCurve:"prime256v1"});const j=privateKey.export({format:"jwk"});const pub=Buffer.concat([Buffer.from([4]),Buffer.from(j.x,"base64url"),Buffer.from(j.y,"base64url")]).toString("base64url");console.error("WEB_PUSH_PUBLIC_KEY="+pub);process.stdout.write(JSON.stringify({WEB_PUSH_PRIVATE_KEY:j.d,WEB_PUSH_PUBLIC_KEY:pub}))' | pnpm --filter @manut/api exec wrangler secret bulk --env dev
  ```

  Changing the key later makes every phone's subscription useless (the push service refuses a token signed by another
  key); each phone turns the switch off and on again.
- **Not observed.** No real push service has been sent to, and no real phone has shown the notification: the key pair
  is made by the lead and the relay is turned on in dev by the lead. Apple's page asks a server behind a firewall to
  allow `*.push.apple.com`; only `web.push.apple.com` is taken, the host Safari's subscriptions are on, and an Apple
  subscription on another host would be refused as `push_address`.

**What building 241 added** (push to the iPhone app through APNs, 3 Dec 2026, for the store app of item 240; built so
it sends nothing until the owner puts in an APNs key and turns `APNS_ENABLED` on; every call is in
`docs/decisions/241-iphone-push.md`):

- **The phone** (`packages/machine-client/src/notify.ts`, `remote.ts`, `live.ts`). The app's own notifications are a
  seam, `NativePush` (`current`, `register`, `unregister`), which item 240's Swift part fills and passes to
  `liveBackend` as `nativePush`. Where it is given, the same switch, "Tell me when my Mac needs me", uses it in place
  of the browser's push, offered while the health answer's `apns` is `"on"`. The tap asks iOS's permission before
  anything awaits and registers with Apple; the device token and the environment the build was signed for (`sandbox`
  or `production`) go to the Mac inside the channel, as `notify` with `apns`, never to the API. A token the relay would
  not take, one the Mac refuses (`push_token`), and one a Mac from before 241 cannot keep (it answers `malformed`, and
  the phone says to update the Mac) are unregistered at once. At every session the phone tells the Mac its token as it
  is now. Turning it off, and Forget this Mac, unregister, and the Mac hears `endpoint: null`, which takes either kind
  away.
- **The Mac** (`apps/desktop/src/remote/push.ts`, `serve.ts`, `host.ts`, `link.ts`, `roads.ts`). `notify` with `apns`
  keeps the token and its environment in the same store as addresses (`manut.remote.push`), one target a device, by the
  package's `apnsTargetOk`, and hands it to the relay as `pushToken`, now and at every `ready`; a device that changes
  kind has the other kind cleared at the relay. The relay's `pushToken` with no token forgets it. Unpair forgets it,
  and the relay's `revoke` deletes it there.
- **The relay** (`apps/api/src/apns.ts`, `apns-token-object.ts`, `relay-object.ts`). `pushToken` is taken only from the
  Mac's socket and only for a device that Mac registered, only as lower-case hex of 32 to 255 bytes with `sandbox` or
  `production` (anything else answers `push_token` and keeps nothing), and is stored beside the device's token hash
  whatever the switch says. `push` now also sends each named device with a token, in the same call as Web Push and
  counted once against the same 30 an hour, an alert to its own environment's host: `POST /3/device/<token>` with
  `apns-push-type: alert`, `apns-topic` the app's bundle id, priority 10, `apns-expiration` an hour on,
  `apns-collapse-id: manut-mac`, and the body `{"aps":{"alert":{"title":"Your Mac needs you"},"sound":"default"}}`
  and nothing more. Its `authorization` is a provider token (ES256 signed with WebCrypto; `kid` the key id, `iss` the
  Team ID, `iat`) that one Durable Object a key, `ApnsTokenObject`, signs and hands to every relay until it is 40
  minutes old, so Apple never sees it change more often than every 20 minutes or used past its hour; it keeps the
  token, its time, the ids and the key's public half, never the key. A 410 forgets the token if it is still the
  device's and tells the Mac `pushToken` with `token: null`; any other answer keeps it. The public health answer says
  `apns: "on"` while the relay is on, every APNs setting is set and the key is a P-256 one. `liveActivityRequest`
  shapes a Live Activity's update or end (status words and counts only) for item 242; nothing sends one yet.
- **Tested.** In workerd (`apps/api/test/relay-apns.test.ts`, 19 tests, Apple a stand-in on the global fetch):
  `pushToken` kept, replaced, removed, refused and revoked; alerts with their headers, body and expiry to each token's
  own host, beside Web Push in one `push`; the bearer verified with the test's own key; a 410 forgetting the token and
  telling the Mac, but not a token the Mac changed meanwhile; 400, 403 and 500 keeping it; the switch off or any setting
  missing sending and counting nothing; the provider token reused until 40 minutes and signed again after, signed again
  for a new key under the same id, one for three relays at once, and nothing but the token kept. Through the real relay
  (`remote-phone.test.ts`), with a stand-in for the Swift side: the token crosses sealed from the phone, the only message
  that carries it readable is the Mac's own `pushToken`, the relay keeps it, and with the switch on a new ask reaches
  the stand-in Apple as the alert alone. The phone's `macNotify.test.ts`, the Mac's `push.test.ts`, `serve.test.ts`,
  `link.test.ts` and `roads.test.ts`, and the channel package's `push.test.ts`. Mutation checks: 12 on the relay (the
  token's renewal and the 410 path among them) and 8 on the phone, every one caught.
- **Not observed.** Nothing has been sent to Apple. A Worker on this Mac speaks HTTP/1.1 alone and Apple takes HTTP/2
  alone, while Cloudflare's edge speaks HTTP/2 to Apple (GoSpark's spike B0, in the decisions file). The first real
  alert needs the owner's key, `APNS_ENABLED` in dev, the deployed dev Worker and item 240's app on an iPhone.

**The Live Activity** (what building 242 added, 3 Dec 2026, on the owner's decision of that day: kept live by push,
status words and counts only, iPhone first; every call is in `docs/decisions/242-live-activity.md`). It sends nothing
until the same switch as 241's, `APNS_ENABLED`, is on.

- **What it shows.** On the Lock Screen and in the Dynamic Island: "Needs you" while any chat waits on the person,
  else "Buddy working", else "Done", with how many chats need the person and how many work, in the app's four
  languages. Compact: the status's symbol and one count; minimal: the symbol; expanded: the word, the count and both
  counts. Nothing else exists to show: the activity's attributes are empty, its content is a status and two whole counts
  from 0 to 999, and its alert names no count. Each push the activity takes says when iOS marks it out of date: 15
  minutes after the relay made that push, or the end of the activity's eight hours if that is sooner. A count that
  sends nothing, or whose push does not arrive, moves that time no further. Out of date, an activity whose work goes on
  keeps its word, drops the counts and says "Not up to date"; one that is done keeps showing "Done".
- **The tokens' road.** The app's push plugin (`apps/phone/src-tauri/push`) registers with Apple from the switch's tap
  and follows ActivityKit's push-to-start token (iOS 17.2 and later) and the running activity's update token; the page
  (`src/nativePush.ts`) hands all three to the Mac inside the encrypted channel, in `notify`'s `apns` beside the device
  token, and again whenever one changes while a session is open; the Mac hands them to the relay with `pushToken`
  (`start`, `activity`), where they are kept beside the device. None ever reaches the API in the clear from the phone.
  Only the token of the activity the app follows now is handed on, and none from the moment it follows a new one until
  that one's token comes. Turning the switch off unregisters and ends the activity at once.
- **What the Mac tells the relay** (`apps/desktop/src/remote/live.ts`). Two counts, from the states the phone's list
  shows, as `activity`, only while a phone it paired gave it activity tokens: within 15 seconds of a change, every 10
  minutes while work goes on, once when it is done, and at once when a phone hands it a new activity token (kept until
  a send goes, so a token that came while the relay was away is not lost). The relay takes 240 an hour, counting only
  those that ask for a push (`activity_limit` past them: nothing is sent, and only what needs no push is kept), and
  stores no count.
  Counts it refused, or whose push did not go out (`activity_failed`), count as not sent: the Mac holds its counts back
  five minutes and then sends those of then, so an end that did not reach the phone goes again.
- **When the relay starts, updates and ends it** (`apps/api/src/live-activity.ts`, one `liveactivity` push to
  `<bundle id>.push-type.liveactivity` per device per count). Work beginning sends one `start` to the push-to-start
  token, with the alert Apple requires ("Buddy needs you" or "Buddy is working", looked up in the app's strings) and
  `input-push-token`, showing the Mac's latest counts, which may have come while it waited for its provider token;
  until that activity's own token comes back through the Mac, no second start goes. Each later
  count is an `update`, its stale date 15 minutes on; work ending is an `end`, leaving "Done" on the Lock Screen for 20
  minutes. Every push's stale date stays inside Apple's eight hours, an end's too, after which the relay is done with
  the token; the 20 minutes an ended activity stays on the Lock Screen may run past them. Unpairing the phone ends it at
  once. A token ended, past eight hours or refused by APNs as gone is never used again, even when the Mac hands it back
  at its next `ready`. A start or an end APNs did not take, or that had no provider token, is taken back: the start no
  longer holds the next one back (nor does a start whose token was gone), and the end gives its token back for the
  Mac's next counts, to the same registration only, and only while no other activity came meanwhile, even one ended
  since, or a successor start was sent without a confirmed 410. A push's answer is settled only while the phone is still
  the registration it was decided for, its device token in the same environment: a 410 from an environment it left
  spends nothing it has now. A start or an update decided for a phone unpaired, switched
  off or registered anew while the relay waited for
  its provider token is not sent, nor an update to an activity the app has since replaced. Nor is a start once an
  activity token came meanwhile (an earlier start whose answer was lost went after all, or a failed end gave its token
  back), once a later count said the work is done, even one that also ended an activity, was past the hourly allowance
  or came while the Mac had handed the phone no token (unless one after it says work goes on), or once the app's
  push-to-start token was replaced; such a start no longer holds the next one back. A start that went before the work
  ended keeps its hold, and the counts the Mac sends when its token comes end it. An end always goes, at once off the
  Lock Screen when the phone was unpaired meanwhile. An activity token the app takes away (it follows a newer activity
  whose token is still to come, or its activity ended or was dismissed) is kept but held from then, whether or not the
  app has a push-to-start token just then: no update goes to it and no other activity starts until a token comes or
  eight hours from then, so no second activity starts beside a newer one while that one can still run, a dismissed one
  does not come back, and a failed end of an older activity is not given back over it. A newer token is counted from
  when it comes, not from the old one's start; settling a start never ends the hold. A new registration (another
  device token or environment: the app installed again, or another build) keeps none of the old one's starts or holds,
  since deleting the app ended its activities, only the tokens the relay is done with and the running activity's token
  if the app hands it again. On iOS 17.0 and 17.1, where no
  push can start one, the app starts its own while it is open with the switch on, and the relay keeps it from then on.
- **Known limit.** An activity the relay started gives its own token to the app in the background, and the app can pass
  it on only when it is next opened and unlocks its paired Macs with Face ID. Until then the relay cannot update that
  activity, and it goes out of date after 15 minutes. Unpairing ends only an activity whose token the relay has, and
  only if that end goes: one it never had a token for stays until it goes out of date and iOS ends it at eight hours.
  The relay writes what a push settles before sending it, so a push cut off by the relay's object stopping in between
  (a deploy) stands as if it had gone: a lost start holds the next one back for up to eight hours. A start is told
  apart from a later one by the second it was decided in, so two decided in one second could both go: that needs an
  activity token, a count saying the work is done and one saying it goes on, all while the first start waits for its
  provider token (normally milliseconds) and within that second, which the Mac's sends at once on any phone's new
  tokens make possible though not likely. The app ends all but the activity it follows.
- **Tested.** In workerd (`apps/api/test/relay-apns.test.ts`): the request's headers, topic, priority and expiry, every
  push body held to an allow-list of keys and words (a word inside an array refused too), the start, the updates, the
  end with its dismissal date, the eight-hour stale date of every push and the expiry, one start at a time, spent tokens
  refused, unpairing, 410, the hourly limit on a clock the test holds and the next hour's allowance, only counts that
  ask for a push charged and only what needs no push kept past the allowance, a start showing the latest counts and an
  end its own, a new registration keeping none of the old one's holds, a start or an end that did not go taken back
  and the Mac told, given back to the same registration only and not after a newer activity came, even one taken away
  since, but after a push-to-start token APNs said was gone, an answer from an environment the phone left settling
  nothing, an alert's 410 likewise, and
  nothing sent for a phone unpaired or registered anew while the provider token came but every end, and no second
  start while a newer activity's token is still to come, near the old activity's eight hours included, nor after a
  start's late failure, nor when the app hands no push-to-start token, nor once a lost start's token came, nor after
  the work's end (one that also ended an activity, past the allowance, or while the phone had handed no token,
  included), a replaced push-to-start token or an end given back; through the real relay (`remote-phone.test.ts`)
  the tokens' road from a stand-in Swift side to the stand-in Apple. The Mac's `live.test.ts`, `push.test.ts`,
  `link.test.ts`, `serve.test.ts`; the client's `macNotify.test.ts`; the app's `nativePush.test.ts` and
  `liveWords.test.ts`; PushCore's `swift test`, which also holds which tokens the app hands on. Mutation checks: 79,
  each caught (73 on the relay and its body check, 3 on the Mac, 2 on the client, 1 on the app's token rules).
  On the iPhone 18 Pro Simulator the app and its extension build and launch, and the tour shows the activity compact
  and expanded in the Dynamic Island.
- **Only a real iPhone shows** the registration, the tokens, any push reaching the activity, the Lock Screen, and an
  activity started by push; a Simulator can receive no ActivityKit push.

**What only a real phone shows, and what the owner should try** (with the dev relay on, which is the owner's call):

1. On the iPhone, open `https://dev.manut.xyz/app/` in Safari, Share, Add to Home Screen, and open Manut AI from the Home
   Screen. Go to Your Mac: it should offer the paste field and say the browser cannot scan.
2. On the Mac, Settings, Sharing and access: turn on reaching the Mac from a phone, accept the consent sheet, press Pair a
   phone, then Copy link. Paste on the iPhone (Universal Clipboard) and press Pair.
3. The iPhone shows four digits. Type them on the Mac. The iPhone says "Your Mac took the code": press Make a passkey and
   answer Face ID. The Mac should list "iPhone, Safari", and the iPhone the Mac's chats.
4. Start a chat on the Mac that asks for an approval. On the iPhone open it: the command must read exactly as the Mac's
   card. Press Allow once: Face ID should open at once, or the card should offer Confirm, whose tap opens it. The Mac's
   card should settle as allowed by the phone.
5. Try No, an answer to a question, and Stop on a running turn.
6. Lock the iPhone for a minute and open the app again: the view should catch up. Turn on Airplane Mode: the view greys
   and says when it was last current. Leave it over 15 minutes: it clears.
7. Scan the Mac's code with the iPhone's Camera app: Safari opens and says to pair from the Home Screen app, with Copy
   link. Then try the same code again in the installed app: it should be refused as used if it was started there before.
8. Unpair the phone on the Mac: the iPhone says the Mac no longer knows it. Press Forget this Mac. In Settings,
   Passwords, the passkey for `dev.manut.xyz` is still there until deleted.
9. On an Android phone with Chrome: install from the menu, press Scan, allow the camera, and pair from the QR code.
10. Notifications (78d, once the lead has made the push key and turned the dev relay on): on the iPhone, in the app
    opened from the Home Screen, Your Mac, turn on "Tell me when my Mac needs me" and allow notifications. The Mac's
    Settings, Sharing and access says the phone gets a notification. Close the app on the iPhone (swipe it away), start
    a chat on the Mac that asks for an approval: within a few seconds the iPhone shows "Your Mac needs you" and nothing
    more. Tap it: the app opens on Your Mac. Open a second ask within two minutes: no second notification. Turn the
    switch off: no more notifications. In Safari's own tab the switch is not offered, and a line says to use the Home
    Screen app.

Only a real phone shows: Face ID and the passcode prompt, and whether Safari opens it straight after the Mac's challenge
or needs Confirm; the camera and Chrome's QR reading; the installed app's own storage partition on iOS (that a pairing
there survives Safari's clearing of website data, and that Safari's own tab keeps nothing for it); Universal Clipboard;
how the relay socket behaves while the phone is locked or the app is in the background; that an iCloud Keychain passkey's
public key comes in the COSE form the Mac requires; and that Safari takes a `wss:` socket under `connect-src 'self'`.

**Lifted from GoSpark:** `docs/relay-protocol-v1.md` and `docs/security/remote-relay-threat-model.md` (this
repository's relay code cites both; copied into `docs/` by 78b, each with a note on where this app differs); `GoGoCode/Remote/RemoteEventJournal.swift`
(the last 500 events or 1 MB a chat, so a phone catches up or gets the whole chat again); `docs/remote.md`'s rules (the
view clears 15 minutes after the Mac last confirmed it, and links in replies never open directly); and
`docs/plans/worker-apns-spike-probe.ts` for the signed token Web Push needs. GoSpark's TLS with a shared key cannot be
lifted, because no browser has it; its own fallback is the design above. Its command ledger can wait: approval-core
already refuses a repeated decision as `already_decided`.

## The second road: Tailscale (decided 25 Nov 2026)

The owner asked for both roads, "the same as Orca": the relay, and Tailscale for a person who has it. A read of Orca
at `stablyai/orca` commit `bc471d51` came first. Orca's Tailscale road is its local-network road pointed at a tailnet
address: one unencrypted `ws://` listener that every pairing offer moves from 127.0.0.1 to every network, with the
tailnet's address listed first, and no Tailscale command ever run. That works for Orca because its phone is a native
app that allows unencrypted traffic. It cannot be copied here: the phone is a page served over HTTPS, and a browser
refuses an unencrypted socket from a secure page. It also breaks two rules of this design, which stay: no port opened
on every network, and no ask answered from a phone without a challenge for that one ask.

So the same channel is carried over Tailscale's own HTTPS name instead.

**On the Mac.** The page cannot listen, so this road is the first listener in the Rust shell, a new `remote_door.rs`:

- It binds to 127.0.0.1 only. Tailscale reaches it through `tailscale serve --bg --https=<port>
  http://127.0.0.1:<port>`, which gives the Mac a real certificate under its `ts.net` name and ends TLS there.
- The port is never 443, 8443 or 10000. Those are the only ports Tailscale's Funnel can make public, and serve and
  Funnel share one setting a port, so on any other port this road cannot become public by a slip.
- It runs only while the main switch and this road's own switch are both on. Turning either off removes the serve
  entry and closes the listener.
- It speaks the phone's side of the relay's protocol (the hello, the token hash and the limits of `relay-object.ts`)
  and hands the frames to the page over a Tauri channel, so `link.ts` gets a second door and the keys stay in the
  page. The desktop's content policy does not change. It needs one new crate, `tokio-tungstenite`, with no TLS.
- Every connection arrives from 127.0.0.1, so its limits count all connections together, never by address.

**On the phone.** The same hosted `/app/` page, never a page the Mac serves: one origin, one installed app, one
pairing and one passkey, checked the same way on both roads. A page the Mac served would be a second origin (a second
Home Screen app, a second passkey) and code the Mac ships. The phone page's policy (`APP_POLICY` in
`apps/api/src/app-policy.ts`) gains `wss://*.ts.net:<port>` and nothing wider.

**Which road.** The QR code carries the Mac's tailnet name beside the relay's door, and the one-use pairing door opens
on either. The Mac sends its current name again inside the encrypted channel at each session. A phone tries the
tailnet first and starts the relay if the tailnet has not answered in 1.5 seconds; the first road to finish the
handshake proved with K wins, and a phone has one session across both roads. With the relay switched off, a phone on
the tailnet still pairs and works, so this road needs no server of ours.

**What Settings says**, from a read-only `tailscale.rs` that only ever runs `tailscale status --json --peers=false`:

- "Tailscale isn't installed."
- "Open Tailscale and sign in."
- "An admin of your tailnet turns on MagicDNS and HTTPS Certificates (the DNS page of Tailscale's admin console). This
  publishes this Mac's name in public certificate logs, for good."
- "Ready: mac.tail1234.ts.net", with a switch that starts off and opens its own consent sheet.

Manut never runs `serve` before HTTPS is on for the tailnet, because `serve` would send the person to a page that
turns it on.

**Built: the read (78f's first part, 26 Nov 2026).** `apps/desktop/src-tauri/src/tailscale.rs`, the command
`tailscale_state`, and `apps/desktop/src/remote/tailscale.ts`, which reads it and holds the four lines above in all four
dictionaries (`tailscale.*`). Nothing shows them yet: the Sharing and access page is 78b's.

- It runs exactly `tailscale status --json --peers=false` (the flag is in the CLI's own help on 1.104.7, so the answer
  holds no other device), with no shell, at most 5 seconds and 1 MiB read. The CLI is looked for in PATH's absolute
  folders, then `/usr/local/bin/tailscale`, `/opt/homebrew/bin/tailscale` and
  `/Applications/Tailscale.app/Contents/MacOS/Tailscale`. On this Mac the first of those is Tailscale's own two-line
  script that runs the app's binary with the same arguments.
- Ready needs all of: `BackendState` exactly `Running`; `CurrentTailnet.MagicDNSEnabled` true (read by name on
  1.104.7's answer: a name that does not resolve on a phone is no use, whatever its certificate); `MagicDNSSuffix` under
  `ts.net`; `Self.DNSName`, its trailing dot dropped and lowercased, plain DNS labels (letters, digits, hyphens, none
  starting or ending with a hyphen, at most 253 bytes) under that suffix; and that name among `CertDomains`.
- A CLI that is missing is "isn't installed". One that fails, exits non-zero, does not answer in time, answers more than
  the cap or answers what is not read, and any state but `Running`, is "Open Tailscale and sign in". A running answer
  that fails any other check is the HTTPS line. Nothing is ever ready by default.
- Only the state and, when ready, the name leave the shell: the parser reads only the five fields above, so addresses,
  the user, keys and peers never become values. The page checks the name again by the same rule.
- Tested with a stand-in CLI whose call log holds only `status --json --peers=false`; on this Mac, with Tailscale
  stopped, the real read says `signed_out`.

**Built: the door, in the shell (78f's second part, slice 78f-2a, 27 Nov 2026).** `src-tauri/src/remote_door.rs` and
`src-tauri/src/tailscale_serve.rs`, with the commands `tailscale_door_on`, `tailscale_door_off`, `door_devices`,
`door_status`, `door_send` (gone since item 206h) and `door_close`. Nothing on the page calls them yet (78f-2b), so the
road cannot be turned on from the app.

- The door listens on 127.0.0.1 only, on one fixed port, 47100 (`DOOR_PORT`), so the phone page's policy can name it and
  nothing wider; never 443, 8443 or 10000. It is the relay object made small: this Mac's own route
  `/relay/v1/hosts/<hostID>/phone`, only from the phone page's own origin (any other `Origin`, or none, is refused before a
  hello is read), a `hello` whose token's SHA-256 the page registered, compared in constant time, within 3 seconds of the
  upgrade, then binary frames of at most 65,532 bytes, the `ping` keepalive, and the relay's close codes (4400, 4401, 4403, 4404, 4409,
  4413, 4429). A newer socket of a device replaces the older one, and the page hears the old stream close first. At most 8
  sockets that have not sent a valid hello and 8 phones, counted together since all arrive from 127.0.0.1. A full waiting
  pool closes its oldest socket to admit the new one; a valid hello leaves that pool immediately. A phone silent for three
  minutes is closed. It reads no frame and holds no key.
- It is built on `tungstenite`, the core of the `tokio-tungstenite` crate the owner allowed on 27 Nov, without its async
  layer or any TLS: the shell's other door (`computer/hub.rs`) is plain threads, and this brings three packages into the
  build (`tungstenite`, `data-encoding`, `sha1`) where the async crate would bring more.
- `tailscale_serve.rs` is the only place the app changes Tailscale's settings. It reads `serve status --json` for the
  door's port alone (free, exactly the door, or someone else's), runs `serve --bg --yes --https=47100
  http://127.0.0.1:47100` only when the port is free and Tailscale reads ready, and `serve --yes --https=47100 off` only
  when the port is the door's; each change is read back. It never runs `serve reset`: this Mac already serves something of
  the person's own on 443, which a reset would remove. Turning the road on, including resuming it at launch, removes a
  stale entry first, binds the door to its port, and only then serves it. If another program holds the port, binding fails
  and nothing is served. Turning it off removes the serve entry, then closes every phone.
- Normal quits, including the window closing when set to quit, take the entry away once while the listener still holds
  the port. Quit waits at most two seconds for cleanup, with each of the three CLI calls capped at 500 milliseconds.
  A hung CLI, a failed cleanup, a crash or a forced termination can still leave the background entry pointing at an
  unheld port. A local program can then take the port and collect a phone's door token, though it still cannot read the
  channel without K. The next launch that resumes this road removes that stale entry before binding and serving again;
  a cleanup that cannot be confirmed prevents the road from starting.
- Tested: the door on loopback sockets with a WebSocket client (the route, the origin, each refusal, frames both
  ways, replacing, revoking, a paused and an off Mac, the limits), the serve control with a stand-in CLI that keeps a
  setting, beside a stand-in for the person's own entry on 443, which is never touched. Item 142 adds stale cleanup and
  bind-before-serve, a port held by another program, once-only and bounded exit with a hanging CLI, eight idle sockets
  followed by a valid phone, the three-second deadline, partial frames and immediate removal of valid hellos from the pool.
- Not tried, before the road ships: on a real tailnet, that `serve` passes the WebSocket upgrade through on port 47100,
  that `off` removes only that entry (Tailscale's documented way, not in 1.104.7's help), what `serve status --json`
  prints with no serve entry at all (read as free when it is empty or `{}`, else left alone), and how an installed iPhone
  web app and Android Chrome open the socket.

**Built: the page's side (78f-2b, 27 Nov 2026).** `remote/door.ts` (the shell's door seen as a link, frames in base64 over
the Tauri channel), `remote/roads.ts` (the relay's link and the door as one link to the host: devices and the Mac's state to
every road, each road's streams kept apart under the host's numbers, a frame or a close back down its own road, a road taken
away closing only its streams), `turnTailscaleOn` and `turnTailscaleOff` on the host, and Settings, Sharing and access's
"Reach it over Tailscale too": a switch under the main one, off, usable only while the main switch is on and Tailscale reads
ready, with its own consent sheet, kept on this Mac and resumed at launch only for a person who turned it on under that
sheet. Pairing, the server and the sessions are unchanged: they talk to the roads as they talked to the relay's link.

**Built: the phone's road choice (78f-2c, first part, 27 Nov 2026).** The Mac tells each phone, inside the channel at each
session, where its tailnet door is (`{"t":"road","name","port"}`) or that it has none (`"name": null`), and tells every
open session again when the road turns on or off. The phone keeps a name the desktop itself would accept on the door's one
port with its paired Mac (`mac.tailnet`, docs/web-app.md) and from then on dials that door first and the relay after 1.5
seconds, or at once when the tailnet turns it away; the first road to say `ready` carries the session and the other is
closed when it comes; turned away by both, the relay's reason is said. `APP_POLICY` gains `wss://*.ts.net:47100` and
nothing wider; no other page's policy changes. **Built: the pairing code names the tailnet (78f-2d, 27 Nov 2026).** While the Tailscale road is on, each code the Mac
shows is version 2 of `@manut/remote-channel`'s offer, which adds the Mac's tailnet name; the phone dials the pairing door
there first (the relay after 1.5 seconds), and keeps the name with the paired Mac. The Your Mac tab no longer stops at
"not available" when the relay is off: a phone not yet paired is offered the code, and a paired phone that knows its
Mac's tailnet door connects; only a paired phone with no tailnet door has no way to its Mac. So with the relay switched
off, a phone on the tailnet pairs and works, and this road needs no server of ours.

Item 108j adds one field to this same `road` message: `local`, the addresses of the machine's local-network door or `null`,
told only to a paired desktop inside the channel and read only by the desktop app (`docs/multi-machine.md`, part 3, "What 108j
built"). A phone hears the `road` message without it, and no pairing code carries it.

Left: **78f-2c**, the phone: the pairing code and the encrypted channel carry the Mac's tailnet
name, the phone tries the tailnet first and starts the relay after 1.5 seconds, and `APP_POLICY` gains
`wss://*.ts.net:47100` and nothing wider.

**No shortcut for "the tailnet is already private".** Pairing, K and the decision challenge are the same on this road.
A tailnet holds teammates' devices, shared devices and compromised ones; its access rules change; TLS ends in
Tailscale, not in Manut; and a private network says nothing about Face ID for this one ask. The `Tailscale-User-Login`
header is never read as who someone is.

**Checked, and not.** On this Mac's Tailscale 1.104.7 the CLI's own help has `serve --bg`, `--https <port>`,
`serve status --json` and `serve reset`, and `status --json` has `BackendState`, `Self.DNSName` (ending `.ts.net.`),
`CertDomains` and `MagicDNSSuffix`; the help warns that the JSON changes between releases, so the reader accepts only
what it understands and says "not ready" otherwise. Tailscale's pages say Funnel uses only 443, 8443 and 10000, that
serve needs HTTPS turned on, and that `--bg` survives a restart. Not confirmed, and to be tried on a real tailnet
before the door ships: that serve passes a WebSocket upgrade through, that it takes a port other than 443, that an
installed iPhone web app opens the socket, what Android Chrome asks, and how fast a phone with Tailscale off gives up.

## The safety model

- **An approval from the phone is as trustworthy as one on the Mac.** It goes through the same `settleApproval`, on the
  same revision, with the whole words shown, and needs two things only that phone holds: K, and Face ID or the passcode
  at that moment.
- **Stays on the Mac:** the dial, Always allow, Allow this folder, a lane's mode, pairing, Unpair, the switch and the
  roads, the consent sheets, the agents' sign-ins, the credential vault, Settings, and any ask the card marks as needing
  an app update.
- **Each phone's level** (item 108b): Settings, Sharing and access sets each paired phone to Watch (it sees the chats, says
  No and stops a turn), Answer (also Allow once and answers, each with Face ID) or Work (item 108c: also starts lanes and messages coding chats). The Mac reads it from the phone's own
  record for every request, never from what the phone sends, and it applies to the phone's next request.
- **The gate in the core** (item 206, first slice): the desktop's Rust shell decides each request beside the page
  (`src-tauri/src/remote_gate.rs`, asked through `src/remote/coreGate.ts`). It holds the request table compiled in
  (`remote_gate_table.json`, which `gateTable.test.ts` keeps equal to `levels.ts`), learns each phone's level from the
  keychain record each time the shell reads or writes it, and keeps Work's 15 minutes for each channel on its own clock,
  renewed when an act is done, ended with the channel, forgotten when the switch turns off or the page starts its server
  again. A request goes on only when the page and the shell both say yes, and the stricter passkey of the two is asked;
  a shell that cannot answer refuses. What it does not yet stop is a script in the page that never asks it: every act
  is still in the page. Since item 206c the channel's keys are the shell's, and since item 206d the relay's socket and
  the sessions on it are too, and since item 206g the doors' streams, so a paired phone's session on any road survives the
  page reloading while its road's socket stays up and the phones mode stays on (the webhook-only mode and the switch
  turning off end it), and since item 206h pairing makes K in the shell; the acts are still the page's (see "The relay's
  socket in the core", "The doors' streams in the core" and "Pairing in the core").
- **The passkey check in the core** (item 206b, `src-tauri/src/remote_passkey.rs`, asked through `shellChallenges` in
  `src/remote/coreGate.ts`). In the desktop app the shell issues every one-use challenge a phone signs: for Allow, for
  an answer to a question, and for each Work act that asks for Face ID. It checks each answer against the passkey in
  that phone's keychain record, never one the page hands in, and stores a counter that moved on before it says yes,
  reading the stored count again in the same keychain write so two answers carrying one counter cannot both pass (item
  206b-f). The
  bytes signed and the rules are `decision.ts` and `webauthn.ts`, ported step for step: 60 seconds, 28 waiting at once
  and 4 for each phone, and every answer spends its challenge. A shared vector holds both sides to the same bytes. Work's
  15 minutes now begin only after an answer the shell checked for a Work act on that channel; the page's report of an
  act only keeps them going. A phone unpaired or narrowed loses its open challenges in the shell as soon as the shell
  learns the record. The page keeps every check it made before, and an answer the shell accepts still settles its ask
  once, through approval-core. How far this reaches differs (item 206b-f): only Work's 15 minutes are out of the page's
  reach, since the shell begins them itself. An Allow and an answer to a question still settle in the page, which asks
  the shell (`#checkPasskey` in `serve.ts`) and then settles, so a script injected into the page could skip the asking;
  for them the shell's check is defence in depth until the acts move into the shell (206c moved only the channel's keys and records, 206d the relay's socket). The relying party is the API origin the shell kept when the switch turned on (item 206d, `remote_relay::kept_origin`), never one the page names when it builds its server, and the check is refused (`off`) while none is kept; the web
  build keeps the page's own `DecisionChallenges`.
- **The channel in the core** (item 206c, `src-tauri/src/remote_channel.rs`, asked through `shellSessions` in
  `src/remote/coreChannel.ts`). In the desktop app the shell holds each phone's K, learned from its keychain record
  each time the shell reads or writes it, and the page is never handed K again by a read (from item 206c to item 206h a phone paired in the run had its K in the page's vault until it was removed or the page reloaded; since item 206h pairing makes K in the shell and the page never holds one). The shell answers every hello, checks
  every finish and keeps each open channel: the page hands it each frame that arrives and is handed each whole message,
  and hands it each message to send and is handed the frames. The handshake and the records are `session.ts`,
  `keys.ts` and `channel.ts`, ported step for step with the same limits (frames of 65,532 bytes, messages of 4 MiB,
  2^24 records a direction), and `remote_channel_vector.json`, written from the package, holds both sides to the same
  bytes. A session has an id the shell draws, never a road's stream number. The shell keeps at most 32 at once and at
  most 4 for one device, handshakes included (`busy` past either), refuses the finish of a handshake after 10 seconds (`closed`) and drops it from its table when the next hello or finish
  arrives, refuses a hello that names another device than the one the road opened
  its stream for (`unauthenticated`), refuses a hello while the switch is off (read under the table's lock), and ends
  a phone's sessions when the record no longer keeps it or keeps it with another K. The sessions the page holds end with
  the switch, when the page's host stops, and with each new server (item 206e); the shell's own (the relay's and, since
  item 206g, the doors') end with the switch turning off, a new origin, the webhook-only mode's reset and their road
  stopping, and outlive a new server in the phones mode while their socket stays up. The device id travels in clear in every
  hello, so the per-device limit is what keeps someone who saw one from taking every other phone's places. Since item
  206h pairing makes K in the shell, which keeps it in the keychain itself. Since item 206d the relay's sessions are the shell's own (next
  entry), and since item 206g the doors' too: the page's commands refuse their ids (`closed`), and the page's reset at each
  new server ends only the sessions the page holds, which in the desktop app is none. The web build's preview answers with
  the package itself, as before.
- **The relay's socket in the core** (item 206d, `src-tauri/src/remote_relay.rs`, driven through `ShellRelayLink` in
  `src/remote/shellRelay.ts`). In the desktop app the shell holds the Mac's one socket to the relay, not the page:
  - The shell keeps the API origin itself. The switch's turning on hands it the origin once (`remote_switch`), and it
    keeps only the relay's own (`https://manut.xyz` or a subdomain at the default port, or plain http on `localhost` or
    `127.0.0.1` for `wrangler dev`), refusing any other (`invalid`) with the switch left as it was. The socket dials that
    origin at each dial and the passkey check binds to it; a different origin while on ends every session and the socket,
    as turning off and on would, and the switch's turning off forgets it.
  - It signs the relay's challenge with the relay key it already holds, and checks the signature against that key's public
    half before sending it. An unsigned or wrongly signed hello is never sent: the socket is dropped and dialled again
    after the usual wait.
  - A stream the relay opens for a phone the record keeps is answered in the shell, from the hello to every record, through
    `remote_channel.rs`. What the page sees, road by road: of a phone's session on the relay, that it opened (its stream,
    its device and the session's id, which the page's own commands refuse) and each whole message, never a frame, K or a
    session key, since item 206i never a simulator request or its answer, and since item 206j never a simulator's view
    or its frames (see "The simulator acts in the core" and "A simulator's screen in the core"); of
    the pairing door's stream on the relay, nothing since item 206h (see "Pairing in the core"). The doors are the same
    since item 206g (the next entry).
  - The devices the relay lets in, each phone's push address and APNs token and the Mac's presence are kept in the shell
    and said again at every `ready`. Since item 206k the page names every device it holds when it starts the socket
    (`remote_relay_start`'s `devices`, at most 8, each id and token hash in the relay's form, and an empty list in the
    webhook-only mode, which refuses any other), and a socket made then wants them from its first `ready`, so a link made
    anew (a page start after a mode switch) revokes none of the saved phones before the page's own `device` messages reach
    it. A phone the relay lists that the page no longer holds is still revoked there, and one the page revoked before the
    start's answer is revoked again once the shell has it. A page that attaches to the socket already running leaves what
    it wants as it is. The page may ask the relay to carry only the Mac's own messages, each checked for
    its shape (the webhook and push messages in the relay's own, since a message the relay cannot read closes the whole
    socket) and at most 16 KiB; the dial tries up to 8 resolved addresses within its 10 seconds; the webhook-only mode refuses a device, a push and a Live Activity count, and closes
    every stream the relay opens.
  - Main's page beginning to load another lets go of the socket's event channel (`detach_page`), and what arrives meanwhile
    waits, at most 512 events and 8 MiB. Past either, a phone's message is dropped and its stream ended, so the phone
    redials rather than wait for an answer that cannot come, and a stream that ends gives back what waited for its session;
    a relay message is dropped (a webhook delivery is handed
    again after the next `ready` until it is taken; a hook's answer is not, and the card's wait times out). The page that
    starts next attaches and is handed the sessions still open and what waited, so the phone's session goes on with no
    new handshake. The relay's `ready` (its webhook addresses and those it could not read) is never queued: the shell keeps
    the one of the socket that is up, and hands it first to a page that attaches while that socket is ready, and none once
    it dropped. Main's page beginning to load another also ends the open pairing (item 206h), and with it the pairing
    door's stream, since the page that showed its code is gone.
  - Limits: at most 64 streams on the socket (a new one past it is closed at once), a little over 8 MiB (two whole messages in frames) waiting to go to the relay (a
    message past it is refused with `busy` and its stream ends), 1 MiB for any message from the relay, and 8 MiB in the
    socket's own write buffer (past it the socket is dropped). It pings every 50 seconds, gives up on a hello after 15,
    waits from one second doubling to 60 after a drop, the longest after a 4409, and 15 minutes after a 503 or 429 on the
    upgrade (which the shell, unlike a page, can read) or a close with 4503 or 4429.
  - Every command checks that its caller is the main window in its own handler, and so do `remote_switch` and
    `remote_passkey_begin`.
  - The phones' streams and the reload queue are one table shared with the doors (`src-tauri/src/remote_streams.rs`,
    item 206g), so both roads keep the same rules and limits.
- **The doors' streams in the core** (item 206g, `src-tauri/src/remote_door_link.rs`, driven through `DoorLink` in
  `src/remote/door.ts`). In the desktop app the tailnet's door and the local network's door end their streams in the
  shell, as the relay's socket does, through the same table (`remote_streams.rs`):
  - A stream a door opens for a phone (or a paired desktop) the record keeps is answered in the shell, from the hello to
    every record. The hello is admitted only while the switch is on (read under the session table's lock at that moment)
    and while the server now running serves phones; a stream opened while either is false is closed at once. What the page
    sees, road by road, is now the same on all three: of a phone's session, that it opened (its stream, its device and the
    session's id, which the page's own commands refuse) and each whole message, never a frame, K or a session key; of the
    pairing door's stream, nothing since item 206h (see "Pairing in the core"). The page may send whole messages on a
    phone's session only (`door_message`, `local_door_message`, each naming the session's id); since item 206h it can
    send no raw frame (`door_send` and `local_door_send` are gone), and a door's channel carries no `open` or `frame`.
  - The door outlives a reload of the page. Main's page beginning to load another lets go of each door's event channel,
    and what arrives meanwhile waits within the relay's limits (512 events and 8 MiB a door; past either a phone's message
    is dropped and its stream ended). The next page's `tailscale_door_on` for the same host id and origin, or
    `local_door_on` for the same host id and consent version, attaches to the running door instead of making a new one,
    and is handed the sessions still open and what waited; the open pairing, and its stream, ended as the page began to
    load (item 206h). Main's page is counted as it begins to load another (`remote_door_link::page_loading`): an `on` the
    old page sent that finishes after the reload attaches nothing and makes no door, checked inside the streams' lock,
    and a page's channel lets go by itself once the count moves. A reused tailnet door is served again first
    (`serve_on_with` under the door's lock): an entry removed meanwhile is put back, and a port someone else now serves is
    refused, the door and its sessions staying. A turn on that an off overtook binds nothing (the road counts each off).
    A different host
    or origin makes the door anew, which ends every session on the old one. The host puts the door in its roads before it
    opens, so a session handed back with the door's answer has its road at once.
  - The switch going off, or a different origin kept, ends every stream on both doors (`end_sessions`); the doors stay
    listening until the page turns each off, and refuse every hello meanwhile. Turning a door off stops it and ends every
    session it held. A door the page never attaches to again after a reload (its road's choice turned off in another way
    than the switch) keeps listening until the switch goes off, its road is turned off or the app quits. Its sessions stay open meanwhile,
    under the usual close conditions, and what their phones send waits in the bounded reload queue for a page that
    attaches.
  - Records reach the door in the order they were sealed, whichever caller sealed them (an order lock spans the seal and
    the hand-over), and a message the door refuses (its phone left, or it has `OUT_BYTES_MAX` waiting) ends that stream,
    and the page is answered `closed`: `Ok` from `door_message` means the door took every frame, not that the phone read
    it.
  - Every door command checks that its caller is the main window in its own handler, and `tailscale_door_on` and
    `local_door_on` refuse (`off`) while the switch is off, and read it again under the door's lock before binding. A door's limits are its own as before (8 waiting for a hello,
    8 phones, `OUT_BYTES_MAX` waiting for each phone, past which its socket is shut), with at most 64 streams in the table.
- **Pairing in the core** (item 206h, `src-tauri/src/remote_pairing.rs`, driven through `ShellPairing` in
  `src/remote/shellPairing.ts`). In the desktop app the shell pairs a phone, not the page:
  - It makes the code (the offer, version 2 with the tailnet name while the Tailscale road is on), reads every frame of the
    pairing door's stream on every road (the relay, the tailnet's door, the local network's door, through the one stream
    table `remote_streams.rs`), checks the commit, the proof and the four digits the person types, makes the grant (the
    phone's id, its door token and K), asks for the passkey and checks its registration, and writes the phone to the
    keychain with K. `pairing.ts`'s rules are ported step for step and each refusal is tested in Rust: one code at a time,
    two minutes for the code, counted from when the keychain read is back (as the page's countdown is), spent at the
    first commit; the digits taken once, in the code step only, compared without
    an early exit; two minutes for the passkey from the digits on, checked at its last frame as well as by the clock; Terminal or Manage without Work refused; a passkey another
    phone holds (`taken`) or an eighth phone (`full`) refused; a vector written from the package holds both sides to
    the same bytes. The phone's side is unchanged.
  - What the page sees, road by road, now the same on all three: the link the QR code shows and when it expires, the door's
    id and its token's hash (to register the door), that the pairing moved on (`checking`, `code`, `registered`) or ended
    (`paired` with the new phone's name, or `failed` with one word), and the new phone's id, name and token hash once the
    keychain holds it, to register its own door. Never a frame of the pairing door's stream, the code's secret apart from
    the link, the digits the phone shows, the grant, K or the passkey request. The page reads the new phone back from the
    keychain without K, as it reads every phone.
  - The page keeps its own two checks (the switch, and the person still on the page that asked) and says them to the shell
    as `remote_pairing_keep`, before the keychain write, and `remote_pairing_finish`, after it, each within 15 seconds of
    the step before (the second from when the keychain write is back). A No, a late word, a cancel or the switch going
    off while the keychain wrote forgets the phone again and tells it `refused`. A yes is told to the phone first, and the
    page hears `paired` only once the road took it; a phone whose stream ended meanwhile, or a road that refused it, is
    forgotten and the page hears `failed`. Main's page beginning to load another ends the open pairing, and a start the
    old page asked for that is still reading the keychain does not open one; the page waits for its own last Cancel to
    reach the shell before it asks for a new code.
  - Pending until the last word (item 206k). `remote_pairing_keep` writes the new phone to a keychain item of its own
    (account `remote-pending`, at most one phone), never to the paired phones' document, so the shell's gate, its
    sessions and the page's read (`remote_keys_read`) leave it out: every request from it is refused as an unknown device.
    The one exception is the page's read while the open pairing waits for its last word, which also shows that pairing's
    own phone (without K), so the page can register its door. At `remote_pairing_finish` the shell moves the phone among
    the paired phones (the pending item is written first without it, then the paired document with it), reads the switch,
    the pairing and the record again once the write is back, and only then tells the phone `paired`; a move the keychain
    refused, the switch gone, a cancel or an Unpair meanwhile forgets it and tells it `refused`, except when the move had already written the
    phone among the paired phones and the keychain then refuses its removal too: that phone stays paired (the pending
    item's sweeps never reach the paired document) and shows in the paired list, where Unpair removes it when the keychain permits the removal (while it keeps refusing, Unpair fails too and the phone stays paired). A quit between the two
    words leaves the phone pending, never paired, and the app's start sweeps what is pending (sparing an open pairing's
    own); so does each new pairing, which is refused (`invalid`) when its sweep cannot read or write the pending item.
    A sweep that fails leaves the phone pending, and the next start or pairing tries again. Unpair
    (`remote_keys_remove_device`) removes a phone from both items. The paired document's form is unchanged, so a build
    from before the item still reads every paired phone and never sees a pending one.
  - Limits: a registration of at most 96 KiB, each of its base64url fields at most 24,000 characters, a name cut to 64
    characters; a stream for a device that is neither kept nor this pairing's door is closed at once. Every
    `remote_pairing_*` command checks in its own handler that its caller is the main window, and the shell reads its
    switch at each step. The web build's preview, and tests that hand in no shell, pair in the page as before
    (`PairingDoor`).
- **The simulator acts in the core** (item 206i, `src-tauri/src/remote_sim_acts.rs`). In the desktop app a paired phone's
  `sim_list` and `sim_power` are answered in the shell, not the page:
  - The stream table hands every message named `sim_...` on an open phone session to the shell's acts instead of to the
    page, on all three roads, the name read after its JSON is decoded, so a name spelled with a backslash-u escape is the
    shell's too. The page is told nothing of it. `sim_erase` is refused there by name (`stays_on_mac`), and
    any other `sim_` name is `unknown_request`.
  - Each request is decided from what the shell holds: the gate's table and the level in the phone's keychain record
    (`level` below Work, `unknown_device` for a phone the record does not keep or before the shell has read the record).
    The switch is read when the request is taken, after every wait and right before the act (`not_offered` while off),
    and so are the phone's level and its session. "Right before the act" is inside the simulators module, once the device
    is listed and, for an Android Shut down, its console found, and a challenge is issued only after the level is read
    again under the gate's lock. A session the stream no longer holds is answered nothing and has nothing started for it,
    though an act already running when it closed is not cancelled.
  - `sim_power` asks for the passkey as the page did: once in Work's 15 minutes on that channel, kept on the shell's
    clock. The shell issues the challenge, bound to exactly the simulator, the action and the channel, checks the phone's
    answer against its record and stores its counter, and only then acts. Inside the grace, or after a checked answer,
    it starts or shuts down the simulator, checks the level again after the act (an act done for a phone narrowed
    meanwhile stands but says `level` and renews nothing), and renews the grace only for a session still open.
  - A channel's listings share the one on its way, and a device a Start or a Shut down of that channel ended on
    meanwhile is listed busy, as `#simList` did. A listing hands at most 200 devices.
  - Limits: at most 4 Starts and Shut downs under way on one channel, and 32 simulator requests of any kind in the whole
    shell, each on a thread of its own; past either the request is refused `busy` and not queued. A listing takes no
    place among a channel's 4. A passkey field is at most 24,000 characters and a challenge id 64, checked before
    anything is decoded.
  - What the page sees, road by road, now the same on all three: of a kept phone's session, that it opened and each whole
    message in and out, except its simulator requests and their answers, of which it sees nothing. Of a pairing, what
    "Pairing in the core" says.
  - What crosses to the phone is a fixed word, the listing (each device's id, name, system and state), a challenge or
    `done`. A word of the simulators module that is not one of its fixed words is `not_taken`. Nothing is logged.
  - The `simulators_*` commands, which the Code page's band calls, now check in their own handlers that the caller is
    the main window, as well as lib.rs's caller guard. The web build's preview, and tests that hand in no shell, answer
    in the page as before (`serve.ts`).
- **A simulator's screen in the core** (item 206j, `src-tauri/src/remote_sim_acts/views.rs`,
  `docs/decisions/206j-sim-screen-shell.md`). In the desktop app a paired phone's view of a simulator is answered in the
  shell too, beside 206i's acts:
  - The stream table hands the shell a `view_open` that names a `simulator`, and a `view_input` or `view_close` of a view
    whose name is a lower-case UUID of version 8, which is how the shell names its views (`is_shell_view`). A preview's
    view (108g) keeps the page's UUID, of version 4 (`crypto.randomUUID()`), and is the page's, as before. Both are UUIDs,
    and so is a frame's id, because the phone takes no other (machine-client's `PREVIEW_ID`); an upper-case spelling of a
    shell view's name is not the shell's and goes to the page. A view the shell closed is refused there as `not_taken`.
  - Each request is admitted as 206i's are: the gate's table and the phone's keychain record, the switch, and the session
    still the stream's, read when it is taken, after every wait and right before the act. When any of them refuses, every
    view of that channel ends. Opening, Take control, a tap and typing ask for the passkey once in Work's grace, bound to
    the channel and to `answerOption(JSON.stringify([name, payload]))` as the phone signs it (a tap's place written back
    with JavaScript's own spelling of its numbers); a picture past the grace is refused `passkey_required` and never
    challenged; letting go and closing are done with or without a passkey.
  - A view opens only of a device the shell lists as on, one of each simulator a channel. Pictures are read at most once
    a second and one at a time a view, only a changed one is sent, in 32 KiB parts by the frame's name. Take control is
    an Android device's alone (an iPhone's ends the view), one view holds a device at a time (another is refused `busy`),
    and a tap or typing needs the hold. `uncertain`, `busy` and `too_long` leave the hold; any other failure lets it go.
  - A view ends when the phone closes it, after 15 seconds with no picture asked, when the switch goes off, when the phone
    is removed or narrowed below Work, and when its session or stream closes (the stream table tells the acts, and a
    sweep each second looks again). A picture or a tap under way when its view ended is answered as refused, never with
    the frame.
  - Limits: a frame at most 4 MiB and 4,096 pixels a side, one picture read and one tap or typing under way a view (a
    second tap is `busy`), 4 views a phone over all its channels and 16 in the shell (`busy` past either), a tap's place
    a fraction from 0 up to and not including 1, typing at most 4,096 UTF-8 bytes, a view's name 64 characters. The
    requests share 206i's 32 places in the shell.
  - What the page sees, road by road, now the same on all three: of a kept phone's session, that it opened and each whole
    message in and out, except its simulator requests, its views of a simulator and their answers, of which it sees
    nothing. Main's page is woken (`remote-sim-holds`, carrying nothing) to read which simulators a phone holds Take
    control of (`remote_sim_holds`, main only), so the band can say so; never a frame, a phone's id or a tap.
  - The web build's preview, and tests that hand in no shell, answer a simulator's view in the page as before
    (`MachineViews`, `simulatorViewHost`). In the desktop app the page has no simulator view host any more.
- **The phone's reads in the core** (item 222, first slice, `src-tauri/src/remote_reads.rs`,
  `docs/decisions/222-phone-reads-core.md`). In the desktop app, while no page is attached (main's page is loading
  another, or main has no page), a paired phone's `list`, `open` and `catchup` are answered in the shell from the core
  instead of waiting in the reload queue past the phone's deadline. With a page attached the page answers them, as before.
  - The list is the chats the core records (Claude Code and Codex chats this process runs with a SESSIONS id), named
    `agent:<id>` as the page names them, titled from the core's session list, `needs_you` while the core holds an ask of
    theirs open, `working` while a turn of theirs runs, else `done`. Other chats come back with the page, so the list
    says `partial: true`; the phone's drawer then says the rest come back when the window opens, and never says that
    nothing needs the person (item 222b, `listsPartial` and `allClear` in `packages/mobile-ui`).
  - `open` and `catchup` answer the whole chat, folded from the core's journal (already masked there): the person's
    sends, the agent's answers, rewinds and dropped sends taken back, and the asks the core holds open, every text masked
    again with hidden characters as visible marks. An answer that opens a block the app reads itself (a fence of `manut-helpers`,
    `helpers`, `manut-read`, `manut-send`, `manut-open` or `manut-share`, quoted or not) is left out whatever its turn's
    marks, since the page marks a turn only after the core journalled its start; no step is said. Since item 222b the
    cursor names the chat's projection in this run (`core:<run>:<n>`), so a catch-up from either answerer's cursor at the
    other is the whole chat and nothing is doubled; but the phone replaces what it showed with that chat, so an answer the
    page showed and the core leaves out (one with such a block, or one past the answer's byte limit) leaves the phone's
    view until the page answers again. The journal itself keeps it.
  - Each open ask is at revision its core record's generation (the `ask_gen` stamped on its event); an ask whose newest
    journal event is of another generation is not shown. An approval offers Allow once and No as the page's
    `approvalView` does: only those its `choices` hold, and only No for a command cut at the limit or one the journal
    masked a key in (`keyed`, sent with no command and no folder).
- **The phone's acts in the core** (item 222b, `src-tauri/src/remote_chat_acts.rs`, `remote_live.rs`,
  `docs/decisions/222b-phone-acts-core.md`). While no page is attached, a phone's `allow`, `reply` and `stop` are
  answered in the shell too, as `serve.ts` answers them.
  - Allow once and an answer to a question take the two passkey steps: a challenge the shell's gate issues, bound to the
    phone, `askBinding` of the chat and the ask, the generation the phone was shown and the choice (`once`, or
    `answerOption` of the exact words); then the signed answer, checked by the gate against the phone's keychain record and
    its counter stored (`check_answer`, `finish_answer`). No and Stop take none. A refused act spends the challenge its
    answer names.
  - The shell remembers which asks it showed each phone at which generation (at most 1,024, the oldest forgotten), and
    takes a press only for an ask the core still holds open at that generation. The press then reaches the agent only
    through `ChatSessions::answer` (`core_answer`), carrying the generation and a command id made from the press, so
    approval-core's rules decide it once. Stop is `ChatSessions::input` with an interrupt, the page's own path.
  - The switch, the phone's pairing and level, its session, whether a page attached, and the ask's generation are read
    when the request is taken and again after the passkey's check, right before the act. A page that attached meanwhile
    answers from then on: the shell refuses the act `changed` (a Stop `not_taken`). A page or the Mac that decides first
    leaves the shell's late press refused `ask_closed`.
  - While no page is attached, the chat each channel last opened or caught up on is pushed its changes as `event`s
    numbered under its projection, read from the journal every second when the chat's newest seq, title, turn or asks
    moved (the key taken before the read, so an entry kept during it is read at the next tick). An ask that left is sent
    closed with nothing offered. A channel's watch is made with the projection its view is numbered under, and a change
    numbered before that view has been sent waits and goes right after it, in order. A channel is let go when its stream
    closes, the switch goes off, its phone is removed or narrowed past reading, or a page attaches to its road; the last
    is checked under the road's lock with each send (`Reply::send_unpaged`), and a view or list read while a page
    attached is not sent: the phone is refused `not_taken` and asks the page. Limits: 64 channels (the oldest let go), 64
    changes a chat a tick and none past 1 MiB. A change not sent, or a rewind or dropped send that takes messages away,
    ends the push with the chat's state numbered past a number never sent, so the phone sees the gap at once and takes
    the whole chat. Since item 222c (`remote_rows.rs`, `docs/decisions/222c-phone-list-live.md`) every other row of the
    list moves live too: a channel that was answered a list is sent, every second, a `state` event (the page's shape:
    title masked, state, no step) for each listed row whose title or state moved since it was sent the row, under a
    journal of the channel's own. Its own chat in front is left to the projection. Only the newest 200 rows that have
    said anything are looked at, and a chat new to the list waits for the next list read. Limits: 64 channels listing
    (the oldest let go) and 64 row changes a channel a tick (one not sent takes its number and is carried by the next
    list read, which the phone polls every 5 seconds while it is visible and connected, so the row is restored by the next successful list read, a slow or failed read delays it, and a row that has fallen outside the newest 200 chats by then is omitted from that read and not restored: restoration needs the row to stay in the list). Stopping is as for the chat in front, read at the tick's start and before each
    send.
  - The switch, the session still open on its stream and the gate's admission from the phone's keychain record are read
    when the request is taken and again after the journal read, right before the answer (`not_offered`,
    `unknown_device`; a closed session is sent nothing). An unknown chat is `no_chat`, and a journal that could not be
    read is `not_taken`, never an empty chat.
  - Limits: 200 rows a list, 100 messages and 20 open asks a view, 4 MiB of journal read a view, 1 MiB an answer (the
    oldest messages, then the oldest asks, left out until it fits), a command cut at 20,000 characters and marked `long`,
    and 16 reads under way in the shell (`busy` past it, not queued). Nothing is logged, and the page is told nothing of
    these reads.
- **A text file with a message, and Seen** (item 343b, `docs/decisions/343b-mac-read-attach.md`). `send_file` carries
  the words and one text file, `{ name, text }`: a name of up to 120 characters on one line with no double quote, and 1
  to 20,000 characters of text (the cloud chat's own limits). It is `send`'s act, so it has `send`'s row in the table:
  Work, and the session's passkey, which binds the words and the exact file. The page refuses a file it would not take
  before any challenge (`bad_file`, `file_too_long`, machine-client `readSentFile`), then the shell checks it again by
  its own limits and masks name and words with its own masker (`remote_gate_file`, `check_file`); what the shell hands
  back is what the agent gets, saved under the lane's own folder and named in the message as the Mac's composer attaches
  a file (`sessions.ts` `routeFile`), held while a turn runs or an ask waits, never steered in. A Mac serves it only
  where it can hand a file over, and lists it in `status`'s `requests`, which is how a phone knows to offer its `+`.
  Binary files stay out: keeping one is new storage, the owner's call. Nothing in `stays` is reachable through it.
  The chat a phone reads (`open`, `catchup`) now says of each of the person's messages what the agent's session did
  with it: `queued: true` while the agent holds it behind its running turn, and `seenAt` (ms) once the session took it,
  set only by the agent's own events (the turn that started with it, or `message.taken` after its own
  `message.queued`). The phone shows Seen from `seenAt` alone, under the person's newest message, and never on a
  timer; a message the session never takes stays Queued, and one Stop dropped shows neither. A phone learns this by
  the reads it already makes, never by a request that can act.
- **A lost or stolen phone** can read the chats, search them (item 348b: only what it could read by opening each, masked),
  say No and Stop. It cannot Allow, or answer an agent's question,
  without Face ID or the passcode.
  Unpair on the Mac sends `revoke`: the relay closes that phone's door and the Mac deletes its K. A copied token opens
  only the relay's door, never the session.
- **What the relay sees:** internet addresses (Cloudflare sees them; the relay object keeps only a digest), times, byte
  counts, the Mac's and phones' random ids, token hashes, and from phase 4 the push address. Never content.
- **Approval of a new device checks:** the QR secret (two minutes, one try on the Mac and one on the phone), and the
  four digits the phone shows, typed at the Mac once within those two minutes.
- **Attacks considered:** the relay reading or standing in the middle at pairing or later; a photographed QR code;
  replayed messages or decisions; a stolen relay token; a stolen phone that is unlocked; a script injected into the
  site (only the site's own scripts run, and keys cannot be read out); the relay used as a free tunnel (limits, a daily
  budget, the off switch); a push address pointing somewhere else (only known push services) and push contents (there
  are none); misleading agent text shown on the phone.
- **On the Tailscale road:** Tailscale's coordination server sees device names, addresses and when they are online,
  and it hands out keys, so it could add a device to the tailnet; the handshake proved with K leaves such a device
  only encrypted bytes. Every device on the tailnet can open the socket and take a waiting place, and gets nothing
  without a token and K. The listener is new code that the tailnet and every program on the Mac can reach.
- **What remains:** whoever deploys the page could ship script that misuses the keys while the page is open, which only
  a native app removes; and a passkey also accepts the phone's passcode and syncs through iCloud, which is weaker than
  GoSpark's key that needs Face ID alone.

## Threads started by a webhook (item 109)

This design first left webhooks out ("What should not be built", below): LINE and Linear already wait at the API, and
nothing on the Mac took one. The owner asked for them on 26 Nov 2026 (`docs/t3code-parity.md`), so item 109 adds one
narrow thing, built switched off: an address that starts one workflow the person allowed (item 91), in its careful lane,
when a pull request opens on GitHub or a payment succeeds on Stripe, held at the API for up to a day while the Mac is
away. The calls are in `docs/decisions/109-webhook-thread.md`.

**What a person does.**

1. Writes a workflow (`docs/code-editor.md`, "Workflows") whose file names its webhook: `"webhook":
   "github.pull_request.opened"` or `"stripe.payment_intent.succeeded"`. The card shows "Starts when a pull request opens
   on GitHub" under Steps and project, so Allow allows the trigger with the steps.
2. With the relay link on, presses Make a webhook address on the allowed workflow's card, under a sentence that says
   what the server keeps. The link is either Reach this Mac from your phone, or, since item 274, the link for webhooks
   only, which the card offers while neither is on, under a sheet of its own (below, "The webhook-only link").
3. GitHub: the card shows the address and a secret the app made, once, and where they go (the repository's Settings ›
   Webhooks, content type `application/json`, only Pull requests). Stripe: the card shows the address; the person adds it
   in Stripe as an endpoint for `payment_intent.succeeded` and pastes the signing secret Stripe shows into the card.
4. From then on each such event starts the workflow's run: a lane of its own at Kit's lowest level, the agent in its Ask
   mode, every public, costly or irreversible step asking through `packages/approval-core`, as every workflow's run does.
   While the Mac is away (asleep, the app closed, offline), the delivery waits at the API for up to 24 hours and the run
   starts when the relay link comes back. A Mac away longer than that misses it, and GitHub's Redeliver, pressed on the
   webhook's Recent Deliveries once the Mac is back, starts it, up to three days and an hour after the pull request
   opened (item 274). Stop this address means no delivery starts it again: one already being started
   when the press lands starts no lane (it is asked again after each wait, the lane's own branch read and folder included),
   and a run whose agent has started goes on until it ends, Stop after this step is pressed, or its lane is closed.

**The safety rules, and where each is enforced.**

- **Signed, and checked at the door.** The address's own object checks each delivery's signature with that address's
  secret before it reads anything else: GitHub's `X-Hub-Signature-256` (`sha256=` and the hex HMAC-SHA256 of the exact
  body), compared in constant time by `crypto.subtle.verify`, and Stripe's `Stripe-Signature` by the pilot's own reading
  of it (`verifyStripeSignature`, `connectors/stripe.ts`, item 109a: any `v1` HMAC-SHA256 of `<t>.<body>`, compared in
  constant time, and one `t` only). Missing, malformed or wrong is 401 with no body, and so is an address that does not
  exist, so a stranger cannot tell the two apart.
- **Replays.** Each delivery's id is signed content, remembered at the address for 4 days and written before the delivery
  goes on, so a second copy is an empty 200 that starts nothing: Stripe's event id, which its retries keep, and for GitHub
  the SHA-256 of the signed body, which a redelivery keeps. GitHub signs no header, so its `X-GitHub-Delivery` is never
  read: a captured body sent again with a new one is the same delivery (found by CodeRabbit's review of this item). Freshness covers the time after: GitHub signs no time, but a pull request's `created_at`
  is inside the signed body, and one more than three days and an hour old is refused (one day until item 274, which
  widened it so GitHub's Redeliver after a Mac away longer than the relay's hold is taken). Stripe's signed `t` must be within 5 minutes, but
  Stripe signs each attempt afresh, its own resends included (from its Dashboard up to 15 days after the event), so the
  event's `created`, inside the signed body, must be at most three days and an hour old, since Stripe retries an event
  this side failed to take for up to three days (item 109a). Both windows, with five minutes of clock slack, are inside
  the 4 days, so a replayed delivery meets either the record or the window. An address takes at most 100 deliveries in
  a clock hour and remembers at most 10,000 ids at once, which is more than 100 an hour for the 96 hours an id is kept,
  so it is the hour's allowance that refuses a burst, and only for the rest of that hour (item 109b). Past either, a
  new delivery is answered 429 and remembered nowhere, and no id is forgotten early to make room, so every copy of a
  delivery taken still meets its record, and the one refused started nothing. It is taken only if its sender tries
  again while it is still fresh (Stripe by itself, for three days; GitHub when Redeliver is pressed, within three days and an
  hour of the pull request) and the address has room again. A delivery the relay did not take uses none of the hour. The
  relay keeps a held delivery under its address and id, and the Mac writes each id as seen
  before it starts anything (in storage, and in memory for the app's run, should storage refuse the write), so neither
  of them starts a run twice either.
- **The exact workflow allowed, and nothing else.** An address belongs to one workflow file, and that is kept on the Mac
  (`manut.workflows.hooks`), never at the server. A delivery starts a run only through the `begin` that Run now and the
  clock use: Workflows on, the file exactly the text allowed (whose `webhook` names this delivery's event), its project
  still the repository's top folder allowed, one run at a time. Nobody pressed anything, so the lane is made as the app's
  own doing (item 114) and is careful (item 77b). Nothing from the delivery reaches the agent: the Mac hears the address,
  the delivery's id, its event (one of two names) and the time, and the run sends exactly the allowed steps. A pull
  request's title or a payment's note never leaves the address's object, which keeps none of it.
- **No secret in a URL.** The address is `https://<api>/v1/inbound/hook/<id>`, the id 32 random bytes the Mac makes. It
  names no Mac, since host ids stay unpublished (threat model RT-2), and it is no credential: knowing it gets a stranger
  only 401s. The secret goes to the server once, over the Mac's authenticated relay socket, and for GitHub it is shown
  to the person once; the app keeps it nowhere. The address's object keeps it only sealed with the vault's key
  (`CRED_KEY`, as a shop's LINE secrets are), opens it only to check a delivery, and seals it again under a rotated key
  at its next delivery, at its daily check, or when the operator's re-seal walk reaches it (`POST
  /v1/admin/hooks/reseal`, item 109a); with no key it keeps no address. A new secret's address keeps the one before it
  the same way until the Mac confirms that it holds the new one, or a delivery signed with the new one comes (item
  109b), or the Mac reverts the new one, which no page showed, and the one before is its only secret again (item 109c).
- **Asks.** No new ask path, no Allow from a webhook, no answer to an ask. A run waits at its first ask until the person
  answers on the Mac, or on a paired phone with Face ID, as every workflow's run does.
- **Off by default.** The route answers only while `RELAY_ENABLED` and `HOOKS_ENABLED` are both exactly `"1"`; otherwise
  it falls through to what a path that does not exist answers, reading nothing. No environment sets `HOOKS_ENABLED`, and
  `scripts/one-origin-contract.mjs` fails a config that does: the owner turns it on. While it is off the relay keeps no
  new address (`hooks_off`) and its `ready` lists none, so the card says the server does not take webhooks yet.

**The pieces.**

- The Worker (`index.ts`): `POST /v1/inbound/hook/<id>`, counted by `HOOK_INBOUND_LIMITER` per source group before
  anything is read, a body of at most 256 KB, handed to the address's object with only the headers its checks read.
- `HookObject` (`hook-object.ts`), one for each address, named `hook:<id>`: `claim` (the Mac's host id, the kind and
  the secret, sealed, and the one before a new secret until the Mac confirms or reverts it, items 109b and 109c;
  written only by that Mac's relay object), `indexedAt`, `seen:<delivery id>` for 4 days, at most 10,000 of them,
  `seenCount`, `takenInHour` (at most 100) and `sealTold` (item 109b). It checks the signature, the freshness and the
  event, with the secret now or the one before it while that is kept (with the one before alone when the secret now
  does not open, a vault rolled back, item 109c), and passes on the delivery's id, event and time. An address its Mac
  no longer keeps is forgotten there and then. Its alarm forgets old ids 128 at a time, no oftener than hourly, and
  comes at least daily while it holds a claim, to seal the secret again after a key rotation; that daily check then asks
  its Mac's relay object whether it still keeps the address, telling it whether its card should ask for a secret (the
  secret its sender is known to hold does not open: the secret itself, or while a new one is not yet confirmed, the one
  before it, item 109c), and forgets the address if not (item 109b). It adds its id to the index below before it
  writes its first claim, not at a new secret (every first claim waits on that one index, item 109a), again at the daily
  check, so one the index lost is back within a day, and takes it out when it forgets the claim, or when the walk
  reaches it holding none; its writes there go one at a time, in the order asked (item 109b). A claim during which the
  address was let go (a release the relay sent after its deadline) is not written (item 109b).
- `HookIndexObject` (`hook-index.ts`), one, named `hooks`: `addr:<id>` for each address that holds a claim and nothing
  else (no host id, kind or secret), so the operator's `POST /v1/admin/hooks/reseal` (`hooks-reseal.ts`) can reach every
  address after a key rotation, a page at a time, and say when none needs the previous key (item 109a). The walk takes
  nothing out of it, and writes each page to the audit log of `platform:hooks`, with its counts and no id (item 109b).
- `RelayObject` (`relay-object.ts`): the Mac's `hook` (keeps the id and kind under `hooks`, never the secret, then claims
  the address's object for this Mac, and undoes the first when the claim fails, so a delivery that comes while the claim
  is out finds its address kept), `unhook`, `confirm` (passed on to the address's object with the version of the `hook`
  it confirms, then answered `confirmed`, item 109b), `revert` (passed on the same way, then answered `reverted`, item
  109c; each answered only once the object's answer settles it, never after a 503 or no answer) and `taken`, each
  `hook`, `unhook`, `confirm` and `revert` in turn; an
  address's daily question whether it is still kept (410 when not, the relay's own answer, so a 404 from code that does
  not know the question lets nothing go, item 109b), with its word on whether its card should ask for a secret, which the
  relay keeps as `unreadable` and tells the Mac (item 109b);
  `held:<address>:<delivery id>`
  for up to 24 hours, 10 for each address; `delivery` to the Mac while its socket is up, and every held one after each
  `ready`, which lists the addresses it keeps. A new address is marked `claiming` until its claim answers (item 109a):
  `ready` leaves it out, a delivery for it is refused, so the sender is answered 503 and tries again, and the answer
  goes to the Mac's socket as it is then. A Mac may send 30 `hook` messages a clock hour, a `confirm` or `revert` that
  reaches an address's object counting as one (`hookAsks`; past that `hook_failed`, and a `confirm` or `revert` goes
  unanswered, items 109b and 109c),
  and an address's object that does not answer a claim or a release within 30 seconds, twice the Mac's
  own wait, is taken as having failed (item 109a). Forgetting a Mac after 30 days lets its addresses go.
- The Mac: `remote/link.ts` carries the messages, `remote/host.ts` keeps the relay's addresses in step with the
  workflows' (one the Mac no longer keeps is `unhook`ed at the next `ready`, as Unpair revokes a phone, and one the relay
  answers kept joins its list at once, item 109a, or is `unhook`ed at once if the workflows no longer keep it, item
  109b). It holds the relay's list of addresses whose card should ask for a secret, names each `hook` with a version of
  its own and takes only the answer naming it (or naming none, as a relay from before item 109b answers), and confirms
  or reverts only the version its caller's own `hook` named, and only while that is the last kept for the address
  (items 109b, 109c). It keeps each new secret's keep, by address and version and never the secret, in the app's
  storage (`manut.workflows.hookSettles`) until the relay says it is finished (item 109c): a keep whose answer is lost
  (no answer in time, the link gone, `hook_failed`), or that an earlier life of the app left undecided, is reverted for
  GitHub, since nobody was shown it, and confirmed for Stripe, whose secret the person pasted; one the relay refused
  leaves nothing to finish. What the relay has not acknowledged is sent again at each `ready`, before the address's next
  `hook`, and on one timer while the link stays up: after a minute, then twice as long each time up to an hour, starting
  over at each `ready`, so a Mac back after a long time away sends one of each, not one for every wait it missed.
  `workflows/hooks.ts` keeps which address starts which workflow and the ids seen, and hands a delivery to the runner,
  which confirms a Stripe secret once the relay kept it (item 109b). Settings › Workflows shows it on each card, which
  confirms a new GitHub secret, under the version it was kept with, once it has shown it (from an effect, after React
  commits it to the screen, once for each keep, item 109c), reverts one it was handed but never showed, and asks for a
  secret again for an address the server cannot open (item 109b).

**What remains.** Whoever controls the API's code and its vault key (the relay operator, or someone with the Cloudflare
account) can open every address's secret, though its storage alone shows none, so they could start a workflow that has
an address, as often as one run at a time allows; that run is
careful and asks before anything that matters. Stop this address, or Stop allowing, means no further run starts; a run
already going is ended by Stop after this step or by closing its lane (Stop allowing alone lets it finish). Letting an address go at
the server is best effort: an address's object that never hears its release keeps the secret, sealed, until its next
delivery or its next daily check, whichever comes first, when its Mac's relay object says it no longer keeps it and the
address forgets everything (item 109b), on that relay object's 410 and no other answer. So an address outlives its
release by at most a day while its Mac's relay object answers, and one whose Mac the relay forgot (after 30 days) by at
most a day after that; a relay object that does not answer, or answers 503 because webhooks are off there, leaves it for
another day each time, until one check hears 410. A relay object stopped while a new
address's claim is out (a deploy at that moment) leaves it marked `claiming`: `ready` leaves it out, its deliveries are
answered 503, and the relay's next alarm, within the hour, lets it go as a failed claim, so a Stripe card asks for its
secret again, and Stripe's next retry once it is pasted is taken. A first claim whose address's object does not answer
within 30 seconds is a failed one, though the object may still be working on it: the relay asks that object to let it
go, and a claim the release overtakes is not written after it (item 109b); should the release not arrive at all, the
object forgets the claim at its first delivery or daily check, as above. A new secret whose answer is lost or late
after the object kept it leaves the Mac saying the change failed, so the card never shows it, and the object goes on
taking the secret before it, which GitHub still signs with (item 109b): the card's Ready stays true. The Mac then
reverts the new one, which nobody was shown, so the address goes back to the secret before as its only one (item
109c). So it does when the person opened another page before the answer came, or before the page showed the secret,
since only a page that showed it confirms it. A Stripe secret whose answer is lost is confirmed instead, since the person
pasted it from Stripe. A late answer is never taken as a later New secret's, since each names the version of its own
`hook`. A `confirm` or `revert` the relay has not acknowledged (lost on the way, past the hour's allowance of `hook`
messages, or answered 503 by the object) is kept in the app's storage and sent again at each `ready`, before the next
new secret for that address, and on the Mac's timer while the link stays up, after a minute, then twice as long each
time up to once an hour; an app quit only waits for the next start (item 109c). Until it arrives the object takes
deliveries signed with either secret, and the first signed with the new one settles it; a Mac that never comes back
leaves both taken until the address is let go. Should a later new secret's answer be lost too before a confirm reached
the object, the address keeps the last secret the object settled (beside the newest until the Mac reverts that), not the
one the card showed in between, so its deliveries are refused until the person makes a new secret again. An address
whose seal no configured key opened, given a new secret whose answer came late, goes on asking for a secret until a
page shows one and confirms it, since its deliveries are still refused; so does one whose secret before stops opening
while a new one is not yet confirmed, since its sender signs with the one before (item 109c). A vault rolled back past
the key a new secret was sealed under still takes deliveries signed with the secret before, settles nothing with them,
and answers the rest 503 until a key opens the new one; its confirm is answered 503 too, and the Mac sends it again
until then (item 109c). Code rolled back to before item 109b reads only an address's secret now, so while it runs a
sender still signing with the secret before an unconfirmed new one is refused, and its walk counts no secret before:
`docs/pilot-api.md` says how a key rotation is finished after such a rollback (item 109c). An
address takes at most 100
deliveries in a clock hour and remembers at most 10,000 ids: a burst is refused for the rest of its hour, and Stripe's
own retries bring it in over the next hours, while GitHub's deliveries past 100 in an hour wait for Redeliver. A
refused delivery is taken only if its sender tries again while it is still fresh (Stripe's own retries, for three
days; GitHub's Redeliver, within three days and an hour), so one refused longer than that is lost. One host id, which needs no account,
holds at most 20 addresses and makes at most 30 a clock hour (its `hook` allowance), so what one can leave behind is
bounded: 200,000 ids at most, each address gone within a day of its relay no longer keeping it while that relay
answers its daily check, and a day later for each check it does not. What many host ids can
do together is bounded by the Worker's per-source limits on Mac sockets and deliveries, not by an account (item 109b).
Stripe's resends of an event more than three days and an hour old are refused. An address whose seal no configured key
opens answers 503, and its Mac hears so at its next delivery or daily check, so its card asks for the secret again
(item 109b); while the vault has no key at all nothing is told, since no secret the person gives could be kept. A run
is started at most once per delivery, never twice: a delivery the Mac noted and
then could not start (the app closed in that moment) is not made up later, and a copy that arrived while the first was
still being passed to the relay was answered 200, so a sender that does not retry by itself (GitHub) does not send it
again; GitHub's own log shows the first one's failure, and Redeliver sends it again. A redelivery more than
three days and an hour after a pull request opened is refused. GitHub and Stripe send from addresses all their customers share, so the
per-source limit counts every address's deliveries from one of them together. One payment service, chosen for its
documented signing, until the owner names the one the shops use.

## Phases

| Item | What it delivers | Needs the owner |
| --- | --- | --- |
| 78a | `packages/remote-channel`: pairing, the session, the decision challenge, each with its refusals tested (a wrong K, swapped keys, a changed, repeated or reordered message, a challenge used twice or late, a passkey answer with the wrong origin or no Face ID) | Nothing |
| 78b | The Mac side and Settings, Sharing and access: consent, the QR code, the Allow card, the phone list, Unpair; tested against a fake socket, and through the real relay object in the API's tests, where no readable text may cross | Nothing |
| 78c | The phone's Your Mac tab, with catch-up from the journal and the greyed view; two browsers against a local relay | The dev relay turned on, and a real iPhone check |
| 78d | A push with no content ("Your Mac needs you") when an ask opens and no phone is connected. Built (above), on in dev only (the owner, 27 Nov 2026) | The lead makes the push key as Wrangler secrets and turns the dev relay on; the owner tries it on an iPhone from the Home Screen |
| 241 | Push to the iPhone app through APNs, for the store app (item 240). Built (above), sending nothing until the owner's switch | The owner's APNs key as three secrets (`docs/turning-on.md`), then `APNS_ENABLED` in dev; item 240's app on an iPhone |
| 78f | The Tailscale road. First the read-only `tailscale.rs` and Settings' four states, tested with a stand-in CLI whose call log shows only `status --json`. Then `remote_door.rs`, the serve entry, the phone's second road and the 1.5 second race | The first part, nothing. The door: a tailnet, an iPhone and an Android phone |

## What the owner decides or provides

- **Sign-in:** none for this version. A phone pairs to the Mac by the code on its screen. Email codes, built and off,
  are for when guest links come.
- **The relay's cost.** Cloudflare's Workers Paid plan is $5 a month at least. From `relay-object.ts`, one Mac with one
  phone makes about 6,500 Durable Object requests a month (the Mac's ping every 50 seconds about 2,600, the hourly
  alarm 720, a phone watching 30 minutes a day about 2,700). Ten of them is about 65,000 a month, inside the plan; a
  thousand is about 6.5 million, roughly $1 above it. Read on 25 Nov 2026 from Cloudflare's Durable Objects and Workers
  pricing pages. Not confirmed: whether a ping the relay answers by itself counts as a request (it was counted), how
  long each message keeps the object billed, real phone use, and that Apple's and Google's push services cost nothing.
  The design's advice: yes, and turn `RELAY_ENABLED` on in dev.
- **The Tailscale road's words:** its consent sheet, the warning that turning on HTTPS publishes the Mac's name, and
  what to say to a person whose tailnet belongs to a team. The person installs Tailscale and signs in themselves; an
  admin of their tailnet turns on MagicDNS and HTTPS Certificates.
- **Domain:** keep manut.xyz, and tie the passkey to the exact host, so a passkey made on dev never approves in
  production.
- **Words:** the consent notice and the privacy policy's lines, naming the business that runs the relay. The relay
  forgets a Mac 30 days after it last saw it.
- **Push key:** one key pair for Web Push, made by us and kept as a Wrangler secret. No outside account.
- **Apple:** nothing for this version. Web Push works on iOS 16.4 and later from the Home Screen. The store app's push
  (item 241) needs an APNs key from the business's developer account (`docs/turning-on.md`).
- **Webhooks (item 109):** turning `HOOKS_ENABLED` on beside the relay, in dev first; and, if a payment should start a
  workflow, which payment service the shops use (Stripe is built because its signing is documented; payments stay
  parked, item 189).

## What should not be built

- **Network access as a port on the local network.** The other apps have it because one is a web server and the
  other a native phone app. A page loaded over plain HTTP on the local network is not a secure context, so the browser
  blocks the encryption and passkeys this design needs, and it would open a port on shop Wi-Fi that customers share.
  Tailscale is built instead, under its HTTPS name (the second road, above). Still true for the phone page. Item 108j
  (30 Nov 2026, the owner's yes) opens one narrow door for the desktop app only, off until a person turns it on, never
  announced and on private addresses alone: `docs/multi-machine.md`, part 3.
- **A hosted connect service with a count of tunnels.** That is the other app's paid tunnel for each machine. This
  relay has no slots to count.
- **Webhooks held while offline.** LINE and Linear already arrive at the Worker (`/v1/inbound/`) and wait there. Item
  109 later built one narrow kind at the owner's ask, switched off: an address that starts one allowed workflow ("Threads
  started by a webhook", above).
- **Live Activities.** Only a native iPhone app can have them.
- **The preview as a public address.** It would make a page with sample secrets public and the relay a free tunnel.
  Later it could open only on a paired phone.
- **Guest links and linked environments:** not now. Guest links can come on the same channel (the guest only watches,
  and their messages arrive on the Mac as asks). Linked environments need a design of their own, because each ask must
  reach whoever answers for the machine doing the work.
