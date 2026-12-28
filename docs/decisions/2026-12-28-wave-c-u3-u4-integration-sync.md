# Wave C, U3 chat, and U4 approvals integration sync

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 28 Dec 2026 | Set `.pane .cw .composer` inline padding to `12px` (`padding: 12px 12px 10px`) in `apps/desktop/src/chat/chatU3.css`. | Preserves the chat composer's left-edge `+` button placement contract (`e2e/attach.spec.ts`, keeping `1px` border plus `12px` left padding under `14px`) while keeping the U3 vertical breathing room, gap, surface, and radius tokens. | Gemini | Restore `padding: 14px 16px 12px 18px` in `apps/desktop/src/chat/chatU3.css`. |
