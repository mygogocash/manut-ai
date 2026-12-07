# Item 308b: `./thread` becomes `./chat`

The owner chose on 6 Dec 2026 ("yes to all", `2026-12-06-owner-answers.md`): the everyday word is chat, so the composer's
`./thread` command becomes `./chat`, and `./thread` keeps working as an old name for a while. The rows below are the
calls made while building it.

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 6 Dec 2026 | The picker's old row says "Old name for ./chat, still works" (new key `thread.cmdOld`, four dictionaries) | A person who sees both rows should know which to type and that the second is going away; it is the only on-screen word the rename adds | Claude | `thread.cmdOld` and `ThreadPicker.tsx` |
| 6 Dec 2026 | Enter or Tab in the picker takes the first row that fits what is typed (`./` and `./c` give `./chat`, `./th` gives `./thread`); Enter on a whole name of either sends it | The new name is what a person should learn, and the old one is still reachable by typing its start | Claude | `commandsFor` and `isWholeCommand` in `threadCommand.ts` |
| 6 Dec 2026 | The composer's token pill and the code names (`threadCommand`, `ThreadPicker`, `thread-picker` test ids, `thread.*` keys) keep their names; only the typed words change | The code says thread for the data (`thread.create`, `ThreadRow`), which is not what item 308 renames; renaming them would touch dozens of files for no change a person sees | Claude | A later refactor |
| 6 Dec 2026 | `./thread` has no removal date; it goes in one change that deletes `THREAD_CMD` from `CHAT_COMMANDS` | The owner said "for a while" and named no date, so the code does not guess one | Claude | Ask the owner for the date |
| 6 Dec 2026 | The "palette" and "help" have no command list to change: the composer's `./` picker is the only place commands are listed | A search of `apps/desktop` and `apps/web` found no other list; the web app has no `./` command | Claude | |
