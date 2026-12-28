# Wave 3 integration sync

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 28 Dec 2026 | Persist companion key-tier and untested metadata (`ai-consents.json`) before writing the keychain entry and `ai-connections.json` in `upsert_connection_with_untested`, with rollback of prior metadata on failure. | Ensures a `"not_sure"` tier mark is durable on disk before the connection record exists or updates, while keeping `ai-connections.json` v1-compatible and preserving clean transitions across `"free"`, `"paid"`, and `"not_sure"`. | Maintainer | Restore the post-store companion write order in `apps/desktop/src-tauri/src/own_key/store.rs`. |
| 28 Dec 2026 | Add `"จะ"` before `"ถาม"` in `bai.box.tierUnsureNote` in `apps/desktop/src/i18n/th/bai.ts`. | Matches the parallel Thai phrasing of `bai.box.tierFreeNote` directly above it (`จะไม่ส่ง... จะถามก่อนส่ง...`). | Maintainer | Remove `"จะ"` before `"ถาม"` in `apps/desktop/src/i18n/th/bai.ts`. |
