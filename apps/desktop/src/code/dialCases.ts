// Kit's dial as one case file (item 223, from item 207's study, `docs/session-core-rust.md`).
//
// `dial.cases.json` holds what the dial's three pure steps answered, as the calls the existing suites make: the command
// reader (`readCommand`, ./command), the ask reader (`readAsk`) and the dial's decision (`decideAsk`, both ./ask). A port of
// the dial to Rust, if the lead ever decides on one, reads the file and must answer every case the same, as
// `mask-secrets` shares `secrets.cases.json` (item 205) and approval-core shares `test/cases.json` (item 215).
//
// The file is written by running this app's own tests (`dialCases.test.ts`), never by hand, and CI fails when it is not
// current. `kitAsks.ts`'s stateful part (the folders a shell may be in, the branch, the keys counted per chat) is not in it:
// those are the store's job, and each case already carries the `from`, `branch` and `tags` the dial was given.
//
// JSON has no `undefined`: a field the call left out is left out of the case too, and a port treats a missing field as
// the reader does.
import type { AskRead, AskWords } from "./ask";
import type { ReadCommand, Where } from "./command";
import type { KitProject } from "./project";

/** The time every `decideAsk` case is decided at, so that the file does not move with the clock. The dial's connection is
 *  `ON_THIS_MAC` (no practice period), so no answer depends on it; it is fixed all the same. */
export const CASE_NOW = 1_700_000_000_000;

export interface CommandCase {
  line: string;
  where: Where;
  result: ReadCommand;
}

export interface AskCase {
  ask: AskWords;
  where: Where;
  /** Null: an ask the dial cannot read, which waits for the person. */
  result: AskRead | null;
}

export interface DecideCase {
  read: AskRead;
  project: KitProject;
  keys: string[];
  result: unknown;
}

export interface DialCases {
  now: number;
  command: CommandCase[];
  ask: AskCase[];
  decide: DecideCase[];
}

/** `value` as the plain JSON the file keeps: no `undefined`, and a copy nothing else holds a reference to. */
export const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** A stable text for a case's inputs, so a call the suites make twice is one case. */
export const caseKey = (...inputs: unknown[]): string => JSON.stringify(inputs);

/** The file's text: the cases in the order they were first seen, which is the order the suites run in. */
export const toCaseJson = (cases: DialCases): string => {
  // one case to a line: a changed answer is then one changed line in a review, and the file stays small
  const part = (list: readonly unknown[]) => `[\n${list.map((c) => ` ${JSON.stringify(c)}`).join(",\n")}\n ]`;
  return `{\n "now": ${cases.now},\n "command": ${part(cases.command)},\n "ask": ${part(cases.ask)},\n "decide": ${part(cases.decide)}\n}\n`;
};
