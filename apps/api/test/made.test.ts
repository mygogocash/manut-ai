import { createExecutionContext, runInDurableObject, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { type Env } from "../src/index";
import { keepMade, type NewMade } from "../src/made";
import { MADE_PAGE, MADE_PAGE_BYTES, MAX_MADE, MAX_MADE_BYTES, MAX_SHEET_COLS, MAX_SHEET_ROWS, madeBytes } from "../src/made-store";
import { tenantDelete, tenantExport, tenantStub } from "../src/tenant-data";
import { asSession, auditEntries, bindings, joinHelper, linkedOwner, setupShop, type Shop } from "./people-fixtures";

// Item 237q2: what a member made and the app keeps (made-store.ts, made.ts; docs/pilot-api.md, "What the team made"). The
// producer's keep, once per attempt, with every body shape it takes and refuses and each limit plus one; the list a page at a
// time, newest first, cut by count and by bytes; who may read and who may change; a rename bound to the name the person saw;
// a delete only through its approval, consumed once; two workspaces apart; and export and deletion. The global fetch answers 599,
// so anything that tried to leave the Worker would fail the test that made it.

type Headers = { authorization: string };
type Item = { id: string; kind: string; name: string; member: string; taskId: string; bytes: number; createdAt: number;
  updatedAt: number; body: unknown };

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 })) as unknown as typeof fetch);
});
afterEach(() => { vi.restoreAllMocks(); });

async function send(headers: Partial<Headers>, path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`https://api.manut.test${path}`, {
    method, headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }), bindings as Env, ctx);
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: await response.json() as Record<string, any>, headers: response.headers };
}

let attempt = 0;
const page = (name = "Menu", text = "<h1>Somtam</h1>"): Omit<NewMade, "attemptId"> =>
  ({ member: "pim", taskId: "task-1", kind: "page", name, body: { format: "html", text } });
const sheet = (rows: string[][] = [["Dish", "Price"], ["Somtam", "60"]]): Omit<NewMade, "attemptId"> =>
  ({ member: "ton", taskId: "task-2", kind: "sheet", name: "Prices", body: { format: "rows", rows } });

async function kept(shop: Shop, made: Omit<NewMade, "attemptId">, attemptId = `att-${++attempt}`): Promise<Item> {
  const answer = await keepMade(bindings, shop.tenant, { ...made, attemptId });
  if (!answer.ok) throw new Error(`keep refused: ${answer.error}`);
  return answer.item as Item;
}

async function owned(name = "Northlight Studio"): Promise<{ shop: Shop; owner: Headers }> {
  const shop = await setupShop(name);
  return { shop, owner: (await linkedOwner(shop)).headers };
}

const listOf = (headers: Partial<Headers>, query = "") => send(headers, `/v1/made${query}`);

function madeKeys(shop: Shop): Promise<string[]> {
  return runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
    [...(await state.storage.list()).keys()].filter((key) => key.startsWith("made")));
}

/// The removal's three steps as the desktop sends them, the owner answering `approve`.
async function removal(owner: Headers, item: { id: string; name: string }, approve = true) {
  const opened = await send(owner, "/v1/made/removal", { id: item.id, name: item.name });
  if (opened.status !== 200) return { opened, removed: null };
  const request = opened.body.request as { id: string; revision: number; detail: Record<string, unknown> };
  const decided = await send(owner, "/v1/made/removal/decision", { approval: request.id, seenRevision: request.revision, approve });
  expect(decided.status).toBe(200);
  return { opened, request, removed: await send(owner, "/v1/made/remove", { id: item.id, approval: request.id }) };
}

describe("keeping what a member made", () => {
  it("keeps a page and a sheet once per attempt, and a second delivery answers the item already kept", async () => {
    const { shop } = await owned();
    const first = await keepMade(bindings, shop.tenant, { ...page("  Menu  "), attemptId: "att-once" });
    expect(first).toEqual({ ok: true, again: false, item: { id: expect.stringMatching(/^made-/), kind: "page", name: "Menu",
      member: "pim", taskId: "task-1", bytes: madeBytes({ format: "html", text: "<h1>Somtam</h1>" }), createdAt: expect.any(Number),
      updatedAt: expect.any(Number), body: { format: "html", text: "<h1>Somtam</h1>" } } });
    const again = await keepMade(bindings, shop.tenant, { ...page("Another name", "other"), attemptId: "att-once" });
    expect(again).toEqual({ ok: true, again: true, item: (first as { item: unknown }).item });
    await kept(shop, sheet());
    await kept(shop, { ...page("Notes"), body: { format: "markdown", text: "# Notes" } });
    expect(((await madeKeys(shop)).filter((key) => key.startsWith("made:")))).toHaveLength(3);
    const entries = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "made.kept");
    expect(entries).toHaveLength(3);
    expect(JSON.stringify(entries)).not.toContain("Menu");
    expect(JSON.stringify(entries)).not.toContain("Somtam");
  });

  it("refuses every body shape it does not take, and each limit plus one, keeping nothing", async () => {
    const { shop } = await owned();
    const refusal = async (made: Record<string, unknown>) => {
      const answer = await keepMade(bindings, shop.tenant, { ...page(), attemptId: `att-${++attempt}`, ...made } as NewMade);
      return answer.ok ? "kept" : answer.error;
    };
    expect(await refusal({ body: { format: "html", text: "   " } })).toBe("invalid_body");
    expect(await refusal({ body: { format: "html", text: "a\u0000b" } })).toBe("invalid_body");
    expect(await refusal({ body: { format: "rows", rows: [["a"]] } })).toBe("invalid_body");
    expect(await refusal({ body: { format: "html", text: "a", extra: 1 } })).toBe("invalid_body");
    expect(await refusal({ body: "<h1>a</h1>" })).toBe("invalid_body");
    expect(await refusal({ kind: "sheet", body: { format: "html", text: "a" } })).toBe("invalid_body");
    expect(await refusal({ kind: "sheet", body: { format: "rows", rows: [] } })).toBe("invalid_body");
    expect(await refusal({ kind: "sheet", body: { format: "rows", rows: [[]] } })).toBe("invalid_body");
    expect(await refusal({ kind: "sheet", body: { format: "rows", rows: [["a", 1]] } })).toBe("invalid_body");
    expect(await refusal({ kind: "sheet", body: { format: "rows", rows: Array.from({ length: MAX_SHEET_ROWS + 1 }, () => ["a"]) } }))
      .toBe("invalid_body");
    expect(await refusal({ kind: "sheet", body: { format: "rows", rows: [Array.from({ length: MAX_SHEET_COLS + 1 }, () => "a")] } }))
      .toBe("invalid_body");
    expect(await refusal({ kind: "file" })).toBe("invalid_request");
    expect(await refusal({ name: "" })).toBe("invalid_request");
    expect(await refusal({ name: "a".repeat(121) })).toBe("invalid_request");
    expect(await refusal({ name: "two\nlines" })).toBe("invalid_request");
    expect(await refusal({ member: "Pim!" })).toBe("invalid_request");
    expect(await refusal({ taskId: "" })).toBe("invalid_request");
    // The size cap counts the body as JSON: `{"format":"html","text":"…"}` is 27 bytes around the text.
    const at = MAX_MADE_BYTES - madeBytes({ format: "html", text: "" });
    expect(await refusal({ body: { format: "html", text: "x".repeat(at + 1) } })).toBe("too_large");
    expect(await madeKeys(shop)).toEqual([]);
    expect(await refusal({ body: { format: "html", text: "x".repeat(at) } })).toBe("kept");
    expect(await refusal({ kind: "sheet", body: { format: "rows", rows: [Array.from({ length: MAX_SHEET_COLS }, () => "a")] } }))
      .toBe("kept");
    expect(await refusal({ name: "a".repeat(120) })).toBe("kept");
  });

  it("keeps at most MAX_MADE items a workspace, and refuses the next one", async () => {
    const { shop } = await owned();
    for (let i = 0; i < MAX_MADE; i++) await kept(shop, page(`Page ${i}`, "a"));
    const over = await keepMade(bindings, shop.tenant, { ...page("One more"), attemptId: `att-${++attempt}` });
    expect(over).toEqual({ ok: false, error: "too_many", status: 409 });
    expect((await madeKeys(shop)).filter((key) => key.startsWith("made:"))).toHaveLength(MAX_MADE);
  });
});

describe("listing what the team made", () => {
  it("answers the owner newest first, MADE_PAGE at a time, with what each holds", async () => {
    const { shop, owner } = await owned();
    const all: Item[] = [];
    for (let i = 0; i <= MADE_PAGE; i++) all.push(await kept(shop, page(`Page ${i}`, `text ${i}`)));
    const first = await listOf(owner);
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toBe("no-store");
    const newest = [...all].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1));
    expect(first.body.items.map((item: Item) => item.id)).toEqual(newest.slice(0, MADE_PAGE).map((item) => item.id));
    expect(first.body.items[0]).toEqual(newest[0]);
    const last = newest[MADE_PAGE - 1]!;
    expect(first.body.next).toEqual({ at: last.createdAt, id: last.id });
    const second = await listOf(owner, `?at=${last.createdAt}&id=${last.id}`);
    expect(second.body).toEqual({ items: [newest[MADE_PAGE]], next: null });
  });

  it("stops a page before MADE_PAGE_BYTES, with at least one item, and reads on from there", async () => {
    const { shop, owner } = await owned();
    const big = "x".repeat(MAX_MADE_BYTES - 1024);
    for (let i = 0; i < 9; i++) await kept(shop, page(`Big ${i}`, big));
    const perItem = madeBytes({ format: "html", text: big });
    const fits = Math.floor(MADE_PAGE_BYTES / perItem);
    expect(fits).toBeLessThan(9);
    const first = await listOf(owner);
    expect(first.body.items).toHaveLength(fits);
    const next = first.body.next as { at: number; id: string };
    const second = await listOf(owner, `?at=${next.at}&id=${next.id}`);
    expect(second.body.items).toHaveLength(9 - fits);
    expect(second.body.next).toBeNull();
  });

  it("refuses a half cursor or one that is not an id, and a query it does not know", async () => {
    const { owner } = await owned();
    expect((await listOf(owner, "?at=1")).body).toEqual({ error: "invalid_request" });
    expect((await listOf(owner, "?at=1&id=a%2Fb")).status).toBe(400);
    // A draft's id from the desktop's merged list is a cursor too: only compared, never looked up.
    expect((await listOf(owner, "?at=1&id=t1%3Adraft")).body).toEqual({ items: [], next: null });
    expect((await listOf(owner, "?at=-1&id=made-000000000-000-00000000")).status).toBe(400);
    expect((await listOf(owner, "?tenant=other")).status).toBe(400);
    expect((await listOf(owner)).body).toEqual({ items: [], next: null });
  });

  it("answers a helper only once the owner lets them see chats, and never lets a helper change anything", async () => {
    const { shop, owner } = await owned();
    const item = await kept(shop, page());
    const mint = await joinHelper(shop, "Mint");
    expect(await listOf(mint.headers)).toMatchObject({ status: 403, body: { error: "owner_only" } });
    expect((await asSession(owner, "POST", "/v1/people/access", { helperId: mint.id, access: "chats", on: true })).status).toBe(200);
    expect((await listOf(mint.headers)).body.items.map((one: Item) => one.id)).toEqual([item.id]);
    expect(await send(mint.headers, "/v1/made/rename", { id: item.id, name: "Mine", was: "Menu" }))
      .toMatchObject({ status: 403, body: { error: "owner_only" } });
    expect(await send(mint.headers, "/v1/made/removal", { id: item.id, name: "Menu" }))
      .toMatchObject({ status: 403, body: { error: "owner_only" } });
    expect(await send(mint.headers, "/v1/made/remove", { id: item.id, approval: "x" }))
      .toMatchObject({ status: 403, body: { error: "owner_only" } });
    expect((await listOf(owner)).body.items[0]).toEqual(item);
    expect(await send({}, "/v1/made")).toMatchObject({ status: 401 });
    expect(await send(owner, "/v1/made", {}, "POST")).toMatchObject({ status: 405 });
  });

  it("keeps two workspaces apart: one never lists, renames or deletes the other's", async () => {
    const a = await owned("Northlight Studio");
    const b = await owned("Cafe Lek");
    const item = await kept(a.shop, page());
    expect((await listOf(b.owner)).body.items).toEqual([]);
    expect(await send(b.owner, "/v1/made/rename", { id: item.id, name: "Taken", was: "Menu" }))
      .toMatchObject({ status: 404, body: { error: "not_found" } });
    expect(await send(b.owner, "/v1/made/removal", { id: item.id, name: "Menu" }))
      .toMatchObject({ status: 404, body: { error: "not_found" } });
    const opened = (await send(a.owner, "/v1/made/removal", { id: item.id, name: "Menu" })).body.request as { id: string; revision: number };
    expect((await send(b.owner, "/v1/made/removal/decision", { approval: opened.id, seenRevision: opened.revision, approve: true })).status)
      .toBe(404);
    expect((await send(b.owner, "/v1/made/remove", { id: item.id, approval: opened.id })).status).toBe(404);
    expect((await listOf(a.owner)).body.items.map((one: Item) => one.id)).toEqual([item.id]);
  });
});

describe("renaming", () => {
  it("changes only the name, once, bound to the name the person saw", async () => {
    const { shop, owner } = await owned();
    const item = await kept(shop, page());
    const renamed = await send(owner, "/v1/made/rename", { id: item.id, name: "  Lunch menu ", was: "Menu" });
    expect(renamed.body).toEqual({ id: item.id, name: "Lunch menu", updatedAt: expect.any(Number) });
    const listed = (await listOf(owner)).body.items[0] as Item;
    expect(listed).toEqual({ ...item, name: "Lunch menu", updatedAt: renamed.body.updatedAt });
    // A late rename from the name before is refused, so it cannot undo the newer one.
    expect(await send(owner, "/v1/made/rename", { id: item.id, name: "Old idea", was: "Menu" }))
      .toMatchObject({ status: 409, body: { error: "made_changed" } });
    // The same rename again changes nothing and is answered as done.
    expect((await send(owner, "/v1/made/rename", { id: item.id, name: "Lunch menu", was: "Menu" })).status).toBe(200);
    expect((await auditEntries(shop.tenant)).filter((entry) => entry.action === "made.renamed")).toHaveLength(1);
  });

  it("takes a name by the one rule a keep takes, and refuses the rest before anything is read", async () => {
    const { shop, owner } = await owned();
    const item = await kept(shop, page());
    const rename = (name: unknown) => send(owner, "/v1/made/rename", { id: item.id, name, was: "Menu" });
    expect((await rename("")).body).toEqual({ error: "invalid_name" });
    expect((await rename("   ")).body).toEqual({ error: "invalid_name" });
    expect((await rename("a".repeat(121))).body).toEqual({ error: "invalid_name" });
    expect((await rename("two\nlines")).body).toEqual({ error: "invalid_name" });
    expect((await rename(7)).body).toEqual({ error: "invalid_name" });
    expect((await send(owner, "/v1/made/rename", { id: item.id, name: "a" })).body).toEqual({ error: "invalid_request" });
    expect((await send(owner, "/v1/made/rename", { id: item.id, name: "a", was: "Menu", tenant: "x" })).body)
      .toEqual({ error: "invalid_request" });
    expect((await send(owner, "/v1/made/rename", { id: "art-1", name: "a", was: "Menu" })).body).toEqual({ error: "invalid_request" });
    expect((await rename("a".repeat(120))).status).toBe(200);
  });
});

describe("deleting through the removal ask", () => {
  it("deletes only after the owner's yes to that exact item, once, and a late keep never brings it back", async () => {
    const { shop, owner } = await owned();
    const item = await keepMade(bindings, shop.tenant, { ...page(), attemptId: "att-gone" });
    const target = (item as { item: Item }).item;
    const other = await kept(shop, sheet());
    const done = await removal(owner, target);
    expect(done.request!.detail).toMatchObject({ action: "made.remove", tenant: shop.tenant, madeId: target.id, name: "Menu" });
    expect(done.removed!.body).toEqual({ id: target.id });
    expect((await listOf(owner)).body.items.map((one: Item) => one.id)).toEqual([other.id]);
    // The same yes again is spent.
    expect(await send(owner, "/v1/made/remove", { id: target.id, approval: done.request!.id }))
      .toMatchObject({ status: 409, body: { error: "approval_consumed" } });
    // The attempt's keep delivered again finds it deleted and leaves it so.
    expect(await keepMade(bindings, shop.tenant, { ...page(), attemptId: "att-gone" })).toEqual({ ok: true, item: null, again: true });
    expect((await listOf(owner)).body.items).toHaveLength(1);
    const entries = (await auditEntries(shop.tenant)).filter((entry) => entry.action === "made.removed");
    expect(entries).toEqual([expect.objectContaining({ subject: { madeId: target.id }, outcome: "ok" })]);
    // The spent ask keeps no name.
    const stored = await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      [...(await state.storage.list({ prefix: "made-removal:" })).values()]);
    expect(JSON.stringify(stored)).not.toContain("Menu");
  });

  it("blanks the name in every ask opened for the item, abandoned ones too, keeping their decisions", async () => {
    const { shop, owner } = await owned();
    const item = await kept(shop, page());
    const abandoned = (await send(owner, "/v1/made/removal", { id: item.id, name: "Menu" })).body.request as { id: string; revision: number };
    await send(owner, "/v1/made/removal/decision", { approval: abandoned.id, seenRevision: abandoned.revision, approve: false });
    await send(owner, "/v1/made/removal", { id: item.id, name: "Menu" });
    expect((await removal(owner, { id: item.id, name: "Menu" })).removed!.status).toBe(200);
    const stored = await runInDurableObject(tenantStub(bindings, shop.tenant), async (_instance, state) =>
      [...(await state.storage.list({ prefix: "made-removal:" })).values()]);
    expect(stored).toHaveLength(3);
    expect(JSON.stringify(stored)).not.toContain("Menu");
    // The abandoned ask's no is still recorded: a repeat hears it, with its decision.
    expect(await send(owner, "/v1/made/removal/decision", { approval: abandoned.id, seenRevision: abandoned.revision, approve: true }))
      .toMatchObject({ status: 409, body: { error: "already_decided", decision: { optionId: "keep" } } });
  });

  it("refuses without a yes, after a no, for another item, and once the name changed after the ask", async () => {
    const { shop, owner } = await owned();
    const item = await kept(shop, page());
    const other = await kept(shop, page("Other"));
    // No ask at all, then an ask not yet answered.
    expect((await send(owner, "/v1/made/remove", { id: item.id, approval: "nope" })).status).toBe(404);
    const opened = (await send(owner, "/v1/made/removal", { id: item.id, name: "Menu" })).body.request as { id: string; revision: number };
    expect(await send(owner, "/v1/made/remove", { id: item.id, approval: opened.id }))
      .toMatchObject({ status: 409, body: { error: "approval_required" } });
    // The ask names one item: it deletes no other.
    expect((await send(owner, "/v1/made/removal/decision", { approval: opened.id, seenRevision: opened.revision, approve: true })).status)
      .toBe(200);
    expect(await send(owner, "/v1/made/remove", { id: other.id, approval: opened.id }))
      .toMatchObject({ status: 409, body: { error: "approval_mismatch" } });
    // Renamed between the yes and the delete: the yes was for "Menu", which is no longer what the item is called.
    expect((await send(owner, "/v1/made/rename", { id: item.id, name: "Renamed", was: "Menu" })).status).toBe(200);
    expect(await send(owner, "/v1/made/remove", { id: item.id, approval: opened.id }))
      .toMatchObject({ status: 409, body: { error: "made_changed" } });
    // An ask opened for a name that is not the item's now is refused.
    expect(await send(owner, "/v1/made/removal", { id: item.id, name: "Menu" }))
      .toMatchObject({ status: 409, body: { error: "made_changed" } });
    const declined = await removal(owner, { id: item.id, name: "Renamed" }, false);
    expect(declined.removed).toMatchObject({ status: 409, body: { error: "approval_declined" } });
    expect((await listOf(owner)).body.items).toHaveLength(2);
  });
});

describe("export and deletion", () => {
  it("exports every item with what it holds, and deletion wipes them all and leaves another workspace's", async () => {
    const { shop, owner } = await owned();
    const item = await kept(shop, sheet());
    await send(owner, "/v1/made/removal", { id: item.id, name: "Prices" });
    const other = await owned("Cafe Lek");
    await kept(other.shop, page());
    const exported = (await (await tenantExport(bindings, shop.tenant)).json()) as { made: Record<string, unknown>[] };
    expect(exported.made).toEqual([{ ...item, attemptId: expect.any(String) }]);
    expect((await tenantDelete(bindings, shop.tenant)).status).toBe(200);
    expect(await madeKeys(shop)).toEqual([]);
    expect((await listOf(other.owner)).body.items).toHaveLength(1);
  });
});
