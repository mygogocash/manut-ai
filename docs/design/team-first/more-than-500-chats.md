# More than 500 chats: per-chat storage, paged listing and migration

Design for lifting the 500-chat limit (`MAX_THREADS` in `apps/api/src/chat-store.ts`) once the owner confirms whether this comes before launch. **Not built yet.** Recommendation: build before launch.

## Why 500 runs out quickly

Since item `383c4b`, every ask typed on Home opens a chat of its own. At twenty asks a day, a workspace hits `MAX_THREADS = 500` in 25 days and the 501st ask is refused with `409 threads_full`.

Today every thread record of a workspace sits inside one Durable Object KV value, `chat-threads:<tenant>` (~290 KB at 500 threads with longest titles). Every `admit`, `commit`, `pin`, `rename`, auto-title claim/commit/release, `readThread`, `remove`, `threadSnapshot` and `searchChat` reads that entire array, and every write rewrites it whole. Raising `MAX_THREADS` inside one value would approach Durable Objects' per-value size limit (~2 MiB) and turn every message into a multi-megabyte read and write.

## 1. Per-chat storage layout

Replace the monolithic `chat-threads:<tenant>` array with four small record shapes inside the workspace's `TenantObject` (`t:${tenant}`):

| Key | Value | Purpose |
| --- | --- | --- |
| `chat-thread:<tenant>:<id>` | `ThreadRecord` (~500–600 B) | One record per chat. `O(1)` lookup on `admit`, `commit`, `readThread`, `pin`, `rename`, auto-title, `remove`, and `threadSnapshot`. |
| `chat-order:<tenant>:<updatedAt15>:<id>` | `1` (empty marker) | Recency index for task chats, where `<updatedAt15>` is `String(updatedAt).padStart(15, "0")`. Listed with `kv.list({ prefix, reverse: true, limit: pageSize + 1, end })` for newest-first paging without loading older chats. |
| `chat-companion:<tenant>` | `string[]` (at most `MAX_COMPANION_SEGMENTS = 10` ids) | Companion segment ids only, so `companionOf()` and `targetOf(COMPANION)` stay `O(1)` without scanning task chats. |
| `chat-meta:<tenant>` | `{ version: 2, taskThreads: number, taskMessages: number }` | Atomic workspace counters maintained inside `commit` and `remove` transactions so `admit`/`commit` check `MAX_THREADS` and `MAX_TASK_MESSAGES` in `O(1)` without scanning every chat. |

### Index update rules

- **`commit` (new or existing task chat):** inside `transactionSync`, if the thread existed previously, delete `chat-order:<tenant>:<oldUpdatedAt15>:<id>`; put `chat-thread:<tenant>:<id>` and `chat-order:<tenant>:<newUpdatedAt15>:<id>`; increment `taskThreads` (by 1 if new) and `taskMessages` (by 2) in `chat-meta:<tenant>`.
- **`pin`, `rename`, `admitAutoTitle`, `applyAutoTitle`, `releaseAutoTitle`:** update only `chat-thread:<tenant>:<id>`. Because `updatedAt` does not change, `chat-order:` is untouched (renaming or pinning never pulls an older chat into Today).
- **`remove`:** inside the existing approval-checked `transactionSync`, delete `chat-thread:<tenant>:<id>`, `chat-order:<tenant>:<updatedAt15>:<id>` (or remove from `chat-companion:<tenant>` if companion), all `chat-msg:<tenant>:<id>:*` keys, and decrement `taskThreads` and `taskMessages` (for task threads) in `chat-meta:<tenant>`.
- **Cap values:** raise `MAX_THREADS` from `500` to `5_000` (over eight months at 20 asks/day, or `10_000` if desired). Keep `MAX_TASK_MESSAGES = 50_000` until tenant export (`exportChat`) streams one thread at a time rather than assembling every message in Worker memory, so raising the thread cap never causes export OOMs.

## 2. Paged listing and bounded search

### API contract

- `GET /chat/threads?tenant=<t>&before=<cursor>&limit=<n>` (and public `GET /v1/chat/threads` + `GET /v1/web/chat/threads`):
  - `limit`: default `50`, maximum `200` (while migrating older clients that omit `limit`, default `500` when `before` is omitted or bump clients first in the same release).
  - `before`: opaque cursor `<updatedAt15>:<threadId>` matching the `chat-order:` key suffix of the oldest row on the previous page, validated strictly with `/^\d{15}:cht-[0-9a-z]{9}-[0-9a-z]{3}-[0-9a-f]{8}$/`.
  - Response: `{ threads: ThreadView[], next: string | null }`.
  - First page (`before` absent): reads up to `limit + 1` keys from `chat-order:` in reverse order, batch-gets the corresponding `chat-thread:` records, and includes companion segments (from `chat-companion:`) only when `includeCompanion` is unset so older desktop/web callers stay compatible.
  - Subsequent pages (`before` set): reads `kv.list({ prefix: "chat-order:<tenant>:", reverse: true, end: "chat-order:<tenant>:" + before, limit: limit + 1 })`.
  - Add `"before"` and `"limit"` to `SHOP_ROUTES["/v1/web/chat/threads"].GET.query` in `apps/api/src/web-session.ts`.
- **Clients:**
  - Desktop (`apps/desktop/src/runtime/http/chat.ts`): load the first page on startup/switch so Recents opens fast, and fetch subsequent pages as `ChatList`'s 50-row "Show more" / intersection observer advances (or when History/Search asks for older pages).
  - Phone and web (`packages/mobile-ui/src/cloud/client.ts`, `reads.ts`, `useWorkspaceReads.ts`): keep first page in memory and load more on scroll.
- **Search (`searchChat` in `apps/api/src/chat-store.ts`):**
  - Walk `chat-order:` newest-first in bounded pages instead of loading every thread up front, counting thread-record reads against `SEARCH_MAX_KEYS` / `SEARCH_MAX_CHARS` / `SEARCH_MAX_MS` and returning `partial: true` when any bound is hit.

## 3. Carrying over the old `chat-threads:<tenant>` record

Every existing workspace has at most 500 task threads plus 10 companion segments (510 records total), which fits comfortably inside one Durable Object `transactionSync`.

1. **Lazy, atomic, per-tenant migration on first write (`ensureV2(kv, tenant)`):**
   - Read `chat-meta:<tenant>`. If `meta?.version === 2`, return immediately (`O(1)`).
   - Otherwise read legacy `chat-threads:<tenant>` (default `[]`).
   - For each record: write `chat-thread:<tenant>:<id>`; if `companion`, add `id` to `companions`; else write `chat-order:<tenant>:<updatedAt15>:<id>` and accumulate `taskThreads` and `taskMessages`.
   - Write `chat-companion:<tenant>` (if non-empty), write `chat-meta:<tenant>` (`{ version: 2, taskThreads, taskMessages }`), and delete `chat-threads:<tenant>`.
   - All of the above executes inside the caller's existing `transactionSync`. Any failure rolls back atomically, leaving `chat-threads:<tenant>` untouched.
2. **Read-only endpoints before first write:**
   - `GET /chat/threads`, `GET /chat/thread`, `GET /chat/companion`, `GET /chat/export`, `threadSnapshot`, and `searchChat` check `chat-meta:<tenant>` first. If absent, they read legacy `chat-threads:<tenant>` in memory and apply the same `before`/`limit` slicing without requiring a write transaction.
3. **Tenant wipe (`wipeChatTenant`):**
   - Delete BOTH new keys (`chat-meta:<tenant>`, `chat-companion:<tenant>`, prefix `chat-thread:<tenant>:`, prefix `chat-order:<tenant>:`) AND legacy `chat-threads:<tenant>` in `STORAGE_BATCH` chunks, so a wipe leaves zero records regardless of whether the workspace migrated.
4. **Verification plan before implementation ships:**
   - Workerd tests: lazy migration of 500 legacy threads + companion segments preserves order, pins, custom titles, counts and message reads; repeated writes after migration never touch `chat-threads:<tenant>`; `commit` updates `chat-order:` while `rename`/`pin` do not; `before`/`limit`/`next` paging across ties in `updatedAt`; `remove` decrements counters accurately; `wipeChatTenant` leaves zero keys both before and after migration; `exportChat` and `searchChat` match pre-migration behavior.

## Draft plan row for the marks

For `docs/plan.md` once earlier drafts merge and the owner approves building this before launch:

```markdown
| next | 383f. More than 500 chats (`docs/design/team-first/more-than-500-chats.md`): move `chat-threads:<tenant>` to one KV record per chat with a recency index and workspace counters, lazy atomic migration and tenant-wipe coverage, paged `GET /v1/chat/threads` (`before`, `limit`, `next`), bounded `searchChat` over the index, and desktop/phone/web paging (keep `MAX_TASK_MESSAGES` bounded until tenant export streams). Size L | 383c1, 383c5 | Opus |
```
