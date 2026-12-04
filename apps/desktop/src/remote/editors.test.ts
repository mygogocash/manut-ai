// Item 278k's request through the real Server (docs/multi-machine.md, part 15): `editor_open` with Work and Terminal and a passkey
// each time, naming a lane's chat or a project this machine listed and an editor id of item 107's list that this machine has. The
// folder comes from this machine's own mapping only, and nothing of the request but the id reaches the launcher.
import { expect, it, vi } from "vitest";
import { DecisionChallenges, REMOTE_EDITOR_IDS, decisionChallenge, fromBase64Url, toBase64Url, verifyPasskeyRegistration, type Grant } from "@manut/remote-channel";
import type { SessionRec } from "../sessions/agents";
import { EDITOR_IDS } from "../code/editor";
import { machineEditors, type EditorsHost } from "./editorsHost";
import { Server, laneOf } from "./serve";
import { FakeChats } from "./testkit/chats";
import { ManualClock } from "./testkit/clock";
import { RP } from "./testkit/harness";
import { TestAuthenticator } from "./testkit/phone";

const A = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const LANE = "s-lane", TERM = "s-term", BARE = "s-bare", KIT = "kit";
const DIR = "/lanes/fix-cart";
const PROJECT = "cHJvamVjdC1zaG9w", PROJECT_DIR = "/Users/shop/site";
const WORK_TERMINAL: Grant = { level: "work", terminal: true, manage: false };

function sessions() {
  const records = new Map<string, Partial<SessionRec>>([
    [LANE, { id: "1", view: "chat", lane: { name: "kit/fix-cart", base: "main", dir: DIR, worktree: DIR } }],
    // a terminal's row and a chat that made no folder of its own are no lanes, here as for Files
    [TERM, { id: "2", view: "terminal", lane: { name: "kit/term", base: "main", dir: "/lanes/term", worktree: "/lanes/term" } }],
    [BARE, { id: "3", view: "chat" }],
  ]);
  const store = {
    records,
    /** Set to end that lane once it has been looked up once more: as it would end while the passkey's answer is checked. */
    endAfterLookup: null as string | null,
    byKey: (key: string) => {
      const rec = records.get(key) ?? null;
      if (store.endAfterLookup === key) { records.delete(key); store.endAfterLookup = null; }
      return rec as SessionRec | null;
    },
  };
  return store;
}

async function setup(offer: { editors?: boolean; host?: EditorsHost; installed?: string[] } = {}) {
  const clock = new ManualClock();
  const auth = new TestAuthenticator(1), challenge = new Uint8Array(32).fill(7);
  const key = await verifyPasskeyRegistration(await auth.create(RP, challenge), { challenge, rp: RP });
  if (!key.ok) throw new Error(key.refused);
  const installed = offer.installed ?? ["vscode", "zed"];
  const host = {
    editors: vi.fn(async () => installed.map((id) => ({ id, label: id }))),
    openInEditor: vi.fn(async (_cwd: string, _editor: string) => {}),
  };
  const store = sessions();
  const folder = vi.fn(async (project: string) => (project === PROJECT ? PROJECT_DIR : undefined));
  const grants = new Map<string, Grant>([[A, WORK_TERMINAL]]);
  const chats = new FakeChats();
  const editors = machineEditors({ sessions: store, folder, host: offer.host ?? host });
  const status = { name: "Studio Mac", memory: null, atOnce: 2, working: 0, waiting: 0, disk: { level: "ok" as const, free: 1 }, agents: [], editors: await editors.installed() };
  const work = { status: async () => status, projects: async () => [], start: async () => ({ ok: false as const, why: "not_taken" }), send: async () => null, picture: async () => null };
  const server = new Server({ chats, actions: chats.actions, phones: { has: () => true, grant: (id) => grants.get(id), passkey: () => key.passkey, seen: async () => {} },
    challenges: new DecisionChallenges(), rp: RP, now: () => clock.now, push: () => {}, work, ...(offer.editors === false ? {} : { editors }) });
  let seq = 0;
  const send = async (p: Record<string, unknown>) => (await server.handle(A, new TextEncoder().encode(JSON.stringify({ ...p, id: ++seq })), "one"))[0]!;
  const sign = async (c: Record<string, unknown>) => {
    const signed = await decisionChallenge(fromBase64Url(String(c.nonce)), { deviceId: A, requestId: String(c.binding), revision: 1, optionId: String(c.option) });
    const a = await auth.get(RP, signed);
    return { challengeId: c.nonce, credentialId: toBase64Url(a.credentialId), clientDataJSON: toBase64Url(a.clientDataJSON), authenticatorData: toBase64Url(a.authenticatorData), signature: toBase64Url(a.signature) };
  };
  /** Asks, then answers the challenge with the passkey. */
  const open = async (p: Record<string, unknown>) => {
    const c = await send({ t: "editor_open", ...p });
    expect(c).toMatchObject({ t: "challenge" });
    return send({ t: "editor_open", ...p, passkey: await sign(c) });
  };
  return { clock, host, store, folder, grants, server, send, sign, open };
}

it("is item 107's own list of editors", () => {
  expect([...REMOTE_EDITOR_IDS]).toEqual([...EDITOR_IDS]);
});

it("is served beside the line, and tells only a connection with Work and Terminal which editors this machine has", async () => {
  const s = await setup();
  expect(s.server.requests).toContain("editor_open");
  expect(laneOf({ t: "editor_open" })).toBe("line");
  expect(await s.send({ t: "status" })).toMatchObject({ t: "status", status: { editors: ["vscode", "zed"] } });
  for (const grant of [{ level: "work", terminal: false, manage: true }, { level: "answer", terminal: false, manage: false }, { level: "watch", terminal: false, manage: false }] as Grant[]) {
    s.grants.set(A, grant);
    const status = await s.send({ t: "status" });
    expect(status, JSON.stringify(grant)).toMatchObject({ t: "status" });
    expect((status.status as Record<string, unknown>).editors, JSON.stringify(grant)).toBeUndefined();
  }
  // a machine that does not serve the request names no editors to anyone
  const off = await setup({ editors: false });
  expect(off.server.requests).not.toContain("editor_open");
  expect(((await off.send({ t: "status" })).status as Record<string, unknown>).editors).toBeUndefined();
  expect(await off.send({ t: "editor_open", chat: LANE, editor: "vscode" })).toMatchObject({ t: "refused", reason: "unknown_request" });
});

it("refuses a connection without Work and Terminal before any sheet", async () => {
  const s = await setup();
  for (const grant of [{ level: "work", terminal: false, manage: true }, { level: "answer", terminal: false, manage: false }, { level: "watch", terminal: false, manage: false }] as Grant[]) {
    s.grants.set(A, grant);
    expect(await s.send({ t: "editor_open", chat: LANE, editor: "vscode" }), JSON.stringify(grant)).toMatchObject({ t: "refused", reason: "level" });
  }
  expect(s.host.openInEditor).not.toHaveBeenCalled();
});

it("opens a lane's own folder after the passkey, and asks again at the very next opening", async () => {
  const s = await setup();
  const first = await s.send({ t: "editor_open", chat: LANE, editor: "vscode" });
  expect(first).toMatchObject({ t: "challenge" });
  expect(s.host.openInEditor).not.toHaveBeenCalled();
  expect(await s.send({ t: "editor_open", chat: LANE, editor: "vscode", passkey: await s.sign(first) })).toEqual({ t: "done", id: 2 });
  expect(s.host.openInEditor).toHaveBeenCalledExactlyOnceWith(DIR, "vscode");
  // no grace: the same opening a moment later asks again, as a terminal's does
  s.clock.advance(1_000);
  expect(await s.send({ t: "editor_open", chat: LANE, editor: "vscode" })).toMatchObject({ t: "challenge" });
  expect(s.host.openInEditor).toHaveBeenCalledTimes(1);
});

it("refuses the passkey proof of a successful opening when it is sent again, and opens nothing", async () => {
  const s = await setup();
  const challenge = await s.send({ t: "editor_open", chat: LANE, editor: "vscode" });
  const proof = await s.sign(challenge);
  expect(await s.send({ t: "editor_open", chat: LANE, editor: "vscode", passkey: proof })).toMatchObject({ t: "done" });
  expect(s.host.openInEditor).toHaveBeenCalledTimes(1);
  // A recorded proof is no key: sent again, at once or later, it opens nothing.
  for (const wait of [0, 1_000]) {
    s.clock.advance(wait);
    expect(await s.send({ t: "editor_open", chat: LANE, editor: "vscode", passkey: proof }), `after ${wait} ms`).toMatchObject({ t: "refused" });
  }
  expect(s.host.openInEditor).toHaveBeenCalledTimes(1);
});

it("binds the passkey to the target and the editor, so one answer opens nothing else", async () => {
  const s = await setup();
  const first = await s.send({ t: "editor_open", chat: LANE, editor: "vscode" });
  const proof = await s.sign(first);
  expect(await s.send({ t: "editor_open", chat: LANE, editor: "zed", passkey: proof })).toMatchObject({ t: "refused" });
  const again = await s.send({ t: "editor_open", chat: LANE, editor: "vscode" });
  expect(await s.send({ t: "editor_open", project: PROJECT, editor: "vscode", passkey: await s.sign(again) })).toMatchObject({ t: "refused" });
  expect(s.host.openInEditor).not.toHaveBeenCalled();
});

it("opens a listed project's folder, found by its id in this machine's own list", async () => {
  const s = await setup();
  expect(await s.open({ project: PROJECT, editor: "zed" })).toMatchObject({ t: "done" });
  expect(s.folder).toHaveBeenCalledWith(PROJECT);
  expect(s.host.openInEditor).toHaveBeenCalledExactlyOnceWith(PROJECT_DIR, "zed");
});

it("refuses whole an editor outside 107's list, a path, a flag, a command field and a folder of the request's own", async () => {
  const s = await setup();
  const refusedWhole = [
    { chat: LANE, editor: "vim" },
    { chat: LANE, editor: "/Applications/Visual Studio Code.app" },
    { chat: LANE, editor: "/usr/bin/code" },
    { chat: LANE, editor: "--new-window" },
    { chat: LANE, editor: "vscode --goto /etc/hosts" },
    { chat: LANE, editor: "VSCode" },
    { chat: LANE, editor: ["vscode"] },
    { chat: LANE },
    { chat: LANE, editor: "vscode", command: "open -a Terminal" },
    { chat: LANE, editor: "vscode", args: ["--new-window"] },
    { chat: LANE, editor: "vscode", path: "/etc" },
    { chat: LANE, editor: "vscode", cwd: "/" },
    { chat: LANE, editor: "vscode", folder: "/" },
    // exactly one of a chat and a project
    { editor: "vscode" },
    { chat: LANE, project: PROJECT, editor: "vscode" },
    { chat: "", editor: "vscode" },
    { project: null, editor: "vscode" },
    { project: 7, editor: "vscode" },
  ];
  for (const request of refusedWhole) expect(await s.send({ t: "editor_open", ...request }), JSON.stringify(request)).toMatchObject({ t: "refused", reason: "malformed" });
  expect(s.host.editors).toHaveBeenCalledTimes(1); // only setup's status read the list
  expect(s.host.openInEditor).not.toHaveBeenCalled();
});

it("refuses an editor the machine lacks, before any sheet", async () => {
  const s = await setup({ installed: ["vscode"] });
  for (const editor of ["cursor", "windsurf", "zed", "xcode"]) {
    expect(await s.send({ t: "editor_open", chat: LANE, editor }), editor).toMatchObject({ t: "refused", reason: "no_editor" });
  }
  expect(s.host.openInEditor).not.toHaveBeenCalled();
});

it("takes the folder from this machine's own mapping only: a chat that is no lane, or a project it did not list, is refused before any sheet", async () => {
  const s = await setup();
  for (const chat of [KIT, TERM, BARE, "s-gone", DIR]) {
    expect(await s.send({ t: "editor_open", chat, editor: "vscode" }), chat).toMatchObject({ t: "refused", reason: "no_lane" });
  }
  for (const project of ["unlisted", PROJECT_DIR, "/", "~"]) {
    expect(await s.send({ t: "editor_open", project, editor: "vscode" }), project).toMatchObject({ t: "refused", reason: "no_project" });
  }
  expect(s.host.openInEditor).not.toHaveBeenCalled();
});

it("checks again after the sheet: a lane ended, an editor removed or Terminal taken away opens nothing", async () => {
  const s = await setup();
  let c = await s.send({ t: "editor_open", chat: LANE, editor: "vscode" });
  s.store.records.delete(LANE);
  expect(await s.send({ t: "editor_open", chat: LANE, editor: "vscode", passkey: await s.sign(c) })).toMatchObject({ t: "refused", reason: "no_lane" });

  const t = await setup();
  c = await t.send({ t: "editor_open", chat: LANE, editor: "zed" });
  t.host.editors.mockResolvedValue([{ id: "vscode", label: "VS Code" }]);
  expect(await t.send({ t: "editor_open", chat: LANE, editor: "zed", passkey: await t.sign(c) })).toMatchObject({ t: "refused", reason: "no_editor" });

  const u = await setup();
  c = await u.send({ t: "editor_open", chat: LANE, editor: "vscode" });
  u.grants.set(A, { level: "work", terminal: false, manage: false });
  expect(await u.send({ t: "editor_open", chat: LANE, editor: "vscode", passkey: await u.sign(c) })).toMatchObject({ t: "refused", reason: "level" });
  for (const x of [s, t, u]) expect(x.host.openInEditor).not.toHaveBeenCalled();
});

it("looks the lane up again after the editor list: a lane that ends while the shell is asked opens nothing", async () => {
  const s = await setup();
  s.host.editors.mockImplementationOnce(async () => { s.store.records.delete(LANE); return [{ id: "vscode", label: "VS Code" }]; });
  expect(await s.send({ t: "editor_open", chat: LANE, editor: "vscode" })).toMatchObject({ t: "refused", reason: "no_lane" });
  expect(s.host.openInEditor).not.toHaveBeenCalled();
});

it("refuses a request whose channel closed during the preflight, and leaves no Work session behind", async () => {
  const s = await setup();
  s.host.editors.mockImplementationOnce(async () => { s.server.endSession(A, "one"); return [{ id: "vscode", label: "VS Code" }]; });
  expect(await s.send({ t: "editor_open", chat: LANE, editor: "vscode" })).toMatchObject({ t: "refused", reason: "unknown_device" });
  // an uninterrupted request still asks and opens
  expect(await s.open({ chat: LANE, editor: "vscode" })).toMatchObject({ t: "done" });
  expect(s.host.openInEditor).toHaveBeenCalledTimes(1);
});

it("says only `not_taken` when the launcher fails, never its words", async () => {
  const s = await setup();
  s.host.openInEditor.mockRejectedValue(new Error("could not open /Users/shop/secret-folder with code"));
  const answer = await s.open({ chat: LANE, editor: "vscode" });
  expect(answer).toMatchObject({ t: "refused", reason: "not_taken" });
  expect(JSON.stringify(answer)).not.toContain("/Users");
});

it("is not offered by a shell without the launcher, before any sheet", async () => {
  const s = await setup({ host: { editors: async () => [{ id: "vscode", label: "VS Code" }] } });
  expect(await s.send({ t: "editor_open", chat: LANE, editor: "vscode" })).toMatchObject({ t: "refused", reason: "not_offered" });
});
