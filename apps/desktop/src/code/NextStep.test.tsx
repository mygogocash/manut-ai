// The empty Code page's next step (item 167g): the chips, the suggestions and Send. The views are drawn with react-dom/server from
// props and their presses read from the elements they return, as KitPanel.test.tsx and ChatWay.test.tsx do; Send runs through the
// real sessions store against a fake shell, as lanes.test.ts does, so what is checked is the + menu's own path (`draftChat`, then the
// draft's `start`) and the mode the agent is started in. The box in a browser is e2e/next-step.spec.ts's.
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../i18n";
import { clearDrafts, getDraft } from "../app/drafts";
import { createStore, type BridgeLike } from "../state/store";
import { createSessions } from "../sessions/sessions";
import type { AgentInfo } from "../sessions/agents";
import type { ChatEvent, ChatInput, SessionHost } from "../sessions/host";
import type { LaneMade } from "./laneBranch";
import { resetLanes } from "./laneStore";
import { resetKitProjects } from "./project";
import { resetKitAsks } from "./kitAsks";
import { KitPanelView, offersNextStep } from "./KitPanel";
import { laneRowOf } from "./Lanes";
import { emptyLane } from "./lane";
import { chipsAtStart, fillNext, NEXT_BOX, NEXT_SUGGESTIONS, NextFootView, NextLocationUnavailable, nextAgent, nextAgents, nextLevel, NextStepView, NextToolsView, OWNER_STARTERS, simpleHead, startNextLane, type KeptChips, type NextChips } from "./NextStep";
import { LANE_OPENS, LaneOpensView, laneOpenRows } from "./LaneOpens";
import { defaultKeys } from "../app/keys";

function drawn(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) return node.flatMap(drawn);
  if (!isValidElement(node)) return [];
  const el = node as ReactElement<Record<string, unknown>>;
  if (typeof el.type === "function") return drawn((el.type as (props: unknown) => ReactNode)(el.props));
  return [...(typeof el.type === "string" ? [el] : []), ...drawn(el.props.children as ReactNode)];
}

const DEV = "/w/northlight-portal";
const AGENTS: AgentInfo[] = [
  { id: "claude", label: "Claude Code", mode: "chat", path: "/bin/claude" },
  { id: "codex", label: "Codex", mode: "chat", path: "/bin/codex" },
  { id: "opencode", label: "OpenCode", mode: "chat", path: "/bin/opencode" },
  // pi and OmO cannot ask before a tool runs (item 139): even a shell that called them chats must not get them a lane
  { id: "pi", label: "pi", mode: "chat", path: "/bin/pi" },
  { id: "omo", label: "OmO", mode: "chat", path: "/bin/omo" },
] as AgentInfo[];

const chips = (over: Partial<NextChips> = {}): NextChips => ({
  folder: DEV,
  home: "/w",
  branch: "main",
  remote: false,
  agent: "claude",
  agentWord: "Claude Code",
  level: nextLevel("claude", "asks_every_time"),
  kitLevel: "asks_every_time",
  ...over,
});

beforeEach(() => setLang("en"));
afterEach(() => clearDrafts());

describe("the chips", () => {
  // CodeRabbit on #398: with no scratch folder and no recent one the chip must still open, since its menu is how a folder is chosen
  it("keep the folder chip open when there is no default folder yet", () => {
    const html = renderToString(createElement(NextFootView, { c: chips({ folder: "" }), recent: [], onFolder: vi.fn(), onChoose: vi.fn() }));
    expect(html).toMatch(/<button[^>]*data-testid="next-folder"/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*data-testid="next-folder"/);
  });

  it("show the Code page's project and the branch a lane starts from under the box", () => {
    const html = renderToString(createElement(NextFootView, { c: chips(), recent: [], onFolder: vi.fn(), onChoose: vi.fn() }));
    expect(html).toContain('data-testid="next-folder"');
    expect(html).toMatch(/data-testid="next-folder"[^>]*>.*northlight-portal/);
    expect(html).toMatch(/data-testid="next-branch" data-branch="main"[^>]*>.*From main/);
    expect(html).toContain(t("nextstep.branchTip", { branch: "main" }));
    // Start from the remote on: the tooltip says it starts from the remote's branch when it can
    expect(renderToString(createElement(NextFootView, { c: chips({ remote: true }), recent: [], onFolder: vi.fn(), onChoose: vi.fn() }))).toContain("the remote&#x27;s main");
    // a folder that is not a repository: no branch of its own, and why
    const plain = renderToString(createElement(NextFootView, { c: chips({ branch: "" }), recent: [], onFolder: vi.fn(), onChoose: vi.fn() }));
    expect(plain).toContain("No branch");
    expect(plain).toContain("not a git repository");
    // while the branch is read, no chip says a branch it does not know
    expect(renderToString(createElement(NextFootView, { c: chips({ branch: null }), recent: [], onFolder: vi.fn(), onChoose: vi.fn() }))).not.toContain("next-branch");
  });

  it("show the agent with its approval level in the box's row: the agent's Ask mode, the only one on offer", () => {
    const html = renderToString(createElement(NextToolsView, { c: chips(), agents: [], onAgent: vi.fn(), onKitLevel: vi.fn() }));
    expect(html).toMatch(/data-testid="next-agent" data-chosen="claude"[^>]*>.*Claude Code/);
    expect(html).toMatch(/data-testid="next-approval" data-mode="default"[^>]*>.*Ask/);
    expect(nextLevel("claude", "edits_alone")).toEqual({ mode: "default", word: "Ask" });
    expect(nextLevel("codex", "edits_alone")).toEqual({ mode: "ask", word: "Ask" });
    // an agent with no modes here shows Kit's level for the project, as the chat box does
    expect(nextLevel("opencode", "edits_alone")).toEqual({ mode: null, word: t("kit.level.edits_alone") });
  });

  it("offer only the agents the + menu's Chat with Kit lists, never one that cannot ask, and start on the usual one", () => {
    const offered = nextAgents(AGENTS, []);
    expect(offered.map((a) => a.id)).toEqual(["claude", "codex", "opencode"]);
    expect(nextAgents(null, [])).toEqual([]);
    // the last agent used, when offered; a pick while offered; pi never, even when it was the last one used
    expect(nextAgent(offered, null, [{ agent: "codex", cwd: DEV, at: 1 }], AGENTS)).toBe("codex");
    expect(nextAgent(offered, "opencode", [], AGENTS)).toBe("opencode");
    expect(nextAgent(offered, "pi", [{ agent: "pi", cwd: DEV, at: 1 }], AGENTS)).toBe("claude");
    expect(nextAgent([], null, [], AGENTS)).toBeNull();
  });
});

describe("the box on the Code page", () => {
  it("is offered under the Lanes band while the project has no lane, and never beside a lane", () => {
    const base = { root: DEV, projects: [DEV], project: { level: "asks_every_time", blocked: [], rules: [], folders: [] } as never, keys: [], home: "/w", onProject: vi.fn(), onLevel: vi.fn(), onAllow: vi.fn(), onDropRule: vi.fn(), onDropFolder: vi.fn(), onOpenSession: vi.fn(), next: <i data-testid="the-box" /> };
    expect(renderToString(<KitPanelView {...base} lanes={[]} onNewLane={vi.fn()} />)).toMatch(/data-testid="lanes-band".*data-testid="the-box".*data-testid="kit-dial"/);
    const lane = laneRowOf({ rec: { id: "s1", agent: "claude", cwd: DEV, status: "running", promptTitle: "Fix the totals", lane: { name: "kit/fix-totals", base: "main" } }, agent: "Claude Code", live: {}, lane: emptyLane(), turn: null, asks: [] }, (ms) => `at ${ms}`);
    expect(renderToString(<KitPanelView {...base} lanes={[lane]} onNewLane={vi.fn()} />)).not.toContain("the-box");
  });

  it("is offered only while the project has nothing in it yet, so it never pushes open work out of view", () => {
    expect(offersNextStep([], DEV)).toBe(true);
    // a draft has not started, and another project's session is that project's
    expect(offersNextStep([{ cwd: DEV, status: "draft" }, { cwd: "/w/elsewhere", status: "running" }], DEV)).toBe(true);
    // a terminal or a chat in the project, running or ended, is work on the page: the band's New lane stays the way in
    expect(offersNextStep([{ cwd: DEV, status: "running" }], DEV)).toBe(false);
    expect(offersNextStep([{ cwd: `${DEV}/`, status: "exited" }], DEV)).toBe(false);
  });

  it("asks what Kit should build, and its suggestions fill the box and send nothing", () => {
    const onFill = vi.fn();
    const html = renderToString(<NextStepView box={<textarea data-testid="composer" />} empty onFill={onFill} />);
    expect(html).toContain("What should Kit build?");
    const rows = drawn(NextStepView({ box: null, empty: true, onFill })).filter((e) => String(e.props["data-testid"] ?? "").startsWith("next-s-"));
    expect(rows.map((e) => e.props["data-testid"])).toEqual(NEXT_SUGGESTIONS.map((s) => `next-s-${s.id}`));
    (rows[1].props.onClick as () => void)();
    expect(onFill).toHaveBeenCalledWith(t("nextstep.s.bugAsk"));
    // the press puts the whole message in the box's draft and makes the box again; no session is made and nothing starts
    const s = { draftChat: vi.fn(), start: vi.fn() };
    const remount = vi.fn();
    fillNext(t("nextstep.s.bugAsk"), remount);
    expect(getDraft(NEXT_BOX)).toBe(t("nextstep.s.bugAsk"));
    expect(remount).toHaveBeenCalledOnce();
    expect(s.draftChat).not.toHaveBeenCalled();
    expect(s.start).not.toHaveBeenCalled();
    // once the box holds words the suggestions go, as Paradev's do
    expect(renderToString(<NextStepView box={null} empty={false} onFill={onFill} />)).not.toContain("next-suggestions");
  });
});

describe("the box in the Simple view (item 328)", () => {
  it("is the flow's empty room while nothing is being built, and the box's own question with an owner's line once something is", () => {
    const empty = renderToString(<NextStepView box={null} empty onFill={vi.fn()} head={simpleHead(true)} suggestions={OWNER_STARTERS} suggestLabel="room.starters" />);
    expect(empty).toMatch(/<h2 id="next-h">Nothing is being built<\/h2><p>Ask Kit for an order form, a page for what you offer or a price list.<\/p>/);
    const some = renderToString(<NextStepView box={null} empty onFill={vi.fn()} head={simpleHead(false)} suggestions={OWNER_STARTERS} suggestLabel="room.starters" />);
    expect(some).toMatch(/<h2 id="next-h">What should Kit build\?<\/h2><p>Say what to make or change. Kit works on it on this Mac, and nothing goes live until you approve.<\/p>/);
    // an owner's line says nothing of branches and folders, which the developer's does
    expect(some).not.toMatch(/branch|folder/i);
    expect(t("nextstep.text")).toMatch(/branch/);
  });

  it("draws the empty room's drawing for the empty room alone: with lanes shown the head is a compact heading and a line, with no tile (item 358)", () => {
    const room = (nothing: boolean) => renderToString(<NextStepView box={null} empty onFill={vi.fn()} head={simpleHead(nothing)} suggestions={OWNER_STARTERS} suggestLabel="room.starters" />);
    // nothing is being built: the room's tile, its centred heading and its line
    expect(room(true)).toContain('<div class="empty next-head">');
    expect(room(true)).toMatch(/<span class="ico" aria-hidden="true">/);
    expect(room(true)).not.toContain("next-head-compact");
    // lanes shown: the same question and line, as a compact head the heading names the box by (`aria-labelledby`), and no tile
    const some = room(false);
    expect(some).toContain('<div class="next-head next-head-compact" data-testid="next-head-compact"><h2 id="next-h">What should Kit build?</h2>');
    expect(some).not.toContain('class="empty next-head"');
    expect(some).not.toMatch(/class="ico"/);
    expect(some).toContain('aria-labelledby="next-h"');
    // the developer's box keeps its own head, which is the room's drawing too, since there it is shown only while the project is empty
    const developer = renderToString(<NextStepView box={null} empty onFill={vi.fn()} />);
    expect(developer).toContain('<div class="empty next-head">');
    expect(developer).not.toContain("next-head-compact");
  });

  it("offers the three starters a business asks for first, which fill the box and send nothing", () => {
    const onFill = vi.fn();
    const html = renderToString(<NextStepView box={null} empty onFill={onFill} head={simpleHead(true)} suggestions={OWNER_STARTERS} suggestLabel="room.starters" />);
    expect(html).toContain('aria-label="Starters" data-testid="next-suggestions"');
    expect([...html.matchAll(/data-testid="next-s-(\w+)"[^>]*>.*?<span>([^<]*)<\/span>/g)].map((m) => [m[1], m[2]])).toEqual([
      ["order", "An order form"],
      ["shop", "A page for what you offer"],
      ["prices", "A price list"],
    ]);
    // each is the kit's chip, and a chip that only acts says nothing of being on (no aria-pressed), so a screen reader reads a plain button
    const chips = [...html.matchAll(/<button[^>]*data-testid="next-s-\w+"[^>]*>/g)].map((m) => m[0]);
    expect(chips).toHaveLength(3);
    for (const chip of chips) {
      expect(chip).toMatch(/class="k-chip"/);
      expect(chip).not.toMatch(/aria-pressed/);
    }
    const rows = drawn(NextStepView({ box: null, empty: true, onFill, head: simpleHead(true), suggestions: OWNER_STARTERS, suggestLabel: "room.starters" })).filter((e) => String(e.props["data-testid"] ?? "").startsWith("next-s-"));
    (rows[2].props.onClick as () => void)();
    expect(onFill).toHaveBeenCalledWith(t("room.s.pricesAsk"));
    // as the developer's suggestions do, they go once the box holds words
    expect(renderToString(<NextStepView box={null} empty={false} onFill={onFill} head={simpleHead(true)} suggestions={OWNER_STARTERS} suggestLabel="room.starters" />)).not.toContain("next-suggestions");
  });

  it("offers no starters under cards: they are the empty room's, and a box offered none draws no empty list", () => {
    const html = renderToString(<NextStepView box={<textarea data-testid="composer" />} empty onFill={vi.fn()} head={simpleHead(false)} suggestions={[]} suggestLabel="room.starters" />);
    expect(html).toContain('data-testid="composer"');
    expect(html).not.toContain("next-suggestions");
    expect(html).not.toContain("<ul");
  });

  it("names the folder by its name alone and draws no branch, so no file path and no branch is ever shown", () => {
    const simple = renderToString(createElement(NextFootView, { c: chips(), recent: [], onFolder: vi.fn(), onChoose: vi.fn(), simple: true }));
    expect(simple).toMatch(/data-testid="next-folder"[^>]*>.*northlight-portal/);
    expect(simple).not.toContain(DEV);
    expect(simple).not.toContain("next-branch");
    expect(simple).not.toContain("From main");
    // the developer's keeps both: the path on the chip and the branch beside it
    const dev = renderToString(createElement(NextFootView, { c: chips(), recent: [], onFolder: vi.fn(), onChoose: vi.fn() }));
    expect(dev).toContain(`title="${DEV}"`);
    expect(dev).toContain('data-testid="next-branch"');
  });

  it("tells the folder apart from a recent folder of the same name by the folder each is in, still with no path", () => {
    const recent = [
      { agent: "claude" as const, cwd: "/home/you/code/shop", at: 2 },
      { agent: "claude" as const, cwd: "/home/you/work/shop", at: 1 },
    ];
    const html = renderToString(createElement(NextFootView, { c: chips({ folder: "/home/you/code/shop" }), recent, onFolder: vi.fn(), onChoose: vi.fn(), simple: true }));
    expect(html).toMatch(/data-testid="next-folder"[^>]*>.*shop \(in code\)/);
    expect(html).toContain('aria-label="Folder: shop (in code)"');
    expect(html).not.toContain("/home/you");
    // a folder no other shares its name with is its name alone
    const alone = renderToString(createElement(NextFootView, { c: chips({ folder: "/home/you/code/shop" }), recent: recent.slice(0, 1), onFolder: vi.fn(), onChoose: vi.fn(), simple: true }));
    expect(alone).toContain('aria-label="Folder: shop"');
  });

  it("replaces internal scratch folder names in Simple view with a plain workspace label, machine name and location explanation (UX G06 #1114)", () => {
    const scratch = "/home/you/.manut/scratch";
    const html = renderToString(createElement(NextFootView, { c: chips({ folder: scratch, scratch, machine: "This Mac" }), recent: [], onFolder: vi.fn(), onChoose: vi.fn(), simple: true }));
    expect(html).toContain('data-testid="next-folder"');
    expect(html).toContain(t("sessions.simpleScratch"));
    expect(html.toLowerCase()).not.toContain("scratch");
    expect(html).not.toContain("/home/you");
    expect(html).toContain('data-testid="next-machine"');
    expect(html).toContain("This Mac");
    expect(html).toContain('data-testid="next-location-details"');
    expect(html).toContain(t("sessions.simpleScratchExplain", { machine: "This Mac" }));
  });

  it("shows an unavailable location notice and a Change folder action without launching anything (UX G06 #1114)", () => {
    const onChoose = vi.fn();
    const html = renderToString(createElement(NextFootView, { c: chips({ folder: "/home/you/gone-project", machine: "This Mac", unavailable: true }), recent: [], onFolder: vi.fn(), onChoose, simple: true }));
    expect(html).toContain('data-testid="next-location-unavailable"');
    expect(html).toContain('data-testid="next-change-location"');
    expect(html).toContain(t("sessions.changeLocation"));
    const banner = NextLocationUnavailable({ kind: "gone", machine: "This Mac", onChoose });
    const action = (banner.props as { action: ReactElement<{ onClick: () => void; testId: string }> }).action;
    expect(action.props.testId).toBe("next-change-location");
    action.props.onClick();
    expect(onChoose).toHaveBeenCalledOnce();
  });
});

describe("the chips a box starts with (item 328)", () => {
  const kept: KeptChips = { root: "/home/you/code/northlight-portal", folder: "/home/you/code/storefront", agent: "codex" };

  it("are the ones kept with unsent words, so the words go where the person chose, after the box is drawn under the other view", () => {
    expect(chipsAtStart(kept, "/home/you/code/northlight-portal", true)).toEqual({ folder: "/home/you/code/storefront", agent: "codex" });
  });

  it("keep the agent but not the folder once the page shows another project, whose own folder the box starts from", () => {
    expect(chipsAtStart(kept, "/home/you/code/storefront", true)).toEqual({ folder: null, agent: "codex" });
  });

  it("are none for an empty box: the page's project and the preferred agent, as a new box always has", () => {
    expect(chipsAtStart(kept, "/home/you/code/northlight-portal", false)).toEqual({ folder: null, agent: null });
  });
});

/** The sessions store over a fake shell, as lanes.test.ts makes it: the starts it was asked for, with their mode. */
async function sessions() {
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  resetKitProjects();
  resetKitAsks();
  const starts: { agent: string; cwd: string; mode?: string }[] = [];
  const made: string[] = [];
  const sent: string[] = [];
  const folders: Record<string, string> = { [DEV]: "main" };
  const bridge: BridgeLike = { connect: async () => undefined, onAny: () => () => {}, onStatus: () => () => {}, request: (async () => ({})) as BridgeLike["request"] };
  const host = {
    kind: "mock",
    reset: async () => {},
    agents: async () => AGENTS,
    home: async () => "/w",
    pickFolder: async () => null,
    branch: async (cwd: string) => folders[cwd] ?? "",
    laneWorktree: async (cwd: string, names: string[]) => {
      made.push(cwd);
      const dir = `/w/.manut/lanes/northlight-portal/${names[0].slice(4)}`;
      folders[dir] = names[0];
      return { branch: names[0], base: folders[cwd], dir, worktree: dir, left: 0, from: "", local: "", config: 0, stayed: 0 } satisfies LaneMade;
    },
    chatStart: async (agent: string, cwd: string, _on: (e: ChatEvent) => void, _r?: string, _a?: string, _s?: string, _g?: boolean, mode?: string) => {
      starts.push({ agent, cwd, ...(mode ? { mode } : {}) });
      return starts.length;
    },
    chatInput: async (_id: number, i: ChatInput) => {
      if (i.kind === "send") sent.push(i.text);
    },
    chatClose: async () => {},
    removeFiles: async () => {},
    pruneFiles: async () => {},
    historyPrune: async () => {},
  } as unknown as SessionHost;
  const store = createStore(bridge);
  const ss = createSessions(host, () => store);
  await ss.loadAgents();
  return { ss, store, starts, made, sent };
}

describe("Send", () => {
  beforeEach(() => resetLanes());

  it("starts the lane by the + menu's own Chat with Kit path, in the agent's Ask mode", async () => {
    const x = await sessions();
    // a draft left open with Terminal picked for the agent: the + menu's Chat with Kit reuses it and opens it as the app's chat,
    // so the box does too, which no other way of starting a session would
    const before = x.ss.draft("claude" as never);
    x.ss.setOpen(before, "terminal");
    const id = startNextLane(x.ss, { agent: "claude", folder: DEV, text: "Fix the totals" });
    expect(id).toBe(before);
    expect(x.ss.getState().opens.claude).toBe("chat");
    expect(x.store.getState().ui).toMatchObject({ view: "session", session: id });
    await vi.waitFor(() => expect(x.sent).toEqual(["Fix the totals"]));
    // a lane: its own branch and folder, made from the project the chip named, the agent started there in its Ask mode
    expect(x.made).toEqual([DEV]);
    expect(x.starts).toEqual([{ agent: "claude", cwd: "/w/.manut/lanes/northlight-portal/fix-totals", mode: "default" }]);
    expect(x.ss.getState().list.find((r) => r.id === id)).toMatchObject({ cwd: DEV, mode: "default", lane: { name: "kit/fix-totals", base: "main" } });
  });

  it("names each agent's own Ask mode, and none for an agent with no modes here, whose careful one the shell picks", async () => {
    const x = await sessions();
    const codex = startNextLane(x.ss, { agent: "codex", folder: DEV, text: "Add tests for the cart" });
    await vi.waitFor(() => expect(x.starts).toHaveLength(1));
    expect(x.starts[0]).toMatchObject({ agent: "codex", mode: "ask" });
    expect(x.ss.getState().list.find((r) => r.id === codex)?.status).not.toBe("draft");
    startNextLane(x.ss, { agent: "opencode", folder: DEV, text: "Explain the checkout" });
    await vi.waitFor(() => expect(x.starts).toHaveLength(2));
    expect(x.starts[1].mode).toBeUndefined();
  });

  it("the + menu's Chat with Kit names the Ask mode on its draft, whatever the draft held before", async () => {
    const x = await sessions();
    const id = x.ss.draftChat("claude" as never, DEV);
    expect(x.ss.getState().list.find((r) => r.id === id)?.mode).toBe("default");
    // the menu picks another agent for the same draft: the mode follows the agent
    x.ss.draftChat("codex" as never, DEV);
    expect(x.ss.getState().list.find((r) => r.id === id)).toMatchObject({ agent: "codex", mode: "ask" });
    x.ss.draftChat("opencode" as never, DEV);
    expect(x.ss.getState().list.find((r) => r.id === id)?.mode).toBeUndefined();
  });

  it("never starts an agent that cannot ask, nor an empty message: nothing is made", async () => {
    const s = { draftChat: vi.fn(() => "s1"), start: vi.fn(async () => true) };
    expect(startNextLane(s, { agent: "pi", folder: DEV, text: "Fix the totals" })).toBeNull();
    expect(startNextLane(s, { agent: "omo", folder: DEV, text: "Fix the totals" })).toBeNull();
    expect(startNextLane(s, { agent: "claude", folder: DEV, text: "   " })).toBeNull();
    expect(s.draftChat).not.toHaveBeenCalled();
    expect(s.start).not.toHaveBeenCalled();
    // the box's own words go with the person's account, as the draft's Send does
    expect(startNextLane(s, { agent: "claude", folder: DEV, text: "Fix the totals", account: "as work@…" })).toBe("s1");
    expect(s.draftChat).toHaveBeenCalledWith("claude", DEV);
    expect(s.start).toHaveBeenCalledWith("s1", "Fix the totals", "as work@…");
  });
});

describe("a new lane's draft", () => {
  it("lists what opens in the lane, each with the key the person has for it", () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    const keys = defaultKeys(true);
    const rows = laneOpenRows(keys, true);
    expect(rows.map((r) => r.open.action)).toEqual(LANE_OPENS.map((o) => o.action));
    const html = renderToString(<LaneOpensView rows={rows} onOpen={vi.fn()} />);
    expect(html).toMatch(/data-testid="lane-open-terminal"[^>]*>.*Open a terminal.*<kbd class="kcap">⌃<\/kbd><kbd class="kcap">`<\/kbd>/);
    expect(html).toMatch(/data-testid="lane-open-details"[^>]*>.*Open Details.*<kbd class="kcap">⌘<\/kbd><kbd class="kcap">\.<\/kbd>/);
    expect(html).toMatch(/data-testid="lane-open-key-sheet"[^>]*>.*Show every shortcut.*<kbd class="kcap">⌘<\/kbd><kbd class="kcap">\/<\/kbd>/);
    // an action the person gave no key shows none
    const none = renderToString(<LaneOpensView rows={laneOpenRows({ ...keys, details: [] }, true)} onOpen={vi.fn()} />);
    expect(none).toMatch(/data-testid="lane-open-details"(?:(?!<\/button>).)*Open Details<\/span><\/button>/);
    // a press does what the key does
    const onOpen = vi.fn();
    const buttons = drawn(LaneOpensView({ rows, onOpen }) as ReactNode).filter((e) => e.type === "button");
    (buttons[0].props.onClick as () => void)();
    expect(onOpen).toHaveBeenCalledWith("terminal");
    vi.unstubAllGlobals();
  });
});
