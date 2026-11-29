import { importSharedSecret, type Grant } from "@manut/remote-channel";
import { expect, it } from "vitest";
import { Machines } from "../src/app/mac/machines";
import { projectChoices, startShown, threadOffer } from "../src/app/mac/threads";
import type { MacBackend } from "../src/app/mac/remote";
import type { Message } from "../src/app/mac/session";
import { memoryVault } from "../src/app/mac/vault";
import { ManualClock, StandInPasskeys, settle } from "./macKit";
const WORK: Grant = { level: "work", terminal: false, manage: false };
async function setup() {
  const vault = memoryVault(), clock = new ManualClock(), sent: { host: string; message: Message }[] = [];
  const state = new Map(["one", "two"].map((id, i) => [id, { grant: WORK, working: i, waiting: 0, disk: "ok", ready: true, first: "same-root" }]));
  for (const hostId of state.keys()) await vault.save({ hostId, deviceId: crypto.randomUUID().toUpperCase(), doorToken: new Uint8Array(32), credentialId: new Uint8Array(16), k: await importSharedSecret(new Uint8Array(32)), pairedAt: 0, rpId: "test" });
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys: new StandInPasskeys(), relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }), connect: async (m) => ({ ok: true, link: {
    onEnd: null, onEvent: null, close: () => {}, request: async (message) => {
      sent.push({ host: m.hostId, message }); const s = state.get(m.hostId)!;
      switch (message.t) {
        case "status": return { t: "status", grant: s.grant, requests: ["status", "list", "projects", "start", "open"], binding: "binding", status: { name: m.hostId, atOnce: 2, working: s.working, waiting: s.waiting, disk: { level: s.disk, free: 100 }, agents: [{ id: "claude", name: "Claude Code", ready: s.ready }] } };
        case "projects": return { t: "projects", projects: [{ id: `project-${m.hostId}`, name: "Shop", identity: { remote: "github.com/test/shop", first: s.first } }] };
        case "list": return { t: "chats", chats: [] };
        case "start": return { t: "done", chat: "agent:new" };
        default: return null;
      }
    },
  } }) };
  const machines = new Machines(backend); await machines.start(); await settle();
  const choice = () => projectChoices(machines)[0];
  const refresh = async () => { for (const e of machines.entries) await e.remote.refreshProjects(); };
  return { machines, state, sent, choice, refresh };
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
