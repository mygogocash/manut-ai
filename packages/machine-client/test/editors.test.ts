// Open on that machine, in an editor there, in the shared client (item 278k; remote.ts's `editors` and `openInEditor`): the
// editors a machine's `status` names are read as ids of 107's list only, an opening asks for the passkey every time through the
// one path every passkey request takes, and nothing is sent for a chat, a project or an editor the machine would refuse.
import { answerOption, importSharedSecret, toBase64Url, type Grant } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import { MacRemote, noteFor, type MacBackend, type MacView } from "../src/remote";
import type { MacLink, Message, SessionEnd } from "../src/session";
import { memoryVault } from "../src/vault";
import { readMachine } from "../src/work";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const LANE = "agent:fix-cart";
const BINDING = "channel:one";
const PROJECT = "cHJvamVjdC1zaG9w";
const WORK_TERMINAL: Grant = { level: "work", terminal: true, manage: false };
const WORK: Grant = { level: "work", terminal: false, manage: false };

class FakeLink implements MacLink {
  readonly sent: Message[] = [];
  onEvent: ((message: Message) => void) | null = null;
  onEnd: ((end: SessionEnd) => void) | null = null;
  closed = false;
  constructor(readonly answer: (message: Message) => Promise<Message | null>) {}
  async request(message: Message): Promise<Message | null> {
    if (this.closed) return null;
    this.sent.push(message);
    return this.answer(message);
  }
  close(): void { this.closed = true; this.onEnd?.({ why: "closed" }); }
}

async function setup() {
  const clock = new ManualClock(), vault = memoryVault(), passkeys = new StandInPasskeys(), links: FakeLink[] = [];
  const state = {
    grant: WORK_TERMINAL,
    requests: ["list", "open", "catchup", "status", "projects", "editor_open"],
    editors: ["vscode", "zed"] as unknown,
    opened: (_m: Message): Message => ({ t: "done" }),
  };
  const status = (): Message => ({ t: "status", grant: state.grant, requests: state.requests, binding: BINDING,
    status: { name: "Studio Mac", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [], editors: state.editors } });
  const answer = async (m: Message): Promise<Message | null> => {
    switch (m.t) {
      case "status": return status();
      case "projects": return { t: "projects", projects: [{ id: PROJECT, name: "site", identity: null }] };
      case "list": return { t: "chats", chats: [{ chat: LANE, title: "Fix the cart", state: "done", updatedAt: 5 }] };
      case "open": case "catchup": return { t: "chat", view: { chat: m.chat, title: "", state: "done", step: null, messages: [], asks: [] }, cursor: { journal: "j1", seq: 0 } };
      case "editor_open": {
        const { t: _t, id: _id, passkey, ...payload } = m;
        // A passkey each time, bound to the exact target and editor as the machine builds them.
        if (!passkey) return { t: "challenge", binding: BINDING, revision: 1, nonce: toBase64Url(new Uint8Array(32).fill(5)), expiresAt: clock.now + 60_000, option: await answerOption(JSON.stringify(["editor_open", payload])) };
        return state.opened(m);
      }
      default: return null;
    }
  };
  await vault.save({ hostId: "H".repeat(43), deviceId: "0B6A2C1E-4D5F-4A6B-8C7D-9E0F1A2B3C4D", doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32).fill(7)), credentialId: passkeys.credentialId, rpId: "phone.manut.test", pairedAt: 0 });
  const backend: MacBackend = { relay: async () => "on", vault, passkeys, now: () => clock.now, timers: clock, pair: async () => ({ ok: false, why: "bad_link" }), connect: async () => {
    const link = new FakeLink(answer);
    links.push(link);
    return { ok: true, link };
  } };
  const remote = new MacRemote(backend);
  await remote.start();
  await settle();
  return { remote, state, status, passkeys, links, link: () => links.at(-1)! };
}
type Setup = Awaited<ReturnType<typeof setup>>;
const sent = (s: Setup) => s.links.flatMap((link) => link.sent).filter((m) => m.t === "editor_open");
const paired = (view: MacView) => {
  if (view.phase !== "paired") throw new Error(`not paired: ${view.phase}`);
  return view;
};
const grant = (s: Setup, g: Grant) => { s.state.grant = g; s.link().onEvent?.(s.status()); };

describe("the editors a machine names", () => {
  it("reads ids of 107's list only, and a status naming anything else is not read", () => {
    const base = { t: "status", grant: WORK_TERMINAL, requests: [], binding: BINDING, status: { name: "m", atOnce: 1, working: 0, waiting: 0, disk: { level: "ok", free: 1 }, agents: [] } };
    const read = (editors: unknown) => readMachine({ ...base, status: { ...base.status, editors } });
    expect(read(["zed", "vscode"])?.status.editors).toEqual(["vscode", "zed"]);
    expect(readMachine(base)?.status.editors).toBeUndefined();
    for (const editors of [["/usr/bin/code"], ["vscode", "--goto"], "vscode", [{ id: "vscode" }]]) expect(read(editors), JSON.stringify(editors)).toBeNull();
  });

  it("are refusal words of their own", () => {
    expect(noteFor("no_editor", "editor_open")).toBe("no_editor");
    expect(noteFor("no_project", "editor_open")).toBe("no_project");
  });
});

describe("opening in an editor on the machine", () => {
  it("opens a coding chat's lane with the passkey each time, bound to the chat and the editor", async () => {
    const s = await setup();
    try {
      expect(s.remote.editors()).toEqual(["vscode", "zed"]);
      expect(await s.remote.openInEditor({ chat: LANE }, "vscode")).toMatchObject({ t: "done" });
      expect(await s.remote.openInEditor({ chat: LANE }, "vscode")).toMatchObject({ t: "done" });
      expect(sent(s).map(({ id: _id, passkey, ...m }) => [m, passkey !== undefined])).toEqual([
        [{ t: "editor_open", chat: LANE, editor: "vscode" }, false], [{ t: "editor_open", chat: LANE, editor: "vscode" }, true],
        [{ t: "editor_open", chat: LANE, editor: "vscode" }, false], [{ t: "editor_open", chat: LANE, editor: "vscode" }, true],
      ]);
      expect(s.passkeys.signed.map((signed) => signed.purpose)).toEqual(["editor_open", "editor_open"]);
      expect(paired(s.remote.view).operation.note).toBe("done");
    } finally { s.remote.dispose(); }
  });

  it("opens a project the machine listed, by its id", async () => {
    const s = await setup();
    try {
      expect(await s.remote.openInEditor({ project: PROJECT }, "zed")).toMatchObject({ t: "done" });
      expect(sent(s).at(-1)).toMatchObject({ t: "editor_open", project: PROJECT, editor: "zed" });
      expect(Object.keys(sent(s).at(-1)!)).toEqual(["t", "project", "editor", "passkey"]);
    } finally { s.remote.dispose(); }
  });

  it("sends nothing for an editor the machine did not name, a chat that is no coding chat or a project it did not list", async () => {
    const s = await setup();
    try {
      expect(await s.remote.openInEditor({ chat: LANE }, "cursor")).toBeNull();
      expect(await s.remote.openInEditor({ chat: "buddy" }, "vscode")).toBeNull();
      expect(await s.remote.openInEditor({ project: "unlisted" }, "vscode")).toBeNull();
      expect(sent(s)).toEqual([]);
    } finally { s.remote.dispose(); }
  });

  it("offers no editor, and sends nothing, without Terminal or on a machine that does not serve it", async () => {
    const s = await setup();
    try {
      grant(s, WORK);
      expect(s.remote.editors()).toEqual([]);
      expect(await s.remote.openInEditor({ chat: LANE }, "vscode")).toBeNull();
      s.state.requests = s.state.requests.filter((name) => name !== "editor_open");
      grant(s, WORK_TERMINAL);
      expect(s.remote.editors()).toEqual([]);
      expect(await s.remote.openInEditor({ chat: LANE }, "vscode")).toBeNull();
      expect(sent(s)).toEqual([]);
    } finally { s.remote.dispose(); }
  });

  it("says why the machine refused, in its own words", async () => {
    const s = await setup();
    try {
      for (const reason of ["no_editor", "no_lane", "no_project", "level", "not_taken"]) {
        s.state.opened = () => ({ t: "refused", reason });
        await s.remote.openInEditor({ chat: LANE }, "vscode");
        expect(paired(s.remote.view).operation.note, reason).toBe(noteFor(reason, "editor_open"));
      }
    } finally { s.remote.dispose(); }
  });
});
