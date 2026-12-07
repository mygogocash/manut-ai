# Item 343c: the phone sends a file with no words

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 7 Dec 2026 | Only the phone's Mac-chat composer (`ChatPage`) sends a file with no words. The chat with Manut (`ManutThread`) still needs words. | The Mac's `send_file` takes empty words and `MacRemote.sendMessage` already passes them; the companion route in `apps/api/src/chat.ts` answers `invalid_text` for empty text, and changing that API is not this item. | Claude | Pass `hasFile` from `ManutThread` once the API takes it. |
| 7 Dec 2026 | The composer gets an opt-in `hasFile` prop that makes Send ready with no words, instead of a default. | The other composers (Manut, cloud pages, voice) must keep refusing an empty message, as their wires do. | Claude | `packages/mobile-ui/src/chat/Composer.tsx` |
| 7 Dec 2026 | A file sent with no words shows no empty bubble, in the sent row and in the thread: the file's name and length, or its name, stand alone. | An empty rounded bubble reads as a bug. The receipt line and the file line still name the message for a screen reader. | Claude | `ChatPage.tsx` `Bubble` and `Sent` |
| 7 Dec 2026 | A send with no words is matched to the arriving message only by a message with no words that names a file (`reconcile`). | Empty words equal any other wordless message, so a bare match would let an unrelated wordless message clear the receipt and its Try again. | Claude | `chat/model.ts` `reconcile` |
