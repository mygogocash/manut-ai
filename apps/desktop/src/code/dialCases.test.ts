import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { CASE_NOW, caseKey, plain, toCaseJson, type AskCase, type CommandCase, type DecideCase, type DialCases } from "./dialCases";

// Writes `dial.cases.json` from the calls the dial's own suites make, and holds the app to it (`dialCases.ts` says what it
// is for). The suites below run here once more with the three pure steps wrapped so that each distinct call is kept with
// what it answered. The text that gives must be the file's text, so CI fails when a change to the dial or its tests has
// not been written to the file: run
// `UPDATE_DIAL_CASES=1 pnpm --filter @manut/desktop exec vitest run src/code/dialCases.test.ts` and commit the file with
// the change, and a port is then held to the new answers too.

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const UPDATE = env?.UPDATE_DIAL_CASES === "1";
const FILE = join(dirname(fileURLToPath(import.meta.url)), "dial.cases.json");

// `kitAsks.ts` reads whether the tools are GNU's from `navigator.platform` (`gnuHere`), so a suite run on CI's Linux runner
// records `gnu: true` where a Mac records `false`, and the file could then be current on one of them only. The cases are
// recorded as on a Mac, the app's only shipped platform, before any suite is loaded; a suite that tests Linux says
// `gnu: true` itself.
vi.hoisted(() => {
  const nav = (globalThis as { navigator?: object }).navigator;
  if (nav) Object.defineProperty(nav, "platform", { value: "MacIntel", configurable: true });
  else Object.defineProperty(globalThis, "navigator", { value: { platform: "MacIntel" }, configurable: true });
});

const recorded = vi.hoisted(() => ({
  command: new Map<string, unknown>(),
  ask: new Map<string, unknown>(),
  decide: new Map<string, unknown>(),
  on: true,
}));

// Only a call from a suite is kept: the replay below runs the real functions, and the dial calls these steps from inside
// each other (`readAsk` reads a command by `readCommand`), which would keep a call no suite made.
vi.mock("./command", async (importActual) => {
  const actual = await importActual<typeof import("./command")>();
  return {
    ...actual,
    readCommand: (line: string, where: import("./command").Where) => {
      const result = actual.readCommand(line, where);
      if (recorded.on) recorded.command.set(JSON.stringify([line, where]), { line, where, result });
      return result;
    },
  };
});

vi.mock("./ask", async (importActual) => {
  const actual = await importActual<typeof import("./ask")>();
  return {
    ...actual,
    readAsk: (ask: import("./ask").AskWords, where: import("./command").Where) => {
      const result = actual.readAsk(ask, where);
      if (recorded.on) recorded.ask.set(JSON.stringify([ask, where]), { ask, where, result });
      return result;
    },
    decideAsk: (read: import("./ask").AskRead, project: import("./project").KitProject, keys: readonly string[], now?: number) => {
      const result = actual.decideAsk(read, project, keys, now ?? CASE_NOW);
      if (recorded.on) {
        // the notes of steps the dial stopped carry the clock's time and decide nothing, so they are not part of a case
        const kept = { ...project, blocked: [] };
        recorded.decide.set(JSON.stringify([read, kept, keys]), { read, project: kept, keys: [...keys], result });
      }
      return result;
    },
  };
});

// The suites the cases come from: the command reader's, the ask reader's and the dial's own.
import "./command.test";
import "./command.reads.test";
import "./command.phone.test";
import "./ask.test";
import "./ask.guarded.test";
import "./kitAsks.test";
import "./ask.reads309b.test";

function gathered(): DialCases {
  const list = <T>(m: Map<string, unknown>) => [...m.values()].map((c) => plain(c) as T);
  return { now: CASE_NOW, command: list<CommandCase>(recorded.command), ask: list<AskCase>(recorded.ask), decide: list<DecideCase>(recorded.decide) };
}

/** The first line where two texts part, for a failure that says where rather than printing both. */
function firstDifference(want: string, have: string): string | undefined {
  if (want === have) return undefined;
  const a = want.split("\n");
  const b = have.split("\n");
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) return `line ${i + 1}:\n  the file: ${a[i] ?? "(none)"}\n  the app:  ${b[i] ?? "(none)"}`;
  return "the texts differ in their line ends";
}

describe("dial.cases.json", () => {
  it("is what the dial's suites make it, so a port is held to the app's own answers", () => {
    recorded.on = false;
    const text = toCaseJson(gathered());
    if (UPDATE) writeFileSync(FILE, text);
    const diff = firstDifference(readFileSync(FILE, "utf8"), text);
    expect(diff, "dial.cases.json is not current: run it with UPDATE_DIAL_CASES=1 and commit the file").toBeUndefined();
  });

  it("keeps every kind of case, and a case once", () => {
    const file = JSON.parse(readFileSync(FILE, "utf8")) as DialCases;
    expect(file.command.length).toBeGreaterThan(100);
    expect(file.ask.length).toBeGreaterThan(50);
    expect(file.decide.length).toBeGreaterThan(50);
    // an unreadable ask and each of the dial's answers are among them, or the file would not test the refusals
    expect(file.ask.some((c) => c.result === null)).toBe(true);
    const answers = new Set(file.decide.map((c) => (c.result as { answer: string }).answer));
    // "refused" is the read of a key file (item 309b)
    expect([...answers].sort()).toEqual(["alone", "ask", "blocked", "refused"]);
    expect(new Set(file.command.map((c) => caseKey(c.line, c.where))).size).toBe(file.command.length);
    expect(new Set(file.decide.map((c) => caseKey(c.read, c.project, c.keys))).size).toBe(file.decide.length);
  });

  it("is answered the same by the app's own readers and dial, case by case", async () => {
    const file = JSON.parse(readFileSync(FILE, "utf8")) as DialCases;
    const { readCommand } = await vi.importActual<typeof import("./command")>("./command");
    const { readAsk, decideAsk } = await vi.importActual<typeof import("./ask")>("./ask");
    const wrong: string[] = [];
    for (const c of file.command) if (JSON.stringify(plain(readCommand(c.line, c.where))) !== JSON.stringify(c.result)) wrong.push(`command ${c.line}`);
    for (const c of file.ask) if (JSON.stringify(plain(readAsk(c.ask, c.where))) !== JSON.stringify(c.result)) wrong.push(`ask ${c.ask.command || c.ask.title}`);
    for (const c of file.decide) if (JSON.stringify(plain(decideAsk(c.read, c.project, c.keys, file.now))) !== JSON.stringify(c.result)) wrong.push(`decide ${c.read.line ?? c.read.what}`);
    expect(wrong).toEqual([]);
  });

  it("fails when an answer in the file is changed: the check is not blind", async () => {
    const file = JSON.parse(readFileSync(FILE, "utf8")) as DialCases;
    const { decideAsk } = await vi.importActual<typeof import("./ask")>("./ask");
    const c = file.decide.find((d) => (d.result as { answer: string }).answer === "alone")!;
    const mutant = { ...(c.result as object), answer: "ask" };
    expect(JSON.stringify(plain(decideAsk(c.read, c.project, c.keys, file.now)))).not.toBe(JSON.stringify(mutant));
  });
});
