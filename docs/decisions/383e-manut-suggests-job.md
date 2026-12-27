# 383e: Manut may suggest a job

Status: **Implemented (Draft PR)** — part of step 4 of `docs/design/team-first/README.md` ("383e. Manut may suggest a job").

## What changes for a person

When opening Manut's main chat in a connected workspace they own (with `chatJobs` enabled), Manut may show at most one timely job suggestion based on Bangkok calendar dates and what the team already knows:

1. An upcoming seasonal milestone within 21 days (`New Year`, `Valentine's Day`, `Songkran`, `Mother's Day`, `11.11`, `12.12`) when the workspace has confirmed team facts -> Pim prepares a post (`post`).
2. Yesterday's confirmed sales recorded in the workspace when Ton has not summed them up today -> Ton prepares a daily summary (`daily_summary`).
3. Waiting unanswered customer message(s) -> Nam drafts a reply (`reply`) to the oldest waiting customer.

Manut waits for the owner's explicit press. Pressing the black primary button starts the job once and puts the given-work line right in Manut's main chat. Pressing **"Not yet"** hides it and persists that deferral so Manut does not repeat the same suggestion after a reload.

## Key decisions and safety boundaries

- **Zero model cost on read (`GET /v1/chat/suggestions`):** Selection (`pickSuggestion` in `apps/api/src/chat-suggestions.ts`) is pure and deterministic over Bangkok calendar dates (`UTC+7`), confirmed non-private facts (`usableFacts`), yesterday's confirmed payments (`confirmedAt`), and waiting unanswered inbound messages. No model is called and no task is created on `GET`.
- **No `books_sheet`:** `books_sheet` is never suggested (waits for the owner's decision on creating the first Drive spreadsheet without asking).
- **No customer text or private facts leaked:** Customer message bodies are never returned; only a masked/trimmed `customerName` (at most 64 characters) and waiting count leave the API. Unconfirmed, disputed, or secret-bearing facts are excluded by `usableFacts`.
- **Server-computed accept only (`POST /v1/chat/suggestions/accept`):** The client sends only `{ key, requestId, expectedShop }` — any client-supplied job kind, member, topic, or `messageId` is rejected with `400`. The server recomputes live candidates, re-checks owner role, switches (`chatJobs`, `buddyChat`, `officeCloud`), cloud consent, and team/member pause (`heldFor`), and starts work strictly through `startRun` / `runWorker` under a deterministic task id (`suggestionTaskId(tenant, key)`). Duplicate presses return `already: true` without starting a second job.
- **Given-work line kept in Manut's main chat (`thread: "companion"`):** Accepting keeps the owner's request and Manut's `"Manut gave this to …"` line in Manut's main chat (`companion`) so the person sees live work status right where they said yes.
- **Persistent `"Not yet"` and tenant wipe (`apps/api/src/suggestion-store.ts`):** Dismissed and started suggestion keys live in the workspace's `TenantObject` (`suggestions:<tenant>`, capped at `MAX_SUGGESTION_KEYS = 200` FIFO), require `x-suggestions: 1`, verify a live linked owner session (`sessionHash`) and tombstone atomically inside `transactionSync`, and are removed atomically by `wipeSuggestionsTenant` on tenant deletion. A late `"Not yet"` never overwrites a `"started"` entry.
- **Switch stays off by default:** `chatJobs` remains off everywhere; the desktop runtime quietly backs off `403 feature_disabled` / `404` per workspace for `OFF_MS` (10 minutes) and clears the backoff on sign-out.
- **Not shown to helpers, offline cache, self-serve waiting shops, or while Manut is answering:** Helpers receive `403 owner_only` on API routes and never fetch suggestions on desktop. Self-serve workspaces awaiting operator inclusion (`waitsForOperator`) return `{ suggestion: null }`.
- **Black primary button, never Mangosteen:** Accepting starts draft preparation, not sending/posting/paying, so the primary button uses the standard primary ink button (`--aui-primary`), preserving `--aui-yes` exclusively for send/post/pay approval cards (`src/theme/yesRule.test.ts`).

## Left out of the drawing (`$HO/drawings/Manut.png`)

- The drawing shows a second inline action button inside a previous reply ("Ask Pim to write it") and live weather/last-year-stock memory copy ("rained from 11:00 to 15:00", "sold out on 27 December"). Weather feeds and historical stock-out tracking do not exist on the service yet; this piece uses only real Bangkok dates and real records the workspace holds today (confirmed team facts, recorded payments, and waiting LINE messages).
- Showing the suggestion's preview text inside Manut's row in the Team side menu is left for a later slice so the Team list stays grounded in active jobs and waiting asks.
