# Item 237s: Kit asks for a secret mid-turn, and a key found in the code is moved out

Item 237d's canvas pass listed this row from row 293's words ("each its own design"). Item 293b (#664, merged 7 Dec 2026)
had already designed and built both parts (`docs/decisions/293b-leftovers.md`).

| Date | Decision | Why | By | Undo by |
| --- | --- | --- | --- | --- |
| 9 Dec 2026 | 237s is marked covered by 293b (#664) and not built again; its issue (#871) is closed | 293b built both parts: the chat asks for a secret mid-turn when Kit's change reads a name the project keeps no value for (`SecretNeed` in `SessionView.tsx`), and Move it out takes a key found in the code into this Mac's keychain through an ask settled in approval-core's Rust twin (`secret_move.rs`, `MoveOut.tsx`). Where 237s's words differ, 293b decided it on purpose: no block Kit writes, since no agent we run has a message for one, and a kept value reaches only processes the shell starts, never Kit's own commands, which could print it into Kit's context | Claude (lead) | A new row for any part of the canvas's StatesCodeDev board that 293b does not draw |
