# Item 380e: a waiting ask is worded again when the app's language changes

Raised during the review of item 380b (#1304): when the app's language changed while an ask was still waiting, `how`, `title`, and `command` kept the lines they arrived with.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 30 Dec 2026 | Notify subscribers from `setLang` (`onLangChange` in `apps/desktop/src/i18n/index.ts`) when the active language changes; `HttpHost` subscribes while running and re-emits all waiting asks (`pendingAsks`) and questions (`pendingQuestions`) from its current snapshot, and the reducer updates `title` and `command` alongside `how` and other metadata on waiting (unsettled, unexpired) approval cards. | Rewords every line of a waiting ask (`title`, `command`, `how`, `brief`, and multi-shop question prefix) together from one source of truth instead of translating one field in isolation and leaving the rest in the old language. Settled and expired cards keep the words they had when they ended, and OS notifications and sounds already deduplicate by `request_id`. | Claude | Remove `onLangChange` in `apps/desktop/src/i18n/index.ts`, its subscription in `apps/desktop/src/runtime/http/host.ts`, the `title`/`command` updates in `apps/desktop/src/state/reducer.ts` and `apps/desktop/src/state/helpers.ts`, and `apps/desktop/src/runtime/http/rewordAsk.test.ts`. |
