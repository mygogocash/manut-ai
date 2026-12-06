// machinePick.ts, the freest-machine suggestion (items 108c and 108d, and 278f for what a machine is kept for), on the package's
// own terms: the count of agents at once is given, not read from memory (the desktop's adapter does that,
// apps/desktop/src/machines/pick.test.ts). Every rule is a table row, and each row is tried in both input orders, because the
// same state must always pick the same machine.
import { describe, expect, it } from "vitest";
import { type Candidate, type CandidateRole, type ProjectIdentity, leftOutByRole, pickMachine } from "../src/index";

const project = { remote: "github.com/shop/till", first: "a".repeat(40) };
const website = { remote: "github.com/shop/website", first: "c".repeat(40) };
const base: Candidate = {
  id: "a",
  name: "Mini",
  online: true,
  grant: { level: "work", terminal: false, manage: false },
  preference: "normal",
  role: { kind: "any" },
  atOnce: 3,
  working: 0,
  waiting: 0,
  disk: "ok",
  freeDisk: 100,
  projects: [project],
  agents: [{ id: "claude", ready: true }],
};
/** A machine kept for these projects (docs/multi-machine.md, part 14), as the identities its role names. */
const keptFor = (...projects: ProjectIdentity[]): CandidateRole => ({ kind: "projects", projects });
const named: CandidateRole = { kind: "named" };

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
    // What a machine is kept for (part 14): the Freest rule never offers one the machine would refuse or was told to hold back.
    ["kept for picking by name", { role: named }],
    ["kept for other projects", { role: keptFor(website) }],
    ["kept for no project at all, as when every project it named is gone", { role: keptFor() }],
    ["kept for the same address with another first commit", { role: keptFor({ ...project, first: "b".repeat(40) }) }],
    ["kept for the same first commit at another address", { role: keptFor({ ...project, remote: "other/till" }) }],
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

describe("a machine kept for this project", () => {
  // The machine's own say is the first thing a pick reads, before the person's preference, and what follows is as it always was.
  it.each<[string, Partial<Candidate>, Partial<Candidate>, string]>([
    ["over a machine the person prefers, though the person put it Less often", { preference: "prefer" }, { role: keptFor(project), preference: "less" }, "b"],
    ["over a machine with more room", { atOnce: 9 }, { role: keptFor(project) }, "b"],
    ["even when it is full, so the thread waits there and the chip says so", {}, { role: keptFor(project), working: 3, waiting: 2 }, "b"],
    ["over a machine with more free disk", { freeDisk: 900 }, { role: keptFor(project) }, "b"],
    ["over a machine whose name sorts first", { name: "Air" }, { role: keptFor(project), name: "Zed" }, "b"],
    ["when its role names other projects too", {}, { role: keptFor(website, project) }, "b"],
    ["then preference between two kept for it", { role: keptFor(project), preference: "prefer" }, { role: keptFor(project) }, "a"],
    ["then room between two kept for it", { role: keptFor(project) }, { role: keptFor(project), atOnce: 4 }, "b"],
    ["then free disk between two kept for it", { role: keptFor(project) }, { role: keptFor(project), freeDisk: 200 }, "b"],
    ["then name between two kept for it", { role: keptFor(project) }, { role: keptFor(project), name: "Air" }, "b"],
  ])("is put first: %s", (_, changeA, changeB, id) => {
    const a: Candidate = { ...base, ...changeA }, b: Candidate = { ...base, id: "b", ...changeB };
    for (const input of [[a, b], [b, a]]) expect(pickMachine(input, project, "claude")?.machine.id).toBe(id);
  });

  it("changes nothing for machines kept for Anything, which rank on their preference as before roles", () => {
    const a: Candidate = { ...base, preference: "prefer" }, b: Candidate = { ...base, id: "b" };
    for (const input of [[a, b], [b, a]]) expect(pickMachine(input, project, "claude")?.machine.id).toBe("a");
  });

  it.each<[string, Partial<Candidate>]>([
    ["Manual only, which the person chose for themselves", { preference: "manual" }],
    ["offline", { online: false }],
    ["at the critical disk level", { disk: "critical" }],
    ["without Work", { grant: { level: "answer", terminal: false, manage: false } }],
    ["without the agent ready", { agents: [{ id: "claude", ready: false }] }],
    ["without that project", { projects: [] }],
  ])("is not brought back by its role when it is %s", (_, change) => {
    expect(pickMachine([{ ...base, role: keptFor(project), ...change }], project, "claude")).toBeNull();
  });

  it("is left out of a pick of another project, and the machine for that project is offered for it", () => {
    const forWebsite: Candidate = { ...base, id: "w", name: "Studio", role: keptFor(website), projects: [project, website] };
    expect(pickMachine([forWebsite], project, "claude")).toBeNull();
    expect(pickMachine([forWebsite], website, "claude")?.machine.id).toBe("w");
  });
});

describe("the machines left out for what they are kept for", () => {
  const fits: Candidate = { ...base, id: "a", name: "Mini" };
  const byName: Candidate = { ...base, id: "b", name: "Air", role: named };
  const elsewhere: Candidate = { ...base, id: "c", name: "Studio", role: keptFor(website) };

  it("are those that would take the thread but for their role, by name, whatever order they came in", () => {
    // Each of the rest is out for another reason too, so its role is not what left it out.
    const rest: Candidate[] = [
      { ...base, id: "d", role: named, online: false },
      { ...base, id: "e", role: named, preference: "manual" },
      { ...base, id: "f", role: keptFor(website), projects: [] },
      { ...base, id: "g", role: keptFor(website), disk: "critical" },
      { ...base, id: "h", role: named, agents: [] },
    ];
    for (const input of [[fits, elsewhere, byName, ...rest], [...rest, byName, elsewhere, fits]]) {
      expect(leftOutByRole(input, project, "claude").map((m) => m.id)).toEqual(["b", "c"]);
    }
  });

  it("are none when no role is in the way, and none from nothing", () => {
    expect(leftOutByRole([fits, { ...base, id: "k", role: keptFor(project) }], project, "claude")).toEqual([]);
    expect(leftOutByRole([], project, "claude")).toEqual([]);
  });

  it("hand back the very objects they were given", () => {
    expect(leftOutByRole([elsewhere], project, "claude")[0]).toBe(elsewhere);
  });
});
