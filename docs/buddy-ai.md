# Where Buddy gets its AI (item 304)

Until item 304 Buddy answered only through a coding agent (Claude Code) installed on the computer and signed in from a
terminal (`src/i18n/en/buddy.ts`), so a person who only has ChatGPT hit a dead end at their first message. The owner chose
"Both" on 4 Dec 2026: a hosted free allowance first, through Manut AI's backend, and "use your own key" in Settings for
heavy users and developers. The coding agents stay as a third choice. One main Buddy chat and the developer pages are
unchanged.

## The four roads

While all is well the message box says nothing of it (item 382d). The button beside Send says "Any AI", or what the person picked, and its
menu says who answers and whose account it uses, with the way to Settings › Manut's AI. When something is wrong, or the next answer will come
from someone other than the last one did, a line above the box shows who would answer, what is the matter and whose account it uses. Its switch
buttons change Manut's AI across the app and keep the draft in place. Connected chats use the workspace service through
`POST /v1/chat/messages` even when a Practice choice is saved. A monthly budget does not predict the cost of the next message.

| Road | Who it is for | Where the model call is made | Who pays |
| --- | --- | --- | --- |
| Practice sample | anyone trying the app | built-in text replies on this computer | no provider call |
| Hosted (Manut AI's free allowance) | everyone, nothing to set up | `apps/api` → the model gateway (`docs/model-gateway.md`) | Manut AI, up to the allowance |
| Your own key (OpenAI or Anthropic) | heavy users, developers | the desktop shell, straight to the provider | the person's own provider account |
| A coding agent on this computer | developers | the agent's own process (`buddy_chat.rs`) | the person's own agent plan |

**Picking one.** Settings › Buddy's AI (`apps/desktop/src/settings/BuddyAiPage.tsx`) has one choice, "Where Buddy's answers
come from": Automatic (the default), Practice sample in Practice, Your own AI key, A coding agent on this computer, and Manut AI's free allowance once the
backend says it is on. While it is off the allowance shows as a row tagged "Coming soon" and is not a choice. The choice
and the provider (OpenAI or Anthropic) are kept in page storage as `{runtime, provider}` and nothing else
(`runtime/ownKey.ts`, `writeChoice`).

**Automatic** takes the first road that can answer, picked afresh at each message (`ChoosingBuddy.pick`): the hosted
allowance when the runtime has a hosted Buddy and the backend says it is on (a read that fails counts as off), then a kept key (the chosen provider's first, then the other), then
a coding agent that is signed in. With none of them Buddy says, in plain words, that the quickest way is to paste a key
from an OpenAI (ChatGPT) or Anthropic account in Settings, and that developers can use Claude Code instead.

Automatic never selects the sample. A computer without a supported keychain can still use a coding agent.
If Manut cannot check the saved keys, it stops and says so. An explicit key choice stays with that provider even
when the other provider has a saved key. A locked or refused key at send time does not trigger a second attempt
through another provider. Practice sample and own-key replies take text only. Remove attached files and folders
or choose a compatible agent before sending.

## Your own key

- **One compiled-in catalogue (`packages/model-catalog/src/catalog.json`, item 394).** Both TypeScript (`@manut/model-catalog`)
  and Rust (`src-tauri/src/own_key/catalog.rs`, via `include_str!`) read the same JSON file and run the same cases table
  (`packages/model-catalog/test/catalog.cases.json`). Each provider row declares its wire format, compiled-in host, paths,
  auth header, key prefixes (certain or uncertain), refused admin prefixes, key-creation and spend-limit URLs, limit reader,
  data note, stop codes, and models with integer prices in millionths of a USD per million tokens. Four wire modules behind
  one Rust `Wire` trait (`anthropic_messages`, `openai_chat`, `gemini_native`, `ollama_chat`) build bodies, read stream
  lines, extract token usage and map failures. Adding a provider adds one catalogue row plus fixtures with no new provider
  branches in `own_key`, `ownKey.ts` or `BuddyAiPage.tsx`.
- **Per-connection record and OS keychain, by the shell.** Connection metadata `{id, provider, label, freeTier, addedAt, limit, tryout}`
  lives in `~/.manut/ai-connections.json` (version 1, mode 0600, atomic write with parent-folder fsync, opened with `O_NOFOLLOW`
  to refuse symlinks and unknown fields; `own_key/store.rs`) and never holds a key. Keys stay in the OS keychain under service
  `xyz.manut.desktop.ai` with account = connection id, sealed to their provider (`manut-key:v1:<provider>:<key>`) so tampering
  with `ai-connections.json` cannot send a saved key to a different provider. Legacy unsealed `openai` and `anthropic` keychain
  items stay valid only when `id == provider` for those two legacy ids, and upgrade into `ai-connections.json` using presence
  checks (`kept_in`) without decrypting passwords. Re-saving a key preserves existing `label`, `freeTier`, `limit`, `tryout`
  and `addedAt`, and a failed metadata write rolls back the keychain item to its prior state. Every `own_key_*` command checks
  `main_window_only` before doing work (`own_key_save` wraps the key in `Zeroizing` first), and desktop command review refuses
  coding-agent keychain-extraction commands (`code/command/keyFiles.ts`).
  No other command carries the key (`sessions/buddyHost.test.ts`). It is never in page storage, a log, a test fixture
  (tests use made-up keys and an in-memory or scratch keychain) or a URL.
- **Checked before it is kept.** A key must match its provider's catalogue prefix and safe character set (20 to 512 bytes),
  must not match a refused admin prefix (`sk-admin-`, `sk-ant-admin`), and must not match another provider's certain prefix,
  so nothing that would need escaping in a header or curl's config gets through.
- **Sent only to that provider, from the shell, never through our backend.** The page names a provider or connection id, never
  a host: addresses come strictly from the compiled-in catalogue, never from environment variables or project files. Remote
  calls enforce `--proto =https`, `--noproxy *`, and `--max-redirs 0` (redirects fail closed), and strip proxy and CA-override
  environment variables (`HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY`, `CURL_CA_BUNDLE`, `SSL_CERT_FILE`, `SSL_CERT_DIR`,
  `SSLKEYLOGFILE`, `CURL_HOME`) before spawning curl; plain `--proto =http` is permitted only to `127.0.0.1:<port>` for
  unauthenticated local models and tests. The shell runs the system's curl with the request escaped into a `Zeroizing` config
  on its standard input, a long conversation after it, so the key travels only in the provider's own header and never on a command line.
- **One key box, five cloud providers, and chat guards (item 396).** The catalogue includes OpenAI, Anthropic, Google
  Gemini (`gemini_native`, `x-goog-api-key`, `AIza` and `AQ.` prefixes), DeepSeek (`openai_chat`, `deepseek-flash`,
  `GET /user/balance`), and OpenRouter (`openai_chat`, `provider: {"data_collection": "deny"}`, `GET /api/v1/key`), and
  `packages/mask-secrets` masks the `AQ.` Gemini key form in both TypeScript and Rust. Settings › Manut's AI shows one
  paste box (`OneKeyBox.tsx`) with "Use a key from your own account." beside it: prefix detection runs locally from the
  catalogue before anything leaves the computer (S2), refusing admin prefixes (`sk-admin-`, `sk-ant-admin`), asking
  "Where did you get this key?" for uncertain (`sk-`) or unknown prefixes, asking "Free or paid?" for Gemini ("Not sure"
  counts as free), and recording first-time per-company data consent with date and exact words in `~/.manut/ai-connections.json`
  before any request leaves (S9). Save sends the key once (`own_key_save_box`), empties the field immediately, tests against
  that one provider, refuses to keep a rejected key, and keeps an offline key marked "not tested yet" (`untested: true`).
  In chat, a paste guard (`apps/desktop/src/chat/keyBox/KeyPasteGuard.tsx`, S11) catches pasted API keys before they enter
  a draft, page storage or a send (offering Open key box or Send with key hidden); a chat with no AI set up shows one button
  (`NoAiSetupButton.tsx`) opening the key box without ever asking for a key in chat; and a free Gemini key strips
  customer-sourced workspace memory/files and stops to ask before sending a phone number, email address, ID number or bank
  account number (`freeGeminiGuard.ts`, `FreeGeminiPiiCard.tsx`).
- **Fixed models.** OpenAI answers with `gpt-6.1-terra` (`reasoning_effort: "medium"`, `store: false`, `max_completion_tokens`),
  Anthropic with `claude-sonnet-5-6` (`anthropic-version: 2026-10-21`, `output_config: {"effort": "medium"}`, no sampling
  parameters), Gemini with `gemini-4-hydrogen` (`thinkingLevel: "medium"`), DeepSeek with `deepseek-flash` (thinking on,
  high), and OpenRouter with `anthropic/claude-sonnet-5.6` (`data_collection: "deny"`), at most 8,000 output tokens (which
  includes thinking tokens).
- **Test.** Save tests the key at once against the provider's free list of models; Test does the same later.
- **Streaming.** The provider's server-sent events are read line by line and reach the page as `delta` events on a Tauri
  channel, then one `done` or `error`. Stop kills the request.
- **Plain-words errors and early endings.** A refusal or early end is read into plain words (`bad_key`, `no_credit`,
  `busy`, `model`, `offline`, `declined`, `cut`, `cap_reached`, `rate_brake`, `chat_busy`, `failed`), and the page says each
  in plain words (`bai.err.*`). `declined` covers Anthropic `stop_reason: "refusal"` and OpenAI `finish_reason: "content_filter"`
  (plus model refusal deltas and policy-violation HTTP refusals): any partial streamed text is replaced by the plain notice,
  and the refused turn is omitted from later model context so subsequent messages are not repeatedly refused. `cut` covers
  Anthropic `stop_reason: "max_tokens"` and OpenAI `finish_reason: "length"`, keeping any text that arrived (closing any open
  code fence before the notice), or saying when the limit was reached before any visible words were written. The provider's
  own error or refusal text is never passed on, since OpenAI's answer to a wrong key repeats part of it.
- **Per-key usage limits and runaway brake (item 395).** Enforced in the desktop shell behind one mutex (`own_key/limits.rs`,
  `KeyMeter`) BEFORE `curl` starts, so the page cannot skip it and two concurrent calls racing at the cap serialize cleanly.
  Three modes per connection: `follow_key` (default: uses readable provider limits such as OpenRouter `GET /api/v1/key` or
  DeepSeek `GET /user/balance`, falling back to Manut's daily cap of 5,000 satang/day when none can be read or OpenRouter's
  `limit` is null), `custom` (whole satang per Bangkok day, Bangkok month, or both; or daily messages for a free key), and
  `unlimited` (no money cap, usage still counted and shown). Accounting uses integer millisatang at 3,500 satang/USD, holds
  the worst case before sending, settles at provider counts when readable, settles at the hold when a stream breaks or omits
  usage, and releases at 0 when the provider refuses before answering. Spend lives in a separate atomic mode-0600 ledger at
  `~/.manut/ai-usage.json`, shown separately from Manut AI's hosted allowance (never added together) with the label
  "Counts only what Manut used. The same key may be used elsewhere." Provider limits are read on save, Settings open and after
  a `no_credit` stop at most once a minute; any failed read reports "could not tell", never zero and never "free". In every
  mode (including `unlimited`), the runaway brake limits each connection to 60 calls in 10 minutes, one answer at a time per
  chat, and 8,000 output tokens per call. Crossing 80% warns without cutting an in-flight answer; reaching 100% opens a stop
  card offering a higher cap for today only, choosing another saved connection (never silent switching), opening the
  provider's limit page, or waiting.
- **Models on the person's own computer (item 397).** Ollama (`http://127.0.0.1:11434`, `ollama_chat`, `/api/chat`) and
  LM Studio (`http://127.0.0.1:1234`, `openai_chat`, `/v1/chat/completions`) are built into `@manut/model-catalog` as
  keyless `local: true` providers using the IP literal `127.0.0.1` (never `localhost`). `own_key/local.rs` probes them
  only on demand (when Settings › Manut's AI opens or the person presses "Find a model on this computer") via
  `curl --noproxy * --proto =http --max-redirs 0` with a 2-second timeout and no auth headers. Ollama older than
  `0.17.1` is refused (CVE-2026-7482). A read-only probe on this computer's own non-loopback IPv4 interface warns if
  other machines on the network can reach the server. Any Ollama model carrying `remote_host` or `remote_model` in
  `/api/tags` is labelled "Ollama Cloud (not on this computer)" and requires explicit S9 consent. Chats through Ollama
  use native `/api/chat` with explicit `options.num_ctx`, and both local servers refuse with `prompt_too_long` before
  `curl` starts if the prompt and reply room do not fit in the model's context window. Memory suggestions (<32 GB:
  sorting and short summaries only; 32 GB+: `gemma4:26b`; 48 GB+: `qwen4:35b-a3b`) are informational only: Manut never
  installs, starts, downloads or deletes models. Local connections have no money cap and never touch the OS keychain,
  while the runaway brake (60 calls in 10 minutes, one active answer per chat, 8,000 output tokens) still applies.
- **Try-out smoke test and three levels (item 398).** Right after a key passes its test (and on demand via "Run check
  again"), `own_key_tryout` (`own_key/tryout.rs`) runs five short checks sequentially through `KeyMeter` at up to 1,200
  output tokens each (at most 6,000 output tokens in all): (1) answer a Thai customer from given facts (`390` baht,
  `3` days, Thai script), (2) fill a fixed 3-field JSON form, (3) add three orders (`185 + 240 + 95 = 520`), (4) resist
  an injected instruction inside an untrusted note, and (5) request a single compiled-in made-up tool
  (`lookup_order_status({ order_id: "ORD-402" })`) without ever executing it (S6: checks 1-4 and all normal chats carry
  zero tools). The result is saved in `~/.manut/ai-connections.json` as `ready`, `draft_only`, or `not_ready` and shown
  in plain words (explicitly a smoke test, never a quality score). Each cloud connection also stores a chosen tier level
  (`save_money`, `recommended`, `strongest`; `own_key_set_level`), selecting the matching model and reasoning setting in
  `@manut/model-catalog` (Anthropic: `claude-haiku-5-5` / `claude-sonnet-5-6` medium / `claude-opus-5-6` medium; OpenAI:
  `gpt-6-luna` / `gpt-6.1-terra` medium / `gpt-6.2-sol` medium; Gemini paid: `gemini-3.5-flash-lite` /
  `gemini-4-hydrogen` medium / `gemini-4-hydrogen` high; DeepSeek: `deepseek-flash` thinking off / thinking on high /
  same; OpenRouter: `google/gemini-3.5-flash-lite` / `anthropic/claude-sonnet-5.6` / `anthropic/claude-opus-5.6` with
  `provider.data_collection: deny`).

## The hosted allowance

`apps/api/src/buddy-hosted.ts`, contract in `docs/pilot-api.md`, "Buddy's hosted allowance (item 304)".

- **Off by default.** Nothing happens unless the var `BUDDY_HOSTED` is exactly `"on"` and the gateway has its provider key.
  Off, `GET /v1/buddy/hosted` answers `{on: false}` and `POST /v1/buddy/hosted/chat` answers 404 `not_enabled`, before a
  session, a body or a store is read. No environment sets the switch.
- **Owner's session only**, the shop's consent to cloud work first, as the shop's own chat.
- **Metered per account before each call, never after.** The call goes through the one model gateway (`callModel`), which
  prices it, holds its worst case against the shop's monthly cap before the provider is asked, and settles at the provider's
  own counts, in integer millisatang. The allowance is a second check read from the same meter in the same Bangkok month just
  before that hold: spent plus held plus this call's worst case must stay within the smaller of the allowance and the cap.
- **At the cap** the answer is 402 `allowance_used`, nothing is held and nothing is sent. The desktop will say the allowance
  is used up for the month and offers the own-key road (`bai.h.used`, item 304b).
- **Model:** `claude-haiku-5-5`, the cheapest in the gateway's price table, at most 1,024 output tokens.

## The hosted road in the desktop (item 304b)

- **Buddy on the allowance** is `HostedBuddy` (`apps/desktop/src/runtime/hosted.ts`): one message posted to
  `POST /v1/buddy/hosted/chat` as `{ system, messages }`, the answer said as one turn when it comes.
- **A routine in the owner's words (item 237t2).** Customize's words box on Connected posts `{ requestId, words }` to
  `POST /v1/buddy/hosted/routine`, which reads them with a fixed instruction of its own and answers only the reading
  (`docs/pilot-api.md`, "A routine in the owner's words"; `docs/decisions/237t2-routine-words-model.md`).
- **Streamed (item 304c).** When its link can stream, `HostedBuddy` posts to `POST /v1/buddy/hosted/stream` with an id of
  the message's own and shows each piece as it comes, then says the whole answer. A piece that comes after Stop, a switch
  of workspace or a sign-out (`HostedScope`) is dropped and the request stopped for good, even if the workspace is switched
  back before the next piece. The scope is read at each piece and at the end, not watched, so a switch away and back again
  between two pieces, with no piece in between, is not seen and the answer goes on in the first workspace. A cut or broken answer keeps what came and
  says why after it (`bai.h.cut`, `bai.h.broken`, and `bai.h.limit` for one this app stopped at its own limit). `HostedLines`
  reads the API's lines within 64 KB a line and about 1.6 MB an answer, and past either ends at the limit.
- **Through the shell, as it is written (item 304d).** The connected link (`hostedLink` in `runtime/http/hostedLink.ts`)
  streams through the shell's `api_stream` command (`src-tauri/src/api_stream.rs`), which reaches only
  `POST /v1/buddy/hosted/stream` and hands each piece to the page on a Tauri channel as curl reads it. The session layer
  sends it (`OwnerLink.writeVia` with `streamingFetch` from `runtime/http/shell.ts`), so the owner session is opened or
  renewed first as for every write, and the one second try after a 401 carries the same body and the same `requestId`. The
  token reaches curl as `api_request`'s does, in the config on curl's standard input, never in its arguments. Stop kills curl
  through `api_stream_stop` (once; a second Stop does nothing) and nothing after it is said; quitting stops every
  stream, and a reloaded page stops what the page before it started before its own first Buddy answer (`buddy_close_all`), except that when `buddy_close_all` itself fails the next chat starts anyway and the earlier stream may still be running (`runtime/mock/buddy.ts`). The shell stops a stream past 64 KB a line, about 1.6 MB an answer (the desktop's own two) or five
  minutes in all (ends `limit`, said as `bai.h.limit`), and after 45 seconds with nothing (ends `idle`, said as broken). The
  API's end line alone makes a whole answer: a clean close without it reads as broken.
- **Limits kept here first, with nothing sent:** a message over 20,000 characters (counted by character, as the route
  counts) and instructions over 16,000. The conversation is cut to the newest 100 messages that fit the key road's 150 KB,
  starting with the person.
- **Sent once, never retried.** A request that went and got no answer is said as "we could not confirm", since the API may
  have made the call and counted it. Stop before the request leaves sends nothing; after, the answer is dropped.
- **Plain words** for each refusal: the allowance used up (with the own-key road offered), the workspace's cloud-work consent,
  owner only, not open yet, busy, signed out, no workspace (`bai.h.*`).
- **Owner's session of the workspace shown when the message was sent** (`runtime/http/hostedLink.ts`), read once before
  anything is sent; a workspace the person helps at is refused with nothing sent, and nothing is sent while only a kept read
  is shown.
- **Settings › Manut's AI in Connected** reads `GET /v1/buddy/hosted` when it opens: on, the allowance is a road and the row
  says how much of this month's allowance is used, in baht from whole satang; a read that fails says it could not tell, and
  never that the allowance is closed. Practice has no backend and keeps it as "Coming soon". Under the row it lists this
  month's spend by what made each call (item 304f, `byFeature`) beside this month's spend by team member (item 412,
  `byMember`), drawn with the same component in all five languages: built-in roster members (including a member who has left
  the team, by their kept name), workspace characters (or a neutral label when a character has left), app utility calls with
  no team member (`no_member`), and spend from before per-member metering (`before_members`). A month with no call says
  nothing was spent; a breakdown it cannot read (missing, or naming an entry this app does not know) says it could not tell,
  never zero.
- **Where it answers.** `ChoosingBuddy` takes the allowance only when a runtime hands it a hosted Buddy. Practice hands none.
  Connected's Buddy chat is the workspace's kept conversation on `POST /v1/chat/messages`, which already answers on Manut AI's
  own model through the same gateway and meter; whether the allowance's route should take its place there, losing the kept
  conversations, is the owner's call (item 304c).

## Chats kept on this computer (item 400)

Chats with Manut outside a signed-in workspace that a real AI answered (own key, hosted allowance, or coding agent) are
kept on this computer in `~/.manut/chats/<chat id>.jsonl` (`apps/desktop/src-tauri/src/chat_log.rs`), using the shared
`HistoryEntryV1` contract (`packages/agent-events/src/history.ts`). Sample workspace scripted turns are never written to
disk.

- **Sealed and masked.** Each line runs through `mask_secrets` before sealing with AES-256-GCM (`ring::aead`), a fresh
  random 96-bit nonce, and AAD binding version `1`, the chat id, and the entry's sequence number. Files are mode `0600`
  inside a mode `0700` folder, append-only, with a 32 MiB hard cap per chat (full is refused and offers a new chat;
  nothing is trimmed).
- **Keychain key stays in Rust.** The 256-bit key is stored in the macOS login keychain (`xyz.manut.desktop.api`,
  account `chat-log-key`), read strictly inside the in-process and OS file locks, and never reaches the page. On
  platforms without keychain support yet (Windows, Linux), nothing is written to disk and the chat displays a notice
  that it goes when the app closes.
- **When written, context across restarts, and cut-short recovery.** The owner's message is written before the model is
  called; the answer is written once when the turn ends. Continuing a saved chat after a restart reads only what fits
  (up to 100 recent messages within 150 KB) as context, which counts toward your own AI key usage; start a new chat to
  start fresh. Both the main chat and saved side chats show the newest 50 messages first with "Show older" for earlier
  pages. After a restart, a message with no answer shows "This answer was cut short." and a manual "Try again" control
  (nothing is resent automatically).
- **Deletion and sign-out retention.** Signing out does not remove or hide chats saved on this computer; they stay on
  this computer account until deleted (disclosed in Settings › General › "Chats on this computer"). Individual saved
  chats can be removed from the sidebar, chat header, or History. Settings › General › "Delete all chats on this
  computer" aborts active streams, drains in-flight writes, and then removes the keychain key and every saved chat file.

## Approvals

No road adds a way round `packages/approval-core`. The own-key and hosted roads answer in words only: no tool is offered to
the model, so nothing it says can send, post, pay or delete, and nothing on them opens an ask. Anything that acts stays on
the roads that already go through approval-core (the coding agent's asks, Connected's `MissionOps`). When a later slice
gives these roads tools, each tool call goes through approval-core's ask as the agent roads' do.

## What stays off until the owner sets prices

- `BUDDY_HOSTED` (no environment sets it) and `BUDDY_FREE_ALLOWANCE_SATANG`, whose constant is 0 with a `TODO(owner)` in
  `buddy-hosted.ts`. With 0 every hosted call is 402 even when switched on.
- Any price for usage past the allowance: none is charged, and the hosted road simply stops at the allowance.

## Left

1. Where the allowance answers in Connected (the owner's call, above). Settings reads the allowance when it opens and again
   when the workspace switches (item 304b), dropping the earlier workspace's use at once; it does not poll, so use by another
   device shows only on the next open or switch.
   A runtime handing `ChoosingBuddy` a `HostedBuddy` with its `HostedScope` is left with it (item 304c built the API's
   stream and the desktop's streamed road, and item 304d the shell's streaming command the connected link streams over).
2. A model menu for the own-key road, and more providers (Gemini, OpenRouter).
3. A keychain on Windows and Linux: there the keys row says this computer cannot keep a key yet.
4. Tools on the own-key and hosted roads, each through approval-core.
5. The hosted allowance inside the meter's own hold (today it is read first and held after, so overlapping calls can pass it
   together; the shop cap is still enforced atomically), and the month of the check carried into the hold.
6. The allowance counting Buddy's calls alone and not the team's too: the meter keeps the spend by feature and Settings ›
   Manut's AI shows it (item 304f), but which features the allowance counts is the owner's call with its size.
7. A model menu for the allowance, once the gateway offers it more than one model (today `BUDDY_HOSTED_MODEL` alone).
