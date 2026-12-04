// machinePick.ts, the freest-machine suggestion (items 108c and 108d), on the package's own terms: the count of agents at
// once is given, not read from memory (the desktop's adapter does that, apps/desktop/src/machines/pick.test.ts). Every
// rule is a table row, and each row is tried in both input orders, because the same state must always pick the same machine.
import { describe, expect, it } from "vitest";
import { type Candidate, pickMachine } from "../src/index";

const project = { remote: "github.com/shop/till", first: "a".repeat(40) };
const base: Candidate = {
  id: "a",
  name: "Mini",
  online: true,
  grant: { level: "work", terminal: false, manage: false },
  preference: "normal",
  atOnce: 3,
  working: 0,
  waiting: 0,
  disk: "ok",
  freeDisk: 100,
  projects: [project],
  agents: [{ id: "claude", ready: true }],
};

describe("which machine is the freest", () => {
  it.each<[string, Partial<Candidate>, string]>([
    ["preference first, over room", { preference: "prefer", working: 3 }, "b"],
    ["then room, which waiting lanes and working lanes both use up", { atOnce: 4 }, "b"],
    ["a waiting lane counts", { waiting: 1 }, "a"],
    ["a working lane counts", { working: 1 }, "a"],
    ["then free disk", { freeDisk: 200 }, "b"],
    ["then name", { name: "Air" }, "b"],
    ["then machine id, for an exact tie", {}, "a"],
    ["less often loses to normal even with more room", { preference: "less", atOnce: 9 }, "a"],
  ])("ranks by %s", (_, change, id) => {
    const b: Candidate = { ...base, id: "b", ...change };
    for (const input of [[base, b], [b, base]]) expect(pickMachine(input, project, "claude")?.machine.id).toBe(id);
  });
});

describe("which machine can take a thread at all", () => {
  it.each<[string, Partial<Candidate>]>([
    ["offline", { online: false }],
    ["Manual only", { preference: "manual" }],
    ["Watch", { grant: { level: "watch", terminal: false, manage: false } }],
    ["Answer, which has no Work", { grant: { level: "answer", terminal: false, manage: false } }],
    ["disk at the critical level", { disk: "critical" }],
    ["no such project", { projects: [] }],
    ["the same address with another first commit", { projects: [{ ...project, first: "b".repeat(40) }] }],
    ["the same first commit at another address", { projects: [{ ...project, remote: "other/till" }] }],
    ["no such agent", { agents: [] }],
    ["the agent not signed in", { agents: [{ id: "claude", ready: false }] }],
    ["a disk size that is not a number", { freeDisk: Number.NaN }],
    ["a negative lane count", { waiting: -1 }],
  ])("leaves out a machine that is %s", (_, change) => {
    expect(pickMachine([{ ...base, ...change }], project, "claude")).toBeNull();
  });

  it("still picks a full machine and says by how much it is full, and picks nothing from nothing", () => {
    const full: Candidate = { ...base, atOnce: 2, working: 2, waiting: 1 };
    expect(pickMachine([full], project, "claude")).toEqual({ machine: full, room: -1 });
    expect(pickMachine([], project, "claude")).toBeNull();
  });

  it("hands back the very object it was given, so a caller can tell which of its own it chose", () => {
    const other: Candidate = { ...base, id: "b", name: "Air" };
    expect(pickMachine([base, other], project, "claude")?.machine).toBe(other);
  });

  it("with a simulator need, picks only a machine that says it has those tools, and an unsaid one is left out (item 277b)", () => {
    const ios: Candidate = { ...base, id: "i", name: "Zed", tools: { ios: true, android: false } };
    const android: Candidate = { ...base, id: "a", name: "Yan", tools: { ios: false, android: true } };
    const silent: Candidate = { ...base, id: "s", name: "Abe" };
    expect(pickMachine([silent, android, ios], project, "claude", "ios")?.machine.id).toBe("i");
    expect(pickMachine([silent, ios, android], project, "claude", "android")?.machine.id).toBe("a");
    expect(pickMachine([silent, ios], project, "claude", "android")).toBeNull();
    // without a need the tools play no part: the name decides, as before
    expect(pickMachine([ios, android, silent], project, "claude")?.machine.id).toBe("s");
  });
});
