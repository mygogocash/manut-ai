// The Artifacts page's list of what the team made (item 237q, made.ts): reading, a failed read that is not an empty list, the next
// page and its failure, the limit the page holds, and a late answer from the workspace shown before.
import { beforeEach, describe, expect, it } from "vitest";
import { setLang } from "../i18n";
import { MADE_HELD_MAX, MADE_PAGE, type MadeItem, type MadeOps } from "../runtime/made";
import { filterMade, latestEvent, MadeLoader, makersOf, type MadeState } from "./made";

type Answer = MadeOps["made.list"]["result"];

const item = (n: number, kind: MadeItem["kind"] = "post"): MadeItem => ({
  id: `i${n}`, kind, title: `Item ${n}`, who: "pim", at: 100_000 - n, status: "draft", body: { format: "text", text: "w" }, chat: null,
});
const answer = (items: MadeItem[], next: string | null = null, shop = "ws-a"): Answer => ({ shop, items, next, missing: [] });

/** A read the test answers by hand, in the order it chooses. */
function deferred() {
  const calls: { after: string | null; resolve: (a: Answer) => void; reject: (e: unknown) => void }[] = [];
  const read = (after: string | null) => new Promise<Answer>((resolve, reject) => calls.push({ after, resolve, reject }));
  return { calls, read };
}

beforeEach(() => setLang("en"));

describe("the list's states", () => {
  it("reads, then lists, and an empty list is ready with no items", async () => {
    const seen: MadeState["kind"][] = [];
    const l = new MadeLoader(async () => answer([]), (s) => seen.push(s.kind));
    await l.reload();
    expect(seen).toEqual(["reading", "ready"]);
    expect(l.state).toMatchObject({ kind: "ready", items: [], next: null });
  });

  it("says the read failed, with its words, and never shows it as an empty list", async () => {
    const l = new MadeLoader(async () => { throw Object.assign(new Error("No connection"), { code: "offline" }); }, () => {});
    await l.reload();
    expect(l.state).toEqual({ kind: "failed", message: "No connection" });
    const quiet = new MadeLoader(async () => { throw new Error(""); }, () => {});
    await quiet.reload();
    expect(quiet.state).toEqual({ kind: "failed", message: "Couldn't load what your team made." });
  });
});

describe("the next page", () => {
  it("adds the next page after the list, once, and a failed one keeps the list as it was", async () => {
    const d = deferred();
    const l = new MadeLoader(d.read, () => {});
    const first = l.reload();
    d.calls[0].resolve(answer([item(1), item(2)], "i2"));
    await first;
    const more = l.more();
    void l.more(); // a second press while the first is on its way asks nothing more
    expect(d.calls).toHaveLength(2);
    expect(d.calls[1].after).toBe("i2");
    d.calls[1].reject(new Error("lost"));
    await more;
    expect(l.state).toMatchObject({ kind: "ready", more: "failed", next: "i2" });
    expect(l.state.kind === "ready" && l.state.items.map((i) => i.id)).toEqual(["i1", "i2"]);
    const again = l.more();
    d.calls[2].resolve(answer([item(2), item(3)]));
    await again;
    expect(l.state.kind === "ready" && l.state.items.map((i) => i.id)).toEqual(["i1", "i2", "i3"]);
    expect(l.state).toMatchObject({ more: "idle", next: null });
  });

  it("starts again from the newest when the next page was cut from another collection, so a changed item is not skipped for good (CodeRabbit on #863)", async () => {
    const d = deferred();
    const l = new MadeLoader(d.read, () => {});
    const first = l.reload();
    d.calls[0].resolve({ ...answer([item(1), item(2)], "i2"), stamp: "3-aaa" });
    await first;
    const more = l.more();
    // an unread item gained a newer draft meanwhile: the page it answers is of a collection with another stamp
    d.calls[1].resolve({ ...answer([item(3)]), stamp: "3-bbb" });
    await more;
    expect(d.calls).toHaveLength(3);
    expect(d.calls[2].after).toBeNull();
    expect(l.state).toMatchObject({ kind: "reading" });
    d.calls[2].resolve({ ...answer([item(9), item(1)], "i1"), stamp: "3-bbb" });
    await Promise.resolve();
    await Promise.resolve();
    expect(l.state.kind === "ready" && l.state.items.map((i) => i.id)).toEqual(["i9", "i1"]);
    // the same stamp goes on as before
    const next = l.more();
    d.calls[3].resolve({ ...answer([item(2)]), stamp: "3-bbb" });
    await next;
    expect(l.state.kind === "ready" && l.state.items.map((i) => i.id)).toEqual(["i9", "i1", "i2"]);
  });

  it("tells the page each time the list starts again, a stamp mismatch included, so a Copy under way is dropped (CodeRabbit on #915)", async () => {
    const d = deferred();
    let restarts = 0;
    const l = new MadeLoader(d.read, () => {}, () => { restarts += 1; });
    const first = l.reload();
    expect(restarts).toBe(1);
    d.calls[0].resolve({ ...answer([item(1), item(2)], "i2"), stamp: "3-aaa" });
    await first;
    const more = l.more();
    d.calls[1].resolve({ ...answer([item(3)]), stamp: "3-bbb" });
    await more;
    expect(restarts).toBe(2);
  });

  it("holds at most MADE_HELD_MAX items, then asks for no more and says so", async () => {
    const pages = Math.ceil((MADE_HELD_MAX + 1) / MADE_PAGE);
    const all = Array.from({ length: pages * MADE_PAGE }, (_, i) => item(i));
    const read = async (after: string | null) => {
      const from = after ? all.findIndex((i) => i.id === after) + 1 : 0;
      const items = all.slice(from, from + MADE_PAGE);
      return answer(items, from + MADE_PAGE < all.length ? items[items.length - 1].id : null);
    };
    const l = new MadeLoader(read, () => {});
    await l.reload();
    for (let i = 0; i < pages + 2; i += 1) await l.more();
    expect(l.state).toMatchObject({ kind: "ready", next: null, capped: true });
    expect(l.state.kind === "ready" && l.state.items).toHaveLength(MADE_HELD_MAX);
  });

  it("is not capped when the workspace has exactly MADE_HELD_MAX items", async () => {
    const all = Array.from({ length: MADE_HELD_MAX }, (_, i) => item(i));
    const read = async (after: string | null) => {
      const from = after ? all.findIndex((i) => i.id === after) + 1 : 0;
      const items = all.slice(from, from + MADE_PAGE);
      return answer(items, from + MADE_PAGE < all.length ? items[items.length - 1].id : null);
    };
    const l = new MadeLoader(read, () => {});
    await l.reload();
    while (l.state.kind === "ready" && l.state.next !== null) await l.more();
    expect(l.state).toMatchObject({ next: null, capped: false });
  });
});

describe("a late answer", () => {
  it("from the workspace shown before is dropped when a reload for the new one answers first", async () => {
    const d = deferred();
    const l = new MadeLoader(d.read, () => {});
    const old = l.reload();
    const fresh = l.reload(); // the workspace switched
    d.calls[1].resolve(answer([item(9)], null, "ws-b"));
    await fresh;
    d.calls[0].resolve(answer([item(1)], null, "ws-a"));
    await old;
    expect(l.state).toMatchObject({ kind: "ready", shop: "ws-b" });
    expect(l.state.kind === "ready" && l.state.items.map((i) => i.id)).toEqual(["i9"]);
  });

  it("of a failed read after the switch does not replace the new list", async () => {
    const d = deferred();
    const l = new MadeLoader(d.read, () => {});
    const old = l.reload();
    const fresh = l.reload();
    d.calls[1].resolve(answer([item(9)], null, "ws-b"));
    await fresh;
    d.calls[0].reject(new Error("late"));
    await old;
    expect(l.state.kind).toBe("ready");
  });

  it("of a next page is dropped once the page went away, and one read for another workspace is not added", async () => {
    const d = deferred();
    const l = new MadeLoader(d.read, () => {});
    const first = l.reload();
    d.calls[0].resolve(answer([item(1)], "i1"));
    await first;
    const more = l.more();
    l.drop();
    d.calls[1].resolve(answer([item(2)]));
    await more;
    expect(l.state.kind === "ready" && l.state.items.map((i) => i.id)).toEqual(["i1"]);

    const l2 = new MadeLoader(d.read, () => {});
    const r2 = l2.reload();
    d.calls[2].resolve(answer([item(1)], "i1"));
    await r2;
    const m2 = l2.more();
    d.calls[3].resolve(answer([item(5)], null, "ws-b"));
    await m2;
    expect(l2.state.kind === "ready" && l2.state.items.map((i) => i.id)).toEqual(["i1"]);
    // and Show more is offered again, not left reading
    expect(l2.state.kind === "ready" && l2.state.more).toBe("idle");
  });
});

describe("the filter chips", () => {
  it("show all, or one kind", () => {
    const items = [item(1, "post"), item(2, "sheet"), item(3, "post")];
    expect(filterMade(items, "all")).toHaveLength(3);
    expect(filterMade(items, "post").map((i) => i.id)).toEqual(["i1", "i3"]);
    expect(filterMade(items, "file")).toEqual([]);
  });

  it("show one person's work, and one kind of it (item 381b)", () => {
    const items = [item(1, "post"), { ...item(2, "sheet"), who: "ton" }, item(3, "sheet"), { ...item(4, "post"), who: "ton" }];
    expect(filterMade(items, "all", "ton").map((i) => i.id)).toEqual(["i2", "i4"]);
    expect(filterMade(items, "sheet", "ton").map((i) => i.id)).toEqual(["i2"]);
    // null is everyone, as it is when no one is named
    expect(filterMade(items, "sheet", null).map((i) => i.id)).toEqual(["i2", "i3"]);
    expect(filterMade(items, "all", "nam")).toEqual([]);
  });
});

describe("who made what is listed (item 381b)", () => {
  const by = (...who: string[]) => who.map((w, n) => ({ ...item(n + 1), who: w }));

  it("names each maker once, in My team's order and not the list's", () => {
    expect(makersOf(by("ton", "pim", "ton", "pim"), ["buddy", "pim", "nam", "ton"], null)).toEqual(["pim", "ton"]);
  });

  it("names someone who is off the team after the ones on it, newest work first, since what they made is still listed", () => {
    expect(makersOf(by("gone", "pim", "left", "gone"), ["pim", "ton"], null)).toEqual(["pim", "gone", "left"]);
  });

  it("offers nobody while one person made all of it, or nothing is made: there is nothing to choose between", () => {
    expect(makersOf(by("pim", "pim"), ["pim", "ton"], null)).toEqual([]);
    expect(makersOf([], ["pim", "ton"], null)).toEqual([]);
  });

  it("keeps the person who is chosen, so the choice stays in view and can be undone once their last item is gone", () => {
    expect(makersOf(by("pim", "pim"), ["pim", "ton"], "ton")).toEqual(["pim", "ton"]);
    expect(makersOf(by("pim", "pim"), ["pim", "ton"], "pim")).toEqual(["pim"]);
    expect(makersOf(by("pim", "ton"), ["pim", "ton"], "gone")).toEqual(["pim", "ton", "gone"]);
  });
});

describe("a change made in the list (item 237q2)", () => {
  it("renames and takes off an item only in the list of the workspace it was changed in", async () => {
    const states: MadeState[] = [];
    const l = new MadeLoader(async () => answer([item(1), item(2)]), (s) => states.push(s));
    await l.reload();
    l.renamed("ws-b", "i1", "Elsewhere");
    l.removed("ws-b", "i2");
    expect(l.state).toMatchObject({ items: [{ id: "i1", title: "Item 1" }, { id: "i2" }] });
    l.renamed("ws-a", "i1", "Lunch");
    l.removed("ws-a", "i2");
    expect(l.state).toMatchObject({ kind: "ready", items: [{ id: "i1", title: "Lunch" }] });
    expect((l.state as Extract<MadeState, { kind: "ready" }>).items).toHaveLength(1);
  });

  it("reads the list again when a deletion empties the loaded page while older items are still to read", async () => {
    const d = deferred();
    const l = new MadeLoader(d.read, () => {});
    const first = l.reload();
    d.calls[0].resolve(answer([item(1)], "i1"));
    await first;
    l.removed("ws-a", "i1");
    expect(d.calls).toHaveLength(2);
    expect(d.calls[1].after).toBeNull();
    d.calls[1].resolve(answer([item(2)]));
    await Promise.resolve();
    await Promise.resolve();
    expect(l.state).toMatchObject({ kind: "ready", items: [{ id: "i2" }], next: null });
  });

  it("does not read again when the emptied list has nothing older", async () => {
    const calls: unknown[] = [];
    const l = new MadeLoader(async (after) => { calls.push(after); return answer([item(1)]); }, () => {});
    await l.reload();
    l.removed("ws-a", "i1");
    expect(calls).toHaveLength(1);
    expect(l.state).toMatchObject({ kind: "ready", items: [], next: null });
  });
});

describe("the live region's latest event", () => {
  const order = ["list", "note", "copied"] as const;
  const none = { list: null, note: null, copied: null };
  it("says the first line in order when nothing has changed since, as on the first render", () => {
    const both = { list: "Next page failed.", note: "Couldn't copy.", copied: null };
    expect(latestEvent(both, both, null, order)).toEqual({ key: "list", text: "Next page failed." });
  });
  it("says a copy outcome that comes after a failed next page, and the failed page again when it comes after the copy", () => {
    const failed = { ...none, list: "Next page failed." };
    const copyFailed = { ...failed, note: "Couldn't copy." };
    const first = latestEvent(none, failed, null, order);
    expect(first.text).toBe("Next page failed.");
    const second = latestEvent(failed, copyFailed, first.key, order);
    expect(second).toEqual({ key: "note", text: "Couldn't copy." });
    const copied = { ...failed, copied: "Copied." };
    expect(latestEvent(copyFailed, copied, second.key, order)).toEqual({ key: "copied", text: "Copied." });
    // the copy's line goes away: the persistent failure was already said, so the region goes quiet and says nothing twice
    const quiet = latestEvent(copied, failed, "copied", order);
    expect(quiet).toEqual({ key: "copied", text: null });
    expect(latestEvent(failed, failed, quiet.key, order)).toEqual({ key: "copied", text: null });
    // a genuinely new failure after that is still said
    expect(latestEvent(failed, { ...failed, note: "Couldn't copy." }, quiet.key, order)).toEqual({ key: "note", text: "Couldn't copy." });
    expect(latestEvent(failed, none, "list", order)).toEqual({ key: "list", text: null });
  });
});
