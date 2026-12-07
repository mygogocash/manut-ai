# Item 263b: what item 263 left

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | Item 263b: Gemini CLI's `auto_edit` (any case or spelling, so `autoEdit` too) joins `SKIPS_ASKS`, so a person's own agent that opens in it is sent nothing. The name is from Gemini CLI's documented approval modes (`default`, `auto_edit`, `yolo`); the `gemini` on this Mac is only a Paradev stub that says it is not installed, so no mode list was read from the tool itself. `yolo` was already on the list | The list only ever refuses a start, so a wrong name costs a refused chat and never a missed ask, and it errs towards more names (item 263). Auto-editing runs file edits without asking, which is what the list exists to keep out | Claude | Remove `"autoedit"` from `SKIPS_ASKS` in `acp_chat.rs` |
