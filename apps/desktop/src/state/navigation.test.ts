import { describe, expect, it, vi } from "vitest";
import { createStore, selectAsks, type Action, type BridgeLike } from "./store";
import type { BridgeEvent } from "../lib/protocol";

function fixture() {
  const request = vi.fn(async () => ({}));
  const actions: Action[] = [];
  const store = createStore({ request } as unknown as BridgeLike, { onAction: (a) => actions.push(a) });
  store.actions.openPage("home");
  return { store, request, actions };
}

describe("back and forward in this run (item 167k)", () => {
  it("walks the pages and lanes opened, in order, and stops at either end", () => {
    const { store } = fixture();
    const a = store.actions;
    const first = store.getState();
    a.navigateHistory(-1);
    a.navigateHistory(1);
    expect(store.getState()).toBe(first);
    a.openPage("code");
    a.openSession("lane-a");
    a.openSession("lane-b");
    a.openPage("history");
    for (const [view, session] of [["session", "lane-b"], ["session", "lane-a"], ["code", null], ["home", null]]) {
      a.navigateHistory(-1);
      expect(store.getState().ui.view).toBe(view);
      if (view === "session") expect(store.getState().ui.session).toBe(session);
    }
    const start = store.getState();
    a.navigateHistory(-1);
    expect(store.getState()).toBe(start);
    for (const view of ["code", "session", "session", "history"]) {
      a.navigateHistory(1);
      expect(store.getState().ui.view).toBe(view);
    }
    const end = store.getState();
    a.navigateHistory(1);
    expect(store.getState()).toBe(end);
  });

  it("restores the page Settings covered, so a restored Settings entry closes onto its own page", () => {
    const { store } = fixture();
    const a = store.actions;
    a.openUpdates();
    a.openSettings();
    expect(store.getState().ui.under).toBe("updates");
    a.closeSettings(true);
    a.openPlugins("bot");
    a.openSettings();
    expect(store.getState().ui.under).toBe("plugins");
    // Back to the first Settings entry: the page it covered is the one in the entry, not whatever `under` the state holds now.
    // Settings over plugins, plugins, updates, then the first Settings entry.
    for (let n = 0; n < 3; n++) a.navigateHistory(-1);
    expect(store.getState().ui.view).toBe("settings");
    expect(store.getState().ui.under).toBe("updates");
    a.closeSettings(true);
    expect(store.getState().ui.view).toBe("updates");
  });

  it("drops the forward part on a new visit, and ignores opening the same place again", () => {
    const { store } = fixture();
    const a = store.actions;
    a.openPage("code");
    a.openSession("a");
    a.openSession("a");
    a.openSession("b");
    a.navigateHistory(-1);
    expect(store.getState().ui.session).toBe("a");
    a.openSession("a");
    a.navigateHistory(1);
    expect(store.getState().ui.session).toBe("b");
    a.navigateHistory(-1);
    a.openPage("team");
    const end = store.getState();
    a.navigateHistory(1);
    expect(store.getState()).toBe(end);
    a.navigateHistory(-1);
    expect(store.getState().ui.session).toBe("a");
    a.navigateHistory(-1);
    expect(store.getState().ui.view).toBe("code");
  });

  it("remembers Settings' page and its return place, without restoring an old theme or panel state", () => {
    const { store } = fixture();
    const a = store.actions;
    a.openSession("a");
    a.openSettings("general");
    a.openSettings("providers");
    a.openPage("team");
    store.dispatch({ type: "ui.theme", theme: "dark" });
    a.togglePanel(true);
    a.navigateHistory(-1);
    expect(store.getState().ui).toMatchObject({ view: "settings", settingsPage: "providers", back: "session", session: "a", theme: "dark", panelOpen: true });
    a.navigateHistory(-1);
    expect(store.getState().ui.settingsPage).toBe("general");
    a.closeSettings();
    expect(store.getState().ui).toMatchObject({ view: "session", session: "a" });
  });

  it("restores the member and thread a chat showed, without loading or sending anything", () => {
    const { store, request } = fixture();
    store.dispatch({ type: "ui.thread", bot: "kami", thread: "one" });
    store.dispatch({ type: "ui.thread", bot: "kit", thread: "two" });
    store.actions.openPage("code");
    request.mockClear();
    store.actions.navigateHistory(-1);
    expect(store.getState()).toMatchObject({ selectedBot: "kit", ui: { view: "chat", thread: "two" } });
    store.actions.navigateHistory(-1);
    expect(store.getState()).toMatchObject({ selectedBot: "kami", ui: { view: "chat", thread: "one" } });
    expect(request).not.toHaveBeenCalled();
  });

  it("opens Manut's updates as a place of its own and goes back to where it was opened (item 333a), with nothing asked of the bridge", () => {
    const { store, request } = fixture();
    const chat = store.getState().ui.view;
    store.actions.openUpdates();
    expect(store.getState().ui.view).toBe("updates");
    store.actions.navigateHistory(-1);
    expect(store.getState().ui.view).toBe(chat);
    store.actions.navigateHistory(1);
    expect(store.getState().ui.view).toBe("updates");
    store.actions.closeSettings();
    expect(store.getState().ui.view).toBe(chat);
    expect(request).not.toHaveBeenCalled();
  });

  it("distinguishes two detail destinations on the same page", () => {
    const { store } = fixture();
    const visits: Action[] = [
      { type: "ui.tasks" },
      { type: "ui.plugins", bot: "kami" }, { type: "ui.plugins", bot: "kit" },
      { type: "ui.automations", job: "schedule-one" }, { type: "ui.automations", job: "schedule-two" },
      { type: "ui.activity" },
    ];
    const places = [store.getState()];
    for (const action of visits) {
      store.dispatch(action);
      places.push(store.getState());
    }
    for (const state of places.slice(0, -1).reverse()) {
      store.actions.navigateHistory(-1);
      expect(store.getState().ui).toMatchObject({ view: state.ui.view, pluginsBot: state.ui.pluginsBot, automation: state.ui.automation });
    }
  });

  it("only dispatches a view move: messages, approvals and questions stay identical and no bridge operation runs", () => {
    const { store, request, actions } = fixture();
    store.actions.openSession("asking");
    for (const ev of [
      { event: "approval.request" as const, bot: "agent:asking", request_id: "a", title: "Run?", command: "pnpm add qrcode", choices: ["once", "deny"] },
      { event: "clarify.request" as const, bot: "agent:asking", request_id: "q", question: "Which colour?", choices: ["Red", "Blue"] },
      { event: "message" as const, bot: "agent:asking", id: "m", text: "Waiting for you" },
    ] satisfies BridgeEvent[]) store.dispatch({ type: "event", ev, now: 1 });
    store.actions.openPage("code");
    const chats = store.getState().chats;
    const asks = selectAsks(store.getState());
    expect(asks).toHaveLength(2);
    actions.length = 0;
    request.mockClear();
    store.actions.navigateHistory(-1);
    store.actions.navigateHistory(1);
    expect(actions.map((a) => a.type)).toEqual(["ui.navigate", "ui.navigate"]);
    expect(store.getState().chats).toBe(chats);
    expect(selectAsks(store.getState())).toEqual(asks);
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps no history for a new store, or across a shop switch", () => {
    const { store } = fixture();
    store.actions.openPage("code");
    store.actions.openSession("a");
    const fresh = fixture().store;
    const first = fresh.getState();
    fresh.actions.navigateHistory(-1);
    expect(fresh.getState()).toBe(first);
    store.dispatch({ type: "shop.switched" });
    const switched = store.getState();
    store.actions.navigateHistory(-1);
    expect(store.getState()).toBe(switched);
  });

  it("writes no history to storage while visiting or replaying places", () => {
    const setItem = vi.fn();
    const removeItem = vi.fn();
    vi.stubGlobal("localStorage", { getItem: () => null, setItem, removeItem });
    try {
      const { store } = fixture();
      store.actions.openPage("code");
      store.actions.openSession("lane");
      store.actions.navigateHistory(-1);
      store.actions.navigateHistory(1);
      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
