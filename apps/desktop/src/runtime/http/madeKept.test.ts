// What the API keeps of what the team made, on the connected runtime (item 237q2; runtime/http/made.ts, apps/api/src/made.ts): the
// list read with the workspace's session and merged with the drafts a page at a time, an older API that keeps none, a helper who
// may not see chats, a read that failed (never an empty list), and the owner's rename and removal ask, each sending exactly what it
// names, once, and refused for a helper's workspace with nothing sent.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { MADE_PAGE, type MadeItem } from "../made";
import { OpError } from "../opError";
import { ShopCache } from "./cache";
import type { OwnerLink } from "./connections";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { cursorAfter, cursorOf, keptItem, madePage } from "./made";
import { ApiSession } from "./session";
import type { ShopAnswer } from "./shops";
import type { ShopSnapshot, ShopTask } from "./shop";
import { fakeApi, memoryCacheStore, memoryVault, ORIGIN, serveShops, SHOP_A, SHOP_B, shopToken, storedSession, T0, useMicrotaskCrypto, type FakeApi } from "./testkit";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
const ID = (n: number) => `made-${String(n).padStart(9, "0")}-000-0000000${n % 10}`;
const kept = (n: number, over: Record<string, unknown> = {}) => ({ id: ID(n), kind: "page", name: `Page ${n}`, member: "pim", taskId: `task-${n}`,
  bytes: 10, createdAt: NOW - n * 1000, updatedAt: NOW - n * 1000, body: { format: "html", text: `<h1>${n}</h1>` }, ...over });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
});
afterEach(() => {
  vi.useRealTimers();
});

async function opened() {
  const api = fakeApi();
  serveShops(api, [SHOP_A, SHOP_B], {}, () => NOW);
  const cache = new ShopCache(memoryCacheStore());
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const rt = new HttpRuntime(new HttpHost({ session, cache }));
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>;
  return { api, req };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);
const madeCalls = (api: FakeApi) => api.calls.filter((c) => c.path.startsWith("/v1/made")).map((c) => [c.method, new URL(c.url).pathname + new URL(c.url).search, c.bearer, c.body]);

describe("listing what the API keeps", () => {
  it("lists the owner's kept pages as Done, changeable, with Manut's chat and the job; the next page names the cursor", async () => {
    const { api, req } = await opened();
    api.on("GET", "/v1/made", { status: 200, json: { items: [kept(1), kept(2, { kind: "sheet", body: { format: "rows", rows: [["a", "b"]] } })], next: { at: NOW - 2000, id: ID(2) } } },
      { status: 200, json: { items: [kept(3)], next: null } });
    const first = await req("made.list", {});
    expect(first.shop).toBe(SHOP_A.id);
    expect(first.missing).toEqual([]);
    expect(first.items).toEqual([
      { id: ID(1), kind: "page", title: "Page 1", who: "pim", at: (NOW - 1000) / 1000, status: "done", body: { format: "html", text: "<h1>1</h1>" },
        chat: { bot: "buddy", job: "task-1" }, changeable: true },
      expect.objectContaining({ id: ID(2), kind: "sheet", body: { format: "rows", rows: [["a", "b"]] } }),
    ]);
    expect(first.next).toBe(`${NOW - 2000}:${ID(2)}`);
    const second = await req("made.list", { after: first.next });
    expect(second.items.map((i: MadeItem) => i.id)).toEqual([ID(3)]);
    expect(second.next).toBeNull();
    expect(madeCalls(api)).toEqual([
      ["GET", "/v1/made", OWNER_A, undefined],
      ["GET", `/v1/made?at=${NOW - 2000}&id=${ID(2)}`, OWNER_A, undefined],
    ]);
  });

  it("names pages and sheets as kept nowhere when the API is older than the store", async () => {
    const { req } = await opened();
    const r = await req("made.list", {});
    expect(r).toMatchObject({ items: [], next: null, missing: ["page", "sheet"] });
  });

  it("lists nothing kept, changeable or not, for a helper the owner does not let see chats", async () => {
    const { api, req } = await opened();
    api.on("GET", "/v1/made", { status: 403, json: { error: "owner_only" } });
    await req("shops.switch", { shop: SHOP_B.id });
    expect(await req("made.list", {})).toMatchObject({ shop: SHOP_B.id, items: [], next: null, missing: [] });
  });

  it("says a helper's kept items are theirs to see and not to change", async () => {
    const { api, req } = await opened();
    api.on("GET", "/v1/made", { status: 200, json: { items: [kept(1)], next: null } });
    await req("shops.switch", { shop: SHOP_B.id });
    const r = await req("made.list", {});
    expect(r.items[0].changeable).toBeUndefined();
  });

  it("fails a read that failed, in words, rather than answer an empty list", async () => {
    const { api, req } = await opened();
    api.on("GET", "/v1/made", { status: 503, json: { error: "made_unavailable" } });
    expect(await refusal(req("made.list", {}))).toEqual({ code: "unavailable", message: t("made.err.read") });
    api.on("GET", "/v1/made", { status: 200, json: { items: "nope" } });
    expect((await refusal(req("made.list", {})))?.code).toBe("unavailable");
  });
});

describe("merging the drafts and the kept items a page at a time", () => {
  const T = NOW;
  const task = (n: number, at: number): ShopTask => ({ id: `t${n}`, title: `Post ${n}`, objective: "", state: "draft", createdAt: at, updatedAt: at,
    actions: [], attempts: [], draft: { member: "pim", job: "post", text: `post ${n}`, at }, raw: null });
  const snap = (tasks: ShopTask[]): ShopSnapshot => ({ tasks, approvals: [], schedules: [], attention: [], attentionOff: false, unreadable: [], readAt: T,
    viewing: SHOP_A.id, shops: [{ shop: { ...SHOP_A, role: "owner" } as never, approvals: [] }] } as unknown as ShopSnapshot);
  /** A link whose list answers from `all`, newest first, `page` at a time after the cursor, as the API does. */
  function link(all: ReturnType<typeof kept>[], page: number): OwnerLink & { reads: string[] } {
    const reads: string[] = [];
    const sorted = [...all].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
    return {
      reads,
      live() {},
      viewed: async () => null,
      roleAt: () => "owner",
      inShops: () => true,
      read: async (_shop, path): Promise<ShopAnswer> => {
        reads.push(path);
        const q = new URL(path, "https://x").searchParams;
        const at = q.get("at");
        const id = q.get("id");
        const from = at === null ? 0 : sorted.findIndex((r) => r.createdAt < Number(at) || (r.createdAt === Number(at) && r.id > id!));
        const rest = from < 0 ? [] : sorted.slice(from);
        const items = rest.slice(0, page);
        const last = items[items.length - 1];
        return { kind: "ok", status: 200, json: { items, next: rest.length > page && last ? { at: last.createdAt, id: last.id } : null } };
      },
      write: async () => ({ kind: "offline" }),
      put: async () => ({ kind: "offline" }),
      writeOnce: async () => ({ kind: "offline" }),
      writeVia: async () => ({ kind: "offline" }),
      departed: () => new OpError("left", "left"),
    } as OwnerLink & { reads: string[] };
  }

  it("lists every item of both sources once, newest first, however the pages fall", async () => {
    const all = Array.from({ length: 7 }, (_, i) => kept(i * 2 + 1));
    const tasks = Array.from({ length: 6 }, (_, i) => task(i, NOW - (i * 2 + 2) * 1000));
    const want = [...all.map((k) => k.id), ...tasks.map((x) => `${x.id}:draft`)];
    for (const page of [1, 2, 3, 50]) {
      const seen: string[] = [];
      let after: string | null = null;
      for (let guard = 0; guard < 40; guard++) {
        const r = await madePage(snap(tasks), NOW, link(all, page), after);
        seen.push(...r.items.map((i) => i.id));
        if (r.next === null) break;
        after = r.next;
      }
      expect(new Set(seen).size, `page ${page}`).toBe(seen.length);
      expect([...seen].sort(), `page ${page}`).toEqual([...want].sort());
      const ats = seen.map((id) => (id.startsWith("made-") ? all.find((k) => k.id === id)!.createdAt : tasks.find((x) => `${x.id}:draft` === id)!.draft!.at!));
      expect(ats, `page ${page}`).toEqual([...ats].sort((a, b) => b - a));
    }
  });

  it("holds at most MADE_PAGE items a page, the drafts included", async () => {
    const tasks = Array.from({ length: MADE_PAGE + 1 }, (_, i) => task(i, NOW - (i + 1) * 1000));
    const r = await madePage(snap(tasks), NOW, link([], 50), null);
    expect(r.items).toHaveLength(MADE_PAGE);
    expect(r.next).toBe(cursorAfter(r.items[MADE_PAGE - 1]));
  });

  it("reads a cursor only as it wrote one, and a kept item only whole", () => {
    expect(cursorOf("123:made-1")).toEqual({ ms: 123, id: "made-1" });
    for (const bad of [null, "", "abc", "12:", ":x", "1:a/b", "-1:x", "1:" + "x".repeat(201)]) expect(cursorOf(bad), String(bad)).toBeNull();
    expect(keptItem(kept(1), false)?.changeable).toBeUndefined();
    for (const bad of [{ kind: "post" }, { body: { format: "rows", rows: [[1]] } }, { body: { format: "pdf", text: "x" } }, { createdAt: "1" }, { id: "a/b" }]) {
      expect(keptItem(kept(1, bad), true), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe("renaming and the removal ask", () => {
  function serveRemoval(api: FakeApi, detail: Record<string, unknown> = {}) {
    const request = { id: "made-removal-1", kind: "command", revision: 1, createdAt: NOW, expiresAt: NOW + 600_000,
      detail: { action: "made.remove", tenant: SHOP_A.id, shopName: SHOP_A.name, madeId: ID(1), name: "Page 1", ...detail },
      options: [{ id: "remove", label: "Delete", effect: "approve" }, { id: "keep", label: "Cancel", effect: "decline" }],
    };
    api.on("POST", "/v1/made/removal", { status: 200, json: { request } });
    api.on("POST", "/v1/made/removal/decision", (call) => ({ status: 200, json: { decision: {
      requestId: request.id, optionId: (call.body as { approve: boolean }).approve ? "remove" : "keep", seenRevision: 1,
      decidedBy: "owner-account", role: "owner", decidedAt: NOW,
    } } }));
    api.on("POST", "/v1/made/remove", { status: 200, json: { id: ID(1) } });
  }

  it("renames with exactly the name and the name the person saw, and refuses a bad name with nothing sent", async () => {
    const { api, req } = await opened();
    api.on("POST", "/v1/made/rename", { status: 200, json: { id: ID(1), name: "Lunch", updatedAt: NOW } });
    expect(await req("made.rename", { shop: SHOP_A.id, id: ID(1), name: "  Lunch ", was: "Page 1" })).toEqual({ id: ID(1), name: "Lunch" });
    expect(madeCalls(api)).toEqual([["POST", "/v1/made/rename", OWNER_A, { id: ID(1), name: "Lunch", was: "Page 1" }]]);
    for (const name of ["", "   ", "a".repeat(121), "two\nlines"]) {
      expect((await refusal(req("made.rename", { shop: SHOP_A.id, id: ID(1), name, was: "Page 1" })))?.code).toBe("invalid_name");
    }
    expect((await refusal(req("made.rename", { shop: SHOP_B.id, id: ID(1), name: "Mine", was: "Page 1" })))?.code).toBe("owner_only");
    expect((await refusal(req("made.rename", { shop: "pilot:nowhere", id: ID(1), name: "Mine", was: "Page 1" })))?.code).toBe("not_found");
    expect(api.to("POST", "/v1/made/rename")).toHaveLength(1);
    api.on("POST", "/v1/made/rename", { status: 409, json: { error: "made_changed" } });
    expect(await refusal(req("made.rename", { shop: SHOP_A.id, id: ID(1), name: "Again", was: "Page 1" })))
      .toEqual({ code: "made_changed", message: t("made.err.changed") });
  });

  it("opens an exact ask, deletes only after its yes, and spends that yes once", async () => {
    const { api, req } = await opened();
    serveRemoval(api);
    const approval = await req("made.removal", { shop: SHOP_A.id, id: ID(1), name: "Page 1" });
    expect((await refusal(req("made.remove", { ask: approval.id })))?.code).toBe("not_settled");
    await req("made.removalDecision", { approval, approve: true });
    expect(await req("made.remove", { ask: approval.id })).toEqual({ id: ID(1) });
    expect((await refusal(req("made.remove", { ask: approval.id })))?.code).toBe("not_settled");
    expect(madeCalls(api)).toEqual([
      ["POST", "/v1/made/removal", OWNER_A, { id: ID(1), name: "Page 1" }],
      ["POST", "/v1/made/removal/decision", OWNER_A, { approval: approval.id, seenRevision: 1, approve: true }],
      ["POST", "/v1/made/remove", OWNER_A, { id: ID(1), approval: approval.id }],
    ]);
  });

  it("settles the ask from the recorded yes when a repeat of a lost yes hears already_decided, and not from a recorded no", async () => {
    const { api, req } = await opened();
    serveRemoval(api);
    const approval = await req("made.removal", { shop: SHOP_A.id, id: ID(1), name: "Page 1" });
    const recorded = (optionId: string) => ({ requestId: approval.id, optionId, seenRevision: 1, decidedBy: "owner-account", role: "owner", decidedAt: NOW });
    api.on("POST", "/v1/made/removal/decision", { status: 409, json: { error: "already_decided", decision: recorded("keep") } });
    expect((await refusal(req("made.removalDecision", { approval, approve: true })))?.code).toBe("already_decided");
    expect((await refusal(req("made.remove", { ask: approval.id })))?.code).toBe("not_settled");
    api.on("POST", "/v1/made/removal/decision", { status: 409, json: { error: "already_decided", decision: recorded("remove") } });
    expect(await req("made.removalDecision", { approval, approve: true })).toEqual({});
    expect(await req("made.remove", { ask: approval.id })).toEqual({ id: ID(1) });
  });

  it("refuses an ask that names another item, name or workspace, a no, and a helper's workspace with nothing sent", async () => {
    const { api, req } = await opened();
    for (const detail of [{ madeId: ID(2) }, { name: "Other" }, { tenant: SHOP_B.id }, { action: "artifact.remove" }]) {
      serveRemoval(api, detail);
      expect((await refusal(req("made.removal", { shop: SHOP_A.id, id: ID(1), name: "Page 1" })))?.code).toBe("unavailable");
    }
    serveRemoval(api);
    const approval = await req("made.removal", { shop: SHOP_A.id, id: ID(1), name: "Page 1" });
    await req("made.removalDecision", { approval, approve: false });
    expect((await refusal(req("made.remove", { ask: approval.id })))?.code).toBe("not_settled");
    expect((await refusal(req("made.removal", { shop: SHOP_B.id, id: ID(1), name: "Page 1" })))?.code).toBe("owner_only");
    expect(api.to("POST", "/v1/made/removal")).toHaveLength(5);
    expect(api.to("POST", "/v1/made/remove")).toHaveLength(0);
  });
});
