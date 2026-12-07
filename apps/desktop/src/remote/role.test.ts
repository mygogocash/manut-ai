// A machine's role (docs/multi-machine.md, part 14; item 278e): what is kept as `manut.remote.role`, how it is read back, and the one rule
// both `start` guards use. The guards' places are tested where they live (work.test.ts before the challenge, fromMachine.test.ts before the
// lane opens); these tests pin what a role is.
import { afterEach, expect, it, vi } from "vitest";
import { ANYTHING, ROLE_KEY, ROLE_PROJECTS_MAX, chooseKind, parseRole, readRole, roleGone, roleStatus, roleTakes, tick, writeRole, type MachineRole } from "./role";

afterEach(() => vi.unstubAllGlobals());

/** A page storage a test controls: what is set is what is read, and `broken` makes it refuse as a full or blocked one does. */
function storage(initial?: string) {
  const values = new Map<string, string>(initial === undefined ? [] : [[ROLE_KEY, initial]]);
  const state = { broken: false };
  return {
    state, values,
    store: {
      getItem: (key: string) => { if (state.broken) throw new Error("blocked"); return values.get(key) ?? null; },
      setItem: (key: string, value: string) => { if (state.broken) throw new Error("full"); values.set(key, value); },
    },
  };
}
const id = (n: number) => `id-${String(n).padStart(2, "0")}`;
const shop = { id: "shop-id", name: "Shop website" };
const till = { id: "till-id", name: "Till" };
const only = (...projects: { id: string; name: string }[]): MachineRole => ({ kind: "projects", projects });

it("reads as Anything when nothing is kept, and when what is kept is not a role this build understands", () => {
  expect(readRole(storage().store)).toEqual(ANYTHING);
  // A page with no storage at all (the default store is looked up when none is given).
  vi.stubGlobal("localStorage", undefined);
  expect(readRole()).toEqual(ANYTHING);
  vi.unstubAllGlobals();
  for (const raw of ["not json", "null", "[]", "7", '"named"', "{}", '{"kind":"other"}', '{"kind":"projects"}', '{"kind":"projects","projects":"shop"}', '{"kind":"ANY"}']) {
    expect(readRole(storage(raw).store), raw).toEqual(ANYTHING);
  }
  // A storage that refuses to be read is not a reason to refuse every start: a role is not a permission, so losing it opens nothing a level does not.
  const blocked = storage();
  blocked.state.broken = true;
  expect(readRole(blocked.store)).toEqual(ANYTHING);
});

it("uses the fallback when the browser denies access to storage itself", () => {
  vi.stubGlobal("localStorage", storage().store);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get() { throw new DOMException("blocked", "SecurityError"); },
  });
  expect(readRole()).toBe(ANYTHING);
  expect(writeRole(only(shop))).toBe(false);
});

it("keeps each of the three roles under manut.remote.role and reads it back as written", () => {
  expect(ROLE_KEY).toBe("manut.remote.role");
  for (const role of [ANYTHING, { kind: "named" } as const, only(shop, till), only()]) {
    const s = storage();
    expect(writeRole(role, s.store)).toBe(true);
    expect(readRole(s.store)).toEqual(role);
    expect(s.values.has(ROLE_KEY)).toBe(true);
  }
});

it("reads the role again at every use, so a change made in another window holds from the next request", () => {
  const s = storage();
  expect(readRole(s.store)).toEqual(ANYTHING);
  writeRole(only(shop), s.store);
  expect(readRole(s.store)).toEqual(only(shop));
  writeRole({ kind: "named" }, s.store);
  expect(readRole(s.store)).toEqual({ kind: "named" });
});

it("says when a role could not be kept, and leaves the one that was kept as it was", () => {
  const s = storage();
  writeRole(only(shop), s.store);
  s.state.broken = true;
  expect(writeRole({ kind: "named" }, s.store)).toBe(false);
  vi.stubGlobal("localStorage", undefined);
  expect(writeRole(ANYTHING)).toBe(false);
  vi.unstubAllGlobals();
  s.state.broken = false;
  expect(readRole(s.store)).toEqual(only(shop));
});

it("narrows and never widens a record edited by hand: junk entries, repeats and the twenty-first project are left out, an empty list stays a role", () => {
  const entries = Array.from({ length: ROLE_PROJECTS_MAX + 5 }, (_, n) => ({ id: id(n), name: `P${n}` }));
  const wide = parseRole({ kind: "projects", projects: [null, 7, "x", {}, { id: 5 }, { id: "" }, { id: "x".repeat(129) }, ...entries.slice(0, 2), entries[0], ...entries.slice(2)] });
  expect(wide.kind).toBe("projects");
  expect(wide.kind === "projects" && wide.projects.map((p) => p.id)).toEqual(entries.slice(0, ROLE_PROJECTS_MAX).map((p) => p.id));
  // The same cap holds for what Settings writes.
  const s = storage();
  writeRole({ kind: "projects", projects: entries }, s.store);
  const kept = readRole(s.store);
  expect(kept.kind === "projects" && kept.projects).toHaveLength(ROLE_PROJECTS_MAX);
  // A role whose entries are all junk is still "These projects only", with none: it refuses every start, where reading it as Anything would widen it.
  expect(parseRole({ kind: "projects", projects: [null, 3] })).toEqual({ kind: "projects", projects: [] });
  expect(parseRole({ kind: "projects", projects: [{ id: "a" }] })).toEqual({ kind: "projects", projects: [{ id: "a", name: "" }] });
});

it("takes new work in every project for Anything and for picking by name, and only in its own for These projects only", () => {
  for (const project of ["shop-id", "till-id", "never-listed", ""]) {
    expect(roleTakes(ANYTHING, project)).toBe(true);
    // The machine cannot tell a named pick from a Freest one, so picking by name is left to the clients (part 14).
    expect(roleTakes({ kind: "named" }, project)).toBe(true);
  }
  const role = only(shop);
  expect(roleTakes(role, "shop-id")).toBe(true);
  for (const project of ["till-id", "never-listed", "", "SHOP-ID", "shop-id ", "__proto__", "constructor"]) expect(roleTakes(role, project), project).toBe(false);
  // A role whose projects are all gone, or none ticked, refuses every start from afar.
  for (const project of ["shop-id", "till-id", ""]) expect(roleTakes(only(), project)).toBe(false);
});

it("says the kind, and for These projects only the ids this machine still lists, never a name", () => {
  expect(roleStatus(ANYTHING, ["shop-id"])).toEqual({ kind: "any" });
  expect(roleStatus({ kind: "named" }, ["shop-id"])).toEqual({ kind: "named" });
  expect(roleStatus(only(shop, till), ["shop-id", "till-id", "other-id"])).toEqual({ kind: "projects", projects: ["shop-id", "till-id"] });
  // A project that left the list is left out when read; a role whose projects have all gone is still a role, with none.
  expect(roleStatus(only(shop, till), ["till-id"])).toEqual({ kind: "projects", projects: ["till-id"] });
  expect(roleStatus(only(shop), [])).toEqual({ kind: "projects", projects: [] });
  expect(JSON.stringify(roleStatus(only(shop, till), ["shop-id", "till-id"]))).not.toContain("Shop website");
});

it("names the projects of a role that this machine no longer lists", () => {
  expect(roleGone(only(shop, till), ["till-id"])).toEqual([shop]);
  expect(roleGone(only(shop, till), ["shop-id", "till-id"])).toEqual([]);
  expect(roleGone(only(shop, till), [])).toEqual([shop, till]);
  expect(roleGone(ANYTHING, [])).toEqual([]);
  expect(roleGone({ kind: "named" }, [])).toEqual([]);
});

it("starts These projects only with none ticked, which takes nothing, and changes nothing when the chosen kind is chosen again", () => {
  const chosen = chooseKind(ANYTHING, "projects");
  expect(chosen).toEqual({ kind: "projects", projects: [] });
  expect(roleTakes(chosen, "shop-id")).toBe(false);
  expect(chooseKind(chosen, "projects")).toBe(chosen);
  expect(chooseKind(only(shop), "projects")).toEqual(only(shop));
  expect(chooseKind(only(shop), "any")).toEqual(ANYTHING);
  expect(chooseKind(ANYTHING, "named")).toEqual({ kind: "named" });
  expect(chooseKind({ kind: "named" }, "any")).toEqual(ANYTHING);
});

it("ticks and unticks a listed project, drops one the machine no longer lists, and never takes a twenty-first or an unlisted one", () => {
  const listed = ["shop-id", "till-id"];
  expect(tick(only(), shop, true, listed)).toEqual(only(shop));
  expect(tick(only(shop), till, true, listed)).toEqual(only(shop, till));
  expect(tick(only(shop, till), shop, false, listed)).toEqual(only(till));
  // Ticking one already ticked leaves it once; a project that left the list goes with the next change.
  expect(tick(only(shop), shop, true, listed)).toEqual(only(shop));
  expect(tick(only({ id: "gone-id", name: "Gone" }, shop), till, true, listed)).toEqual(only(shop, till));
  // Not listed here: cannot be ticked.
  expect(tick(only(shop), { id: "other-id", name: "Other" }, true, listed)).toEqual(only(shop));
  // From a role of another kind it starts a list.
  expect(tick(ANYTHING, till, true, listed)).toEqual(only(till));
  // The cap holds whatever the page does.
  const twenty = Array.from({ length: ROLE_PROJECTS_MAX }, (_, n) => ({ id: id(n), name: `P${n}` }));
  const all = [...twenty.map((p) => p.id), "extra-id"];
  const full = tick({ kind: "projects", projects: twenty }, { id: "extra-id", name: "Extra" }, true, all);
  expect(full.kind === "projects" && full.projects).toHaveLength(ROLE_PROJECTS_MAX);
  expect(full.kind === "projects" && full.projects.some((p) => p.id === "extra-id")).toBe(false);
});

// A role asked for from afar (item 278g): read strictly, since a passkey binds it, and given this machine's own names.
it("reads a role from afar whole or not at all, and gives its projects this machine's own names", async () => {
  const { readRoleWanted, roleFromAfar } = await import("./role");
  expect(readRoleWanted({ kind: "any" })).toEqual({ kind: "any" });
  expect(readRoleWanted({ kind: "named" })).toEqual({ kind: "named" });
  expect(readRoleWanted({ kind: "projects", projects: [] })).toEqual({ kind: "projects", projects: [] });
  const twenty = Array.from({ length: ROLE_PROJECTS_MAX }, (_, n) => id(n));
  expect(readRoleWanted({ kind: "projects", projects: twenty })).toEqual({ kind: "projects", projects: twenty });
  for (const odd of [null, [], "any", { kind: "any", projects: [] }, { kind: "projects" }, { kind: "projects", projects: [shop] }, { kind: "projects", projects: ["a", "a"] },
    { kind: "projects", projects: [...twenty, "one-more"] }, { kind: "projects", projects: [""] }, { kind: "projects", projects: ["a"], extra: true }]) {
    expect(readRoleWanted(odd), JSON.stringify(odd)).toBeNull();
  }
  expect(roleFromAfar({ kind: "projects", projects: [till.id, shop.id] }, [shop, till])).toEqual(only(till, shop));
  expect(roleFromAfar({ kind: "projects", projects: [shop.id, "gone-id"] }, [shop, till])).toBeNull();
  expect(roleFromAfar({ kind: "named" }, [])).toEqual({ kind: "named" });
});
