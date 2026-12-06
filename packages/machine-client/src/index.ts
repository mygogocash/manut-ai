/// A client of the person's machines, shared by the browser page (`apps/web/src/app/mac/`) and the desktop app
/// (`apps/desktop/src/machines/`), items 108d and 108e (`docs/multi-machine.md`, parts 4 and 12). Everything here is what
/// does not depend on where it runs: no storage, no browser or shell calls and no UI. What differs is handed in as a
/// `MacBackend`: the vault that keeps each machine's record (IndexedDB in the page, the keychain item in the desktop), the
/// passkey that answers the machine's challenges (the browser's in the page, the shell's key in the desktop), the socket,
/// the clock and the pairing.
///
/// - The record of one machine (`vault.ts`): host id, device id, door token, K as a key that cannot be exported, the
///   passkey's id, and the roads it knows; one explicit projection, so no chat or state reaches a vault.
/// - The roads and the session (`relay.ts`, `session.ts`): the relay's socket, the tailnet's door, one encrypted session
///   with the machine's own K, and the requests inside it.
/// - Pairing (`pair.ts`) and the answers a passkey signs (`decision.ts`).
/// - What a machine sends (`wire.ts`, `work.ts`, and a remote lane's files in `files.ts`), each read as `unknown` and kept
///   only if it has its shape.
/// - One machine's state (`remote.ts`: the chats, an open chat, the grant it holds, each action only at its level) and
///   the list of them (`machines.ts`), with New thread's machine chip (`threads.ts`).
/// - Finding words in a machine's chats (`search.ts`, item 348b): the one matching rule, order and bounds the Mac and Practice
///   answer with, and the reader of their answer.
/// - The request table and the freest-machine rule are `@manut/remote-channel`'s (`levels.ts`, `machinePick.ts`).
export * from "./decision";
export * from "./live";
export * from "./machines";
export * from "./management";
export * from "./move";
export * from "./notify";
export * from "./pair";
export * from "./passkeys";
export * from "./relay";
export * from "./remote";
export * from "./search";
export * from "./session";
export * from "./sendFile";
export * from "./threads";
export * from "./vault";
export * from "./wire";
export * from "./work";

export * from "./terminal";
export * from "./preview";
export * from "./files";
export * from "./simulators";
export * from "./terminalIo";
