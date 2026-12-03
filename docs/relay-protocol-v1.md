# Relay protocol v1

> **In Manut AI.** Copied from GoSpark (`mygogocash/gospark` at `a7537c80`, `docs/relay-protocol-v1.md`), whose relay
> `apps/api/src/relay.ts` and `relay-object.ts` were lifted unchanged, so sections 2 to 11 and 14 to 16 hold here as
> written, with `cloud/` read as `apps/api/`. Where this app differs (item 78, `docs/remote-access.md`):
>
> - **What crosses the relay (sections 1 and 7).** No TLS-PSK session: the phone is a web page, and no browser offers
>   one. Each stream carries `@manut/remote-channel`'s records instead (`packages/remote-channel/README.md`): a key
>   exchange proved with K at each session, then numbered AES-GCM records, which the relay can neither read nor change.
> - **Pairing crosses the relay (section 1).** GoSpark paired in person on the LAN. Here the QR code names a one-use
>   relay door (a device the Mac registers with `device` for two minutes and revokes with `revoke` once pairing ends in
>   any way), and the pairing exchange, the typed four-digit code and the grant travel through it, sealed.
> - **The Mac's side (sections 3 and 5).** The desktop's page dials, not a Swift link: `apps/desktop/src/remote/link.ts`,
>   to the relay on the API origin the app is connected to, never a build setting. It learns that the relay is switched
>   off from the API's public `/v1/health` (`relay: "on" | "off"`), because a page cannot read a refused upgrade's 503.
> - **The grant (section 12).** No relay URL is granted: the phone runs on the API's own origin (`/app/`), so the relay
>   is that origin's. The grant's layout is the package's (`40 01 | device id | door token | K`).
> - **Push (items 78d and 241).** Web Push, and since item 241 APNs for the store app. The Mac's `webpush` (a device id
>   and its push address, or `null`) is new; GoSpark's `pushToken`, accepted and ignored until item 241, is now kept
>   and sent to; `push` gains an optional `devices` list; and the relay answers a push address or a token its push
>   service says is gone with its own `webpush` or `pushToken` to the Mac. Sections 4, 5, 9 and 14 say how. The Swift
>   types, tests and plan files named below are GoSpark's.
> - **The Live Activity (item 242).** `pushToken` may carry the app's Live Activity tokens (`start`, `activity`), and
>   the Mac's new `activity` gives the relay two counts it turns into `liveactivity` pushes, a status word and the two
>   counts and nothing else. GoSpark planned the same pushes from its relay (its plan `remote-live-activity-2026-09-23.md`)
>   but never sent one. Sections 4, 5, 9 and 14 say how.
> - **The local road (item 108j).** A paired desktop may reach a machine over the local network, on a plain socket with
>   no TLS. Its hello carries a proof made from the device's token and never the token: section 4, "The local road's
>   hello". The relay and the tailnet's door are unchanged and refuse that hello.
> - **Webhook addresses (item 109).** While `HOOKS_ENABLED` is on as well as `RELAY_ENABLED`, the Mac may ask its relay
>   to keep webhook addresses (`hook`, `unhook`), `ready` lists them, and the relay hands the Mac a delivery it held
>   (`delivery`) until the Mac says `taken`. An address's secret goes to the address's own object, never into the relay
>   object's storage. Since item 109b the Mac `confirm`s a new secret its person was shown, naming the version (`ask`) of
>   the `hook` that kept it, and the relay answers `confirmed`; it says too which addresses' cards should ask for a
>   secret (`unreadable`, in `ready` and as a message of its own). Since item 109c the Mac `revert`s a new secret no
>   page showed, and the relay answers `reverted`; each of the two is answered only once the address's object gave an
>   answer no try again changes, and the Mac sends it again until then. Sections 4, 5, 9 and 14 say how;
>   `docs/remote-access.md`, "Threads started by a webhook", has the rest.

**Date:** 11 Nov 2026 · **Version:** 1 · **Task:** A4a in [`phase1-track-a-remote-2026-11-09.md`](plans/phase1-track-a-remote-2026-11-09.md)
**Status:** Partly built. The Worker side is built (A4b, A4c); the Mac side arrives in A5a and
A5b, the phone side in A6 and push in A7. Every relay route stays switched off until the owner sets
`RELAY_ENABLED` (gate G3). The security review is
[`remote-relay-threat-model.md`](security/remote-relay-threat-model.md), whose rows RT-3, RT-4, RT-8
and RT-20 cite this document. Nothing here is audited yet (gate G6).

The Swift types are in [`Shared/Remote/RemoteRelayWire.swift`](../Shared/Remote/RemoteRelayWire.swift).
The test vectors are in [`apps/api/test/fixtures/relay-v1-vectors.json`](../apps/api/test/fixtures/relay-v1-vectors.json),
and both languages test against them: Swift in `Tests/RemoteRelayWireTests.swift`, the Worker in
`apps/api/test/relay.test.ts` (A4b, A4c).

## 1. What the relay does

At home, GoSpark Remote reaches its Mac directly, on the owner's LAN or VPN. Away from home it goes
through the relay: one Cloudflare Durable Object per Mac, which forwards bytes between that Mac and
its paired phones.

- The relay carries the existing end-to-end TLS-PSK session, from the phone's TLS-PSK client to the
  Mac's loopback relay listener, as opaque binary messages. It cannot read or change that session.
  Every task, command, approval and attachment travels inside it (GS-42-AC04).
- The relay authenticates doors only. The Mac proves it holds its relay host key, and a phone proves
  it holds a device token that the Mac registered. The relay never sees a command, so it can never
  authorize one (GS-41-AC04).
- Pairing never crosses the relay. A phone pairs in person, with the code on the Mac's screen, and
  the Mac's relay listener holds no pairing identity (A5a).
- There are no accounts. A Mac's relay is named after the Mac's own public key.

```text
iPhone, GoSpark Remote            Cloudflare                          Mac, GoSpark
  TLS-PSK client                    Worker, /relay/v1/hosts/...         RemoteRelayLink: one outbound
  relay framer (WebSocket)  ----->  RelayObject "relay:<hostID>"  <---    WebSocket, signs the challenge
  outer TLS, TCP                    checks doors, forwards binary       RemoteRelayBridge -> 127.0.0.1
                                    messages unread                     relay listener (TLS-PSK) -> RemoteHost
```

Arrows show who dials. Both the phone and the Mac dial out, so no port opens on the Mac (GS-41-AC03).

## 2. Encodings

| Value | Encoding |
| --- | --- |
| Binary values inside JSON: keys, signatures, tokens, hashes, nonces | base64url (RFC 4648 section 5): `+` becomes `-`, `/` becomes `_`, and there is no `=` padding |
| Host id | base64url of the SHA-256 of the Mac's P-256 public key in X9.63 form (65 bytes: `04`, then X, then Y). Always 43 characters, matching `^[A-Za-z0-9_-]{43}$` |
| Device id | A UUID in upper-case 8-4-4-4-12 form, as Swift writes one, such as `E621E1F8-C36C-495A-93FC-0C247A3E6E5F`. The relay accepts only that form and compares ids exactly |
| Device token | 32 random bytes the Mac mints for each phone (A5a): 43 characters of base64url on the wire |
| Token hash | base64url of the SHA-256 of the 32 token bytes, not of their text: 43 characters |
| Nonce | 32 random bytes the relay draws for each Mac socket: 43 characters of base64url |
| Stream | An unsigned 32-bit number: a JSON integer from 0 to 4,294,967,295, or 4 big-endian bytes at the front of a stream frame |
| `at` | Unix time in whole seconds, as a JSON integer. It is informational: no check depends on it |
| Text message | One UTF-8 JSON object per WebSocket text message |
| Binary message | Opaque bytes. From the Mac, and to the Mac, a stream frame (section 7) |

Neither side offers a WebSocket subprotocol or extension, so no message is ever compressed.

Nothing secret goes in a URL, a header or a query string. A phone's token travels only in its
`hello` message, inside the outer TLS (RT-4).

## 3. Routes

Both routes are `GET` requests with `Upgrade: websocket`, under the relay's base URL: the
`GOSPARK_RELAY_URL` build setting on the Mac (A5b), and the grant's `url` on a phone (section 12).
The base URL is an origin, a scheme with a host and an optional port, and has no path.

| Route | Who opens it |
| --- | --- |
| `/relay/v1/hosts/<hostID>/socket` | The Mac whose host id it is. One socket at a time |
| `/relay/v1/hosts/<hostID>/phone` | A phone paired with that Mac. One socket per device |

Both reach the Durable Object named `relay:<hostID>`. Before the upgrade, the relay can answer:

| Status | Body | When |
| --- | --- | --- |
| 503 | `{"error":"relay_disabled"}` | The kill switch is off: the environment's `RELAY_ENABLED` is not exactly `"1"`. No socket opens |
| 400 | `{"error":"invalid_host_id"}` | The host id is not 43 base64url characters |
| 426 | `{"error":"upgrade_required"}` | The request is not a `GET` with `Upgrade: websocket` |
| 429 | `{"error":"rate_limited"}`, with the header `retry-after: 60` | An upgrade gate is spent for this source group, or the object already holds as many unauthenticated sockets as section 9 allows |
| 404 | `{"error":"not_found"}` | Any other path under `/relay/` |

The bodies use the Worker's existing `{"error":"<snake_case>"}` shape. The Worker's rate gate runs
before the relay route, so a request can meet 429 `rate_limited`, or 503
`{"error":"rate_limit_unavailable"}` when the gate itself fails, before the kill switch is checked.
Only the body `relay_disabled` means the relay is switched off. A client treats every other answer
that is not 101 as temporary, and retries with backoff.

## 4. Messages

Every text message is a JSON object that carries its type in `"t"` and the protocol version as
`"v":1`. These are all of them, and the field names are fixed. A field marked optional may be
missing, and a receiver reads an unreadable one as missing; every other field is required. The
vectors hold one example of each.

**From the Mac to the relay** (`RemoteRelayHostOutbound`):

| `t` | Fields | Example |
| --- | --- | --- |
| `hello` | `key`: the X9.63 public key; `sig`: the raw signature, `r` then `s`, 64 bytes | `{"t":"hello","v":1,"key":"BC5q...","sig":"Vb0m..."}` |
| `device` | `id`: a device id; `tokenHash`: that device's token hash | `{"t":"device","v":1,"id":"E621E1F8-...","tokenHash":"q4Xc..."}` |
| `revoke` | `id`: a device id | `{"t":"revoke","v":1,"id":"E621E1F8-..."}` |
| `status` | `state`: `available`, `paused`, `sleeping` or `off`; `at`: when the Mac's state changed, by its own clock | `{"t":"status","v":1,"state":"paused","at":1789000000}` |
| `close` | `stream` | `{"t":"close","v":1,"stream":4275878552}` |
| `push` | `kind`: `decision`, `finished` or `failed`; `devices`: the device ids to wake, at most 8 (optional, default every device with a push address) | `{"t":"push","v":1,"kind":"decision","devices":["E621E1F8-..."]}` |
| `webpush` | `id`: a device id; `endpoint`: that device's push address, an https URL on a known push service, or `null` to remove it (item 78d) | `{"t":"webpush","v":1,"id":"E621E1F8-...","endpoint":"https://web.push.apple.com/QGuQ..."}` |
| `pushToken` | `id`: a device id; `token`: the device's APNs token as lower-case hex, or `null` to remove it; `env`: `sandbox` or `production` (GoSpark's A7; since item 241 kept beside the device and sent to, as section 5 says); since item 242, `start`: the app's push-to-start token and `activity`: its running Live Activity's token, each lower-case hex or `null` (optional, default `null`) | `{"t":"pushToken","v":1,"id":"E621E1F8-...","token":"80a4...","env":"sandbox","start":"9c1f...","activity":null}` |
| `activity` | `needsYou`: how many chats need the person; `working`: how many are working; each a whole number from 0 to 999, and nothing else (item 242) | `{"t":"activity","v":1,"needsYou":1,"working":2}` |
| `hook` | `id`: a webhook address's id, base64url of 32 bytes; `kind`: `github` or `stripe`; `secret`: its signing secret, printable ASCII, 16 to 256 characters (item 109); `ask`: this ask's own version, 16 random bytes as base64url (22 characters), which the answer names (item 109b; optional, as a Mac from before it sends none) | `{"t":"hook","v":1,"id":"q4Xc...","kind":"github","secret":"Zk3...","ask":"mF0p..."}` |
| `unhook` | `id`: a webhook address's id (item 109) | `{"t":"unhook","v":1,"id":"q4Xc..."}` |
| `taken` | `hook`: the address's id; `id`: the delivery's id, as `delivery` named them (item 109) | `{"t":"taken","v":1,"hook":"q4Xc...","id":"9f86d081884c7d65..."}` |
| `confirm` | `id`: a webhook address's id, whose new secret its person was shown or pasted; `ask`: the version of the `hook` that gave it, whose answer reached the Mac in time (item 109b), or since item 109c a Stripe `hook` whose answer was lost | `{"t":"confirm","v":1,"id":"q4Xc...","ask":"mF0p..."}` |
| `revert` | `id`: a webhook address's id, whose new GitHub secret no page showed; `ask`: the version of the `hook` that gave it (item 109c) | `{"t":"revert","v":1,"id":"q4Xc...","ask":"mF0p..."}` |

**From the relay to the Mac** (`RemoteRelayHostInbound`):

| `t` | Fields | Example |
| --- | --- | --- |
| `challenge` | `nonce` | `{"t":"challenge","v":1,"nonce":"J0Zk..."}` |
| `ready` | `devices`: the registered device ids, never their hashes (optional, default none); `hooks`: the ids of the webhook addresses it keeps for this Mac, present only while it takes addresses (item 109); `unreadable`: those of `hooks` whose secret the server cannot open, present only when there is one (item 109b) | `{"t":"ready","v":1,"devices":["E621E1F8-..."],"hooks":["q4Xc..."]}` |
| `open` | `stream`; `device`: the device that opened it | `{"t":"open","v":1,"stream":4275878552,"device":"E621E1F8-..."}` |
| `close` | `stream`; `reason`: one word for the log (optional, default `closed`) | `{"t":"close","v":1,"stream":4275878552,"reason":"closed"}` |
| `error` | `code`: `device_limit`, `push_address`, `push_token`, `push_limit`, `activity_limit` or `activity_failed`; or, naming the address in `id` (item 109), `hooks_off`, `hook_limit`, `hook_taken` or `hook_failed`, with the `hook`'s `ask` when it named one (item 109b) | `{"t":"error","v":1,"code":"device_limit"}` |
| `hook` | `id`: the webhook address it now keeps (item 109); `ask`: the version the `hook` named, when it named one (item 109b) | `{"t":"hook","v":1,"id":"q4Xc...","ask":"mF0p..."}` |
| `confirmed` | `id`, `ask`: as the `confirm` named them. The relay has done what it can with that `confirm`, so the Mac sends it no more (item 109b; since item 109c only once the address's object gave an answer no try again changes) | `{"t":"confirmed","v":1,"id":"q4Xc...","ask":"mF0p..."}` |
| `reverted` | `id`, `ask`: as the `revert` named them. The relay has done what it can with that `revert`, so the Mac sends it no more (item 109c) | `{"t":"reverted","v":1,"id":"q4Xc...","ask":"mF0p..."}` |
| `unreadable` | `ids`: every address of this Mac whose secret the server cannot open now, the whole list each time it changes, empty when none is left (item 109b) | `{"t":"unreadable","v":1,"ids":["q4Xc..."]}` |
| `delivery` | `hook`: the address; `id`: the delivery's id, always signed content (Stripe's event id; for GitHub the hex SHA-256 of its signed body); `event`: `github.pull_request.opened` or `stripe.payment_intent.succeeded`; `at`: when the API took it, in seconds (item 109) | `{"t":"delivery","v":1,"hook":"q4Xc...","id":"9f86d081884c7d65...","event":"github.pull_request.opened","at":1789003600}` |
| `webpush` | `id`; `endpoint`: always `null`: the relay forgot that device's push address because its push service said it is gone (item 78d) | `{"t":"webpush","v":1,"id":"E621E1F8-...","endpoint":null}` |
| `pushToken` | `id`; `token`: always `null`: the relay forgot that device's APNs token because Apple said it is gone (item 241) | `{"t":"pushToken","v":1,"id":"E621E1F8-...","token":null}` |

**From a phone to the relay** (`RemoteRelayPhoneHello`), its only text message:

| `t` | Fields | Example |
| --- | --- | --- |
| `hello` | `device`: its device id; `token`: its device token | `{"t":"hello","v":1,"device":"E621E1F8-...","token":"3sPa..."}` |

**From the relay to a phone** (`RemoteRelayPhoneInbound`):

| `t` | Fields | Example |
| --- | --- | --- |
| `ready` | none | `{"t":"ready","v":1}` |
| `host` | `state`: `paused`, `sleeping`, `off` or `offline`; `at` (optional: present when the relay has a time) | `{"t":"host","v":1,"state":"offline","at":1789003600}` |
| `error` | `code`. Reserved: a v1 relay sends no `error` to a phone, and a phone that gets one acts on the close that follows | `{"t":"error","v":1,"code":"over_budget"}` |

The literal text messages `ping` and `pong` are keepalives, not JSON (section 11).

### The local road's hello

Manut AI only (item 108j, `docs/multi-machine.md`, part 3). A paired desktop reaches a machine's local door over a home
or shop network on a plain `ws://` socket, where anyone on the network can read what it says or pose as the machine.
The token in the relay's hello would open the machine's door, and the relay's, to them. So on this road the token never
crosses the network: the desktop's shell (`apps/desktop/src-tauri/src/local_socket.rs`), not its page, says this hello as
the socket's first message, and the machine's local door (`remote_door.rs`, `local_hello_ok`) takes no other.

| `t` | Fields | Example |
| --- | --- | --- |
| `hello` | `device`: its device id; `ts`: the desktop's clock, Unix time in whole seconds; `nonce`: 32 random bytes drawn for this socket; `proof`: 32 bytes, as below | `{"t":"hello","v":1,"device":"E621E1F8-...","ts":1800000000,"nonce":"AgIC...","proof":"NuKl..."}` |

`proof` is HMAC-SHA256, keyed with the device's token hash (section 2), over five fields in this order, each after its
length as 4 big-endian bytes:

1. the 20 bytes `manut local hello v1`, so that a proof made for anything else can never stand in for one;
2. the machine's host id, its 43 characters, as the desktop dialled it;
3. the device id, its 36 characters;
4. `ts`, as 8 big-endian bytes;
5. the 32 nonce bytes.

The length in front of each field means no two different hellos are made over the same bytes, however their fields are
cut. The key is the hash the door already holds for the device, so neither end needs the token to make or check a
proof, and the desktop's page hands its shell only the hash.

The door takes a hello only when all of these hold, and otherwise ends the socket without a word, as it answers nothing
before a hello:

- It has exactly the six fields `t`, `v`, `device`, `ts`, `nonce` and `proof`. A hello that carries a `token`, the
  relay's form, is refused whatever else it says.
- The device is one the machine told the door of.
- `ts` is within 120 seconds of the door's clock, either way.
- The proof, made again from the stored hash and the door's own host id, is the same, compared in constant time.
- The nonce was not taken for that device while its hello could still be in time. The door keeps the nonce of each hello
  it took until that hello's `ts` is more than 120 seconds old, at most 256 for each device, in a record the machine
  keeps for as long as the app runs and hands to every local door it opens, so turning the road off and on forgets none.
  A device's full share refuses that device's hellos rather than forget a nonce early, and only a hello with a good proof
  reaches it, so only a holder of that device's key can fill its share, and no device's hellos hold back another's.

A desktop whose clock is more than two minutes from the machine's is turned away on this road and takes the tailnet or
the relay, as for any road that turns it away. The relay and the tailnet's door take only the relay's hello, inside TLS,
and close a socket that says this one with 4401.

What taking a nonce once gives, and what it does not. A hello is worth nothing played again once the door took it, on
another socket or after the road was turned off and on. Who delivers it first is not decided: the door says nothing
before a hello, so it has no challenge of its own for a hello to answer, and a hello is good on whichever socket brings it
first. Someone on the network who holds back the desktop's hello and says it themselves gets a stream as that device. So
does someone who plays a hello captured less than two minutes before the app itself was quit and opened again, since the
record is kept in memory only, and anyone who holds the token's hash, which keys the proof (the relay stores it; the
threat model's note on RT-4). In each case the channel's handshake still needs K, so they read and send nothing; what
they cost is the desktop's local road for a while (a device's newer socket replaces its older one) and a moment in which
the machine shows that device connected.

After `ready` the desktop sends what a phone sends: stream payloads as binary messages and the keepalive `ping`. Its
shell refuses any other text from its page, so no page can put a hello of its own, or a token, on this road.

The vector, held by `the_local_proof_is_made_over_every_field_each_after_its_length` in `remote_door.rs` and by
`apps/desktop/src/remote/testkit/localHello.test.ts`, and computed apart from both with Python's `hmac`, `hashlib` and
`struct`: a token of 32 bytes of `01` (token hash `cs1uhCLEB_ttCYaQ8RMLfe1-wvf14dML2dUh8BU2N5M`), the host id 43 `A`s,
the device `E621E1F8-C36C-495A-93FC-0C247A3E6E5F`, `ts` 1800000000 and a nonce of 32 bytes of `02` make a message of 159
bytes and the proof `36e2a5a45dbcbca11cbc04926205fb44b822b78ef1dc63161a9a9243f9aba49b` (hex), which is
`NuKlpF28vKEcvASSYgX7RLgit47x3GMWGpqSQ_mrpJs` in base64url.

## 5. The Mac's socket

1. The Mac opens `/relay/v1/hosts/<hostID>/socket` with its own host id, from its relay host key
   (A5b).
2. The relay sends `challenge` with a fresh nonce for this socket.
3. The Mac signs the UTF-8 string `gospark-relay-v1|host|<hostID>|<nonce>` with ECDSA on P-256 over
   SHA-256, and sends `hello` with its public key and the raw signature.
4. The relay checks that the SHA-256 of the key is the host id in the path, and that the signature
   verifies over that string with the nonce it gave this socket. It then sends `ready` with the
   registered device ids. If either check fails, it closes the socket with 4401.
5. Right after `ready`, the Mac sends its `status`, then brings the relay's devices in step with its
   own (A5b): first `revoke` for each id in `ready` that it no longer has, then `device` for each
   paired phone, at most 8. Revoking first frees the places that stale devices held, and closes
   their doors sooner.

The rules:

- A signature is good for one Mac, because the signed string names the host id, and for one socket,
  because it names that socket's nonce. Nothing in the exchange carries a time, so clock skew cannot
  break it, and a `hello` recorded on one socket fails on the next (RT-3, RT-8).
- Until `ready`, the Mac may send only `hello`, besides the `ping` keepalive (section 11). Any other
  message, an unreadable `hello`, or no valid `hello` within 10 seconds of the upgrade closes the
  socket with 4401.
- When a second Mac socket authenticates, the relay closes the earlier Mac socket with 4409, and
  closes every phone socket that was streaming through it with 4409 too (A4b).
- `device` registers a device, or replaces its token hash. Sending the same hash again changes
  nothing. A different hash closes that device's open socket with 4403. A ninth device is not
  registered, and the relay answers `error` with the code `device_limit`.
- `revoke` deletes the device with its token hash and push token, and closes its socket with 4403
  (GS-02-AC04). An unknown id is ignored. The relay keeps no record of revoked devices, so a later
  `hello` from that device is refused like any unknown device, with 4401.
- `status` records the Mac's presence and its `at`. The Mac never sends `offline`, which is the
  relay's word for "no Mac socket". The last status outlives the socket (section 8).
- `close` closes that stream's phone socket with 1000. An unknown stream is ignored.
- A binary message from the Mac is a stream frame. The relay forwards its payload to the phone on
  that stream, without the stream number. A frame for a stream that is not open is dropped. A
  binary message shorter than 4 bytes closes the socket with 4400.
- After `ready`, a text message whose `t` the relay does not know, or whose `v` is not 1, is
  ignored, so a newer Mac can talk to an older relay. A message the relay knows but cannot read,
  such as one with a missing field or a `status` of `offline`, closes the socket with 4400.
- `webpush` (item 78d) gives one of this Mac's registered devices a push address, or removes it with
  `null`. An id the object does not hold, another Mac's device included, is ignored, as `revoke`
  ignores one. An address must be an https URL on `web.push.apple.com`, `fcm.googleapis.com` or
  `updates.push.services.mozilla.com`, at the default port, with a path, no user and no fragment, in
  the URL parser's own form (`apps/api/src/web-push.ts`, the same rule as `@manut/remote-channel`'s
  `pushAddressOk`); any other address is not kept and the relay answers `error` with the code
  `push_address`. A phone cannot send `webpush`: its text after `ready` closes it with 4400.
- `push` wakes the devices it names that have a push address (every such device when it names none)
  with a Web Push that carries no payload: an empty POST to the address with `TTL: 3600`,
  `Urgency: high`, `Topic: manut-mac` and `Authorization: vapid t=<JWT>, k=<public key>` (RFC 8292:
  an ES256 JWT whose `aud` is the push service's origin, `exp` 12 hours on and `sub` the Worker's
  `PUBLIC_API_ORIGIN`, signed with the Wrangler secret `WEB_PUSH_PRIVATE_KEY`; `k` is
  `WEB_PUSH_PUBLIC_KEY`). It does nothing while either half of the key is unset. Past the hour's
  allowance (section 9) the relay answers `error` with the code `push_limit` and sends nothing. A
  push service that answers 404 or 410 has that address forgotten, if it is still the device's, and
  the Mac hears `webpush` for that device with `endpoint: null`. Any other answer keeps the address.
  Since item 241 the same `push` also sends each named device with an APNs token an alert (below),
  counted once with the Web Push sends against the same allowance.
- `pushToken` (item 241) gives one of this Mac's registered devices an APNs device token and its
  environment, or removes it with `token: null`; it is taken from the Mac only, and for a device
  this Mac did not register it is ignored. An `id` that is no device id, or a token that is
  neither `null` nor a string with a string `env`, closes the socket with 4400 as any malformed
  message does. A token must be lower-case hex of 32 to 255 bytes and `env` `sandbox` or
  `production` (the same rule as `@manut/remote-channel`'s `apnsTargetOk`); any other answers
  `error` with the code `push_token` and keeps nothing. A phone cannot send
  it: its text after `ready` closes it with 4400. The token is kept whether or not sending is on.
  `push` sends each such device `POST /3/device/<token>` on its own environment's host
  (`api.sandbox.push.apple.com` or `api.push.apple.com`) with `apns-push-type: alert`,
  `apns-topic` the app's bundle id (`APNS_TOPIC`), `apns-priority: 10`, `apns-expiration` an hour
  on, `apns-collapse-id: manut-mac` and the body `{"aps":{"alert":{"title":"Your Mac needs you"},
  "sound":"default"}}`. Its `authorization` is `bearer <provider token>`, an ES256 JWT (`kid` the
  key id, `iss` the Team ID, `iat`) signed with the Wrangler secret `APNS_KEY` by one Durable
  Object a key (`ApnsTokenObject`, `apns:<key id>`), which hands every relay the token it holds
  until it is 40 minutes old. Nothing is sent unless `APNS_ENABLED` is `"1"` and the key, its id,
  the Team ID and the topic are all set. A 410 has the token forgotten, if it is still the
  device's token in the environment that answered, and the Mac hears `pushToken` for that device
  with `token: null`. Any other answer keeps it. Since item 242 `pushToken` may also carry
  `start` and `activity`, the app's Live Activity tokens (each absent or `null` for none, and otherwise by the same rule as `token`, or
  the relay answers `push_token` and keeps nothing; a value that is neither a string nor `null`
  closes the socket with 4400). They are kept beside the device token, belong to its environment
  and go with it. Another device token or environment for the device (the app installed again, or
  another build) is a new registration: it keeps none of the old one's starts or holds below, since
  deleting the app ended its activities, only the tokens the relay is done with and the running
  activity's token if `activity` hands it again. An `activity` token the relay already ended, or
  that Apple said is gone, is not taken again: the Mac hands back what it last knew at every
  `ready`. An `activity` of `null` where
  the relay held a token keeps that token but holds it from then, with or without a `start` token
  (the app may give one again later): the relay sends it no update and starts no activity until an
  activity token comes or eight hours from then, since the app hands none while a newer activity's
  token is still to come, and a second start then would show two. The kept token also tells a
  failed end of an older activity that another came since. The same token handed again is that
  activity again, a new one is counted from when it comes and not from the old one's start, and
  the work's end still ends the held one.
- `activity` (item 242) gives the relay two counts: how many chats need the person and how many
  are working, each a whole number from 0 to 999 (anything else closes the socket with 4400). The
  relay never stores them. While APNs is on, each device with a Live Activity token gets one push,
  as `apps/api/src/live-activity.ts` decides: while either count is above zero, an `update` to the
  running activity's token, or with none a `start` with the push-to-start token, once, until the
  started activity's own token comes or eight hours pass; when both are zero, an `end` to the
  running activity, after which the relay is done with that token. Each is `POST
  /3/device/<token>` on the device's environment's host with `apns-push-type: liveactivity`,
  `apns-topic` the bundle id with `.push-type.liveactivity` added, `apns-priority` 10 for a start
  or while someone is needed and 5 otherwise, and a body whose `aps` holds `timestamp` (the
  relay's clock), `event`, `content-state` (`status`: `needs_you`, `working` or `done`, then
  `needsYou` and `working`) and `stale-date` (15 minutes on, never past the activity's eight
  hours, an end's too); an end adds `dismissal-date` (20 minutes on, which may fall past the eight
  hours), and a start adds `attributes-type` (`ManutActivityAttributes`), empty `attributes`,
  `input-push-token: 1` and an alert whose title is the fixed key `Buddy needs you` or `Buddy is
  working`. Nothing else is ever in it. A start shows the Mac's latest counts, with their
  `timestamp`, should newer ones come while it waits for its provider token: it is its activity's
  only push until the app hands that activity's token on. An update and an end show the counts that
  decided them. Only an `activity` that asks for a push counts toward the hour's allowance (section
  9); past it the relay answers `error` with the code `activity_limit` and sends nothing, keeping
  only what needs no push: an activity past its eight hours is done with, and when both counts are
  zero a start still waiting to go is marked not to. A 410 has that token forgotten, and the relay
  is done with it. Any answer but 200 or 410, or no provider token to send with, takes back what
  the push settled: a start no longer holds the next one back, and an end gives its token back
  unless another activity token came meanwhile (even one ended since; a push-to-start token Apple
  said is gone is none), a successor start was sent without a confirmed 410, or the device was
  registered anew. The relay then answers `error` with
  the code `activity_failed`, and the Mac sends its counts again later (five minutes on, holding
  them back until then, as it does after `activity_limit`). An answer is settled only while the
  device is still the registration the push was decided for, its device token in the same
  environment: an answer from an environment the device has left, a 410 included, takes back and
  spends nothing it has now. A start or an update decided for a device the Mac unpairs, switches
  off or registers anew (another device token or environment) before it goes (the relay waits for
  its provider token), an update to an activity token the Mac took away meanwhile, or a start once
  an activity token came meanwhile (an earlier start whose answer was lost went after all, or a
  failed end gave its token back), once a later `activity` said the work is done, even one that
  also ended an activity, was past the allowance or came while the Mac had handed the device no
  token (unless one after it says work goes on), or once the app's
  push-to-start token was replaced (Apple says a replaced one is not to be used), is not sent, and
  the Mac is not told; a start not sent no longer holds the next one back. An end goes all the
  same. `revoke`
  ends a running activity at once (its `dismissal-date` in the past) after the device is
  forgotten, and so does an end decided just before it, whose token `revoke` found spent;
  an activity whose token the relay never had, or whose end does not go then, is not ended by it.
- `hook` (item 109) keeps a webhook address for this Mac: the relay keeps the id and kind under `hooks`, then hands the
  id, kind and secret to the address's own object (`hook:<id>`), which takes them only for this host id and keeps the
  secret only sealed (item 109a); it answers `hook` with the id. When the object does not keep it, the relay undoes what
  it kept. While `HOOKS_ENABLED` is off it answers `error` `hooks_off`; past 20 addresses `hook_limit`; for an address
  another Mac holds `hook_taken`; when the address's object could not be asked, would not keep it or did not answer
  within 30 seconds (twice the Mac's own wait for the answer), and past the hour's allowance of `hook` messages
  (section 9), `hook_failed` (item 109a); each names the id, and the `hook`'s `ask` when it named one (item 109b). The
  Mac takes only the answer naming the `ask` it waits on, so an answer that came late for an earlier `hook` is never
  taken as a later one's; an answer naming no `ask`, which only a relay from before item 109b gives, it takes as that
  relay's answer to the `hook` waiting, as it did then. The same id again with a new secret replaces the secret, and the address's object takes the
  one before it too, kept sealed beside it, until the Mac sends `confirm` naming that `hook`'s `ask` or a delivery
  signed with the new one comes (item 109b): a `hook` answer lost on the way, or one no page showed, leaves the address
  taking the secret its sender still has, until the Mac sends `revert` naming that `ask` and the address goes back to
  the secret before as its only one (item 109c). The one kept beside it is the last secret settled: a secret replaced
  before anybody confirmed it is never kept beside a newer one. None is kept across a change of kind, or when no
  configured key opens the old seal. `hook`, `unhook`, `confirm` and `revert` are handled one at a time, in the order
  they came. A malformed
  `hook`, or one whose `ask` is not 22 base64url characters, closes the socket with 4400.
  A new address is marked as claiming until its object answers (item 109a): `ready` does not list it meanwhile, a
  delivery for it is refused, so its address answers the sender 503 and the sender tries again, and the answer
  (`hook`, or `error` with the id) goes to the Mac's socket as it is then, which may be a newer one than the socket
  that asked. An address whose answer never came (the relay object stopped in that moment) is let go at the relay's
  next alarm, within the hour, as a failed one; no `ready` listed it meanwhile, so the Mac never took it as kept. A
  later `hook` for it is taken as a new address.
- `unhook` lets an address go: it leaves `hooks`, every delivery held for it is dropped, and its object forgets the Mac
  and the secret. An id the Mac does not keep is ignored. Right after `ready`, the Mac sends `unhook` for each listed
  address it no longer keeps, as it revokes devices, and so it does at once for a `hook` answer that comes for an
  address it no longer keeps (item 109b).
- `confirm` (item 109b) says the Mac's person was shown the new secret the Mac gave the address last, or pasted it. It
  names the `ask` of the `hook` that gave that secret, whose answer reached the Mac in time, and only while no later
  `hook` for the address has been kept since, whose secret that page never showed. It is sent once the Workflows page
  has shown a GitHub secret, from an effect after the page committed it to the screen (item 109c; a page closed
  meanwhile showed nobody anything, so that secret is reverted), and once a Stripe secret the person pasted is kept, or
  its answer was lost (item 109c). The relay passes it to the address's object, which settles the secret only when its
  claim is the one that `ask` made and its seal opens (opened, not only matched by its key's tag), and then no longer
  takes the secret before it; only that answer (200) says the seal opens, so a `confirm` sent again after a key was lost
  leaves the card asking. A new secret not yet settled whose seal does not open is answered 503 (item 109c), so it
  settles once a key opens it. The relay answers `confirmed` with the id and the `ask`: at once for an id the Mac does
  not keep or whose first claim is still out, and otherwise once the object gave an answer no try again changes (200,
  400, 404 or 409, item 109c). A `confirm` the object did not answer or answered 503, or that came past the hour's
  allowance or while webhooks are off, gets no answer: the Mac keeps it in the app's storage, across a quit (item 109c),
  and sends it again at each `ready` that lists the address, before its next `hook` for that address, and on a timer
  while the link stays up (after a minute, then twice as long each time up to an hour, starting over at each `ready`),
  until it hears `confirmed`. Each one that reaches an object counts against the hour's allowance of `hook` messages
  (section 9). A malformed one, or one with no `ask`, closes the socket with 4400.
- `revert` (item 109c) says no page showed the new GitHub secret the Mac gave the address under that `ask`: the
  `hook`'s answer was lost (no answer in time, the socket gone, `hook_failed`), the Workflows page closed before it
  showed it, or an earlier run of the app left it so. Nobody holds that secret, so no delivery will ever be signed with
  it, while GitHub goes on signing with the one before. A Stripe secret whose answer was lost is confirmed instead,
  since the person pasted it from Stripe. The relay passes it to the address's object, which puts the secret before
  back as the address's only secret when its claim is the one that `ask` made and still unsettled; for any other claim
  (none, one settled, or a newer `hook`'s) there is nothing to undo, and it answers 200. It answers 409 for another
  Mac's address, and for that `ask`'s secret with no secret before kept to go back to, whose card asks for a secret
  meanwhile. The relay answers `reverted` as it answers `confirmed`: at once for an id the Mac does not keep or whose
  first claim is still out, and otherwise after a 200, 400 or 409, but not after a 404, which an object still running
  code from before item 109c gives for a path it does not know. The Mac keeps and sends it again as it does a
  `confirm`, and it counts against the same allowance. A malformed one closes the socket with 4400. It leaves the
  relay's `unreadable` mark as it is: the object tells the relay at its next delivery or daily check should that change.
  A relay from before item 109c ignores it, as it ignores any message it does not know, so the Mac sends it again on
  its timer, at most once an hour after the first hour, until a relay that knows it answers.
- Once a day each address's object asks the relay object of its Mac whether it still keeps the address, saying too
  whether its card should ask for a secret (item 109b; an internal call, never on a socket): when the secret its sender
  is known to hold opens under no configured key, which is its seal once settled, and while a new secret is not yet
  confirmed the secret before it, missing when it opened under no key as the new one came (items 109b, 109c). The
  object opens the claim it holds then, at the daily check as at a delivery (item 109c). The relay answers 410 for an
  address it does not keep, and the object forgets it only on that answer: a release that never arrived (the relay
  forgot the Mac after 30 days, or the release failed) leaves an address for at most a day while the relay answers, and
  a day more for each daily check it does not. A 404 is no such answer: a
  relay object still running code from before item 109b gives it for a path it does not know, and the address stays. A
  delivery asks the same once that state changes. While webhooks are off the relay answers 503, which leaves the address
  as it is. A change is kept with the address under `hooks` and sent to the Mac as `unreadable`, the whole list. A `hook`
  that replaces a secret leaves the mark as it is, since an answer that came late showed nobody the new secret; the mark
  goes once the object answers a `confirm` with 200, or says its secret opens.
- A delivery the address's object checked is kept as `held:<address>:<delivery id>` for 24 hours, at most 10 for an
  address (the oldest go first), and sent as `delivery` at once while the Mac's socket is up, and again after each
  `ready`, oldest first, until the Mac sends `taken` for it. Nothing is held for an address still being claimed (see
  `hook`), and while webhooks are off nothing is held or sent.

## 6. A phone's socket

1. The phone opens `/relay/v1/hosts/<hostID>/phone` with the host id from its grant.
2. Its first message is `hello`, with its device id and its device token.
3. The relay checks that the device is registered and that the SHA-256 of the 32 token bytes equals
   the registered hash, compared in constant time. If not, it closes the socket with 4401, and the Mac
   hears nothing (GS-41-AC04).
4. If the Mac can take the phone, the relay picks a stream number, sends the Mac `open` with the
   stream and the device, then sends the phone `ready`. The Mac can take a phone when its socket is
   open and its last status is `available`, or when it has sent none. Otherwise the relay sends the
   phone `host` (section 8) and closes the socket with 4404.
5. After `ready`, binary messages flow both ways (section 7). The phone starts TLS-PSK only after
   `ready`, so the inner handshake is the first thing on the stream (A0.2, A6).

The rules:

- After `hello`, the phone sends nothing until `ready` or a close.
- A first message that is not a readable `hello`, or no valid `hello` within 10 seconds of the
  upgrade, closes the socket with 4401. The `ping` keepalive is never a first message (section 11).
- After `ready`, a phone sends only binary messages, of at most 65,532 bytes each (section 9),
  besides the `ping` keepalive. Any other text message closes its socket with 4400.
- The Mac never takes a phone's identity from `open`. The phone proves who it is inside the
  session, with its own hello to the Mac's relay listener (A5a), so the device in `open` is only
  bookkeeping (RT-9).
- A device has one socket. When a newer socket says `hello` for the same device, the older one closes
  with 4409, and the Mac gets `close` for the old stream, with the reason `replaced`, before `open`
  for the new one. Two copies of one phone therefore keep replacing each other, which is the only
  sign of a copied device that the relay can give (RT-4).
- When a phone socket with a stream closes, for any reason other than the Mac's own `close`, the
  relay sends the Mac `close` with that stream.
- After `ready`, the relay sends a phone only binary messages, except for one `host` message just
  before it closes the socket with 4404.

## 7. Streams and frames

- A stream is one phone socket's session. The relay numbers it with a random 32-bit value that no
  open stream on that object is using.
- Between the Mac and the relay, in both directions, a binary message is a stream frame: the stream
  number as 4 big-endian bytes, then the payload. Between a phone and the relay, a binary message is
  the payload alone. The relay adds the stream number on the way to the Mac and removes it on the way
  to the phone.
- For example, stream `0x01020304` (16,909,060) with the payload `09 08` is the frame
  `01 02 03 04 09 08`. A frame may have an empty payload, and carries at most 65,532 payload bytes,
  in either direction (section 9).
- The relay sends the Mac `open` for a stream before it forwards the first byte on it.
- The relay keeps the order of a stream's messages. It never splits, joins or reads a payload.

## 8. What a phone is told when the Mac cannot take it

| The Mac | The `host` message the phone gets, before close 4404 |
| --- | --- |
| Its socket is open and its last status is `paused`, `sleeping` or `off` | That state, with that status's `at` |
| It has no socket, and its last status is `paused`, `sleeping` or `off` | That state, with that status's `at` |
| It has no socket, and its last status is `available`, or it never sent one | `offline`, with `at` set to when the relay last saw the Mac, or with no `at` if it never has |

- The relay last saw the Mac at its `hello`, when its socket closed, and at each alarm while its
  socket is open (`lastHostSeen`).
- A `status` of `off` also closes every phone socket, each after a `host` message with the state
  `off` (GS-41-AC06).
- When the Mac's socket closes, other than by being replaced, every phone socket gets the `host`
  message the table gives, then closes with 4404.
- `paused` and `sleeping` change only what a new phone is told. While it is paused, the Mac drops its
  relayed sessions itself (A5a), and its paused notice inside the session reaches the phone first.
- `at` is informational. No state says that the Mac stopped or that the relay can wake it (RT-20).

## 9. Limits

These values are provisional until the owner sets final ones (D12, gate G9). They follow the
threat model's rows RT-1 and RT-2 and its section 6.

| Limit | Value | When it is reached |
| --- | --- | --- |
| Message size, text or binary, on every hop | 65,536 bytes. Because the relay adds or removes the 4-byte stream number, a stream carries at most 65,532 payload bytes per message, in either direction | The relay closes with 4413 a socket that sends a message it could not forward within 65,536 bytes: over 65,536 bytes from the Mac, or over 65,532 bytes from a phone. The Mac and the phone may each refuse any message over 65,536 bytes |
| Time to authenticate | 10 seconds from the upgrade | 4401 |
| Unauthenticated sockets per object, Mac and phone sockets together | 4 from one source group, 16 in all | The upgrade gets 429 |
| Registered devices per Mac | 8 | `error` with the code `device_limit` |
| Phone sockets per Mac | 8 | A further phone's `hello` gets close 4429 |
| Bytes per Mac per UTC day, counting every message the object receives on an authenticated socket, so a stranger who knows the host id cannot spend it | 1 GiB (1,073,741,824 bytes), counted approximately | Every phone socket closes with 4429, and each new phone's `hello` gets 4429 until the next UTC day. The Mac's socket stays open |
| `push` messages sent on per Mac (item 78d) | 30 per clock hour, counted only for a `push` that names at least one device with a push address while the key is set, or since item 241 with an APNs token while APNs is on | `error` with the code `push_limit`, and nothing is sent |
| `activity` messages sent on per Mac (item 242) | 240 per clock hour, counted only for an `activity` that asks for a push: APNs is on and some device's Live Activity tokens ask for a start, an update or an end. The Mac sends one when its counts change, at most every 15 seconds, and again every ten minutes while work goes on | `error` with the code `activity_limit`; nothing is sent, and only what needs no push is kept (an activity past its eight hours done with, a waiting start marked not to go) |
| `hook` messages per Mac (item 109a) | 30 per clock hour, counting every `hook` while webhooks are on, and every `confirm` or `revert` that reaches an address's object (items 109b, 109c), since each costs a call there; no `unhook`. A Mac sends a `hook` only when its person makes a GitHub address, gives one a new secret or pastes Stripe's, and a `confirm` or a `revert` once for each new secret, sent again only until the relay acknowledges it. So its person can make all 20 GitHub addresses in an hour (a `hook` each) and try some again, or 15 Stripe ones (a `hook` and a `confirm` each, when the secret is pasted); the rest wait for the next hour | A `hook` gets `error` with the code `hook_failed`, naming the address, and its object is not asked. The Mac's card says to try again, and after many tries to wait for the next hour (item 109b). A `confirm` or `revert` gets no answer, so the Mac sends it again at its next `ready` or on its timer, at most once an hour after the first hour (item 109c); the object meanwhile goes on taking the secret before |
| Mac socket upgrades | 10 per 60 seconds per source group | 429 |
| Phone socket upgrades | 60 per 60 seconds per source group | 429 |
| Stored state | Deleted once no Mac socket is open and the relay last saw the Mac more than 30 days ago. Byte counts older than two days are pruned | The object forgets the Mac's key, devices and status |

A source group is one IPv4 address, or one IPv6 /64 prefix, never a whole IPv6 address (RT-1).

**The kill switch.** Every relay route answers 503 `{"error":"relay_disabled"}` unless the
environment's `RELAY_ENABLED` is exactly `"1"`. A relay that finds itself switched off while a socket
is open closes that socket with 4503.

## 10. Close codes

| Code | Swift (`RemoteRelayCloseCode`) | Meaning |
| --- | --- | --- |
| 1000 | | A normal close: the Mac closed the stream, or a side stopped |
| 4400 | `badRequest` | After authentication, a message the relay knows but cannot read |
| 4401 | `unauthenticated` | Authentication failed or did not finish within 10 seconds: an unreadable `hello`, a key that does not hash to the host id, a bad signature, an unknown device or a wrong token |
| 4403 | `revoked` | The Mac revoked this device, or changed its token |
| 4404 | `hostUnavailable` | The Mac cannot take the phone. A `host` message came first |
| 4409 | `replaced` | A newer socket took over: the Mac's, or this device's |
| 4413 | `tooLarge` | A message over the size limit: 65,536 bytes from the Mac, 65,532 bytes from a phone |
| 4429 | `overBudget` | The daily byte budget is spent, or the phone socket limit is reached |
| 4503 | `disabled` | The kill switch went off while the socket was open |

A close may carry a short reason text. Receivers act on the code alone.

The relay sends the Mac ten `error` codes: `device_limit`; since item 78d `push_address` and
`push_limit`; since item 241 `push_token`; since item 242 `activity_limit` and `activity_failed`; and since item 109 `hooks_off`, `hook_limit`, `hook_taken` and `hook_failed`, each naming the address
(section 5). The `reason` in a `close` sent to the Mac
is `closed`, `replaced`, `revoked`, `too_large`, `over_budget`, `disabled` or `off`, and is only for
the log: the Mac treats a reason it does not know as `closed`.

## 11. Keepalives

The relay answers the text message `ping` with the text message `pong`, without waking the object
(A4b). Either side may also send WebSocket ping frames, which the other answers with pong frames, as
RFC 6455 requires. `ping` and `pong` are not JSON, and a receiver skips them before it decodes a
message. Either socket may send `ping` at any time, before `ready` included: it never counts as a
first message, or as a text message that sections 5 and 6 refuse.

## 12. The grant

A phone learns the relay's address and its credentials only inside the end-to-end session, in the
Mac's welcome (A5b). The grant (`RemoteRelayGrant`) holds:

- `url`: the relay's base URL, an origin that is always `wss://` (a Debug build may use `ws://` to a
  private address, A5b). The phone adds the route from section 3.
- `hostID`: the Mac's host id.
- `deviceToken`: this phone's 32-byte device token.

The grant is not a relay message. It is JSON inside the session, written by Swift's own encoding, so
its `deviceToken` is standard base64. The relay never sees the grant: it sees the token only in the
phone's `hello`, inside the outer TLS, and keeps only its hash.

The Mac puts a grant in a welcome only while its relay socket is ready, and only after it has sent
that device's `device` message on it. The relay never acknowledges `device`, and a phone that dials
before its device is registered is refused with 4401, which costs it the relay until its next LAN
welcome (A6).

A phone decodes a grant whole or not at all. If any field is missing or malformed (an unreadable
address, a host id that is not 43 base64url characters, or a token that is not 32 bytes), the
grant's address becomes one that no relay check accepts. The phone then never dials it, keeps its
LAN path, and takes a fresh grant from the Mac's next welcome. A printed or logged grant, and a
printed or logged phone `hello`, show the token as `redacted` (RT-4).

## 13. Receiving

- **The Mac and the phone** ignore a message whose `t` they do not know, whose `v` is not 1, or that
  lacks a required field or carries one they cannot read. In Swift, that message decodes as
  `unknown`. A missing or unreadable optional field takes its default.
- **The relay** follows sections 5 and 6. From the Mac, it ignores unknown types and versions, and
  closes the socket with 4400 on a message it knows but cannot read. From a phone, anything but a
  readable `hello` first closes the socket with 4401, and a text message after `ready` closes it with
  4400. The `ping` keepalive is the one exception to both (section 11).

## 14. What the relay keeps and logs

The relay object keeps only what the threat model's section 6 lists: `hostKey`, `devices` (each
with its token hash, since item 78d its push address, `webPush`, since item 241 its APNs token
and environment, `pushToken` and `pushEnv`, and since item 242 its Live Activity tokens, `liveStart`
and `liveToken`, when that activity began, `liveSince`, when the relay decided a start whose
activity's token has not come, `livePushed`, when an `activity` said the work was done while that
start waited, `liveDone`, when the Mac took the activity token away, `liveHeld`, the last four
tokens the relay is done with, `liveSpent`, and the last activity token it was done with,
`liveEnded`), `status`,
`lastHostSeen`,
`usage:<YYYY-MM-DD>` and, since item 78d, `pushes` (the clock hour and how many `push` messages it
sent on in it); since item 109, `hooks` (each webhook address's id and kind, never its secret, since item 109a
whether its first claim is still out, and since item 109b whether its object said its seal opens under no configured
key) and `held:<address>:<id>` (a delivery's address, id, event and time, never a word of it); and since item 109a
`hookAsks` (the clock hour and how many `hook` messages it took in it); and since item 242 `activities` (the
clock hour and how many `activity` messages it sent on in it), never the counts an `activity` carried.
An address's secret, sealed with the vault's
key, and since item 109b the one before a new secret until the Mac confirms or reverts it (item 109c), the delivery ids it took (at most
10,000 at once, and at most 100 taken in a clock hour, item 109b), when it last wrote itself into the index below, and
whether it last told the relay that its seal does not open are its own object's (`apps/api/src/hook-object.ts`), which
forgets them when the Mac lets the address go; the index of
addresses the operator's re-seal walks (`apps/api/src/hook-index.ts`) keeps their ids alone. It never stores a raw token, a nonce, a signature, a byte of a session or a push's
signed token: Web Push's lives only in the isolate's memory, and since item 241 the APNs provider token is kept by
its own object (`ApnsTokenObject`, `apns:<key id>`) with when it was signed, the key and team ids and the key's public
half, never the key, and is used for at most 40 minutes. It logs no push address and no APNs token.

Besides storage, each socket carries an attachment that lives only as long as the socket. While a
socket waits to authenticate, its attachment holds that socket's nonce, the host id and the
Worker's digest of the upgrade's source group (section 9), never the address itself. All three are
dropped when the socket authenticates.

The relay logs nothing that contains a key, a token, a token hash, a nonce, a signature or the
bytes of a frame (A4b, A4c).

## 15. Test vectors

[`apps/api/test/fixtures/relay-v1-vectors.json`](../apps/api/test/fixtures/relay-v1-vectors.json) holds:

- `wire`: the version, the message size limit, the stream header size, the payload limit and the
  token length.
- `closeCodes`: every close code under its Swift name, so the Worker and the apps cannot disagree on
  a number unnoticed.
- `httpErrors`: the answers a relay route gives before an upgrade (section 3).
- `hostKey`: a P-256 key as a JWK private key (`privateJwk`), its X9.63 public key, and its host id.
- `hostChallenge`: a nonce, the exact string the Mac signs for it, and a valid raw signature.
- `deviceToken`: a device id, a 32-byte token and the token's hash.
- `streamFrames`: stream frames in hex, one with a stream number above 2^31 and one with an empty
  payload.
- `messages`: one example of every message, grouped by direction. The Mac's `hello` carries the
  challenge's signature, so it doubles as a recorded hello for the replay test (A4b), and the phone's
  `hello` carries the token whose hash the `device` example registers.

**Every key, token, nonce and signature in that file is test-only.** They were generated once with
CryptoKit for these vectors and sign nothing outside the tests. No build uses them. The private key
is a JWK so that WebCrypto can import it (`importKey("jwk", ...)`).

## 16. Versions

This is version 1: paths under `/relay/v1/`, and `"v":1` in every message. A new message type or a
new optional field can join version 1, because an older peer ignores both. Any other change needs
version 2, under `/relay/v2/`, served beside version 1 for as long as older builds remain.
