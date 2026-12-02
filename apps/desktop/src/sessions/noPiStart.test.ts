// Item 170 (the seventh security read's high finding): item 139 kept pi and OmO "In a terminal", but a terminal the app starts
// is still the app starting an agent that never asks before it runs a command or changes a file. Since item 170 the app starts
// neither anywhere. The shell refuses every start of theirs where every start passes (`launch_with` in src-tauri/src/sessions.rs,
// pinned by its own tests); the page offers them nowhere and asks the shell for none, which is pinned here: no draft is on
// them, no terminal of theirs is made, a row of theirs offers no New terminal here, and a terminal view of theirs, however it
// was mounted, never reaches the host. A person may still type `pi` in a Shell row: that is their own act.
import { beforeEach, describe, expect, it } from "vitest";
import { createSessions } from "./sessions";
import { createTerminals, type TerminalsDeps } from "./terminals";
import { MockHost, type MockCall } from "./host";
import { asksFirst, draftAgent, NO_ASKS, offeredAgents, opensAs, type AgentInfo, type SessionRec } from "./agents";
import { termMenuItems } from "./SessionsSection";
import { createStore, type BridgeLike } from "../state/store";
import type { SessionHost } from "./host";
import type { Term } from "./sessionTypes";
import { t } from "../i18n";

const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const T = 1_800_000_000_000;

beforeEach(() => {
  (globalThis as { localStorage?: unknown }).localStorage = memory();
});

/** The sessions store over the browser stand-in, with pi and OmO installed beside Claude Code; every start the page asks the
 *  host for is recorded. */
function setup() {
  const g: Record<string, unknown> = { __manutMockAgents: ["claude", "codex", "pi", "omo"] };
  const ss = createSessions(new MockHost(g), () => createStore(bridge));
  const starts = () => ((g.__manutSessionCalls as MockCall[] | undefined) ?? []).filter((c) => c.op === "start" || c.op === "chat.start");
  return { ss, starts };
}

const installed = (ids: string[]): AgentInfo[] =>
  ["claude", "codex", "pi", "omo", "grok"].map((id) => ({ id, label: id === "omo" ? "OmO" : id, mode: id === "pi" || id === "omo" ? ("terminal" as const) : ("chat" as const), path: ids.includes(id) ? `/bin/${id}` : null }));

describe("pi and OmO are offered nowhere", () => {
  it("have no way to open, and are left out of every list the menus, drafts and pickers read", () => {
    expect(NO_ASKS).toEqual(["pi", "omo"]);
    for (const id of NO_ASKS) {
      expect(asksFirst(id), id).toBe(false);
      expect(opensAs(id), id).toEqual({ chat: false, terminal: false });
    }
    expect(offeredAgents(installed(["claude", "pi", "omo", "grok"])).map((a) => a.id)).toEqual(["claude", "codex", "grok"]);
  });

  it("are never a draft's agent, even when the last one used, or the only one installed", () => {
    const recent = [
      { agent: "codex", cwd: "/w/a", at: 1 },
      { agent: "pi", cwd: "/w/b", at: 3 },
      { agent: "omo", cwd: "/w/c", at: 2 },
    ];
    expect(draftAgent(recent, installed(["claude", "codex", "pi", "omo"]))).toBe("codex");
    expect(draftAgent([{ agent: "pi", cwd: "/w", at: 1 }], installed(["pi", "grok"]))).toBe("grok");
    expect(NO_ASKS).not.toContain(draftAgent([{ agent: "omo", cwd: "/w", at: 1 }], installed(["pi", "omo"])));
    expect(draftAgent([{ agent: "pi", cwd: "/w", at: 1 }], null)).toBe("claude");
  });

  it("a row of theirs offers no New terminal here; any other row does", () => {
    for (const agent of NO_ASKS) expect(termMenuItems({ cwd: "/w", linkId: "x", agent }), agent).not.toContain("here");
    for (const agent of ["claude", "shell", "grok"]) expect(termMenuItems({ cwd: "/w", linkId: "x", agent }), agent).toContain("here");
  });
});

describe("the sessions store asks the host for no start of theirs", () => {
  it("still opens a Shell row and sends the person's own pi command unchanged", async () => {
    const g: Record<string, unknown> = {};
    const host = new MockHost(g);
    const ss = createSessions(host, () => createStore(bridge));
    expect(ss.startTerminal("shell", "/w/web-app")).not.toBeNull();
    // Only the browser stand-in receives this typing; no real shell or agent is run.
    const id = await host.start("shell", "/w/web-app", 80, 24, () => {}, () => {});
    try {
      await host.write(id, "pi\r");
      const calls = g.__manutSessionCalls as MockCall[];
      expect(calls.filter((c) => c.op === "start").map((c) => c.agent)).toEqual(["shell"]);
      expect(calls.filter((c) => c.op === "write")).toEqual([{ op: "write", id, data: "pi\r" }]);
    } finally {
      await host.close(id);
    }
  });

  it("makes no terminal of theirs, whoever asks (the + menu, New terminal here, Settings › Accounts)", async () => {
    const { ss, starts } = setup();
    await ss.loadAgents();
    for (const agent of NO_ASKS) {
      expect(ss.startTerminal(agent, "/w/web-app"), agent).toBeNull();
      expect(ss.startTerminal(agent, "/w/web-app", undefined, "play"), agent).toBeNull();
    }
    expect(ss.getState().list).toEqual([]);
    await wait(20);
    expect(starts()).toEqual([]);
  });

  it("puts a draft on the usual agent when one is asked for on them, and never moves a draft or a continued chat onto them", async () => {
    const { ss, starts } = setup();
    ss.restore([{ id: "s2", agent: "claude", cwd: "/w/api", startedAt: T, view: "chat", running: false, exitCode: 0 }]);
    await ss.loadAgents();
    const id = ss.draft("pi");
    expect(ss.getState().list.find((r) => r.id === id)?.agent).toBe("claude");
    ss.draft("omo");
    ss.setDraft(id, { agent: "pi", cwd: "/w/web-app" });
    expect(ss.getState().list.filter((r) => r.status === "draft").map((r) => [r.agent, r.cwd])).toEqual([["claude", "/w/web-app"]]);
    for (const agent of NO_ASKS) expect(ss.continueWith("s2", { agent }), agent).toBeNull();
    expect(ss.continueWith("s2", { agent: "codex" })).not.toBeNull();
    await wait(20);
    expect(starts()).toEqual([]);
  });

  it("brings back a saved pi terminal ended, with New session here on the usual agent and no Restart or Resume that starts it", async () => {
    const { ss, starts } = setup();
    ss.restore([
      { id: "s4", agent: "pi", cwd: "/w/web-app", startedAt: T, view: "terminal", running: true, title: "Release notes" },
      { id: "s5", agent: "omo", cwd: "/w/api", startedAt: T, view: "terminal", running: false, exitCode: 0, agentSession: "01a1c85a-703a-72fe-ae88-c1f9ffb5c249" },
      { id: "s6", agent: "pi", cwd: "/w/api", startedAt: T, view: "chat", running: false, draft: true },
    ]);
    await ss.loadAgents();
    await wait(20);
    const by = (id: string) => ss.getState().list.find((r) => r.id === id);
    expect(by("s4")).toMatchObject({ agent: "pi", view: "terminal", status: "exited", title: "Release notes" });
    expect(by("s5")).toMatchObject({ agent: "omo", view: "terminal", status: "exited" });
    for (const id of ["s4", "s5"]) expect(by(id)?.paused, id).toBeUndefined();
    // a draft never started on pi is a draft again, on the usual agent
    expect(by("s6")).toMatchObject({ agent: "claude", status: "draft" });
    await ss.restart("s4");
    await ss.resume("s4");
    await ss.restart("s5");
    expect(by("s4")?.status).toBe("exited");
    expect(by("s5")?.status).toBe("exited");
    const here = ss.draftHere("s4");
    expect(ss.getState().list.find((r) => r.id === here)).toMatchObject({ agent: "claude", cwd: "/w/web-app", status: "draft" });
    await wait(20);
    expect(starts()).toEqual([]);
  });
});

describe("a terminal view of theirs never reaches the host", () => {
  /** The terminals over a stand-in host that records each program it is asked to start, with `rec` as the only session and
   *  a terminal that keeps what is written to it. */
  function terminals(rec: SessionRec) {
    const started: string[] = [];
    const patches: Partial<SessionRec>[] = [];
    const written: string[] = [];
    let current = rec;
    const host = {
      start: async (agent: string) => {
        started.push(agent);
        return 7;
      },
      ack: () => {},
      resize: async () => {},
      close: async () => {},
      historyRead: async () => null,
      historyWrite: async () => {},
    } as unknown as SessionHost;
    const deps: TerminalsDeps = {
      host,
      rec: (id) => (id === current.id ? current : undefined),
      patchRec: (_id, p) => {
        patches.push(p);
        current = { ...current, ...p };
      },
      agents: () => installed(["claude", "pi", "omo", "grok"]),
      accountOf: () => undefined,
      nameOf: () => "",
      flag: () => false,
      seen: () => {},
      notifyState: () => null,
      tellEnd: () => {},
      setSessionFg: () => {},
      ready: async () => undefined,
      close: () => {},
      graceFinish: () => {},
      terms: new Map(),
      // its history is kept already, so a start that got past the check would go straight on to the host
      histOf: new Map([[rec.id, { touch: () => {}, stop: () => {}, flush: () => {} }]]),
      termAgain: new Set(),
      histBack: new Set(),
    };
    const term = { cols: 80, rows: 24, write: (d: string | Uint8Array, done?: () => void) => (written.push(String(d)), done?.()) };
    const t = { term, raw: term, el: new EventTarget(), run: 0, closed: false, hostId: null, settle: null, told: null } as unknown as Term;
    const x = createTerminals(deps);
    deps.terms.set(rec.id, t);
    return { start: () => x.startTerm(rec.id, t), started, patches, written, t };
  }

  it("ends with the reason and asks the host for nothing, while another agent's terminal is started", async () => {
    for (const [agent, label] of [
      ["pi", "pi"],
      ["omo", "OmO"],
    ] as const) {
      const v = terminals({ id: "s9", agent, cwd: "/w/web-app", startedAt: T, status: "starting", view: "terminal" });
      await v.start();
      expect(v.started, agent).toEqual([]);
      expect(v.patches, agent).toEqual([{ status: "exited", exitCode: null, paused: undefined }]);
      expect(v.written.join(""), agent).toContain(t("ss.noAskPath", { agent: label }));
      expect((v.t as unknown as { closed: boolean }).closed, agent).toBe(true);
    }
    const grok = terminals({ id: "s9", agent: "grok", cwd: "/w/web-app", startedAt: T, status: "starting", view: "terminal" });
    await grok.start().catch(() => undefined);
    expect(grok.started).toEqual(["grok"]);
  });

  it("says why in the person's words", () => {
    expect(t("ss.noAskPath", { agent: "pi" })).toBe("pi does not ask before it runs a command or changes a file, so Manut AI does not start it.");
  });
});
