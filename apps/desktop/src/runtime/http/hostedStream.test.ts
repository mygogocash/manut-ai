// The allowance's streamed answer from the page to the shell (item 304d; hostedLink.ts, shell.ts `streamingFetch`): the
// message goes once per press with the shown workspace's owner session, through the real session layer, so a 401's second try
// carries the same body and request id; each piece reaches the chat as it comes; Stop stops the shell's request once and drops
// whatever comes after it; and a stream cut by Stop, by a limit or by the network each reads as itself, never as a whole answer.
import { describe, expect, it } from "vitest";
import { HOSTED_MAX_LINE_BYTES, HOSTED_STREAM_PATH, HostedBuddy } from "../hosted";
import type { BuddyOut } from "../mock/buddy";
import { t } from "../../i18n";
import type { ShopRole } from "../../lib/protocol";
import type { OwnerLink } from "./connections";
import { hostedLink } from "./hostedLink";
import { ApiSession } from "./session";
import { LinkDown, STREAM_REFUSAL_CHARS, streamingFetch, type StreamEvent, type StreamHow, type StreamShell } from "./shell";
import { ShopSessions } from "./shops";
import { clock, fakeApi, memoryVault, ORIGIN, serveShops, SHOP_A, SHOP_B, shopToken, storedSession } from "./testkit";

type Started = { id: number; url: string; bearer: string; body: string; emit: (e: StreamEvent) => void; resolve: () => void };

/** Stands in for the shell's streaming command: records each start and each stop, and lets the test speak for the stream. Its
 *  id comes back at once unless `slow`, when the test hands it back with `resolve`. */
function fakeShell(opts: { slow?: boolean; refuse?: boolean } = {}) {
  const started: Started[] = [];
  const stopped: number[] = [];
  let waiting: ((s: Started) => void) | null = null;
  const shell: StreamShell = {
    start(url, bearer, body, onEvent) {
      if (opts.refuse) return Promise.reject(new LinkDown("failed"));
      return new Promise<number>((resolve) => {
        const one: Started = { id: started.length + 1, url, bearer, body, emit: onEvent, resolve: () => resolve(one.id) };
        started.push(one);
        if (!opts.slow) one.resolve();
        waiting?.(one);
        waiting = null;
      });
    },
    async stop(id) {
      stopped.push(id);
    },
  };
  /** Start `i` (counted from 0), once the page has made it and, unless `slow`, has its id. */
  const nth = async (i: number): Promise<Started> => {
    const one = await new Promise<Started>((resolve) => {
      const check = (): void => {
        if (started.length > i) resolve(started[i]);
        else waiting = () => check();
      };
      check();
    });
    // The page's own wait on the id was queued before this one's: one more turn lets it run.
    await Promise.resolve();
    return one;
  };
  const next = () => nth(started.length);
  return { shell, started, stopped, next, nth };
}

/** The real session layer over a fake API that opens the workspaces' sessions, and an owner link around it. */
function owned(viewing: { shop: string; role: ShopRole } = { shop: SHOP_A.id, role: "owner" }) {
  const c = clock();
  const api = fakeApi();
  const served = serveShops(api, [SHOP_A, SHOP_B], {}, c.now);
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(c.now())), now: c.now });
  const shops = new ShopSessions(session, c.now);
  const link = {
    live: () => {},
    viewed: async () => viewing,
    roleAt: () => viewing.role,
    inShops: () => true,
    writeVia: (shop: string | null, path: string, body: unknown, through: Parameters<OwnerLink["writeVia"]>[3], signal?: AbortSignal) =>
      shops.writeVia(shop!, path, body, through, signal),
    departed: () => new Error("left"),
  } as unknown as OwnerLink;
  return { link, served, shops };
}

const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const piece = (text: string) => line({ type: "text", text });
const endLine = (outcome: string) => line({ type: "end", outcome });
const chat = { requestId: "buddy-0123456789abcdef", system: "You are Buddy.", messages: [{ role: "user" as const, text: "hello" }] };

/** Starts one streamed message, gathering the pieces said. */
function send(link: OwnerLink, shell: StreamShell, signal = new AbortController().signal) {
  const said: string[] = [];
  const ended = hostedLink(link, shell).stream!(chat, signal, (text) => said.push(text));
  return { said, ended };
}

describe("the allowance's answer, streamed through the shell", () => {
  it("goes once with the shown workspace's owner session and its request id, and each piece is said before the next comes", async () => {
    const { link } = owned();
    const f = fakeShell();
    const { said, ended } = send(link, f.shell);
    const s = await f.next();
    expect(s.url).toBe(`${ORIGIN}${HOSTED_STREAM_PATH}`);
    expect(s.bearer).toBe(shopToken(SHOP_A.id, "owner", 1));
    expect(JSON.parse(s.body)).toEqual(chat);
    s.emit({ event: "status", status: 200 });
    s.emit({ event: "text", text: piece("Hel") });
    await Promise.resolve();
    expect(said).toEqual(["Hel"]);
    s.emit({ event: "text", text: piece("lo") + endLine("done") });
    s.emit({ event: "end", how: "done" });
    expect(await ended).toEqual({ kind: "done" });
    expect(said).toEqual(["Hel", "lo"]);
    expect(f.started).toHaveLength(1);
    // The reader came to the end line, so the shell's request was let go of rather than left running.
    expect(f.stopped).toEqual([1]);
  });

  it("sends the same body and request id again only after a 401, with the workspace opened again, and says only the second's words", async () => {
    const { link, served, shops } = owned();
    // A session held from before, which the API has since ended: a session opened for this very request is not opened twice.
    await shops.read(SHOP_A.id, "/v1/approvals?state=open");
    const f = fakeShell();
    const { said, ended } = send(link, f.shell);
    const first = await f.next();
    served.refused.add(shopToken(SHOP_A.id, "owner", 1));
    const second = f.nth(1);
    first.emit({ event: "status", status: 401 });
    first.emit({ event: "text", text: '{"error":"unauthorized"}' });
    first.emit({ event: "end", how: "done" });
    const again = await second;
    expect(again.body).toBe(first.body);
    expect(again.bearer).toBe(shopToken(SHOP_A.id, "owner", 2));
    again.emit({ event: "status", status: 200 });
    again.emit({ event: "text", text: piece("Hi") + endLine("done") });
    again.emit({ event: "end", how: "done" });
    expect(await ended).toEqual({ kind: "done" });
    expect(said).toEqual(["Hi"]);
    expect(f.started).toHaveLength(2);
  });

  it("stops the shell's request once on Stop and says nothing that comes after it, and a second Stop does nothing", async () => {
    const { link } = owned();
    const f = fakeShell();
    const stop = new AbortController();
    const { said, ended } = send(link, f.shell, stop.signal);
    const s = await f.next();
    s.emit({ event: "status", status: 200 });
    s.emit({ event: "text", text: piece("one") });
    stop.abort();
    stop.abort();
    s.emit({ event: "text", text: piece("late") });
    s.emit({ event: "end", how: "stopped" });
    s.emit({ event: "text", text: piece("after the end") });
    expect(await ended).toEqual({ kind: "broken" });
    expect(said).toEqual(["one"]);
    expect(f.stopped).toEqual([1]);
  });

  it("stops a request whose id comes back after Stop as soon as it comes", async () => {
    const { link } = owned();
    const f = fakeShell({ slow: true });
    const stop = new AbortController();
    const { ended } = send(link, f.shell, stop.signal);
    const s = await f.next();
    stop.abort();
    expect(f.stopped).toEqual([]);
    s.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(f.stopped).toEqual([1]);
    s.emit({ event: "end", how: "stopped" });
    // Ended before its status: no answer was had, so what it used is not known.
    expect(await ended).toEqual({ kind: "unknown" });
  });

  it("sends nothing when Stop came before the request left", async () => {
    const { link } = owned();
    const f = fakeShell();
    const stop = new AbortController();
    stop.abort();
    const { ended } = send(link, f.shell, stop.signal);
    expect(await ended).toEqual({ kind: "refused", status: 0, code: "not_sent" });
    expect(f.started).toEqual([]);
  });

  it("reads each way a begun answer ends as itself, and only the API's end line as a whole answer", async () => {
    const cases: [string, StreamHow, unknown][] = [
      [piece("a") + endLine("cut"), "done", { kind: "cut" }],
      [piece("a"), "limit", { kind: "limit" }],
      [piece("a"), "idle", { kind: "broken" }],
      [piece("a"), "broken", { kind: "broken" }],
      // Closed cleanly but with no end line: not a whole answer.
      [piece("a"), "done", { kind: "broken" }],
      ["not json\n", "done", { kind: "broken" }],
    ];
    for (const [body, how, want] of cases) {
      const { link } = owned();
      const f = fakeShell();
      const { ended } = send(link, f.shell);
      const s = await f.next();
      s.emit({ event: "status", status: 200 });
      s.emit({ event: "text", text: body });
      s.emit({ event: "end", how });
      expect(await ended, `${body} ${how}`).toEqual(want);
    }
  });

  it("stops the request when a line passes the page's own limit, and reads it as the limit", async () => {
    const { link } = owned();
    const f = fakeShell();
    const { said, ended } = send(link, f.shell);
    const s = await f.next();
    s.emit({ event: "status", status: 200 });
    s.emit({ event: "text", text: piece("kept") });
    s.emit({ event: "text", text: "x".repeat(HOSTED_MAX_LINE_BYTES + 1) });
    expect(f.stopped).toEqual([1]);
    s.emit({ event: "end", how: "stopped" });
    expect(await ended).toEqual({ kind: "limit" });
    expect(said).toEqual(["kept"]);
  });

  it("stops a request the reader is done with even when its pieces came before its id", async () => {
    const { link } = owned();
    const f = fakeShell({ slow: true });
    const { ended } = send(link, f.shell);
    const s = await f.next();
    // The shell's events can overtake the command's own answer: the end line arrives while the id is still on its way.
    s.emit({ event: "status", status: 200 });
    s.emit({ event: "text", text: piece("a") + endLine("done") });
    expect(f.stopped).toEqual([]);
    s.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(f.stopped).toEqual([1]);
    s.emit({ event: "end", how: "stopped" });
    expect(await ended).toEqual({ kind: "done" });
  });

  it("reads a refusal's code, a second delivery included, and says no words of it", async () => {
    const { link } = owned();
    const f = fakeShell();
    const { said, ended } = send(link, f.shell);
    const s = await f.next();
    s.emit({ event: "status", status: 409 });
    s.emit({ event: "text", text: '{"error":"already_sent"}' });
    s.emit({ event: "end", how: "done" });
    expect(await ended).toEqual({ kind: "refused", status: 409, code: "already_sent" });
    expect(said).toEqual([]);
  });

  it("reads a request that ended before any answer, or that the shell refused, as unknown", async () => {
    for (const how of ["offline", "failed"] as const) {
      const { link } = owned();
      const f = fakeShell();
      const { ended } = send(link, f.shell);
      (await f.next()).emit({ event: "end", how });
      expect(await ended).toEqual({ kind: "unknown" });
    }
    const { link } = owned();
    expect(await send(link, fakeShell({ refuse: true }).shell).ended).toEqual({ kind: "unknown" });
  });

  it("refuses a helper's workspace with nothing started", async () => {
    const { link } = owned({ shop: SHOP_B.id, role: "helper" });
    const f = fakeShell();
    expect(await send(link, f.shell).ended).toEqual({ kind: "refused", status: 403, code: "owner_only" });
    expect(f.started).toEqual([]);
  });

  it("has no streamed road without a shell, so the chat answers whole", () => {
    const { link } = owned();
    expect(hostedLink(link, null).stream).toBeUndefined();
  });
});

describe("streamingFetch", () => {
  const post = { method: "POST" as const, headers: { authorization: "Bearer tok-1" }, body: "{}" };

  it("refuses with nothing started a request that is not a POST with a token and a body", async () => {
    const f = fakeShell();
    const fetch = streamingFetch(f.shell, new AbortController().signal, () => true, () => {});
    await expect(fetch(`${ORIGIN}${HOSTED_STREAM_PATH}`, { ...post, method: "GET" })).rejects.toBeInstanceOf(LinkDown);
    await expect(fetch(`${ORIGIN}${HOSTED_STREAM_PATH}`, { ...post, headers: {} })).rejects.toBeInstanceOf(LinkDown);
    await expect(fetch(`${ORIGIN}${HOSTED_STREAM_PATH}`, { method: "POST", headers: post.headers })).rejects.toBeInstanceOf(LinkDown);
    expect(f.started).toEqual([]);
  });

  it("keeps a refusal's body up to its limit and drops one character more", async () => {
    for (const extra of [0, 1]) {
      const f = fakeShell();
      const pending = streamingFetch(f.shell, new AbortController().signal, () => true, () => {})(`${ORIGIN}${HOSTED_STREAM_PATH}`, post);
      const s = await f.nth(0);
      s.emit({ event: "status", status: 400 });
      s.emit({ event: "text", text: "a".repeat(STREAM_REFUSAL_CHARS - 1) });
      s.emit({ event: "text", text: "b".repeat(1 + extra) });
      s.emit({ event: "end", how: "done" });
      const text = await (await pending).text();
      expect(text).toHaveLength(STREAM_REFUSAL_CHARS);
      expect(text.endsWith("b")).toBe(true);
    }
  });

  it("takes one status only, and tells the end once", async () => {
    const f = fakeShell();
    const ends: string[] = [];
    const pending = streamingFetch(f.shell, new AbortController().signal, () => true, (how) => ends.push(how))(`${ORIGIN}${HOSTED_STREAM_PATH}`, post);
    const s = await f.nth(0);
    s.emit({ event: "status", status: 200 });
    s.emit({ event: "status", status: 500 });
    s.emit({ event: "end", how: "done" });
    s.emit({ event: "end", how: "broken" });
    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("{}");
    expect(ends).toEqual(["done"]);
  });
});

describe("Buddy on the allowance, end to end to the shell", () => {
  /** A chat that records each piece shown and the end. */
  function chatOut() {
    const seen = { deltas: [] as string[], said: [] as string[], end: null as string | null };
    let done: () => void = () => {};
    const ended = new Promise<void>((r) => (done = r));
    const out = {
      step: (_e: string, f: { text?: unknown }) => seen.deltas.push(String(f.text)),
      say: (s: string) => seen.said.push(s),
      ask: () => {},
      question: () => {},
      withdrawn: () => {},
      end: (o: string) => {
        seen.end = o;
        done();
      },
    } as unknown as BuddyOut;
    return { seen, out, ended };
  }
  const turn = { key: "buddy", text: "hello", before: [], prompt: "You are Buddy." };

  it("shows each piece as it is written and the whole answer at the end, sent once with a request id of its own", async () => {
    const { link } = owned();
    const f = fakeShell();
    const c = chatOut();
    new HostedBuddy(() => hostedLink(link, f.shell)).send(turn, c.out);
    const s = await f.next();
    const sent = JSON.parse(s.body) as { requestId: string };
    expect(sent.requestId).toMatch(/^buddy-[0-9a-f-]{36}$/);
    s.emit({ event: "status", status: 200 });
    s.emit({ event: "text", text: piece("Hel") });
    expect(c.seen.deltas).toEqual(["Hel"]);
    expect(c.seen.end).toBeNull();
    s.emit({ event: "text", text: piece("lo") + endLine("done") });
    s.emit({ event: "end", how: "done" });
    await c.ended;
    expect(c.seen).toEqual({ deltas: ["Hel", "lo"], said: ["Hello"], end: "done" });
    expect(f.started).toHaveLength(1);
  });

  it("keeps what came of an answer the shell stopped at its limit and says so, never as a whole answer", async () => {
    const { link } = owned();
    const f = fakeShell();
    const c = chatOut();
    new HostedBuddy(() => hostedLink(link, f.shell)).send(turn, c.out);
    const s = await f.next();
    s.emit({ event: "status", status: 200 });
    s.emit({ event: "text", text: piece("Half") });
    s.emit({ event: "end", how: "limit" });
    await c.ended;
    expect(c.seen.said).toEqual([`Half\n\n${t("bai.h.limit")}`]);
    expect(c.seen.end).toBe("error");
  });

  it("stops the shell's request on Stop and shows nothing that comes after it", async () => {
    const { link } = owned();
    const f = fakeShell();
    const c = chatOut();
    const buddy = new HostedBuddy(() => hostedLink(link, f.shell));
    buddy.send(turn, c.out);
    const s = await f.next();
    s.emit({ event: "status", status: 200 });
    s.emit({ event: "text", text: piece("one") });
    buddy.interrupt("buddy");
    buddy.interrupt("buddy");
    s.emit({ event: "text", text: piece("late") });
    s.emit({ event: "end", how: "stopped" });
    await Promise.resolve();
    expect(f.stopped).toEqual([1]);
    expect(c.seen.deltas).toEqual(["one"]);
    expect(c.seen.said).toEqual([]);
  });
});
