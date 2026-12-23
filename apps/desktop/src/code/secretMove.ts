// Move it out (item 293b): a key found in Kit's code moved into this Mac's keychain, on the page's side. The shell does the move
// (src-tauri/src/secret_move.rs) and writes down the exact move as an ask: the file, the line, the variable's name. This file opens
// that ask as an approval-core request and settles it there, once, by approval-core's own rules, as `runtime/skillInstallAsks.ts`
// does for an install. Only a request approval-core settled reaches the shell's `secret_move_settle`, which acts on the id alone,
// and which decides its own copy of the request under approval-core's rules in Rust before it moves anything, so a call that
// skipped this file's store is still held to them.
//
// The page never holds the key: an ask carries the line with the key masked and the line as it will be. Nothing here logs, keeps or
// shows a value. What it keeps is which file moved which name, in memory, so the note on the Code page can say so.
import { InMemoryApprovalStore, type ApprovalOption } from "@manut/approval-core";
import { useSyncExternalStore } from "react";
import { inTauri } from "../lib/tauri";
import { maskSecrets } from "../lib/secrets";
import { kindOf, type Need } from "./preview";

/** One key inside a [`MoveAsk`]: line number, chosen variable name, and masked before/after lines (item 293c). */
export interface MoveItem {
  line: number;
  name: string;
  before: string;
  after: string;
}

/** A move as the shell wrote it down. `before` is the line with every key masked; `after` the line as it will be. */
export interface MoveAsk {
  id: string;
  file: string;
  line: number;
  name: string;
  before: string;
  after: string;
  /** Every key this move takes out of `file`, in file order (one item for a single-key file, more for a multi-key move). */
  items?: readonly MoveItem[];
}

export interface MoveDone {
  file: string;
  name: string;
  /** Every variable name this move kept in the keychain, in file order. */
  names?: readonly string[];
}

/** Normalizes a `MoveAsk` to its ordered list of key items (compatible with single-key fixtures that omit `items`). */
export const askItems = (ask: MoveAsk): readonly MoveItem[] =>
  ask.items && ask.items.length > 0 ? ask.items : [{ line: ask.line, name: ask.name, before: ask.before, after: ask.after }];

/** Normalizes a `MoveDone` to its ordered list of moved variable names. */
export const doneNames = (done: MoveDone): readonly string[] => (done.names && done.names.length > 0 ? done.names : [done.name]);

export interface SecretMover {
  /** The ask to move all movable keys in `file` of `folder` into the keychain as `name` (one name or one name per key,
   *  or the names the code suggests). Rejects with the shell's word (`unsupported`, `no_key`, `not_quoted`, `bad_name`,
   *  `bad_file`, `too_large`, `bad_root`, `already_kept`). */
  ask(folder: string, file: string, name?: string | readonly string[]): Promise<MoveAsk>;
  /** The answer, after approval-core settled it: null for a No. Rejects with `changed`, `expired`, `not_found`, `keychain`, `write`, `already_kept`. */
  settle(id: string, yes: boolean): Promise<MoveDone | null>;
  withdraw(id: string): Promise<void>;
}

const word = (e: unknown): string => (typeof e === "string" ? e : e instanceof Error ? e.message : "failed");

class TauriSecretMover implements SecretMover {
  async ask(folder: string, file: string, name?: string | readonly string[]) {
    const { invoke } = await import("@tauri-apps/api/core");
    const single = typeof name === "string" ? name : null;
    const many = Array.isArray(name) ? [...name] : null;
    try {
      return await invoke<MoveAsk>("secret_move_ask", { root: folder, file, name: single, names: many });
    } catch (e) {
      throw new Error(word(e), { cause: e });
    }
  }
  async settle(id: string, yes: boolean) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return await invoke<MoveDone | null>("secret_move_settle", { id, yes });
    } catch (e) {
      throw new Error(word(e), { cause: e });
    }
  }
  async withdraw(id: string) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("secret_move_withdraw", { id }).catch(() => undefined);
  }
}

/** No shell here (dev, e2e, Practice): a made-up move of a line it never reads, so the flow can be shown and nothing is written. */
class MockSecretMover implements SecretMover {
  private n = 0;
  private readonly asks = new Map<string, MoveAsk>();
  async ask(_folder: string, file: string, name?: string | readonly string[]) {
    const list = Array.isArray(name) ? [...name] : [typeof name === "string" ? name : "STRIPE_KEY"];
    if (!list.length) throw new Error("bad_name");
    const seen = new Set<string>();
    for (const chosen of list) {
      if (!/^[A-Z_][A-Z0-9_]*$/.test(chosen) || seen.has(chosen)) throw new Error("bad_name");
      seen.add(chosen);
    }
    const masked = maskSecrets("ghp_A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8");
    const items: MoveItem[] = list.map((chosen, i) => {
      const lhs = i === 0 ? "stripeKey" : `key${i + 1}`;
      return {
        line: i + 1,
        name: chosen,
        before: `const ${lhs} = "${masked}";`,
        after: `const ${lhs} = (process.env.${chosen} ?? "");`,
      };
    });
    const first = items[0]!;
    const a: MoveAsk = { id: `move-${++this.n}`, file, line: first.line, name: first.name, before: first.before, after: first.after, items };
    this.asks.set(a.id, a);
    return a;
  }
  async settle(id: string, yes: boolean) {
    const a = this.asks.get(id);
    this.asks.delete(id);
    if (!a) throw new Error("not_found");
    const names = askItems(a).map((i) => i.name);
    return yes ? { file: a.file, name: names[0]!, names } : null;
  }
  async withdraw(id: string) {
    this.asks.delete(id);
  }
}

let mover: SecretMover | null = null;
export const getSecretMover = (): SecretMover => (mover ??= inTauri() ? new TauriSecretMover() : new MockSecretMover());
/** For a test: the mover the page uses. */
export const setSecretMover = (m: SecretMover | null): void => {
  mover = m;
};

// ---- the ask, settled once through approval-core ----------------------------------------------------------------------

const OPTIONS: readonly ApprovalOption[] = [
  { id: "yes", label: "yes", effect: "approve" },
  { id: "no", label: "no", effect: "decline" },
];

let store = new InMemoryApprovalStore();

/** Opens the shell's move as an approval-core request whose detail is the move as the shell wrote it. Its kind is `command`: the
 *  move changes the project's code and this Mac's keychain, which only the person decides. */
export async function openMoveAsk(ask: MoveAsk, folder: string): Promise<void> {
  const opened = await store.open({ id: ask.id, kind: "command", options: OPTIONS, detail: ask });
  if (!opened.ok) throw new Error(opened.refused);
  // which folder the ask is for, so its completion is recorded for that folder's file and no other lane's file of the same name
  folderOf.set(ask.id, folder);
}

export type MoveAnswer = { ok: true; done: MoveDone | null } | { ok: false; refused: string };

/** The person's Yes or No to move `id`. approval-core settles the request first; a refusal there stops here and the shell hears
 *  nothing, so a second press, or a press on a withdrawn ask, moves nothing. */
export async function answerMoveAsk(id: string, yes: boolean): Promise<MoveAnswer> {
  const decided = await store.decide({ requestId: id, optionId: yes ? "yes" : "no", seenRevision: 1, decidedBy: "this-mac", role: "owner" }, { running: {} });
  if (!decided.ok) return { ok: false, refused: decided.refused };
  try {
    const done = await getSecretMover().settle(id, yes);
    const folder = folderOf.get(id);
    folderOf.delete(id);
    if (done && folder !== undefined) noteMoved(folder, done);
    return { ok: true, done };
  } catch (e) {
    return { ok: false, refused: word(e) };
  }
}

/** Takes a waiting move back on both sides, so a later answer moves nothing. */
export async function withdrawMoveAsk(id: string): Promise<void> {
  folderOf.delete(id);
  await store.withdraw(id);
  await getSecretMover().withdraw(id);
}

export const moveAskRecord = (id: string) => store.get(id);

// ---- what was moved, for the note ---------------------------------------------------------------------------------------

const folderOf = new Map<string, string>();
const moved = new Map<string, string[]>();
// a folder and a file together name one file: lanes of one project each hold their own `src/pay.ts`
const movedKey = (folder: string, file: string): string => JSON.stringify([folder, file]);
const subs = new Set<() => void>();
let version = 0;

function noteMoved(folder: string, done: MoveDone): void {
  const key = movedKey(folder, done.file);
  const existing = moved.get(key) ?? [];
  const combined = [...existing];
  for (const name of doneNames(done)) {
    if (!combined.includes(name)) combined.push(name);
  }
  moved.set(key, combined);
  version++;
  subs.forEach((f) => f());
}

/** Every variable name moved out of `file` in `folder` during this run of the app, in move order. */
export const movedNames = (folder: string, file: string): readonly string[] => moved.get(movedKey(folder, file)) ?? [];

/** The name (or comma-separated names) `file`'s keys in `folder` were moved to the keychain as, or null. */
export const movedAs = (folder: string, file: string): string | null => {
  const list = movedNames(folder, file);
  return list.length ? list.join(", ") : null;
};

/** The preview's needs with every name moved out of `folder`'s files added: the moved code reads each by name, but no
 *  chat diff or `.env.example` need name it, so without this the shell would never look up its keychain item and the
 *  code would get a blank. Only names, never values; the shell puts the kept value over the sample as the process starts. */
export function withMoved(folder: string, needs: readonly Need[]): Need[] {
  const have = new Set(needs.map((n) => n.name));
  const added: Need[] = [];
  for (const [key, names] of moved) {
    if (JSON.parse(key)[0] !== folder) continue;
    for (const name of names) {
      if (have.has(name)) continue;
      have.add(name);
      added.push({ name, kind: kindOf(name) ?? "key" });
    }
  }
  return added.length ? [...needs, ...added] : [...needs];
}

export function useMovedVersion(): number {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => subs.delete(f)),
    () => version,
    () => version,
  );
}

/** Tests: start from no asks and nothing moved. */
export function resetSecretMoves(): void {
  store = new InMemoryApprovalStore();
  moved.clear();
  folderOf.clear();
  mover = null;
  version++;
}
