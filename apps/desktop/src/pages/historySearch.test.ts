// What fills History's message index (item 302): which threads are read, how many at once, and what is left alone.
import { describe, expect, it } from "vitest";
import type { MemberThread } from "../sidebar/menu";
import type { Chat } from "../state/types";
import type { ThreadRow } from "../threads/types";
import { MessageIndex } from "./messageIndex";
import { READ_AT_ONCE, fillIndex, indexKey } from "./historySearch";

const row = (thread: string, last = 100): ThreadRow => ({ thread, title: thread, cwd: "", started_at: 1, running: false, needs: false, message_count: 2, last });
const entry = (thread: string, last = 100, bot = "buddy"): MemberThread => ({ bot, row: row(thread, last), ts: last });
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("fillIndex", () => {
  it("reads every thread once, newest first, and finds the words of each", async () => {
    const index = new MessageIndex();
    const asked: string[] = [];
    await fillIndex(index, [entry("a"), entry("b")], {}, async (_b, th) => (asked.push(th), [{ id: `${th}-1`, text: `words of ${th}` }]), () => {});
    expect(asked).toEqual(["a", "b"]);
    expect([...index.search("words of b", [indexKey("buddy", "a"), indexKey("buddy", "b")]).keys()]).toEqual(["buddy:b"]);
  });

  it("reads no more than a few at the same moment", async () => {
    let live = 0;
    let peak = 0;
    const gates: (() => void)[] = [];
    const read = () =>
      new Promise<{ text: string }[]>((res) => {
        live++;
        peak = Math.max(peak, live);
        gates.push(() => (live--, res([{ text: "x" }])));
      });
    const done = fillIndex(new MessageIndex(), Array.from({ length: 12 }, (_, i) => entry(`t${i}`)), {}, read, () => {});
    for (let n = 0; n < 12; n++) {
      await settle();
      gates.shift()?.();
    }
    await done;
    expect(peak).toBe(READ_AT_ONCE);
  });

  it("does not read a thread again until its row changed", async () => {
    const index = new MessageIndex();
    let reads = 0;
    const read = async () => (reads++, [{ text: "x" }]);
    await fillIndex(index, [entry("a", 100)], {}, read, () => {});
    await fillIndex(index, [entry("a", 100)], {}, read, () => {});
    expect(reads).toBe(1);
    await fillIndex(index, [entry("a", 200)], {}, read, () => {});
    expect(reads).toBe(2);
  });

  it("takes an open chat's messages from the store with no request", async () => {
    const index = new MessageIndex();
    const open = {
      loaded: true,
      messages: [
        { id: "m9", role: "user", text: "already here", ts: 1 },
        { id: "m10", role: "assistant", text: "and answered", ts: 2 },
      ],
    } as unknown as Chat;
    let reads = 0;
    await fillIndex(index, [entry("a")], { "fold:buddy:a": open }, async () => (reads++, []), () => {});
    expect(reads).toBe(0);
    expect(index.search("already", ["buddy:a"]).get("buddy:a")?.id).toBe("m9");
  });

  it("reads a thread whose open chat holds fewer messages than its row counts (a reconnect left the chat behind)", async () => {
    const index = new MessageIndex();
    const behind = { loaded: true, messages: [{ id: "m1", role: "user", text: "old words", ts: 1 }] } as unknown as Chat;
    let reads = 0;
    await fillIndex(index, [entry("a")], { "fold:buddy:a": behind }, async () => (reads++, [{ id: "m2", text: "ZX-42 from another client" }]), () => {});
    expect(reads).toBe(1);
    expect(index.search("ZX-42", ["buddy:a"]).get("buddy:a")?.id).toBe("m2");
  });

  it("forgets a thread that left the list", async () => {
    const index = new MessageIndex();
    await fillIndex(index, [entry("a"), entry("b")], {}, async () => [{ text: "same words" }], () => {});
    await fillIndex(index, [entry("a")], {}, async () => [{ text: "same words" }], () => {});
    expect([...index.search("same", ["buddy:a", "buddy:b"]).keys()]).toEqual(["buddy:a"]);
  });

  it("skips a thread that cannot be read, and reads it again the next time", async () => {
    const index = new MessageIndex();
    let fail = true;
    const read = async (_b: string, th: string) => {
      if (th === "bad" && fail) throw new Error("offline");
      return [{ text: "fine" }];
    };
    await fillIndex(index, [entry("bad"), entry("ok")], {}, read, () => {});
    expect([...index.search("fine", ["buddy:bad", "buddy:ok"]).keys()]).toEqual(["buddy:ok"]);
    fail = false;
    await fillIndex(index, [entry("bad"), entry("ok")], {}, read, () => {});
    expect(index.search("fine", ["buddy:bad"]).size).toBe(1);
  });

  it("stops reading when asked to, and tells the page after each thread", async () => {
    const index = new MessageIndex();
    let told = 0;
    let stop = false;
    await fillIndex(index, Array.from({ length: 20 }, (_, i) => entry(`t${i}`)), {}, async () => (stop = true, [{ text: "x" }]), () => told++, () => stop);
    // the first read asked to stop and was itself dropped, and no other reader began: the page was told once, for the list
    expect(index.size).toBe(0);
    expect(told).toBe(1);
  });

  it("drops a read that finishes after its fill was replaced, so it cannot overwrite the newer fill's entry", async () => {
    const index = new MessageIndex();
    let release!: () => void;
    let stopped = false;
    const slow = fillIndex(index, [entry("a", 100)], {}, () => new Promise((res) => (release = () => res([{ text: "old words" }]))), () => {}, () => stopped);
    await settle();
    stopped = true;
    await fillIndex(index, [entry("a", 200)], {}, async () => [{ text: "new words" }], () => {});
    release();
    await slow;
    expect(index.search("new words", ["buddy:a"]).size).toBe(1);
    expect(index.search("old words", ["buddy:a"]).size).toBe(0);
  });

  it("reads a chat that still has older pages whole, and takes a complete one from the store", async () => {
    const index = new MessageIndex();
    const partial = { loaded: true, older: "m1", messages: [{ id: "m9", role: "user", text: "newest page", ts: 1 }] } as unknown as Chat;
    let reads = 0;
    await fillIndex(index, [entry("a")], { "fold:buddy:a": partial }, async () => (reads++, [{ id: "m1", text: "first message" }]), () => {});
    expect(reads).toBe(1);
    expect(index.search("first message", ["buddy:a"]).size).toBe(1);
  });
});
