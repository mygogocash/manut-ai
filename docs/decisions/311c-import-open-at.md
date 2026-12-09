# Item 311c: an imported chat opens at the message a search found

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 8 Dec 2026 | The reader trusts the hit's place ("#3", a position in the chat) only while that message still holds the words searched; otherwise it opens at the top with no mark. A message changed in a way that still holds the words keeps its mark; no fingerprint of the message is stored, so that case is not told apart | A second import of the same chat can change what stands at a position, and opening at a wrong message is worse than at the top. The check is `findHitMessage` in `src/chatgpt/findAt.ts` | Claude | Drop the text check there |
| 8 Dec 2026 | The mark is a ring plus a visible label "Found by your search" and `aria-current="true"` on the message | A mark that rests on colour alone does not reach everyone, and a screen reader hears the label and the current item | Claude | `.gpt-msg.found` in `chatgpt.css`, `gpt.foundHere` |
| 8 Dec 2026 | The scroll runs from the ref callback of the marked message, once per chat and message, with `block: "center"` | The callback fires when the message is drawn, so a long chat scrolls only once it exists, with no timer; the list stays scrollable to the top | Claude | `markRef` in `Chatgpt.tsx` |
| 8 Dec 2026 | The hit travels in `openChatgpt({ kind: "chat", id, found: { at, query } })`, not in the store | It is a property of this one opening; a row found by title alone passes none and opens at the top | Claude | `ChatFoundAt` in `src/chatgpt/open.ts` |
