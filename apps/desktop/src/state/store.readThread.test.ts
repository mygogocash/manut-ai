// readThread (item 302): History's search reads a whole thread, so a long one is read page by page back to its first message and
// never stops at the newest page `thread.open` gives.
import { expect, it } from "vitest";
import { createStore, type BridgeLike } from "./store";

const msg = (n: number) => ({ id: `m${n}`, role: n % 2 ? "user" : "assistant", text: `message ${n}`, ts: n });

function storeWith(pages: Record<string, { messages: ReturnType<typeof msg>[]; older: string | null }>, open: { messages: ReturnType<typeof msg>[]; older?: string }) {
  const asked: string[] = [];
  const bridge = {
    connect: async () => {},
    onAny: () => () => {},
    onStatus: () => () => {},
    request: (async (op: string, params: { before?: string }) => {
      if (op === "thread.open") return open;
      if (op === "thread.older") {
        asked.push(params.before as string);
        return pages[params.before as string];
      }
      return {};
    }) as BridgeLike["request"],
  } as BridgeLike;
  return { store: createStore(bridge), asked };
}

it("reads every older page, oldest first, so a message on the first page is in the result", async () => {
  const { store, asked } = storeWith(
    { m5: { messages: [msg(3), msg(4)], older: "m3" }, m3: { messages: [msg(1), msg(2)], older: null } },
    { messages: [msg(5), msg(6)], older: "m5" },
  );
  const read = await store.actions.readThread("buddy", "t1");
  expect(read.map((m) => m.id)).toEqual(["m1", "m2", "m3", "m4", "m5", "m6"]);
  expect(asked).toEqual(["m5", "m3"]);
});

it("ends at a cursor that repeats instead of looping", async () => {
  const { store, asked } = storeWith({ m5: { messages: [msg(3)], older: "m5" } }, { messages: [msg(5)], older: "m5" });
  const read = await store.actions.readThread("buddy", "t1");
  expect(read.map((m) => m.id)).toEqual(["m3", "m5"]);
  expect(asked).toEqual(["m5"]);
});

it("asks for no older page when the thread was given whole", async () => {
  const { store, asked } = storeWith({}, { messages: [msg(1), msg(2)] });
  expect((await store.actions.readThread("buddy", "t1")).length).toBe(2);
  expect(asked).toEqual([]);
});
