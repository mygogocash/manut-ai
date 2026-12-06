// Mission Control in the app's store, on the demo runtime: the job view and the activity log are places a page opens and
// goes back from, and the jobs, the log and Pause everyone are asked of the runtime through the store's own actions.
import { describe, expect, it } from "vitest";
import { createStore, type Store } from "./store";
import { MockHost, MockRuntime } from "../runtime/mock";

async function demoStore(): Promise<Store> {
  const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  store.actions.firstRunEnd();
  return store;
}

/** Lets the events a request caused reach the store. */
const settle = () => new Promise((r) => setTimeout(r, 10));

describe("a job as the canvas beside the place shown (item 325)", () => {
  it("opens a job from History beside History, which stays the place shown, and closing it leaves History as it was", async () => {
    const { actions, getState } = await demoStore();
    actions.openPage("history");
    actions.openJob("late-parcels");
    expect(getState().ui).toMatchObject({ view: "history", canvas: { kind: "job", job: "late-parcels" } });
    actions.closeCanvas();
    expect(getState().ui).toMatchObject({ view: "history", canvas: null });
  });

  it("opens a job beside a member's chat, and the draft a job wrote as its own kind", async () => {
    const store = await demoStore();
    await store.actions.selectBot("nam");
    store.actions.openJob("order-status");
    expect(store.getState().ui).toMatchObject({ view: "chat", canvas: { kind: "job", job: "order-status" } });
    expect(store.getState().selectedBot).toBe("nam");
    store.actions.openDraft("teaser-post");
    expect(store.getState().ui.canvas).toEqual({ kind: "draft", job: "teaser-post" });
  });

  it("stands alone right of the chat: opening it closes the side panel, and opening the panel closes it", async () => {
    const store = await demoStore();
    await store.actions.selectBot("nam");
    store.actions.togglePanel(true);
    store.actions.openJob("late-parcels");
    expect(store.getState().ui).toMatchObject({ panelOpen: false, canvas: { job: "late-parcels" } });
    store.actions.togglePanel(true);
    expect(store.getState().ui).toMatchObject({ panelOpen: true, canvas: null });
  });

  it("is not a place: going back after opening one returns to the page before, and does not reopen it", async () => {
    const store = await demoStore();
    store.actions.openPage("home");
    store.actions.openPage("history");
    store.actions.openJob("late-parcels");
    store.actions.navigateHistory(-1);
    expect(store.getState().ui.view).toBe("home");
    store.actions.closeCanvas();
    store.actions.navigateHistory(1);
    expect(store.getState().ui).toMatchObject({ view: "history", canvas: null });
  });

  it("keeps the job an answer is about on the chat's item, so the answer can carry its card, and on no person's row", async () => {
    const store = await demoStore();
    await store.actions.selectBot("pim");
    await settle();
    const items = store.getState().chats.pim.items;
    expect(items.filter((i) => i.kind === "assistant" && i.job).map((i) => i.kind === "assistant" && i.job)).toEqual([{ id: "teaser-post", draft: true }]);
    expect(items.some((i) => i.kind === "user" && "job" in i)).toBe(false);
  });

  it("closes when the shop switches, since its job is the last shop's", () => {
    const store = createStore(new MockRuntime(new MockHost()), { firstRoster: "all", hiddenBots: () => [], resume: () => null });
    store.actions.openJob("late-parcels");
    store.dispatch({ type: "shop.switched" });
    expect(store.getState().ui.canvas).toBeNull();
  });

  it("opens the activity log from History, and a job opened from it opens beside the log", async () => {
    const { actions, getState } = await demoStore();
    actions.openPage("history");
    actions.openActivity();
    expect(getState().ui).toMatchObject({ view: "activity", back: "history" });
    actions.openJob("late-parcels");
    expect(getState().ui).toMatchObject({ view: "activity", canvas: { job: "late-parcels" } });
    actions.closeSettings();
    expect(getState().ui.view).toBe("history");
  });
});

describe("what the store asks of the runtime for Mission Control", () => {
  it("reads the jobs, one job, the activity log and the team's state", async () => {
    const { actions } = await demoStore();
    const { jobs } = await actions.missionJobs();
    expect(jobs.map((j) => j.id)).toContain("late-parcels");
    expect((await actions.missionJob("late-parcels")).title).toBe("Replies about overdue invoices");
    const log = await actions.missionActivity();
    expect(log.events.length).toBeGreaterThan(0);
    expect(log.keptMonths).toBe(12);
    expect(await actions.teamState()).toMatchObject({ paused: false, members: ["nam", "pim", "ton", "kit"] });
  });

  it("refuses with the runtime's own error, so a page can say why", async () => {
    const { actions } = await demoStore();
    await expect(actions.missionJob("no-such-job")).rejects.toMatchObject({ code: "not_found" });
  });

  it("offers no Do it again in Practice, whose demo jobs are told and not run, and refuses one sent anyway as not yet (item 238g)", async () => {
    const { actions } = await demoStore();
    const job = await actions.missionJob("late-parcels");
    expect(job.redo).toBeUndefined();
    expect(job.askTo).toBeUndefined();
    await expect(actions.missionRedo("late-parcels", "Shorter")).rejects.toMatchObject({ code: "not_yet" });
  });

  it("pauses the team and the members' rows say so, then resumes and they do not", async () => {
    const { actions, getState } = await demoStore();
    expect(getState().bots.some((b) => b.paused)).toBe(false);
    expect(await actions.teamPause()).toMatchObject({ paused: true });
    await settle();
    expect(Object.fromEntries(getState().bots.map((b) => [b.name, b.paused ?? false]))).toEqual({ buddy: false, nam: true, pim: true, ton: true, kit: true });
    expect(await actions.teamResume()).toMatchObject({ paused: false });
    await settle();
    expect(getState().bots.some((b) => b.paused)).toBe(false);
  });
});
