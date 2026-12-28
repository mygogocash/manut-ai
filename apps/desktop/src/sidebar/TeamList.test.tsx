// @vitest-environment jsdom
// The team in the side menu (TeamList.tsx, item 381a), on a store of its own over Practice's team: what is drawn for each read of the team,
// where a press goes, the words while the connection is gone, and where the focus goes when a row or a note leaves. What each row says is
// teamMenu.test.ts's.
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Connection } from "../app/connection";
import { setLang } from "../i18n";
import type { JobRow } from "../runtime/mission";
import type { Store } from "../state/store";
import type { SideRow } from "./menu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const app = vi.hoisted(() => ({
  store: null as unknown,
  jobs: [] as unknown[],
  jobsRead: "ready" as "loading" | "ready" | "failed",
  trying: false,
  reload: null as unknown as () => void,
  conn: null as unknown,
  cache: null as unknown,
  kind: "mock" as "mock" | "http",
  shell: null as unknown as () => Promise<unknown[]>,
}));
vi.mock("../state/store", async (original) => ({
  ...(await original<typeof import("../state/store")>()),
  getStore: () => app.store as Store,
  useStore: () => {
    const st = app.store as Store;
    return useSyncExternalStore(st.subscribe, st.getSnapshot, st.getSnapshot);
  },
}));
vi.mock("../pages/jobList", async (original) => ({
  ...(await original<typeof import("../pages/jobList")>()),
  useJobList: () => ({ jobs: app.jobs as JobRow[], older: undefined, read: app.jobsRead, trying: app.trying, reload: () => app.reload() }),
}));
vi.mock("../app/connection", async (original) => ({ ...(await original<typeof import("../app/connection")>()), useConnection: () => app.conn as Connection }));
vi.mock("../runtime/link", async (original) => ({ ...(await original<typeof import("../runtime/link")>()), useCacheView: () => app.cache }));
vi.mock("../runtime", async (original) => ({ ...(await original<typeof import("../runtime")>()), runtimeKind: () => app.kind }));
vi.mock("@tauri-apps/api/core", async (original) => ({ ...(await original<typeof import("@tauri-apps/api/core")>()), invoke: () => app.shell() }));

const { createStore, selectAsks } = await import("../state/store");
const { MockHost } = await import("../runtime/mock/host");
const { MockRuntime } = await import("../runtime/mock");
const { clearCharactersCache, draftFromPreset, getActiveCharacterId, getStudioRequest, saveCharacter, setActiveCharacterId, validateCharacter } = await import("../runtime/characters");
const { sharedPause } = await import("../pages/pauseShared");
const { shownMember, showMember } = await import("../pages/memberShown");
const { activeSpecialistOrigin, clearSpecialistOrigin, openSpecialistPath } = await import("../pages/specialistPath");
const { TeamList } = await import("./TeamList");

const OPEN: Connection = { open: true, offline: false, trouble: false, away: false };
const OFFLINE: Connection = { open: false, offline: true, trouble: false, away: "offline" };
// a Saturday afternoon, by this computer's calendar
const NOW = new Date(2026, 11, 26, 14, 30, 0).getTime();
const store = () => app.store as Store;
const ui = () => store().getState().ui;

let runtime: InstanceType<typeof MockRuntime>;
let host: HTMLDivElement;
let root: Root;
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const ids = () => [...host.querySelectorAll<HTMLElement>(".sb-mem")].map((r) => r.dataset.testid);
const label = (id: string) => at(id)?.getAttribute("aria-label");
const lit = () => [...host.querySelectorAll<HTMLElement>('[aria-current="page"]')].map((r) => r.dataset.testid);
const draw = (current: SideRow | null = "new") => act(async () => root.render(<TeamList current={current} lead="buddy" />));
const press = (id: string) => act(async () => at(id)!.click());
const dispatch = (a: Parameters<Store["dispatch"]>[0]) => act(async () => store().dispatch(a));

/** An ask of `bot`, in its main chat or in the conversation `session`. */
const ask = (bot: string, id: string, session?: string) =>
  dispatch({ type: "event", ev: { event: "approval.request", bot, request_id: id, title: "Reply", command: "line.send", how: "Send the reply to Ploy", choices: ["once", "deny"], ...(session ? { session } : {}) }, now: NOW - 60_000 });
/** Two workspaces, `current` shown and read, with the same team in each. */
const workspaces = async (current: string, role: "owner" | "helper" = "owner") => {
  const list = ["a", "b"].map((id) => ({ id, name: `Shop ${id}`, owner: "Fon", role }));
  await dispatch({ type: "shops", list, current, left: [] });
};
/** What a switch to `shop` does to the store, up to the read of its members. */
const switchTo = async (shop: string) => {
  await act(async () => {
    store().dispatch({ type: "shops", list: store().getState().shops.list, current: shop, left: [] });
    store().dispatch({ type: "shop.switched" });
  });
};
const readTeam = (bots = store().getState().bots) => dispatch({ type: "bots", bots });
const character = async (shop: string, name: string) => {
  const saved = await saveCharacter(shop, { ...draftFromPreset("sales_closer"), name });
  if (!saved.ok) throw new Error(saved.reason);
  return saved.character;
};

beforeEach(async () => {
  setLang("en");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  app.jobs = [];
  app.jobsRead = "ready";
  app.trying = false;
  app.reload = () => {};
  app.conn = OPEN;
  app.cache = null;
  app.kind = "mock";
  sharedPause.clear();
  clearCharactersCache();
  localStorage.clear();
  runtime = new MockRuntime(new MockHost());
  const s = createStore(runtime, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  app.store = s;
  await s.actions.init();
  s.actions.openPage("home");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  for (const shop of ["a", "b", null]) showMember(shop, null);
  clearSpecialistOrigin();
  clearCharactersCache();
  sharedPause.clear();
  delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  vi.useRealTimers();
});

describe("the team under its heading", () => {
  it("is Manut, then each member, as a list named My team, each row a face and one sentence", async () => {
    await draw();
    expect(ids()).toEqual(["menu-manut", "menu-member-nam", "menu-member-pim", "menu-member-ton", "menu-member-kit"]);
    const list = host.querySelector("ul")!;
    expect(document.getElementById(list.getAttribute("aria-labelledby")!)?.textContent).toBe("My team");
    for (const id of ids()) {
      expect(at(id!)!.querySelector(".ui-av"), id).not.toBeNull();
      // the narrow menu cuts the line, so the whole sentence is the row's name and its tooltip
      expect(at(id!)!.title, id).toBe(label(id!));
    }
    expect(label("menu-manut")).toMatch(/^Manut, .*Free/);
    // a status that changes is not read out from here
    expect(host.querySelector('[role="status"], [aria-live]')).toBeNull();
  });

  it("shows the words of a member who asks and the amber dot, and never Free for one whose jobs could not be read", async () => {
    await ask("nam", "r1");
    await draw();
    const nam = at("menu-member-nam")!;
    expect(nam.textContent).toContain("Waiting for you: Send the reply to Ploy");
    expect(nam.textContent).toContain("14:29");
    expect(nam.querySelector(".sb-mem-dot")?.className).toBe("sb-mem-dot wait");
    // Status dot sits before the status text inside the second line, matching the U1 team row layout.
    const secondLine = nam.querySelectorAll(".sb-mem-l")[1];
    expect(secondLine?.firstElementChild?.className).toBe("sb-mem-dot wait");
    app.jobsRead = "failed";
    await draw();
    expect(at("menu-member-pim")!.textContent).toContain("Couldn't check");
    expect(host.textContent).not.toContain("Free");
    // what waits is known all the same
    expect(at("menu-member-nam")!.textContent).toContain("Waiting for you");
  });

  it("says that a member is paused and since when, as My team does, once everyone is paused", async () => {
    await workspaces("a");
    await draw();
    expect(at("menu-member-nam")!.textContent).toMatch(/Free/);
    await readTeam(store().getState().bots.map((b) => (b.is_default ? b : { ...b, paused: true, paused_with_everyone: true })));
    await act(async () => sharedPause.set({ paused: true, since: new Date(2026, 11, 26, 10, 30).getTime() / 1000, members: ["nam"], routines: 0, running: [], holds: "team" }, "a"));
    expect(label("menu-member-nam")).toBe("Nam, Customer messages, Paused, 10:30");
    // Manut keeps answering while the team is paused
    expect(label("menu-manut")).toMatch(/Free/);
  });

  it("lights the row of whoever is open, and My team's heading for the page and for someone with no row", async () => {
    for (const [current, id] of [["manut", "menu-manut"], ["member:nam", "menu-member-nam"], ["team", "menu-team"], ["member:gone", "menu-team"]] as const) {
      await draw(current);
      expect(lit(), current).toEqual([id]);
    }
    for (const current of ["new", "needs", "code", "more", null] as const) {
      await draw(current);
      expect(lit(), String(current)).toEqual([]);
    }
  });

  it("draws Manut though the list leaves Manut out", async () => {
    await act(async () => store().actions.listBot("buddy", false));
    await draw();
    expect(ids()[0]).toBe("menu-manut");
    expect(label("menu-manut")).toMatch(/Free/);
  });
});

describe("a press", () => {
  it("on a member opens their page on My team, and for someone who only helps there, the member's chat", async () => {
    await workspaces("a");
    await draw();
    await press("menu-member-nam");
    expect(ui()).toMatchObject({ view: "team", memberOpen: { shop: "a", bot: "nam" } });
    await workspaces("a", "helper");
    await draw();
    await press("menu-member-pim");
    expect(ui()).toMatchObject({ view: "chat", thread: null });
    expect(store().getState().selectedBot).toBe("pim");
  });

  it("on a member drops the way back to a signed reply that opened a member's page before, in this workspace alone", async () => {
    await workspaces("a");
    for (const shopId of ["a", "b"])
      openSpecialistPath({ shopId, sourceChat: "buddy", sourceLabel: "Manut", messageId: "m1", jobId: null, signedMemberId: "nam", signedMemberName: "Nam", scrollTop: 0, draftText: "", returnFocusSelector: null });
    await draw();
    await press("menu-member-pim");
    // Back on Pim's page goes to the team, and not to the message that named Nam (TeamPage.tsx)
    expect(ui()).toMatchObject({ view: "team", memberOpen: { shop: "a", bot: "pim" } });
    expect(activeSpecialistOrigin("a")).toBeNull();
    expect(activeSpecialistOrigin("b")).not.toBeNull();
  });

  it("on a member who waits opens what waits, and with that chat on screen already goes on to their page", async () => {
    await ask("nam", "r1");
    await draw();
    await press("menu-member-nam");
    expect(ui()).toMatchObject({ view: "chat", focusAsk: { bot: "nam", id: selectAsks(store().getState())[0].item.id } });
    expect(store().getState().selectedBot).toBe("nam");
    await press("menu-member-nam");
    expect(ui()).toMatchObject({ view: "team", memberOpen: { bot: "nam" } });
  });

  it("on Manut opens the lead's chat as Manut, on what waits there", async () => {
    await workspaces("a");
    const fah = await character("a", "Fah");
    setActiveCharacterId("a", fah.id);
    await draw();
    await press("menu-manut");
    expect(ui()).toMatchObject({ view: "chat", thread: null, focusAsk: null });
    expect(store().getState().selectedBot).toBe("buddy");
    expect(getActiveCharacterId("a")).toBeNull();
    await ask("buddy", "r1");
    // on the chat already, it is still the way to the ask
    await press("menu-manut");
    expect(ui()).toMatchObject({ view: "chat", thread: null, focusAsk: { bot: "buddy" } });
  });

  it("on Manut goes to a conversation that asks, and from there to the lead's own chat", async () => {
    let thread!: string;
    await act(async () => void (thread = (await store().actions.newThread("buddy"))!));
    store().actions.openPage("home");
    await ask("buddy", "r1", thread);
    await draw();
    await press("menu-manut");
    expect(ui()).toMatchObject({ view: "chat", thread });
    await press("menu-manut");
    expect(ui()).toMatchObject({ view: "chat", thread: null });
    expect(store().getState().selectedBot).toBe("buddy");
  });

  it("on a character opens the lead's chat with Manut talking as them", async () => {
    await workspaces("a");
    const fah = await character("a", "Fah");
    await draw(`character:${fah.id}`);
    expect(lit()).toEqual([`menu-character-${fah.id}`]);
    expect(label(`menu-character-${fah.id}`)).toMatch(/^Fah, Character, /);
    await press(`menu-character-${fah.id}`);
    expect(getActiveCharacterId("a")).toBe(fah.id);
    expect(store().getState().selectedBot).toBe("buddy");
    expect(ui().view).toBe("chat");
  });

  it("on the heading opens My team, and closes the member's page open there", async () => {
    await workspaces("a");
    showMember("a", "nam");
    await draw();
    await press("menu-team");
    expect(ui().view).toBe("team");
    expect(shownMember("a")).toBeNull();
  });

  it("on + adds a member where the owner may choose the team, makes a character where they may not, and is not a helper's", async () => {
    await workspaces("a");
    await draw();
    // Practice's team is fixed
    expect(label("menu-team-add")).toBe("New character");
    await press("menu-team-add");
    expect(ui().view).toBe("team");
    expect(getStudioRequest()).toEqual({ id: null });
    // Connected, before the team was read, and once it was read with members to add
    app.kind = "http";
    await draw();
    expect(label("menu-team-add")).toBe("Add a member");
    await press("menu-team-add");
    expect(ui().addMemberDraft).toMatchObject({ template: null, shop: "a" });
    app.kind = "mock";
    await act(async () => sharedPause.set({ paused: false, since: null, members: ["nam"], routines: 0, running: [], holds: "team", templates: [] }, "a"));
    expect(label("menu-team-add")).toBe("Add a member");
    await workspaces("a", "helper");
    expect(at("menu-team-add")).toBeNull();
  });
});

describe("while the team is read, and when it could not be", () => {
  it("shows Manut alone over quiet bars after a switch, never the other workspace's team", async () => {
    await workspaces("a");
    await character("b", "Fah");
    await draw();
    expect(ids()).toHaveLength(5);
    await switchTo("b");
    expect(ids()).toEqual(["menu-manut"]);
    expect(label("menu-manut")).toBe("Manut, Checking…");
    expect(at("menu-team-loading")?.getAttribute("aria-busy")).toBe("true");
    await readTeam(store().getState().bots.filter((b) => b.name === "buddy" || b.name === "kit"));
    expect(ids().slice(0, 2)).toEqual(["menu-manut", "menu-member-kit"]);
    expect(at("menu-team-loading")).toBeNull();
    expect(ids()[2]).toMatch(/^menu-character-/);
  });

  it("says it could not be read, asks again once, and gives the keyboard to the first row when it was", async () => {
    await workspaces("a");
    await draw();
    await switchTo("b");
    await dispatch({ type: "bots.failed" });
    expect(at("menu-team-failed")!.textContent).toContain("Couldn't load the team");
    expect(label("menu-manut")).toBe("Manut, Couldn't check");
    expect(host.textContent).not.toContain("Free");
    // the runtime's answers to the list, held by the test
    const asked: { ok: () => void; fail: () => void }[] = [];
    const bots = store().getState().bots;
    const real = runtime.request.bind(runtime) as (op: string, params: unknown) => Promise<unknown>;
    vi.spyOn(runtime, "request").mockImplementation(((op: string, params: unknown) =>
      op === "bots.list" ? new Promise<unknown>((ok, no) => asked.push({ ok: () => ok({ bots }), fail: () => no(new Error("no answer")) })) : real(op, params)) as typeof runtime.request);
    const retry = () => at("menu-team-failed-retry")!;
    act(() => retry().focus());
    await press("menu-team-failed-retry");
    expect(retry().textContent).toBe("Checking…");
    await press("menu-team-failed-retry");
    expect(asked).toHaveLength(1);
    // it failed again: the button is still there, still has the keyboard, and takes a press
    await act(async () => asked[0].fail());
    expect(retry().textContent).toBe("Try again");
    expect(document.activeElement).toBe(retry());
    await press("menu-team-failed-retry");
    expect(asked).toHaveLength(2);
    await act(async () => asked[1].ok());
    expect(at("menu-team-failed")).toBeNull();
    expect(document.activeElement).toBe(at("menu-manut"));
  });

  // CodeRabbit on #1308: the rows said Couldn't check, and nothing in the menu asked again.
  it("says when what they are doing could not be checked, asks again once, and gives the keyboard to the first row when it was", async () => {
    const reload = vi.fn();
    app.reload = reload;
    app.jobsRead = "failed";
    await draw();
    expect(ids()).toHaveLength(5);
    expect(at("menu-jobs-failed")!.textContent).toBe("Couldn't check what your team is doingTry again");
    const retry = () => at("menu-jobs-failed-retry")!;
    act(() => retry().focus());
    await press("menu-jobs-failed-retry");
    expect(reload).toHaveBeenCalledTimes(1);
    app.trying = true;
    await draw();
    expect(retry().textContent).toBe("Checking…");
    await press("menu-jobs-failed-retry");
    expect(reload).toHaveBeenCalledTimes(1);
    // it failed again: the button still has the keyboard and takes a press
    app.trying = false;
    await draw();
    expect([retry().textContent, document.activeElement]).toEqual(["Try again", retry()]);
    app.jobsRead = "ready";
    await draw();
    expect(at("menu-jobs-failed")).toBeNull();
    expect(document.activeElement).toBe(at("menu-manut"));
  });

  it("offers no check that could not be made: with no connection, or while the team itself is not read", async () => {
    app.jobsRead = "failed";
    app.conn = OFFLINE;
    await draw();
    expect(at("menu-jobs-failed")).toBeNull();
    app.conn = OPEN;
    await workspaces("a");
    await switchTo("b");
    await draw();
    expect(at("menu-jobs-failed")).toBeNull();
    // one note for one trouble
    await dispatch({ type: "bots.failed" });
    expect(at("menu-team-failed")).not.toBeNull();
    expect(at("menu-jobs-failed")).toBeNull();
  });

  it("does not go on checking when there is no connection to read it over", async () => {
    await workspaces("a");
    await draw();
    await switchTo("b");
    app.conn = OFFLINE;
    await draw();
    expect(at("menu-team-loading")).toBeNull();
    expect(at("menu-team-failed")).not.toBeNull();
  });
});

describe("without a connection", () => {
  it("claims nothing of this moment, and says when it was last known", async () => {
    await dispatch({ type: "event", ev: { event: "turn.start", bot: "nam" }, now: NOW });
    await draw();
    const dot = () => at("menu-member-nam")!.querySelector(".sb-mem-dot")!;
    expect(at("menu-member-nam")!.textContent).toContain("Now");
    expect(dot().className).toBe("sb-mem-dot work moving");
    expect(at("menu-team-asof")).toBeNull();
    vi.setSystemTime(NOW + 5 * 60_000);
    app.conn = OFFLINE;
    await draw();
    expect(at("menu-member-nam")!.textContent).not.toContain("Now");
    expect(dot().className).toBe("sb-mem-dot work");
    // when it was live, not when the connection was found gone
    expect(at("menu-team-asof")!.textContent).toBe("As of 14:30");
    // a kept copy knows its own time
    app.cache = { kind: "showing", at: new Date(2026, 11, 25, 9, 5).getTime() };
    await draw();
    expect(at("menu-team-asof")!.textContent).toBe("As of Dec 25 09:05");
    // and once it is back the rows are of this moment, so there is no time to give
    app.conn = OPEN;
    app.cache = null;
    await draw();
    expect(at("menu-team-asof")).toBeNull();
    expect(at("menu-member-nam")!.textContent).toContain("Now");
  });
});

describe("a big team", () => {
  const grow = () => {
    const bots = store().getState().bots;
    return readTeam([...bots, ...["m1", "m2", "m3", "m4", "m5"].map((name) => ({ ...bots[1], name, display_name: name.toUpperCase(), running: false }))]);
  };
  const listAll = () => act(async () => ["m1", "m2", "m3", "m4", "m5"].forEach((m) => store().actions.listBot(m, true)));

  it("is folded after eight, and Show more draws the rest, giving the keyboard to the first of them only if it had it", async () => {
    await grow();
    await listAll();
    await draw();
    expect(ids()).toHaveLength(8);
    const more = at("menu-team-more")!;
    expect([more.textContent, more.getAttribute("aria-label")]).toEqual(["Show 2 more", "Show 2 more of your team"]);
    more.focus();
    await press("menu-team-more");
    expect(ids()).toHaveLength(10);
    expect(at("menu-team-more")).toBeNull();
    expect(document.activeElement).toBe(host.querySelectorAll(".sb-mem")[8]);
  });

  // CodeRabbit on #1308: who works comes before who is free, so a row can be folded away while the keyboard is on it.
  it("gives the keyboard to Show more when the row that had it is folded away", async () => {
    await grow();
    await listAll();
    await draw();
    const eighth = ids()[7]!;
    act(() => at(eighth)!.focus());
    await dispatch({ type: "event", ev: { event: "turn.start", bot: "m5" }, now: NOW });
    expect(at("menu-member-m5")).not.toBeNull();
    expect(at(eighth)).toBeNull();
    expect(document.activeElement).toBe(at("menu-team-more"));
  });

  it("moves no focus when a row goes that does not have it, or lost it to another place before", async () => {
    await grow();
    await listAll();
    await draw();
    const eighth = ids()[7]!;
    act(() => {
      at(eighth)!.focus();
      at("menu-team")!.focus();
      at("menu-team")!.blur();
    });
    await dispatch({ type: "event", ev: { event: "turn.start", bot: "m5" }, now: NOW });
    expect(at(eighth)).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it("moves no focus for a press that did not have it, and is folded again in another workspace", async () => {
    await workspaces("a");
    await grow();
    await listAll();
    await draw();
    await press("menu-team-more");
    expect(ids()).toHaveLength(10);
    expect(document.activeElement).toBe(document.body);
    await switchTo("b");
    await readTeam();
    expect(ids()).toHaveLength(8);
  });
});

describe("a member who leaves the team", () => {
  it("gives the keyboard their row had to My team's heading (CodeRabbit on #1308)", async () => {
    await draw();
    act(() => at("menu-member-ton")!.focus());
    await readTeam(store().getState().bots.filter((b) => b.name !== "ton"));
    expect(at("menu-member-ton")).toBeNull();
    expect(document.activeElement).toBe(at("menu-team"));
  });
});

describe("the characters this computer keeps", () => {
  const mook = () => {
    const checked = validateCharacter({ ...draftFromPreset("bookkeeper"), name: "Mook" });
    if (!checked.ok) throw new Error(checked.reason);
    return checked.character;
  };

  it("are the workspace's own", async () => {
    await workspaces("a");
    const fah = await character("a", "Fah");
    const other = await character("b", "Mook");
    await draw();
    expect(ids().at(-1)).toBe(`menu-character-${fah.id}`);
    await switchTo("b");
    await readTeam();
    expect(ids().at(-1)).toBe(`menu-character-${other.id}`);
    expect(ids()).not.toContain(`menu-character-${fah.id}`);
  });

  it("are read as the menu shows the workspace, and a read that failed is said, with a way to try it again", async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    app.shell = async () => Promise.reject(new Error("could not read characters"));
    await workspaces("a");
    await draw();
    expect(at("menu-characters-failed")!.textContent).toContain("Couldn't load your characters");
    const kept = mook();
    app.shell = async () => [kept];
    act(() => at("menu-characters-failed-retry")!.focus());
    await press("menu-characters-failed-retry");
    expect(at("menu-characters-failed")).toBeNull();
    expect(ids().at(-1)).toBe(`menu-character-${kept.id}`);
    expect(document.activeElement).toBe(at(`menu-character-${kept.id}`));
  });
});
