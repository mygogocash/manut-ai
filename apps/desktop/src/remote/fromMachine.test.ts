import { afterEach, expect, it, vi } from "vitest";
import { fromMachine, knownMachineProjects, machineActivity, raster, terminalFolder, MAX_PICTURE_BYTES, PICTURE_CHUNK_BYTES, type MachineDeps } from "./fromMachine";
import { fromStore } from "./fromStore";
import { Projector } from "./project";
import { ANYTHING, type MachineRole } from "./role";
import type { AgentInfo } from "../sessions/agents";

afterEach(() => vi.unstubAllGlobals());
function setup() {
  const agents: AgentInfo[] = [{ id: "claude", label: "Claude", path: "/private/agent" }, { id: "codex", label: "Codex", path: "/private/codex", off: true }, { id: "pi", label: "pi", path: "/private/pi" }];
  const state = { list: [{ id: "s1", agent: "claude", cwd: "/private/till", view: "chat", status: "running" }], recent: [], agents };
  const chats = { "agent:s1": { items: [{ kind: "assistant", id: "m1", text: "MEDIA:/private/output.png", ts: 1 }], turn: { id: "turn" } } };
  const openLane = vi.fn(async () => ({ ok: true as const, id: "s2" }));
  const route = vi.fn(async () => true);
  const routeFile = vi.fn(async (_id: string, _text: string, _file: { name: string; text: string }, _may?: () => string | null): Promise<string | null> => null);
  const readMedia = vi.fn(async () => ({ path: "/private/output.png", name: "output.png", mime: "image/png", size: 8, data_base64: "iVBORw0KGgo=" }));
  const diskWatch = vi.fn(async () => ({ level: "ok", free_bytes: 123, volume: "/private/volume" }));
  const signedIn = vi.fn(async () => true);
  const identity = vi.fn(async () => ({ remote: "example.com/shop/till", first: "a".repeat(40) }));
  const laneProjects = vi.fn(async () => [] as string[]);
  const d = { sessions: { getState: () => state, loadAgents: async () => {}, openLane, route, routeFile, byKey: (key: string) => key === "agent:s1" ? state.list[0] : null }, store: { getState: () => ({ chats, bots: [] }), actions: { readMedia } }, host: { diskWatch, machineMemory: async () => 8 * 1024 ** 3, laneProjects }, signedIn, identity } as unknown as MachineDeps;
  d.sessions.machineLoad = () => ({ working: 1, waiting: 0 });
  // What the machine is kept for, read at each use as in the app (role.ts); Anything until a test sets one.
  let role: MachineRole = ANYTHING;
  d.role = () => role;
  const image = vi.fn(async () => ({ mime: "image/png", bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) }));
  return { work: fromMachine(d, image), d, state, chats, openLane, route, routeFile, readMedia, diskWatch, signedIn, identity, image, laneProjects, setRole: (next: MachineRole) => { role = next; } };
}

it("returns selected status fields, never program paths, mount paths, accounts or credentials", async () => {
  const s = setup();
  const status = await s.work.status();
  expect(status).toMatchObject({ atOnce: 2, working: 1, waiting: 0, disk: { level: "ok", free: 123 }, agents: [{ id: "claude", ready: true }, { id: "codex", ready: false }] });
  expect(JSON.stringify(status)).not.toContain("/private");
  expect(JSON.stringify(status)).not.toContain("pi");
});

it("uses the machine's own name and reports agent sign-in flags and active turn receipts without paths", async () => {
  const s = setup();
  s.d.telemetry = async () => ({ name: "Shop Mini", version: "1.0.0", keepAwake: true, update: { newest: "1.1.0", state: "idle", reason: null } });
  const status = await s.work.status();
  expect(status).toMatchObject({ name: "Shop Mini", version: "1.0.0", keepAwake: true, asks: 0,
    lanes: [{ id: '["agent:s1","turn"]' }], agents: [{ id: "claude", installed: true, enabled: true, signedIn: true, ready: true }, { id: "codex", installed: true, enabled: false, signedIn: true, ready: false }] });
  expect(JSON.stringify(status)).not.toContain("/private/");
});

it("names the editors this machine has, ids only, and none when they cannot be read (item 278k)", async () => {
  const s = setup();
  expect((await s.work.status()).editors).toBeUndefined();
  s.d.editors = async () => ["vscode", "zed"];
  expect((await s.work.status()).editors).toEqual(["vscode", "zed"]);
  s.d.editors = async () => { throw new Error("/private/shell"); };
  const status = await s.work.status();
  expect(status.editors).toEqual([]);
  expect(JSON.stringify(status)).not.toContain("/private");
});

it("counts an open ask after the turn ends, and preparing lanes and agent terminals before a chat exists", () => {
  const s = setup(), chat = s.d.store.getState().chats["agent:s1"]!;
  chat.turn = null;
  chat.items.push({ kind: "approval", id: "a1", request_id: "a1", ts: 1, title: "Run checks", command: "pnpm test", choices: ["once", "deny"] });
  expect(machineActivity(s.d)).toEqual({ turns: [], asks: 1 });
  const ask = chat.items.find((item) => item.kind === "approval")!;
  if (ask.kind === "approval") ask.resolved = "deny";
  const row = s.d.sessions.getState().list[0]!;
  row.status = "starting"; row.startedAt = 1; row.title = "Check /tmp/private/project";
  expect(machineActivity(s.d)).toEqual({ turns: [{ id: '["agent:s1","starting:1"]', title: "Check [path]" }], asks: 0 });
  row.status = "running"; row.view = "terminal";
  expect(machineActivity(s.d).turns).toEqual([{ id: '["agent:s1","running:1"]', title: "Check [path]" }]);
});

it("lists opaque project ids and their shell-read identity, and starts only a listed project through openLane", async () => {
  const s = setup();
  const projects = await s.work.projects();
  expect(projects).toMatchObject([{ name: "till", identity: { remote: "example.com/shop/till", first: "a".repeat(40) } }]);
  expect(JSON.stringify(projects)).not.toContain("/private");
  const may = () => null;
  const p = { project: projects[0].id, agent: "claude", title: "Check", message: "Tests", model: "small", effort: "low" };
  expect(await s.work.start(p, may)).toEqual({ ok: true, chat: "agent:s2" });
  // The lane is given a recheck that answers as `may` does, and also for the role (the tests of the role below).
  expect(s.openLane).toHaveBeenCalledWith({ agent: "claude", cwd: "/private/till", title: "Check", first: "Tests", from: "remote", model: "small", effort: "low" }, expect.any(Function));
  expect(await s.work.start({ ...p, project: "/private/till" }, may)).toEqual({ ok: false, why: "no_project" });
  expect(await s.work.start({ ...p, agent: "pi" }, may)).toEqual({ ok: false, why: "agent_unavailable" });
  s.signedIn.mockResolvedValue(false);
  expect(await s.work.start(p, may)).toEqual({ ok: false, why: "agent_unavailable" });
  expect(s.openLane).toHaveBeenCalledTimes(1);
});

it("a terminal may start only in home or in the folder of a project the machine listed, found by its opaque id", async () => {
  const s = setup();
  const folder = terminalFolder(knownMachineProjects(s.d));
  const id = (await s.work.projects())[0]!.id;
  expect(await folder(null)).toBeNull();
  expect(await folder(id)).toBe("/private/till");
  // A folder named by its path, a parent of it, a relative one, home spelled out or a near miss of the id are all unknown.
  for (const word of ["/private/till", "/private", "../till", "~", "till", id.slice(1), id + "A", id.toLowerCase() === id ? id.toUpperCase() : id.toLowerCase(), "", " " + id, "__proto__", "constructor"]) {
    expect(await folder(word), word).toBeUndefined();
  }
  // What the machine lists is what a terminal may use: a folder that left the list is no longer one.
  s.state.list.length = 0;
  expect(await folder(id)).toBeUndefined(); expect(await folder(null)).toBeNull();
});

it("checks authority after asynchronous project and agent preparation and before openLane or route", async () => {
  const s = setup();
  const p = { project: (await s.work.projects())[0].id, agent: "claude", title: "x", message: "y" };
  expect(await s.work.start(p, () => "level")).toEqual({ ok: false, why: "level" });
  expect(s.openLane).not.toHaveBeenCalled();
  expect(await s.work.send("agent:s1", "allow", () => "level")).toBe("level");
  expect(s.route).not.toHaveBeenCalled();
  expect(await s.work.send("buddy", "allow", () => null)).toBe("no_chat");
  expect(await s.work.send("agent:s1", "allow", () => null)).toBeNull();
  expect(s.route).toHaveBeenCalledWith("s1", "allow");
});

it("refuses critical disk without starting", async () => {
  const s = setup();
  s.diskWatch.mockResolvedValue({ level: "critical", free_bytes: 1, volume: "/" });
  expect(await s.work.start({ project: (await s.work.projects())[0].id, agent: "claude", title: "x", message: "y" }, () => null)).toEqual({ ok: false, why: "disk_critical" });
  expect(s.openLane).not.toHaveBeenCalled();
});

it("offers indexed pictures with masked names, and reads only the picture the chat itself named", async () => {
  const s = setup();
  const source = fromStore(s.d.store).get("agent:s1")!;
  expect(new Projector().view(source).messages[0].pictures).toEqual([{ index: 0, name: "output.png" }]);
  const p = { chat: "agent:s1", message: "m1", index: 0, offset: 0 };
  expect(await s.work.picture(p)).toEqual({ mime: "image/png", data: "iVBORw0KGgo", offset: 0, total: 8 });
  expect(s.readMedia).toHaveBeenCalledWith("agent:s1", "/private/output.png");
  for (const patch of [{ chat: "missing" }, { message: "/private/output.png" }, { index: 1 }, { offset: 1 }]) expect(await s.work.picture({ ...p, ...patch })).toBeNull();
  s.chats["agent:s1"].items[0].text = "MEDIA:/private/output.svg";
  expect(await s.work.picture(p)).toBeNull();
});

it("uses bounded chunks below the channel message limit, and refuses SVG or excess output bytes", async () => {
  const s = setup();
  s.image.mockResolvedValue({ mime: "image/png", bytes: new Uint8Array(MAX_PICTURE_BYTES) });
  const p = { chat: "agent:s1", message: "m1", index: 0, offset: PICTURE_CHUNK_BYTES };
  const chunk = await s.work.picture(p);
  expect(chunk?.total).toBe(MAX_PICTURE_BYTES);
  expect(chunk!.data.length).toBeLessThan(65_000);
  s.image.mockResolvedValue({ mime: "image/png", bytes: new Uint8Array(MAX_PICTURE_BYTES + 1) });
  expect(await s.work.picture(p)).toBeNull();
  expect(await raster(new Blob(["<svg/>"], { type: "image/svg+xml" }))).toBeNull();
  expect(await raster(new Blob(["<svg/>"], { type: "image/png" }))).toBeNull();
});

it("re-encodes and scales a large raster, closing the decoder after use", async () => {
  const close = vi.fn(), drawImage = vi.fn();
  vi.stubGlobal("createImageBitmap", async () => ({ width: 5000, height: 5000, close }));
  let encodes = 0;
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: (done: (blob: Blob) => void) => done(new Blob([new Uint8Array(++encodes === 1 ? MAX_PICTURE_BYTES + 1 : 8)], { type: "image/png" })) };
  vi.stubGlobal("document", { createElement: () => canvas });
  const result = await raster(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: "image/png" }));
  expect(result?.bytes.length).toBe(8);
  expect(canvas.width).toBeLessThan(4096);
  expect(drawImage).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(1);
});

// A machine's role (docs/multi-machine.md, part 14; item 278e): what `status` says of it, and the second place a start outside it is refused,
// just before the lane opens. The first place, before any passkey challenge, is serve.ts's and is tested in work.test.ts.
const kept = (...ids: string[]): MachineRole => ({ kind: "projects", projects: ids.map((id) => ({ id, name: `Name of ${id}` })) });
const aStart = async (s: ReturnType<typeof setup>) => ({ project: (await s.work.projects())[0]!.id, agent: "claude", title: "Check", message: "Tests" });

it("says the machine's role in status: its kind, and for These projects only the ids it lists now, never a name", async () => {
  const s = setup();
  const id = (await s.work.projects())[0]!.id;
  expect((await s.work.status()).role).toEqual({ kind: "any" });
  s.setRole({ kind: "named" });
  expect((await s.work.status()).role).toEqual({ kind: "named" });
  s.setRole(kept(id, "gone-id"));
  const status = await s.work.status();
  expect(status.role).toEqual({ kind: "projects", projects: [id] });
  expect(JSON.stringify(status)).not.toContain("Name of");
  expect(JSON.stringify(status)).not.toContain("/private");
  // A project the machine no longer lists is left out when read, and a role whose projects have all gone is still a role, with none.
  s.state.list.length = 0;
  expect((await s.work.status()).role).toEqual({ kind: "projects", projects: [] });
});

it("reads the machine's project listing for status only when the role names projects", async () => {
  const s = setup();
  await s.work.status();
  s.setRole({ kind: "named" });
  await s.work.status();
  expect(s.laneProjects).not.toHaveBeenCalled();
  s.setRole(kept("some-id"));
  await s.work.status();
  expect(s.laneProjects).toHaveBeenCalledTimes(1);
});

it("gives the server the role as it is now, and Anything when the machine keeps none", async () => {
  const s = setup();
  expect(s.work.role!()).toEqual(ANYTHING);
  s.setRole({ kind: "named" });
  expect(s.work.role!()).toEqual({ kind: "named" });
  s.setRole(kept("some-id"));
  expect(s.work.role!()).toEqual(kept("some-id"));
  delete s.d.role;
  expect(s.work.role!()).toEqual(ANYTHING);
});

it("refuses a start outside the role as `role` and opens nothing, and opens one in a project the role names", async () => {
  const s = setup();
  const p = await aStart(s);
  for (const outside of [kept("some-other-id"), kept()]) {
    s.setRole(outside);
    expect(await s.work.start(p, () => null)).toEqual({ ok: false, why: "role" });
  }
  expect(s.openLane).not.toHaveBeenCalled();
  s.setRole(kept("some-other-id", p.project));
  expect(await s.work.start(p, () => null)).toEqual({ ok: true, chat: "agent:s2" });
  // Picking by name is the clients' to hold: the machine cannot tell a named pick from a Freest one.
  s.setRole({ kind: "named" });
  expect(await s.work.start(p, () => null)).toEqual({ ok: true, chat: "agent:s2" });
  expect(s.openLane).toHaveBeenCalledTimes(2);
});

it("asks the role again after everything the start awaited, so a role changed while the person used their passkey holds", async () => {
  const s = setup();
  const p = await aStart(s);
  s.setRole(kept(p.project));
  // The role changes during the last thing the start awaits before it would open the lane.
  s.diskWatch.mockImplementation(async () => { s.setRole(kept("some-other-id")); return { level: "ok", free_bytes: 123, volume: "/" }; });
  expect(await s.work.start(p, () => null)).toEqual({ ok: false, why: "role" });
  expect(s.openLane).not.toHaveBeenCalled();
});

it("gives the lane a recheck for the role as well as the level, so a lane waiting for its place is refused when its turn comes", async () => {
  const s = setup();
  const p = await aStart(s);
  let level: string | null = null;
  s.setRole(kept(p.project));
  expect(await s.work.start(p, () => level)).toEqual({ ok: true, chat: "agent:s2" });
  const again = (s.openLane.mock.calls[0] as unknown[])[1] as () => string | null;
  expect(again()).toBeNull();
  s.setRole(kept("some-other-id"));
  expect(again()).toBe("role");
  // The level is asked first and says what it always said.
  level = "level";
  expect(again()).toBe("level");
});

it("leaves send untouched by a role: a chat already running is not new work", async () => {
  const s = setup();
  s.setRole(kept("some-other-id"));
  expect(await s.work.send("agent:s1", "allow", () => null)).toBeNull();
  expect(s.route).toHaveBeenCalledWith("s1", "allow");
});

it("names the simulator tools in status as two words only, and leaves them out when the shell cannot say (item 277)", async () => {
  const s = setup();
  expect((await s.work.status()).tools).toBeUndefined();
  s.d.tools = async () => ({ ios: true, android: false, path: "/Applications/Xcode.app" } as { ios: boolean; android: boolean });
  expect((await s.work.status()).tools).toEqual({ ios: true, android: false });
  s.d.tools = async () => { throw new Error("no shell"); };
  expect((await s.work.status()).tools).toBeUndefined();
});

it("sends the tools' versions as plain numbers only, whatever the shell handed over (item 277b)", async () => {
  const s = setup();
  s.d.tools = async () => ({ ios: true, android: true, versions: { xcode: "16.2", emulator: "/Users/me/sdk", platformTools: "35.0.2" } });
  expect((await s.work.status()).tools).toEqual({ ios: true, android: true, versions: { xcode: "16.2", platformTools: "35.0.2" } });
  s.d.tools = async () => ({ ios: true, android: false, versions: { xcode: "no" } });
  expect((await s.work.status()).tools).toEqual({ ios: true, android: false });
});

it("hands a phone's text file to the chat's lane masked, after the level is checked again, and only to a coding chat (item 343b)", async () => {
  const s = setup();
  const key = "ghp_0123456789abcdefABCDEF0123456789abcd";
  const file = { name: "notes.txt", text: `deploy with token=${key}` };
  expect(await s.work.sendFile!("agent:s1", "Read this", file, () => "level")).toBe("level");
  expect(await s.work.sendFile!("buddy", "Read this", file, () => null)).toBe("no_chat");
  expect(s.routeFile).not.toHaveBeenCalled();
  expect(await s.work.sendFile!("agent:s1", "Read this", file, () => null)).toBeNull();
  const [id, text, handed] = s.routeFile.mock.calls[0]!;
  expect([id, text, handed.name]).toEqual(["s1", "Read this", "notes.txt"]);
  expect(handed.text).not.toContain(key);
  expect(handed.text).toContain("••••");
  s.routeFile.mockResolvedValueOnce("not_taken");
  expect(await s.work.sendFile!("agent:s1", "Read this", file, () => null)).toBe("not_taken");
});

// Changing the role from afar (item 278g): the server checks the level, the passkey and the request's shape (work.test.ts); this keeps the role
// with the names this machine lists, never names from the wire, and keeps nothing for a project gone or a connection narrowed meanwhile.
function withKeep(s: ReturnType<typeof setup>, keeps = true) {
  const keep = vi.fn((_role: MachineRole) => keeps);
  s.d.keepRole = keep;
  return { work: fromMachine(s.d, s.image), keep };
}

it("keeps a role from afar with this machine's own names for its projects", async () => {
  const s = setup();
  const { work, keep } = withKeep(s);
  const id = (await s.work.projects())[0]!.id;
  expect(await work.checkRole!({ kind: "projects", projects: [id] })).toBeNull();
  expect(await work.setRole!({ kind: "projects", projects: [id] }, () => null)).toBeNull();
  expect(keep).toHaveBeenLastCalledWith({ kind: "projects", projects: [{ id, name: "till" }] });
  for (const kind of ["any", "named"] as const) {
    expect(await work.setRole!({ kind }, () => null)).toBeNull();
    expect(keep).toHaveBeenLastCalledWith({ kind });
  }
  // A list with none is a role Settings can hold too: every start from afar refused.
  expect(await work.setRole!({ kind: "projects", projects: [] }, () => null)).toBeNull();
  expect(keep).toHaveBeenLastCalledWith({ kind: "projects", projects: [] });
});

it("keeps nothing for a project this machine does not list, a connection narrowed meanwhile, or a role that could not be kept", async () => {
  const s = setup();
  const { work, keep } = withKeep(s);
  const id = (await s.work.projects())[0]!.id;
  expect(await work.checkRole!({ kind: "projects", projects: [id, "gone-id"] })).toBe("no_project");
  expect(await work.setRole!({ kind: "projects", projects: [id, "gone-id"] }, () => null)).toBe("no_project");
  expect(await work.setRole!({ kind: "named" }, () => "level")).toBe("level");
  expect(keep).not.toHaveBeenCalled();
  const failing = withKeep(s, false);
  expect(await failing.work.setRole!({ kind: "named" }, () => null)).toBe("not_taken");
});

it("offers no role change from afar on a machine that cannot keep one", () => {
  const s = setup();
  expect(s.work.setRole).toBeUndefined();
  expect(s.work.checkRole).toBeUndefined();
});
