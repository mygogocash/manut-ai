// Which simulators a phone holds, from the shell since item 206j (holds.ts): a reading taken only when it is newer, one
// past its limit or out of shape left as it was, and a wake that arrives between the listen and the first read not missed.
import { describe, expect, it, vi } from "vitest";
import { SHELL_HOLDS_MAX, SimulatorHolds, followShellHolds, readShellHolds } from "./holds";

const PIXEL = "android:Pixel_8_API_35";
const IPHONE = "ios:0A1B2C3D-0000-4000-8000-00000000ABCD";

describe("the shell's holds", () => {
  it("shows a simulator a phone holds, and keeps the newer of two readings that cross", () => {
    const holds = new SimulatorHolds();
    const drawn = vi.fn();
    holds.subscribe(drawn);
    expect(holds.fromShell(2, [PIXEL])).toBe(true);
    expect(holds.has(PIXEL)).toBe(true);
    expect(drawn).toHaveBeenCalledTimes(1);
    // An older reading that arrives late changes nothing.
    expect(holds.fromShell(1, [])).toBe(false);
    expect(holds.has(PIXEL)).toBe(true);
    // The same simulators again draws nothing new.
    expect(holds.fromShell(3, [PIXEL])).toBe(true);
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(holds.fromShell(4, [])).toBe(true);
    expect(holds.has(PIXEL)).toBe(false);
    expect(drawn).toHaveBeenCalledTimes(2);
  });

  it("reads only a whole answer, with at most its limit of simulators", () => {
    const at = Array.from({ length: SHELL_HOLDS_MAX }, (_, n) => `android:Extra_${n}`);
    expect(readShellHolds({ version: 1, simulators: at })).toEqual({ version: 1, simulators: at });
    expect(readShellHolds({ version: 1, simulators: [...at, PIXEL] })).toBeNull();
    for (const bad of [null, [], "x", { version: -1, simulators: [] }, { version: 1.5, simulators: [] }, { version: 1, simulators: ["Pixel 8"] },
      { version: 1, simulators: [5] }, { version: 1 }, { simulators: [IPHONE] }]) expect(readShellHolds(bad), JSON.stringify(bad)).toBeNull();
  });

  it("listens before it reads, reads again at each wake, and keeps what it showed when a read fails", async () => {
    const holds = new SimulatorHolds();
    let wake: () => void = () => undefined;
    const answers: unknown[] = [{ version: 1, simulators: [PIXEL] }, new Error("gone"), { version: 2, simulators: [IPHONE] }];
    const order: string[] = [];
    let readDone: () => void = () => undefined;
    const read = vi.fn(async () => {
      order.push("read");
      const next = answers.shift();
      readDone();
      if (next instanceof Error) throw next;
      return next;
    });
    await followShellHolds({ read, listen: async (w) => { order.push("listen"); wake = w; } }, holds);
    expect(order).toEqual(["listen", "read"]);
    expect(holds.has(PIXEL)).toBe(true);
    const settled = () => new Promise<void>((resolve) => { readDone = () => queueMicrotask(() => queueMicrotask(resolve)); });
    let done = settled();
    wake();
    await done;
    expect(holds.has(PIXEL)).toBe(true);
    done = settled();
    wake();
    await done;
    expect(holds.has(PIXEL)).toBe(false);
    expect(holds.has(IPHONE)).toBe(true);
  });

  it("a view host's hold on this page and the shell's both show", () => {
    const holds = new SimulatorHolds();
    holds.set(`${PIXEL}#1`, true);
    holds.fromShell(1, [IPHONE]);
    expect([holds.has(PIXEL), holds.has(IPHONE)]).toEqual([true, true]);
  });
});
