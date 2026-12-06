// Reordering the pinned rows (item 258): the rule (`movePinned`), what a drag and Alt+arrows do with it, and that nothing but a
// pinned row can be moved or dropped on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acceptsPinned, announce, draggedPinned, dropPinned, keyMovePinned, PINNED_DRAG, startPinnedDrag } from "./pinnedDrag";
import { getRowMarks, movePinned, parseRowMarks, resetRowMarks, setRowMarks, threadRowKey, type RowMarks } from "./rows";

const A = threadRowKey("buddy", "a");
const B = threadRowKey("buddy", "b");
const C = threadRowKey("buddy", "c");
const D = threadRowKey("buddy", "d");

const pinnedOrder = (m: RowMarks) => Object.keys(m).filter((k) => m[k]?.pinned !== undefined).sort((x, y) => m[x]!.pinned! - m[y]!.pinned!);
const three = (): RowMarks => ({ [A]: { pinned: 100 }, [B]: { pinned: 200 }, [C]: { pinned: 300 } });

/** A drag's data as a browser holds it. */
function transfer(data: Record<string, string> = {}) {
  const store = { ...data };
  return {
    get types() {
      return Object.keys(store);
    },
    setData: (k: string, v: string) => void (store[k] = v),
    getData: (k: string) => store[k] ?? "",
    effectAllowed: "uninitialized",
    dropEffect: "none",
  } as unknown as DataTransfer;
}

beforeEach(() => resetRowMarks());
afterEach(() => {
  vi.unstubAllGlobals();
  resetRowMarks();
});

describe("movePinned", () => {
  it("moves a pinned row to a place among the pinned rows and leaves the others in their order", () => {
    expect(pinnedOrder(movePinned(three(), [A, B, C], C, 0))).toEqual([C, A, B]);
    expect(pinnedOrder(movePinned(three(), [A, B, C], A, 2))).toEqual([B, C, A]);
    expect(pinnedOrder(movePinned(three(), [A, B, C], B, 0))).toEqual([B, A, C]);
  });

  it("deals out the times the rows already had, so no row becomes newer than the newest pin", () => {
    const out = movePinned(three(), [A, B, C], C, 0);
    expect(out[C]).toEqual({ pinned: 100 });
    expect(out[A]).toEqual({ pinned: 200 });
    expect(out[B]).toEqual({ pinned: 300 });
  });

  it("gives rows that were pinned together (one time) distinct times, so the new order holds", () => {
    const tied: RowMarks = { [A]: { pinned: 50 }, [B]: { pinned: 50 }, [C]: { pinned: 50 } };
    const out = movePinned(tied, [A, B, C], C, 0);
    expect(pinnedOrder(out)).toEqual([C, A, B]);
    expect(new Set(Object.values(out).map((m) => m.pinned)).size).toBe(3);
  });

  it("clamps a place past either end and changes nothing for the place the row has", () => {
    expect(pinnedOrder(movePinned(three(), [A, B, C], A, 99))).toEqual([B, C, A]);
    expect(pinnedOrder(movePinned(three(), [A, B, C], C, -4))).toEqual([C, A, B]);
    const m = three();
    expect(movePinned(m, [A, B, C], B, 1)).toBe(m);
  });

  it("never touches a row that is not pinned, one that is not listed, or any mark but the pinned rows' own", () => {
    const m: RowMarks = { ...three(), [D]: { settled: true } };
    // D is listed but not pinned: it is ignored, not moved into the pinned rows
    expect(movePinned(m, [A, D, B, C], D, 0)).toBe(m);
    const out = movePinned(m, [A, D, B, C], C, 0);
    expect(out[D]).toEqual({ settled: true });
    expect(pinnedOrder(out)).toEqual([C, A, B]);
    // a pinned row the list does not name keeps its mark
    const out2 = movePinned(m, [A, B], B, 0);
    expect(out2[C]).toEqual({ pinned: 300 });
  });

  it("survives a restart: the new order is what is saved and read back", () => {
    const disk = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v) });
    setRowMarks(three());
    setRowMarks(movePinned(getRowMarks(), [A, B, C], C, 0));
    expect(pinnedOrder(parseRowMarks(disk.get("manut.sidebar.rows") ?? null))).toEqual([C, A, B]);
  });
});

describe("a drag of a pinned row", () => {
  it("carries its key and may be moved as well as copied", () => {
    const dt = transfer();
    startPinnedDrag({ dataTransfer: dt } as DragEvent, A);
    expect(dt.getData(PINNED_DRAG)).toBe(A);
    expect(dt.effectAllowed).toBe("copyMove");
    expect(draggedPinned(dt)).toBe(A);
    expect(acceptsPinned(dt)).toBe(true);
  });

  it("is dropped on another pinned row and takes its place", () => {
    setRowMarks(three());
    expect(dropPinned(transfer({ [PINNED_DRAG]: C }), [A, B, C], A)).toBe(true);
    expect(pinnedOrder(getRowMarks())).toEqual([C, A, B]);
  });

  it("changes nothing dropped on itself, on a row that is not in the list, or carrying a row that is not", () => {
    setRowMarks(three());
    const was = getRowMarks();
    expect(dropPinned(transfer({ [PINNED_DRAG]: A }), [A, B, C], A)).toBe(false);
    expect(dropPinned(transfer({ [PINNED_DRAG]: A }), [A, B, C], D)).toBe(false);
    expect(dropPinned(transfer({ [PINNED_DRAG]: D }), [A, B, C], B)).toBe(false);
    expect(getRowMarks()).toBe(was);
  });

  it("is not taken from a chat copy, a file or an empty drag", () => {
    setRowMarks(three());
    const was = getRowMarks();
    for (const dt of [transfer({ "application/x-manut-thread": "{}" }), transfer({ Files: "" }), transfer(), null]) {
      expect(acceptsPinned(dt)).toBe(false);
      expect(draggedPinned(dt)).toBeNull();
      expect(dropPinned(dt, [A, B, C], B)).toBe(false);
    }
    expect(getRowMarks()).toBe(was);
  });
});

describe("Alt+Up and Alt+Down on a pinned row", () => {
  const key = (k: string, over: Partial<Parameters<typeof keyMovePinned>[0]> = {}) => ({ key: k, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...over });

  it("move it one place, and stop at the ends", () => {
    setRowMarks(three());
    expect(keyMovePinned(key("ArrowUp"), [A, B, C], C)).toBe(true);
    expect(pinnedOrder(getRowMarks())).toEqual([A, C, B]);
    expect(keyMovePinned(key("ArrowDown"), [A, C, B], A)).toBe(true);
    expect(pinnedOrder(getRowMarks())).toEqual([C, A, B]);
    const was = getRowMarks();
    // already on top: the key is still this move's (so the page does not scroll), and nothing changes
    expect(keyMovePinned(key("ArrowUp"), [C, A, B], C)).toBe(true);
    expect(getRowMarks()).toBe(was);
  });

  it("leave a plain arrow, a modified one and any other key to the list", () => {
    setRowMarks(three());
    const was = getRowMarks();
    for (const k of [key("ArrowUp", { altKey: false }), key("ArrowUp", { metaKey: true }), key("ArrowDown", { shiftKey: true }), key("ArrowDown", { ctrlKey: true }), key("Enter")]) {
      expect(keyMovePinned(k, [A, B, C], B)).toBe(false);
    }
    expect(keyMovePinned(key("ArrowUp"), [A, B, C], D)).toBe(false);
    expect(getRowMarks()).toBe(was);
  });
});

describe("a move says where the row went (item 258)", () => {
  const key = (k: string) => ({ key: k, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false });

  it("with its new place and the group's size, from a key and from a drop, and says nothing for a move past an end", () => {
    setRowMarks(three());
    const moved = vi.fn();
    keyMovePinned(key("ArrowDown"), [A, B, C], A, moved);
    expect(moved).toHaveBeenLastCalledWith(1, 3, A);
    dropPinned(transfer({ [PINNED_DRAG]: C }), [B, A, C], B, moved);
    // the drop names the dragged row (C), not the row it landed on (B)
    expect(moved).toHaveBeenLastCalledWith(0, 3, C);
    moved.mockClear();
    keyMovePinned(key("ArrowUp"), [C, B, A], C, moved);
    keyMovePinned(key("ArrowDown"), [C, B, A], A, moved);
    expect(moved).not.toHaveBeenCalled();
  });

  it("is spoken in one polite status region that is made once and set again for each move", async () => {
    const els: Record<string, unknown>[] = [];
    const body = { appendChild: (el: Record<string, unknown>) => els.push(el) };
    const make = () => {
      const attrs: Record<string, string> = {};
      return { attrs, className: "", textContent: "", setAttribute: (k: string, v: string) => void (attrs[k] = v) };
    };
    const writes: string[] = [];
    const make2 = () => {
      const el = make();
      let text = "";
      Object.defineProperty(el, "textContent", { get: () => text, set: (v: string) => {
          text = v;
          writes.push(v);
        } });
      return el;
    };
    vi.stubGlobal("document", { body, createElement: make2, querySelector: () => els[0] ?? null });
    vi.useFakeTimers();
    announce("Check the books moved to place 2 of 3 among the pinned chats");
    announce("Check the books moved to place 3 of 3 among the pinned chats");
    await vi.advanceTimersByTimeAsync(50);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    expect(els).toHaveLength(1);
    // the first move was cleared, then replaced before its text was said: only the newer text is ever written
    expect(writes).toEqual(["", "", "Check the books moved to place 3 of 3 among the pinned chats"]);
    expect(els[0]).toMatchObject({ className: "vh", textContent: "Check the books moved to place 3 of 3 among the pinned chats", attrs: { role: "status", "aria-live": "polite" } });
  });
});
