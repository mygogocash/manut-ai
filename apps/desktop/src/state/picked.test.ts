// What a chat remembers of what its person picked (item 382d): the store asks the runtime for the change, and only one that was taken is
// their pick. What is in force besides is the runtime's answer and nobody's choice, which is why the box's button does not say it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MockRuntime } from "../runtime/mock";
import { MockHost } from "../runtime/mock/host";
import { createStore, type Store } from "./store";

let store: Store;
let rt: MockRuntime;
beforeEach(async () => {
  rt = new MockRuntime(new MockHost());
  store = createStore(rt, { firstRoster: "all", hiddenBots: () => [], resume: () => null });
  await store.actions.init();
  await store.actions.selectBot("ton");
});
afterEach(() => {
  vi.restoreAllMocks();
});
const ton = () => store.getState().chats.ton;

it("keeps which of the two the person picked, one after the other, and nothing before that", async () => {
  expect(ton().model).not.toBe("");
  expect(ton().picked).toBeUndefined();
  await store.actions.setModel({ provider: "anthropic", model: "claude-opus-5-5" }, "ton");
  expect(ton()).toMatchObject({ model: "claude-opus-5-5", picked: { model: true } });
  expect(ton().picked).toEqual({ model: true });
  await store.actions.setModel({ reasoning: "low" }, "ton");
  expect(ton().reasoning).toBe("low");
  expect(ton().picked).toEqual({ model: true, reasoning: true });
});

it("is no pick when the runtime refused it", async () => {
  const before = ton();
  await store.actions.setModel({ reasoning: "as hard as you can" }, "ton");
  expect(ton().reasoning).toBe(before.reasoning);
  expect(ton().picked).toBeUndefined();
});
