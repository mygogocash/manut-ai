// Item 361: what the store does so a draft stays with its workspace (app/draftScope.ts). It tells the draft store which workspace every page
// shows, it lets go of words no box took when another is shown, and a thread whose removal fails after a switch keeps what it held in the
// draft of its own workspace, as it did in the box before.
import { afterEach, describe, expect, it } from "vitest";
import { clearDrafts, getDraft, setDraft } from "../app/drafts";
import { draftShop } from "../app/draftScope";
import { threadKey } from "../threads/types";
import { createStore, type BridgeLike } from "./store";

const T0 = 1_800_000_000_000;

/** A runtime that holds a thread's removal until the test refuses it, and answers nothing else. */
function removing() {
  let refuse: (e: unknown) => void = () => undefined;
  const bridge: BridgeLike = {
    connect: async () => undefined,
    onAny: () => () => {},
    onStatus: () => () => {},
    request: (async (op: string) => {
      if (op === "thread.remove") return new Promise((_, reject) => void (refuse = reject));
      return {};
    }) as BridgeLike["request"],
  };
  return { bridge, refuse: (e: unknown) => refuse(e) };
}
const inShop = (store: ReturnType<typeof createStore>, current: string | null) => store.dispatch({ type: "shops", list: [], current, left: [] });

afterEach(clearDrafts);

describe("the store and the workspace a draft belongs to", () => {
  it("tells the draft store which workspace every page shows, each time the list says, and keeps the last when it says none", () => {
    const store = createStore(removing().bridge, { now: () => T0 });
    expect(draftShop()).toBe("");
    inShop(store, "shop-a");
    expect(draftShop()).toBe("shop-a");
    inShop(store, "shop-b");
    expect(draftShop()).toBe("shop-b");
    // a sign-out, a runtime with no list and a list that failed all say none: what was typed stays where it was typed
    inShop(store, null);
    expect(draftShop()).toBe("shop-b");
  });

  it("lets go of words the app was putting in a member's box when another workspace is shown, since no box of this one should take them", () => {
    const store = createStore(removing().bridge, { now: () => T0 });
    store.dispatch({ type: "ui.draft", bot: "buddy", text: "words no box took" });
    expect(store.getState().ui.draft).toMatchObject({ bot: "buddy", text: "words no box took" });
    store.dispatch({ type: "shop.switched" });
    expect(store.getState().ui.draft).toBeNull();
    // one put after the switch is the new workspace's, and is taken as ever
    store.dispatch({ type: "ui.draft", bot: "buddy", text: "for this workspace" });
    expect(store.getState().ui.draft).toMatchObject({ bot: "buddy", text: "for this workspace" });
  });

  // A coding chat belongs to no workspace (draftScope.ts `isCodingKey`): its box is the same one in every workspace, so what waits for it
  // (a rewind's words, a queued message taken back) waits through a switch (CodeRabbit, 10 Dec 2026).
  it("keeps the words that wait for a coding chat's box when another workspace is shown, as that box is the same in every one", () => {
    const store = createStore(removing().bridge, { now: () => T0 });
    store.dispatch({ type: "ui.draft", bot: "agent:s1", text: "rewound words" });
    store.dispatch({ type: "shop.switched" });
    expect(store.getState().ui.draft).toMatchObject({ bot: "agent:s1", text: "rewound words" });
    // the panels that borrow the prefix belong to none either, and a member's words are still let go
    store.dispatch({ type: "ui.draft", bot: "agent:next-step", text: "for the next step" });
    store.dispatch({ type: "shop.switched" });
    expect(store.getState().ui.draft).toMatchObject({ bot: "agent:next-step" });
    store.dispatch({ type: "ui.draft", bot: "buddy", text: "a member's" });
    store.dispatch({ type: "shop.switched" });
    expect(store.getState().ui.draft).toBeNull();
  });
});

describe("a thread that is not removed", () => {
  const key = threadKey("kami", "t1");
  /** A store in `shop-a` with a thread t1 whose turn is busy, a message held in it, and some words typed in its box since. */
  async function busyThread() {
    const { bridge, refuse } = removing();
    const store = createStore(bridge, { now: () => T0 });
    inShop(store, "shop-a");
    // a message already held makes the thread busy, so the next one is held too (state/queue.ts `mustHold`)
    store.dispatch({ type: "local.user", bot: key, id: "local-0", text: "already held", now: T0, held: true });
    await store.actions.threadSend("kami", "t1", "held words");
    setDraft(key, "typed since");
    return { store, refuse };
  }

  it("has what it held, and what was typed after, back in its box, unsent (the workspace is the same)", async () => {
    const { store, refuse } = await busyThread();
    const removal = store.actions.removeThread("kami", "t1");
    refuse(new Error("not removed"));
    await expect(removal).rejects.toThrow("not removed");
    expect(store.getState().ui.draft).toMatchObject({ bot: key, text: "held words\ntyped since" });
    // and they are the thread's draft too, for a box that opens later or a switch that lets go of what no box took (below)
    expect(getDraft(key)).toBe("held words\ntyped since");
  });

  it("loses nothing when the person switches before opening the thread: no box took the words, and they are the draft of the workspace they were held in", async () => {
    const { store, refuse } = await busyThread();
    const removal = store.actions.removeThread("kami", "t1");
    refuse(new Error("not removed"));
    await expect(removal).rejects.toThrow("not removed");
    // the removal failed in the background, and no box is open for the thread to take what is waiting for it
    expect(store.getState().ui.draft).toMatchObject({ bot: key, text: "held words\ntyped since" });
    inShop(store, "shop-b");
    store.dispatch({ type: "shop.switched" });
    // what no box took is let go of for the workspace shown now, and was kept for the one it was held in
    expect(store.getState().ui.draft).toBeNull();
    expect(getDraft(key, "shop-a")).toBe("held words\ntyped since");
    expect(getDraft(key)).toBe("");
    // back in the workspace the thread is in, its box opens with them
    inShop(store, "shop-a");
    expect(getDraft(key)).toBe("held words\ntyped since");
  });

  it("keeps them in the draft of its own workspace when another is shown by the time the removal fails, and hands the box shown nothing", async () => {
    const { store, refuse } = await busyThread();
    const removal = store.actions.removeThread("kami", "t1");
    // the person switched while the removal was asked: the pages are read again for the other workspace
    inShop(store, "shop-b");
    store.dispatch({ type: "shop.switched" });
    refuse(new Error("not removed"));
    await expect(removal).rejects.toThrow("not removed");
    expect(store.getState().ui.draft).toBeNull();
    expect(getDraft(key, "shop-a")).toBe("held words\ntyped since");
    expect(getDraft(key)).toBe("");
  });
});
