// Do it again with a note on Connected (item 238g; docs/connected-writes.md, 5), over the fake API: `jobs.redo` sends exactly
// `{ taskId, note }` to `POST /v1/jobs/redo` with the shop's own owner session, refuses here with nothing sent what the API would
// refuse for the job as read or for the note, says the API's refusals and a missing answer in words, and never sends one again. A
// job's view says who its question goes to (Buddy, since a member has no conversations here) and whether it can be done again,
// and `chat.steer` answers `rejected`, so the app sends a held message as the next one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setLang, t } from "../../i18n";
import type { BridgeError } from "../../lib/protocol";
import { ShopCache } from "./cache";
import { HttpHost } from "./host";
import { HttpRuntime } from "./index";
import { decodeRedo, MAX_REDO_NOTE, redoNote } from "./redo";
import { ApiSession } from "./session";
import {
  fakeApi,
  memoryCacheStore,
  memoryVault,
  ORIGIN,
  serveShops,
  SHOP_A,
  SHOP_B,
  shopToken,
  storedSession,
  T0,
  useMicrotaskCrypto,
  workerTaskJson,
  type ShopWorkJson,
} from "./testkit";

const NOW = T0 + 600_000;
const OWNER_A = shopToken(SHOP_A.id, "owner");
const REDO = "/v1/jobs/redo";

/** Nam's reply, done; Pim's post, running now; Ton's summary, failed on the budget; Ton's append of the books. */
function work(over: Partial<ShopWorkJson> = {}): Partial<ShopWorkJson> {
  return {
    tasks: [
      workerTaskJson({ id: "worker-task-nam", member: "nam", claimedAt: T0 + 60_000 }),
      workerTaskJson({ id: "worker-task-pim", member: "pim", job: "post", title: "A post", claimedAt: NOW - 30_000, finishedAt: null, draft: null }),
      workerTaskJson({ id: "worker-task-ton", member: "ton", job: "daily_summary", title: "Sales summary for 2026-11-22", claimedAt: T0 + 120_000, outcome: "failed", reason: "budget", draft: null }),
      workerTaskJson({ id: "worker-task-books", member: "ton", job: "books_sheet", title: "Books to Google Sheets for 2026-10", claimedAt: T0 + 130_000 }),
    ],
    team: { paused: false, since: null, members: ["nam", "pim", "ton"] },
    ...over,
  };
}

async function opened(over: Partial<ShopWorkJson> = {}) {
  const api = fakeApi();
  serveShops(api, [SHOP_A, SHOP_B], {}, () => NOW, { [SHOP_A.id]: work(over), [SHOP_B.id]: work() });
  const cache = new ShopCache(memoryCacheStore());
  const session = new ApiSession({ origin: ORIGIN, fetch: api.fetch, vault: memoryVault(storedSession(NOW)), onEnd: () => cache.clear() });
  const rt = new HttpRuntime(new HttpHost({ session, cache }));
  await rt.connect();
  const req = rt.request.bind(rt) as unknown as (op: string, params?: unknown) => Promise<any>;
  return { api, req };
}

const refusal = (p: Promise<unknown>) => p.then(() => null, (e: BridgeError) => e);
const redos = (api: ReturnType<typeof fakeApi>) => api.calls.filter((c) => c.method === "POST" && c.path === REDO).map((c) => [c.bearer, c.body]);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  setLang("en");
  useMicrotaskCrypto();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a job's view on Connected", () => {
  it("sends its question to Buddy, and offers Do it again only for a member's job that is not running, at a shop the person owns", async () => {
    const { req } = await opened();
    const nam = await req("jobs.get", { job: "worker-task-nam" });
    expect(nam).toMatchObject({ askTo: "buddy", redo: true });
    expect(await req("jobs.get", { job: "worker-task-ton" })).toMatchObject({ redo: true });
    expect((await req("jobs.get", { job: "worker-task-pim" })).redo).toBeUndefined();
    expect((await req("jobs.get", { job: "worker-task-books" })).redo).toBeUndefined();
    // a shop the person helps at shows its asks only, so no job of it has a view to offer this on (owned.test.ts); a redo sent for
    // one anyway is refused below
  });

  it("answers a steer rejected, so the held message goes as the next one, and sends nothing", async () => {
    const { api, req } = await opened();
    const before = api.calls.length;
    expect(await req("chat.steer", { bot: "buddy", text: "Shorter please" })).toEqual({ status: "rejected" });
    expect(api.calls.slice(before).filter((c) => c.method !== "GET")).toEqual([]);
  });
});

describe("Do it again with a note", () => {
  it("sends exactly { taskId, note } with the shop's own session, the note trimmed, and reads the shop again", async () => {
    const { api, req } = await opened();
    api.on("POST", REDO, { status: 200, json: { taskId: "worker-task-nam", member: "nam", outcome: "done", draft: { text: "Shorter.", at: new Date(NOW).toISOString() } } });
    const reads = api.to("GET", "/v1/tasks").length;
    expect(await req("jobs.redo", { job: "worker-task-nam", note: "  Shorter, please  " })).toEqual({ outcome: "drafted" });
    expect(redos(api)).toEqual([[OWNER_A, { taskId: "worker-task-nam", note: "Shorter, please" }]]);
    expect(api.to("GET", "/v1/tasks").length).toBeGreaterThan(reads);
  });

  it("says a run that failed, with its reason", async () => {
    const { api, req } = await opened();
    api.on("POST", REDO, { status: 200, json: { taskId: "worker-task-ton", member: "ton", outcome: "failed", reason: "budget" } });
    expect(await req("jobs.redo", { job: "worker-task-ton", note: "Again" })).toEqual({ outcome: "failed", reason: "budget" });
  });

  it("refuses here, sending nothing, a running job, Ton's append, a job not in the read, a blank or long note, and a helper", async () => {
    const { api, req } = await opened();
    expect(await refusal(req("jobs.redo", { job: "worker-task-pim", note: "Shorter" }))).toEqual({ code: "running", message: t("job.redo.running") });
    expect(await refusal(req("jobs.redo", { job: "worker-task-books", note: "Shorter" }))).toEqual({ code: "not_redoable", message: t("job.redo.notRedoable") });
    expect(await refusal(req("jobs.redo", { job: "worker-task-none", note: "Shorter" }))).toMatchObject({ code: "not_found" });
    expect(await refusal(req("jobs.redo", { job: "worker-task-nam", note: "  \n " }))).toEqual({ code: "invalid_note", message: t("job.redo.blank") });
    expect(await refusal(req("jobs.redo", { job: "worker-task-nam", note: "ก".repeat(MAX_REDO_NOTE + 1) })))
      .toEqual({ code: "invalid_note", message: t("job.redo.long", { max: MAX_REDO_NOTE }) });
    await req("shops.switch", { shop: SHOP_B.id });
    expect(await refusal(req("jobs.redo", { job: "worker-task-nam", note: "Shorter" }))).toMatchObject({ code: "owner_only" });
    expect(redos(api)).toEqual([]);
  });

  it("refuses a second redo of the same task sent before the first is answered, so only one run starts", async () => {
    const { api, req } = await opened();
    api.on("POST", REDO, { status: 200, json: { taskId: "worker-task-nam", member: "nam", outcome: "done", draft: { text: "Shorter.", at: new Date(NOW).toISOString() } } });
    const [first, second] = await Promise.all([
      refusal(req("jobs.redo", { job: "worker-task-nam", note: "Shorter" })),
      refusal(req("jobs.redo", { job: "worker-task-nam", note: "Shorter" })),
    ]);
    expect([first, second].filter((e) => e !== null)).toEqual([{ code: "running", message: t("job.redo.running") }]);
    expect(redos(api)).toHaveLength(1);
    // Once answered, the task can be done again.
    expect(await refusal(req("jobs.redo", { job: "worker-task-nam", note: "Again" }))).toBeNull();
  });

  it("answers offline, sending nothing, while only a kept read of the shop is shown", async () => {
    const { api, req } = await opened();
    api.on("GET", "/v1/shops", "offline");
    await vi.advanceTimersByTimeAsync(61_000);
    const sent = redos(api).length;
    expect(await refusal(req("jobs.redo", { job: "worker-task-nam", note: "Shorter" }))).toEqual({ code: "offline", message: t("rt.offline") });
    expect(redos(api)).toHaveLength(sent);
  });

  it("says the API's refusals in words, and an API that did not answer, once, never sending it again", async () => {
    const { api, req } = await opened();
    for (const [status, code, words] of [
      [409, "team_paused", t("job.redo.paused")],
      [409, "member_off", t("job.redo.memberOff")],
      [409, "running", t("job.redo.running")],
      [409, "not_redoable", t("job.redo.notRedoable")],
      [403, "consent_required", t("job.redo.consent")],
      [403, "feature_disabled", t("job.redo.switchedOff")],
    ] as const) {
      api.on("POST", REDO, { status, json: { error: code } });
      expect(await refusal(req("jobs.redo", { job: "worker-task-nam", note: "Shorter" })), code).toEqual({ code, message: words });
    }
    const sent = redos(api).length;
    api.on("POST", REDO, { status: 503, json: { error: "task_unavailable" } });
    expect(await refusal(req("jobs.redo", { job: "worker-task-nam", note: "Shorter" }))).toEqual({ code: "unavailable", message: t("job.redo.noReply") });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(redos(api).length).toBe(sent + 1);
  });
});

describe("the note and the answer", () => {
  it("trims the note and refuses a blank one or one over the limit, counting Thai the same as English", () => {
    expect(redoNote("  kinder ")).toEqual({ note: "kinder" });
    expect(redoNote("")).toEqual({ refused: "invalid_note", blank: true });
    expect(redoNote(7)).toEqual({ refused: "invalid_note", blank: true });
    expect(redoNote("ก".repeat(MAX_REDO_NOTE))).toEqual({ note: "ก".repeat(MAX_REDO_NOTE) });
    expect(redoNote("ก".repeat(MAX_REDO_NOTE + 1))).toEqual({ refused: "invalid_note", blank: false });
  });

  it("reads the run's answer, and nothing that is not one", () => {
    expect(decodeRedo({ outcome: "done", draft: { text: "x" } })).toEqual({ outcome: "drafted" });
    expect(decodeRedo({ outcome: "failed", reason: "budget" })).toEqual({ outcome: "failed", reason: "budget" });
    expect(decodeRedo({ outcome: "failed", reason: "<b>" })).toEqual({ outcome: "failed", reason: "unknown" });
    for (const json of [null, {}, { outcome: "done" }, { outcome: "asked" }, "done"]) expect(decodeRedo(json)).toBeNull();
  });
});
