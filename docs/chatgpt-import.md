# Bringing over from ChatGPT (item 311)

The audience already works in ChatGPT (the owner, 4 Dec 2026), so the first thing they want here is their past chats and
what ChatGPT remembers about them. Code: `apps/desktop/src/chatgpt/`.

## What a person sees

- **Once inline after the first result, or on explicit request in chat (UX G01, #1110)**: finishing or skipping first-run
  setup arms `manut.chatgptOffer = "pending"` (`offer.ts`) without opening a blocking modal over Home. After the first
  completed live chat result (recorded when a live non-replay turn finishes, ignoring restored history, pre-seeded demo
  history, running or partial turns, and helped workspaces, and waiting for Bring over's own coding offer when this launch
  has one), `ChatgptInlineOffer` renders one non-blocking inline card (*Coming from ChatGPT?*, with *Bring over from
  ChatGPT* and *Not now*) and immediately marks `manut.chatgptOffer = "1"` so reloading or switching workspaces does not
  show it again (unreadable storage counts as done so it does not nag; a write-only storage failure holds done in memory
  for the current run). Anytime the person explicitly asks in chat to import from ChatGPT (`matchChatgptImportRequest`,
  capped at 500 characters across EN, TH, JA, KO, and ZH with negation checks and history-context qualification for generic
  verbs), the same inline card appears once workspace discovery settles (`shops.loaded`; if `shops.list` fails with any error code other than `signed_out` or `unknown_op`, `shops.loaded` stays `false` and the explicit card stays hidden until a later read succeeds) and remembers dismissals per `shop:chat:messageId` (durable runtime
  ids persisted up to 200 entries in `manut.chatgptOffer.dismissed`, dropping the oldest past the cap; unhydrated `local-N`
  ids stay in memory for the current run and, when chat history is loaded (`afterDurableId !== null`), persist a hashed, positionally anchored `{ shop, chat, hash, at, afterDurableId, occurrenceAfter, uncertainBefore?, boundScope? }` entry in
  `manut.chatgptOffer.pendingExplicit` (capped at 50 entries and never keyed by `local-N`; `dedupePendingExplicit` evicts the oldest unbound entries first so `boundScope` retry targets survive past the cap until storage recovers, dropping the oldest bound retries only under all-bound saturation past 50 entries); unloaded chats (`afterDurableId === null`) keep ephemeral dismissals in memory for the current run and promote them to durable storage when a same-run `chat.opened` pairs the local row via `hydratedLocalPairs` without writing unanchored storage entries before hydration (if writing `manut.chatgptOffer.dismissed` throws during that same-run hydration, a `boundScope` retry record is written to `pendingExplicit` for the already-known durable id when storage accepts that write (otherwise bound in memory for the rest of the run); rows that stay unpaired, such as held `steerUnknown` rows skipped by `matchLocalTwins` or already-sent rows before a reload even if history later loads without pairing them, stay memory-only for the run); `loadChat`, `loadThread`, and `peekAsks` (whose in-flight `peeking` map is keyed by `shopMoves` so a post-switch peek is never suppressed by a dropped pre-switch peek) drop late answers and failures whenever `shopChangedSince` sees a workspace switch or refused switch (preserving startup adoption when `shops.current` started `null`); `loadShops` drops stale `shops.list` failures with `seq < listShown` before updating `shops` and advances `listShown = seq` on `signed_out` failures so an older in-flight `shops.list` success cannot overwrite sign-out, `switchShop` clears an active one-time offer outside the target workspace at the switch answer only while `switching === mine`, and after its list read only one outside `state.shops.current`, and `loadShops` re-reads any online listed or selected unloaded/stale chats, the open thread, and unlisted watch peeks when lifting a switch hold that settled back on the same workspace; held/unsent rows keep hashed dismissals in memory only until handoff (`local.handoff`, which refreshes both the row `ts`/`sent` and the pending `at`/final wire-text `hash`) or steer start (`queue.steering`, which refreshes the pending timestamp `at` and anchors after already-sent rows; when resending after an unknown prior steer via `queue.resend` in a loaded chat, handoff or re-steer preserves the prior steer's pending entry — including any already-bound `boundScope` — alongside a fresh entry for the resend whose `uncertainBefore` counts only prior unbound attempts, never already-bound entries, capped at 10 attempts per local row while skipping bound entries during eviction; definitely-sent predecessors count into `occurrenceAfter` while uncertain `steerUnknown`/`error` predecessors count into `uncertainBefore` so reconciliation checks `[occurrenceAfter, occurrenceAfter + uncertainBefore]` within 120 s — matching when exactly one undismissed candidate falls in window and retiring as ambiguous when more than one does so clock skew under 120 s cannot pick between two arrived copies), plain held/unsent rows dropped via `queue.drop` (excluding `steerUnknown`, re-queued `queue.resend` unknowns, or in-flight steers), `queue.unsent`, `drafts.cleared`, or `shop.switched` clear immediately, rejected steers clear if deleted, demote back to in-memory held state if re-queued, or discard only the refused retry entry when an earlier unknown steer entry is preserved, `send.failed` rows keep their fingerprint until a `chat.opened` snapshot strictly postdating the send (`since`) either pairs a server twin (monotonically via `matchLocalTwins` DP maximizing count, then non-errored matches, then earlier non-errored local rows, then minimum timestamp distance; `reconcileExplicitChatgptOfferId` persists the paired durable copy of each dismissed local row (or writes a `boundScope` retry record if that write throws) so dismissals stay in sync with `applyOpened`, while retaining newer unbound resend entries whose `at * 1000 >= since` when `preserveNewerAttempts` (`droppedUnknownLocalIds.has(localId)`) is set so a stale snapshot never wipes a newer resend's pending entry) or confirms non-delivery and clears the pending fingerprint (keeping any prior unknown steer entry intact on a failed resend), and held `steerUnknown` rows (which `matchLocalTwins` skips while held) keep their persisted pending entry under their originating workspace until `reconcilePendingExplicitChatgptOffers` on `chat.opened` or a same-workspace `shops` refresh (when a chat's last `chat.opened` recorded `since` within the 200-chat `chatSnapshotSinceMs` cache, leaving unbound entries with `at * 1000 >= since` pending on stale snapshots so a read started before a retry cannot consume the retry's dismissal against an earlier copy) either promotes/binds a delivered copy (preserving any `boundScope` and newer resend attempts whose timestamp postdates `since` while retiring older unused retry entries for the same row) or a post-send snapshot retires any unmatched and unbound entry; if writing `manut.chatgptOffer.dismissed` fails during hydration, `boundScope` is persisted on the pending entry when storage accepts that write (otherwise bound in memory for the rest of the run, falling back to normal reconciliation rules after a restart if the `boundScope` write failed) so recovery does not match another message; reloading before `chat.opened`
  reconciles the exact hydrated runtime id for loaded chats without colliding with fresh sends after restart; known limits: unloaded-chat rows that stay unpaired (including reloading before initial history loads or held `steerUnknown` rows skipped by `matchLocalTwins`) stay memory-only for the run so the non-blocking card may show once again after reload or within the run, and if another device concurrently appends an identical prompt within 120 seconds before local hydration finishes, client-side reconciliation cannot distinguish the two without a server-echoed client nonce or durable `message_id` from `chat.send`). Before a file is chosen, nothing is
  read from disk or `chatStore`; choosing an export `.zip` starts a local scan of that file (`scanExport`) and a local read
  of the History index (`reloadHeads`) to preview what was found, clicking *Import* confirms writing to the local store, and
  nothing is uploaded at either step.
- **Settings › General › Bring over from ChatGPT** has two rows: *Your ChatGPT chats* (Choose file…) and *What ChatGPT
  remembers about you* (Paste…).
- **The import.** One line says how to get the file (ChatGPT › Settings › Data controls › Export data, which emails a
  .zip) and one sentence says nothing is uploaded. The chosen .zip is read with a progress bar; the dialog then shows how
  many chats it holds, their dates, how many are in History already and how many held nothing to show. Nothing is kept
  until Import. Afterwards the chats are Chat rows in History marked *From ChatGPT*, found by the search (title, last
  message, the word ChatGPT, as the other rows are found). With nothing typed History lists the newest 50 and says the
  search finds the rest; a search lists up to 200.
- **An imported chat** opens read-only, with its files' names (never their bytes) and *Continue with Manut*, which puts
  the chat into Manut's chat box as words for the person to send. Nothing is sent by importing, opening or continuing:
  only the person's own Send takes it to a model.
- **What ChatGPT remembers.** The export does not hold ChatGPT's memory. The person copies the list from ChatGPT ›
  Settings › Personalization › Memory › Manage and pastes it; each line becomes one fact shown for editing or removal;
  *Keep* tells Manut each one through `memory.remember`, the op Customize's Remember box uses, so `@manut/shop-memory`'s
  rules (280 characters, known already, at most 200 facts, and no line that looks like a password, a card number or a full
  Thai ID number, item 364, which reads no passport number and no other country's ID number) apply in the runtime, and the
  facts show in Customize. A line that looks like one of those shows
  memory's own words for why under it, and *Keep* stays off until the person changes the line or removes it.

## Search and Remove (item 311b)

- **Search.** With words typed, History reads the imported chats from the store, newest first and four at a time, into an index of
  their own (`searchIndex.ts`, item 302's `MessageIndex`; the runtime's fill forgets every key that is not a runtime thread, so it
  could not share one). Within the per-chat (200,000 characters) and total (30,000,000 characters) indexing budgets, a chat is found by the text of its messages, and its row shows the matching line; text past either budget is found only through the title and last message, and History says so. A chat is read again when its
  stamp (updated time and message count) changes. Nothing is read until the person types. The budget: a chat adds at most 200,000
  characters and the index holds at most 30 million (`GPT_CHAT_CHARS`, `GPT_INDEX_CHARS`); chats after that are found by title and
  last message only, and a line under the list says so.
- **Remove.** Each imported row has a Remove button that opens a question naming the chat. It says the copy on this Mac is deleted
  and the chat in ChatGPT is not touched. Cancel (Escape, a click outside) holds the focus and removes nothing; only the Remove button
  deletes. The head and the messages go in one IndexedDB transaction, so a chat is never left half there. If the store refuses, the
  question stays open and says the chat is still in History. This is a local delete of a copy the person made, so it goes through no
  runtime approval; the question is its ask, and nothing leaves this Mac.

## How it reads the file

- `zip.ts` finds the zip's central directory from the file's tail (Zip64 too) and streams one entry through the webview's
  own `DecompressionStream("deflate-raw")`, in slices of the person's `File`. No zip library, no Rust, no upload.
- `jsonItems.ts` splits `conversations.json` (one big array) into one conversation's text at a time, so a file of
  hundreds of megabytes is never held whole; `read.ts` gives the window a turn every 16 ms of work and writes 100 chats
  per IndexedDB transaction.
- `conversation.ts` walks each conversation's tree (`mapping`, `parent`, `children`) up from `current_node` (or the newest
  leaf when an export has none), so an edited question or a regenerated answer leaves only the branch the chat was left
  on. System and tool nodes, answers addressed to a tool, hidden context and thoughts are left out.
- `store.ts` keeps the chats in the webview's IndexedDB (`manut-chatgpt`: `heads` for History, `chats` for the messages),
  keyed by the export's conversation id, so importing the same file again writes over the same records.

## Tests

`src/chatgpt/*.test.ts(x)` with a hand-made export (`testExport.ts`, no real data, zipped in the test): the tree walk
(branches, an edit, a regenerated answer), tools and thoughts left out, a file's name kept, duplicates, bad files, 5,000
chats, History's rows and search, Continue, the memory paste, and the dialogs. `e2e/chatgpt-import.spec.ts` drives the
whole flow in the browser, both themes.

## Left

- Opening a chat that a search found opens the reader at the message that matched (311c), marked "Found by your search" and with `aria-current`; if that message is gone, or no longer holds the words searched, since a re-import, it opens at the top with no mark (`src/chatgpt/findAt.ts`). A message that changed but still holds them keeps its mark, and its row may show the older preview until the index is rebuilt.
- Removing every imported chat at once (a Settings row); each chat is removed from its History row today.
