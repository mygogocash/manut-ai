// A paired phone's `search` on the Mac (item 348b, search.ts and serve.ts): it reads only what `open` shows that phone, at
// Watch with no passkey, masks every snippet, keeps to its bounds and says `partial` when it stopped early, refuses what is
// not a query, and keeps the words nowhere: not in the console, the journal, a push, an ask's revision or a challenge.
import { SEARCH_MAX_CHARS, SEARCH_MAX_MS, SEARCH_MAX_TEXTS, SEARCH_TEXT_CHARS, readFound } from "@manut/machine-client";
import { DecisionChallenges } from "@manut/remote-channel";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CoreGate } from "./coreGate";
import type { Grant } from "./levels";
import type { ChatSource, SourceApproval, SourceItem } from "./project";
import { answerSearch } from "./search";
import { Server } from "./serve";
import { FakeChats, PLAIN } from "./testkit/chats";
import { ManualClock } from "./testkit/clock";
import { RP } from "./testkit/harness";

const PHONE = "0B5C2D11-7E4A-4F0B-9C3D-2A1B3C4D5E6F";
const TOKEN = "ghp_0123456789abcdefABCDEF0123456789abcd";
const WATCH: Grant = { level: "watch", terminal: false, manage: false };
const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

function mac(options: { chats?: FakeChats; grant?: Grant | undefined; core?: CoreGate; clock?: ManualClock } = {}) {
  const chats = options.chats ?? new FakeChats();
  const clock = options.clock ?? new ManualClock();
  const pushed: unknown[] = [];
  const seen: unknown[] = [];
  const grants = new Map<string, Grant>(options.grant === undefined && "grant" in options ? [] : [[PHONE, options.grant ?? WATCH]]);
  const server = new Server({
    chats,
    actions: chats.actions,
    challenges: new DecisionChallenges(),
    phones: { has: () => true, passkey: () => undefined, grant: (id) => grants.get(id), seen: async (...args) => void seen.push(args) },
    rp: RP,
    now: () => clock.now,
    push: (...args) => pushed.push(args),
    pushSession: (...args) => void pushed.push(args),
    ...(options.core ? { core: options.core } : {}),
  });
  let id = 0;
  const send = async (message: Record<string, unknown>) => (await server.handle(PHONE, encode({ ...message, id: ++id })))[0]!;
  return { chats, server, send, pushed, seen, grants };
}

const message = (id: string, text: string, ts: number): SourceItem => ({ kind: "message", id, role: "assistant", text, ts });

afterEach(() => vi.restoreAllMocks());

describe("the Mac's search (item 348b)", () => {
  it("finds titles, messages and asks, waiting asks first and then newest first, each with its chat and time", async () => {
    const chats = new FakeChats();
    chats.update("kit", (items) => [...items, message("k2", "The October sale went out to 412 customers", 1_800_000_500)]);
    const { send } = mac({ chats });
    const answer = await send({ t: "search", q: "october" });
    expect(answer).toMatchObject({ t: "found", partial: false });
    const found = readFound(answer)!;
    // Kit's message is the newest, buddy's first message the oldest; nothing waiting holds "october".
    expect(found.hits.map((h) => [h.chat, h.kind, h.ref, h.ts])).toEqual([
      ["kit", "message", "k2", 1_800_000_500],
      ["buddy", "message", "m1", 1_800_000_000],
    ]);
    expect(found.hits[1]!.snippet).toBe(PLAIN.message);
    // The open question and approval come before Kit's newer message that also matches, each marked waiting.
    const sale = readFound(await send({ t: "search", q: "SALE" }))!;
    expect(sale.hits.map((h) => [h.kind, h.ref, h.waiting ?? false])).toEqual([
      ["ask", "q-1", true],
      ["ask", "req-1", true],
      ["message", "k2", false],
    ]);
    expect(readFound(await send({ t: "search", q: "launch plan" }))!.hits).toEqual([{ chat: "buddy", kind: "title", ref: null, ts: 1_800_000_200, snippet: PLAIN.title }]);
  });

  it("matches Thai inside a run of letters, and case and full-width forms alike", () => {
    const chats = new FakeChats([{ key: "th", title: "ร้าน", working: false, step: null, updatedAt: 10, items: [message("t1", "พรุ่งนี้ส่งของให้ลูกค้า ＡＢＣ", 10)] }]);
    const hits = (q: string) => (answerSearch(chats, { t: "search", id: 1, q }, () => 0) as { hits: { snippet: string }[] }).hits;
    expect(hits("ส่งของ")).toHaveLength(1);
    expect(hits("abc")).toHaveLength(1);
    expect(hits("ส่งขอ ง")).toHaveLength(0);
  });

  it("masks every snippet, and a key cannot be found by searching for it", async () => {
    const chats = new FakeChats();
    chats.update("kit", (items) => [...items, message("k2", `deploy with ${TOKEN} tonight`, 1_800_000_600)]);
    const { send } = mac({ chats });
    const tonight = readFound(await send({ t: "search", q: "tonight" }))!;
    expect(tonight.hits).toHaveLength(1);
    expect(tonight.hits[0]!.snippet).not.toContain(TOKEN);
    expect(tonight.hits[0]!.snippet).not.toContain("0123456789abcdef");
    expect(tonight.hits[0]!.snippet).toContain("tonight");
    expect(readFound(await send({ t: "search", q: TOKEN }))!.hits).toEqual([]);
    expect(readFound(await send({ t: "search", q: "0123456789abcdefABCDEF" }))!.hits).toEqual([]);
  });

  it("reads only what `open` shows: the newest 100 messages, the newest 20 settled asks, and no command kept on the Mac", async () => {
    const old = Array.from({ length: 101 }, (_, i) => message(`m${i}`, i === 0 ? "the oldest needle" : `filler ${i}`, 1_000 + i));
    const settled = Array.from({ length: 21 }, (_, i): SourceApproval => ({ kind: "approval", id: `a${i}`, ts: 2_000 + i, open: false, resolved: "deny", title: i === 0 ? "settled needle" : "Run", command: "ls", choices: ["once", "deny"] }));
    // A command the card keeps on the Mac (it may hold a key, item 121) is sent to no phone, so no search reaches it.
    const keyed: SourceApproval = { kind: "approval", id: "keyed", ts: 3_000, open: true, title: "Run a script", command: "echo •••• && API_KEY=abc123 pnpm deploy --needle", cwd: "/w/token=abc123", choices: ["once", "deny"] };
    const source: ChatSource = { key: "long", title: "Long", working: false, step: null, updatedAt: 3_000, items: [...old, ...settled, keyed] };
    const { send } = mac({ chats: new FakeChats([source]) });
    expect(readFound(await send({ t: "search", q: "needle" }))!.hits).toEqual([]);
    expect(readFound(await send({ t: "search", q: "filler 100" }))!.hits.map((h) => h.ref)).toEqual(["m100"]);
    const opened = await send({ t: "open", chat: "long" });
    expect(JSON.stringify(opened)).not.toContain("needle");
  });

  it("stops at its bounds and says so, and filling the limit is not partial", async () => {
    const many = (n: number, text: (i: number) => string) => new FakeChats([{ key: "many", title: "Many", working: false, step: null, updatedAt: n, items: Array.from({ length: n }, (_, i) => message(`m${i}`, text(i), i)) }]);
    // Within one chat a view carries 100 messages, so the count bound needs many chats.
    const chats = new FakeChats(Array.from({ length: 25 }, (_, c): ChatSource => ({ key: `c${c}`, title: `Chat ${c}`, working: false, step: null, updatedAt: 0, items: Array.from({ length: 100 }, (_, i) => message(`m${i}`, "no match here", c * 100 + i)) })));
    const counted = answerSearch(chats, { q: "zzz" }, () => 0) as { hits: unknown[]; partial: boolean };
    expect(SEARCH_MAX_TEXTS).toBe(2_000);
    expect(counted).toEqual({ hits: [], partial: true });
    // The newest 2,000 of 2,525 texts are read: the oldest chats' oldest messages are what is left unread.
    const newest = new FakeChats([...chats.chats, { key: "new", title: "New", working: false, step: null, updatedAt: 9_999, items: [message("n", "zzz", 9_999)] }]);
    expect(answerSearch(newest, { q: "zzz" }, () => 0)).toMatchObject({ hits: [{ chat: "new" }], partial: true });
    // The character bound: 20 texts of 20,000 characters is 400,000, so the 21st is not read.
    expect(SEARCH_MAX_CHARS / SEARCH_TEXT_CHARS).toBe(20);
    const big = many(30, (i) => (i === 0 ? "zzz " : "") + "x".repeat(SEARCH_TEXT_CHARS));
    expect(answerSearch(big, { q: "zzz" }, () => 0)).toEqual({ hits: [], partial: true });
    // A text longer than 20,000 characters is searched in its first 20,000.
    const tail = many(1, () => `${"y".repeat(SEARCH_TEXT_CHARS)} zzz`);
    expect(answerSearch(tail, { q: "zzz" }, () => 0)).toEqual({ hits: [], partial: false });
    // The time bound, on the Mac's clock: each read moves it 10 ms, so 15 texts are read.
    let t = 0;
    const timed = many(40, () => "nothing");
    const clock = () => (t += 10);
    expect(SEARCH_MAX_MS).toBe(150);
    expect(answerSearch(timed, { q: "zzz" }, clock)).toEqual({ hits: [], partial: true });
    // Filling the limit ends the search with nothing more needed.
    const full = many(10, (i) => `zzz ${i}`);
    const limited = answerSearch(full, { q: "zzz", limit: 3 }, () => 0) as { hits: { ref: string }[]; partial: boolean };
    expect(limited.partial).toBe(false);
    expect(limited.hits.map((h) => h.ref)).toEqual(["m9", "m8", "m7"]);
    expect((answerSearch(full, { q: "zzz" }, () => 0) as { hits: unknown[] }).hits).toHaveLength(10);
  });

  it("refuses what is not a query, whole", async () => {
    const { send } = mac();
    for (const bad of [{}, { q: "" }, { q: "   " }, { q: 42 }, { q: "a".repeat(101) }, { q: "ok", limit: 0 }, { q: "ok", limit: 51 }, { q: "ok", limit: 1.5 }, { q: "ok", limit: "5" }, { q: "ok", scope: "routines" }, { q: "ok", scope: 1 }, { q: "ok", chat: "buddy" }]) {
      expect(await send({ t: "search", ...bad }), JSON.stringify(bad)).toMatchObject({ t: "refused", request: "search", reason: "malformed" });
    }
    // A hundred characters is the most, counted in characters, not UTF-16 units.
    expect(await send({ t: "search", q: "ส".repeat(100) })).toMatchObject({ t: "found" });
    expect(await send({ t: "search", q: "\u{1F600}".repeat(100) })).toMatchObject({ t: "found" });
    expect(await send({ t: "search", q: "ok", limit: 50 })).toMatchObject({ t: "found" });
    expect(await send({ t: "search", q: "ok", scope: "chats" })).toMatchObject({ t: "found" });
    expect(await send({ t: "search", q: "ok", scope: "waiting" })).toMatchObject({ t: "found" });
  });

  it("applies scope: 'chats' before the hit limit so waiting asks do not hide matching chat messages", async () => {
    const openAsks: SourceApproval[] = Array.from({ length: 22 }, (_, i) => ({
      kind: "approval",
      id: `req-${i}`,
      ts: 2_000 + i,
      open: true,
      title: `Send invoice ${i}`,
      command: "send",
      choices: ["once", "deny"],
    }));
    const source: ChatSource = {
      key: "billing",
      title: "Billing",
      working: false,
      step: null,
      updatedAt: 3_000,
      items: [message("m-hist", "Previous invoice confirmed", 1_000), ...openAsks],
    };
    const { send } = mac({ chats: new FakeChats([source]) });
    const all = readFound(await send({ t: "search", q: "invoice", limit: 20 }))!;
    expect(all.hits).toHaveLength(20);
    expect(all.hits.every((h) => h.waiting === true)).toBe(true);

    const chatsOnly = readFound(await send({ t: "search", q: "invoice", limit: 20, scope: "chats" }))!;
    expect(chatsOnly.hits.map((h) => [h.kind, h.ref, h.waiting ?? false])).toEqual([["message", "m-hist", false]]);
  });

  it("is a Watch request with no passkey: every level may, a phone with no record may not, and the shell's refusal holds", async () => {
    for (const grant of [WATCH, { level: "answer", terminal: false, manage: false }, { level: "work", terminal: true, manage: true }] as Grant[]) {
      expect(await mac({ grant }).send({ t: "search", q: "sale" }), grant.level).toMatchObject({ t: "found" });
    }
    expect(await mac({ grant: undefined }).send({ t: "search", q: "sale" })).toMatchObject({ t: "refused", reason: "unknown_device" });
    // A grant this build does not understand (Manage below Work) holds nothing.
    expect(await mac({ grant: { level: "watch", terminal: false, manage: true } }).send({ t: "search", q: "sale" })).toMatchObject({ t: "refused", reason: "level" });
    const asked: [string, string][] = [];
    const core = (answer: Awaited<ReturnType<CoreGate["admit"]>>): CoreGate => ({
      admit: async (_device, name, form) => (asked.push([name, form]), answer),
      grace: async () => false,
      renew: async () => false,
      end: () => {},
      reset: () => {},
    });
    expect(await mac({ core: core({ refused: "level" }) }).send({ t: "search", q: "sale" })).toMatchObject({ t: "refused", reason: "level" });
    expect(await mac({ core: core({ passkey: "none", epoch: 1 }) }).send({ t: "search", q: "sale" })).toMatchObject({ t: "found" });
    expect(asked).toEqual([["search", "full"], ["search", "full"]]);
  });

  it("keeps the words nowhere: no console line, no journal entry, no push, no record, no revision and no challenge", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    const { server, send, pushed, seen, chats } = mac();
    const opened = await send({ t: "open", chat: "buddy" });
    const before = JSON.stringify({ journal: server.journal, chats: chats.chats, done: chats.done });
    const q = "Sale starts Friday";
    const answer = await send({ t: "search", q });
    expect(readFound(answer)!.hits.length).toBeGreaterThan(0);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(JSON.stringify({ journal: server.journal, chats: chats.chats, done: chats.done })).toBe(before);
    expect(JSON.stringify([pushed, seen])).not.toContain("Sale starts");
    // The asks keep the revisions the phone was shown, and nothing waits on a passkey.
    const again = await send({ t: "catchup", chat: "buddy", cursor: opened.cursor });
    expect(again).toMatchObject({ t: "events", events: [] });
    expect(chats.done).toEqual([]);
    // The answer names the request's id and carries no echo of the words besides the snippets.
    expect(Object.keys(answer).sort()).toEqual(["hits", "id", "partial", "t"]);
  });

  it("is offered in the Mac's list of requests", async () => {
    const { server } = mac();
    expect(server.requests).toContain("search");
  });
});
