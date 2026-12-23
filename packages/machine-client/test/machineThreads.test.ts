import { importSharedSecret, type Grant } from "@manut/remote-channel";
import { expect, it } from "vitest";
import { Machines } from "../src/machines";
import { machineOptions, projectChoices, roleLeftOut, roleView, startShown, threadOffer } from "../src/threads";
import type { MacBackend } from "../src/remote";
import type { Message } from "../src/session";
import { memoryVault } from "../src/vault";
import { readMachine } from "../src/work";
import { ManualClock, StandInPasskeys, settle } from "./kit";
const WORK: Grant = { level: "work", terminal: false, manage: false };
type Listed = { id: string; name: string; identity: { remote: string; first: string } | null };
// Each machine lists Shop, then Website, then whatever a test adds in `more`, and says the role a test gave it (`role`, as the machine's
// `status` words it; left out, a machine from before roles). A machine answers a start with `refuse` when a test makes it refuse one.
async function setup() {
  const vault = memoryVault(), clock = new ManualClock(), sent: { host: string; message: Message }[] = [];
  type MachineState = { grant: Grant; working: number; waiting: number; disk: string; ready: boolean; first: string; role: unknown; more: Listed[]; refuse: string | null };
  const state = new Map<string, MachineState>(["one", "two"].map((id, i) => [id, { grant: WORK, working: i, waiting: 0, disk: "ok", ready: true, first: "same-root", role: undefined, more: [], refuse: null }]));
  for (const hostId of state.keys()) await vault.save({ hostId, deviceId: crypto.randomUUID().toUpperCase(), doorToken: new Uint8Array(32), credentialId: new Uint8Array(16), k: await importSharedSecret(new Uint8Array(32)), pairedAt: 0, rpId: "test" });
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys: new StandInPasskeys(), relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }), connect: async (m) => ({ ok: true, link: {
    onEnd: null, onEvent: null, close: () => {}, request: async (message) => {
      sent.push({ host: m.hostId, message }); const s = state.get(m.hostId)!;
      switch (message.t) {
        case "status": return { t: "status", grant: s.grant, requests: ["status", "list", "projects", "start", "open"], binding: "binding", status: { name: m.hostId, atOnce: 2, working: s.working, waiting: s.waiting, disk: { level: s.disk, free: 100 }, agents: [{ id: "claude", name: "Claude Code", ready: s.ready }], ...(s.role === undefined ? {} : { role: s.role }) } };
        case "projects": return { t: "projects", projects: [{ id: `project-${m.hostId}`, name: "Shop", identity: { remote: "github.com/test/shop", first: s.first } }, { id: `website-${m.hostId}`, name: "Website", identity: { remote: "github.com/test/website", first: "web-root" } }, ...s.more] };
        case "list": return { t: "chats", chats: [] };
        case "start": return s.refuse ? { t: "refused", request: "start", reason: s.refuse } : { t: "done", chat: "agent:new" };
        default: return null;
      }
    },
  } }) };
  const machines = new Machines(backend); await machines.start(); await settle();
  const choice = () => projectChoices(machines)[0];
  const website = () => projectChoices(machines).find((c) => c.project.name === "Website");
  const refresh = async () => { for (const e of machines.entries) await e.remote.refreshProjects(); };
  return { machines, state, sent, choice, website, refresh };
}
it("names Freest before Start, refuses a changed suggestion, then starts only the newly shown machine with its own project id", async () => {
  const s = await setup();
  const shown = threadOffer(s.machines, s.choice(), "claude", "freest")!;
  expect(shown).toEqual({ host: "one", name: "one", project: "project-one", room: 2 });
  s.state.get("one")!.working = 3; await s.refresh();
  const request = { title: "Check", message: "Test" };
  expect(await startShown(s.machines, shown, s.choice(), "claude", "freest", request)).toBe("changed");
  expect(s.sent.filter((r) => r.message.t === "start")).toEqual([]);
  const next = threadOffer(s.machines, s.choice(), "claude", "freest")!;
  expect(next.host).toBe("two");
  expect(await startShown(s.machines, next, s.choice(), "claude", "freest", request)).toBe("done");
  expect(s.sent.filter((r) => r.message.t === "start")).toEqual([{ host: "two", message: { t: "start", project: "project-two", agent: "claude", ...request } }]);
  s.machines.dispose();
});
it("honors a named machine even when full; missing project identity, offline, narrowed level, agent sign-in and critical disk exclude a suggestion", async () => {
  const s = await setup();
  s.state.get("two")!.working = 4; await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "two")?.room).toBe(-2);
  s.state.get("two")!.first = "other-root"; await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "two")).toBeNull();
  s.state.get("one")!.ready = false; await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "freest")).toBeNull();
  s.state.get("one")!.ready = true; s.state.get("one")!.disk = "critical"; await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "freest")).toBeNull();
  s.state.get("one")!.disk = "ok"; s.state.get("one")!.grant = { ...WORK, level: "answer" }; await s.refresh();
  expect(threadOffer(s.machines, { key: "old", host: "one", machine: "one", project: { id: "project-one", name: "Shop", identity: { remote: "github.com/test/shop", first: "same-root" } } }, "claude", "freest")).toBeNull();
  s.machines.setOnline(false);
  expect(threadOffer(s.machines, s.choice(), "claude", "freest")).toBeNull();
  s.machines.dispose();
});

// What a machine is kept for (docs/multi-machine.md, part 14; item 278f). Machine one has room (working 0) and machine two has less
// (working 1), so before any role Freest picks one for everything.
const only = (...projects: string[]) => ({ kind: "projects", projects });
const request = { title: "Check", message: "Test" };

it("Freest puts first the machine kept for this project and says so, and leaves a machine kept for other projects to those projects", async () => {
  const s = await setup();
  s.state.get("two")!.role = only("project-two"); await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "freest")).toEqual({ host: "two", name: "two", project: "project-two", room: 1, kept: true });
  // Website is another project, which two is not kept for, so one takes it and nothing says it was kept.
  expect(threadOffer(s.machines, s.website(), "claude", "freest")).toEqual({ host: "one", name: "one", project: "website-one", room: 2 });
  // A machine kept for Website is the one a Website thread goes to, and Shop goes to the machine with room.
  s.state.get("two")!.role = only("website-two"); await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "freest")).toMatchObject({ host: "one" });
  expect(threadOffer(s.machines, s.website(), "claude", "freest")).toMatchObject({ host: "two", kept: true });
  s.machines.dispose();
});

it("Freest leaves out a machine kept for picking by name, which is offered when the person names it", async () => {
  const s = await setup();
  s.state.get("one")!.role = { kind: "named" }; await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "freest")).toMatchObject({ host: "two" });
  expect(threadOffer(s.machines, s.choice(), "claude", "one")).toMatchObject({ host: "one", room: 2 });
  // With the other machine unable to take it, Freest has nothing, and the machine left out for its role can be named.
  s.state.get("two")!.ready = false; await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "freest")).toBeNull();
  expect(roleLeftOut(s.machines, s.choice(), "claude", "freest")).toEqual(["one"]);
  expect(roleLeftOut(s.machines, s.choice(), "claude", "one")).toEqual([]);
  s.machines.dispose();
});

it("offers a machine kept for other projects not even when the person names it, and names it for the chip", async () => {
  const s = await setup();
  s.state.get("two")!.role = only("website-two"); await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "two")).toBeNull();
  expect(roleLeftOut(s.machines, s.choice(), "claude", "two")).toEqual(["two"]);
  expect(roleLeftOut(s.machines, s.choice(), "claude", "freest")).toEqual(["two"]);
  // A machine that is out for another reason as well is not named: its role is not what left it out.
  s.state.get("two")!.ready = false; await s.refresh();
  expect(roleLeftOut(s.machines, s.choice(), "claude", "two")).toEqual([]);
  s.machines.dispose();
});

it("reads a role that names a project the machine no longer lists, none at all, or no list, as kept for other projects", async () => {
  const s = await setup();
  for (const role of [only("gone"), only(), { kind: "projects" }]) {
    s.state.get("two")!.role = role; await s.refresh();
    expect(threadOffer(s.machines, s.choice(), "claude", "two"), JSON.stringify(role)).toBeNull();
    expect(threadOffer(s.machines, s.choice(), "claude", "freest"), JSON.stringify(role)).toMatchObject({ host: "one" });
  }
  s.machines.dispose();
});

it("offers the folder a role names when a machine lists one project twice, and the first listed when its role names neither", async () => {
  const s = await setup();
  s.state.get("two")!.more = [{ id: "shop-copy", name: "Shop copy", identity: { remote: "github.com/test/shop", first: "same-root" } }];
  s.state.get("two")!.role = only("shop-copy"); await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "two")).toMatchObject({ host: "two", project: "shop-copy", kept: true });
  s.state.get("two")!.role = { kind: "any" }; await s.refresh();
  expect(threadOffer(s.machines, s.choice(), "claude", "two")).toMatchObject({ host: "two", project: "project-two" });
  s.machines.dispose();
});

it("says a start the machine refused for its role, reads that machine's status again so the chip redraws, and says nothing special of other refusals", async () => {
  const s = await setup();
  const shown = threadOffer(s.machines, s.choice(), "claude", "two")!;
  // The role changed after the chip was drawn, so the machine refuses the start, once.
  s.state.get("two")!.role = only("website-two"); s.state.get("two")!.refuse = "role";
  const from = s.sent.length;
  expect(await startShown(s.machines, shown, s.choice(), "claude", "two", request)).toBe("role");
  const asked = s.sent.slice(from).filter((r) => r.host === "two" && ["start", "status", "projects"].includes(String(r.message.t))).map((r) => r.message.t);
  expect(asked).toEqual(["start", "status", "projects"]);
  expect(threadOffer(s.machines, s.choice(), "claude", "two")).toBeNull();
  // Any other refusal is a failure, with nothing read again beyond what the client already reads.
  s.state.get("two")!.role = undefined; s.state.get("two")!.refuse = "level"; await s.refresh();
  const again = threadOffer(s.machines, s.choice(), "claude", "two")!;
  const later = s.sent.length;
  expect(await startShown(s.machines, again, s.choice(), "claude", "two", request)).toBe("failed");
  expect(s.sent.slice(later).filter((r) => r.message.t === "status")).toEqual([]);
  s.machines.dispose();
});

it("does not send a start for a machine whose role now leaves it out, and says the pick changed", async () => {
  const s = await setup();
  const shown = threadOffer(s.machines, s.choice(), "claude", "two")!;
  s.state.get("two")!.role = only("website-two"); await s.refresh();
  expect(await startShown(s.machines, shown, s.choice(), "claude", "two", request)).toBe("changed");
  expect(s.sent.filter((r) => r.message.t === "start")).toEqual([]);
  s.machines.dispose();
});

it("lists each machine with what it is kept for, and marks those kept for other projects as unable to take the chosen one", async () => {
  const s = await setup();
  s.state.get("one")!.role = only("website-one");
  s.state.get("two")!.role = { kind: "named" }; await s.refresh();
  expect(machineOptions(s.machines, s.choice())).toEqual([
    { id: "one", name: "one", role: { kind: "projects", names: ["Website"] }, refuses: true },
    { id: "two", name: "two", role: { kind: "named" }, refuses: false },
  ]);
  expect(machineOptions(s.machines, s.website()).map((o) => [o.id, o.refuses])).toEqual([["one", false], ["two", false]]);
  // With no project chosen yet there is nothing a machine could refuse.
  expect(machineOptions(s.machines, undefined).map((o) => o.refuses)).toEqual([false, false]);
  s.state.get("one")!.role = undefined; s.state.get("two")!.role = { kind: "any" }; await s.refresh();
  expect(machineOptions(s.machines, s.choice()).map((o) => [o.role.kind, o.refuses])).toEqual([["any", false], ["any", false]]);
  s.machines.dispose();
});

it("names the projects a role keeps a machine for, as that machine lists them now, each name once", () => {
  const projects = [{ id: "a", name: "Shop", identity: null }, { id: "b", name: "Shop", identity: null }, { id: "c", name: "Website", identity: null }];
  expect(roleView(undefined, projects)).toEqual({ kind: "any" });
  expect(roleView({ kind: "any" }, projects)).toEqual({ kind: "any" });
  expect(roleView({ kind: "named" }, projects)).toEqual({ kind: "named" });
  expect(roleView({ kind: "projects", projects: ["c", "a", "b", "gone"] }, projects)).toEqual({ kind: "projects", names: ["Website", "Shop"] });
  expect(roleView({ kind: "projects", projects: [] }, projects)).toEqual({ kind: "projects", names: [] });
});

const statusWith = (role?: unknown): Message => ({ t: "status", grant: WORK, requests: ["status"], binding: "b",
  status: { name: "Mini", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 1 }, agents: [], ...(role === undefined ? {} : { role }) } });
it("reads the role a machine says, as Anything when it says none, and reads no status at all when the role is not one it knows", () => {
  expect(readMachine(statusWith())?.status).not.toHaveProperty("role");
  expect(readMachine(statusWith({ kind: "any" }))?.status.role).toEqual({ kind: "any" });
  expect(readMachine(statusWith({ kind: "named" }))?.status.role).toEqual({ kind: "named" });
  expect(readMachine(statusWith({ kind: "projects", projects: ["a", "b"] }))?.status.role).toEqual({ kind: "projects", projects: ["a", "b"] });
  // A connection that may not read `projects` is told the kind alone, which names no project.
  expect(readMachine(statusWith({ kind: "projects" }))?.status.role).toEqual({ kind: "projects", projects: [] });
  // Only the fields a role has are kept.
  expect(readMachine(statusWith({ kind: "named", more: "x" }))?.status.role).toEqual({ kind: "named" });
  for (const bad of [null, "any", 3, [], {}, { kind: "everything" }, { kind: "projects", projects: "a" }, { kind: "projects", projects: [1] }, { kind: "projects", projects: Array<string>(201).fill("a") }]) {
    expect(readMachine(statusWith(bad)), JSON.stringify(bad)).toBeNull();
  }
});
