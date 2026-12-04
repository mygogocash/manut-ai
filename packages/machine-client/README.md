# @manut/machine-client

The client of a person's machines (`docs/multi-machine.md`, items 108d and 108e), shared by the browser page
(`apps/web/src/app/mac/`) and the desktop app (`apps/desktop/src/machines/`). It is what does not depend on where it runs:
no browser storage, no shell calls and no UI. Each app hands in what differs as a `MacBackend` (`src/remote.ts`): the vault
that keeps one record per machine, the passkey that answers a machine's challenges, the socket, the clock and the
pairing. `liveBackend` (`src/live.ts`) builds one from those.

| File | What it is |
| --- | --- |
| `vault.ts` | One machine's record (`PairedMac`: host id, device id, door token, K as a key that cannot be exported, the passkey's id, the roads it knows), the vault interface, the one projection every vault writes through, and the memory vault |
| `passkeys.ts` | The passkey interface and its two errors. The browser's is `navigator.credentials` (apps/web); the desktop's is a keychain key the shell makes and uses (apps/desktop) |
| `relay.ts`, `session.ts` | The relay's socket, the tailnet's door, the roads tried in order, and one encrypted session with the machine's own K |
| `pair.ts`, `decision.ts` | Pairing as a device of its own, and the answers a passkey signs |
| `wire.ts`, `work.ts` | What a machine sends, each read as `unknown` and kept only if it has the shape |
| `remote.ts` | One machine's state: its chats, up to 8 kept chats in memory with their cursors (the one on screen, and those left, shown at once as of a time and caught up on going back; item 278c), the grant it holds, each action sent only at the level that covers it |
| `move.ts` | Moving a project (item 108i): the plan a machine lists and the digest both passkeys are bound to, the limits, and `runMove`, which carries the chunks from one machine to another |
| `machines.ts`, `threads.ts` | The list of machines, and New thread's machine chip (Freest or a machine picked, shown before Start) |
| `notify.ts` | The push interface (the browser's only; the desktop has none) |
| `terminal.ts` | A terminal from a machine (item 108f): the scrollback (5,000 lines and 8 MiB, in memory only), `MachineTerminal` (what one terminal sends, and how it ends and erases itself) and the one check on output (base64url, at most 16 KiB). The emulator is the app's: the desktop draws it, and the web half waits for the owner |

The request table and the freest-machine rule are `@manut/remote-channel`'s (`levels.ts`, `machinePick.ts`). The machine
still checks every request twice (108b); this client only stops offering what would be refused.

## Tests

`pnpm --filter @manut/machine-client test`. The kept chats' tests (`test/macKept.test.ts`) run against a machine a test answers by hand, one that numbers each chat's events like its journal and can hold an answer back. The stand-ins are in `test/kit.ts` (a clock moved by hand, a stand-in passkey laid
out as WebAuthn Level 3 does, a relay socket whose other end is a scripted Mac); the page's own tests that stay in
`apps/web/test` take the same ones through `apps/web/test/macKit.ts`. The page against the desktop's real `Server`
(`apps/web/test/machineWork.test.ts`) and against the real relay in workerd (`apps/api/test/remote-phone.test.ts`) run this code.
