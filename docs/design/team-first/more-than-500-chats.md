# More than 500 chats: per-chat storage, paged listing and migration

Design for lifting the 500-chat limit (`MAX_THREADS` in `apps/api/src/chat-store.ts`) once the owner confirms whether this comes before launch. **Not built yet.** Recommendation: build before launch.

## Why 500 runs out quickly

Since item `383c4b`, every ask typed on Home opens a chat of its own. At twenty asks a day, a workspace hits `MAX_THREADS = 500` in 25 days and the 501st ask is refused with `409 threads_full`.

Today every thread record of a workspace sits inside one Durable Object KV value, `chat-threads:<tenant>` (~290 KB at 500 threads with longest titles). Every `admit`, `commit`, `pin`, `rename`, auto-title claim/commit/release, `readThread`, `remove`, `threadSnapshot` and `searchChat` reads that entire array, and every write rewrites it whole. Raising `MAX_THREADS` inside one value would approach Durable Objects' per-value size limit (~2 MiB) and turn every message into a multi-megabyte read and write.

## 1. Per-chat storage layout

Replace the monolithic `chat-threads:<tenant>` array with five small record shapes inside the workspace's `TenantObject` (`t:${tenant}`):

| Key | Value | Purpose |
| --- | --- | --- |
| `chat-thread:<tenant>:<id>` | `ThreadRecord` (~500–600 B) | One record per chat. `O(1)` lookup on `admit`, `commit`, `readThread`, `pin`, `rename`, auto-title, `remove`, and `threadSnapshot`. |
| `chat-order:<tenant>:<updatedAt15>:<id>` | `1` (empty marker) | Recency index for task chats, where `<updatedAt15>` is `String(updatedAt).padStart(15, "0")`. Listed with `kv.list({ prefix, reverse: true, limit: pageSize + 1, end })` for newest-first paging without loading older chats. |
| `chat-pinned:<tenant>` | `string[]` (pinned task thread ids) | Small index of pinned task chats maintained in `pin`, `remove`, and migration so initial sidebar loads include every pinned chat regardless of recency page. |
| `chat-companion:<tenant>` | `string[]` (at most `MAX_COMPANION_SEGMENTS = 10` ids) | Companion segment ids only, so `companionOf()` and `targetOf(COMPANION)` stay `O(1)` without scanning task chats. |
| `chat-meta:<tenant>` | `{ version: 2, orderRev: number, taskThreads: number, taskMessages: number, taskFiles: number, taskFileBytes: number }` | Atomic workspace counters maintained inside `commit` and `remove` transactions so `admit` and `commit` check `MAX_THREADS`, `MAX_TASK_MESSAGES`, `MAX_TASK_FILES`, and `MAX_TASK_FILE_BYTES` in `O(1)` without scanning every chat, and `orderRev` detects `chat-order:` moves across paged reads. |

### Index update rules

- **`commit` (new or existing task chat):** inside `transactionSync`, if the thread existed previously, delete `chat-order:<tenant>:<oldUpdatedAt15>:<id>`; put `chat-thread:<tenant>:<id>` and `chat-order:<tenant>:<newUpdatedAt15>:<id>`; increment `orderRev` (by 1), `taskThreads` (by 1 if new), `taskMessages` (by 2), and when a file is attached, `taskFiles` (by 1) and `taskFileBytes` (by `addedBytes`, matching `targetOf`) in `chat-meta:<tenant>`.
- **`pin`:** update `chat-thread:<tenant>:<id>` and add/remove `id` in `chat-pinned:<tenant>` inside the same `transactionSync`. Because `updatedAt` does not change, `chat-order:` is untouched (pinning never pulls an older chat into Today).
- **`rename`, `admitAutoTitle`, `applyAutoTitle`, `releaseAutoTitle`:** update only `chat-thread:<tenant>:<id>`. Because `updatedAt` does not change, `chat-order:` is untouched.
- **`remove`:** inside the existing approval-checked `transactionSync`, delete `chat-thread:<tenant>:<id>`, `chat-order:<tenant>:<updatedAt15>:<id>` (or remove from `chat-companion:<tenant>` if companion), remove `id` from `chat-pinned:<tenant>` if pinned, delete all `chat-msg:<tenant>:<id>:*` keys, and for task threads decrement `taskThreads`, `taskMessages`, `taskFiles` (by `thread.files ?? 0`), and `taskFileBytes` (by `threadFileBytes(thread)`, clamped at `0`) in `chat-meta:<tenant>`.
- **Cap values and export memory:** raise `MAX_THREADS` from `500` to `5_000` (over eight months at 20 asks/day, or `10_000` if desired) only in rollout Phase 2 below. Keeping `MAX_TASK_MESSAGES = 50_000` unchanged bounds only task-message count, not bytes per message or companion segment size, and loading additional `ThreadRecord` entries still increases `exportChat` memory usage; streaming `exportChat` one thread at a time is still required for memory-bounded exports.

## 2. Paged listing and bounded search

### API contract

- `GET /chat/threads?tenant=<t>&before=<cursor>&limit=<n>` (and public `GET /v1/chat/threads` + `GET /v1/web/chat/threads`):
  - `limit`: default `50`, maximum `200` when `before` is provided or explicit `limit` is passed. While `MAX_THREADS` remains `500` in Phase 1, omitting both `before` and `limit` defaults to returning up to `500` task chats so existing non-paging clients see every chat.
  - `before`: opaque cursor `<updatedAt15>:<threadId>` matching the `chat-order:` key suffix of the oldest row on the previous page, validated strictly with `/^\d{15}:cht-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/`.
  - Response: `{ threads: ThreadView[], next: string | null, orderRev: number }` (and on page 1, `pinned: ThreadView[]` or pinned rows included alongside the first recency page, deduplicated by `threadId`).
  - First page (`before` absent): reads up to `limit + 1` keys from `chat-order:` in reverse order, batch-gets the corresponding `chat-thread:` records plus any ids in `chat-pinned:<tenant>` not already in that page (so `ChatList` renders all pinned chats above recency pages regardless of age), and includes companion segments (from `chat-companion:`) only when `includeCompanion` is unset so older desktop/web callers stay compatible.
  - Subsequent pages (`before` set): reads `kv.list({ prefix: "chat-order:<tenant>:", reverse: true, end: "chat-order:<tenant>:" + before, limit: limit + 1 })`.
  - Add `"before"` and `"limit"` to `SHOP_ROUTES["/v1/web/chat/threads"].GET.query` in `apps/api/src/web-session.ts`.
- **Two-phase rollout for installed clients beyond 500 chats:**
  - **Phase 1 (storage and paging live, `MAX_THREADS` stays `500`):** deploy per-chat storage, lazy migration, and paged `GET /v1/chat/threads` (`before`, `limit`, `next`), and ship paging support in desktop (`apps/desktop/src/runtime/http/chat.ts`), web, and phone clients. Because `MAX_THREADS` is still `500`, installed older desktop clients that ignore `next` still receive every task chat when omitting `before` and `limit`.
  - **Phase 2 (lift `MAX_THREADS` above `500`):** enable `MAX_THREADS = 5_000` only behind a minimum-client-version / capability gate (so workspaces on older desktop builds that ignore `next` stay capped at `500` or are prompted to update before the cap rises), ensuring no installed client silently hides chats past 500.
- **Clients and cursor reconciliation:**
  - Desktop (`apps/desktop/src/runtime/http/chat.ts`): load page 1 (which includes all pinned rows via `chat-pinned:<tenant>`) on startup/switch so Recents opens fast with a complete Pinned group, and fetch subsequent pages as `ChatList`'s 50-row "Show more" / intersection observer advances (or when History/Search asks for older pages).
  - **Cross-page updates (chats moving ahead of the cursor):** cursor paging over `chat-order:` reflects live order rather than a frozen snapshot; if another device updates older chats `C, D, E` after page 1 loaded `[A, B]`, they move ahead of `B` and will not appear in `before=B`. Every page response includes `orderRev` from `chat-meta:<tenant>` (incremented on every task-chat `commit`). When fetching `before=B`, if `orderRev` matches the client's stored `orderRev`, no `chat-order:` key moved and appending is gap-free. If `orderRev` changed, the client runs a bounded head walk from the top (`before` absent, chaining `next` up to `MAX_HEAD_RECONCILE_PAGES = 4`, 200 rows) verifying that every page in the walk carries the same `orderRev`:
    - If `orderRev` stays constant across the walk and a page reaches or passes boundary `B`, merge those consistent pages by `threadId` onto the loaded list and store the walk's `orderRev` (covering all chats promoted ahead of `B`, even when more than `limit` chats moved).
    - If `orderRev` stays constant across the walk and `MAX_HEAD_RECONCILE_PAGES` is reached before `B`, replace the recency list with those consistent prefix pages and store the walk's `orderRev` and `next` cursor.
    - If `orderRev` changes mid-walk, retry from page 1 up to 2 times; on retry exhaustion, discard all mixed-revision pages, replace the recency list with a single freshly read page 1 (`before` absent), and store that page's `orderRev` and `next` cursor. Subsequent `before` fetches always compare their returned `orderRev` against the stored value before appending, so mixed-revision pages are never combined.
  - Phone and web (`packages/mobile-ui/src/cloud/client.ts`, `reads.ts`, `useWorkspaceReads.ts`): load page 1 (with pinned chats) and fetch more on scroll using the same `threadId` deduplication and head reconciliation.
- **Search (`searchChat` in `apps/api/src/chat-store.ts`):**
  - Load companion segments from `chat-companion:<tenant>` (at most `MAX_COMPANION_SEGMENTS = 10` records) alongside walking `chat-order:` newest-first in bounded pages, so both companion and task titles/messages are searched in unified newest-first order just as `readThreads` does today. Count both companion and task thread-record reads against `SEARCH_MAX_KEYS` / `SEARCH_MAX_CHARS` / `SEARCH_MAX_MS`, returning `partial: true` when any bound is hit.

## 3. Carrying over the old `chat-threads:<tenant>` record

Every existing workspace has at most 500 task threads plus 10 companion segments (510 records total), which fits inside one Durable Object `transactionSync`.

1. **Lazy, atomic, per-tenant migration on first write (`ensureV2(kv, tenant)`):**
   - Read `chat-meta:<tenant>`. If `meta?.version === 2`, return immediately (`O(1)`).
   - Otherwise read legacy `chat-threads:<tenant>` (default `[]`).
   - For each record: write `chat-thread:<tenant>:<id>`; if `companion`, add `id` to `companions`; else write `chat-order:<tenant>:<updatedAt15>:<id>`, add `id` to `pinned` when `record.pinned === true`, and accumulate `taskThreads`, `taskMessages`, `taskFiles` (`record.files ?? 0`), and `taskFileBytes` (using the existing `threadFileBytes(record)` fallback for legacy threads without `fileBytes`).
   - Write `chat-companion:<tenant>` (if non-empty), write `chat-pinned:<tenant>` (if non-empty), write `chat-meta:<tenant>` (`{ version: 2, orderRev: 0, taskThreads, taskMessages, taskFiles, taskFileBytes }`), and delete `chat-threads:<tenant>`.
   - All of the above executes inside the caller's existing `transactionSync`. Any failure rolls back atomically, leaving `chat-threads:<tenant>` untouched.
2. **Read-only endpoints before first write:**
   - `GET /chat/threads`, `GET /chat/thread`, `GET /chat/companion`, `GET /chat/export`, `threadSnapshot`, and `searchChat` check `chat-meta:<tenant>` first. If absent, they read legacy `chat-threads:<tenant>` in memory and apply the same `before`/`limit` slicing and pinned-row inclusion without requiring a write transaction.
3. **Tenant wipe (`wipeChatTenant`):**
   - Delete BOTH new keys (`chat-meta:<tenant>`, `chat-pinned:<tenant>`, `chat-companion:<tenant>`, prefix `chat-thread:<tenant>:`, prefix `chat-order:<tenant>:`) AND legacy `chat-threads:<tenant>` in `STORAGE_BATCH` chunks, so a wipe leaves zero records regardless of whether the workspace migrated.
4. **Verification plan before implementation ships:**
   - Workerd tests: lazy migration of 500 legacy threads + companion segments preserves order, pins (`chat-pinned:`), custom titles, thread/message/file/fileByte counters (including `threadFileBytes` fallback), and message reads; repeated writes after migration never touch `chat-threads:<tenant>`; `commit` updates `chat-order:`, `orderRev`, and all four `chat-meta:` counters while `rename`/`pin` leave `chat-order:` and `orderRev` untouched; `pin` updates `chat-pinned:` so old pinned chats are returned on page 1; `before`/`limit`/`next`/`orderRev` paging across ties in `updatedAt` plus bounded head-walk reconciliation when more than `limit` chats move ahead of the cursor or update mid-check; `remove` decrements all four `chat-meta:` counters and clears `chat-pinned:`; `admit` and `commit` enforce `MAX_TASK_FILES` and `MAX_TASK_FILE_BYTES` in `O(1)`; `wipeChatTenant` leaves zero keys both before and after migration; `exportChat` and `searchChat` match pre-migration behavior, including a companion-only match after migration.

## Draft plan row for the marks

For `docs/plan.md` once earlier drafts merge and the owner approves building this before launch:

```markdown
| next | 383f. More than 500 chats (`docs/design/team-first/more-than-500-chats.md`): move `chat-threads:<tenant>` to one KV record per chat with a recency index, pinned index and workspace counters (threads, messages, files, file bytes), lazy atomic migration and tenant-wipe coverage, two-phase client-gated rollout past 500, paged `GET /v1/chat/threads` (`before`, `limit`, `next`) with head reconciliation, bounded `searchChat` over companion segments and the index, and desktop/phone/web paging. Size L | 383c1, 383c5, the owner's word on before launch | Opus |
```
