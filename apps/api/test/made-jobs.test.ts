import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/index";
import type { JobFlags } from "../src/job-flow";
import { startAttempt, workerPort } from "../src/job-flow";
import {
  cutToBytes,
  MAX_MADE_NAME,
  MAX_PAGE_BYTES,
  MAX_SHEET_CELL_CHARS,
  madeNameOf,
  PAGE_CUT_NOTICE,
  pageFromAnswer,
  sheetFromAnswer,
  titleOfPage,
} from "../src/made-jobs";
import { MAX_SHEET_COLS, MAX_SHEET_ROWS } from "../src/made-store";
import type { ChatRequest, ModelProvider } from "../src/model-provider";
import type { DraftJSON } from "../src/task-object";
import { tenantCall } from "../src/tenant-data";
import { jobToRedo, runWorker, type WorkerJob, type WorkerMember } from "../src/workers";
import { trustedTaskPut } from "./authenticated-fixtures";
import { asSession, bindings, joinHelper, linkedOwner, setupShop, type Shop } from "./people-fixtures";

// Item 237q3: the first member jobs that make a page or a sheet (made-jobs.ts, workers.ts, job-flow.ts `keepMade`;
// docs/decisions/237q3-made-by-members.md). Pim's page and Ton's price list, each kept privately in the workspace's Library
// once per attempt, end to end in real workerd with a model provider that answers what each test says; every limit plus one;
// a handler run twice keeping one item; two workspaces apart; and nothing private in a log. The global fetch answers 599, so
// anything that tried to leave the Worker would fail the test that made it.

const flowEnv = { ...bindings, MODEL_PROVIDER: "stand-in" } as Env & { MODEL_PROVIDER: string };
const on: JobFlags = async () => ({ officeCloud: true, officeExternalWrites: true });
const OPS = { kind: "operator", email: "ops@manut.test" } as const;

type Item = { id: string; kind: string; name: string; member: string; taskId: string; body: unknown };

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation((async () =>
    Response.json({ error: "unexpected_outbound_call" }, { status: 599 })) as unknown as typeof fetch);
});
afterEach(() => { vi.restoreAllMocks(); });

/// A provider that answers `text` to every call, as the gateway's providers do, and keeps what it was sent.
function answering(text: string, stopReason = "end_turn"): { provider: ModelProvider; requests: ChatRequest[] } {
  const requests: ChatRequest[] = [];
  return { requests, provider: { id: "stand-in", missing: null, async complete(request) {
    requests.push(structuredClone(request));
    return { text, stopReason, usage: { inputTokens: 100, outputTokens: 50 } };
  } } };
}

/// A workspace with the owner's consent to cloud work and the owner's own session.
async function workspace(name = "Northlight Studio"): Promise<{ shop: Shop; owner: { authorization: string } }> {
  const shop = await setupShop(name);
  expect((await tenantCall(bindings, shop.tenant, "/consent", { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ tenant: shop.tenant, cloudWork: true }) })).status).toBe(200);
  return { shop, owner: (await linkedOwner(shop)).headers };
}

async function run(shop: Shop, member: WorkerMember, job: WorkerJob, provider: ModelProvider) {
  const ctx = createExecutionContext();
  const result = await runWorker(flowEnv, { tenant: shop.tenant, member, job, startedBy: OPS }, { flags: on, provider });
  await waitOnExecutionContext(ctx);
  return result;
}

const listed = async (headers: { authorization: string }) =>
  (await asSession<{ items: Item[] }>(headers, "GET", "/v1/made")).body.items ?? [];

const PRICES = JSON.stringify([["Item", "Price (฿)"], ["Lavender candle", "290"], ["Jasmine candle", "320"]]);

describe("the answer turned into what is kept, each limit plus one", () => {
  it("keeps a page as Markdown, cut at its byte limit with a notice and never splitting a character", () => {
    expect(pageFromAnswer("# Hours\n\nOpen every day.", false)).toEqual({ format: "markdown", text: "# Hours\n\nOpen every day." });
    expect(pageFromAnswer("   ", false)).toBeNull();
    // At the limit nothing is cut; one byte past it, the page is cut and says so, and stays inside the limit.
    const exact = "a".repeat(MAX_PAGE_BYTES);
    expect(pageFromAnswer(exact, false)).toEqual({ format: "markdown", text: exact });
    const over = pageFromAnswer(`${exact}b`, false);
    expect(over?.format).toBe("markdown");
    const text = (over as { text: string }).text;
    expect(text.endsWith(PAGE_CUT_NOTICE)).toBe(true);
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(MAX_PAGE_BYTES);
    // Thai is three bytes a character: a cut lands between characters, never inside one.
    const thai = pageFromAnswer("ก".repeat(MAX_PAGE_BYTES / 3 + 1), false) as { text: string };
    expect(thai.text.replace(PAGE_CUT_NOTICE, "")).toMatch(/^ก+$/);
    expect(cutToBytes("aก", 2)).toBe("a");
    // A page the model was stopped in says so too.
    expect(pageFromAnswer("# Hours", true)).toEqual({ format: "markdown", text: `# Hours${PAGE_CUT_NOTICE}` });
    // The notice counts against the limit: a stopped page of exactly the limit is cut to leave room for it (CodeRabbit on #929).
    const stopped = pageFromAnswer(exact, true) as { text: string };
    expect(stopped.text.endsWith(PAGE_CUT_NOTICE)).toBe(true);
    expect(new TextEncoder().encode(stopped.text).length).toBeLessThanOrEqual(MAX_PAGE_BYTES);
  });

  it("reads a price list with JSON's parser, in a code fence or not, and refuses every other shape", () => {
    const rows = [["Item", "Price (฿)"], ["Lavender candle", "290"]];
    expect(sheetFromAnswer(JSON.stringify(rows))).toEqual({ ok: true, body: { format: "rows", rows } });
    expect(sheetFromAnswer(`\`\`\`json\n${JSON.stringify(rows)}\n\`\`\``)).toEqual({ ok: true, body: { format: "rows", rows } });
    expect(sheetFromAnswer('[["Item","Price"],["Soap",45.5],["Box",null]]'))
      .toEqual({ ok: true, body: { format: "rows", rows: [["Item", "Price"], ["Soap", "45.5"], ["Box", ""]] } });
    for (const shape of ["", "Here is your list: [[\"a\"],[\"b\"]]", "{}", "[]", '[["Item","Price"]]', '[["a"],"b"]',
      '[["a"],[]]', '[["a"],[true]]', '[["a"],[{"x":1}]]', "[[\"a\"],[\"b\"]", "| Item | Price |\n| --- | --- |"]) {
      expect(sheetFromAnswer(shape)).toEqual({ ok: false, reason: "not_a_sheet" });
    }
  });

  it("refuses a price list one past its rows, columns or cell size, and keeps one at each", () => {
    const header = ["Item", "Price"];
    const rowsAt = [header, ...Array.from({ length: MAX_SHEET_ROWS - 1 }, (_, i) => [`item ${i}`, "10"])];
    expect(sheetFromAnswer(JSON.stringify(rowsAt)).ok).toBe(true);
    expect(sheetFromAnswer(JSON.stringify([...rowsAt, ["one more", "10"]]))).toEqual({ ok: false, reason: "sheet_too_large" });
    const wide = Array.from({ length: MAX_SHEET_COLS }, (_, i) => `c${i}`);
    expect(sheetFromAnswer(JSON.stringify([wide, wide])).ok).toBe(true);
    expect(sheetFromAnswer(JSON.stringify([[...wide, "x"], wide]))).toEqual({ ok: false, reason: "sheet_too_large" });
    expect(sheetFromAnswer(JSON.stringify([header, ["x".repeat(MAX_SHEET_CELL_CHARS), "1"]])).ok).toBe(true);
    expect(sheetFromAnswer(JSON.stringify([header, ["x".repeat(MAX_SHEET_CELL_CHARS + 1), "1"]])))
      .toEqual({ ok: false, reason: "sheet_too_large" });
  });

  it("names an item from the person's words, on one line and at most its length", () => {
    expect(madeNameOf("  opening\nhours \t and booking ")).toBe("opening hours and booking");
    expect(madeNameOf("\u0001 \n")).toBeNull();
    expect(madeNameOf("a".repeat(MAX_MADE_NAME))).toBe("a".repeat(MAX_MADE_NAME));
    const cut = madeNameOf("a".repeat(MAX_MADE_NAME + 1))!;
    expect(cut).toHaveLength(MAX_MADE_NAME);
    expect(cut.endsWith("…")).toBe(true);
    // An emoji is two UTF-16 units: a cut never leaves half of one.
    const emoji = madeNameOf("😀".repeat(MAX_MADE_NAME))!;
    expect(emoji.length).toBeLessThanOrEqual(MAX_MADE_NAME);
    expect(emoji).toMatch(/^(😀)+…$/u);
  });
});

describe("a page's own title", () => {
  it.each([
    ["# Opening hours\n\nEvery day.", "Opening hours"],
    ["## การดูแลเทียนหอม ##\r\n\r\nตัดไส้เทียน", "การดูแลเทียนหอม"],
    ["#\tC# for beginners", "C# for beginners"],
    ["# C#", "C#"],
    ["# ### ###", "###"],
    [`# ${"a".repeat(MAX_MADE_NAME + 1)}`, `${"a".repeat(MAX_MADE_NAME - 1)}…`],
    // Not a title line: words, a hash tag, one with nothing in it, and a heading that comes later.
    ["Opening hours\n# Later", null],
    ["#opening", null],
    ["#  \nEvery day.", null],
    ["# ###\n\nEvery day.", null],
    ["### #", null],
    ["####### Too deep", null],
    // At most this much of the line is read, so a title that begins past it is none.
    [`#${" ".repeat(4 * MAX_MADE_NAME - 2)}x`, "x"],
    [`#${" ".repeat(4 * MAX_MADE_NAME - 1)}x`, null],
  ])("%j is %j", (text, title) => {
    expect(titleOfPage(text)).toBe(title);
  });

  it("is read from the start of a line alone, however long the line", () => {
    // As far as it is read, the first of these holds nothing but marks.
    expect(titleOfPage(`# ${"#".repeat(60_000)}x`)).toBeNull();
    expect(titleOfPage(`# a${" #".repeat(30_000)}x`)).toMatch(/^a[ #]+…$/);
  });
});

describe("Pim's page and Ton's price list, kept in the Library", () => {
  it("Pim's page is kept privately once, listed for the owner, with a short draft on the task naming it", async () => {
    const { shop, owner } = await workspace();
    const model = answering("# Opening hours\n\nEvery day, 10:00 to 20:00.");
    const result = await run(shop, "pim", { kind: "page", topic: "our opening hours" }, model.provider);
    expect(result).toMatchObject({ ok: true, member: "pim", outcome: "done" });
    const items = await listed(owner);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "page", name: "our opening hours", member: "pim",
      taskId: (result as { taskId: string }).taskId,
      body: { format: "markdown", text: "# Opening hours\n\nEvery day, 10:00 to 20:00." } });
    const draft = (result as { draft: DraftJSON }).draft;
    expect(draft).toMatchObject({ member: "pim", job: "page", about: { madeId: items[0]!.id },
      text: "The page \"our opening hours\" is kept privately in the Library. Nothing was published or sent." });
    expect(draft.send).toBeUndefined();
    expect(model.requests[0]!.messages).toEqual([{ role: "user", content: "Write a page about: our opening hours" }]);
  });

  it("Ton's price list is kept as a sheet, and a price list asked of Pim is passed to Ton", async () => {
    const { shop, owner } = await workspace();
    const result = await run(shop, "pim", { kind: "price_sheet", topic: "the candles we sell" }, answering(PRICES).provider);
    expect(result).toMatchObject({ ok: true, member: "ton", passedFrom: "pim", outcome: "done" });
    expect(await listed(owner)).toMatchObject([{ kind: "sheet", name: "the candles we sell", member: "ton",
      body: { format: "rows", rows: JSON.parse(PRICES) } }]);
  });

  it("a price list that is not one, or one the model was stopped in, keeps nothing and fails with a code", async () => {
    const { shop, owner } = await workspace();
    expect(await run(shop, "ton", { kind: "price_sheet", topic: "candles" }, answering("Lavender 290, jasmine 320").provider))
      .toMatchObject({ ok: true, outcome: "failed", reason: "not_a_sheet" });
    expect(await run(shop, "ton", { kind: "price_sheet", topic: "candles" }, answering('[["Item","Price"],["Lav', "max_tokens").provider))
      .toMatchObject({ ok: true, outcome: "failed", reason: "sheet_too_large" });
    // A stopped answer that still parses as rows may be missing rows, so it is refused too.
    expect(await run(shop, "ton", { kind: "price_sheet", topic: "candles" }, answering('[["Item","Price"],["Soap","45"]]', "max_tokens").provider))
      .toMatchObject({ ok: true, outcome: "failed", reason: "sheet_too_large" });
    expect(await listed(owner)).toEqual([]);
  });

  it("keeps the member's text and the person's words out of every log", async () => {
    const { shop } = await workspace();
    const said: unknown[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { said.push(args); });
    }
    await run(shop, "pim", { kind: "page", topic: "secret-topic-words" }, answering("secret-page-words").provider);
    await run(shop, "ton", { kind: "price_sheet", topic: "secret-price-words" }, answering("secret-sheet-words").provider);
    expect(JSON.stringify(said)).not.toMatch(/secret-/);
  });

  it("a handler run twice in one attempt keeps one item, and the attempt's id is what binds it", async () => {
    const { shop, owner } = await workspace();
    const first = await run(shop, "pim", { kind: "page", topic: "hours" }, answering("# Hours").provider);
    const taskId = (first as { taskId: string }).taskId;
    // A new attempt on the same task, as a job done again starts, whose keep is delivered twice.
    const started = await startAttempt(flowEnv, { tenant: shop.tenant, taskId, executorId: "pim" }, { flags: on });
    if (!started.ok) throw new Error(started.error);
    const port = workerPort(flowEnv, started.job, { flags: on });
    const made = { kind: "page" as const, name: "Hours again", body: { format: "markdown" as const, text: "# Hours, again" } };
    const once = await port.keepMade(made);
    const twice = await port.keepMade({ ...made, name: "Something else" });
    if (!once.ok || !twice.ok) throw new Error("keep refused");
    expect(once.value.again).toBe(false);
    expect(twice.value).toEqual({ item: once.value.item, again: true });
    const items = await listed(owner);
    expect(items.map((item) => item.name)).toEqual(["Hours again", "hours"]);
    // Once the attempt has ended, its port keeps nothing more: a late keep answers the item the attempt kept, as a second
    // delivery does (keep-stop-fence.test.ts has an attempt that ended before it kept anything).
    expect((await port.finish("done")).ok).toBe(true);
    expect(await port.keepMade({ ...made, name: "Late" })).toEqual({ ok: true, value: { item: once.value.item, again: true } });
    expect(await listed(owner)).toHaveLength(2);
  });

  it("is the workspace's: neither another workspace's owner nor its helper reads it", async () => {
    const a = await workspace("Northlight Studio");
    const b = await workspace("Somtam Corner");
    expect((await run(a.shop, "pim", { kind: "page", topic: "hours" }, answering("# Hours").provider)).ok).toBe(true);
    expect(await listed(a.owner)).toHaveLength(1);
    expect(await listed(b.owner)).toEqual([]);
    const mint = await joinHelper(b.shop, "Mint");
    expect((await asSession(b.owner, "POST", "/v1/people/access", { helperId: mint.id, access: "chats", on: true })).status)
      .toBe(200);
    expect(await listed(mint.headers)).toEqual([]);
  });

  it("does a page or a price list again on its own task from the topic its objective keeps", async () => {
    const { shop } = await workspace();
    for (const job of [{ kind: "page", topic: "hours, and booking" }, { kind: "price_sheet", topic: "candles" }] as const) {
      const ran = await run(shop, job.kind === "page" ? "pim" : "ton", job,
        answering(job.kind === "page" ? "# Hours" : PRICES).provider);
      const redo = await jobToRedo(flowEnv, shop.tenant, (ran as { taskId: string }).taskId, Date.now());
      expect(redo?.job).toEqual(job);
      expect(redo?.entry.job).toBe(job.kind);
    }
  });

  it("does one again that was made while the Library was called Artifacts (item 381b), whose sentence still says so", async () => {
    const { shop } = await workspace();
    for (const [job, title, objective] of [
      [{ kind: "page", topic: "hours, and booking" }, "A page", "Write a page about hours, and booking, kept privately in Artifacts."],
      [{ kind: "price_sheet", topic: "candles" }, "A price list", "Make a price list of candles, kept privately in Artifacts."],
    ] as const) {
      const ran = await run(shop, job.kind === "page" ? "pim" : "ton", job, answering(job.kind === "page" ? "# Hours" : PRICES).provider);
      const taskId = (ran as { taskId: string }).taskId;
      expect((await trustedTaskPut(taskId, { id: taskId, title, objective, state: "draft", location: "cloud",
        funding: "cloudBYOK", criteria: [], updatedAt: new Date().toISOString(), tenantId: shop.tenant }, shop.tenant)).ok).toBe(true);
      expect((await jobToRedo(flowEnv, shop.tenant, taskId, Date.now()))?.job).toEqual(job);
    }
  });
});
