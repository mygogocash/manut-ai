import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_SHOWN, type HeldView } from "./coreFeed";
import { createHeldSends, HELD_POLL_MS, HELD_SHOWN, type HeldReader } from "./heldSends";

// Item 221e: the window's list of what it held for main, read from the core.

const view = (id: string, state: HeldView["state"], text?: string): HeldView => ({ command_id: id, state, ...(text === undefined ? {} : { text }) });
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

/** A core whose list the test sets, counting its reads. */
interface FakeCore {
  list: HeldView[];
  reads: number;
  fail: unknown;
  unsent: string[];
  back: HeldView | null;
  reader: HeldReader;
}

function fake(first: HeldView[] = []): FakeCore {
  const core: FakeCore = {
    list: first,
    reads: 0,
    fail: null,
    unsent: [],
    back: null,
    reader: {
      held: async () => {
        core.reads += 1;
        if (core.fail !== null) throw core.fail;
        return core.list;
      },
      unsend: async (id: string) => {
        core.unsent.push(id);
        return core.back;
      },
    },
  };
  return core;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the messages the window held for main", () => {
  it("are read at once, again while one waits or goes, and no more once none does", async () => {
    const core = fake([view("w-1", "held", "hello")]);
    const held = createHeldSends({ reader: core.reader });
    await settle();
    expect(held.getSnapshot().items).toEqual([view("w-1", "held", "hello")]);
    core.list = [view("w-1", "going")];
    await vi.advanceTimersByTimeAsync(HELD_POLL_MS);
    expect(held.getSnapshot().items).toEqual([view("w-1", "going")]);
    // main has it: the core lists it no more, and the window stops reading
    core.list = [];
    await vi.advanceTimersByTimeAsync(HELD_POLL_MS);
    expect(held.getSnapshot().items).toEqual([]);
    const reads = core.reads;
    await vi.advanceTimersByTimeAsync(HELD_POLL_MS * 5);
    expect(core.reads).toBe(reads);
    held.dispose();
  });

  it("keeps a message main could not take, or could not confirm, until it is put back, and reads nothing more for it", async () => {
    const core = fake([view("w-1", "not_sent", "a"), view("w-2", "unconfirmed", "b"), view("w-3", "with_main"), view("w-4", "cancelled")]);
    const held = createHeldSends({ reader: core.reader });
    await settle();
    expect(held.getSnapshot().items.map((m) => m.state)).toEqual(["not_sent", "unconfirmed"]);
    await vi.advanceTimersByTimeAsync(HELD_POLL_MS * 3);
    expect(core.reads).toBe(1);
    held.dispose();
  });

  it("keeps the list it had when a read fails, said as possibly old, and empties it only when the window no longer shows the lane", async () => {
    const core = fake([view("w-1", "held", "hello")]);
    const held = createHeldSends({ reader: core.reader });
    await settle();
    core.fail = new Error("the connection to the app was lost");
    await vi.advanceTimersByTimeAsync(HELD_POLL_MS);
    expect(held.getSnapshot()).toEqual({ items: [view("w-1", "held", "hello")], stale: true });
    core.fail = NOT_SHOWN;
    await vi.advanceTimersByTimeAsync(HELD_POLL_MS);
    expect(held.getSnapshot()).toEqual({ items: [], stale: false });
    held.dispose();
  });

  it("drops an answer that comes after a newer read, or after the window went", async () => {
    let release!: (v: HeldView[]) => void;
    const reader: HeldReader = { held: vi.fn(() => new Promise<HeldView[]>((done) => (release = done))), unsend: async () => null };
    const held = createHeldSends({ reader });
    const late = release;
    // a send was held meanwhile: the newer read answers first, and the older one's late answer changes nothing
    held.refresh();
    release([view("w-2", "held", "new")]);
    await settle();
    late([view("w-1", "held", "old")]);
    await settle();
    expect(held.getSnapshot().items).toEqual([view("w-2", "held", "new")]);
    held.refresh();
    const before = held.getSnapshot();
    held.dispose();
    release([view("w-3", "held", "gone")]);
    await settle();
    expect(held.getSnapshot()).toBe(before);
  });

  it("gives words back only when the core took the message back, once", async () => {
    const core = fake([view("w-1", "held", "hello")]);
    const held = createHeldSends({ reader: core.reader });
    await settle();
    core.back = view("w-1", "cancelled", "hello");
    expect(await held.takeBack("w-1")).toBe("hello");
    // main took it meanwhile: nothing comes back
    core.back = view("w-1", "going");
    expect(await held.takeBack("w-1")).toBeNull();
    core.back = null;
    expect(await held.takeBack("w-9")).toBeNull();
    expect(core.unsent).toEqual(["w-1", "w-1", "w-9"]);
    held.dispose();
    expect(await held.takeBack("w-1")).toBeNull();
    expect(core.unsent).toHaveLength(3);
  });

  it("lists at most its limit, the newest", async () => {
    const many = Array.from({ length: HELD_SHOWN + 1 }, (_, i) => view(`w-${i}`, "not_sent", `m${i}`));
    const held = createHeldSends({ reader: fake(many).reader });
    await settle();
    expect(held.getSnapshot().items).toHaveLength(HELD_SHOWN);
    expect(held.getSnapshot().items[0]!.command_id).toBe("w-1");
    held.dispose();
  });
});
