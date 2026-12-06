import { expect, it } from "vitest";
import { pickMachine, type Candidate } from "./pick";
const project = { remote: "github.com/shop/till", first: "a".repeat(40) };
const base: Candidate = { id: "a", name: "Mini", online: true, grant: { level: "work", terminal: false, manage: false }, preference: "normal", role: { kind: "any" }, memory: 8 * 1024 ** 3, working: 0, waiting: 0, disk: "ok", freeDisk: 100, projects: [project], agents: [{ id: "claude", ready: true }] };
it.each([
  ["preference", { preference: "prefer", working: 4 }, "b"],
  ["room", { memory: 32 * 1024 ** 3 }, "b"],
  ["waiting counts", { waiting: 1 }, "a"],
  ["working counts", { working: 1 }, "a"],
  ["disk", { freeDisk: 200 }, "b"],
  ["name", { name: "Air" }, "b"],
  ["stable identity tie", {}, "a"],
  ["less often", { preference: "less", memory: 32 * 1024 ** 3 }, "a"],
] as [string, Partial<Candidate>, string][])("ranks by %s", (_, change, id) => {
  const b = { ...base, id: "b", ...change };
  for (const input of [[base, b], [b, base]]) expect(pickMachine(input, project, "claude")?.machine.id).toBe(id);
});
it.each([
  { online: false }, { preference: "manual" }, { grant: { ...base.grant, level: "answer" } }, { disk: "critical" },
  { projects: [] }, { projects: [{ ...project, first: "b".repeat(40) }] }, { projects: [{ ...project, remote: "other/till" }] },
  { agents: [] }, { agents: [{ id: "claude", ready: false }] }, { freeDisk: NaN }, { waiting: -1 },
] as Partial<Candidate>[])("excludes ineligible state %j", (change) => expect(pickMachine([{ ...base, ...change }], project, "claude")).toBeNull());
it("still picks when all are full, with the signed room so the chip can say it waits", () => {
  const a = { ...base, working: 2, waiting: 1 };
  expect(pickMachine([a], project, "claude")).toEqual({ machine: a, room: -1 });
  expect(pickMachine([], project, "claude")).toBeNull();
});
it("passes a simulator need to the shared rule and hands back the candidate it chose (item 277b)", () => {
  const withIos = { ...base, id: "i", name: "Zed", tools: { ios: true, android: false } };
  expect(pickMachine([base, withIos], project, "claude", "ios")?.machine).toBe(withIos);
  expect(pickMachine([base], project, "claude", "ios")).toBeNull();
});
// What a machine is kept for (item 278f) passes through the desktop's adapter to the shared rule.
it.each([
  ["kept for other projects", { role: { kind: "projects", projects: [{ ...project, first: "b".repeat(40) }] } }],
  ["kept for no project", { role: { kind: "projects", projects: [] } }],
  ["kept for picking by name", { role: { kind: "named" } }],
] as [string, Partial<Candidate>][])("leaves out a machine %s, even when it has the most room", (_, change) => {
  const kept = { ...base, id: "b", memory: 32 * 1024 ** 3, ...change };
  expect(pickMachine([kept, base], project, "claude")?.machine.id).toBe("a");
  expect(pickMachine([kept], project, "claude")).toBeNull();
});
it("puts first a machine kept for this project, ahead of the person's preference and of room", () => {
  const kept = { ...base, id: "b", preference: "less", working: 2, role: { kind: "projects", projects: [project] } } as Candidate;
  const preferred = { ...base, id: "c", preference: "prefer", memory: 32 * 1024 ** 3 } as Candidate;
  expect(pickMachine([preferred, kept], project, "claude")?.machine.id).toBe("b");
});
