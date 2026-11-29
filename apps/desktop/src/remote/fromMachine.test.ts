import { afterEach, expect, it, vi } from "vitest";
import { fromMachine, knownMachineProjects, machineActivity, raster, terminalFolder, MAX_PICTURE_BYTES, PICTURE_CHUNK_BYTES, type MachineDeps } from "./fromMachine";
import { fromStore } from "./fromStore";
import { Projector } from "./project";
import type { AgentInfo } from "../sessions/agents";

afterEach(() => vi.unstubAllGlobals());
function setup() {
  const agents: AgentInfo[] = [{ id: "claude", label: "Claude", path: "/private/agent" }, { id: "codex", label: "Codex", path: "/private/codex", off: true }, { id: "pi", label: "pi", path: "/private/pi" }];
  const state = { list: [{ id: "s1", agent: "claude", cwd: "/private/till", view: "chat", status: "running" }], recent: [], agents };
  const chats = { "agent:s1": { items: [{ kind: "assistant", id: "m1", text: "MEDIA:/private/output.png", ts: 1 }], turn: { id: "turn" } } };
  const openLane = vi.fn(async () => ({ ok: true as const, id: "s2" }));
  const route = vi.fn(async () => true);
  const readMedia = vi.fn(async () => ({ path: "/private/output.png", name: "output.png", mime: "image/png", size: 8, data_base64: "iVBORw0KGgo=" }));
  const diskWatch = vi.fn(async () => ({ level: "ok", free_bytes: 123, volume: "/private/volume" }));
  const signedIn = vi.fn(async () => true);
  const identity = vi.fn(async () => ({ remote: "example.com/shop/till", first: "a".repeat(40) }));
  const d = { sessions: { getState: () => state, loadAgents: async () => {}, openLane, route, byKey: (key: string) => key === "agent:s1" ? state.list[0] : null }, store: { getState: () => ({ chats, bots: [] }), actions: { readMedia } }, host: { diskWatch, machineMemory: async () => 8 * 1024 ** 3, laneProjects: async () => [] }, signedIn, identity } as unknown as MachineDeps;
  d.sessions.machineLoad = () => ({ working: 1, waiting: 0 });
  const image = vi.fn(async () => ({ mime: "image/png", bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) }));
  return { work: fromMachine(d, image), d, state, chats, openLane, route, readMedia, diskWatch, signedIn, identity, image };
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
  expect(s.openLane).toHaveBeenCalledWith({ agent: "claude", cwd: "/private/till", title: "Check", first: "Tests", from: "remote", model: "small", effort: "low" }, may);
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
