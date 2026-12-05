# Item 301: a new chat is one keystroke, and Home's box is the chat's box

The lead's UX cross-check of 4 Dec 2026, for the new audience (the owner, 4 Dec: anyone who already uses ChatGPT for work,
and small and medium businesses of any kind). In ChatGPT ⌘N and ⌘⇧O start a chat; here ⌘N started a coding session, and
Home's ask box was a one-line input with no attach.

Part 2 of the brief (Home's box as the chat's box, with attach) was built by item 248, which merged into alpha while this
item was being made (`docs/decisions/248-chat-box.md`); this item took none of its own version, kept only the keys and
hands the cursor to 248's box.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 5 Dec 2026 | The unit test and the five browser specs that still asserted ⌘N for the + menu (`KitPanel.test.tsx`, `keys-shown`, `palette`, `quiet-sweep`, `terminals`, `integrate`) now assert ⇧⌘N (Ctrl+Shift+N elsewhere), and the two that pressed the key open the Code page first | They described the key this item moved; CI went red on them twice. The skipped `sessions-manage.spec.ts` is left as it is | Claude | Revert the spec edits with the key |
| 4 Dec 2026 | ⌘N and ⌘⇧O are one new action, `new-chat` ("New chat with Manut", in the Chat group), last in `KEY_ACTIONS`; it opens Home if another page is open and puts the cursor in the box (`src/app/newChat.ts`, the way `newMenu.ts` waits for a menu that is not drawn yet). On Windows and Linux the same keys with Ctrl | The owner's audience knows ChatGPT's keys. A new action added last keeps every key a person already set, and the one request module copes with Home not being drawn yet | Claude | `new-chat` in `src/app/keys.ts`, `shortcuts.ts` and `keyList.ts` |
| 4 Dec 2026 | `new-session` is ⌘⇧N (Ctrl+Shift+N elsewhere) and acts only while the Code page is open; elsewhere the key is left alone, not even stopped. ⌘T is no longer a key (it was a second key for it on macOS only) | The coding session's + menu is on the Code page, so the old jump to it from anywhere is what made ⌘N a developer's key. ⌘T is a browser's new tab, which now has no meaning in this app, and Ctrl+T elsewhere stays a terminal program's | Claude | The `new-session` default in `src/app/keys.ts` and its handler in `shortcuts.ts` |
| 4 Dec 2026 | A person who had kept ⌘N for New session keeps it: New chat is checked after New session in `shortcutFor`, and its default does not take a key another action already has by being kept. The ⌘⇧O of the open-window test moved to ⌘⇧U | A key the person set is theirs (keys.ts's own rule for every later default) | Claude | The order in `shortcutFor` |
| 4 Dec 2026 | The palette's "New chat or terminal" row stays (it opens the + menu on the Code page and now shows ⌘⇧N); its words and the key sheet's row say "New coding session or terminal (Code page)" for the key. The palette has no new row for a new chat: Home is one click and ⌘N | The row's menu is the Code page's, and a second row would add a way to do the same | Claude | Add a row to `src/palette/registry.ts` with `keyAction: "new-chat"` |
| 4 Dec 2026 | Home's box takes the cursor for a new chat through its own wrapper (`HomeBox.tsx`, `onNewChat`), finding its textarea inside it, not through a ref passed down into the Composer | Item 248 owns the Composer's props; a lookup inside Home's own wrapper adds nothing to them and cannot reach another box on the page | Claude | The `onNewChat` effect in `HomeBox.tsx` |
