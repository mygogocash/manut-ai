// The Code page and Kit's panel in both views (item 251e, docs/code-editor.md, "The owner's view of Kit's work"), drawn connected, from a
// stand-in store as code/laneBoard.test.tsx makes one: the page's own stores and hooks run, and only what cannot draw in node (a Tauri
// shell, a runtime that reads logins) is a stand-in that says whether the page mounted it. The view changes what is drawn and never what
// may be done or who decides, so a lane that asks is drawn in both, a row opens it with the ask's card unanswered, and a switch of the
// view while an ask waits leaves it waiting.
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang } from "../i18n";
import { createStore, selectAsks, type Action, type BridgeLike, type Store } from "../state/store";
import { getSessions } from "../sessions/sessions";
import { CodePage } from "./CodePage";
import { KitPanel } from "../code/KitPanel";
import { CODE_VISIT_KEY, resetCodeVisit } from "../code/codeVisitState";
import { resetCodeView, setCodeView, type CodeView } from "../code/codeView";
import { setCodeProject } from "../code/codeProject";
import { resetKitProjects } from "../code/project";
import { forgetWorkspaceSizes, setCodeTabIn, CODE_TABS, type CodeTab } from "../code/workspaceSizes";

const fixture = vi.hoisted(() => ({ store: null as unknown as Store, owner: [] as { onOpen: (id: string) => void }[], band: [] as { onOpen: (id: string) => void }[] }));
vi.mock("../state/store", async (original) => {
  const real = await original<typeof import("../state/store")>();
  // `useStore` reads `getStore` inside its own module, so it is replaced as well; until a test makes its store the app's own is read
  return { ...real, getStore: () => fixture.store ?? real.getStore(), useStore: () => (fixture.store ?? real.getStore()).getSnapshot() };
});
// what cannot draw in node, or draws only with a shell: each says that the page mounted it
vi.mock("../machines/MachineRows", () => ({ MachineRows: () => createElement("div", { "data-testid": "remote-machines" }) }));
vi.mock("../simulators/SimulatorsBand", () => ({ SimulatorsBand: () => createElement("div", { "data-testid": "simulators-band" }) }));
// a Mac whose shell can list its phone simulators, so the Developer view offers their tab (item 351)
vi.mock("../simulators/shell", async (original) => ({ ...(await original<typeof import("../simulators/shell")>()), simulatorShell: () => ({}) }));
vi.mock("../sidebar/Usage", () => ({ Usage: () => createElement("div", { "data-testid": "usage-stand-in" }) }));
vi.mock("../usage/OutsideUse", () => ({ OutsideUse: () => createElement("div", { "data-testid": "outside-use-stand-in" }) }));
vi.mock("../terminal/HelperCard", () => ({ HelperCard: () => createElement("div", { "data-testid": "helper-card" }) }));
vi.mock("../running/RunningPanel", () => ({ RunningPanel: (p: { project: string }) => createElement("div", { "data-testid": "running-panel", "data-project": p.project }) }));
vi.mock("../runtime", async (original) => ({ ...(await original<typeof import("../runtime")>()), can: (feature: string) => feature === "accounts" }));
// the two things the panel keeps going for Settings: the pull and the removal of merged lanes' folders
vi.mock("../code/AutoPull", async (original) => ({
  ...(await original<typeof import("../code/AutoPull")>()),
  AutoPull: (p: { root: string; quiet?: boolean }) => createElement("div", { "data-testid": "auto-pull-mount", "data-root": p.root, "data-quiet": String(!!p.quiet) }),
}));
vi.mock("../code/KeptLanes", async (original) => ({
  ...(await original<typeof import("../code/KeptLanes")>()),
  KeptLanes: (p: { root: string; board?: boolean; quiet?: boolean }) => createElement("div", { "data-testid": "kept-lanes", "data-root": p.root, "data-quiet": String(!!p.quiet) }),
}));
// the rows are the real ones, the owner's and the developer's band's; what the panel hands each is kept so a test can press a row as a
// person would
vi.mock("../code/OwnerWork", async (original) => {
  const real = await original<typeof import("../code/OwnerWork")>();
  return {
    ...real,
    OwnerWorkView: (p: Parameters<typeof real.OwnerWorkView>[0]) => {
      fixture.owner.push(p);
      return real.OwnerWorkView(p);
    },
  };
});
vi.mock("../code/Lanes", async (original) => {
  const real = await original<typeof import("../code/Lanes")>();
  return {
    ...real,
    LanesView: (p: Parameters<typeof real.LanesView>[0]) => {
      fixture.band.push(p);
      return real.LanesView(p);
    },
  };
});

const SHOP = "/Users/fon/shop";
let saved: Map<string, string>;
const actions: Action[] = [];
const request = vi.fn(async () => ({}));
let built = false;

/** Whether Code's first visit was gone through on this Mac. */
function visit(done: boolean) {
  if (done) saved.set(CODE_VISIT_KEY, "done");
  else saved.delete(CODE_VISIT_KEY);
  resetCodeVisit();
}

/** The world: a project with two lanes, one of which asks twice (a command to run and a question) and has said so, on a stand-in store
 *  that reaches no bridge. Made once, since the sessions the app keeps are restored once per page load. */
function world() {
  vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v), removeItem: (k: string) => void saved.delete(k) });
  if (built) return;
  built = true;
  fixture.store = createStore({ request } as unknown as BridgeLike, { onAction: (a) => actions.push(a) });
  fixture.store.actions.firstRunEnd();
  getSessions().restore([
    { id: "asking", agent: "claude", cwd: SHOP, title: "Fix the totals", view: "chat", running: false, messages: [] },
    { id: "calm", agent: "claude", cwd: SHOP, title: "Add PromptPay", view: "chat", running: false, messages: [] },
  ] as never);
  fixture.store.dispatch({ type: "event", ev: { event: "approval.request", bot: "agent:asking", request_id: "a", title: "Run?", command: "pnpm add qrcode", choices: ["once", "deny"] }, now: 1 });
  fixture.store.dispatch({ type: "event", ev: { event: "clarify.request", bot: "agent:asking", request_id: "q", question: "Which colour?", choices: ["Red", "Blue"] }, now: 1 });
  fixture.store.dispatch({ type: "event", ev: { event: "message", bot: "agent:asking", id: "m", text: "Waiting for you" }, now: 1 });
  fixture.store.actions.openPage("code");
}

beforeEach(() => {
  saved = new Map();
  resetCodeVisit();
  resetCodeView();
  resetKitProjects();
  setCodeProject(null);
  forgetWorkspaceSizes();
  fixture.owner.length = 0;
  fixture.band.length = 0;
  setLang("en");
  world();
  visit(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  resetCodeView();
  resetCodeVisit();
  resetKitProjects();
});

/** Draws the connected page in `view`, as it is when that view is the person's own choice. */
const page = (view: CodeView) => {
  setCodeView(view);
  return renderToString(createElement(CodePage));
};
/** The developer's page on tab `tab` (item 351), kept for the workspace the stand-in store shows (none), whatever its project. */
const devPage = (tab: CodeTab) => {
  setCodeTabIn({ workspace: "", project: "" }, tab);
  return page("developer");
};
/** Every tab of the developer's page, one after another: what was stacked down the page before item 351. */
const everyTab = () => CODE_TABS.map(devPage).join("\n");
const panel = (view: CodeView) => {
  setCodeView(view);
  return renderToString(createElement(KitPanel));
};
const has = (html: string, ...ids: string[]) => ids.map((id) => html.includes(`data-testid="${id}"`));

/** What the developer's page draws that the owner's does not: New project, the terminal helper's card, the terminals, Tasks, the phone
 *  simulators, the coding plans (with their usage), what keeps running, and the Lanes band with its Board and its machines. */
const DEVELOPER_ONLY = ["np-open", "helper-card", "side-sessions", "session-new", "tasks-bar", "simulators-band", "code-plans", "usage-stand-in", "outside-use-stand-in", "running-panel", "lanes", "lane-new", "remote-machines"];

describe("the Code page in the owner's view", () => {
  it("is Kit's panel alone: the lanes as cards, the box that asks what Kit should build under them, then the dial", () => {
    const html = page("owner");
    expect(html).toContain('<div class="col" data-view="owner">');
    expect(html).toContain('data-testid="kit-panel" data-view="owner"');
    const order = ['data-testid="owner-work"', 'data-testid="next-step"', "What should Kit build?", 'data-testid="kit-dial"', "Going live always asks, at every level."].map((s) => html.indexOf(s));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // both lanes are cards, the one that asks with the mark that says so and the primary button
    expect(has(html, "owner-lane-asking", "owner-lane-calm")).toEqual([true, true]);
    const asking = html.slice(html.indexOf('data-testid="owner-lane-asking"')).split("</li>")[0];
    // the state is the kit's tag, whose words follow its hidden dot; the one button is the kit's primary one, marked as the card's want
    expect(asking.match(/data-testid="owner-lane-state"[^>]*><i aria-hidden="true"><\/i>([^<]*)</)![1]).toBe("Needs you");
    const open = asking.match(/<button[^>]*data-testid="owner-lane-open"[^>]*>[^<]*/)![0];
    expect(open).toMatch(/class="k-btn k-primary"/);
    expect(open).toContain('data-primary="true"');
    expect(open).toMatch(/>Look at it$/);
    expect(html).toContain("Fix the totals");
    expect(html).toContain("Add PromptPay");
    // the box speaks to an owner, and the room has lanes, so it is not the empty room
    expect(html).toContain("Say what to make or change.");
    expect(html).not.toContain("Nothing is being built");
  });

  it("draws none of the developer's page", () => {
    const html = page("owner");
    expect(has(html, ...DEVELOPER_ONLY).filter(Boolean)).toEqual([]);
    expect(html).not.toContain("Terminals");
    expect(html).not.toContain("New project");
  });

  it("is what a Mac with no choice kept draws, since the default is decided from what that Mac keeps", () => {
    // nothing chosen, nothing about Code kept: the first read decides the owner's view
    expect(renderToString(createElement(CodePage))).toContain('<div class="col" data-view="owner">');
  });

  it("keeps the first visit's choices where they are, and draws no more of the page than the rest of the owner's page", () => {
    visit(false);
    const html = page("owner");
    expect(html).toContain('data-testid="code-first-visit"');
    expect(has(html, ...DEVELOPER_ONLY).filter(Boolean)).toEqual([]);
    expect(has(html, "owner-work", "kit-panel")).toEqual([false, false]);
  });
});

describe("the Code page in the developer's view", () => {
  it("is the page as it was, a tab at a time: New project, the helper's card, Kit's panel with its Lanes band, the terminals, Tasks, the simulators and the plans", () => {
    const html = page("developer");
    expect(html).toContain('<div class="col dev-ws-col" data-view="developer">');
    expect(html).toContain('data-testid="kit-panel" data-view="developer"');
    const all = everyTab();
    for (const id of DEVELOPER_ONLY) expect(all, id).toContain(`data-testid="${id}"`);
    expect(html).toContain("Terminals");
    // the owner's rows are not drawn beside the band's, and the box only while the project has nothing in it (its lanes are listed)
    expect(has(html, "owner-work", "owner-empty", "next-step")).toEqual([false, false, false]);
    expect(has(html, "lane-asking", "lane-calm")).toEqual([true, true]);
    expect(html).toContain("Going live always asks, at every level.");
  });

  it("is one workspace (item 351): a tab list with one tab chosen, Tasks at its end, and only the chosen tab's body shown", () => {
    const html = devPage("terminals");
    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*data-testid="dev-tab-([a-z]+)"[^>]*>/g)];
    expect(tabs.map((m) => m[1])).toEqual(["lanes", "terminals", "phones", "plans"]);
    expect(tabs.map((m) => /aria-selected="true"/.test(m[0]))).toEqual([false, true, false, false]);
    // one Tab stop for the list: the chosen tab
    expect(tabs.map((m) => /tabindex="0"/.test(m[0]))).toEqual([false, true, false, false]);
    expect(html).toMatch(/role="tabpanel" aria-labelledby="dev-tab-terminals"/);
    // The Lanes tab's body stays mounted, hidden, behind every other tab: it owns the project's automatic jobs and the review drafts
    // under its rows, which must go on and must not be lost while another tab is in front (CodeRabbit on #830). The rest are drawn
    // only while shown.
    expect(has(html, "side-sessions", "tasks-bar", "kit-panel", "simulators-band", "code-plans")).toEqual([true, true, true, false, false]);
    expect(html).toMatch(/<div class="dev-ws-tabbody" data-tab-body="lanes" hidden="">/);
    expect(html).toMatch(/<div class="dev-ws-tabbody" data-tab-body="terminals">/);
    expect(devPage("lanes")).not.toMatch(/data-tab-body="lanes" hidden/);
    expect(has(devPage("phones"), "simulators-band", "side-sessions", "kit-panel")).toEqual([true, false, true]);
    expect(has(devPage("plans"), "code-plans", "usage-stand-in", "side-sessions", "kit-panel")).toEqual([true, true, false, true]);
    // the page comes back on the tab it was left on, and a damaged choice is the Lanes tab
    forgetWorkspaceSizes();
    expect(has(page("developer"), "code-plans")).toEqual([true]);
    saved.set("manut.code.workspace", "{");
    forgetWorkspaceSizes();
    expect(has(page("developer"), "kit-panel", "code-plans")).toEqual([true, false]);
  });

  it("keeps the first visit's choices on the Lanes tab, with the terminals and Tasks a tab or a press away", () => {
    visit(false);
    const html = page("developer");
    expect(html).toContain('data-testid="code-first-visit"');
    expect(has(html, "tasks-bar", "dev-tab-terminals")).toEqual([true, true]);
    expect(devPage("terminals")).toContain('data-testid="side-sessions"');
    // New project waits for the first visit to end, as it always did
    expect(has(html, "np-open")).toEqual([false]);
  });
});

describe("the switch between the room's two views (item 328)", () => {
  it.each(["owner", "developer"] as const)("sits at the right of the top bar in the %s's view, with the view in it chosen", (view) => {
    const html = page(view);
    const acts = html.slice(html.indexOf('<div class="acts">'));
    expect(html.indexOf('<div class="acts">')).toBeGreaterThan(-1);
    expect(acts).toMatch(/^<div class="acts"><div class="ui-modes k-seg" role="radiogroup" aria-label="View" data-testid="code-view-switch" data-view="/);
    expect(acts).toContain(`data-view="${view}"`);
    const simple = acts.match(/<button[^>]*data-testid="code-view-simple"[^>]*>/)![0];
    const developer = acts.match(/<button[^>]*data-testid="code-view-developer"[^>]*>/)![0];
    expect(simple).toContain(`aria-checked="${view === "owner"}"`);
    expect(developer).toContain(`aria-checked="${view === "developer"}"`);
    // one Tab stop for the pair: the chosen one
    expect(view === "owner" ? simple : developer).toContain('tabindex="0"');
    expect(view === "owner" ? developer : simple).toContain('tabindex="-1"');
  });

  it("stands before New project in the developer's view, which keeps its button", () => {
    const html = page("developer");
    expect(html.indexOf('data-testid="code-view-switch"')).toBeLessThan(html.indexOf('data-testid="np-open"'));
    // and it is the kit's secondary button, which says whether the panel it opens is shown
    const open = html.match(/<button[^>]*data-testid="np-open"[^>]*>/)![0];
    expect(open).toMatch(/class="k-btn"/);
    expect(open).toContain('aria-expanded="false"');
    expect(open).not.toMatch(/class="btn/);
  });

  it("is not drawn while the first visit lasts, since its fourth card asks the same", () => {
    visit(false);
    for (const view of ["owner", "developer"] as const) expect(page(view), view).not.toContain("code-view-switch");
  });
});

describe("the room offline (item 328)", () => {
  it.each(["owner", "developer"] as const)("says so at the top of the column in the %s's view while the window has no connection, and draws the lanes as they are", (view) => {
    vi.stubGlobal("navigator", { onLine: false });
    const html = page(view);
    // the kit's warn banner, first in the column
    expect(html).toMatch(/<div class="col(?: dev-ws-col)?" data-view="[a-z]+"><div class="k-banner" data-tone="warn" data-testid="room-offline"><span class="k-banner-text">You are offline. Kit needs a connection to keep building.<\/span>/);
    // nothing is held back by it: the lanes are drawn, and the one that asks still says so
    expect(html).toContain("Fix the totals");
    expect(html).toContain("Needs you");
  });

  it("is not there while the window is online, nor where nothing says either way", () => {
    vi.stubGlobal("navigator", { onLine: true });
    expect(page("owner")).not.toContain("room-offline");
    vi.unstubAllGlobals();
    world();
    expect(page("owner")).not.toContain("room-offline");
  });
});

describe("Kit's panel, connected", () => {
  it("draws the owner's rows and the dial, and keeps Settings' two background jobs mounted without drawing them", () => {
    const html = panel("owner");
    expect(has(html, "owner-work", "kit-dial", "running-panel", "lanes")).toEqual([true, true, false, false]);
    // the pull and the removal of merged lanes' folders go on for the project, drawing nothing, and each is mounted once
    expect(html.match(/data-testid="auto-pull-mount"[^>]*data-quiet="true"/g)).toHaveLength(1);
    expect(html.match(/data-testid="kept-lanes"[^>]*data-quiet="true"/g)).toHaveLength(1);
    expect(html).toContain(`data-testid="auto-pull-mount" data-root="${SHOP}" data-quiet="true"`);
    expect(html).toContain(`data-testid="kept-lanes" data-root="${SHOP}" data-quiet="true"`);
    expect(html).not.toContain('data-quiet="false"');
  });

  it("draws the developer's band, the kept folders, the pull's line and what keeps running, none of them quiet", () => {
    const html = panel("developer");
    expect(has(html, "lanes", "kit-dial", "running-panel", "owner-work")).toEqual([true, true, true, false]);
    expect(html).toContain(`data-testid="auto-pull-mount" data-root="${SHOP}" data-quiet="false"`);
    expect(html).toContain(`data-testid="kept-lanes" data-root="${SHOP}" data-quiet="false"`);
    expect(html).not.toContain('data-quiet="true"');
  });
});

describe("a lane that asks, in both views", () => {
  afterEach(() => fixture.store.actions.openPage("code"));

  it.each(["owner", "developer"] as const)("is opened from its row in the %s's view, with its two asks still waiting for the person, as laneBoard.test.tsx opens one", (view) => {
    const html = panel(view);
    // the lane that asks says so with its mark, in the rows of either view
    expect(html).toContain("Needs you");
    const before = fixture.store.getState();
    const sessionsBefore = getSessions().getState();
    const asks = selectAsks(before);
    expect(asks).toHaveLength(2);
    request.mockClear();
    actions.length = 0;
    // the function the page gave its rows to open a lane with: the owner's rows, or the band's
    const rows = view === "owner" ? fixture.owner : fixture.band;
    expect(rows).toHaveLength(1);
    rows[0].onOpen("asking");
    const after = fixture.store.getState();
    // the lane is open in the main column, and nothing else changed: no ask was answered, nothing was sent, nothing reached the bridge
    expect(after).toEqual({ ...before, ui: { ...before.ui, view: "session", session: "asking" } });
    expect(after.chats).toBe(before.chats);
    expect(selectAsks(after)).toEqual(asks);
    expect(getSessions().getState()).toBe(sessionsBefore);
    expect(actions).toEqual([{ type: "ui.session", id: "asking" }]);
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps its asks waiting when the person switches between the views, and is a row in each", () => {
    const before = fixture.store.getState();
    const asks = selectAsks(before);
    request.mockClear();
    actions.length = 0;
    for (const view of ["owner", "developer", "owner", "developer"] as const) {
      const html = panel(view);
      expect(html, view).toContain("Fix the totals");
      expect(html, view).toContain("Needs you");
    }
    // drawing, and switching what is drawn, dispatches nothing and touches no record: the same state, the same asks
    expect(fixture.store.getState()).toBe(before);
    expect(selectAsks(fixture.store.getState())).toEqual(asks);
    expect(actions).toEqual([]);
    expect(request).not.toHaveBeenCalled();
  });
});
