// A press on Manut while the app starts is not lost (alpha's CI run 48187214814, e2e/allowance-offer.spec.ts). The press came before
// `bots.list` answered, when the lead was unknown, so it opened Home and was dropped. The store now knows "not read yet" from "no team".
import { expect, it } from "vitest";
import { createStore, type BridgeLike } from "./store";

const bot = (name: string, is_default = false) => ({ name, display_name: name, is_default, model: "m", provider: "p", description: "", status: "online", running: false });

function fixture(answer: () => Promise<unknown[]>) {
  let calls = 0;
  const bridge: BridgeLike = {
    connect: async () => {},
    onAny: () => () => {},
    onStatus: () => () => {},
    request: (async (op: string) => {
      if (op === "hello") return { bridge: "mock", version: "test", hermes: { home: "/scratch" } };
      if (op === "bots.list") {
        calls += 1;
        return { bots: await answer() };
      }
      if (op === "chat.open") return { session_id: "s", messages: [], running: false, model: "m", provider: "p", reasoning: "high" };
      if (op === "elsewhere.list") return { sessions: [] };
      if (op === "routines.list") return { routines: [] };
      if (op === "automations.list") return { automations: [] };
      if (op === "thread.list") return { threads: [] };
      if (op === "models.options") return { providers: [], current: { model: "m", provider: "p", reasoning: "high" }, reasoning_levels: [] };
      return {};
    }) as BridgeLike["request"],
  };
  return { store: createStore(bridge), calls: () => calls };
}
const settle = () => new Promise((r) => setTimeout(r, 30));
function gate() {
  let open!: (v: unknown[]) => void;
  let fail!: (e: Error) => void;
  const p = new Promise<unknown[]>((res, rej) => ((open = res), (fail = rej)));
  return { p, open, fail };
}

it("a press before the list waits, and the list arriving opens the lead's chat, not Home", async () => {
  const g = gate();
  const f = fixture(() => g.p);
  const started = f.store.actions.init();
  await settle();
  expect(f.store.getState().botsRead).toBe("pending");
  f.store.actions.openManut();
  g.open([bot("kami"), bot("lead", true)]);
  await started;
  await settle();
  const s = f.store.getState();
  expect(s.botsRead).toBe("read");
  expect(s.ui.view).toBe("chat");
  expect(s.selectedBot).toBe("lead");
});

it("a press, then another place before the list: the press is dropped", async () => {
  const g = gate();
  const f = fixture(() => g.p);
  const started = f.store.actions.init();
  await settle();
  f.store.actions.openManut();
  f.store.actions.openPage("customize");
  g.open([bot("kami", true)]);
  await started;
  await settle();
  expect(f.store.getState().ui.view).toBe("customize");
});

it("the list failing drops the press and is its own state, not no team", async () => {
  const g = gate();
  const f = fixture(() => g.p);
  const started = f.store.actions.init();
  await settle();
  f.store.actions.openManut();
  g.fail(new Error("offline"));
  await started;
  await settle();
  expect(f.store.getState().botsRead).toBe("failed");
  expect(f.store.getState().selectedBot).toBeNull();
});

it("the list arriving empty is no team: the press opens Home", async () => {
  const g = gate();
  const f = fixture(() => g.p);
  const started = f.store.actions.init();
  await settle();
  f.store.actions.openManut();
  g.open([]);
  await started;
  await settle();
  expect(f.store.getState().botsRead).toBe("read");
  expect(f.store.getState().ui.view).toBe("home");
  expect(f.store.getState().selectedBot).toBeNull();
});

it("a press once the list is read opens the lead's chat at once", async () => {
  const f = fixture(async () => [bot("a"), bot("lead", true)]);
  await f.store.actions.init();
  await settle();
  f.store.actions.openPage("customize");
  f.store.actions.openManut();
  await settle();
  expect(f.store.getState().ui.view).toBe("chat");
  expect(f.store.getState().selectedBot).toBe("lead");
});

it("a failed first read, then a press whose retry succeeds, opens the lead: choosing the roster is not going elsewhere", async () => {
  let call = 0;
  const g = gate();
  const f = fixture(() => {
    call += 1;
    return call === 1 ? Promise.reject(new Error("offline")) : g.p;
  });
  await f.store.actions.init();
  expect(f.store.getState().botsRead).toBe("failed");
  expect(f.store.getState().ui.roster).toBeNull();
  f.store.actions.openManut();
  g.open([bot("kami"), bot("lead", true)]);
  await settle();
  expect(f.store.getState().botsRead).toBe("read");
  expect(f.store.getState().ui.view).toBe("chat");
  expect(f.store.getState().selectedBot).toBe("lead");
});

it("a press from Customize that finds no lead at start opens Home", async () => {
  const g = gate();
  const f = fixture(() => g.p);
  const started = f.store.actions.init();
  await settle();
  f.store.actions.openPage("customize");
  f.store.actions.openManut();
  g.open([]);
  await started;
  await settle();
  expect(f.store.getState().botsRead).toBe("read");
  expect(f.store.getState().ui.view).toBe("home");
});
