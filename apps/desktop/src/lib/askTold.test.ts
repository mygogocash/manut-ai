// Asks told in an earlier life of the page (askTold.ts, item 153i): a lane the terminal helper kept comes back after a restart
// with its waiting ask rebuilt under the same request id, and that ask is told once, not once for each life of the page.
import { describe, expect, it } from "vitest";
import { TOLD_MAX, ToldLedger } from "./askTold";

function storage(seed: Record<string, string> = {}) {
  const data: Record<string, string> = { ...seed };
  return { data, getItem: (k: string) => (k in data ? data[k] : null), setItem: (k: string, v: string) => void (data[k] = v) };
}

/** A new life of the page: a new ledger over the same storage, with the switch read as `on`. */
const life = (store: ReturnType<typeof storage>, on: boolean, channel: "note" | "push" = "note") => {
  const ledger = new ToldLedger(channel, { storage: store });
  ledger.start(on);
  return ledger;
};

describe("an ask is told once, whichever life of the page it is in", () => {
  it("is not told again after a restart while the helper is on", () => {
    const store = storage();
    const first = life(store, true);
    expect(first.earlier("req-1")).toBe(false);
    first.keep("req-1");
    const second = life(store, true);
    expect(second.earlier("req-1")).toBe(true);
    expect(second.earlier("req-2")).toBe(false);
  });

  it("keeps and reads nothing while the helper is off, so a restart forgets as it always did", () => {
    const store = storage();
    const off = life(store, false);
    off.keep("req-1");
    expect(store.data).toEqual({});
    // even what an earlier life kept (the switch was on then) is not read while it is off
    life(store, true).keep("req-9");
    expect(life(store, false).earlier("req-9")).toBe(false);
  });

  it("acts as off until the switch has been read", () => {
    const store = storage({ "manut.asks.told.note": JSON.stringify(["req-1"]) });
    const unread = new ToldLedger("note", { storage: store });
    expect(unread.earlier("req-1")).toBe(false);
    unread.keep("req-2");
    expect(JSON.parse(store.data["manut.asks.told.note"])).toEqual(["req-1"]);
  });

  it("takes what an earlier life kept as told, and what this life keeps only in the next", () => {
    const store = storage();
    life(store, true).keep("a");
    const now = life(store, true);
    now.keep("b");
    expect(now.earlier("a")).toBe(true);
    expect(now.earlier("b")).toBe(false);
    expect(life(store, true).earlier("b")).toBe(true);
  });

  it("keeps each channel apart: told on the screen is not told to a phone", () => {
    const store = storage();
    life(store, true, "note").keep("req-1");
    expect(life(store, true, "push").earlier("req-1")).toBe(false);
    expect(life(store, true, "note").earlier("req-1")).toBe(true);
  });

  it("keeps the last TOLD_MAX ids and no more", () => {
    const store = storage();
    const ledger = life(store, true);
    for (let i = 0; i < TOLD_MAX + 5; i++) ledger.keep(`req-${i}`);
    const kept: string[] = JSON.parse(store.data["manut.asks.told.note"]);
    expect(kept).toHaveLength(TOLD_MAX);
    expect(kept[0]).toBe("req-5");
    expect(kept.at(-1)).toBe(`req-${TOLD_MAX + 4}`);
    ledger.keep(`req-${TOLD_MAX + 4}`);
    expect(JSON.parse(store.data["manut.asks.told.note"])).toEqual(kept);
  });

  it("reads only strings from a store that holds anything, and never throws", () => {
    const junk = storage({ "manut.asks.told.note": JSON.stringify(["ok", 7, null, { a: 1 }, "", "x".repeat(300)]) });
    expect(life(junk, true).earlier("ok")).toBe(true);
    expect(life(junk, true).earlier("7")).toBe(false);
    const broken = storage({ "manut.asks.told.note": "{not json" });
    expect(life(broken, true).earlier("ok")).toBe(false);
    const refusing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    const ledger = new ToldLedger("note", { storage: refusing });
    ledger.start(true);
    expect(ledger.earlier("a")).toBe(false);
    expect(() => ledger.keep("a")).not.toThrow();
    const none = new ToldLedger("note", { storage: undefined });
    none.start(true);
    expect(() => none.keep("a")).not.toThrow();
    expect(none.earlier("a")).toBe(false);
  });
});
