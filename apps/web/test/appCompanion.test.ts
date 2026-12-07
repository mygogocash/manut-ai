// The lifelong conversation with Manut on `/app/` (src/app/companion.ts, item 342): read a page at a time from the newest,
// across a segment's start into the segment before with nothing between them, and sent to with `thread: "companion"`,
// over the practice companion (src/api/practiceCompanion.ts), which answers as the API's routes do.
import { describe, expect, it, vi } from "vitest";
import type { PilotApi, WebAnswer } from "../src/api";
import { PRACTICE_ANSWER, PRACTICE_SEGMENT_MAX, practiceCompanion } from "../src/api/practiceCompanion";
import { PRACTICE_SHOPS } from "../src/api/practiceOwner";
import { RECONCILE_MS } from "@manut/mobile-ui";
import { finalCompanionRefusal, openCompanion, readOlder, refusalOf, sendToCompanion } from "../src/app/companion";
import { stubApi } from "./helpers";

const OWNED = PRACTICE_SHOPS[0]!.id;
const HELPED = PRACTICE_SHOPS[1]!.id;
const NOW = Date.parse("2026-12-05T03:00:00Z");

function world() {
  const companion = practiceCompanion(() => NOW, PRACTICE_SHOPS);
  const pages: { id: string; before?: string; limit?: number }[] = [];
  const sent: unknown[] = [];
  const api = stubApi({
    webCompanion: async (shop) => companion.read(shop),
    webChatThread: async (shop, id, page) => {
      pages.push({ id, ...page });
      return companion.page(shop, id, page);
    },
    webCompanionSend: async (input) => {
      sent.push(input);
      return companion.send(input.shop, input.text, input.file);
    },
  });
  return { api, pages, sent, companion };
}

const keys = (messages: { key: string }[]) => messages.map((one) => one.key);

describe("reading the companion", () => {
  it("opens on the newest page of the live segment", async () => {
    const { api, pages } = world();
    const read = await openCompanion(api, OWNED, 3);
    if (!read.ok) throw new Error(read.why);
    expect(keys(read.value.messages)).toEqual(["cht-practice-2/m2", "cht-practice-2/m3", "cht-practice-2/m4"]);
    expect(read.value.live).toBe("cht-practice-2");
    expect(read.value.done).toBe(false);
    expect(pages).toEqual([{ id: "cht-practice-2", limit: 3 }]);
  });

  it("reads on across a rollover into the segment before, in one read, with nothing between the two", async () => {
    const { api, pages } = world();
    const first = await openCompanion(api, OWNED, 3);
    if (!first.ok) throw new Error(first.why);
    const more = await readOlder(api, OWNED, first.value, 3);
    if (!more.ok) throw new Error(more.why);
    // m1 of the live segment, then the last two of the segment before: one list, oldest first.
    expect(keys(more.value.messages)).toEqual([
      "cht-practice-1/m7",
      "cht-practice-1/m8",
      "cht-practice-2/m1",
      "cht-practice-2/m2",
      "cht-practice-2/m3",
      "cht-practice-2/m4",
    ]);
    expect(pages.slice(1)).toEqual([
      { id: "cht-practice-2", before: "m2", limit: 3 },
      { id: "cht-practice-1", limit: 2 },
    ]);
    const all = await readOlder(api, OWNED, more.value, 100);
    if (!all.ok) throw new Error(all.why);
    expect(all.value.messages).toHaveLength(12);
    expect(all.value.done).toBe(true);
    // The times run in order across the boundary.
    const at = all.value.messages.map((one) => one.at);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
    // Nothing more is read once every message is held.
    const count = pages.length;
    const again = await readOlder(api, OWNED, all.value, 10);
    expect(again.ok && again.value.messages).toHaveLength(12);
    expect(pages).toHaveLength(count);
  });

  it("reads on past a segment the owner removed since the companion was read", async () => {
    const { api } = world();
    const first = await openCompanion(api, OWNED, 4);
    if (!first.ok) throw new Error(first.why);
    const gone: PilotApi = { ...api, webChatThread: async () => ({ status: 404, body: { error: "thread_not_found" } }) };
    const more = await readOlder(gone, OWNED, first.value, 4);
    expect(more.ok && more.value.done).toBe(true);
  });

  it("is the owner's alone: a helper's shop answers owner_only, which sending again cannot change", async () => {
    const { api } = world();
    const read = await openCompanion(api, HELPED);
    expect(read).toEqual({ ok: false, why: "owner_only" });
    expect(finalCompanionRefusal("owner_only")).toBe(true);
  });

  it("says offline when the API cannot be reached, which may pass", async () => {
    const api = stubApi({ webCompanion: vi.fn(async (): Promise<WebAnswer> => Promise.reject(new Error("network"))) });
    expect(await openCompanion(api, OWNED)).toEqual({ ok: false, why: "offline" });
    expect(finalCompanionRefusal("offline")).toBe(false);
  });
});

describe("sending to the companion", () => {
  it("sends the owner's words alone with thread companion, and holds the message and the answer at the end", async () => {
    const { api, sent } = world();
    const open = await openCompanion(api, OWNED, 30);
    if (!open.ok) throw new Error(open.why);
    const after = await sendToCompanion(api, OWNED, "ทำโปรส่งฟรีเลย", open.value);
    if (!after.ok) throw new Error(after.why);
    expect(sent).toEqual([{ shop: OWNED, text: "ทำโปรส่งฟรีเลย" }]);
    expect(after.value.messages.slice(-2).map((one) => [one.from, one.text])).toEqual([["owner", "ทำโปรส่งฟรีเลย"], ["buddy", PRACTICE_ANSWER]]);
  });

  it("reads the newest page again when another tab wrote between the last message held and the send's own", async () => {
    const { api, companion } = world();
    const open = await openCompanion(api, OWNED, 100);
    if (!open.ok) throw new Error(open.why);
    expect(open.value.done).toBe(true);
    // Another tab sends first (m5 and m6), then this one, with a pager that still ends at m4.
    companion.send(OWNED, "from another tab");
    const after = await sendToCompanion(api, OWNED, "from this tab", open.value);
    if (!after.ok) throw new Error(after.why);
    expect(keys(after.value.messages).filter((key) => key.startsWith("cht-practice-2/"))).toEqual(
      ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"].map((id) => `cht-practice-2/${id}`),
    );
  });

  it("keeps the send's own messages and names its own answer when more exchanges finish before the reread", async () => {
    const { companion } = world();
    const api = stubApi({
      webCompanion: async (shop) => companion.read(shop),
      webChatThread: async (shop, id, page) => companion.page(shop, id, page),
      webCompanionSend: async (input) => {
        const answer = companion.send(input.shop, input.text, input.file);
        // Fifteen more exchanges (thirty messages) finish before the newest page is read again.
        for (let i = 0; i < 15; i++) companion.send(input.shop, `later ${i}`);
        return answer;
      },
    });
    const open = await openCompanion(api, OWNED, 100);
    if (!open.ok) throw new Error(open.why);
    companion.send(OWNED, "from another tab");
    const after = await sendToCompanion(api, OWNED, "from this tab", open.value);
    if (!after.ok) throw new Error(after.why);
    const texts = after.value.messages.map((one) => one.text);
    expect(texts).toContain("from this tab");
    expect(after.value.answer?.text).toBe(PRACTICE_ANSWER);
    // This send's own answer, by key: the later answers in the refreshed history have the same text.
    expect(after.value.answer?.key).toBe("cht-practice-2/m8");
    expect(after.value.messages.some((one) => one.key === after.value.answer?.key)).toBe(true);
    // Contiguous: the keys of each segment run on without a hole.
    const bySegment = new Map<string, number[]>();
    for (const key of keys(after.value.messages)) {
      const [segment, id] = key.split("/");
      bySegment.set(segment!, [...(bySegment.get(segment!) ?? []), Number(id!.slice(1))]);
    }
    for (const numbers of bySegment.values()) expect(numbers).toEqual(numbers.map((_, i) => numbers[0]! + i));
  });

  it("keeps the older history already loaded when the reread overlaps it, and its place in the older pages", async () => {
    const { api, companion } = world();
    // Twenty exchanges roll the practice companion into several segments, so more is held than one reread page.
    for (let i = 0; i < 20; i++) companion.send(OWNED, `before ${i}`);
    const open = await openCompanion(api, OWNED, 200);
    if (!open.ok) throw new Error(open.why);
    const held = keys(open.value.messages);
    expect(held.length).toBeGreaterThan(40);
    companion.send(OWNED, "from another tab");
    const after = await sendToCompanion(api, OWNED, "from this tab", open.value);
    if (!after.ok) throw new Error(after.why);
    const now = keys(after.value.messages);
    // Nothing loaded disappears, nothing repeats, and the order holds: the held history first, then what is new.
    expect(now.slice(0, held.length)).toEqual(held);
    expect(new Set(now).size).toBe(now.length);
    expect(after.value.messages.some((one) => one.text === "from this tab")).toBe(true);
    // The older pages are as the held pager had them, not as a newest-page read leaves them.
    expect(after.value.done).toBe(open.value.done);
    expect(after.value.cursor).toEqual(open.value.cursor);
  });

  it("keeps the send when the reread after it finds the session over, and says so apart from the success", async () => {
    const { companion } = world();
    let sentOnce = false;
    const api = stubApi({
      webCompanion: async (shop) => (sentOnce ? { status: 401, body: { error: "signed_out" } } : companion.read(shop)),
      // The tail the send missed is read from the segment itself, so that is the read that finds the session over.
      webChatThread: async (shop, id, page) => (sentOnce ? { status: 401, body: { error: "signed_out" } } : companion.page(shop, id, page)),
      webCompanionSend: async (input) => {
        sentOnce = true;
        return companion.send(input.shop, input.text, input.file);
      },
    });
    const open = await openCompanion(api, OWNED, 100);
    if (!open.ok) throw new Error(open.why);
    sentOnce = false;
    companion.send(OWNED, "from another tab");
    const after = await sendToCompanion(api, OWNED, "from this tab", open.value);
    if (!after.ok) throw new Error(after.why);
    expect(after.value.messages.some((one) => one.text === "from this tab")).toBe(true);
    expect(after.value.ended).toBe("signed_out");
  });

  it("gives the receipt once the reread outlasts its deadline, with the sent words shown", async () => {
    vi.useFakeTimers();
    try {
      const { companion } = world();
      let sentOnce = false;
      const api = stubApi({
        webCompanion: async (shop) => (sentOnce ? new Promise<WebAnswer>(() => undefined) : companion.read(shop)),
        // The reconciliation of a nonempty pager reads the segment itself, so that is the read that must hang here.
        webChatThread: async (shop, id, page) => (sentOnce ? new Promise<WebAnswer>(() => undefined) : companion.page(shop, id, page)),
        webCompanionSend: async (input) => {
          sentOnce = true;
          return companion.send(input.shop, input.text, input.file);
        },
      });
      const open = await openCompanion(api, OWNED, 100);
      if (!open.ok) throw new Error(open.why);
      sentOnce = false;
      companion.send(OWNED, "from another tab");
      const pending = sendToCompanion(api, OWNED, "from this tab", open.value);
      let settled = false;
      void pending.then(() => void (settled = true));
      // Before the deadline the send is still waiting on the hung read; past it, the sent words come back.
      await vi.advanceTimersByTimeAsync(RECONCILE_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(2);
      const after = await pending;
      if (!after.ok) throw new Error(after.why);
      expect(after.value.messages.some((one) => one.text === "from this tab")).toBe(true);
      expect(after.value.ended).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("goes on in a new segment at a rollover, and the conversation read again is one list in order", async () => {
    const { api } = world();
    let pager = await openCompanion(api, OWNED, 100);
    if (!pager.ok) throw new Error(pager.why);
    // The live segment holds 4; two sends fill it to 8, the third rolls over.
    for (const text of ["one", "two", "three"]) {
      const next = await sendToCompanion(api, OWNED, text, pager.value);
      if (!next.ok) throw new Error(next.why);
      pager = next;
    }
    expect(PRACTICE_SEGMENT_MAX).toBe(8);
    expect(pager.value.live).toBe("cht-practice-3");
    const shown = pager.value.messages.filter((one) => one.from === "owner").map((one) => one.text).slice(-3);
    expect(shown).toEqual(["one", "two", "three"]);
    const reread = await openCompanion(api, OWNED, 100);
    if (!reread.ok) throw new Error(reread.why);
    expect(keys(reread.value.messages)).toEqual(keys(pager.value.messages));
  });

  it("reads again when an empty pager's send rolls over into a new segment, so the older history is still offered", async () => {
    const { api, companion } = world();
    // The pager was opened before any history was held. Other tabs then filled the live segment (4 held + 4 sent = 8).
    const empty = { messages: [], queue: [], cursor: null, done: true, live: null, canSend: true };
    companion.send(OWNED, "another tab one");
    companion.send(OWNED, "another tab two");
    const after = await sendToCompanion(api, OWNED, "rolls over", empty);
    if (!after.ok) throw new Error(after.why);
    expect(after.value.live).toBe("cht-practice-3");
    // Not just the two new messages: the segment before is read, so nothing sits behind a pager that says it is done.
    expect(keys(after.value.messages).some((key) => key.startsWith("cht-practice-2/"))).toBe(true);
  });

  it("reads each refusal of the chat's table as the person is told it", () => {
    const of = (status: number, error: string) => refusalOf({ status, body: { error } });
    expect(of(403, "feature_disabled")).toBe("switched_off");
    expect(of(403, "consent_required")).toBe("consent_required");
    expect(of(429, "rate_limited")).toBe("rate_limited");
    expect(of(402, "budget_exceeded")).toBe("budget_exceeded");
    expect(of(409, "companion_full")).toBe("companion_full");
    expect(of(503, "not_configured")).toBe("not_configured");
    expect(of(401, "signed_out")).toBe("signed_out");
    expect(of(401, "session_ended")).toBe("session_ended");
    expect(of(503, "chat_unavailable")).toBe("unavailable");
    expect(finalCompanionRefusal("rate_limited")).toBe(false);
    expect(finalCompanionRefusal("switched_off")).toBe(true);
  });
});

describe("Seen and a file on a message (item 343)", () => {
  it("reads seenAt and the file's name and length on the owner's message only, and never makes up a Seen", async () => {
    const at = new Date(NOW).toISOString();
    const api = stubApi({
      webCompanion: async () => ({ status: 200, body: { current: { id: "cht-x", segment: 1 }, earlier: [] } }),
      webChatThread: async () => ({ status: 200, body: { next: null, messages: [
        { id: "m1", from: "owner", text: "a", at, seenAt: at, file: { name: "prices.csv", chars: 14 } },
        { id: "m2", from: "buddy", text: "b", at, seenAt: at, file: { name: "x", chars: 1 } },
        { id: "m3", from: "owner", text: "c", at },
        { id: "m4", from: "owner", text: "d", at, seenAt: "soon", file: { name: "y" } },
      ] } }),
    });
    const read = await openCompanion(api, OWNED);
    if (!read.ok) throw new Error(read.why);
    const [m1, m2, m3, m4] = read.value.messages;
    expect(m1).toMatchObject({ seenAt: NOW, file: { name: "prices.csv", chars: 14 } });
    expect(m2!.seenAt).toBeUndefined();
    expect(m2!.file).toBeUndefined();
    expect(m3!.seenAt).toBeUndefined();
    expect(m4!.seenAt).toBeUndefined();
    expect(m4!.file).toBeUndefined();
  });

  it("sends a file with the words, and the message comes back with its seenAt and the file's length", async () => {
    const { api, sent } = world();
    const read = await openCompanion(api, OWNED);
    if (!read.ok) throw new Error(read.why);
    const after = await sendToCompanion(api, OWNED, "What changed?", read.value, { name: "prices.csv", text: "rice,48" });
    if (!after.ok) throw new Error(after.why);
    expect(sent).toEqual([{ shop: OWNED, text: "What changed?", file: { name: "prices.csv", text: "rice,48" } }]);
    expect(after.value.messages.at(-2)).toMatchObject({ from: "owner", seenAt: NOW, file: { name: "prices.csv", chars: 7 } });
  });

  it("reads the server's refusal of a file as one sending again cannot change", () => {
    expect(refusalOf({ status: 400, body: { error: "invalid_file" } })).toBe("bad_file");
    expect(refusalOf({ status: 400, body: { error: "file_too_long", maxChars: 20_000 } })).toBe("bad_file");
    expect(finalCompanionRefusal("bad_file")).toBe(true);
  });
});

describe("opening the companion after the workspace session ended", () => {
  it("opens the session again once by reading the person's workspaces, and reads the conversation again", async () => {
    const { api } = world();
    let reads = 0;
    const shops = vi.fn(async () => ({ signedIn: true, shops: [] }) as never);
    const flaky: PilotApi = {
      ...api,
      webShops: shops,
      webCompanion: async (shop) => (++reads === 1 ? { status: 401, body: { error: "session_ended" } } : api.webCompanion(shop)),
    };
    const read = await openCompanion(flaky, OWNED, 3);
    expect(read.ok).toBe(true);
    expect(shops).toHaveBeenCalledTimes(1);
    expect(reads).toBe(2);
  });

  it("stops after one more try, and says offline when the workspaces cannot be read", async () => {
    const { api } = world();
    const gone: PilotApi = { ...api, webShops: async () => ({ signedIn: true, shops: [] }) as never, webCompanion: async () => ({ status: 401, body: { error: "session_ended" } }) };
    const read = await openCompanion(gone, OWNED, 3);
    expect(read).toEqual({ ok: false, why: "session_ended" });
    const down: PilotApi = { ...gone, webShops: async () => { throw new Error("offline"); } };
    expect(await openCompanion(down, OWNED, 3)).toEqual({ ok: false, why: "offline" });
  });
});

describe("paging after the workspace session ended", () => {
  it("opens the session again once and reads the page again", async () => {
    const { api } = world();
    const first = await openCompanion(api, OWNED, 3);
    if (!first.ok) throw new Error(first.why);
    const shops = vi.fn(async () => ({ signedIn: true, shops: [] }) as never);
    let tries = 0;
    const flaky: PilotApi = { ...api, webShops: shops, webChatThread: async (shop, id, page) => (++tries === 1 ? { status: 401, body: { error: "session_ended" } } : api.webChatThread(shop, id, page)) };
    const more = await readOlder(flaky, OWNED, first.value, 3);
    expect(more.ok).toBe(true);
    expect(shops).toHaveBeenCalledTimes(1);
    expect(tries).toBeGreaterThan(1);
  });

  it("stops after one more try when the session stays ended", async () => {
    const { api } = world();
    const first = await openCompanion(api, OWNED, 3);
    if (!first.ok) throw new Error(first.why);
    const gone: PilotApi = { ...api, webShops: async () => ({ signedIn: true, shops: [] }) as never, webChatThread: async () => ({ status: 401, body: { error: "session_ended" } }) };
    expect(await readOlder(gone, OWNED, first.value, 3)).toEqual({ ok: false, why: "session_ended" });
  });
});

describe("sending after the workspace session ended", () => {
  it("opens the session again once and sends again, since a refused send was not written", async () => {
    const { api, sent } = world();
    const shops = vi.fn(async () => ({ signedIn: true, shops: [] }) as never);
    let tries = 0;
    const flaky: PilotApi = {
      ...api,
      webShops: shops,
      webCompanionSend: async (input) => (++tries === 1 ? { status: 401, body: { error: "session_ended" } } : api.webCompanionSend(input)),
    };
    const opened = await openCompanion(api, OWNED, 3);
    if (!opened.ok) throw new Error("open");
    const read = await sendToCompanion(flaky, OWNED, "hello", opened.value);
    expect(read.ok).toBe(true);
    expect(shops).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  it("stops after one more try, and says offline when the workspaces cannot be read", async () => {
    const { api } = world();
    const opened = await openCompanion(api, OWNED, 3);
    if (!opened.ok) throw new Error("open");
    const gone: PilotApi = { ...api, webShops: async () => ({ signedIn: true, shops: [] }) as never, webCompanionSend: async () => ({ status: 401, body: { error: "session_ended" } }) };
    expect(await sendToCompanion(gone, OWNED, "hello", opened.value)).toEqual({ ok: false, why: "session_ended" });
    const down: PilotApi = { ...gone, webShops: async () => { throw new Error("offline"); } };
    expect(await sendToCompanion(down, OWNED, "hello", opened.value)).toEqual({ ok: false, why: "offline" });
  });
});
