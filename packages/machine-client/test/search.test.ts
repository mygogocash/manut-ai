// Finding words in a machine's chats (item 348b, search.ts): the shared rule (folding, masking, order and bounds), the
// reader of a machine's answer, and `MacRemote.search`, which sends only a query the machine takes, only to a machine that
// offers `search`, and keeps nothing of it.
import { importSharedSecret, type Grant } from "@manut/remote-channel";
import { describe, expect, it } from "vitest";
import { Machines } from "../src/machines";
import type { MacBackend } from "../src/remote";
import { SEARCH_MAX_LIMIT, SEARCH_MS, SNIPPET_CHARS, foldQuery, readFound, readHit, readLimit, readQuery, readScope, searchChats, snippetOf, type SearchChat, type SearchText } from "../src/search";
import type { MacLink, Message } from "../src/session";
import { memoryVault } from "../src/vault";
import { ManualClock, StandInPasskeys, settle } from "./kit";

const KEY = "ghp_0123456789abcdefABCDEF0123456789abcd";
/// A stand-in for the app's masker: hides KEY as the real one would.
const mask = (text: string) => text.replaceAll(KEY, "••••");
const text = (kind: SearchText["kind"], ref: string | null, ts: number, words: string, waiting = false): SearchText => ({ kind, ref, ts, waiting, text: () => words });

describe("the rule", () => {
  it("folds case, full-width forms and Thai's SARA AM alike, and finds words inside a run of Thai letters", () => {
    expect(foldQuery("SALES")).toBe("sales");
    expect(snippetOf("Ｓａｌｅｓ up", foldQuery("sales"), mask)).toBe("Ｓａｌｅｓ up");
    expect(snippetOf("พรุ่งนี้ส่งของให้ลูกค้า", foldQuery("ส่งของ"), mask)).toBe("พรุ่งนี้ส่งของให้ลูกค้า");
    // SARA AM as one character matches NIKHAHIT and SARA AA typed as two.
    expect(snippetOf("นำ", foldQuery("นํา"), mask)).not.toBeNull();
  });

  it("keeps a snippet within what a client accepts when a short query folds to a very long match", () => {
    // 100 characters that each fold to 18, so the plain text that matches is 1,800 characters long.
    const query = "ﷺ".repeat(100);
    const plain = foldQuery(query);
    const snippet = snippetOf(`${"x".repeat(60)} ${plain} ${"y".repeat(60)}`, foldQuery(query), mask);
    expect(snippet).not.toBeNull();
    expect(snippet!.length).toBeLessThanOrEqual(SNIPPET_CHARS);
    expect(readHit({ chat: "c", kind: "title", ref: null, ts: 1, snippet })).not.toBeNull();
  });

  it("cuts 40 characters each side with ellipses, makes white space one space, and masks before matching and after cutting", () => {
    const long = `${"a".repeat(60)}\n\nneedle\t${"b".repeat(60)}`;
    expect(snippetOf(long, "needle", mask)).toBe(`…${"a".repeat(38)} needle ${"b".repeat(39)}…`);
    expect(snippetOf(`push ${KEY} now`, foldQuery(KEY), mask)).toBeNull();
    expect(snippetOf(`push ${KEY} now`, "now", mask)).toBe("push •••• now");
  });

  it("takes 1 to 100 characters once trimmed, and a limit of 1 to 50", () => {
    expect(readQuery("  sale ")).toBe("sale");
    for (const bad of ["", "  ", 7, null, "x".repeat(101)]) expect(readQuery(bad), String(bad)).toBeNull();
    expect(readQuery("ส".repeat(100))).toBe("ส".repeat(100));
    expect(readQuery("\u{1F600}".repeat(100))).toBe("\u{1F600}".repeat(100));
    // the length rule is for the trimmed words: 100 emoji and a space is 201 UTF-16 units, and 101 code points are still too many
    expect(readQuery(`${"\u{1F600}".repeat(100)} `)).toBe("\u{1F600}".repeat(100));
    expect(readQuery(` ${"x".repeat(100)}   `)).toBe("x".repeat(100));
    expect(readQuery("\u{1F600}".repeat(101))).toBeNull();
    expect(readQuery(`${"\u{1F600}".repeat(101)} `)).toBeNull();
    expect(readQuery(`${"x".repeat(100)}${" ".repeat(2_000)}`)).toBeNull();
    expect(readLimit(undefined)).toBe(20);
    expect(readLimit(SEARCH_MAX_LIMIT)).toBe(50);
    for (const bad of [0, 51, 2.5, "3", null]) expect(readLimit(bad), String(bad)).toBeNull();
  });

  it("never reads past the character bound: the last read is cut to the room that is left, after the whole text was masked", () => {
    // twenty texts of 19,999 characters read 399,980, so the newest of what is left may add only 20, and its needle sits at 100
    const full = Array.from({ length: 20 }, (_, i) => text("message", `m${i}`, 100 + i, "z".repeat(19_999)));
    const late = text("message", "late", 1, `${"y".repeat(100)}needle${"y".repeat(5_000)}`);
    const found = searchChats([{ chat: "a", texts: [late, ...full] }], "needle", { limit: 5, now: () => 0, mask });
    expect(found.hits).toEqual([]);
    // the same text with its needle inside the room is found, so the cut is the budget's and not the text's
    const near = text("message", "near", 1, `yy needle${"y".repeat(5_000)}`);
    expect(searchChats([{ chat: "a", texts: [near, ...full] }], "needle", { limit: 5, now: () => 0, mask }).hits.map((h) => h.ref)).toEqual(["near"]);
    // masking is still of the whole text: a key that starts inside the room and ends outside it never shows its first half
    const key = text("message", "key", 1, `${"k".repeat(10)}${KEY}`);
    expect(searchChats([{ chat: "a", texts: [key, ...full] }], KEY.slice(0, 20), { limit: 5, now: () => 0, mask }).hits).toEqual([]);
  });

  it("answers waiting asks first, then newest first across chats, and reads a text only when it reaches it", () => {
    let built = 0;
    const lazy: SearchText = { kind: "message", ref: "old", ts: 1, waiting: false, text: () => (built++, "sale old") };
    const chats: SearchChat[] = [
      { chat: "a", texts: [lazy, text("message", "a2", 30, "sale a2"), text("ask", "ask-a", 5, "sale ask", true)] },
      { chat: "b", texts: [text("title", null, 40, "Sale plan"), text("message", "b1", 20, "sale b1"), text("ask", "settled", 50, "sale settled")] },
    ];
    const found = searchChats(chats, "sale", { limit: 4, now: () => 0, mask });
    expect(found.partial).toBe(false);
    expect(found.hits.map((h) => [h.chat, h.ref, h.waiting ?? false])).toEqual([["a", "ask-a", true], ["b", "settled", false], ["b", null, false], ["a", "a2", false]]);
    // The limit was filled before the oldest text was reached, so it was never built.
    expect(built).toBe(0);
    expect(searchChats(chats, "sale", { limit: 50, now: () => 0, mask }).hits).toHaveLength(6);
    expect(built).toBe(1);
  });

  it("filters by scope before counting toward limit so waiting asks never starve Chats results", () => {
    expect(readScope(undefined)).toBe("all");
    expect(readScope("all")).toBe("all");
    expect(readScope("waiting")).toBe("waiting");
    expect(readScope("chats")).toBe("chats");
    for (const bad of ["routines", "memory", "", 1, null]) expect(readScope(bad), String(bad)).toBeNull();

    // 25 waiting asks plus 2 matching chat messages: under `chats`, limit=20 still returns the chat messages instead of 20 waiting asks.
    const asks = Array.from({ length: 25 }, (_, i) => text("ask", `ask-${i}`, 1_000 + i, `invoice ask ${i}`, true));
    const chats: SearchChat[] = [
      { chat: "c1", texts: [...asks, text("message", "m1", 500, "invoice history 1"), text("title", null, 600, "Invoice chat")] },
    ];
    const all = searchChats(chats, "invoice", { limit: 20, scope: "all", now: () => 0, mask });
    expect(all.hits).toHaveLength(20);
    expect(all.hits.every((h) => h.waiting === true)).toBe(true);

    const chatOnly = searchChats(chats, "invoice", { limit: 20, scope: "chats", now: () => 0, mask });
    expect(chatOnly.hits.map((h) => [h.kind, h.ref, h.waiting ?? false])).toEqual([
      ["title", null, false],
      ["message", "m1", false],
    ]);

    const waitingOnly = searchChats(chats, "invoice", { limit: 3, scope: "waiting", now: () => 0, mask });
    expect(waitingOnly.hits).toHaveLength(3);
    expect(waitingOnly.hits.every((h) => h.waiting === true)).toBe(true);
  });
});

describe("reading an answer", () => {
  const hit = { chat: "agent:1", kind: "message", ref: "m1", ts: 1_800_000_000, snippet: "the sale" };

  it("keeps hits of their shape, drops the rest, and holds at most 50", () => {
    expect(readHit(hit)).toEqual(hit);
    expect(readHit({ ...hit, kind: "ask", waiting: true })).toEqual({ ...hit, kind: "ask", waiting: true });
    // `waiting` is an ask's alone.
    expect(readHit({ ...hit, waiting: true })).toEqual(hit);
    expect(readHit({ chat: "c", kind: "title", ref: null, ts: 1, snippet: "x" })).toEqual({ chat: "c", kind: "title", ref: null, ts: 1, snippet: "x" });
    for (const bad of [{ ...hit, kind: "file" }, { ...hit, ref: null }, { ...hit, kind: "title" }, { ...hit, ts: "1" }, { ...hit, chat: "" }, { ...hit, snippet: "x".repeat(SNIPPET_CHARS + 1) }, null, [hit]]) {
      expect(readHit(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(readFound({ t: "found", hits: [hit, { nope: 1 }], partial: true })).toEqual({ hits: [hit], partial: true });
    expect(readFound({ t: "found", hits: Array.from({ length: 80 }, () => hit), partial: false })!.hits).toHaveLength(50);
    for (const bad of [{ t: "chats", hits: [], partial: false }, { t: "found", hits: {}, partial: false }, { t: "found", hits: [] }, null]) expect(readFound(bad)).toBeNull();
  });
});

async function setup(requests = ["list", "status", "search"], grant: Grant = { level: "watch", terminal: false, manage: false }) {
  const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys(), sent: Message[] = [], waits: [unknown, number | undefined][] = [];
  const status = (): Message => ({ t: "status", grant, requests, binding: "channel:one",
    status: { name: "one", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] } });
  await vault.save({ hostId: "one", deviceId: crypto.randomUUID().toUpperCase(), doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: passkeys.credentialId, pairedAt: 0, rpId: "test" });
  let link!: MacLink;
  const backend: MacBackend = { vault, timers: clock, now: () => clock.now, passkeys, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }), connect: async () => {
    link = { onEvent: null, onEnd: null, close() {}, request: async (m, ms) => {
      sent.push(m); waits.push([m.t, ms]);
      if (m.t === "status") return status();
      if (m.t === "list") return { t: "chats", chats: [] };
      if (m.t === "search") return { t: "found", hits: [{ chat: "agent:1", kind: "message", ref: "m1", ts: 5, snippet: "the sale" }], partial: false };
      return { t: "refused", reason: "unknown_request" };
    } };
    return { ok: true, link };
  } };
  const machines = new Machines(backend); await machines.start(); await settle();
  return { machines, remote: machines.entries[0]!.remote, sent, waits };
}

describe("MacRemote.search", () => {
  it("sends the trimmed words and a named limit, and reads the answer", async () => {
    const s = await setup();
    try {
      expect(await s.remote.search("  sale ")).toEqual({ hits: [{ chat: "agent:1", kind: "message", ref: "m1", ts: 5, snippet: "the sale" }], partial: false });
      expect(await s.remote.search("sale", { limit: 5 })).not.toBeNull();
      expect(s.sent.filter((m) => m.t === "search")).toEqual([{ t: "search", q: "sale" }, { t: "search", q: "sale", limit: 5 }]);
      expect(s.waits.find(([t]) => t === "search")?.[1]).toBe(SEARCH_MS);
    } finally { s.machines.dispose(); }
  });

  it("asks nothing for words the machine would refuse, or of a machine that does not offer search", async () => {
    const s = await setup();
    try {
      const count = s.sent.length;
      for (const q of ["", "   ", "x".repeat(101)]) expect(await s.remote.search(q)).toBeNull();
      expect(await s.remote.search("sale", { limit: 0 })).toBeNull();
      expect(await s.remote.search("sale", { limit: 51 })).toBeNull();
      expect(s.sent).toHaveLength(count);
    } finally { s.machines.dispose(); }
    const old = await setup(["list", "status"]);
    try {
      const count = old.sent.length;
      expect(await old.remote.search("sale")).toBeNull();
      expect(old.sent).toHaveLength(count);
    } finally { old.machines.dispose(); }
  });

  it("keeps neither the words nor the hits in the machine's view", async () => {
    const s = await setup();
    try {
      await s.remote.search("secret plan words");
      expect(JSON.stringify(s.remote.view)).not.toContain("secret plan words");
      expect(JSON.stringify(s.remote.view)).not.toContain("the sale");
    } finally { s.machines.dispose(); }
  });

  it("sends scope for waiting/chats, omits scope for all, and falls back once if an older Mac refuses scope as malformed", async () => {
    const vault = memoryVault(), clock = new ManualClock(), passkeys = new StandInPasskeys(), sent: Message[] = [];
    const status = (): Message => ({
      t: "status",
      grant: { level: "watch", terminal: false, manage: false },
      requests: ["list", "status", "search"],
      binding: "channel:old",
      status: { name: "old", atOnce: 2, working: 0, waiting: 0, disk: { level: "ok", free: 100 }, agents: [] },
    });
    await vault.save({ hostId: "old", deviceId: crypto.randomUUID().toUpperCase(), doorToken: new Uint8Array(32), k: await importSharedSecret(new Uint8Array(32)), credentialId: passkeys.credentialId, pairedAt: 0, rpId: "test" });
    const backend: MacBackend = {
      vault, timers: clock, now: () => clock.now, passkeys, relay: async () => "on", pair: async () => ({ ok: false, why: "bad_link" }),
      connect: async () => ({
        ok: true,
        link: {
          onEvent: null,
          onEnd: null,
          close() {},
          request: async (m) => {
            sent.push(m);
            if (m.t === "status") return status();
            if (m.t === "list") return { t: "chats", chats: [] };
            if (m.t === "search") {
              if ("scope" in m) return { t: "refused", request: "search", reason: "malformed" };
              if (m.q === "mixed") return { t: "found", hits: [{ chat: "agent:1", kind: "message", ref: "m1", ts: 5, snippet: "chat text" }, { chat: "agent:2", kind: "ask", ref: "a1", ts: 6, snippet: "ask text", waiting: true }], partial: false };
              return { t: "found", hits: [{ chat: "agent:1", kind: "message", ref: "m1", ts: 5, snippet: "fallback hit" }], partial: false };
            }
            return { t: "refused", reason: "unknown_request" };
          },
        },
      }),
    };
    const machines = new Machines(backend);
    await machines.start();
    await settle();
    try {
      const remote = machines.entries[0]!.remote;
      expect(await remote.search("sale", { scope: "all" })).not.toBeNull();
      expect(await remote.search("sale", { limit: 10, scope: "chats" })).toEqual({
        hits: [{ chat: "agent:1", kind: "message", ref: "m1", ts: 5, snippet: "fallback hit" }],
        partial: false,
      });
      expect(sent.filter((m) => m.t === "search")).toEqual([
        { t: "search", q: "sale" },
        { t: "search", q: "sale", limit: 10, scope: "chats" },
        { t: "search", q: "sale", limit: 10 },
      ]);
      // An older Mac's unscoped answer that fills the limit may hide chat history behind waiting asks: Chats reports it as partial.
      expect(await remote.search("sale", { limit: 1, scope: "chats" })).toEqual({
        hits: [{ chat: "agent:1", kind: "message", ref: "m1", ts: 5, snippet: "fallback hit" }],
        partial: true,
      });
      // An older Mac ignores the scope, so each scope keeps only its own hits from the mixed answer.
      const waitingAsk = { chat: "agent:2", kind: "ask", ref: "a1", ts: 6, snippet: "ask text", waiting: true };
      const chatText = { chat: "agent:1", kind: "message", ref: "m1", ts: 5, snippet: "chat text" };
      expect((await remote.search("mixed", { scope: "waiting" }))?.hits).toEqual([waitingAsk]);
      expect((await remote.search("mixed", { scope: "chats" }))?.hits).toEqual([chatText]);
    } finally {
      machines.dispose();
    }
  });
});
