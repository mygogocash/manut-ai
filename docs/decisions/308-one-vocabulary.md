# Item 308: one vocabulary and plain error messages

## The vocabulary

The everyday screens use four nouns. Everything else is retired from them.

| Say | For | Never on an everyday screen | Where the old word stays |
| --- | --- | --- | --- |
| chat | a conversation with Manut or with a team member | thread, conversation, session | Code's lanes and terminals; `./chat` is the typed command (`./thread` is its old name, item 308b) |
| team member | an AI member of the team | bot, agent, teammate | Code and Settings > Agents say agent; Under the hood says what it runs |
| job | work a team member does | task for a person's work, run | Plans and Tasks keep their own names |
| Manut | the AI that answers first and hands work on | assistant, operator | |

*Lane*, *terminal*, *session* and *agent* stay only on Code and under Under the hood.

## Calls

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 4 Dec 2026 | `src/i18n/vocabulary.test.ts` scans the English of the everyday key prefixes (`EVERYDAY`) for bot, thread, teammate and agent, and for gateway, runtime, vault, outpost, operator, host, token and session, with the `{placeholders}` and `./thread` taken out first. It also scans ja, ko and zh for the retired words. A key a developer reads stays in `DEVELOPER_KEYS` with its reason | A list of areas, not a list of words to fix, so a new string in an everyday area is checked without anyone remembering to add it | Claude | Remove a prefix from `EVERYDAY`, or a key into `DEVELOPER_KEYS` |
| 4 Dec 2026 | `ask.offline` is "{bot} can't be reached. Check your internet, then try again."; `mode.offline` is "Offline. Check your internet, then try again."; `mode.signedOut` is "Signed out of {host}. Sign in again to go on."; `mode.unavailable` is "{host} is not answering. Try again in a moment."; `mode.open` is "Connection settings" | Each says what happened, then the one thing to do, with no gateway or runtime in it. `{host}` stays where the name is what the person must recognise | Claude | `i18n/*/ask.ts`, `mode.ts` |
| 4 Dec 2026 | The vault errors that were not on another item's branch (`conn.err.signInGone`, `unavailable`, `passwordAgain`) say "saved sign-ins" and not "the vault". The other `conn.err.*` and `outpost.err.*` keys stay for items 300b and 305, which rewrite them; the scan does not yet cover the `conn` and `outpost` areas, so those merges stay clean | The brief names those keys as in flight; a second edit would conflict | Claude | Add `conn` and `outpost` to `EVERYDAY` once 300b and 305 are merged |
| 4 Dec 2026 | The Chinese words for thread (线程, 消息列, 话题) all become 聊天, Japanese スレッド becomes チャット, Korean 스레드 becomes 채팅; bot becomes チームメンバー, 팀원, 团队成员 | One word per noun in each language, the one the team page already used for "Team members" | Claude | The `SWAPS` of the change, in git history |
| 4 Dec 2026 | `thread.kind.chat` was "Conversation" in all four languages (never translated); it is now "Chat" and translated | The table's word, and the dictionary had no translation | Claude | `i18n/*/thread.ts` |
| 4 Dec 2026 | `lk.thread` and `lk.k.thread` keep "thread": they name a Slack or Discord thread a link points to, the other app's own word | The word is the platform's, not ours | Claude | `i18n/*/lk.ts` |
| 4 Dec 2026 | The `./thread` command keeps its name; its picker row and messages say chat | Renaming a typed command is a code change with its own tests and muscle memory; the screen words are what the brief asked for | Claude | `chat/parts/threadCommand.ts` and `thread.cmd*` |
| 4 Dec 2026 | "Conversation" is swept from the scanned areas (`thread.*`, `row.removeChat`, `history.pastMore`, `look.widthHint`) and joins the scan; `rt.chat.*`, `reach.buddy.*` and `ss.*` still say conversation: the first two are the connected runtime's refusals that items 300 to 305 rewrite, and `ss.*` is Code | The same merge-safety call as the row below | Claude | Add `rt` and `reach` to `EVERYDAY` after those merge |
| 4 Dec 2026 | Not changed, for the keys other branches change: `chat.stuck`, `cmp.regen*`, `history.findPh`, `history.reading`, `set.allBotsNav`, `set.shop`, `signin.*`, `tl.greet.*`, `wf.file.project`, `key.newChat`, `key.newSession` | Items 300 to 307 are in the merge queue | Claude | Sweep them after those merge |
| 4 Dec 2026 | Left for a follow-up, not swept: the Plugins page, Plans, Peers, Machines, Tasks, Gate, oh-my-hermes and Pull request threads (`plug`, `plans`, `peer`, `machines`, `tasks`, `gate`, `omh`, `omhp`, `prs`) say bot or thread in places | They describe Hermes, remote computers or review threads, where the word is the tool's own; they are not in `EVERYDAY` | Claude | Add the prefixes to `EVERYDAY` and fix what the scan finds |
