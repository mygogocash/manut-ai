# Item 383c4b: each thing asked of Manut on Home is a chat of its own

The second part of item 383c4 (`docs/design/team-first/README.md`, section 4), after [383c4a](383c4a-a-chat-with-everything.md), which gave a chat of Manut's own what his main chat has. Paths are under `apps/desktop/src/` unless they name another folder.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 26 Dec 2026 | What is typed on Home for Manut, or for a character, opens a new chat, with either key, as what is typed there for any other member already did. This replaces the 3 Dec row "Chat goes where Team went" in [2026-12-03-home-chat-make.md](2026-12-03-home-chat-make.md), and "in Manut's main chat" in the row on who gets it in [382b-one-box.md](382b-one-box.md) | One chat held everything a person had ever asked. The approved design keeps each request in a chat of its own, found again by its words. The 3 Dec reason was that a new chat could not hand a job on. Since [383c3c](383c3c-ask-in-the-chat.md) every chat with Manut can | Owner, with the design | `recipients` in `pages/home.ts` |
| 26 Dec 2026 | Manut's main chat stays, under his name in the side menu. What is sent to him from another page still goes there: a routine run now, and what is typed in the box of the Routines page or the Plugins page | What was said in it stays in reach, and the approved design changes what is asked on Home | Claude | `sendTo` in the pages that call it |
| 26 Dec 2026 | On a gateway of the person's own, Home still sends to Manut's main chat | Home's box takes files, and there a file goes with the main chat's next message, whichever chat it was picked for (`threadFiles`) | Claude | `ownChats` in `pages/HomePage.tsx` |
| 26 Dec 2026 | In Practice a new chat with Manut starts with the AI and the effort picked in his main chat. It does not start with that chat's approval level: a new chat asks first. This replaces the 3 Dec row on a chat Home has not made yet in [248-chat-box.md](248-chat-box.md), which started it with neither | With a chat for each thing asked, an AI picked once would have to be picked every time. How far he may go without asking was said of one chat, and must not reach another without a word | Claude | `begin` in `runtime/mock/buddy.ts` |
| 26 Dec 2026 | So an AI or an effort picked on Home is set in Manut's main chat at once. An approval level picked there is held for the next chat alone, with the member and in the workspace it was picked for, and is let go once that chat has it. Bypass is not offered there, as before. This replaces the row on what is picked for a chat not made yet in [382b-one-box.md](382b-one-box.md) | The box must show what the next message will be answered with. The level was kept by member only, so it would have followed the person to the Manut of another workspace | Claude | `held` in `pages/HomeBox.tsx` |
| 26 Dec 2026 | On Home, the line over the box no longer says that another AI answered last when the words go to a chat not made yet | Nobody has answered in that chat | Claude | `scope` in `chat/RouteStatusBar.tsx` |
| 26 Dec 2026 | The row of the open chat is lit in Recents, as a page's row is, and a screen reader is told it is the current one | With a chat for each thing asked, the list has to say which one is open. The approved drawing has it so | Claude | `current` in `sidebar/Sidebar.tsx` |

What it costs:

- What was said in one chat is not known in the next. Manut answers from the chat he is asked in, and on Connected from what the team knows as well. "And yesterday?" typed on Home is a new question.
- In Practice each new chat starts the person's agent anew; once `LIVE` (two) are open, a new start closes the idle process used longest ago, except while every open process is answering, when `spare()` returns without closing one and more than two run for a while (`runtime/mock/buddy.ts`), so the first answer in a chat waits for that start.
- On Connected a model names each chat once, after Manut's first answer in words (`POST /v1/chat/threads/title`). That is a small paid call for each thing asked, where the one chat that held them all had one.
- On Connected a workspace keeps at most 500 chats ([383c1](383c1-kept-in-its-chat.md)). At twenty a day that is 25 days. What is asked next is then refused: the words stay in the chat that opened, with the reason, which says to remove a chat, and Try again. More than 500 needs an item of its own: the list read in pages, and each chat a record of its own.

Left out: an older install that still has the setup question open shows it in Manut's main chat, and not in each new one.

Not verified: the browser tests run over Practice and over a stand-in for the service. Nobody has used it with the real one.

Not built here: Recents showing a request once ([383c4c](383c4c-recents-has-chats.md)), the header as the approved drawing has it (383c4d), and a restart that opens the chat the person was in (383c4e). Until the last one, a restart from a chat of Manut's own opens his main chat.
