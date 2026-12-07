# Item 300e: the API's last words that said shop (the template lines, and a guard that reads every folder)

The owner's rule (item 300): never say "shop" on screen. Plan row 300d was numbered twice, so this row is 300e. Item 300b
searched every string literal in `apps/api/src` and found one sentence; this item repeats that search over everything
the API can send to a person, in every language it sends (it sends English only; a search for ร้าน, 店, 가게 and 상점
found none), and over the packages whose words it relays.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | The three templates' "fits" lines say "Businesses selling clothes, bags and accessories in sizes", "Businesses selling packaged food and drinks that keep for a limited time" and "Candles, soap, crafts and gift sets, like a small maker" (the last as the web copy already says it). The kinds on offer, ids, names, routines and questions are unchanged | `GET /v1/admin/templates` sends `fits` to the console's new-workspace form, which prints it. Item 300c left the catalog for the owner's call on which kinds to offer; this changes the one word and the pretend shop's name, not the kinds | Claude | `packages/shop-templates/src/index.ts` |
| 7 Dec 2026 | `checkTemplate`'s problem for an empty fits line says "which businesses it fits" | It is a sentence a person editing a template reads | Claude | Same file and its test |
| 7 Dec 2026 | `apps/api/test/noShop.test.ts` reads `src/**/*.ts` (it read only `src/*.ts`, so `connectors/` was never checked; it has no shop word today) and reads every template's name, fits line, routines and questions and every problem `checkTemplate` can give. Taking the template fix out makes the two new tests fail | The API's words also come from `@manut/shop-templates`, which a source-only guard cannot see | Claude | Revert the test |
| 7 Dec 2026 | Left as the plan row says: text only the AI reads (`jobs/reachMarks.ts`, `jobs/shareChats.ts`, the threads MCP) and the `[shop]` fact mark in `agent-prompts`, a protocol token that is never shown. Error codes (`shop_unavailable`, `shop_not_found`, `not_a_shop_session`, `shop_deleting`), routes, audit actions and cookie names keep their names | A code is a name the clients map to words, as item 300b decided. `jobs/reachMarks.ts` and `jobs/shareChats.ts` are in `apps/desktop/src/jobs`, not in the API | Claude | None needed |
