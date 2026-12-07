import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { Machines } from "../src/machines";
import { preferenceStore, updatePlan } from "../src/management";
import type { MacBackend } from "../src/remote";
import type { MacLink, Message } from "../src/session";
import { memoryVault } from "../src/vault";
import { projectChoices, threadOffer } from "../src/threads";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const MANAGE: Grant = { level: "work", terminal: false, manage: true };
const WATCH: Grant = { level: "watch", terminal: false, manage: false };
const OTHER = "E621E1F8-C36C-495A-93FC-0C247A3E6E5F";
async function setup() {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys();
  const sent: { host: string; message: Message }[] = [], links = new Map<string, MacLink>();
  const states = new Map(["one", "two"].map((name) => [name, {
    grant: { ...MANAGE }, requests: ["status", "list", "projects", "start", "update", "report", "pair_code", "pair_allow", "set_level"],
    status: { name, atOnce: 2, working: 0, waiting: 0, asks: 0, version: "1.0.0", update: { newest: "1.1.0", state: "idle", reason: null },
      disk: { level: "ok", free: 100 }, lanes: [{ id: "turn-1", title: "Check receipts" }], agents: [{ id: "claude", name: "Claude Code", ready: true }] },
  }]));
  const status = (host: string): Message => ({ t: "status", ...states.get(host)!, binding: `channel:${host}` });
  for (const hostId of states.keys()) await vault.save({ hostId, deviceId: crypto.randomUUID().toUpperCase(), doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: passkeys.credentialId, pairedAt: 0, rpId: "test" });
  const saved = new Map<string, string>();
  const preferences = preferenceStore({ getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => { saved.set(key, value); } });
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys, preferences, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async (mac) => {
      const link: MacLink = { onEvent: null, onEnd: null, close() {}, request: async (message) => {
        sent.push({ host: mac.hostId, message });
        if (message.t === "status") return status(mac.hostId);
        if (message.t === "list") return { t: "chats", chats: [] };
        if (message.t === "projects") return { t: "projects", projects: [{ id: mac.hostId, name: "Shop", identity: { remote: "example.test/shop", first: "root" } }] };
        if (message.t === "report") return { t: "report", report: "Masked report", connections: [] };
        const { t, ...payload } = message;
        if (!message.passkey && !(t === "set_level" && message.device === mac.deviceId)) return {
          t: "challenge", binding: `channel:${mac.hostId}`, revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(2)), expiresAt: clock.now + 60_000,
          option: await answerOption(JSON.stringify(t === "update" ? [t, payload, states.get(mac.hostId)!.status.update.newest] : [t, payload])),
        };
        return { t: "done" };
      } };
      links.set(mac.hostId, link); return { ok: true, link };
    } };
  const machines = new Machines(backend); await machines.start(); await settle();
  const remote = machines.entries.find((entry) => entry.id === "one")!.remote;
  return { machines, remote, states, sent, links, saved, passkeys, status, clock };
}

it("sends update with only the idle choice and turn receipt, then the passkey; the version is bound without a request field", async () => {
  const s = await setup();
  try {
    expect(await s.remote.update(true, ["turn-1"])).toMatchObject({ t: "done" });
    const requests = s.sent.filter((r) => r.message.t === "update").map((r) => r.message);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual({ t: "update", now: true, turns: ["turn-1"] });
    expect(Object.keys(requests[1]!).sort()).toEqual(["now", "passkey", "t", "turns"]);
    expect(s.passkeys.signed[0]?.purpose).toBe("update");
  } finally { s.machines.dispose(); }
});

it.each([false, true])("an older machine is offered and sent only its advertised requests (legacy status: %s)", async (legacy) => {
  const s = await setup();
  try {
    s.states.get("one")!.requests = ["status", "list"];
    if (legacy) {
      const link = s.links.get("one")!, request = link.request;
      link.request = (message) => message.t === "status" ? Promise.resolve({ t: "refused", reason: "unknown_request" }) : request(message);
    }
    await s.remote.refreshProjects(); s.sent.length = 0;
    for (const name of ["update", "report", "pair_code", "pair_allow", "set_level"]) expect(s.remote.may(name)).toBe(false);
    await s.remote.update(false, []); await s.remote.details(); await s.remote.pairCode();
    await s.remote.pairAllow("1234", WATCH); await s.remote.setLevel(OTHER, WATCH);
    expect(s.sent).toEqual([]); expect(s.passkeys.signed).toEqual([]);
    expect(updatePlan(s.machines).find((r) => r.id === "one")?.skip).toBe(legacy ? "level" : "unsupported");
  } finally { s.machines.dispose(); }
});

it("update confirmation lists every target and skip, including names, versions and exact working turns", async () => {
  const s = await setup();
  try {
    expect(updatePlan(s.machines)[0]).toMatchObject({ id: "one", current: "1.0.0", newest: "1.1.0", turns: [{ id: "turn-1", title: "Check receipts" }], skip: null });
    s.machines.setPreference("one", "manual");
    expect(updatePlan(s.machines)[0]?.skip).toBe("manual");
    s.machines.setPreference("one", "normal");
    s.states.get("one")!.grant = { ...MANAGE, manage: false }; await s.remote.refreshProjects();
    expect(updatePlan(s.machines)[0]?.skip).toBe("level");
    s.states.get("one")!.grant = { ...MANAGE }; s.states.get("one")!.status.update.newest = "1.0.0"; await s.remote.refreshProjects();
    expect(updatePlan(s.machines)[0]?.skip).toBe("current");
    s.machines.setOnline(false);
    expect(updatePlan(s.machines).map((r) => r.skip)).toEqual(["offline", "offline"]);
  } finally { s.machines.dispose(); }
});

it.each(["pair_allow", "set_level", "update"])("a status push narrowing the ceiling or changing the version during %s authentication prevents proof submission", async (name) => {
  const s = await setup();
  try {
    const state = s.states.get("one")!; state.grant.terminal = true; await s.remote.refreshProjects();
    const get = s.passkeys.get.bind(s.passkeys);
    vi.spyOn(s.passkeys, "get").mockImplementation(async (request) => {
      if (name === "update") state.status.update.newest = "1.2.0";
      else state.grant.terminal = false;
      s.links.get("one")!.onEvent?.(s.status("one"));
      return get(request);
    });
    const elevated = { ...MANAGE, terminal: true };
    const result = name === "pair_allow" ? await s.remote.pairAllow("1234", elevated)
      : name === "set_level" ? await s.remote.setLevel(OTHER, elevated) : await s.remote.update(false, []);
    expect(result).toBeNull();
    expect(s.sent.filter((r) => r.message.t === name)).toHaveLength(1);
    expect(s.sent.some((r) => r.message.passkey)).toBe(false);
  } finally { s.machines.dispose(); }
});

it("client preferences persist only the routing choice and control Freest while a named machine remains explicit", async () => {
  const s = await setup();
  try {
    const choice = projectChoices(s.machines)[0]!;
    s.machines.setPreference("two", "prefer");
    expect(threadOffer(s.machines, choice, "claude", "freest")?.host).toBe("two");
    s.machines.setPreference("two", "manual");
    expect(threadOffer(s.machines, choice, "claude", "freest")?.host).toBe("one");
    expect(threadOffer(s.machines, choice, "claude", "two")?.host).toBe("two");
    expect([...s.saved.entries()]).toEqual([["manut.machine.preference:two", "manual"]]);
    const blocked = preferenceStore({ getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } });
    expect(blocked.read("one")).toBe("normal"); expect(() => blocked.write("one", "prefer")).not.toThrow();
  } finally { s.machines.dispose(); }
});

it("reloads projects after pushed status removes and later restores Work", async () => {
  const s = await setup();
  try {
    expect(s.remote.view).toMatchObject({ projects: [{ id: "one" }] });
    s.states.get("one")!.grant = { ...WATCH };
    s.links.get("one")!.onEvent?.(s.status("one"));
    expect(s.remote.view).toMatchObject({ projects: [] });
    s.states.get("one")!.grant = { ...MANAGE };
    s.links.get("one")!.onEvent?.(s.status("one"));
    s.clock.advance(5_000); await settle();
    expect(s.remote.view).toMatchObject({ projects: [{ id: "one" }] });
  } finally { s.machines.dispose(); }
});

// Item 278g: changing the machine's role from afar. One request through the passkey path every Manage request takes; the machine binds the
// challenge to the exact role, and the sheet is handed the role in the names this client was shown.
it("sends set_role with the exact role, then the passkey, and hands the sheet the role by its projects' names", async () => {
  const s = await setup();
  try {
    s.states.get("one")!.requests.push("set_role"); await s.remote.refreshProjects(); s.sent.length = 0;
    expect(await s.remote.setRole({ kind: "projects", projects: ["one"] })).toMatchObject({ t: "done" });
    const requests = s.sent.filter((r) => r.message.t === "set_role").map((r) => r.message);
    expect(requests).toHaveLength(2);
    expect(requests[0]).toEqual({ t: "set_role", role: { kind: "projects", projects: ["one"] } });
    expect(Object.keys(requests[1]!).sort()).toEqual(["passkey", "role", "t"]);
    expect(s.passkeys.signed.at(-1)).toMatchObject({ purpose: "set_role", role: { kind: "projects", names: ["Shop"] } });
    for (const kind of ["any", "named"] as const) {
      expect(await s.remote.setRole({ kind })).toMatchObject({ t: "done" });
      expect(s.sent.filter((r) => r.message.t === "set_role").at(-1)!.message).toMatchObject({ role: { kind } });
      expect(s.passkeys.signed.at(-1)).toMatchObject({ purpose: "set_role", role: { kind } });
    }
  } finally { s.machines.dispose(); }
});

it("sends no set_role for a project it was not shown, a repeat, a kind it does not know, or to a machine that does not offer it", async () => {
  const s = await setup();
  try {
    await s.remote.refreshProjects(); s.sent.length = 0;
    expect(s.remote.may("set_role")).toBe(false);
    expect(await s.remote.setRole({ kind: "named" })).toBeNull();
    s.states.get("one")!.requests.push("set_role"); await s.remote.refreshProjects(); s.sent.length = 0;
    expect(await s.remote.setRole({ kind: "projects", projects: ["two"] })).toBeNull();
    expect(await s.remote.setRole({ kind: "projects", projects: ["one", "one"] })).toBeNull();
    expect(await s.remote.setRole({ kind: "admin" } as never)).toBeNull();
    // Without Manage the table refuses it here too, before anything is sent.
    s.states.get("one")!.grant = { ...MANAGE, manage: false }; await s.remote.refreshProjects(); s.sent.length = 0;
    expect(await s.remote.setRole({ kind: "named" })).toBeNull();
    expect(s.sent).toEqual([]); expect(s.passkeys.signed).toEqual([]);
  } finally { s.machines.dispose(); }
});
