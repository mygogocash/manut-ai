import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { expect, it, vi } from "vitest";
import { MacTab } from "../src/app/mac/MacTab";
import { CLEAR_MS, SLOW_MS, type MacBackend, type MacLink, type Message } from "@manut/machine-client";
import { memoryVault } from "../src/app/mac/vault";
import { en as s } from "../src/app/strings";
import { whenText } from "../src/ui/owner";
import { ManualClock, StandInPasskeys } from "./macKit";
const m = s.mac;
async function setup(delayed = false) {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys();
  for (const hostId of ["one", "two"]) await vault.save({ hostId, deviceId: crypto.randomUUID().toUpperCase(), k: await importSharedSecret(new Uint8Array(32)), doorToken: new Uint8Array(32), credentialId: passkeys.credentialId, rpId: "phone.manut.test", pairedAt: 0 });
  let release: () => void = () => {};
  const ready = delayed ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve();
  const grant: Grant = { level: "work", terminal: false, manage: false };
  const backend: MacBackend = { vault, passkeys, timers: clock, now: () => clock.now, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }), connect: async (mac) => ({ ok: true, link: {
    onEvent: null, onEnd: null, close: () => {}, request: async (request) => {
      switch (request.t) {
        case "status": return { t: "status", grant, binding: "binding", requests: ["status", "list", "open", "projects", "start", "send", "picture", "revoke"], status: { name: mac.hostId, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [{ id: "claude", name: "Claude", ready: true }] } };
        case "projects": await ready; return { t: "projects", projects: [{ id: "p", name: "Workspace", identity: null }] };
        case "list": return { t: "chats", chats: [{ chat: "agent:same", title: "Same chat", state: "done", updatedAt: 1 }] };
        case "open": return { t: "chat", cursor: { journal: "j", seq: 0 }, view: { chat: "agent:same", title: "Same chat", state: "done", step: null, messages: [{ id: "same", role: "assistant", text: mac.hostId, ts: 1, pictures: [{ index: 0, name: "same.png" }] }], asks: [] } };
        case "picture": return { t: "picture", picture: { mime: "image/png", total: 8, offset: 0, data: toBase64Url(new Uint8Array(8).fill(mac.hostId === "one" ? 1 : 2)) } };
        default: return { t: "done" };
      }
    },
  } }) };
  render(<MacTab s={s} backend={backend} scanner={{ available: false, scan: async () => null }} />);
  await screen.findByRole("button", { name: m.newThread });
  return { clock, release, passkeys };
}
it("selects the first project when a delayed list arrives after opening New thread", async () => {
  const f = await setup(true);
  fireEvent.click(screen.getByRole("button", { name: m.newThread }));
  fireEvent.change(screen.getByLabelText(m.agent), { target: { value: "claude" } });
  expect(screen.getByTestId("machine-chip").textContent).toBe(m.noMachine);
  await act(async () => { f.release(); });
  await waitFor(() => expect(screen.getByTestId("machine-chip").textContent).toBe("Freest: one"));
  // Two machines each list a project named Workspace with no identity, so each says which machine it is on.
  expect((screen.getByLabelText(m.project) as HTMLSelectElement).selectedOptions[0]?.textContent).toBe(m.projectOn("Workspace", "one"));
});
it("switching hosts discards a picture, message draft and open confirmation even when their chat ids match", async () => {
  await setup();
  const create = vi.fn(() => "blob:stand-in-one"), revoke = vi.fn();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
  const list = screen.getByRole("complementary", { name: m.machineList });
  fireEvent.click(within(list).getByRole("button", { name: /^one/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Same chat/ }));
  fireEvent.click(await screen.findByRole("button", { name: m.showPicture("same.png") }));
  expect((await screen.findByRole("img", { name: "same.png" })).getAttribute("src")).toBe("blob:stand-in-one");
  fireEvent.change(screen.getByLabelText(m.messageLabel), { target: { value: "private draft for one" } });
  fireEvent.click(screen.getAllByRole("button", { name: m.forget }).at(-1)!);
  expect(screen.getByText(m.forgetBody)).toBeTruthy();
  fireEvent.click(within(list).getByRole("button", { name: /^two/ }));
  fireEvent.click(await screen.findByRole("button", { name: /Same chat/ }));
  await screen.findByRole("button", { name: m.showPicture("same.png") });
  expect(screen.queryByRole("img", { name: "same.png" })).toBeNull();
  expect((screen.getByLabelText(m.messageLabel) as HTMLTextAreaElement).value).toBe("");
  expect(screen.queryByText(m.forgetBody)).toBeNull();
  expect(revoke).toHaveBeenCalledWith("blob:stand-in-one");
  vi.unstubAllGlobals();
});

// Two machines whose every request a test sees, whose links a test can drop, and which a test can leave unreachable. Each
// has its own device id, as two pairings do, so a request that names a device names the right one.
async function stage(grant: Grant, hosts: string[] = ["one", "two"], sameProject = true, hung: string[] = []) {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys();
  const devices = new Map<string, string>(), sent: { host: string; message: Message }[] = [], links = new Map<string, MacLink>(), unreachable = new Set<string>();
  // What each machine says it is doing, which a test changes, and a start a test can hold in flight.
  const load = new Map(hosts.map((host) => [host, { working: 1, waiting: 2 }]));
  const hold: { start: Promise<void> | null } = { start: null };
  // What each machine says it is kept for (item 278f), and a reason a start is refused with, which a test sets.
  const roles = new Map<string, unknown>(), refuse: { start: string | null } = { start: null };
  for (const hostId of hosts) {
    const deviceId = crypto.randomUUID().toUpperCase();
    devices.set(hostId, deviceId);
    await vault.save({ hostId, deviceId, k: await importSharedSecret(new Uint8Array(32)), doorToken: new Uint8Array(32), credentialId: passkeys.credentialId, rpId: "phone.manut.test", pairedAt: 0 });
  }
  const requests = ["status", "list", "open", "projects", "start", "send", "picture", "revoke", "allow", "reply", "stop"];
  const backend: MacBackend = { vault, passkeys, timers: clock, now: () => clock.now, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }), connect: async (mac) => {
    if (hung.includes(mac.hostId)) await new Promise(() => {});
    if (unreachable.has(mac.hostId)) return { ok: false, end: { why: "lost" } };
    const link: MacLink = { onEvent: null, onEnd: null, close: () => {}, request: async (request) => {
      sent.push({ host: mac.hostId, message: request });
      switch (request.t) {
        case "status": return { t: "status", grant, binding: "binding", requests, status: { name: `Machine ${mac.hostId}`, atOnce: 3, ...load.get(mac.hostId)!, disk: { level: "ok", free: 100 }, agents: [{ id: "claude", name: "Claude", ready: true }], ...(roles.has(mac.hostId) ? { role: roles.get(mac.hostId) } : {}) } };
        case "start": await hold.start; if (refuse.start) return { t: "refused", reason: refuse.start }; return { t: "done", chat: "agent:new" };
        case "projects": return { t: "projects", projects: [{ id: "p", name: "Workspace", identity: sameProject ? { remote: "github.com/test/shop", first: "root" } : null }] };
        case "list": return { t: "chats", chats: [{ chat: "agent:one", title: "Coding chat", state: "working", updatedAt: 1 }, { chat: "buddy", title: "Manut", state: "needs_you", updatedAt: 1 }] };
        case "open": return { t: "chat", cursor: { journal: "j", seq: 0 }, view: { chat: String(request.chat), title: "Coding chat", state: "working", step: null, messages: [{ id: "m", role: "assistant", text: "Hello", ts: 1 }], asks: [] } };
        default: return { t: "done" };
      }
    } };
    links.set(mac.hostId, link);
    return { ok: true, link };
  } };
  render(<MacTab s={s} backend={backend} scanner={{ available: false, scan: async () => null }} now={() => clock.now} />);
  await screen.findByRole("complementary", { name: m.machineList });
  // A machine's name is machine state, which goes with the rest after 15 minutes, so a row is found by its place in the list.
  const row = (host: string) => Array.from(screen.getByRole("complementary", { name: m.machineList }).querySelectorAll<HTMLButtonElement>("button[aria-pressed]"))[hosts.indexOf(host)]!;
  return { vault, clock, sent, links, devices, unreachable, row, passkeys, load, hold, roles, refuse };
}
const GRANT = (level: Grant["level"]): Grant => ({ level, terminal: false, manage: false });

it("lists each machine as online, then as last seen once it drops, with what works, waits and needs the person until 15 minutes pass", async () => {
  const f = await stage(GRANT("work"));
  await waitFor(() => expect(f.row("one").textContent).toContain(m.online));
  expect(f.row("one").textContent).toContain(m.machineLoad(1, 2, 1));
  expect(f.row("two").textContent).toContain(m.online);
  // It stays unreachable, so the retry the drop starts does not bring it back.
  f.unreachable.add("two");
  act(() => { f.links.get("two")!.onEnd?.({ why: "lost" }); });
  const seen = m.lastSeen(whenText(s, new Date(f.clock.now).toISOString(), f.clock.now));
  await waitFor(() => expect(f.row("two").textContent).toContain(seen));
  expect(f.row("two").textContent).not.toContain(m.online);
  expect(f.row("two").textContent).toContain(m.machineLoad(1, 2, 1));
  expect(f.row("one").textContent).toContain(m.online);
  act(() => { f.clock.advance(CLEAR_MS); });
  await waitFor(() => expect(f.row("two").textContent).not.toContain(m.machineLoad(1, 2, 1)));
  expect(f.row("two").textContent).toContain(seen);
});

it("offers a thread, a message box and the actions only at the level that holds them", async () => {
  for (const level of ["watch", "answer", "work"] as const) {
    const f = await stage(GRANT(level), ["one"]);
    await waitFor(() => expect(f.row("one").textContent).toContain(m.online));
    expect(screen.queryByRole("button", { name: m.newThread }) !== null, `New thread at ${level}`).toBe(level === "work");
    fireEvent.click(await screen.findByRole("button", { name: /Coding chat/ }));
    await screen.findByRole("heading", { name: "Coding chat" });
    expect(screen.queryByLabelText(m.messageLabel) !== null, `message box at ${level}`).toBe(level === "work");
    // Stop only holds a turn back, so every level has it.
    expect(screen.queryByRole("button", { name: m.stop }) !== null, `Stop at ${level}`).toBe(true);
    // Nothing the level lacks is asked of the machine, not even to see whether it would refuse.
    const work = f.sent.filter((r) => ["projects", "start", "send"].includes(String(r.message.t)));
    if (level === "work") expect(work.map((r) => r.message.t)).toContain("projects");
    else expect(work, `Work requests at ${level}`).toEqual([]);
    cleanup();
  }
});

it("Revoke this browser everywhere asks each reachable machine once, about its own device, with no passkey, and says who it could not reach", async () => {
  const f = await stage(GRANT("watch"), ["one", "two", "three"]);
  await waitFor(() => expect(f.row("one").textContent).toContain(m.online));
  f.unreachable.add("three");
  act(() => { f.links.get("three")!.onEnd?.({ why: "lost" }); });
  await waitFor(() => expect(f.row("three").textContent).not.toContain(m.online));
  fireEvent.click(screen.getByRole("button", { name: m.revokeEverywhere }));
  expect(screen.getByText(m.revokeEverywhereBody)).toBeTruthy();
  // Asking to revoke sends nothing yet.
  expect(f.sent.filter((r) => r.message.t === "revoke")).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: m.revokeEverywhereConfirm }));
  await screen.findByText(m.revokeEverywhereAsked(2, 1));
  await waitFor(() => expect(f.sent.filter((r) => r.message.t === "revoke")).toHaveLength(2));
  expect(f.sent.filter((r) => r.message.t === "revoke")).toEqual([
    { host: "one", message: { t: "revoke", device: f.devices.get("one") } },
    { host: "two", message: { t: "revoke", device: f.devices.get("two") } },
  ]);
  expect(f.passkeys.signed).toHaveLength(0);
});

it("lists nothing to choose from until a machine is picked, and keeps each machine's own Forget and Revoke in the list", async () => {
  const f = await stage(GRANT("answer"));
  await waitFor(() => expect(f.row("one").textContent).toContain(m.online));
  expect(screen.getByText(m.chooseMachine)).toBeTruthy();
  const list = screen.getByRole("complementary", { name: m.machineList });
  expect(within(list).getAllByRole("button", { name: m.forget })).toHaveLength(2);
  expect(within(list).getAllByRole("button", { name: m.revoke })).toHaveLength(2);
  fireEvent.click(f.row("one"));
  await screen.findByRole("button", { name: /Coding chat/ });
  expect(screen.queryByText(m.chooseMachine)).toBeNull();
  // The machine that is open has them beside its chats, and the other one keeps them in the list.
  expect(within(list).getAllByRole("button", { name: m.forget })).toHaveLength(1);
  expect(screen.getAllByRole("button", { name: m.forget })).toHaveLength(2);
});

it("starts a pairing from a link the page was opened with even when a machine is already paired, and keeps that machine", async () => {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys();
  await vault.save({ hostId: "one", deviceId: crypto.randomUUID().toUpperCase(), k: await importSharedSecret(new Uint8Array(32)), doorToken: new Uint8Array(32), credentialId: passkeys.credentialId, rpId: "phone.manut.test", pairedAt: 0 });
  const backend: MacBackend = { vault, passkeys, timers: clock, now: () => clock.now, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
    connect: async () => ({ ok: true, link: { onEvent: null, onEnd: null, close: () => {}, request: async () => ({ t: "chats", chats: [] }) } }) };
  const link = "https://phone.manut.test/app/#pair=AQID";
  render(<MacTab s={s} backend={backend} scanner={{ available: false, scan: async () => null }} opened={{ link, installed: true }} />);
  expect(((await screen.findByLabelText(m.pasteLabel)) as HTMLInputElement).value).toBe(link);
  // The machine already paired is still listed, and nothing was paired from the link without the person's press.
  expect(within(screen.getByRole("complementary", { name: m.machineList })).getAllByRole("button", { name: /^Machine 1/ })).toHaveLength(1);
  expect((await vault.list()).map((r) => r.hostId)).toEqual(["one"]);
});

it("keeps the chip as the person was shown it while Start is in flight, and lets it follow the machines before", async () => {
  const f = await stage(GRANT("work"));
  f.load.set("one", { working: 0, waiting: 0 }); f.load.set("two", { working: 2, waiting: 0 });
  await waitFor(() => expect(f.row("one").textContent).toContain(m.online));
  fireEvent.click(screen.getByRole("button", { name: m.newThread }));
  await screen.findByRole("option", { name: "Workspace" });
  fireEvent.change(screen.getByLabelText(m.agent), { target: { value: "claude" } });
  fireEvent.change(screen.getByLabelText(m.threadTitle), { target: { value: "Check receipts" } });
  fireEvent.change(screen.getByLabelText(m.firstMessage), { target: { value: "Read the tests" } });
  const chip = () => screen.getByTestId("machine-chip").textContent;
  await waitFor(() => expect(chip()).toBe(m.freestNamed("Machine one")));
  // Before Start the chip follows the machines: one fills up, so two is the freest.
  f.load.set("one", { working: 3, waiting: 0 });
  act(() => { f.clock.advance(5_000); });
  await waitFor(() => expect(chip()).toBe(m.freestNamed("Machine two")));
  f.load.set("one", { working: 0, waiting: 0 });
  act(() => { f.clock.advance(5_000); });
  await waitFor(() => expect(chip()).toBe(m.freestNamed("Machine one")));
  // Start is pressed on one, and the request is held. The machines change while it waits.
  let release = () => {};
  f.hold.start = new Promise<void>((resolve) => { release = resolve; });
  fireEvent.click(screen.getByRole("button", { name: m.start }));
  await waitFor(() => expect(f.sent.some((r) => r.message.t === "start")).toBe(true));
  f.load.set("one", { working: 3, waiting: 0 });
  act(() => { f.clock.advance(5_000); });
  await waitFor(() => expect(f.sent.filter((r) => r.message.t === "status" && r.host === "one").length).toBeGreaterThan(3));
  expect(chip()).toBe(m.freestNamed("Machine one"));
  // It went to the machine shown, and only there.
  expect(f.sent.filter((r) => r.message.t === "start").map((r) => r.host)).toEqual(["one"]);
  await act(async () => { release(); });
  await waitFor(() => expect(screen.queryByRole("heading", { name: m.newThread })).toBeNull());
  expect(screen.queryByText(m.pickChanged)).toBeNull();
});

it("tells two projects with no identity apart by their machine, and one shared project is listed once", async () => {
  const shared = await stage(GRANT("work"));
  await waitFor(() => expect(shared.row("one").textContent).toContain(m.online));
  fireEvent.click(screen.getByRole("button", { name: m.newThread }));
  await screen.findByRole("option", { name: "Workspace" });
  expect(within(screen.getByLabelText(m.project)).getAllByRole("option").map((o) => o.textContent)).toEqual([m.chooseProject, "Workspace"]);
  cleanup();
  const apart = await stage(GRANT("work"), ["one", "two"], false);
  await waitFor(() => expect(apart.row("one").textContent).toContain(m.online));
  fireEvent.click(screen.getByRole("button", { name: m.newThread }));
  await screen.findByRole("option", { name: m.projectOn("Workspace", "Machine one") });
  expect(within(screen.getByLabelText(m.project)).getAllByRole("option").map((o) => o.textContent)).toEqual([m.chooseProject, m.projectOn("Workspace", "Machine one"), m.projectOn("Workspace", "Machine two")]);
});

it("says Connecting for a machine that has not answered yet, and counts nothing until it has", async () => {
  const f = await stage(GRANT("work"), ["one", "two"], true, ["one"]);
  await waitFor(() => expect(f.row("two").textContent).toContain(m.online));
  expect(f.row("one").textContent).toContain(m.rowConnecting);
  expect(f.row("one").textContent).not.toContain(m.online);
  expect(f.row("one").textContent).not.toMatch(/\d+ working/);
  expect(f.row("two").textContent).toMatch(/\d+ working/);
});

it("names why a machine was picked by its role, greys a machine kept for other projects, and says a start its role refused", async () => {
  const f = await stage(GRANT("work"));
  await waitFor(() => expect(f.row("one").textContent).toContain(m.online));
  // Machine two is kept for this project, and machine one for another that it does not list.
  f.load.set("one", { working: 0, waiting: 0 }); f.load.set("two", { working: 0, waiting: 0 });
  f.roles.set("two", { kind: "projects", projects: ["p"] }); f.roles.set("one", { kind: "projects", projects: ["other"] });
  fireEvent.click(screen.getByRole("button", { name: m.newThread }));
  await screen.findByRole("option", { name: "Workspace" });
  fireEvent.change(screen.getByLabelText(m.agent), { target: { value: "claude" } });
  fireEvent.change(screen.getByLabelText(m.threadTitle), { target: { value: "Check receipts" } });
  fireEvent.change(screen.getByLabelText(m.firstMessage), { target: { value: "Read the tests" } });
  const chip = () => screen.getByTestId("machine-chip").textContent;
  act(() => { f.clock.advance(5_000); });
  await waitFor(() => expect(chip()).toBe(m.chipKept(m.freestNamed("Machine two"))));
  const options = () => Array.from((screen.getByLabelText(m.machine) as HTMLSelectElement).options);
  await waitFor(() => expect(options().find((o) => o.textContent?.startsWith("Machine two"))?.textContent).toBe(m.roleOption("Machine two", m.roleProjects("Workspace"))));
  const one = () => options().find((o) => o.textContent?.startsWith("Machine one"))!;
  expect(one().textContent).toBe(m.roleOption("Machine one", m.roleProjectsNone));
  expect(one().disabled).toBe(true);
  // Machine two refuses the start for its role, which changed after the chip was drawn: nothing starts, and the person is told in words of their own.
  f.refuse.start = "role";
  fireEvent.click(screen.getByRole("button", { name: m.start }));
  expect((await screen.findByRole("alert")).textContent).toContain(m.roleChanged("Machine two"));
  // With no role left to name, the chip is back to the plain pick.
  f.refuse.start = null; f.roles.clear();
  act(() => { f.clock.advance(5_000); });
  await waitFor(() => expect(chip()).toBe(m.freestNamed("Machine one")));
});

// Part 13 of docs/multi-machine.md: a chat the machine answers slowly says "Still loading" after 3 seconds, for as long as the
// answer takes, and the link stays up. The shared client sets the flag (packages/machine-client/test/macRemote.test.ts
// drives each path); this is the page reading it.
it("says Still loading under a chat the machine has not answered in 3 seconds, and takes it away when the chat arrives", async () => {
  const f = await stage(GRANT("watch"), ["one"]);
  await waitFor(() => expect(f.row("one").textContent).toContain(m.online));
  const link = f.links.get("one")!;
  const answer = link.request.bind(link);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  link.request = async (request) => (request.t === "open" ? held.then(() => answer(request)) : answer(request));
  fireEvent.click(await screen.findByRole("button", { name: /Coding chat/ }));
  await screen.findByRole("heading", { name: "Coding chat" });
  // The chat shows from its row at once, and says nothing of loading until the 3 seconds are up.
  expect(screen.queryByTestId("mac-chat-slow")).toBeNull();
  act(() => { f.clock.advance(SLOW_MS - 1); });
  expect(screen.queryByTestId("mac-chat-slow")).toBeNull();
  act(() => { f.clock.advance(1); });
  expect((await screen.findByTestId("mac-chat-slow")).textContent).toBe(m.stillLoading);
  expect(f.row("one").textContent).toContain(m.online);
  await act(async () => { release(); });
  await screen.findByText("Hello");
  expect(screen.queryByTestId("mac-chat-slow")).toBeNull();
});
